import {
  getAIKittySwap,
  getAIKittySwapAsync,
  getAITrumpDeclaration,
} from "../../src/ai/aiLogic";
import { getLLMConfig, saveLLMConfig } from "../../src/ai/llm/llmConfig";
import {
  dealNextCard,
  finalizeTrumpDeclaration,
  isDealingComplete,
  makeTrumpDeclaration,
} from "../../src/game/dealingAndDeclaration";
import { endRound } from "../../src/game/gameRoundManager";
import { putbackKittyCards } from "../../src/game/kittyManager";
import {
  clearCompletedTrick,
  getAIMoveWithErrorHandling,
  getAIMoveWithErrorHandlingAsync,
  processPlay,
} from "../../src/game/playProcessing";
import { isValidPlay } from "../../src/game/playValidation";
import { Card, GamePhase, GameState, PlayerId, TeamId } from "../../src/types";
import { initializeGame } from "../../src/utils/gameInitialization";

/**
 * Deterministic PRNG (mulberry32) for reproducible duplicate-deal benchmarks.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pluggable policy interface for pitting two AI implementations against each other
 * in 2v2 duplicate-deal matches (Team A: Human+Bot2 vs Team B: Bot1+Bot3).
 */
export interface TeamAIPolicy {
  name: string;
  selectMove(
    gameState: GameState,
    playerId: PlayerId,
  ): Promise<{ cards: Card[]; error?: string }>;
  selectKittySwap(gameState: GameState, playerId: PlayerId): Promise<Card[]>;
}

export const defaultRuleBasedPolicy: TeamAIPolicy = {
  name: "rule_based_current",
  async selectMove(gameState: GameState, _playerId: PlayerId) {
    return getAIMoveWithErrorHandling(gameState);
  },
  async selectKittySwap(gameState: GameState, playerId: PlayerId) {
    return getAIKittySwap(gameState, playerId);
  },
};

/**
 * Create a 2v2 LLM policy adapter that scopes LLM `applyToPlayers` strictly to the
 * calling seat so symmetric Team A (human+bot2) vs Team B (bot1+bot3) swaps work cleanly.
 */
export function createLLMPolicy(name: string = "llm_policy"): TeamAIPolicy {
  const withSeatScopedLLMConfig = async <T>(
    playerId: PlayerId,
    fn: () => Promise<T>,
  ): Promise<T> => {
    const prevConfig = getLLMConfig();
    saveLLMConfig({
      ...prevConfig,
      applyToPlayers: [playerId],
    });
    try {
      return await fn();
    } finally {
      saveLLMConfig(prevConfig);
    }
  };

  return {
    name,
    async selectMove(gameState: GameState, playerId: PlayerId) {
      return withSeatScopedLLMConfig(playerId, () =>
        getAIMoveWithErrorHandlingAsync(gameState),
      );
    },
    async selectKittySwap(gameState: GameState, playerId: PlayerId) {
      return withSeatScopedLLMConfig(playerId, () =>
        getAIKittySwapAsync(gameState, playerId),
      );
    },
  };
}

export interface DuplicateLegResult {
  attackingTeamId: TeamId;
  attackingTeamWon: boolean;
  finalPoints: number;
  attackingPointsWithoutKitty: number;
  kittyBonusPoints: number;
  kittyCapturedByAttackers: boolean;
  ruleViolations: number;
  violations: string[];
}

export interface DuplicateDealResult {
  seed: number;
  policyAName: string;
  policyBName: string;
  /** Leg 1: Policy A plays Team A (seats 0,2); Policy B plays Team B (seats 1,3) */
  leg1: DuplicateLegResult;
  /** Leg 2: Policy B plays Team A (seats 0,2); Policy A plays Team B (seats 1,3) */
  leg2: DuplicateLegResult;
  /** Positive favors Policy A (points gained minus points conceded relative to opponent leg) */
  policyANetPointDelta: number;
  policyAWins: number;
  policyBWins: number;
  ruleViolations: number;
}

export interface DuplicateBenchmarkSummary {
  deals: number;
  policyAName: string;
  policyBName: string;
  policyAWins: number;
  policyBWins: number;
  ties: number;
  policyAWinRate: number;
  avgPointsPerRound: number;
  avgPolicyANetPointDelta: number;
  stdErrorPointDelta: number;
  attackingRoundWinRate: number;
  defendingRoundWinRate: number;
  policyAAttackingWinRate: number;
  policyBAttackingWinRate: number;
  policyAAvgAttackingPoints: number;
  policyBAvgAttackingPoints: number;
  kittyCaptureRate: number;
  policyAKittyCaptureRate: number;
  policyBKittyCaptureRate: number;
  policyAKittyCaptureDelta: number;
  policyAKittyBonusDelta: number;
  avgKittyBonusWhenCaptured: number;
  totalRuleViolations: number;
  allViolations: string[];
}

function cloneCard(card: Card): Card {
  return card.joker
    ? Card.createJoker(card.joker, card.deckId)
    : Card.createCard(card.suit, card.rank, card.deckId);
}

function cloneGameState(state: GameState): GameState {
  return {
    ...state,
    players: state.players.map((p) => ({
      ...p,
      hand: p.hand.map(cloneCard),
    })),
    teams: [{ ...state.teams[0] }, { ...state.teams[1] }],
    deck: state.deck.map(cloneCard),
    kittyCards: state.kittyCards.map(cloneCard),
    trumpInfo: { ...state.trumpInfo },
    tricks: state.tricks.map((t) => ({
      ...t,
      plays: t.plays.map((pl) => ({
        playerId: pl.playerId,
        cards: pl.cards.map(cloneCard),
      })),
    })),
    currentTrick: state.currentTrick
      ? {
          ...state.currentTrick,
          plays: state.currentTrick.plays.map((pl) => ({
            playerId: pl.playerId,
            cards: pl.cards.map(cloneCard),
          })),
        }
      : null,
    dealingState: state.dealingState ? { ...state.dealingState } : undefined,
    trumpDeclarationState: state.trumpDeclarationState
      ? {
          ...state.trumpDeclarationState,
          currentDeclaration: state.trumpDeclarationState.currentDeclaration
            ? {
                ...state.trumpDeclarationState.currentDeclaration,
                cards:
                  state.trumpDeclarationState.currentDeclaration.cards.map(
                    cloneCard,
                  ),
              }
            : undefined,
          declarationHistory:
            state.trumpDeclarationState.declarationHistory.map((d) => ({
              ...d,
              cards: d.cards.map(cloneCard),
            })),
        }
      : undefined,
    kittyBonus: state.kittyBonus ? { ...state.kittyBonus } : undefined,
  };
}

/**
 * Deal one full round symmetrically (all 4 seats may declare) using a seeded PRNG
 * and return the post-dealing / pre-kitty GameState snapshot.
 */
export function dealSnapshotForSeed(seed: number): GameState {
  const rng = createSeededRng(seed);
  let state = initializeGame(rng);

  while (!isDealingComplete(state)) {
    state = dealNextCard(state);
    const totalPlayers = state.players.length;
    const lastDealtIdx = state.dealingState
      ? (state.dealingState.currentDealingPlayerIndex + totalPlayers - 1) %
        totalPlayers
      : 0;
    const player = state.players[lastDealtIdx];
    const decision = getAITrumpDeclaration(state, player.id, rng);
    if (decision.shouldDeclare && decision.declaration) {
      state = makeTrumpDeclaration(state, player.id, {
        rank: state.trumpInfo.trumpRank,
        suit: decision.declaration.suit,
        type: decision.declaration.type,
        cards: decision.declaration.cards,
      });
    }
  }

  state = finalizeTrumpDeclaration(state);
  state.gamePhase = GamePhase.KittySwap;
  return state;
}

async function playSingleLeg(
  snapshot: GameState,
  teamAPolicy: TeamAIPolicy,
  teamBPolicy: TeamAIPolicy,
): Promise<DuplicateLegResult> {
  let state = cloneGameState(snapshot);
  const violations: string[] = [];

  const getPolicyForPlayer = (playerId: PlayerId): TeamAIPolicy => {
    const player = state.players.find((p) => p.id === playerId);
    return player?.team === TeamId.A ? teamAPolicy : teamBPolicy;
  };

  // Kitty swap phase
  const kittyHolder = state.players[state.roundStartingPlayerIndex];
  const kittyPolicy = getPolicyForPlayer(kittyHolder.id);
  const kittySelection = await kittyPolicy.selectKittySwap(
    state,
    kittyHolder.id,
  );
  try {
    state = putbackKittyCards(state, kittySelection, kittyHolder.id);
    state.gamePhase = GamePhase.Playing;
  } catch (error) {
    violations.push(
      `[${kittyPolicy.name}] ${kittyHolder.id} kitty swap: ${error instanceof Error ? error.message : String(error)}`,
    );
    const attackingTeamBeforeEnd = state.teams.find((t) => !t.isDefending);
    return {
      attackingTeamId: attackingTeamBeforeEnd?.id ?? TeamId.B,
      attackingTeamWon: false,
      finalPoints: 0,
      attackingPointsWithoutKitty: 0,
      kittyBonusPoints: 0,
      kittyCapturedByAttackers: false,
      ruleViolations: violations.length,
      violations,
    };
  }

  // Playing phase (with safety cap to prevent infinite loops on empty/illegal moves)
  let trickGuard = 0;
  const maxTricks = 30;
  while (
    state.players.some((p) => p.hand.length > 0) &&
    trickGuard < maxTricks
  ) {
    trickGuard++;
    let aborted = false;
    for (let playIndex = 0; playIndex < 4; playIndex++) {
      const currentPlayer = state.players[state.currentPlayerIndex];
      const policy = getPolicyForPlayer(currentPlayer.id);
      const moveResult = await policy.selectMove(state, currentPlayer.id);
      if (moveResult.error) {
        violations.push(
          `[${policy.name}] ${currentPlayer.id} trick ${state.tricks.length + 1}: ${moveResult.error}`,
        );
      } else if (
        moveResult.cards.length === 0 ||
        !isValidPlay(
          moveResult.cards,
          currentPlayer.hand,
          currentPlayer.id,
          state,
        )
      ) {
        violations.push(
          `[${policy.name}] ${currentPlayer.id} trick ${state.tricks.length + 1}: independent isValidPlay failed`,
        );
      }

      if (moveResult.cards.length === 0) {
        aborted = true;
        break;
      }

      const playOutcome = processPlay(state, moveResult.cards);
      state = playOutcome.newState;
      if (playOutcome.trickComplete && playOutcome.trickWinnerId) {
        state = clearCompletedTrick(state);
        break;
      }
    }
    if (aborted) {
      break;
    }
  }

  const attackingTeamBeforeEnd = state.teams.find((t) => !t.isDefending);
  const attackingTeamId = attackingTeamBeforeEnd?.id ?? TeamId.B;
  const attackingPointsWithoutKitty = attackingTeamBeforeEnd?.points ?? 0;
  const kittyBonusPoints = state.kittyBonus?.bonusPoints ?? 0;
  const lastTrick = state.tricks[state.tricks.length - 1];
  const lastTrickWinner = lastTrick?.winningPlayerId
    ? state.players.find((p) => p.id === lastTrick.winningPlayerId)
    : undefined;
  const kittyCapturedByAttackers = lastTrickWinner?.team === attackingTeamId;

  const roundResult = endRound(state);

  return {
    attackingTeamId,
    attackingTeamWon: roundResult.attackingTeamWon,
    finalPoints: roundResult.finalPoints,
    attackingPointsWithoutKitty,
    kittyBonusPoints,
    kittyCapturedByAttackers,
    ruleViolations: violations.length,
    violations,
  };
}

/**
 * Play one paired duplicate deal: Leg 1 (A vs B) and Leg 2 (B vs A) on the exact same deal.
 */
export async function runDuplicateDeal(
  seed: number,
  policyA: TeamAIPolicy,
  policyB: TeamAIPolicy,
): Promise<DuplicateDealResult> {
  const snapshot = dealSnapshotForSeed(seed);
  const leg1 = await playSingleLeg(snapshot, policyA, policyB);
  const leg2 = await playSingleLeg(snapshot, policyB, policyA);

  // Express both legs from attacking team's perspective:
  // If Policy A attacked in Leg 1, Policy A gets +leg1.finalPoints and concedes leg2.finalPoints.
  const policyAAttacksLeg1 = leg1.attackingTeamId === TeamId.A;
  const policyANetPointDelta = policyAAttacksLeg1
    ? leg1.finalPoints - leg2.finalPoints
    : leg2.finalPoints - leg1.finalPoints;

  let policyAWins = 0;
  let policyBWins = 0;
  if (leg1.attackingTeamId === TeamId.A) {
    if (leg1.attackingTeamWon) policyAWins++;
    else policyBWins++;
  } else {
    if (leg1.attackingTeamWon) policyBWins++;
    else policyAWins++;
  }
  if (leg2.attackingTeamId === TeamId.A) {
    if (leg2.attackingTeamWon) policyBWins++;
    else policyAWins++;
  } else {
    if (leg2.attackingTeamWon) policyAWins++;
    else policyBWins++;
  }

  return {
    seed,
    policyAName: policyA.name,
    policyBName: policyB.name,
    leg1,
    leg2,
    policyANetPointDelta,
    policyAWins,
    policyBWins,
    ruleViolations: leg1.ruleViolations + leg2.ruleViolations,
  };
}

/**
 * Run N paired duplicate deals and summarize playing strength & rule compliance.
 */
export async function runDuplicateBenchmark(
  dealCount: number,
  baseSeed: number,
  policyA: TeamAIPolicy,
  policyB: TeamAIPolicy,
): Promise<DuplicateBenchmarkSummary> {
  const results: DuplicateDealResult[] = [];
  for (let i = 0; i < dealCount; i++) {
    results.push(await runDuplicateDeal(baseSeed + i, policyA, policyB));
  }

  const totalLegs = results.length * 2;
  const policyAWins = results.reduce((s, r) => s + r.policyAWins, 0);
  const policyBWins = results.reduce((s, r) => s + r.policyBWins, 0);
  const allLegs = results.flatMap((r) => [r.leg1, r.leg2]);
  const attackingWins = allLegs.filter((l) => l.attackingTeamWon).length;
  const kittyCapturedLegs = allLegs.filter((l) => l.kittyCapturedByAttackers);
  const avgPointsPerRound =
    totalLegs > 0
      ? allLegs.reduce((s, l) => s + l.finalPoints, 0) / totalLegs
      : 0;

  // Per-policy attacking splits (Leg 1: A=TeamA/B=TeamB; Leg 2: B=TeamA/A=TeamB)
  const policyAAttackingLegs: DuplicateLegResult[] = [];
  const policyBAttackingLegs: DuplicateLegResult[] = [];
  for (const r of results) {
    if (r.leg1.attackingTeamId === TeamId.A) {
      policyAAttackingLegs.push(r.leg1);
    } else {
      policyBAttackingLegs.push(r.leg1);
    }
    if (r.leg2.attackingTeamId === TeamId.B) {
      policyAAttackingLegs.push(r.leg2);
    } else {
      policyBAttackingLegs.push(r.leg2);
    }
  }

  const rateOf = (
    legs: DuplicateLegResult[],
    pred: (l: DuplicateLegResult) => boolean,
  ): number => (legs.length > 0 ? legs.filter(pred).length / legs.length : 0);
  const meanOf = (
    legs: DuplicateLegResult[],
    fn: (l: DuplicateLegResult) => number,
  ): number =>
    legs.length > 0 ? legs.reduce((s, l) => s + fn(l), 0) / legs.length : 0;

  const policyAKittyCaptureRate = rateOf(
    policyAAttackingLegs,
    (l) => l.kittyCapturedByAttackers,
  );
  const policyBKittyCaptureRate = rateOf(
    policyBAttackingLegs,
    (l) => l.kittyCapturedByAttackers,
  );
  const policyAAvgKittyBonus = meanOf(
    policyAAttackingLegs,
    (l) => l.kittyBonusPoints,
  );
  const policyBAvgKittyBonus = meanOf(
    policyBAttackingLegs,
    (l) => l.kittyBonusPoints,
  );

  const deltas = results.map((r) => r.policyANetPointDelta);
  const avgDelta =
    deltas.length > 0 ? deltas.reduce((s, d) => s + d, 0) / deltas.length : 0;
  const variance =
    deltas.length > 1
      ? deltas.reduce((s, d) => s + Math.pow(d - avgDelta, 2), 0) /
        (deltas.length - 1)
      : 0;
  const stdErrorPointDelta =
    deltas.length > 1 ? Math.sqrt(variance / deltas.length) : 0;

  const allViolations = allLegs.flatMap((l) => l.violations);

  return {
    deals: dealCount,
    policyAName: policyA.name,
    policyBName: policyB.name,
    policyAWins,
    policyBWins,
    ties: totalLegs - policyAWins - policyBWins,
    policyAWinRate: totalLegs > 0 ? policyAWins / totalLegs : 0,
    avgPointsPerRound,
    avgPolicyANetPointDelta: avgDelta,
    stdErrorPointDelta,
    attackingRoundWinRate: totalLegs > 0 ? attackingWins / totalLegs : 0,
    defendingRoundWinRate:
      totalLegs > 0 ? (totalLegs - attackingWins) / totalLegs : 0,
    policyAAttackingWinRate: rateOf(
      policyAAttackingLegs,
      (l) => l.attackingTeamWon,
    ),
    policyBAttackingWinRate: rateOf(
      policyBAttackingLegs,
      (l) => l.attackingTeamWon,
    ),
    policyAAvgAttackingPoints: meanOf(
      policyAAttackingLegs,
      (l) => l.finalPoints,
    ),
    policyBAvgAttackingPoints: meanOf(
      policyBAttackingLegs,
      (l) => l.finalPoints,
    ),
    kittyCaptureRate: totalLegs > 0 ? kittyCapturedLegs.length / totalLegs : 0,
    policyAKittyCaptureRate,
    policyBKittyCaptureRate,
    policyAKittyCaptureDelta: policyAKittyCaptureRate - policyBKittyCaptureRate,
    policyAKittyBonusDelta: policyAAvgKittyBonus - policyBAvgKittyBonus,
    avgKittyBonusWhenCaptured:
      kittyCapturedLegs.length > 0
        ? kittyCapturedLegs.reduce((s, l) => s + l.kittyBonusPoints, 0) /
          kittyCapturedLegs.length
        : 0,
    totalRuleViolations: allViolations.length,
    allViolations,
  };
}
