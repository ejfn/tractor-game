import {
  Card,
  Combo,
  ComboStructure,
  ComboType,
  Suit,
  TrumpInfo,
} from "../types";
import { isTrump } from "./cardValue";
import { identifyCombos } from "./comboDetection";

/**
 * Multi-Combo Detection for Game Rule Validation
 *
 * This module provides multi-combo detection specifically for game rule enforcement.
 * Should ONLY be used for:
 * 1) Leading multi-combo validation in isValidPlay()
 * 2) Trump responses attempting to beat leading multi-combos in isValidPlay()
 *
 * This is separated from getComboType to avoid context confusion.
 * getComboType handles only straight combo types: Single, Pair, Tractor, Invalid
 *
 * For comprehensive multi-combo analysis, see other functions in this module.
 */

export interface MultiComboDetectionResult {
  isMultiCombo: boolean;
  components?: ComboStructure;
}

/**
 * Group cards by suit or trump group
 * @param cards Cards to group
 * @param trumpInfo Trump information
 * @returns Cards grouped by suit
 */
function groupCardsBySuitOrTrump(
  cards: Card[],
  trumpInfo: TrumpInfo,
): Record<Suit, Card[]> {
  const groups: Record<Suit, Card[]> = {} as Record<Suit, Card[]>;

  cards.forEach((card) => {
    let groupSuit: Suit;

    if (isTrump(card, trumpInfo)) {
      groupSuit = Suit.None; // Use Suit.None for trump cards
    } else {
      groupSuit = card.suit;
    }

    if (!groups[groupSuit]) {
      groups[groupSuit] = [];
    }
    groups[groupSuit].push(card);
  });

  return groups;
}

/**
 * Find optimal decomposition of cards into non-overlapping combos
 * @param cards All cards to decompose
 * @param allCombos All possible combos from these cards
 * @returns Optimal set of non-overlapping combos
 */
function findOptimalComboDecomposition(
  cards: Card[],
  allCombos: Combo[],
): Combo[] {
  // For now, use a simple greedy approach:
  // 1. Prefer tractors over pairs over singles
  // 2. Use largest combos first
  // 3. Fill remaining with smaller combos

  const sortedCombos = [...allCombos].sort((a, b) => {
    // Sort by combo type priority: Tractor > Pair > Single
    const typePriority: Record<ComboType, number> = {
      [ComboType.MultiCombo]: 4,
      [ComboType.Tractor]: 3,
      [ComboType.Pair]: 2,
      [ComboType.Single]: 1,
      [ComboType.Invalid]: -1, // Should not appear in component analysis
    };

    const priorityDiff = typePriority[b.type] - typePriority[a.type];
    if (priorityDiff !== 0) return priorityDiff;

    // Within same type, prefer larger combos
    return b.cards.length - a.cards.length;
  });

  // Track individual card instances, not just card IDs (identical cards have same ID)
  const usedCardInstances = new Set<Card>();
  const selectedCombos: Combo[] = [];

  for (const combo of sortedCombos) {
    // Check if any specific card instance in this combo is already used
    const hasOverlap = combo.cards.some((card) => usedCardInstances.has(card));

    if (!hasOverlap) {
      selectedCombos.push(combo);
      combo.cards.forEach((card) => usedCardInstances.add(card));
    }
  }

  // Verify all cards are accounted for
  if (usedCardInstances.size !== cards.length) {
    // Fallback: treat all as singles if optimal decomposition fails
    return cards.map((card) => ({
      type: ComboType.Single,
      cards: [card],
      value: 1,
      isBreakingPair: false,
    }));
  }

  return selectedCombos;
}

/**
 * Calculate component counts from optimal combos
 * @param combos Optimal non-overlapping combos
 * @param trumpInfo Trump information for determining if combos are trump
 * @returns Component statistics with computed total length
 */
function calculateComponentsFromCombos(
  combos: Combo[],
  trumpInfo: TrumpInfo,
): ComboStructure {
  let totalPairs = 0;
  let tractors = 0;
  const tractorSizes: number[] = [];
  let totalTractorPairs = 0;

  // Calculate total length from all combo cards
  const totalLength = combos.reduce(
    (sum, combo) => sum + combo.cards.length,
    0,
  );

  // Determine if this is a trump multi-combo
  const isTrumpMultiCombo =
    combos.length > 0 &&
    combos[0].cards.every((card) => isTrump(card, trumpInfo));

  combos.forEach((combo) => {
    switch (combo.type) {
      case ComboType.Pair:
        totalPairs += 1;
        break;
      case ComboType.Tractor:
        const pairCount = combo.cards.length / 2;
        totalPairs += pairCount;
        totalTractorPairs += pairCount;
        tractors += 1;
        tractorSizes.push(pairCount);
        break;
      case ComboType.Single:
        // Singles counted implicitly
        break;
      default:
        // Other types shouldn't appear in component analysis
        break;
    }
  });

  return {
    totalLength,
    totalPairs,
    tractors,
    tractorSizes,
    totalTractorPairs,
    combos,
    isTrump: isTrumpMultiCombo,
  };
}

/**
 * Analyze cards and return structural components
 * Core function used by AI following strategy
 */
export function analyzeComboStructure(
  cards: Card[],
  trumpInfo: TrumpInfo,
): ComboStructure | null {
  // Handle empty cards case
  if (cards.length === 0) {
    return {
      combos: [],
      totalLength: 0,
      totalPairs: 0,
      tractors: 0,
      tractorSizes: [],
      totalTractorPairs: 0,
      isTrump: false,
    };
  }

  // Use existing combo detection to find all possible combos
  const allCombos = identifyCombos(cards, trumpInfo);

  // Find optimal decomposition that uses all cards exactly once
  const combos = findOptimalComboDecomposition(cards, allCombos);

  // Calculate component counts from the optimal combos
  const components = calculateComponentsFromCombos(combos, trumpInfo);

  return components;
}

/**
 * Check if available tractor sizes can satisfy all required tractor sizes
 * (e.g., [4] satisfies [2, 2], whereas [4, 2] does NOT satisfy [3, 3]).
 */
export function canMatchTractorSizes(
  availableSizes: number[],
  requiredSizes: number[],
): boolean {
  if (requiredSizes.length === 0) {
    return true;
  }

  const sortedRequired = [...requiredSizes].sort((a, b) => b - a);
  const canAssign = (reqIdx: number, pool: number[]): boolean => {
    if (reqIdx === sortedRequired.length) {
      return true;
    }
    const req = sortedRequired[reqIdx];
    const seen = new Set<number>();
    for (let i = 0; i < pool.length; i++) {
      const avail = pool[i];
      if (avail < req || seen.has(avail)) continue;
      seen.add(avail);
      const nextPool = pool.slice(0, i).concat(pool.slice(i + 1));
      const leftover = avail - req;
      if (leftover >= 2) {
        nextPool.push(leftover);
      }
      if (canAssign(reqIdx + 1, nextPool)) {
        return true;
      }
    }
    return false;
  };

  return canAssign(0, availableSizes);
}

/**
 * Check if an available card pool (length >= required) can satisfy all required components.
 */
export function canMatchRequiredComponents(
  available: ComboStructure,
  required: ComboStructure,
): boolean {
  if (available.totalLength < required.totalLength) {
    return false;
  }
  if (available.totalPairs < required.totalPairs) {
    return false;
  }
  if (available.totalTractorPairs < required.totalTractorPairs) {
    return false;
  }
  return canMatchTractorSizes(
    available.tractorSizes ?? [],
    required.tractorSizes ?? [],
  );
}

/**
 * Check if available components exactly match required structure (exact length + components)
 */
export function matchesRequiredComponents(
  available: ComboStructure,
  required: ComboStructure,
): boolean {
  if (available.totalLength !== required.totalLength) {
    return false;
  }
  return canMatchRequiredComponents(available, required);
}

/**
 * Detect multi-combo for leading validation
 * Only allows well-structured multi-combos from non-trump suits
 */
export const detectLeadingMultiCombo = (
  cards: Card[],
  trumpInfo: TrumpInfo,
): MultiComboDetectionResult => {
  // Must have at least 2 cards to form a multi-combo
  if (cards.length < 2) {
    return { isMultiCombo: false };
  }

  // RESTRICTIVE: Multi-combo must be from non-trump suit only
  const hasAnyTrump = cards.some((card) => isTrump(card, trumpInfo));
  if (hasAnyTrump) {
    return { isMultiCombo: false };
  }

  // Group cards by suit (no trump allowed at this point)
  const cardGroups = groupCardsBySuitOrTrump(cards, trumpInfo);

  // Multi-combo must be from a single non-trump suit
  const suits = Object.keys(cardGroups) as Suit[];
  if (suits.length !== 1 || suits[0] === Suit.None) {
    return { isMultiCombo: false };
  }

  const suit = suits[0];
  const groupCards = cardGroups[suit];

  // 🚨 CRITICAL: MULTI-COMBO = Multiple combos from same suit (e.g., A♥ + K♥ + Q♥ = 3 singles = VALID)
  // Check if selection forms multiple combos (structural requirement)
  const allCombos = identifyCombos(groupCards, trumpInfo);
  const optimalCombos = findOptimalComboDecomposition(groupCards, allCombos);
  if (optimalCombos.length < 2) {
    return { isMultiCombo: false };
  }

  // Create the multi-combo components
  const components = calculateComponentsFromCombos(optimalCombos, trumpInfo);

  return {
    isMultiCombo: true,
    components,
  };
};
