import { Card, Combo, ComboType, JokerType, Suit, TrumpInfo } from "../types";
import {
  calculateCardStrategicValue,
  getRankValue,
  isTrump,
} from "./cardValue";

/**
 * Tractor Detection Module
 *
 * Implements unified tractor-rank system for detecting all types of tractors:
 * 1. Regular same-suit tractors (e.g., 6♠-6♠ + 7♠-7♠)
 * 2. Rank-skip tractors (e.g., 6♠-6♠ + 8♠-8♠ when 7 is trump rank)
 * 3. Trump cross-suit tractors (e.g., 2♠-2♠ + 2♥-2♥ when trump suit Spades)
 * 4. Joker tractors (e.g., SJ-SJ + BJ-BJ)
 *
 * The tractor-rank system assigns consecutive numbers to cards that can form tractors,
 * making it easy to detect all tractor types with unified logic.
 */

// Get tractor rank for a card - unified ranking system for tractor detection
export const getTractorRank = (card: Card, trumpInfo: TrumpInfo): number => {
  // Jokers have highest tractor ranks
  if (card.joker === JokerType.Big) return 1018; // Above all suits
  if (card.joker === JokerType.Small) return 1017; // Above all suits

  // Trump rank cards - special handling for cross-suit combinations & No-Trump
  const hasTrumpSuit =
    trumpInfo.trumpSuit !== undefined && trumpInfo.trumpSuit !== Suit.None;
  if (card.rank === trumpInfo.trumpRank) {
    if (!hasTrumpSuit || card.suit === trumpInfo.trumpSuit) {
      return 1016; // Trump suit rank (or No-Trump rank, adjacent to Small Joker 1017)
    } else {
      return 1015; // Off-suit trump rank - all get same rank so they DON'T form tractors with each other
    }
  }

  // Regular cards - adjust for trump rank gaps + suit-based offset
  const baseRankValue = getRankValue(card.rank);
  const trumpRankValue = getRankValue(trumpInfo.trumpRank);

  // If this card's rank is lower than trump rank, shift it up by 1
  // This creates the "bridge" effect for rank-skip tractors
  let adjustedRank = baseRankValue;
  if (baseRankValue < trumpRankValue) {
    adjustedRank = baseRankValue + 1;
  }

  // Add suit-based offset to prevent cross-suit combinations
  const suitOffset = getSuitOffset(card.suit, trumpInfo);
  return adjustedRank + suitOffset;
};

// Get suit-based offset to ensure suit separation
const getSuitOffset = (suit: Suit, trumpInfo: TrumpInfo): number => {
  if (
    trumpInfo.trumpSuit &&
    trumpInfo.trumpSuit !== Suit.None &&
    suit === trumpInfo.trumpSuit
  ) {
    return 1000; // Trump suit cards get special trump offset
  }

  switch (suit) {
    case Suit.Spades:
      return 0;
    case Suit.Hearts:
      return 100;
    case Suit.Clubs:
      return 200;
    case Suit.Diamonds:
      return 300;
    default:
      return 400; // Fallback for Suit.None (joker context)
  }
};

// Find all tractors using unified tractor rank system
export const findAllTractors = (
  cards: Card[],
  trumpInfo: TrumpInfo,
): Combo[] => {
  const combos: Combo[] = [];

  // Group all cards by their tractor context
  const cardsByTractorContext: Record<string, Card[]> = {};

  cards.forEach((card) => {
    const contextKey = isTrump(card, trumpInfo) ? Suit.None : card.suit;

    if (!cardsByTractorContext[contextKey]) {
      cardsByTractorContext[contextKey] = [];
    }
    cardsByTractorContext[contextKey].push(card);
  });

  // Find tractors within each context
  Object.values(cardsByTractorContext).forEach((contextCards) => {
    const contextTractors = findTractorsInContext(contextCards, trumpInfo);
    combos.push(...contextTractors);
  });

  return combos;
};

// Find tractors within a specific context using tractor ranks
export const findTractorsInContext = (
  cards: Card[],
  trumpInfo: TrumpInfo,
): Combo[] => {
  const combos: Combo[] = [];

  // Group cards by tractor rank
  const cardsByTractorRank: Record<number, Card[]> = {};

  cards.forEach((card) => {
    const rank = getTractorRank(card, trumpInfo);
    if (!cardsByTractorRank[rank]) {
      cardsByTractorRank[rank] = [];
    }
    cardsByTractorRank[rank].push(card);
  });

  // Find pairs at each tractor rank level using cardId-based identity matching
  const pairs: { rank: number; cards: Card[] }[] = [];
  Object.entries(cardsByTractorRank).forEach(([rank, rankCards]) => {
    if (rankCards.length >= 2) {
      // Group by cardId within the same tractor rank to find truly identical pairs
      const cardsByIdentity: Record<string, Card[]> = {};

      rankCards.forEach((card) => {
        const identityKey = card.commonId;
        if (!cardsByIdentity[identityKey]) {
          cardsByIdentity[identityKey] = [];
        }
        cardsByIdentity[identityKey].push(card);
      });

      // Only create pairs from cards with identical cardId
      Object.values(cardsByIdentity).forEach((identicalCards) => {
        if (identicalCards.length >= 2) {
          for (let i = 0; i < identicalCards.length - 1; i += 2) {
            // Verify identity using isIdenticalTo() method
            if (identicalCards[i].isIdenticalTo(identicalCards[i + 1])) {
              pairs.push({
                rank: parseInt(rank),
                cards: [identicalCards[i], identicalCards[i + 1]],
              });
            }
          }
        }
      });
    }
  });

  // Group pairs by tractor rank so duplicate ranks (e.g. multiple off-suit trump-rank pairs at 1015)
  // never break consecutive spans and never pair with each other.
  const pairsByRank = new Map<number, Card[][]>();
  pairs.forEach((pair) => {
    const bucket = pairsByRank.get(pair.rank);
    if (bucket) {
      bucket.push(pair.cards);
    } else {
      pairsByRank.set(pair.rank, [pair.cards]);
    }
  });

  const sortedRanks = Array.from(pairsByRank.keys()).sort((a, b) => a - b);

  // Emit Cartesian product choosing 1 pair per rank bucket for every consecutive run of length >= 2
  const emitRunTractors = (
    runRanks: number[],
    index: number,
    chosenPairs: Card[][],
  ): void => {
    if (index === runRanks.length) {
      const tractorCards = chosenPairs.flat();
      const value = Math.max(
        ...chosenPairs.map((pairCards) =>
          calculateCardStrategicValue(pairCards[0], trumpInfo, "basic"),
        ),
      );
      combos.push({
        type: ComboType.Tractor,
        cards: tractorCards,
        value,
      });
      return;
    }

    const bucket = pairsByRank.get(runRanks[index]);
    if (!bucket) return;
    for (const pairCards of bucket) {
      chosenPairs.push(pairCards);
      emitRunTractors(runRanks, index + 1, chosenPairs);
      chosenPairs.pop();
    }
  };

  for (let startIdx = 0; startIdx < sortedRanks.length; startIdx++) {
    for (let endIdx = startIdx + 1; endIdx < sortedRanks.length; endIdx++) {
      if (sortedRanks[endIdx] - sortedRanks[endIdx - 1] !== 1) {
        break;
      }
      const runRanks = sortedRanks.slice(startIdx, endIdx + 1);
      emitRunTractors(runRanks, 0, []);
    }
  }

  return combos;
};

// Check if given cards form a valid tractor
export const isValidTractor = (
  cards: Card[],
  trumpInfo: TrumpInfo,
): boolean => {
  if (cards.length < 4 || cards.length % 2 !== 0) {
    return false; // Must have even number of cards, at least 4
  }

  const tractors = findAllTractors(cards, trumpInfo);

  // Check if there's a tractor that uses all the cards
  return tractors.some(
    (tractor) =>
      tractor.cards.length === cards.length &&
      tractor.cards.every((tractorCard) =>
        cards.some((card) => card.id === tractorCard.id),
      ),
  );
};
