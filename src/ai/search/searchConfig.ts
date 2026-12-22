import { GameState, PlayerId, Suit } from "../../types";
import { AIPerception } from "../perception/types";

/**
 * Configuration and deterministic safety gates for belief-consistent
 * endgame alpha-beta search and mid-game PIMC rollouts.
 */

export interface SearchConfig {
  enabled: boolean;
  /** Maximum hand size / tricks remaining for exact-style endgame alpha-beta. */
  endgameMaxTricks: number;
  /** Number of determinized worlds sampled during endgame alpha-beta search. */
  endgameWorlds: number;
  /** Node cap per world inside endgame alpha-beta search. */
  endgameNodeLimit: number;
  /** Number of determinized worlds sampled during mid-game PIMC rollouts. */
  pimcWorlds: number;
  /** Maximum trick horizon per PIMC rollout. */
  pimcHorizonTricks: number;
  /** Maximum candidate moves compared in mid-game PIMC rollouts. */
  pimcMaxCandidates: number;
  /** Soft wall-clock deadline per AI turn (ms). */
  timeBudgetMs: number;
  /** Maximum EV gap between top-2 candidates to trigger mid-game PIMC. */
  ambiguityGapThreshold: number;
  /** Minimum completed worlds required before overriding rule-based EV pick. */
  minWorldsRequired: number;
}

export const DEFAULT_SEARCH_CONFIG: SearchConfig = {
  enabled: true,
  endgameMaxTricks: 4,
  endgameWorlds: 8,
  endgameNodeLimit: 2500,
  pimcWorlds: 12,
  pimcHorizonTricks: 2,
  pimcMaxCandidates: 3,
  timeBudgetMs: 45,
  ambiguityGapThreshold: 18,
  minWorldsRequired: 4,
};

const KITTY_SIZE = 8;
const TOTAL_DECK_CARDS = 108;

let activeSearchConfig: SearchConfig = { ...DEFAULT_SEARCH_CONFIG };

export function getSearchConfig(): SearchConfig {
  return { ...activeSearchConfig };
}

export function setSearchConfig(patch: Partial<SearchConfig>): void {
  activeSearchConfig = { ...activeSearchConfig, ...patch };
}

export function resetSearchConfig(): void {
  activeSearchConfig = { ...DEFAULT_SEARCH_CONFIG };
}

/**
 * Deterministic mulberry32 PRNG seeded from public state only.
 */
export function createDeterministicRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fnv1aMix(hash: number, str: string): number {
  let h = hash >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Compute a deterministic 32-bit hash strictly from public information and
 * the observer's own hand (never reads hidden opponent hands or hidden kitty).
 */
export function computePublicStateSeed(
  gameState: GameState,
  observerId: PlayerId,
  perception: AIPerception,
): number {
  let h = 0x811c9dc5;
  h = fnv1aMix(h, observerId);
  h = fnv1aMix(h, `r:${gameState.trumpInfo.trumpRank}`);
  h = fnv1aMix(h, `s:${gameState.trumpInfo.trumpSuit ?? Suit.None}`);
  h = fnv1aMix(h, `st:${gameState.roundStartingPlayerIndex}`);
  h = fnv1aMix(h, `p:${perception.scoreRace.attackingPoints}`);
  h = fnv1aMix(h, `t:${gameState.tricks.length}`);

  const playedIds = Array.from(perception.playedCardIds).sort();
  for (const id of playedIds) {
    h = fnv1aMix(h, id);
  }

  const ownIds = perception.observerHand.map((c) => c.id).sort();
  for (const id of ownIds) {
    h = fnv1aMix(h, `o:${id}`);
  }

  const activePlays = gameState.currentTrick?.plays ?? [];
  for (const play of activePlays) {
    h = fnv1aMix(h, `a:${play.playerId}`);
    for (const card of play.cards) {
      h = fnv1aMix(h, card.id);
    }
  }

  return h >>> 0;
}

/**
 * Count the total number of unseen cards in `perception`.
 */
export function countPerceptionUnseenCards(perception: AIPerception): number {
  let total = perception.unseenTrumps.length;
  perception.unseenBySuit.forEach((cards, suit) => {
    if (suit !== Suit.None) {
      total += cards.length;
    }
  });
  return total;
}

/**
 * Canonical order-independent signature for a move based on `commonId` multiset
 * (treats deck-0 and deck-1 copies of the same card as equivalent).
 */
export function getMoveSignature(cards: { commonId: string }[]): string {
  return cards
    .map((c) => c.commonId)
    .sort()
    .join("|");
}

/**
 * Strict structural and 108-card conservation gate.
 *
 * Ensures synthetic or mocked unit tests with partial hands or empty played
 * history bypass belief-consistent search safely and fall back to rule EV.
 */
export function canRunBeliefSearch(
  gameState: GameState,
  perception: AIPerception,
): boolean {
  const { players, currentTrick } = gameState;
  if (players.length !== 4) {
    return false;
  }

  const observerHandLength = perception.observerHand.length;
  if (observerHandLength === 0) {
    return false;
  }

  // Verify valid trick-aligned hand sizes across all 4 seats
  const activePlays = currentTrick?.plays ?? [];
  const hasActiveTrick = activePlays.length > 0;
  const leadLength = hasActiveTrick ? activePlays[0].cards.length : 0;
  const alreadyPlayedIds = new Set<PlayerId>(
    activePlays.map((p) => p.playerId),
  );

  // Observer must not have already acted in the active trick
  if (hasActiveTrick && alreadyPlayedIds.has(perception.observerId)) {
    return false;
  }

  let totalCardsInHands = 0;
  let otherHandLengthsSum = 0;

  for (const player of players) {
    const handLen = player.hand.length;
    const expectedLen =
      hasActiveTrick && alreadyPlayedIds.has(player.id)
        ? observerHandLength - leadLength
        : observerHandLength;
    if (expectedLen < 0 || handLen !== expectedLen) {
      return false;
    }
    totalCardsInHands += handLen;
    if (player.id !== perception.observerId) {
      otherHandLengthsSum += handLen;
    }
  }

  // Exact 108-card conservation: played + all 4 hands + 8 kitty === 108
  if (
    perception.playedCardIds.size + totalCardsInHands + KITTY_SIZE !==
    TOTAL_DECK_CARDS
  ) {
    return false;
  }

  // Visible kitty length must match banker ownership contract
  const hiddenKittySize = perception.isRoundStarter ? 0 : KITTY_SIZE;
  if (
    perception.isRoundStarter &&
    perception.visibleKittyCards.length !== KITTY_SIZE
  ) {
    return false;
  }

  // Unseen pool must account exactly for the 3 other seats plus hidden kitty (if any)
  const unseenPoolCount = countPerceptionUnseenCards(perception);
  if (unseenPoolCount !== otherHandLengthsSum + hiddenKittySize) {
    return false;
  }

  return true;
}
