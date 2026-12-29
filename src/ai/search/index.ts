import {
  Card,
  ComboType,
  GameContext,
  GameState,
  PlayerId,
  Suit,
  TrickPosition,
} from "../../types";
import {
  canBeatCombo,
  getCurrentWinningCombo,
} from "../../game/cardComparison";
import { classifyComboType } from "../../game/publicCardTracking";
import {
  SuitAvailabilityResult,
  analyzeSuitAvailability,
} from "../following/suitAvailabilityAnalysis";
import {
  AIPerception,
  evaluateTeammateWinSafety,
  getOrBuildPerception,
} from "../perception";
import { solveEndgameMove } from "./endgameSolver";
import { runPimcSearch } from "./pimcSearch";
import {
  canRunBeliefSearch,
  computePublicStateSeed,
  getMoveSignature,
  getSearchConfig,
} from "./searchConfig";
import { createSimStateFromWorld, generateLegalSimMoves } from "./simState";

export {
  DEFAULT_SEARCH_CONFIG,
  canRunBeliefSearch,
  computePublicStateSeed,
  createDeterministicRng,
  getMoveSignature,
  getSearchConfig,
  resetSearchConfig,
  setSearchConfig,
} from "./searchConfig";
export type { SearchConfig } from "./searchConfig";
export { sampleBeliefWorld, verifySampledWorld } from "./beliefSampler";
export type {
  SampledWorld,
  WorldVerifyOptions,
  WorldVerifyResult,
} from "./beliefSampler";
export {
  applySimMove,
  createSimStateFromWorld,
  evaluateSimLeaf,
  evaluateSimTerminal,
  generateLegalSimMoves,
} from "./simState";
export type { SimState, SimTrickPlay } from "./simState";
export { solveDeterministicSim, solveEndgameMove } from "./endgameSolver";
export type { EndgameSearchStats, EndgameSolveResult } from "./endgameSolver";
export { pickFastRolloutMove, runPimcSearch } from "./pimcSearch";
export type { PimcSearchResult } from "./pimcSearch";

export interface ScoredLeadMove {
  cards: Card[];
  score: number;
}

/**
 * Run belief-consistent endgame alpha-beta or mid-game PIMC rollout search
 * for a leading decision. Returns `null` when search is disabled, gated out,
 * or does not meet minimum world completion.
 */
export function searchLeadingMove(
  gameState: GameState,
  playerId: PlayerId,
  gameContext: GameContext,
  scoredCandidates: ScoredLeadMove[],
): Card[] | null {
  const config = getSearchConfig();
  if (!config.enabled || scoredCandidates.length <= 1) {
    return null;
  }

  const perception = getOrBuildPerception(gameContext, gameState, playerId);
  if (!canRunBeliefSearch(gameState, perception)) {
    return null;
  }

  // Deduplicate candidates by commonId multiset while keeping highest EV prior
  const priorScores = new Map<string, number>();
  const uniqueMoves: Card[][] = [];
  for (const item of scoredCandidates) {
    const sig = getMoveSignature(item.cards);
    if (priorScores.has(sig)) continue;
    priorScores.set(sig, item.score);
    uniqueMoves.push(item.cards);
  }
  if (uniqueMoves.length <= 1) {
    return null;
  }

  const seed = computePublicStateSeed(gameState, playerId, perception);
  const isEndgameSearch =
    perception.endgame.handSize <= config.endgameMaxTricks ||
    (perception.endgame.tricksRemaining <= config.endgameMaxTricks &&
      perception.endgame.completedTricksCount > 0);

  if (isEndgameSearch) {
    const endgameCandidates = uniqueMoves.slice(0, 6);
    const result = solveEndgameMove(
      gameState,
      playerId,
      perception,
      endgameCandidates,
      config,
      seed,
      priorScores,
    );
    return result ? result.bestMove : null;
  }

  // Mid-game PIMC only evaluates deduplicated moves within ambiguityGapThreshold of top EV prior
  const bestPriorScore = scoredCandidates[0].score;
  const ambiguousMoves = uniqueMoves
    .filter((move) => {
      const prior =
        priorScores.get(getMoveSignature(move)) ?? Number.NEGATIVE_INFINITY;
      return bestPriorScore - prior <= config.ambiguityGapThreshold;
    })
    .slice(0, config.pimcMaxCandidates);
  if (ambiguousMoves.length <= 1) {
    return null;
  }

  const pimcResult = runPimcSearch(
    gameState,
    playerId,
    perception,
    ambiguousMoves,
    config,
    seed,
    priorScores,
  );
  return pimcResult ? pimcResult.bestMove : null;
}

/**
 * Selective gate for mid-game following PIMC rollouts.
 *
 * Skips 4th seat (complete trick information already handled analytically) and
 * `enough_remaining` / `insufficient` forced disposals. Runs PIMC only on:
 * - `void` with both ruff and sluff options when trick holds points or opponent/unsafe teammate leads
 * - `valid_combos` in 2nd/3rd seat with at least 1 winning option in contested/multi-card/trump/unsafe spots
 */
function shouldRunMidGameFollowingPimc(
  gameState: GameState,
  perception: AIPerception,
  analysis: SuitAvailabilityResult,
  leadingCards: Card[],
): boolean {
  if (perception.trick.trickPosition === TrickPosition.Fourth) {
    return false;
  }
  if (
    analysis.scenario === "enough_remaining" ||
    analysis.scenario === "insufficient"
  ) {
    return false;
  }

  const { trickPoints, isTeammateWinning, isTrumpLead } = perception.trick;
  const teammateWinSafe = isTeammateWinning
    ? evaluateTeammateWinSafety(perception).isSafe
    : false;
  const currentTrick = gameState.currentTrick;
  if (!currentTrick) {
    return false;
  }
  const winningCombo = getCurrentWinningCombo(currentTrick);

  if (analysis.scenario === "void") {
    if (isTrumpLead || analysis.leadingSuit === Suit.None) {
      return false;
    }
    if (!(trickPoints >= 5 || !isTeammateWinning || !teammateWinSafe)) {
      return false;
    }
    const trumpAnalysis = analyzeSuitAvailability(
      leadingCards,
      perception.observerHand,
      gameState.trumpInfo,
      Suit.None,
    );
    const hasWinningRuff = trumpAnalysis.validCombos.some((c) =>
      canBeatCombo(c.cards, winningCombo, gameState.trumpInfo),
    );
    return (
      hasWinningRuff && perception.observerHand.length > leadingCards.length
    );
  }

  // scenario === "valid_combos" in 2nd or 3rd seat
  const hasWinningOption = analysis.validCombos.some((c) =>
    canBeatCombo(c.cards, winningCombo, gameState.trumpInfo),
  );
  if (!hasWinningOption) {
    return false;
  }
  return (
    trickPoints >= 5 ||
    leadingCards.length >= 2 ||
    isTrumpLead ||
    !teammateWinSafe
  );
}

/**
 * Run belief-consistent endgame alpha-beta or mid-game PIMC rollout search
 * for a following decision. Returns `null` when search is disabled, forced,
 * gated out, or does not meet minimum world completion.
 */
export function searchFollowingMove(
  gameState: GameState,
  playerId: PlayerId,
  gameContext: GameContext,
  analysis: SuitAvailabilityResult,
  ruleFallback: Card[],
): Card[] | null {
  const config = getSearchConfig();
  if (!config.enabled || ruleFallback.length === 0) {
    return null;
  }

  const leadingCards = gameState.currentTrick?.plays[0]?.cards;
  if (!leadingCards || leadingCards.length === 0) {
    return null;
  }

  // Multi-combo following stays on the dedicated validated algorithm
  if (
    classifyComboType(leadingCards, gameState.trumpInfo) ===
    ComboType.MultiCombo
  ) {
    return null;
  }

  const perception = getOrBuildPerception(gameContext, gameState, playerId);
  if (!canRunBeliefSearch(gameState, perception)) {
    return null;
  }

  const isEndgameSearch =
    perception.endgame.handSize <= config.endgameMaxTricks ||
    (perception.endgame.tricksRemaining <= config.endgameMaxTricks &&
      perception.endgame.completedTricksCount > 0);

  if (
    !isEndgameSearch &&
    !shouldRunMidGameFollowingPimc(
      gameState,
      perception,
      analysis,
      leadingCards,
    )
  ) {
    return null;
  }

  // Build observer-local SimState to enumerate legal root following moves
  // (never reads opponent hands; only observer's hand + active trick are used).
  const rootHands: Record<string, Card[]> = {
    [playerId]: perception.observerHand,
  };
  const rootSim = createSimStateFromWorld(
    gameState,
    {
      hands: rootHands,
      kittyCards: [],
    },
    playerId,
  );

  const generated = generateLegalSimMoves(rootSim, 6, analysis);
  const fallbackSig = getMoveSignature(ruleFallback);
  const priorScores = new Map<string, number>();
  const rootMoves: Card[][] = [ruleFallback];
  priorScores.set(fallbackSig, 1);

  for (const move of generated) {
    const sig = getMoveSignature(move);
    if (priorScores.has(sig)) continue;
    priorScores.set(sig, 0);
    rootMoves.push(move);
  }

  if (rootMoves.length <= 1) {
    return null;
  }

  const seed = computePublicStateSeed(gameState, playerId, perception);

  if (isEndgameSearch) {
    const result = solveEndgameMove(
      gameState,
      playerId,
      perception,
      rootMoves,
      config,
      seed,
      priorScores,
    );
    return result ? result.bestMove : null;
  }

  const pimcResult = runPimcSearch(
    gameState,
    playerId,
    perception,
    rootMoves.slice(0, config.pimcMaxCandidates),
    config,
    seed,
    priorScores,
  );
  return pimcResult ? pimcResult.bestMove : null;
}
