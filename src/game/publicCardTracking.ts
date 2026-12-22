import {
  Card,
  ComboType,
  GameState,
  JokerType,
  PlayableSuit,
  PlayerId,
  Rank,
  Suit,
  Trick,
  TrumpInfo,
} from "../types";
import { isTrump } from "./cardValue";
import { getComboType } from "./comboDetection";

/**
 * Pure game-layer public card tracking and canonical combo helpers.
 *
 * Strictly zero dependencies on `src/ai/` so rules validation and AI perception
 * share exact public-information primitives without inverted imports.
 */

export interface PublicPlayerVoids {
  suitVoids: Set<PlayableSuit>;
  trumpVoid: boolean;
}

export interface PrecomputedMultiComboContext {
  playedCards?: Card[];
  suitVoidsByPlayer?: Record<string, Set<PlayableSuit>>;
}

const ALL_PLAYABLE_SUITS: readonly PlayableSuit[] = [
  Suit.Spades,
  Suit.Hearts,
  Suit.Diamonds,
  Suit.Clubs,
];

/**
 * Canonical grouping of cards by `commonId` (identical suit/rank or joker).
 */
export function groupCardsByCommonId(cards: Card[]): Map<string, Card[]> {
  const groups = new Map<string, Card[]>();
  for (const card of cards) {
    const existing = groups.get(card.commonId);
    if (existing) {
      existing.push(card);
    } else {
      groups.set(card.commonId, [card]);
    }
  }
  return groups;
}

/**
 * Canonical pair extractor: returns every pair of identical cards (`length === 2`).
 */
export function findPairsInCardList(cards: Card[]): Card[][] {
  const groups = groupCardsByCommonId(cards);
  const pairs: Card[][] = [];
  groups.forEach((groupCards) => {
    if (groupCards.length === 2) {
      pairs.push([groupCards[0], groupCards[1]]);
    }
  });
  return pairs;
}

/**
 * Generate all cards belonging to a non-trump suit (24 cards) or the Trump Group
 * (`Suit.None`: 36 cards for suited trump, 12 cards for No-Trump) in a 2-deck game.
 */
export function generateAllCardsForSuitOrTrump(
  suit: Suit,
  trumpInfo: TrumpInfo,
): Card[] {
  const allCards: Card[] = [];

  if (suit === Suit.None) {
    // Jokers (4 total: 2 big, 2 small)
    allCards.push(Card.createJoker(JokerType.Big, 0));
    allCards.push(Card.createJoker(JokerType.Big, 1));
    allCards.push(Card.createJoker(JokerType.Small, 0));
    allCards.push(Card.createJoker(JokerType.Small, 1));

    // Trump rank cards from all 4 suits (8 total: 2 per suit)
    for (const s of ALL_PLAYABLE_SUITS) {
      allCards.push(Card.createCard(s, trumpInfo.trumpRank, 0));
      allCards.push(Card.createCard(s, trumpInfo.trumpRank, 1));
    }

    // Trump suit cards (excluding trump rank and No-Trump, 24 total: 2 per rank)
    if (trumpInfo.trumpSuit && trumpInfo.trumpSuit !== Suit.None) {
      const trumpSuit = trumpInfo.trumpSuit;
      for (const rank of Object.values(Rank)) {
        if (rank !== Rank.None && rank !== trumpInfo.trumpRank) {
          allCards.push(Card.createCard(trumpSuit, rank, 0));
          allCards.push(Card.createCard(trumpSuit, rank, 1));
        }
      }
    }
  } else {
    // Specific non-trump suit (excluding trump rank cards, 24 total: 2 per rank)
    for (const rank of Object.values(Rank)) {
      if (rank !== Rank.None && rank !== trumpInfo.trumpRank) {
        allCards.push(Card.createCard(suit, rank, 0));
        allCards.push(Card.createCard(suit, rank, 1));
      }
    }
  }

  return allCards;
}

/**
 * Collect all publicly played cards from completed tricks and the active trick,
 * deduplicated by deck-specific `card.id`.
 */
export function collectPlayedCards(gameState: GameState): Card[] {
  const seenIds = new Set<string>();
  const played: Card[] = [];

  const addTrick = (trick: Trick): void => {
    for (const play of trick.plays) {
      for (const card of play.cards) {
        if (!seenIds.has(card.id)) {
          seenIds.add(card.id);
          played.push(card);
        }
      }
    }
  };

  for (const trick of gameState.tricks) {
    addTrick(trick);
  }
  if (gameState.currentTrick) {
    addTrick(gameState.currentTrick);
  }

  return played;
}

/**
 * Pure public-history void deduction (completed tricks + active trick).
 * Never inspects private hands or kitty cards.
 */
export function inferPublicSuitVoids(
  gameState: GameState,
): Record<string, PublicPlayerVoids> {
  const voidsByPlayer: Record<string, PublicPlayerVoids> = {};
  for (const player of gameState.players) {
    voidsByPlayer[player.id] = {
      suitVoids: new Set<PlayableSuit>(),
      trumpVoid: false,
    };
  }

  const trumpInfo = gameState.trumpInfo;

  const inspectTrick = (trick: Trick): void => {
    const leadCard = trick.plays[0]?.cards[0];
    if (!leadCard) {
      return;
    }
    const leadSuit = !isTrump(leadCard, trumpInfo) ? leadCard.suit : null;

    for (let i = 1; i < trick.plays.length; i++) {
      const play = trick.plays[i];
      const playerVoids = voidsByPlayer[play.playerId];
      if (!playerVoids) {
        continue;
      }

      for (const card of play.cards) {
        if (leadSuit) {
          if (card.suit !== leadSuit || isTrump(card, trumpInfo)) {
            playerVoids.suitVoids.add(leadSuit as PlayableSuit);
          }
        } else if (!isTrump(card, trumpInfo)) {
          playerVoids.trumpVoid = true;
        }
      }
    }
  };

  for (const trick of gameState.tricks) {
    inspectTrick(trick);
  }
  if (gameState.currentTrick) {
    inspectTrick(gameState.currentTrick);
  }

  return voidsByPlayer;
}

/**
 * Returns true if `cards` has the structural shape of a same-suit non-trump
 * multi-combo (2+ cards, all from the same non-trump suit, not a straight combo).
 */
export function isMultiComboShape(
  cards: Card[],
  trumpInfo: TrumpInfo,
): boolean {
  if (cards.length < 2) {
    return false;
  }
  if (getComboType(cards, trumpInfo) !== ComboType.Invalid) {
    return false;
  }
  const firstSuit = cards[0].suit;
  if (firstSuit === Suit.None) {
    return false;
  }
  return cards.every(
    (card) => !isTrump(card, trumpInfo) && card.suit === firstSuit,
  );
}

/**
 * Classify a play into Single, Pair, Tractor, MultiCombo, or Invalid.
 * Preserves `getComboType()` strictly for straight combos.
 */
export function classifyComboType(
  cards: Card[],
  trumpInfo: TrumpInfo,
): ComboType {
  const straightType = getComboType(cards, trumpInfo);
  if (straightType !== ComboType.Invalid) {
    return straightType;
  }
  if (isMultiComboShape(cards, trumpInfo)) {
    return ComboType.MultiCombo;
  }
  return ComboType.Invalid;
}

/**
 * Find the cards belonging to the current trick winner from a pre-checked playerId,
 * or empty array if unavailable.
 */
export function getWinningCardsByPlayerId(
  trick: Trick | null | undefined,
  winnerId: PlayerId | undefined,
): Card[] {
  if (!trick || trick.plays.length === 0) {
    return [];
  }
  if (winnerId) {
    const match = trick.plays.find((play) => play.playerId === winnerId);
    if (match) {
      return match.cards;
    }
  }
  return trick.plays[0]?.cards ?? [];
}
