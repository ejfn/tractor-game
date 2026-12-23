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
 * - Trump quality score (requires real top-end control for strong/very_strong)
 * - Convex point-risk penalty (no intentional point stuffing; accounts for endgame kitty-hunting)
 *
 * Strong Hand Strategy (when disposable < 8):
 * - Use all disposable cards first
 * - Fill remaining slots by strict tiered exclusion order (preserving tractors,
 *   boss Aces, high-point pairs when trump isn't strong, trump-rank cards, and jokers).
 */

export type TrumpQuality = "normal" | "strong" | "very_strong";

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
 * Evaluate trump control quality using count, top-end control assets, and
 * capped tractor bonuses (scaled for 12-trump No-Trump rounds vs 36-trump suited rounds).
 */
export function evaluateTrumpQuality(
  entireHand: Card[],
  trumpInfo: TrumpInfo,
): TrumpQuality {
  const trumps = entireHand.filter((card) => isTrump(card, trumpInfo));
  const trumpCount = trumps.length;
  const isNoTrump = !trumpInfo.trumpSuit || trumpInfo.trumpSuit === Suit.None;

  let bigJokerCount = 0;
  let topControlScore = 0;
  let controlScore = 0;
  const rankCounts = new Map<string, number>();

  for (const card of trumps) {
    rankCounts.set(card.commonId, (rankCounts.get(card.commonId) || 0) + 1);
    if (card.joker === JokerType.Big) {
      bigJokerCount += 1;
      controlScore += 4;
      topControlScore += 4;
    } else if (card.joker === JokerType.Small) {
      controlScore += 3;
      topControlScore += 3;
    } else if (card.rank === trumpInfo.trumpRank) {
      if (!isNoTrump && card.suit === trumpInfo.trumpSuit) {
        controlScore += 3;
        topControlScore += 2.5;
      } else {
        controlScore += 2;
        topControlScore += 1;
      }
    } else {
      controlScore += 1;
    }
  }

  for (const [commonId, count] of rankCounts.entries()) {
    if (count < 2) continue;
    const sample = trumps.find((c) => c.commonId === commonId);
    if (!sample) continue;
    if (sample.joker === JokerType.Big) {
      controlScore += 4;
      topControlScore += 3;
    } else if (sample.joker === JokerType.Small) {
      controlScore += 3;
      topControlScore += 2;
    } else if (sample.rank === trumpInfo.trumpRank) {
      if (!isNoTrump && sample.suit === trumpInfo.trumpSuit) {
        controlScore += 3;
        topControlScore += 2;
      } else {
        controlScore += 2;
        topControlScore += 1;
      }
    } else {
      controlScore += 2;
    }
  }

  // Cap trump tractor bonus so low trump tractors cannot mimic top-end control
  const trumpTractors = findAllTractors(trumps, trumpInfo);
  if (trumpTractors.length > 0) {
    const maxTractorPairs = Math.max(
      ...trumpTractors.map((t) => Math.floor(t.cards.length / 2)),
    );
    controlScore += Math.min(6, maxTractorPairs * 2);
  }

  if (isNoTrump) {
    if (trumpCount >= 7 && bigJokerCount >= 1 && topControlScore >= 13) {
      return "very_strong";
    }
    if (trumpCount >= 5 && topControlScore >= 8) {
      return "strong";
    }
    return "normal";
  }

  if (
    (trumpCount >= 14 &&
      bigJokerCount >= 1 &&
      topControlScore >= 9 &&
      controlScore >= 26) ||
    (trumpCount >= 13 && bigJokerCount >= 2 && topControlScore >= 11)
  ) {
    return "very_strong";
  }
  if (trumpCount >= 11 && topControlScore >= 4 && controlScore >= 17) {
    return "strong";
  }
  return "normal";
}

/**
 * Convex point-risk penalty reflecting final-trick kitty multiplier exposure.
 */
function computeKittyPointRisk(
  totalPoints: number,
  trumpQuality: TrumpQuality,
  isThinTrump: boolean,
): number {
  if (trumpQuality === "normal") {
    if (isThinTrump) {
      return totalPoints * 6.0 + totalPoints * totalPoints * 0.45;
    }
    return totalPoints * 3.5 + totalPoints * totalPoints * 0.3;
  }
  if (trumpQuality === "strong") {
    return totalPoints * 2.0 + totalPoints * totalPoints * 0.18;
  }
  // Very strong trump: gentle risk up to 20 pts, steep wall above 20 pts
  const excess = Math.max(0, totalPoints - 20);
  return (
    totalPoints * 1.0 +
    totalPoints * totalPoints * 0.08 +
    excess * 5 +
    excess * excess * 0.3
  );
}

const MAX_VERY_STRONG_FILLER_BURIAL_POINTS = 20;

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
      disposableSuitCards.length <= 8
    ) {
      const suitPoints = disposableSuitCards.reduce(
        (sum, c) => sum + c.points,
        0,
      );
      const hasGuardedKing = disposableSuitCards.some(
        (c) => c.rank === Rank.King && bossSuits.has(suit),
      );
      const canNearVoid =
        !hasGuardedKing &&
        (suitPoints === 0 ||
          (suitPoints <= 5 && trumpQuality === "strong") ||
          (suitPoints <= 10 && trumpQuality === "very_strong"));
      if (canNearVoid) {
        voidCandidates.push({
          suit,
          cards: disposableSuitCards,
          isTrueVoid: false,
          isNearVoid: true,
        });
      }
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
    let cost = calculateCardStrategicValue(card, trumpInfo, "strategic");
    const isGuardedKing = card.rank === Rank.King && bossSuits.has(card.suit);
    if (card.points > 0) {
      if (trumpQuality === "normal") {
        cost += card.points * 2;
      } else if (trumpQuality === "strong") {
        cost += card.points;
      }
    }
    // Guard King when player holds the suit boss (e.g. A-K), stronger in normal hands
    if (isGuardedKing) {
      cost += trumpQuality === "normal" ? 30 : 18;
    }
    // Slight preference not to break small pairs (2-2, 3-3, 4-4) as random filler
    if ((smallPairCounts.get(card.commonId) || 0) >= 2) {
      cost += 12;
    }
    return cost;
  };

  // Evaluate full 8-card selection score for a subset of void candidates
  const trumpCount = entireHand.filter((c) => isTrump(c, trumpInfo)).length;
  const isThinTrump = !isNoTrump && trumpCount <= 8;

  const trueVoidBonus = isNoTrump
    ? 45
    : isThinTrump
      ? 75
      : trumpQuality === "normal"
        ? 85
        : trumpQuality === "strong"
          ? 95
          : 100;
  const nearVoidBonus = isNoTrump ? 10 : trumpQuality === "normal" ? 18 : 24;

  const scoreSelection = (
    chosenCandidates: VoidCandidate[],
    selectedCards: Card[],
  ): number => {
    let score = 0;
    for (const candidate of chosenCandidates) {
      score += candidate.isTrueVoid ? trueVoidBonus : nearVoidBonus;
      // Bonus for compact exact packing (leaving fewer wasted filler slots)
      score += (9 - candidate.cards.length) * 1.5;
    }

    const totalPoints = selectedCards.reduce((sum, c) => sum + c.points, 0);
    score -= computeKittyPointRisk(totalPoints, trumpQuality, isThinTrump);

    if (trumpQuality === "very_strong") {
      score += Math.min(15, totalPoints * 0.8);
    } else {
      const guardedKingPenalty = trumpQuality === "normal" ? 25 : 15;
      for (const c of selectedCards) {
        if (c.rank === Rank.King && bossSuits.has(c.suit)) {
          score -= guardedKingPenalty;
        }
      }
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

  // Select filler cards; in "very_strong", allow capped burial of bare unguarded points
  const pickFillerCards = (chosenCards: Card[], needed: number): Card[] => {
    const chosenSet = new Set<Card>(chosenCards);
    if (needed <= 0) return [];
    const pool = disposable.filter((c) => !chosenSet.has(c));

    if (trumpQuality !== "very_strong") {
      return pool
        .sort((a, b) => scoreFillerCard(a) - scoreFillerCard(b))
        .slice(0, needed);
    }

    const remaining = [...pool];
    const picked: Card[] = [];
    let runningPoints = chosenCards.reduce((sum, c) => sum + c.points, 0);

    while (picked.length < needed && remaining.length > 0) {
      let bestIdx = 0;
      let bestCost = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const c = remaining[i];
        const isGuardedKing = c.rank === Rank.King && bossSuits.has(c.suit);
        const isSmallPair = (smallPairCounts.get(c.commonId) || 0) >= 2;
        const canBury =
          c.points > 0 &&
          !isGuardedKing &&
          !isSmallPair &&
          runningPoints + c.points <= MAX_VERY_STRONG_FILLER_BURIAL_POINTS;
        const cost = canBury
          ? calculateCardStrategicValue(c, trumpInfo, "basic") - c.points
          : scoreFillerCard(c) + (c.points > 0 ? c.points * 3 : 0);
        if (cost < bestCost) {
          bestCost = cost;
          bestIdx = i;
        }
      }
      const [chosen] = remaining.splice(bestIdx, 1);
      picked.push(chosen);
      runningPoints += chosen.points;
    }

    return picked;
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
    const needed = 8 - chosenCards.length;
    const fillerCards = pickFillerCards(chosenCards, needed);
    const fullSelection = [...chosenCards, ...fillerCards];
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

  return pickFillerCards([], 8);
}

/**
 * Tiered exclusion fallback ordering when disposable < 8:
 *   1. Non-trump non-boss standalone pairs (0-pt first, then 5-pt; 10/K deferred when trump is normal)
 *   2. Weak non-point trump-suit singles (only when trumpCount >= 12)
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
  entireHand: Card[],
  trumpInfo: TrumpInfo,
  comboInfo: ExclusionComboInfo,
  needed: number,
): Card[] {
  if (needed <= 0) {
    return [];
  }

  const trumpQuality = evaluateTrumpQuality(entireHand, trumpInfo);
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
      if (card.points === 0) return 1;
      if (card.points === 5) return 1.5;
      return trumpQuality === "normal" ? 2.5 : 1.8;
    }

    if (card.joker === JokerType.Big) return 10.5;
    if (card.joker === JokerType.Small) return 10;
    if (card.rank === trumpInfo.trumpRank) {
      return hasSuitTrump && card.suit === trumpInfo.trumpSuit ? 9 : 8;
    }
    if (inTractor) return 7;
    if (inPair) return 6;
    if (comboInfo.trumpCount >= 12 && card.points === 0) return 2;
    return 5;
  };

  const sortKey = (card: Card): number => {
    const tier = getTier(card);
    const basicVal = calculateCardStrategicValue(card, trumpInfo, "basic");
    const pointPenalty =
      tier !== 8 && tier !== 9 && tier < 10 ? card.points * 3 : 0;
    const pairPenalty =
      (tier === 8 || tier === 9) && comboInfo.pairCards.has(card) ? 10 : 0;
    return tier * 1000 + pointPenalty * 10 + pairPenalty * 10 + basicVal;
  };

  return [...excluded].sort((a, b) => sortKey(a) - sortKey(b)).slice(0, needed);
}
