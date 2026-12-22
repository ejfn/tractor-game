import {
  calculateCardStrategicValue,
  isBiggestInSuit,
  isTrump,
} from "../../game/cardValue";
import { identifyCombos } from "../../game/comboDetection";
import { findAllTractors } from "../../game/tractorLogic";
import {
  Card,
  ComboType,
  GameState,
  JokerType,
  PlayerId,
  Rank,
  Suit,
  TrumpInfo,
} from "../../types";

/**
 * AI Kitty Swap Strategy
 *
 * Basic Exclusion Rules (avoid disposing unless forced):
 * 1. Trump cards
 * 2. Suit bosses (isBiggestInSuit: Ace normally, King when Ace is trump rank)
 * 3. Tractors
 * 4. Big pairs (rank >= 5)
 *
 * Elimination Strategy (when disposable >= 8):
 * - Group by TOTAL suit length across entire hand (never disposable-only!)
 * - Exact 8-card subset packing to maximize true voids
 * - Trump quality score (jokers, trump ranks, pairs, tractors; scaled for No-Trump)
 * - Controlled point burial (埋分) when trump control is very strong
 *
 * Strong Hand Strategy (when disposable < 8):
 * - Use all disposable cards first
 * - Fill remaining slots by strict tiered exclusion order (preserving tractors,
 *   boss Aces, trump-rank cards, and jokers).
 */

type TrumpQuality = "normal" | "strong" | "very_strong";

export function selectAIKittySwapCards(
  gameState: GameState,
  playerId: PlayerId,
): Card[] {
  const player = gameState.players.find((p) => p.id === playerId);
  if (!player) {
    throw new Error(`Player not found: ${playerId}`);
  }
  const { disposable, excluded, comboInfo } = applyBasicExclusions(
    player.hand,
    gameState.trumpInfo,
  );

  if (disposable.length >= 8) {
    return selectFromDisposableCards(
      disposable,
      gameState.trumpInfo,
      player.hand,
    );
  }

  const selected: Card[] = [...disposable];
  const remaining = 8 - selected.length;

  if (remaining > 0) {
    const fromExclusions = selectFromExclusions(
      excluded,
      player.hand,
      gameState.trumpInfo,
      comboInfo,
      remaining,
    );
    selected.push(...fromExclusions);
  }

  return selected;
}

interface ExclusionComboInfo {
  tractorCards: Set<Card>;
  pairCards: Set<Card>;
  trumpCount: number;
}

/**
 * Apply basic exclusion rules and categorize cards using object references
 * (safe even for synthetic unit tests with repeated deckId).
 */
function applyBasicExclusions(
  hand: Card[],
  trumpInfo: TrumpInfo,
): {
  disposable: Card[];
  excluded: Card[];
  comboInfo: ExclusionComboInfo;
} {
  const combos = identifyCombos(hand, trumpInfo);
  const pairs = combos.filter((combo) => combo.type === ComboType.Pair);
  const tractors = combos.filter((combo) => combo.type === ComboType.Tractor);

  const trumpCards = new Set<Card>();
  const biggestCards = new Set<Card>();
  const tractorCards = new Set<Card>();
  const pairCards = new Set<Card>();
  const bigPairCards = new Set<Card>();

  hand.forEach((card) => {
    if (isTrump(card, trumpInfo)) {
      trumpCards.add(card);
    } else if (isBiggestInSuit(card, trumpInfo)) {
      biggestCards.add(card);
    }
  });

  tractors.forEach((tractor) => {
    tractor.cards.forEach((card) => {
      tractorCards.add(card);
    });
  });

  const bigRanks: Rank[] = [
    Rank.Five,
    Rank.Six,
    Rank.Seven,
    Rank.Eight,
    Rank.Nine,
    Rank.Ten,
    Rank.Jack,
    Rank.Queen,
    Rank.King,
    Rank.Ace,
  ];
  pairs.forEach((pair) => {
    pair.cards.forEach((card) => pairCards.add(card));
    if (bigRanks.includes(pair.cards[0].rank)) {
      pair.cards.forEach((card) => bigPairCards.add(card));
    }
  });

  const disposable: Card[] = [];
  const excluded: Card[] = [];

  hand.forEach((card) => {
    const isExcluded =
      trumpCards.has(card) ||
      biggestCards.has(card) ||
      tractorCards.has(card) ||
      bigPairCards.has(card);

    if (isExcluded) {
      excluded.push(card);
    } else {
      disposable.push(card);
    }
  });

  return {
    disposable,
    excluded,
    comboInfo: {
      tractorCards,
      pairCards,
      trumpCount: trumpCards.size,
    },
  };
}

/**
 * Evaluate trump control quality using both count and high-value trump assets
 * (scaled for 12-trump No-Trump rounds vs 36-trump suited rounds).
 */
function evaluateTrumpQuality(
  entireHand: Card[],
  trumpInfo: TrumpInfo,
): TrumpQuality {
  const trumps = entireHand.filter((card) => isTrump(card, trumpInfo));
  const trumpCount = trumps.length;
  const isNoTrump = !trumpInfo.trumpSuit || trumpInfo.trumpSuit === Suit.None;

  let controlScore = 0;
  const rankCounts = new Map<string, number>();

  for (const card of trumps) {
    rankCounts.set(card.commonId, (rankCounts.get(card.commonId) || 0) + 1);
    if (card.joker === JokerType.Big) {
      controlScore += 4;
    } else if (card.joker === JokerType.Small) {
      controlScore += 3;
    } else if (card.rank === trumpInfo.trumpRank) {
      controlScore += !isNoTrump && card.suit === trumpInfo.trumpSuit ? 3 : 2;
    } else {
      controlScore += 1;
    }
  }

  for (const [commonId, count] of rankCounts.entries()) {
    if (count < 2) continue;
    const sample = trumps.find((c) => c.commonId === commonId);
    if (!sample) continue;
    if (sample.joker === JokerType.Big) controlScore += 4;
    else if (sample.joker === JokerType.Small) controlScore += 3;
    else if (sample.rank === trumpInfo.trumpRank) {
      controlScore += !isNoTrump && sample.suit === trumpInfo.trumpSuit ? 3 : 2;
    } else {
      controlScore += 2;
    }
  }

  // Score trump tractors (matching header doc: jokers, trump ranks, pairs, tractors)
  const trumpTractors = findAllTractors(trumps, trumpInfo);
  if (trumpTractors.length > 0) {
    const maxTractorPairs = Math.max(
      ...trumpTractors.map((t) => Math.floor(t.cards.length / 2)),
    );
    controlScore += maxTractorPairs * 4;
  }

  if (isNoTrump) {
    if (trumpCount >= 7 && controlScore >= 22) return "very_strong";
    if (trumpCount >= 5 && controlScore >= 15) return "strong";
    return "normal";
  }

  if (
    (trumpCount >= 12 && controlScore >= 24) ||
    (trumpCount >= 14 && controlScore >= 20)
  ) {
    return "very_strong";
  }
  if (trumpCount >= 10 && controlScore >= 16) return "strong";
  return "normal";
}

interface VoidCandidate {
  suit: Suit;
  cards: Card[];
  isTrueVoid: boolean;
  isNearVoid: boolean;
}

/**
 * Select 8 cards from disposable cards using total-suit-length void detection
 * and exact 8-card subset packing.
 */
function selectFromDisposableCards(
  disposable: Card[],
  trumpInfo: TrumpInfo,
  entireHand: Card[],
): Card[] {
  const disposableSet = new Set<Card>(disposable);
  const trumpQuality = evaluateTrumpQuality(entireHand, trumpInfo);
  const isNoTrump = !trumpInfo.trumpSuit || trumpInfo.trumpSuit === Suit.None;

  // Determine which non-trump suits have a suit boss in hand (guards bare K)
  const bossSuits = new Set<Suit>();
  for (const card of entireHand) {
    if (!isTrump(card, trumpInfo) && isBiggestInSuit(card, trumpInfo)) {
      bossSuits.add(card.suit);
    }
  }

  // Group non-trump cards across ENTIRE hand by suit
  const allSuitList: Suit[] = [
    Suit.Spades,
    Suit.Hearts,
    Suit.Clubs,
    Suit.Diamonds,
  ];
  const voidCandidates: VoidCandidate[] = [];

  for (const suit of allSuitList) {
    if (!isNoTrump && suit === trumpInfo.trumpSuit) continue;
    const totalSuitCards = entireHand.filter(
      (c) => !isTrump(c, trumpInfo) && c.suit === suit,
    );
    if (totalSuitCards.length === 0) continue;

    const disposableSuitCards = totalSuitCards.filter((c) =>
      disposableSet.has(c),
    );
    const excludedSuitCards = totalSuitCards.filter(
      (c) => !disposableSet.has(c),
    );

    if (excludedSuitCards.length === 0 && totalSuitCards.length <= 8) {
      voidCandidates.push({
        suit,
        cards: disposableSuitCards,
        isTrueVoid: true,
        isNearVoid: false,
      });
    } else if (
      excludedSuitCards.length === 1 &&
      isBiggestInSuit(excludedSuitCards[0], trumpInfo) &&
      disposableSuitCards.length >= 2 &&
      disposableSuitCards.length <= 8 &&
      (!disposableSuitCards.some((c) => c.points > 0) ||
        trumpQuality !== "normal")
    ) {
      voidCandidates.push({
        suit,
        cards: disposableSuitCards,
        isTrueVoid: false,
        isNearVoid: true,
      });
    }
  }

  // Score any filler disposable card (lower score = better to discard)
  const smallPairCounts = new Map<string, number>();
  for (const card of disposable) {
    smallPairCounts.set(
      card.commonId,
      (smallPairCounts.get(card.commonId) || 0) + 1,
    );
  }

  const scoreFillerCard = (card: Card): number => {
    let cost = calculateCardStrategicValue(
      card,
      trumpInfo,
      trumpQuality === "very_strong" ? "basic" : "strategic",
    );
    const isGuardedKing = card.rank === Rank.King && bossSuits.has(card.suit);
    if (trumpQuality === "very_strong" && card.points > 0 && !isGuardedKing) {
      // Strategic point burial (埋分): bury bare 5/10/unprotected K when control is very strong
      cost -= card.points * 2;
    }
    // Guard King when player holds the suit boss (e.g. A-K), stronger in normal hands
    if (isGuardedKing) {
      cost += trumpQuality === "normal" ? 25 : 12;
    }
    // Slight preference not to break small pairs (2-2, 3-3, 4-4) as random filler
    if ((smallPairCounts.get(card.commonId) || 0) >= 2) {
      cost += 12;
    }
    return cost;
  };

  // Evaluate full 8-card selection score for a subset of void candidates
  const scoreSelection = (
    chosenCandidates: VoidCandidate[],
    selectedCards: Card[],
  ): number => {
    let score = 0;
    for (const candidate of chosenCandidates) {
      score += candidate.isTrueVoid ? 100 : 25;
      // Bonus for compact exact packing (leaving fewer wasted filler slots)
      score += (9 - candidate.cards.length) * 1.5;
    }

    const totalPoints = selectedCards.reduce((sum, c) => sum + c.points, 0);
    if (trumpQuality === "normal") {
      score -= totalPoints * 6;
      for (const c of selectedCards) {
        if (c.rank === Rank.King && bossSuits.has(c.suit)) {
          score -= 20;
        }
      }
    } else if (trumpQuality === "strong") {
      score -= totalPoints * 2;
    } else {
      // Very strong trump control: mild reward for safely burying vulnerable points (capped)
      score += Math.min(30, totalPoints * 1.5);
    }

    // Subtract filler card cost for non-void cards so weak non-points are picked over high/paired cards
    const voidCardSet = new Set<Card>(chosenCandidates.flatMap((c) => c.cards));
    for (const card of selectedCards) {
      if (!voidCardSet.has(card)) {
        score -= scoreFillerCard(card) * 0.5;
      }
    }
    return score;
  };

  // Exact subset enumeration (at most 2^4 = 16 subsets)
  let bestSelection: Card[] | null = null;
  let bestScore = -Infinity;

  const totalSubsets = 1 << voidCandidates.length;
  for (let mask = 0; mask < totalSubsets; mask++) {
    const chosen: VoidCandidate[] = [];
    let cardCount = 0;
    for (let i = 0; i < voidCandidates.length; i++) {
      if ((mask & (1 << i)) !== 0) {
        chosen.push(voidCandidates[i]);
        cardCount += voidCandidates[i].cards.length;
      }
    }
    if (cardCount > 8) continue;

    const chosenCards = chosen.flatMap((c) => c.cards);
    const chosenSet = new Set<Card>(chosenCards);
    const needed = 8 - chosenCards.length;
    const fillerPool = disposable
      .filter((c) => !chosenSet.has(c))
      .sort((a, b) => scoreFillerCard(a) - scoreFillerCard(b));
    const fullSelection = [...chosenCards, ...fillerPool.slice(0, needed)];
    if (fullSelection.length < 8) continue;

    const score = scoreSelection(chosen, fullSelection);
    if (score > bestScore) {
      bestScore = score;
      bestSelection = fullSelection;
    }
  }

  if (bestSelection) {
    return bestSelection.slice(0, 8);
  }

  return [...disposable]
    .sort((a, b) => scoreFillerCard(a) - scoreFillerCard(b))
    .slice(0, 8);
}

/**
 * Tiered exclusion fallback ordering when disposable < 8:
 *   1. Non-trump non-boss standalone pairs (non-point before point, lowest rank first)
 *   2. Weak non-point trump-suit singles (only when trumpCount >= 10)
 *   3. Non-trump boss singles (isBiggestInSuit)
 *   4. Non-trump tractors & non-trump boss pairs
 *   5. Remaining trump-suit singles (non-point before point, lowest rank first)
 *   6. Trump-suit standalone pairs
 *   7. Trump tractors (lowest rank outer pair first)
 *   8. Off-suit trump-rank cards
 *   9. Main-suit trump-rank cards
 *  10. Small Jokers, then Big Jokers
 */
function selectFromExclusions(
  excluded: Card[],
  _entireHand: Card[],
  trumpInfo: TrumpInfo,
  comboInfo: ExclusionComboInfo,
  needed: number,
): Card[] {
  if (needed <= 0) {
    return [];
  }

  const hasSuitTrump =
    trumpInfo.trumpSuit !== undefined && trumpInfo.trumpSuit !== Suit.None;

  const getTier = (card: Card): number => {
    const cardIsTrump = isTrump(card, trumpInfo);
    const inTractor = comboInfo.tractorCards.has(card);
    const inPair = comboInfo.pairCards.has(card);

    if (!cardIsTrump) {
      const isBoss = isBiggestInSuit(card, trumpInfo);
      if (inTractor || (inPair && isBoss)) return 4;
      if (isBoss) return 3;
      if (inPair) return 1;
      return 1;
    }

    if (card.joker === JokerType.Big) return 10.5;
    if (card.joker === JokerType.Small) return 10;
    if (card.rank === trumpInfo.trumpRank) {
      return hasSuitTrump && card.suit === trumpInfo.trumpSuit ? 9 : 8;
    }
    if (inTractor) return 7;
    if (inPair) return 6;
    if (comboInfo.trumpCount >= 10 && card.points === 0) return 2;
    return 5;
  };

  const sortKey = (card: Card): number => {
    const tier = getTier(card);
    const basicVal = calculateCardStrategicValue(card, trumpInfo, "basic");
    const pointPenalty =
      tier !== 8 && tier !== 9 && tier < 10 && card.points > 0 ? 20 : 0;
    const pairPenalty =
      (tier === 8 || tier === 9) && comboInfo.pairCards.has(card) ? 10 : 0;
    return tier * 1000 + pointPenalty * 10 + pairPenalty * 10 + basicVal;
  };

  return [...excluded].sort((a, b) => sortKey(a) - sortKey(b)).slice(0, needed);
}
