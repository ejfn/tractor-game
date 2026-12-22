import {
  canBeatCombo,
  compareTrumpMultiCombos,
} from "../../game/cardComparison";
import { calculateCardStrategicValue, isTrump } from "../../game/cardValue";
import { countPairs } from "../../game/comboDetection";
import { calculateKittyPoints } from "../../game/kittyManager";
import {
  classifyComboType,
  findPairsInCardList,
  groupCardsByCommonId,
} from "../../game/publicCardTracking";
import { findAllTractors } from "../../game/tractorLogic";
import {
  Card,
  ComboType,
  GameState,
  PlayerId,
  Suit,
  TeamId,
  TrumpInfo,
} from "../../types";
import { buildLegalFollowingFallback } from "../following/routingLogic";
import {
  SuitAvailabilityResult,
  analyzeSuitAvailability,
} from "../following/suitAvailabilityAnalysis";
import { SampledWorld } from "./beliefSampler";
import { getMoveSignature } from "./searchConfig";

/**
 * Lightweight zero-logger simulation state for endgame alpha-beta and PIMC rollouts.
 *
 * Shares immutable `Card` references and avoids `cloneGameState`, `processPlay`,
 * and `isValidPlay` inside search nodes.
 */

export interface SimTrickPlay {
  playerIndex: number;
  cards: Card[];
}

export interface SimState {
  hands: Card[][];
  playerIds: PlayerId[];
  teams: TeamId[];
  attackingTeamId: TeamId;
  defendingTeamId: TeamId;
  observerTeamId: TeamId;
  kittyCards: Card[];
  trumpInfo: TrumpInfo;
  attackingPoints: number;
  trickLeaderIndex: number;
  turnIndex: number;
  trickPlays: SimTrickPlay[];
  trickWinnerIndex: number;
  trickPoints: number;
  isTerminal: boolean;
  kittyBonusApplied: boolean;
  tricksCompleted: number;
}

function doesPlayBeatCurrentWinner(
  proposedCards: Card[],
  currentWinnerCards: Card[],
  leadingCards: Card[],
  trumpInfo: TrumpInfo,
): boolean {
  const leadingType = classifyComboType(leadingCards, trumpInfo);
  if (leadingType === ComboType.MultiCombo) {
    const proposedAllTrump = proposedCards.every((c) => isTrump(c, trumpInfo));
    if (!proposedAllTrump) {
      return false;
    }
    return compareTrumpMultiCombos(
      proposedCards,
      currentWinnerCards,
      trumpInfo,
      leadingCards,
    );
  }
  return canBeatCombo(proposedCards, currentWinnerCards, trumpInfo);
}

function sumCardPoints(cards: Card[]): number {
  let pts = 0;
  for (const c of cards) {
    pts += c.points;
  }
  return pts;
}

function getCardValue(card: Card, trumpInfo: TrumpInfo): number {
  return calculateCardStrategicValue(card, trumpInfo, "basic");
}

function getComboMinValue(cards: Card[], trumpInfo: TrumpInfo): number {
  let minVal = Number.POSITIVE_INFINITY;
  for (const c of cards) {
    const v = getCardValue(c, trumpInfo);
    if (v < minVal) minVal = v;
  }
  return Number.isFinite(minVal) ? minVal : 0;
}

function removeCardsFromHand(hand: Card[], toRemove: Card[]): Card[] {
  const removeIds = new Set<string>(toRemove.map((c) => c.id));
  return hand.filter((c) => !removeIds.has(c.id));
}

function computeShengjiAttackingLevel(attackingPoints: number): number {
  if (attackingPoints <= 0) return -3; // Defenders +3
  if (attackingPoints < 40) return -2; // Defenders +2
  if (attackingPoints < 80) return -1; // Defenders +1
  if (attackingPoints < 120) return 0; // Attackers flip (+0)
  if (attackingPoints < 160) return 1; // Attackers +1
  if (attackingPoints < 200) return 2; // Attackers +2
  return 3; // Attackers +3
}

/**
 * Create a lightweight `SimState` from a real `GameState` and sampled belief world.
 */
export function createSimStateFromWorld(
  gameState: GameState,
  world: SampledWorld,
  observerId: PlayerId,
): SimState {
  const playerIds = gameState.players.map((p) => p.id);
  const teams = gameState.players.map((p) => p.team);
  const attackingTeam = gameState.teams.find((t) => !t.isDefending);
  const defendingTeam = gameState.teams.find((t) => t.isDefending);
  const observerIdx = playerIds.indexOf(observerId);
  const attackingTeamId = attackingTeam ? attackingTeam.id : TeamId.A;
  const defendingTeamId = defendingTeam ? defendingTeam.id : TeamId.B;
  const observerTeamId =
    observerIdx !== -1 ? teams[observerIdx] : attackingTeamId;

  const hands = playerIds.map((id) => [...(world.hands[id] ?? [])]);
  const attackingPoints = attackingTeam ? attackingTeam.points : 0;

  const activePlays = gameState.currentTrick?.plays ?? [];
  const trickPlays: SimTrickPlay[] = [];
  let trickLeaderIndex = observerIdx !== -1 ? observerIdx : 0;
  let trickWinnerIndex = trickLeaderIndex;
  let trickPoints = 0;

  if (activePlays.length > 0) {
    const leadingCards = activePlays[0].cards;
    trickLeaderIndex = playerIds.indexOf(activePlays[0].playerId);
    if (trickLeaderIndex === -1) trickLeaderIndex = 0;
    trickWinnerIndex = trickLeaderIndex;
    let winningCards = leadingCards;

    for (let i = 0; i < activePlays.length; i++) {
      const play = activePlays[i];
      const pIdx = playerIds.indexOf(play.playerId);
      if (pIdx === -1) continue;
      trickPlays.push({ playerIndex: pIdx, cards: play.cards });
      trickPoints += sumCardPoints(play.cards);

      if (i > 0) {
        if (
          doesPlayBeatCurrentWinner(
            play.cards,
            winningCards,
            leadingCards,
            gameState.trumpInfo,
          )
        ) {
          trickWinnerIndex = pIdx;
          winningCards = play.cards;
        }
      }
    }
  }

  return {
    hands,
    playerIds,
    teams,
    attackingTeamId,
    defendingTeamId,
    observerTeamId,
    kittyCards: [...world.kittyCards],
    trumpInfo: gameState.trumpInfo,
    attackingPoints,
    trickLeaderIndex,
    turnIndex: observerIdx !== -1 ? observerIdx : 0,
    trickPlays,
    trickWinnerIndex,
    trickPoints,
    isTerminal: hands.every((h) => h.length === 0),
    kittyBonusApplied: false,
    tricksCompleted: gameState.tricks.length,
  };
}

/**
 * Pure transition: apply `cards` for `state.turnIndex` and return the next `SimState`.
 */
export function applySimMove(state: SimState, cards: Card[]): SimState {
  const actorIdx = state.turnIndex;
  const nextHands = state.hands.map((hand, idx) =>
    idx === actorIdx ? removeCardsFromHand(hand, cards) : hand,
  );
  const nextTrickPlays: SimTrickPlay[] = [
    ...state.trickPlays,
    { playerIndex: actorIdx, cards },
  ];
  const nextTrickPoints = state.trickPoints + sumCardPoints(cards);

  let nextLeaderIdx = state.trickLeaderIndex;
  let nextWinnerIdx = state.trickWinnerIndex;

  if (nextTrickPlays.length === 1) {
    nextLeaderIdx = actorIdx;
    nextWinnerIdx = actorIdx;
  } else {
    const leadingCards = nextTrickPlays[0].cards;
    const winnerPlay = nextTrickPlays.find(
      (p) => p.playerIndex === state.trickWinnerIndex,
    );
    const winningCards = winnerPlay ? winnerPlay.cards : leadingCards;
    if (
      doesPlayBeatCurrentWinner(
        cards,
        winningCards,
        leadingCards,
        state.trumpInfo,
      )
    ) {
      nextWinnerIdx = actorIdx;
    }
  }

  if (nextTrickPlays.length < 4) {
    return {
      ...state,
      hands: nextHands,
      trickLeaderIndex: nextLeaderIdx,
      turnIndex: (actorIdx + 1) % 4,
      trickPlays: nextTrickPlays,
      trickWinnerIndex: nextWinnerIdx,
      trickPoints: nextTrickPoints,
    };
  }

  // Trick complete
  const leadingCards = nextTrickPlays[0].cards;
  const winningTeam = state.teams[nextWinnerIdx];
  let nextAttackingPoints = state.attackingPoints;
  if (winningTeam === state.attackingTeamId) {
    nextAttackingPoints += nextTrickPoints;
  }

  // Exact Shengji final-trick check: all 4 hands empty
  const isTerminal = nextHands.every((h) => h.length === 0);
  let kittyBonusApplied = state.kittyBonusApplied;
  if (
    isTerminal &&
    !kittyBonusApplied &&
    winningTeam === state.attackingTeamId
  ) {
    const multiplier = Math.pow(2, countPairs(leadingCards) + 1);
    const kittyPoints = calculateKittyPoints(state.kittyCards);
    nextAttackingPoints += kittyPoints * multiplier;
    kittyBonusApplied = true;
  }

  return {
    ...state,
    hands: nextHands,
    attackingPoints: nextAttackingPoints,
    trickLeaderIndex: nextWinnerIdx,
    turnIndex: nextWinnerIdx,
    trickPlays: [],
    trickWinnerIndex: nextWinnerIdx,
    trickPoints: 0,
    isTerminal,
    kittyBonusApplied,
    tricksCompleted: state.tricksCompleted + 1,
  };
}

/**
 * Exact terminal utility from `observerTeamId`'s perspective.
 * Combines raw attacking points with a strong Shengji upgrade-boundary bonus.
 */
export function evaluateSimTerminal(
  state: SimState,
  observerTeamId: TeamId,
): number {
  const atkPts = state.attackingPoints;
  const atkLevel = computeShengjiAttackingLevel(atkPts);
  const atkScore = atkPts + atkLevel * 60;
  return observerTeamId === state.attackingTeamId ? atkScore : -atkScore;
}

/**
 * Non-terminal heuristic leaf evaluation at the PIMC rollout horizon.
 */
export function evaluateSimLeaf(
  state: SimState,
  observerTeamId: TeamId,
): number {
  if (state.isTerminal) {
    return evaluateSimTerminal(state, observerTeamId);
  }

  const atkPts = state.attackingPoints;
  // Smooth boundary bonus: full credit for achieved levels plus partial slope near 80
  const atkLevel = computeShengjiAttackingLevel(atkPts);
  const near80Bonus = atkPts >= 55 && atkPts < 80 ? (atkPts - 55) * 0.8 : 0;
  const rawScore = atkPts + atkLevel * 45 + near80Bonus;
  let score = observerTeamId === state.attackingTeamId ? rawScore : -rawScore;

  // Remaining hand control & trump strength
  for (let i = 0; i < state.hands.length; i++) {
    const sign = state.teams[i] === observerTeamId ? 1 : -1;
    const hand = state.hands[i];
    let handValue = 0;
    for (const card of hand) {
      if (isTrump(card, state.trumpInfo)) {
        const val = getCardValue(card, state.trumpInfo);
        if (val >= 1000) handValue += 14;
        else if (val >= 999) handValue += 11;
        else if (val >= 170) handValue += 8;
        else handValue += 4;
      } else if (card.rank === "A") {
        handValue += 3.5;
      }
    }
    const pairBonus = findPairsInCardList(hand).length * 4;
    score += sign * (handValue + pairBonus);
  }

  // Tempo / lead initiative
  const leadSign = state.teams[state.turnIndex] === observerTeamId ? 1 : -1;
  score += leadSign * 6;

  return score;
}

function dedupeMoves(moves: Card[][]): Card[][] {
  const seen = new Set<string>();
  const unique: Card[][] = [];
  for (const move of moves) {
    if (move.length === 0) continue;
    const sig = getMoveSignature(move);
    if (seen.has(sig)) continue;
    seen.add(sig);
    unique.push(move);
  }
  return unique;
}

function pickDiverseSubset(
  pool: Card[],
  count: number,
  trumpInfo: TrumpInfo,
): Card[][] {
  if (count <= 0 || pool.length === 0) return [];
  if (count >= pool.length) return [pool.slice(0, count)];

  const sortedLowZero = [...pool].sort((a, b) => {
    const ptDiff = a.points - b.points;
    if (ptDiff !== 0) return ptDiff;
    const trDiff =
      (isTrump(a, trumpInfo) ? 1 : 0) - (isTrump(b, trumpInfo) ? 1 : 0);
    if (trDiff !== 0) return trDiff;
    return getCardValue(a, trumpInfo) - getCardValue(b, trumpInfo);
  });

  const sortedHighPts = [...pool].sort((a, b) => {
    const ptDiff = b.points - a.points;
    if (ptDiff !== 0) return ptDiff;
    const trDiff =
      (isTrump(a, trumpInfo) ? 1 : 0) - (isTrump(b, trumpInfo) ? 1 : 0);
    if (trDiff !== 0) return trDiff;
    return getCardValue(a, trumpInfo) - getCardValue(b, trumpInfo);
  });

  const sortedLowTrump = [...pool].sort((a, b) => {
    const trDiff =
      (isTrump(b, trumpInfo) ? 1 : 0) - (isTrump(a, trumpInfo) ? 1 : 0);
    if (trDiff !== 0) return trDiff;
    return getCardValue(a, trumpInfo) - getCardValue(b, trumpInfo);
  });

  const sortedHighValue = [...pool].sort(
    (a, b) => getCardValue(b, trumpInfo) - getCardValue(a, trumpInfo),
  );

  // Also preserve pairs intact when discarding >= 2 cards
  const results: Card[][] = [
    sortedLowZero.slice(0, count),
    sortedHighPts.slice(0, count),
    sortedLowTrump.slice(0, count),
    sortedHighValue.slice(0, count),
  ];

  // Try choosing a non-breaking low subset if pool has pairs
  if (count < pool.length) {
    const groups = groupCardsByCommonId(pool);
    const singles = sortedLowZero.filter(
      (c) => (groups.get(c.commonId)?.length ?? 0) === 1,
    );
    if (singles.length >= count) {
      results.push(singles.slice(0, count));
    }
  }

  return dedupeMoves(results);
}

/**
 * Generate forced-pair-respecting subsets for `enough_remaining` scenarios.
 */
function generateEnoughRemainingMoves(
  remainingCards: Card[],
  requiredLength: number,
  trumpInfo: TrumpInfo,
  maxMoves: number,
): Card[][] {
  const heldPairs = findPairsInCardList(remainingCards);
  const requiredPairs = Math.min(
    heldPairs.length,
    Math.floor(requiredLength / 2),
  );

  if (requiredPairs === 0) {
    return pickDiverseSubset(remainingCards, requiredLength, trumpInfo).slice(
      0,
      maxMoves,
    );
  }

  // Forced single choice when exact pairs fill the requirement
  if (
    heldPairs.length === requiredPairs &&
    requiredPairs * 2 === requiredLength
  ) {
    return [heldPairs.flat()];
  }

  const moves: Card[][] = [];
  // Enumerate up to a small cap of pair selections
  const pairLimit = Math.min(heldPairs.length, 4);
  const choosePairs = (startIdx: number, chosenPairs: Card[][]): void => {
    if (moves.length >= maxMoves * 2) return;
    if (chosenPairs.length === requiredPairs) {
      const pairCards = chosenPairs.flat();
      const usedIds = new Set<string>(pairCards.map((c) => c.id));
      const leftover = remainingCards.filter((c) => !usedIds.has(c.id));
      const extraNeeded = requiredLength - pairCards.length;
      if (extraNeeded === 0) {
        moves.push(pairCards);
      } else {
        for (const extra of pickDiverseSubset(
          leftover,
          extraNeeded,
          trumpInfo,
        )) {
          moves.push([...pairCards, ...extra]);
        }
      }
      return;
    }
    for (let i = startIdx; i < pairLimit; i++) {
      choosePairs(i + 1, [...chosenPairs, heldPairs[i]]);
    }
  };
  choosePairs(0, []);

  return dedupeMoves(moves).slice(0, maxMoves);
}

/**
 * Generate legal, deduplicated, move-ordered candidate plays for `state.turnIndex`.
 */
export function generateLegalSimMoves(
  state: SimState,
  maxMoves = 8,
  precomputedAnalysis?: SuitAvailabilityResult,
): Card[][] {
  const hand = state.hands[state.turnIndex];
  if (hand.length === 0) return [];
  const trumpInfo = state.trumpInfo;

  // Leading: emit safe legal straight combos (tractors, pairs, singles)
  if (state.trickPlays.length === 0) {
    const candidates: Card[][] = [];
    const tractors = findAllTractors(hand, trumpInfo);
    for (const tractor of tractors) {
      candidates.push(tractor.cards);
    }
    const pairs = findPairsInCardList(hand);
    for (const pair of pairs) {
      candidates.push(pair);
    }
    // Order singles: non-trump aces/high bosses, low 0-pt exits, trumps
    const singles = [...hand].sort((a, b) => {
      const aTrump = isTrump(a, trumpInfo);
      const bTrump = isTrump(b, trumpInfo);
      if (aTrump !== bTrump) return aTrump ? 1 : -1;
      const aVal = getCardValue(a, trumpInfo);
      const bVal = getCardValue(b, trumpInfo);
      if (aVal !== bVal) return bVal - aVal;
      return a.points - b.points;
    });
    for (const card of singles) {
      candidates.push([card]);
    }

    const unique = dedupeMoves(candidates);
    if (unique.length <= maxMoves) {
      return unique;
    }
    // Keep up to 2 tractors, 2 pairs, top high singles, and lowest 0-pt single
    const selected: Card[][] = [];
    const addUnique = (m: Card[]) => {
      const sig = getMoveSignature(m);
      if (!selected.some((s) => getMoveSignature(s) === sig)) {
        selected.push(m);
      }
    };
    for (const t of dedupeMoves(tractors.map((x) => x.cards)).slice(0, 2)) {
      addUnique(t);
    }
    for (const p of dedupeMoves(pairs).slice(0, 2)) {
      addUnique(p);
    }
    const lowZero = [...hand]
      .filter((c) => c.points === 0 && !isTrump(c, trumpInfo))
      .sort((a, b) => getCardValue(a, trumpInfo) - getCardValue(b, trumpInfo));
    if (lowZero.length > 0) addUnique([lowZero[0]]);
    for (const m of unique) {
      if (selected.length >= maxMoves) break;
      addUnique(m);
    }
    return selected.slice(0, maxMoves);
  }

  // Following
  const leadingCards = state.trickPlays[0].cards;
  if (hand.length <= leadingCards.length) {
    return [[...hand]];
  }

  const leadingComboType = classifyComboType(leadingCards, trumpInfo);
  if (leadingComboType === ComboType.MultiCombo) {
    return [buildLegalFollowingFallback(hand, leadingCards, trumpInfo)];
  }

  const analysis =
    precomputedAnalysis ??
    analyzeSuitAvailability(leadingCards, hand, trumpInfo);
  const winnerPlay = state.trickPlays.find(
    (p) => p.playerIndex === state.trickWinnerIndex,
  );
  const winningCards = winnerPlay ? winnerPlay.cards : leadingCards;
  const isTeammateWinning =
    state.teams[state.trickWinnerIndex] === state.teams[state.turnIndex];

  if (analysis.scenario === "valid_combos") {
    const uniqueCombos = dedupeMoves(analysis.validCombos.map((c) => c.cards));
    const winners = uniqueCombos
      .filter((c) => canBeatCombo(c, winningCards, trumpInfo))
      .sort(
        (a, b) =>
          getComboMinValue(a, trumpInfo) - getComboMinValue(b, trumpInfo),
      );
    const losers = uniqueCombos.filter(
      (c) => !canBeatCombo(c, winningCards, trumpInfo),
    );
    const ordered: Card[][] = [];
    if (isTeammateWinning) {
      // Teammate winning: prefer feeding points or dumping 0-pt low cards first
      const highPtLosers = [...losers]
        .filter((c) => sumCardPoints(c) > 0)
        .sort((a, b) => sumCardPoints(b) - sumCardPoints(a));
      const zeroLosers = [...losers]
        .filter((c) => sumCardPoints(c) === 0)
        .sort(
          (a, b) =>
            getComboMinValue(a, trumpInfo) - getComboMinValue(b, trumpInfo),
        );
      ordered.push(...highPtLosers, ...zeroLosers, ...winners);
    } else {
      // Opponent winning: try cheapest winning move first, then lowest 0-pt loser
      const zeroLosers = [...losers]
        .filter((c) => sumCardPoints(c) === 0)
        .sort(
          (a, b) =>
            getComboMinValue(a, trumpInfo) - getComboMinValue(b, trumpInfo),
        );
      const ptLosers = [...losers]
        .filter((c) => sumCardPoints(c) > 0)
        .sort((a, b) => sumCardPoints(a) - sumCardPoints(b));
      ordered.push(...winners, ...zeroLosers, ...ptLosers);
    }
    return ordered.slice(0, maxMoves);
  }

  if (analysis.scenario === "enough_remaining") {
    return generateEnoughRemainingMoves(
      analysis.remainingCards,
      analysis.requiredLength,
      trumpInfo,
      maxMoves,
    );
  }

  if (analysis.scenario === "insufficient") {
    const forced = analysis.remainingCards;
    const forcedIds = new Set<string>(forced.map((c) => c.id));
    const fillPool = hand.filter((c) => !forcedIds.has(c.id));
    const fillNeeded = analysis.requiredLength - forced.length;
    const fillChoices = pickDiverseSubset(fillPool, fillNeeded, trumpInfo);
    return dedupeMoves(fillChoices.map((fill) => [...forced, ...fill])).slice(
      0,
      maxMoves,
    );
  }

  // Scenario: void
  const moves: Card[][] = [];
  if (analysis.leadingSuit !== Suit.None) {
    const trumpAnalysis = analyzeSuitAvailability(
      leadingCards,
      hand,
      trumpInfo,
      Suit.None,
    );
    const ruffWinners = dedupeMoves(
      trumpAnalysis.validCombos
        .map((c) => c.cards)
        .filter((c) => canBeatCombo(c, winningCards, trumpInfo)),
    ).sort(
      (a, b) => getComboMinValue(a, trumpInfo) - getComboMinValue(b, trumpInfo),
    );
    moves.push(...ruffWinners.slice(0, Math.max(2, Math.floor(maxMoves / 2))));
  }

  const offSuit = hand.filter((c) => !isTrump(c, trumpInfo));
  const discardPool =
    offSuit.length >= analysis.requiredLength ? offSuit : hand;
  const sluffs = pickDiverseSubset(
    discardPool,
    analysis.requiredLength,
    trumpInfo,
  );
  moves.push(...sluffs);

  const unique = dedupeMoves(moves);
  if (unique.length === 0) {
    return [
      buildLegalFollowingFallback(hand, leadingCards, trumpInfo, analysis),
    ];
  }
  return unique.slice(0, maxMoves);
}
