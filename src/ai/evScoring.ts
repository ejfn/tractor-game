import { calculateCardStrategicValue, isTrump } from "../game/cardValue";
import { Card, Suit } from "../types";
import { AIPerception } from "./perception/types";

/**
 * Unified Expected Value (EV) scoring decomposition shared by leading and following AI:
 *
 *   EV(a) = E[ΔPoints(a)] + V_tempo/lead(a) - C_trump/combo(a) + V_bottom(a)
 *
 * All functions are pure and read strictly from the cached `AIPerception` snapshot.
 */

export interface EVBreakdown {
  expectedPointDelta: number;
  tempoValue: number;
  conservationCost: number;
  bottomValue: number;
  total: number;
}

export function sumEV(parts: Omit<EVBreakdown, "total">): EVBreakdown {
  return {
    ...parts,
    total:
      parts.expectedPointDelta +
      parts.tempoValue -
      parts.conservationCost +
      parts.bottomValue,
  };
}

/**
 * Smooth score-race urgency multiplier around Shengji upgrade boundaries:
 *   0 (defenders +3), 40 (defenders +2), 80 (flip/attackers +0),
 *   120 (attackers +1), 160 (attackers +2).
 *
 * Always returns >= 1.0; peaks (~1.6x–1.75x) around the 80-point flip threshold.
 */
export function getScoreUrgencyMultiplier(
  perception: AIPerception,
  trickPoints: number = 0,
): number {
  const { attackingPoints, isAttackingTeam } = perception.scoreRace;
  const { tricksRemaining, completedTricksCount } = perception.endgame;
  const lateFactor =
    tricksRemaining <= 6 && completedTricksCount > 0 ? 1.15 : 1.0;

  // Check whether this trick alone could cross or approach a major boundary
  const projected = attackingPoints + trickPoints;
  const crosses80 = attackingPoints < 80 && projected >= 80;
  const crosses40 = attackingPoints < 40 && projected >= 40;
  const crosses120 = attackingPoints < 120 && projected >= 120;
  const crosses160 = attackingPoints < 160 && projected >= 160;
  const breaksCleanSweep = attackingPoints === 0 && trickPoints > 0;

  if (crosses80) {
    return 1.75;
  }

  const distTo80 = Math.abs(attackingPoints - 80);
  if (attackingPoints < 80 && distTo80 <= 25) {
    return (isAttackingTeam ? 1.5 : 1.55) * lateFactor;
  }

  if (breaksCleanSweep && !isAttackingTeam) {
    return 1.35 * lateFactor;
  }

  if (crosses40 || crosses120 || crosses160) {
    return 1.3 * lateFactor;
  }

  if (
    Math.abs(attackingPoints - 40) <= 15 ||
    Math.abs(attackingPoints - 120) <= 15 ||
    Math.abs(attackingPoints - 160) <= 15
  ) {
    return 1.2 * lateFactor;
  }

  if (attackingPoints >= 80 && isAttackingTeam) {
    // Attackers already flipped; moderate urgency for +1/+2 upgrades
    return 1.05;
  }

  return 1.0;
}

/**
 * Expected value of controlling the final trick (bottom / kitty multiplier):
 *   kittyPoints * 2^(numLeadPairs + 1)
 *
 * Returns full value on the final trick and a decayed planning weight during
 * endgame (`handSize <= 4` or `tricksRemaining <= 4 && completedTricksCount > 0`).
 */
export function getKittyControlValue(
  perception: AIPerception,
  leadPairsCount: number,
): number {
  const { endgame, scoreRace } = perception;
  const multiplier = Math.pow(2, Math.max(0, leadPairsCount) + 1);
  const rawBottomSwing = scoreRace.estimatedKittyPoints * multiplier;
  const urgency = getScoreUrgencyMultiplier(perception, rawBottomSwing);

  if (endgame.isFinalTrick) {
    return rawBottomSwing * urgency;
  }

  // Only apply endgame planning weight when actually in late game (prevents
  // synthetic 5-card `tricks: []` unit tests from hoarding pairs as if final trick).
  const isRealEndgame =
    endgame.handSize <= 4 ||
    (endgame.tricksRemaining <= 4 && endgame.completedTricksCount > 0);
  if (!isRealEndgame) {
    return 0;
  }

  const decay =
    endgame.isPenultimateTrick || endgame.tricksRemaining <= 2 ? 0.45 : 0.2;
  return rawBottomSwing * urgency * decay;
}

/**
 * True when the player is in an actual endgame (avoiding synthetic empty-history 5-card tests).
 */
export function isActiveEndgame(perception: AIPerception): boolean {
  const { handSize, tricksRemaining, completedTricksCount } =
    perception.endgame;
  return handSize <= 4 || (tricksRemaining <= 4 && completedTricksCount > 0);
}

/**
 * Monotonic card conservation cost `C_trump/combo(a)` — higher values mean the card(s)
 * are more valuable to preserve for later tricks, ruffing, or bottom control.
 */
export function calculateCardConservationCost(
  cards: Card[],
  perception: AIPerception,
  isBreakingPair: boolean = false,
): number {
  const { trumpInfo, futureBossCardIds, endgame } = perception;
  const endgameDiscount = endgame.isFinalTrick ? 0 : 1;

  let cost = 0;
  for (const card of cards) {
    const basicValue = calculateCardStrategicValue(card, trumpInfo, "basic");
    if (isTrump(card, trumpInfo)) {
      if (basicValue >= 1000) {
        cost += 75; // Big Joker
      } else if (basicValue >= 999) {
        cost += 62; // Small Joker
      } else if (basicValue >= 180) {
        cost += 48; // Main suit trump rank
      } else if (basicValue >= 170) {
        cost += 42; // Off-suit trump rank
      } else if (basicValue >= 111) {
        cost += 24 + (basicValue - 111) * 2; // Trump J..A (24..30)
      } else {
        cost += 16 + Math.max(0, basicValue - 102) * 0.6; // Low trump 2..10 (16..21)
      }
    } else if (card.suit !== Suit.None) {
      if (futureBossCardIds.has(card.id)) {
        cost += 18; // Live off-suit boss
      } else if (basicValue >= 11) {
        // Non-boss J/Q/K/A: losing high card wastes future promotion potential
        cost += 4 + (basicValue - 10) * 1.5;
      } else {
        // Low off-suit 3..10: negligible conservation cost (points priced separately)
        cost += Math.max(0, (basicValue - 3) * 0.25);
      }
    }
  }

  // Pair/tractor break penalty
  if (isBreakingPair) {
    const containsTrump = cards.some((c) => isTrump(c, trumpInfo));
    cost += containsTrump ? 18 : 12;
  }

  return cost * endgameDiscount;
}

/**
 * Value of winning/keeping the lead (`V_tempo/lead(a)`), scaled by remaining tricks
 * and whether the player has winners/trumps to exploit initiative.
 */
export function calculateTempoValue(perception: AIPerception): number {
  const { endgame, trumpCount, futureBossCardIds } = perception;
  if (endgame.isFinalTrick) {
    return 0; // On final trick, bottom control handles the reward
  }

  const baseTempo = 8;
  const phaseScale = endgame.tricksRemaining <= 3 ? 1.25 : 1.0;
  const exploitBonus =
    Math.min(3, futureBossCardIds.size) * 2.5 +
    (trumpCount >= (perception.isNoTrump ? 4 : 7) ? 4 : 0);

  return (baseTempo + exploitBonus) * phaseScale;
}

/**
 * Compute EV for choosing whether to lead a trump pull given hand strength,
 * remaining unseen trumps, and side-suit control.
 */
export function calculateTrumpPullEV(perception: AIPerception): number {
  const {
    isNoTrump,
    trumpCount,
    trumpPairsCount,
    unseenTrumps,
    allOpponentsTrumpVoid,
    futureBossCardIds,
    scoreRace,
    endgame,
  } = perception;

  if (endgame.isFinalTrick) {
    return 0;
  }
  if (allOpponentsTrumpVoid || unseenTrumps.length === 0) {
    return -35; // No enemy trump left to draw
  }

  const strongThreshold = isNoTrump ? 4 : 7;
  const longThreshold = isNoTrump ? 5 : 8;

  if (trumpCount < Math.max(3, strongThreshold - 3)) {
    return -28; // Too few trumps to pull effectively
  }

  let ev = 0;
  if (trumpCount >= longThreshold) {
    ev += Math.min(24, 14 + (trumpCount - longThreshold) * 3);
  } else if (trumpCount >= strongThreshold) {
    ev += 10;
  } else if (trumpCount >= (isNoTrump ? 3 : 5)) {
    ev += 2;
  } else {
    ev -= 16;
  }

  // Bonus for holding trump pairs/tractors to drain enemy pairs (capped so it never overwhelms boss leads)
  ev += Math.min(2, trumpPairsCount) * 5;

  // Bonus for holding off-suit bosses to protect from enemy ruffs
  if (futureBossCardIds.size > 0 && trumpCount >= (isNoTrump ? 4 : 6)) {
    ev += Math.min(2, futureBossCardIds.size) * 3;
  }

  // Modest bonus when defending team wants to strip attacker trump before protecting bottom
  if (!scoreRace.isAttackingTeam && trumpCount >= strongThreshold) {
    ev += 4;
  }

  // Cap total trump-pull EV so beatable low trumps never outscore unbeatable side-suit Aces/multi-combos
  ev = Math.min(34, ev);

  // Scale modestly by remaining unseen trump pool (best when opponents still hold trump)
  const unseenRatio = isNoTrump
    ? Math.min(1, unseenTrumps.length / 6)
    : Math.min(1, unseenTrumps.length / 18);
  ev *= 0.6 + 0.4 * unseenRatio;

  return ev;
}
