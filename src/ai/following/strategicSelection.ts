import {
  calculateCardStrategicValue,
  isBiggestInSuit,
  isTrump,
} from "../../game/cardValue";
import { groupCardsByCommonId } from "../../game/publicCardTracking";
import { findAllTractors } from "../../game/tractorLogic";
import {
  Card,
  Combo,
  ComboType,
  PlayableSuit,
  Suit,
  TrumpInfo,
} from "../../types";

/**
 * Optional tactical hints for suit-shortening / void-creation and live boss protection.
 * Passed as a trailing optional argument so all legacy call signatures remain intact.
 */
export interface StrategicSelectionOptions {
  suitLengths?: Partial<Record<PlayableSuit, number>>;
  hasTrumpForRuffing?: boolean;
  futureBossCardIds?: Set<string>;
  isFinalTrick?: boolean;
}

/**
 * Helper function to determine if a pair combo is part of a tractor in a set of tractors
 */
function isPairInTractor(pair: Combo, tractors: Combo[]): boolean {
  if (pair.cards.length !== 2) return false;
  const cardA = pair.cards[0];
  const cardB = pair.cards[1];
  return tractors.some(
    (tractor) =>
      tractor.cards.some((c) => c.id === cardA.id) &&
      tractor.cards.some((c) => c.id === cardB.id),
  );
}

/**
 * Core combo selection function - selects combo(s) based on strategic value
 */
export function selectComboByStrategicValue(
  validCombos: Combo[],
  trumpInfo: TrumpInfo,
  mode: "contribute" | "strategic" | "basic",
  direction: "highest" | "lowest",
  requiredComboLength: number = 1,
  playerHand?: Card[],
  options?: StrategicSelectionOptions,
): Card[] {
  if (validCombos.length === 0) {
    throw new Error("selectComboByStrategicValue called with no valid combos");
  }

  // PAIR PRESERVATION: If all combos are singles, use pair-aware card selection
  const allSingles = validCombos.every((combo) => combo.cards.length === 1);
  if (allSingles) {
    const allCards = validCombos.flatMap((combo) => combo.cards);
    return selectCardsByStrategicValue(
      allCards,
      trumpInfo,
      mode,
      direction,
      requiredComboLength,
      options,
    );
  }

  // For non-single combos (pairs, tractors), use tractor-aware combo selection
  const tractors = playerHand ? findAllTractors(playerHand, trumpInfo) : [];

  const TRACTOR_PRESERVATION_PENALTY = 25;

  const comboScores = validCombos.map((combo) => {
    const isTractorPart =
      combo.type === ComboType.Pair && isPairInTractor(combo, tractors);
    const rawScore = combo.cards.reduce(
      (sum, card) => sum + calculateCardStrategicValue(card, trumpInfo, mode),
      0,
    );
    const effectiveScore =
      isTractorPart && direction === "lowest"
        ? rawScore + TRACTOR_PRESERVATION_PENALTY
        : rawScore;
    return {
      combo,
      score: effectiveScore,
      isTractorPart,
    };
  });

  comboScores.sort((a, b) => {
    if (a.score !== b.score) {
      return direction === "highest" ? b.score - a.score : a.score - b.score;
    }
    if (a.isTractorPart !== b.isTractorPart) {
      return a.isTractorPart ? 1 : -1;
    }
    return 0;
  });

  const selectedCombos = comboScores.slice(0, requiredComboLength);
  return selectedCombos.flatMap(({ combo }) => combo.cards);
}

/**
 * Core card selection function - selects cards based on strategic value.
 * Preserves pairs within tier on "lowest", protects suit bosses, and optionally
 * prefers suit-shortening / void-creation discards when `options` are supplied.
 */
export function selectCardsByStrategicValue(
  cards: Card[],
  trumpInfo: TrumpInfo,
  mode: "contribute" | "strategic" | "basic",
  direction: "highest" | "lowest",
  requiredLength: number = 1,
  options?: StrategicSelectionOptions,
): Card[] {
  if (cards.length === 0) {
    return [];
  }

  const { pairedCards, unpairedCards } = categorizePairs(cards);

  const pairPenalty = mode === "contribute" ? 8 : 16;
  const BOSS_PROTECTION_BONUS = 20;
  const SINGLETON_VOID_DISCOUNT = -12;
  const DOUBLETON_VOID_DISCOUNT = -6;

  const shouldShortenSuits =
    mode === "strategic" &&
    direction === "lowest" &&
    Boolean(options?.hasTrumpForRuffing) &&
    !options?.isFinalTrick &&
    Boolean(options?.suitLengths);

  const scoreCard = (card: Card, isPaired: boolean) => {
    const rawScore = calculateCardStrategicValue(card, trumpInfo, mode);
    const cardIsTrump = isTrump(card, trumpInfo);
    const isBoss =
      !cardIsTrump &&
      (Boolean(options?.futureBossCardIds?.has(card.id)) ||
        isBiggestInSuit(card, trumpInfo));

    const bossBonus =
      mode === "strategic" && direction === "lowest" && isBoss
        ? BOSS_PROTECTION_BONUS
        : 0;

    // Suit-shortening / void-creation discount for unpaired, non-point, non-boss off-suit cards
    let voidCreationAdjustment = 0;
    if (
      shouldShortenSuits &&
      !isPaired &&
      !cardIsTrump &&
      !isBoss &&
      card.points === 0 &&
      card.suit !== Suit.None
    ) {
      const suitLen = options?.suitLengths?.[card.suit as PlayableSuit];
      if (suitLen === 1) {
        voidCreationAdjustment = SINGLETON_VOID_DISCOUNT;
      } else if (suitLen === 2) {
        voidCreationAdjustment = DOUBLETON_VOID_DISCOUNT;
      }
    }

    const effectiveScore =
      direction === "lowest"
        ? rawScore +
          bossBonus +
          voidCreationAdjustment +
          (isPaired ? pairPenalty : 0)
        : rawScore;

    return {
      card,
      score: effectiveScore,
      isPaired,
    };
  };

  const allCardScores = [
    ...unpairedCards.map((c) => scoreCard(c, false)),
    ...pairedCards.map((c) => scoreCard(c, true)),
  ];

  allCardScores.sort((a, b) => {
    if (a.score !== b.score) {
      return direction === "highest" ? b.score - a.score : a.score - b.score;
    }
    if (a.isPaired !== b.isPaired) {
      return a.isPaired ? 1 : -1;
    }
    return 0;
  });

  return allCardScores.slice(0, requiredLength).map((item) => item.card);
}

/**
 * Helper function to categorize cards into paired and unpaired using canonical `groupCardsByCommonId`.
 */
function categorizePairs(cards: Card[]): {
  pairedCards: Card[];
  unpairedCards: Card[];
} {
  const pairedCards: Card[] = [];
  const unpairedCards: Card[] = [];
  const cardCounts = groupCardsByCommonId(cards);

  for (const cardGroup of cardCounts.values()) {
    if (cardGroup.length >= 2) {
      pairedCards.push(...cardGroup);
    } else {
      unpairedCards.push(...cardGroup);
    }
  }

  return { pairedCards, unpairedCards };
}

/**
 * Strategic disposal function - selects cards for disposal scenarios
 */
export function selectStrategicDisposal(
  cards: Card[],
  trumpInfo: TrumpInfo,
  requiredLength: number,
  options?: StrategicSelectionOptions,
): Card[] {
  return selectCardsByStrategicValue(
    cards,
    trumpInfo,
    "strategic",
    "lowest",
    requiredLength,
    options,
  );
}
