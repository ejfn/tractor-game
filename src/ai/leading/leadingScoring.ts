import { getRankValue } from "../../game/cardValue";
import { ComboType, PlayableSuit, TrumpInfo } from "../../types";
import {
  calculateCardConservationCost,
  calculateTempoValue,
  calculateTrumpPullEV,
  getKittyControlValue,
  getScoreUrgencyMultiplier,
  isActiveEndgame,
  sumEV,
} from "../evScoring";
import { getSuitRuffThreat } from "../perception";
import { CandidateLead } from "./candidateLeadDetection";
import { LeadingContext } from "./leadingContext";

/**
 * Scoring result with detailed reasoning
 */
export interface ScoringResult {
  score: number; // Total EV score (higher = better)
  reasoning: string[]; // Array of EV components & tactical notes
}

/**
 * Score a trump lead candidate on the unified EV scale:
 *   EV(a) = E[ΔPoints(a)] + V_tempo/lead(a) - C_trump/combo(a) + V_bottom(a)
 *
 * Competes directly against non-trump leads with NO rigid threshold gate.
 */
export function scoreTrumpLead(
  candidate: CandidateLead,
  _trumpInfo: TrumpInfo,
  context: LeadingContext,
): ScoringResult {
  const { perception } = context;
  const reasoning: string[] = [];
  const isFinal = perception.endgame.isFinalTrick;
  const urgency = getScoreUrgencyMultiplier(
    perception,
    candidate.metadata.points,
  );

  // Conservation cost of spending these trump card(s)
  const baseConservation = calculateCardConservationCost(
    candidate.cards,
    perception,
    candidate.metadata.isBreakingPair ?? false,
  );
  // Scale conservation slightly down when pulling trump with a strong/long trump hand
  const trumpPullEV = calculateTrumpPullEV(perception);
  const effectiveConservation = isFinal
    ? 0
    : candidate.metadata.totalPairs > 0 && trumpPullEV > 0
      ? baseConservation * (candidate.metadata.isUnbeatable ? 0.15 : 0.5)
      : baseConservation * 0.85;

  let expectedPointDelta = 0;
  let tempoValue = 0;
  let bottomValue = 0;

  if (candidate.metadata.isUnbeatable) {
    // Guaranteed winner: keeps tempo, banks own points safely
    tempoValue = calculateTempoValue(perception) + 18;
    expectedPointDelta += candidate.metadata.points * 0.6 * urgency;
    reasoning.push(
      `Unbeatable trump lead (tempo +${tempoValue.toFixed(1)}, bank pts +${expectedPointDelta.toFixed(1)})`,
    );
    if (candidate.metadata.totalPairs > 0 && trumpPullEV !== 0) {
      expectedPointDelta += trumpPullEV;
      reasoning.push(
        `Unbeatable trump pair pull EV (${trumpPullEV.toFixed(1)})`,
      );
    }
  } else {
    // Beatable trump lead risks feeding its points to opponents
    if (candidate.metadata.points > 0) {
      expectedPointDelta -= candidate.metadata.points * 1.15 * urgency;
      reasoning.push(
        `Beatable trump point risk (${expectedPointDelta.toFixed(1)})`,
      );
    }
    // Pull EV: beatable pairs/tractors get discounted positive pull credit so they stay below
    // unruffed off-suit Aces, while beatable single trumps get only modest credit.
    const pullBase =
      candidate.metadata.totalPairs > 0
        ? trumpPullEV > 0
          ? trumpPullEV * 0.65
          : trumpPullEV
        : trumpPullEV > 0
          ? trumpPullEV * 0.35
          : trumpPullEV;
    expectedPointDelta += pullBase;
    if (pullBase !== 0) {
      reasoning.push(`Trump pull EV (${pullBase.toFixed(1)})`);
    }
  }

  // Pair / tractor draining power: forces enemy trump pairs and flushes trump points
  if (candidate.metadata.totalPairs > 0) {
    const pairDrainBonus = candidate.metadata.isUnbeatable
      ? candidate.metadata.totalPairs * (context.opponents.isTrumpVoid ? 2 : 20)
      : candidate.metadata.totalPairs *
        (context.opponents.isTrumpVoid ? 2 : 12);
    tempoValue += pairDrainBonus;
    reasoning.push(
      `${candidate.metadata.totalPairs} trump pair(s) drain (+${pairDrainBonus.toFixed(1)})`,
    );

    if (context.leadTrumpPairsPlayed + context.playerTrumpPairs >= 3) {
      const momentumBonus = candidate.metadata.isUnbeatable
        ? 8 * candidate.metadata.totalPairs
        : 4 * Math.min(2, candidate.metadata.totalPairs);
      tempoValue += momentumBonus;
      reasoning.push(`Multi-pair trump control (+${momentumBonus.toFixed(1)})`);
    }
  }

  // If opponents are already trump-void, don't pull trump outside the final trick
  if (!isFinal && context.opponents.isTrumpVoid) {
    expectedPointDelta -= 30;
    reasoning.push("Opponents already trump-void (-30.0)");
  }

  // Final-trick / endgame kitty multiplier EV (V_bottom)
  if (isFinal) {
    if (candidate.metadata.isUnbeatable) {
      bottomValue = getKittyControlValue(
        perception,
        candidate.metadata.totalPairs,
      );
      reasoning.push(
        `Final-trick guaranteed bottom control (+${bottomValue.toFixed(1)})`,
      );
    } else if (!context.isAttackingTeam && candidate.metadata.totalPairs > 0) {
      // Defenders shouldn't expose a beatable pair on the final trick (multiplies kitty!)
      bottomValue = -getKittyControlValue(
        perception,
        candidate.metadata.totalPairs,
      );
      reasoning.push(
        `Final-trick defender pair exposure (${bottomValue.toFixed(1)})`,
      );
    }
  } else if (isActiveEndgame(perception)) {
    // Save unbeatable trump control (single Big Joker / top trump OR trump pair)
    // during endgame so it can win or defend the final-trick kitty bonus!
    if (
      perception.endgame.isPenultimateTrick &&
      candidate.metadata.isUnbeatable &&
      (candidate.metadata.totalPairs === 0 || perception.trumpPairsCount <= 1)
    ) {
      bottomValue = -getKittyControlValue(
        perception,
        candidate.metadata.totalPairs,
      );
      reasoning.push(
        `Save trump control for final trick (${bottomValue.toFixed(1)})`,
      );
    } else if (
      candidate.metadata.totalPairs === 0 &&
      candidate.metadata.isUnbeatable &&
      perception.endgame.handSize <= 3
    ) {
      bottomValue = -getKittyControlValue(perception, 0) * 0.6;
      reasoning.push(
        `Preserve top trump single for bottom (${bottomValue.toFixed(1)})`,
      );
    }
  }

  const ev = sumEV({
    expectedPointDelta,
    tempoValue,
    conservationCost: effectiveConservation,
    bottomValue,
  });

  reasoning.push(
    `EV=${ev.total.toFixed(1)} (Δpts=${ev.expectedPointDelta.toFixed(1)}, tempo=${ev.tempoValue.toFixed(1)}, cost=-${ev.conservationCost.toFixed(1)}, bottom=${ev.bottomValue.toFixed(1)})`,
  );

  return {
    score: ev.total,
    reasoning,
  };
}

/**
 * Score a non-trump lead candidate on the unified EV scale:
 *   EV(a) = E[ΔPoints(a)] + V_tempo/lead(a) - C_trump/combo(a) + V_bottom(a)
 *
 * Key properties:
 * - No double-counted Ace bonus (promoted unbeatable K scores on par with A).
 * - Single 5s penalized proportionally to `points` when beatable or ruffable.
 * - Beatable Q/J carry higher conservation cost than safe low 3/4.
 * - Single-opponent ruff threat (`!trumpVoid`) penalizes ALL combo sizes incl. >=2 pairs.
 * - Guarded teammate-void bonus (skipped when teammate is trump-void or opp ruffs first).
 * - Void-creation singleton lead bonus.
 * - No `< 80` cliff discontinuity on multi-combos.
 */
export function scoreNonTrumpLead(
  candidate: CandidateLead,
  _trumpInfo: TrumpInfo,
  context: LeadingContext,
): ScoringResult {
  const { perception } = context;
  const reasoning: string[] = [];
  const suit = candidate.metadata.suit as PlayableSuit;
  const ruffThreat = getSuitRuffThreat(suit, perception);
  const isFinal = perception.endgame.isFinalTrick;
  const urgency = getScoreUrgencyMultiplier(
    perception,
    candidate.metadata.points,
  );
  const suitLength = perception.suitLengths[suit] ?? 0;

  let expectedPointDelta = 0;
  let tempoValue = 0;
  let bottomValue = 0;

  // Conservation cost (includes pair-breaking penalty & higher cost for non-boss Q/J than 3/4)
  const conservationCost = calculateCardConservationCost(
    candidate.cards,
    perception,
    candidate.metadata.isBreakingPair ?? false,
  );

  if (candidate.metadata.isBreakingPair) {
    reasoning.push("Breaks an intact pair");
  }

  // Note: for an unbeatable boss we are CASHING it (not wasting it), so discount its boss conservation cost
  const effectiveConservation = candidate.metadata.isUnbeatable
    ? Math.max(0, conservationCost - 16 * candidate.cards.length)
    : conservationCost;

  // 1. Unbeatable vs beatable core EV
  if (candidate.metadata.isUnbeatable) {
    tempoValue += calculateTempoValue(perception) + 28;
    // Unbeatable cards safely bank their own points & draw unseen points from the suit
    const unseenSuitPts = perception.unseenPointsBySuit.get(suit) ?? 0;
    const expectedFlush =
      Math.min(20, unseenSuitPts * 0.15) * candidate.cards.length;
    expectedPointDelta +=
      (candidate.metadata.points * 0.8 + expectedFlush) * urgency;
    reasoning.push(
      `Unbeatable ${suit} lead (tempo +${tempoValue.toFixed(1)}, Δpts +${expectedPointDelta.toFixed(1)})`,
    );

    // Pair / tractor / multi-combo advantage (cash multiple guaranteed winners at once)
    if (candidate.metadata.totalPairs > 0) {
      const pairBonus = candidate.metadata.totalPairs * 18;
      tempoValue += pairBonus;
      reasoning.push(
        `Unbeatable ${candidate.metadata.totalPairs} pair(s) (+${pairBonus.toFixed(1)})`,
      );
    }
    if (candidate.type === ComboType.MultiCombo) {
      const multiBonus = Math.min(24, candidate.cards.length * 4);
      tempoValue += multiBonus;
      reasoning.push(`Multi-combo tempo (+${multiBonus.toFixed(1)})`);
    }
    if (
      !isFinal &&
      candidate.type === ComboType.Single &&
      !candidate.metadata.isBreakingPair &&
      !ruffThreat.anyOpponentCanRuff &&
      suitLength === 1
    ) {
      const singletonBossBonus = 8;
      tempoValue += singletonBossBonus;
      reasoning.push(
        `Singleton unbeatable ${suit} boss (avoid crash / create void +${singletonBossBonus.toFixed(1)})`,
      );
    }
  } else {
    // Beatable lead: penalize ANY point card proportionally (fixes unpenalized single 5s!)
    if (candidate.metadata.points > 0) {
      const pointRisk = candidate.metadata.points * 1.4 * urgency;
      expectedPointDelta -= pointRisk;
      reasoning.push(
        `Beatable point risk (${candidate.metadata.points} pts → -${pointRisk.toFixed(1)})`,
      );
    }

    // Small bonus for beatable pairs only when points === 0 (forces pairs out & clarifies suit)
    if (candidate.metadata.totalPairs > 0 && candidate.metadata.points === 0) {
      const pairBonus = candidate.metadata.totalPairs * 6;
      tempoValue += pairBonus;
      reasoning.push(`Beatable non-point pair (+${pairBonus.toFixed(1)})`);
    }

    // Slight tie-breaker preferring lowest card among safe non-boss, non-point singles
    if (
      candidate.type === ComboType.Single &&
      candidate.metadata.points === 0
    ) {
      const rankVal = getRankValue(candidate.cards[0].rank);
      const lowExitBonus = Math.max(0, (10 - rankVal) * 0.5);
      tempoValue += lowExitBonus;
    }
  }

  // 2. Single-opponent ruff threat (applies to ALL combo sizes including >= 2 pairs!)
  if (ruffThreat.anyOpponentCanRuff) {
    const baseRuffPenalty =
      candidate.metadata.totalPairs >= 2
        ? 45
        : candidate.metadata.totalPairs === 1
          ? 34
          : 26;
    const pointRuffPenalty = candidate.metadata.points * 1.5 * urgency;
    const unbeatableBossLoss = candidate.metadata.isUnbeatable ? 18 : 0;
    const totalRuffPenalty =
      baseRuffPenalty + pointRuffPenalty + unbeatableBossLoss;
    expectedPointDelta -= totalRuffPenalty;
    reasoning.push(
      `Opponent ruff threat in ${suit} (${ruffThreat.voidRuffOpponents.join("/")}) (-${totalRuffPenalty.toFixed(1)})`,
    );
  }

  // 3. Guarded teammate-void bonus (ONLY if teammate still has trump AND no opponent ruffs first)
  if (
    context.teammate.voidSuits.has(suit) &&
    !context.teammate.isTrumpVoid &&
    !ruffThreat.immediateNextOpponentCanRuff
  ) {
    const safeFeedFactor = ruffThreat.anyOpponentCanRuff ? 0.45 : 1.0;
    const pointFeedBonus =
      candidate.metadata.points > 0 && !ruffThreat.anyOpponentCanRuff
        ? candidate.metadata.points * 0.6 * urgency
        : 0;
    const teammateVoidBonus = (22 + pointFeedBonus) * safeFeedFactor;
    expectedPointDelta += teammateVoidBonus;
    reasoning.push(
      `Guarded teammate void in ${suit} (+${teammateVoidBonus.toFixed(1)})`,
    );
  }

  // 4. Void-creation singleton / doubleton exit bonus (non-point, non-boss, unpaired)
  if (
    !isFinal &&
    candidate.type === ComboType.Single &&
    !candidate.metadata.isUnbeatable &&
    candidate.metadata.points === 0 &&
    !candidate.metadata.isBreakingPair &&
    perception.trumpCount >= 2
  ) {
    if (suitLength === 1) {
      tempoValue += 10;
      reasoning.push(`Void-creation singleton exit in ${suit} (+10.0)`);
    } else if (suitLength === 2) {
      tempoValue += 4;
      reasoning.push(`Suit-shortening doubleton exit in ${suit} (+4.0)`);
    }
  }

  // 5. Final-trick & endgame kitty multiplier EV (V_bottom)
  if (isFinal) {
    const kittyEV = getKittyControlValue(
      perception,
      candidate.metadata.totalPairs,
    );
    if (candidate.metadata.isUnbeatable && !ruffThreat.anyOpponentCanRuff) {
      bottomValue = kittyEV;
      reasoning.push(
        `Final-trick safe bottom win (+${bottomValue.toFixed(1)})`,
      );
    } else if (!context.isAttackingTeam && candidate.metadata.totalPairs > 0) {
      // Defenders avoid multiplying kitty with a vulnerable pair
      bottomValue = -kittyEV;
      reasoning.push(
        `Final-trick defender pair risk (${bottomValue.toFixed(1)})`,
      );
    } else if (context.isAttackingTeam && candidate.metadata.isUnbeatable) {
      bottomValue = kittyEV * 0.5;
      reasoning.push(`Final-trick attacking shot (+${bottomValue.toFixed(1)})`);
    }
  } else if (
    candidate.type === ComboType.MultiCombo &&
    !context.isAttackingTeam &&
    !ruffThreat.allOtherPlayersVoid &&
    perception.scoreRace.attackingPoints >= 55 &&
    perception.scoreRace.attackingPoints < 80
  ) {
    // Smooth defending urgency adjustment (no cliff discontinuity!)
    const defensePenalty = 12 * (urgency - 1.0);
    expectedPointDelta -= defensePenalty;
    if (defensePenalty > 0) {
      reasoning.push(
        `Defending near-80 multi-combo caution (-${defensePenalty.toFixed(1)})`,
      );
    }
  }

  const ev = sumEV({
    expectedPointDelta,
    tempoValue,
    conservationCost: effectiveConservation,
    bottomValue,
  });

  reasoning.push(
    `EV=${ev.total.toFixed(1)} (Δpts=${ev.expectedPointDelta.toFixed(1)}, tempo=${ev.tempoValue.toFixed(1)}, cost=-${ev.conservationCost.toFixed(1)}, bottom=${ev.bottomValue.toFixed(1)})`,
  );

  return {
    score: ev.total,
    reasoning,
  };
}
