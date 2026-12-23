import { canBeatCombo } from "../../game/cardComparison";
import { calculateCardStrategicValue, isTrump } from "../../game/cardValue";
import {
  classifyComboType,
  findPairsInCardList,
} from "../../game/publicCardTracking";
import { Card, ComboType, GameState, PlayerId, Suit } from "../../types";
import { buildLegalFollowingFallback } from "../following/routingLogic";
import { analyzeSuitAvailability } from "../following/suitAvailabilityAnalysis";
import { AIPerception } from "../perception/types";
import { sampleBeliefWorld } from "./beliefSampler";
import {
  SearchConfig,
  createDeterministicRng,
  getMoveSignature,
} from "./searchConfig";
import {
  SimState,
  applySimMove,
  createSimStateFromWorld,
  evaluateSimLeaf,
  evaluateSimTerminal,
} from "./simState";

/**
 * Lightweight mid-game PIMC (Perfect Information Monte Carlo) rollout search.
 *
 * Evaluates the top 2–4 candidate moves across determinized belief-consistent
 * worlds using a fast zero-logger tactical rollout policy over a short horizon.
 */

export interface PimcSearchResult {
  bestMove: Card[];
  scoreBySignature: Map<string, number>;
  worldsCompleted: number;
  timedOut: boolean;
}

function cardValue(card: Card, state: SimState): number {
  return calculateCardStrategicValue(card, state.trumpInfo, "basic");
}

function movePoints(cards: Card[]): number {
  let pts = 0;
  for (const c of cards) {
    pts += c.points;
  }
  return pts;
}

function pickLowestCard(cards: Card[], state: SimState): Card {
  let best = cards[0];
  let bestPts = best.points;
  let bestVal = cardValue(best, state);
  for (let i = 1; i < cards.length; i++) {
    const c = cards[i];
    const pts = c.points;
    const val = cardValue(c, state);
    if (pts < bestPts || (pts === bestPts && val < bestVal)) {
      best = c;
      bestPts = pts;
      bestVal = val;
    }
  }
  return best;
}

function pickLowestOffSuitFirst(cards: Card[], state: SimState): Card {
  let best = cards[0];
  let bestPts = best.points;
  let bestTrump = isTrump(best, state.trumpInfo) ? 1 : 0;
  let bestVal = cardValue(best, state);
  for (let i = 1; i < cards.length; i++) {
    const c = cards[i];
    const pts = c.points;
    const tr = isTrump(c, state.trumpInfo) ? 1 : 0;
    const val = cardValue(c, state);
    if (
      pts < bestPts ||
      (pts === bestPts &&
        (tr < bestTrump || (tr === bestTrump && val < bestVal)))
    ) {
      best = c;
      bestPts = pts;
      bestTrump = tr;
      bestVal = val;
    }
  }
  return best;
}

function pickSingleFollowFast(
  state: SimState,
  hand: Card[],
  leadCard: Card,
  winningCards: Card[],
  isTeammateWinning: boolean,
  isFourthSeat: boolean,
): Card[] {
  const trumpInfo = state.trumpInfo;
  const leadIsTrump = isTrump(leadCard, trumpInfo);
  const matching: Card[] = [];
  for (let i = 0; i < hand.length; i++) {
    const c = hand[i];
    if (
      leadIsTrump
        ? isTrump(c, trumpInfo)
        : !isTrump(c, trumpInfo) && c.suit === leadCard.suit
    ) {
      matching.push(c);
    }
  }

  const pool = matching.length > 0 ? matching : hand;
  if (pool.length === 1) {
    return [pool[0]];
  }

  // Teammate winning: feed highest point card when 4th seat, otherwise dump lowest 0-pt card
  if (isTeammateWinning) {
    if (isFourthSeat) {
      let bestFeed: Card | null = null;
      let bestPts = 0;
      for (let i = 0; i < pool.length; i++) {
        const c = pool[i];
        if (c.points <= bestPts) continue;
        if (canBeatCombo([c], winningCards, trumpInfo)) continue;
        bestPts = c.points;
        bestFeed = c;
      }
      if (bestFeed !== null) return [bestFeed];
    }
    return [
      matching.length > 0
        ? pickLowestCard(pool, state)
        : pickLowestOffSuitFirst(pool, state),
    ];
  }

  // Opponent winning: try cheapest winning card when trick holds points or 4th seat
  if (state.trickPoints >= 5 || isFourthSeat) {
    const winPool: Card[] = [];
    if (matching.length > 0) {
      for (let i = 0; i < matching.length; i++) {
        const c = matching[i];
        if (canBeatCombo([c], winningCards, trumpInfo)) winPool.push(c);
      }
    } else if (!leadIsTrump) {
      for (let i = 0; i < hand.length; i++) {
        const c = hand[i];
        if (
          isTrump(c, trumpInfo) &&
          canBeatCombo([c], winningCards, trumpInfo)
        ) {
          winPool.push(c);
        }
      }
    }
    if (winPool.length > 0) {
      let cheapest = winPool[0];
      let cheapestTrump = isTrump(cheapest, trumpInfo) ? 1 : 0;
      let cheapestVal = cardValue(cheapest, state);
      for (let i = 1; i < winPool.length; i++) {
        const c = winPool[i];
        const tr = isTrump(c, trumpInfo) ? 1 : 0;
        const val = cardValue(c, state);
        if (tr < cheapestTrump || (tr === cheapestTrump && val < cheapestVal)) {
          cheapest = c;
          cheapestTrump = tr;
          cheapestVal = val;
        }
      }
      return [cheapest];
    }
  }

  return [
    matching.length > 0
      ? pickLowestCard(pool, state)
      : pickLowestOffSuitFirst(pool, state),
  ];
}

/**
 * Fast zero-logger rollout move selector used inside PIMC playouts.
 */
export function pickFastRolloutMove(state: SimState): Card[] {
  const hand = state.hands[state.turnIndex];
  if (hand.length === 0) return [];

  // Leading rollout heuristic
  if (state.trickPlays.length === 0) {
    // Prefer off-suit Ace (boss-like) or intact off-suit pair; else low 0-pt exit
    for (let i = 0; i < hand.length; i++) {
      const c = hand[i];
      if (!isTrump(c, state.trumpInfo) && c.rank === "A") {
        return [c];
      }
    }
    const pairs = findPairsInCardList(hand);
    const nonTrumpPair = pairs.find((p) => !isTrump(p[0], state.trumpInfo));
    if (nonTrumpPair) {
      return nonTrumpPair;
    }
    return [pickLowestOffSuitFirst(hand, state)];
  }

  // Following rollout heuristic
  const leadingCards = state.trickPlays[0].cards;
  if (hand.length <= leadingCards.length) {
    return [...hand];
  }

  const winnerPlay = state.trickPlays.find(
    (p) => p.playerIndex === state.trickWinnerIndex,
  );
  const winningCards = winnerPlay ? winnerPlay.cards : leadingCards;
  const isTeammateWinning =
    state.teams[state.trickWinnerIndex] === state.teams[state.turnIndex];
  const isFourthSeat = state.trickPlays.length === 3;

  // O(N) fast path for single-card leads (most common trick shape)
  if (leadingCards.length === 1) {
    return pickSingleFollowFast(
      state,
      hand,
      leadingCards[0],
      winningCards,
      isTeammateWinning,
      isFourthSeat,
    );
  }

  // Multi-combo fallback
  const leadType = classifyComboType(leadingCards, state.trumpInfo);
  if (leadType === ComboType.MultiCombo) {
    return buildLegalFollowingFallback(hand, leadingCards, state.trumpInfo);
  }

  // Multi-card straight combo (pair/tractor): use analyzeSuitAvailability directly
  const analysis = analyzeSuitAvailability(leadingCards, hand, state.trumpInfo);
  if (analysis.scenario === "valid_combos") {
    const combos = analysis.validCombos.map((c) => c.cards);
    if (combos.length === 1) return combos[0];

    if (isTeammateWinning) {
      if (isFourthSeat) {
        let bestFeed: Card[] | null = null;
        let bestPts = 0;
        for (const m of combos) {
          if (canBeatCombo(m, winningCards, state.trumpInfo)) continue;
          const pts = movePoints(m);
          if (pts > bestPts) {
            bestPts = pts;
            bestFeed = m;
          }
        }
        if (bestFeed !== null) return bestFeed;
      }
      return combos.sort((a, b) => {
        const ptDiff = movePoints(a) - movePoints(b);
        if (ptDiff !== 0) return ptDiff;
        return cardValue(a[0], state) - cardValue(b[0], state);
      })[0];
    }

    if (
      state.trickPoints >= 5 ||
      isFourthSeat ||
      isTrump(leadingCards[0], state.trumpInfo)
    ) {
      const winners = combos.filter((m) =>
        canBeatCombo(m, winningCards, state.trumpInfo),
      );
      if (winners.length > 0) {
        return winners.sort(
          (a, b) => cardValue(a[0], state) - cardValue(b[0], state),
        )[0];
      }
    }

    return combos.sort((a, b) => {
      const ptDiff = movePoints(a) - movePoints(b);
      if (ptDiff !== 0) return ptDiff;
      return cardValue(a[0], state) - cardValue(b[0], state);
    })[0];
  }

  if (analysis.scenario === "void" && analysis.leadingSuit !== Suit.None) {
    if (!isTeammateWinning && (state.trickPoints >= 5 || isFourthSeat)) {
      const trumpAnalysis = analyzeSuitAvailability(
        leadingCards,
        hand,
        state.trumpInfo,
        Suit.None,
      );
      const ruffs = trumpAnalysis.validCombos
        .map((c) => c.cards)
        .filter((m) => canBeatCombo(m, winningCards, state.trumpInfo));
      if (ruffs.length > 0) {
        return ruffs.sort(
          (a, b) => cardValue(a[0], state) - cardValue(b[0], state),
        )[0];
      }
    }
  }

  return buildLegalFollowingFallback(
    hand,
    leadingCards,
    state.trumpInfo,
    analysis,
  );
}

function rolloutToHorizon(
  initialState: SimState,
  horizonTricks: number,
  observerTeamId: SimState["observerTeamId"],
): number {
  let sim = initialState;
  const targetTricks = sim.tricksCompleted + horizonTricks;
  let safetySteps = 0;

  while (
    !sim.isTerminal &&
    sim.tricksCompleted < targetTricks &&
    safetySteps < 16
  ) {
    const move = pickFastRolloutMove(sim);
    if (move.length === 0) break;
    sim = applySimMove(sim, move);
    safetySteps++;
  }

  if (sim.isTerminal) {
    return evaluateSimTerminal(sim, observerTeamId);
  }
  return evaluateSimLeaf(sim, observerTeamId);
}

/**
 * Run mid-game PIMC rollout search across up to `config.pimcWorlds` sampled worlds.
 * Returns `null` if fewer than `config.minWorldsRequired` worlds complete before the deadline.
 */
export function runPimcSearch(
  gameState: GameState,
  observerId: PlayerId,
  perception: AIPerception,
  rootMoves: Card[][],
  config: SearchConfig,
  seed: number,
  priorScores?: Map<string, number>,
): PimcSearchResult | null {
  const candidates = rootMoves.slice(0, config.pimcMaxCandidates);
  if (candidates.length <= 1) {
    return null;
  }

  const rng = createDeterministicRng(seed);
  const deadlineMs = performance.now() + config.timeBudgetMs;
  const totals = new Map<string, number>();
  const moveBySig = new Map<string, Card[]>();
  for (const move of candidates) {
    const sig = getMoveSignature(move);
    totals.set(sig, 0);
    moveBySig.set(sig, move);
  }

  let worldsCompleted = 0;
  let timedOut = false;

  for (let w = 0; w < config.pimcWorlds; w++) {
    if (performance.now() >= deadlineMs) {
      timedOut = true;
      break;
    }

    const world = sampleBeliefWorld(perception, gameState, rng);
    if (!world) continue;

    const baseState = createSimStateFromWorld(gameState, world, observerId);
    const worldScores: [string, number][] = [];
    let worldAborted = false;

    for (const move of candidates) {
      if (performance.now() >= deadlineMs) {
        timedOut = true;
        worldAborted = true;
        break;
      }
      const nextState = applySimMove(baseState, move);
      const val = rolloutToHorizon(
        nextState,
        config.pimcHorizonTricks,
        baseState.observerTeamId,
      );
      worldScores.push([getMoveSignature(move), val]);
    }

    if (worldAborted) break;

    for (const [sig, val] of worldScores) {
      totals.set(sig, (totals.get(sig) ?? 0) + val);
    }
    worldsCompleted++;
  }

  if (worldsCompleted < config.minWorldsRequired) {
    return null;
  }

  const avgScores = new Map<string, number>();
  let bestMove = candidates[0];
  let bestCombined = Number.NEGATIVE_INFINITY;

  for (const [sig, sum] of totals.entries()) {
    const avg = sum / worldsCompleted;
    avgScores.set(sig, avg);
    const prior = priorScores?.get(sig) ?? 0;
    // Small prior tie-break prevents noisy overrides when rollouts are effectively tied
    const combined = avg + prior * 0.01;
    if (combined > bestCombined) {
      bestCombined = combined;
      const candidate = moveBySig.get(sig);
      if (candidate) {
        bestMove = candidate;
      }
    }
  }

  return {
    bestMove,
    scoreBySignature: avgScores,
    worldsCompleted,
    timedOut,
  };
}
