import { canBeatCombo } from "../../game/cardComparison";
import { isTrump } from "../../game/cardValue";
import {
  Card,
  Combo,
  GameContext,
  GameState,
  PlayerId,
  Suit,
  TrickPosition,
  TrumpInfo,
} from "../../types";
import { gameLogger } from "../../utils/gameLogger";
import { getScoreUrgencyMultiplier } from "../evScoring";
import {
  AIPerception,
  getMaxBasicCardValue,
  getOrBuildPerception,
  getSuitRuffThreat,
  isComboUnbeatableFromPerception,
} from "../perception";
import { selectComboByStrategicValue } from "./strategicSelection";
import { SuitAvailabilityResult } from "./suitAvailabilityAnalysis";
import { shouldContributeToTeammate } from "./teammateAnalysis";

/**
 * Valid Combos Decision Module - Handles trump and non-trump valid combo scenarios.
 *
 * Seat-aware, role/score/kitty-aware EV following backed by cached `AIPerception`:
 * - Non-trump 4th seat: bank winning point cards or take the cheapest beating combo.
 * - Non-trump 2nd seat: avoid K/10 feeding and avoid burning A/K into a known ruff.
 * - Non-trump 3rd seat: protect vulnerable teammate leads with a boss (when no ruff);
 *   avoid burning A/K into a known 4th-seat ruff.
 * - Trump following: EV/urgency/final-trick aware thresholds with zero dead branches.
 */

export function handleTrumpLeadValidCombos(
  analysis: SuitAvailabilityResult,
  context: GameContext,
  trumpInfo: TrumpInfo,
  gameState: GameState,
  currentPlayerId: PlayerId,
): Card[] {
  if (!analysis.validCombos || analysis.validCombos.length === 0) {
    gameLogger.error("following_no_trump_valid_combos", {
      player: currentPlayerId,
      scenario: analysis.scenario,
      message:
        "handleTrumpLeadValidCombos called with no valid combos - routing bug",
    });
    return [];
  }

  const trickAnalysis = context.trickWinnerAnalysis;
  if (!trickAnalysis) {
    gameLogger.error("following_trump_no_trick_analysis", {
      player: currentPlayerId,
      message:
        "handleTrumpLeadValidCombos called without trick analysis - context bug",
    });
    return analysis.validCombos[0].cards;
  }

  const perception = getOrBuildPerception(context, gameState, currentPlayerId);
  const { isTeammateWinning, trickPoints } = trickAnalysis;
  const playerHand =
    perception.observerHand.length > 0
      ? perception.observerHand
      : gameState.players.find((p) => p.id === currentPlayerId)?.hand;

  gameLogger.debug("following_trump_lead_analysis", {
    player: currentPlayerId,
    validComboCount: analysis.validCombos.length,
    isTeammateWinning,
    trickPoints,
    comboTypes: analysis.validCombos.map((c) => c.type),
  });

  // Step 1: If only one valid combo, just play it
  if (analysis.validCombos.length === 1) {
    return analysis.validCombos[0].cards;
  }

  // Step 2: If teammate is winning safely, contribute points cleanly
  if (shouldContributeToTeammate(context, gameState, currentPlayerId)) {
    const contributionCards = selectComboByStrategicValue(
      analysis.validCombos,
      trumpInfo,
      "contribute",
      "lowest",
      1,
      playerHand,
    );
    if (contributionCards.length > 0) {
      gameLogger.debug("following_trump_contribute_teammate", {
        player: currentPlayerId,
        selectedCards: contributionCards.map((c) => c.toString()),
        reason: "teammate_winning_and_conditions_met",
      });
      return contributionCards;
    }
  }

  // Step 2.5: Position-aware trump strategy
  const positionResult = applyPositionAwareTrumpStrategy(
    analysis.validCombos,
    perception,
    trumpInfo,
    playerHand,
  );
  if (positionResult) {
    gameLogger.debug("following_trump_position_aware", {
      player: currentPlayerId,
      position: context.trickPosition,
      selectedCards: positionResult.map((c) => c.toString()),
      reason: "position_aware_strategy",
    });
    return positionResult;
  }

  // Step 3: Threshold-based trump beat (score-urgency & final-trick aware)
  const beatResult = attemptToBeatWithThreshold(
    analysis.validCombos,
    perception,
    trumpInfo,
    playerHand,
  );
  if (beatResult) {
    gameLogger.debug("following_trump_beat_winner", {
      player: currentPlayerId,
      selectedCards: beatResult.map((c) => c.toString()),
      trickPoints,
      reason: "can_beat_with_appropriate_strength",
    });
    return beatResult;
  }

  // Step 4: Fallback - dispose smallest combo
  const disposalCards = selectComboByStrategicValue(
    analysis.validCombos,
    trumpInfo,
    "strategic",
    "lowest",
    1,
    playerHand,
  );

  gameLogger.debug("following_trump_dispose", {
    player: currentPlayerId,
    selectedCards: disposalCards.map((c) => c.toString()),
    reason: "fallback_disposal",
  });

  return disposalCards;
}

/**
 * Seat-aware, ruff-aware, point-aware non-trump following.
 */
export function handleNonTrumpLeadValidCombos(
  analysis: SuitAvailabilityResult,
  context: GameContext,
  trumpInfo: TrumpInfo,
  gameState: GameState,
  currentPlayerId: PlayerId,
): Card[] {
  if (!analysis.validCombos || analysis.validCombos.length === 0) {
    gameLogger.error("following_no_nontrump_valid_combos", {
      player: currentPlayerId,
      scenario: analysis.scenario,
      message:
        "handleNonTrumpLeadValidCombos called with no valid combos - routing bug",
    });
    return [];
  }

  const trickAnalysis = context.trickWinnerAnalysis;
  if (!trickAnalysis) {
    gameLogger.error("following_no_trick_analysis", {
      player: currentPlayerId,
      message:
        "handleNonTrumpLeadValidCombos called without trick analysis - context bug",
    });
    return analysis.validCombos[0].cards;
  }

  const perception = getOrBuildPerception(context, gameState, currentPlayerId);
  const { isTeammateWinning, isCurrentlyTrumped, trickPoints } = trickAnalysis;
  const playerHand =
    perception.observerHand.length > 0
      ? perception.observerHand
      : gameState.players.find((p) => p.id === currentPlayerId)?.hand;

  // Shortcut: If only one valid combo, just play it
  if (analysis.validCombos.length === 1) {
    return analysis.validCombos[0].cards;
  }

  // Step 1: If teammate is winning safely, contribute points cleanly
  if (shouldContributeToTeammate(context, gameState, currentPlayerId)) {
    const contributionCards = selectComboByStrategicValue(
      analysis.validCombos,
      trumpInfo,
      "contribute",
      "lowest",
      1,
      playerHand,
    );
    if (contributionCards.length > 0) {
      gameLogger.debug("following_contribute_to_teammate", {
        player: currentPlayerId,
        selectedCards: contributionCards.map((c) => c.toString()),
        reason: "teammate_secure_and_safe_timing",
      });
      return contributionCards;
    }
  }

  // Already trumped: no non-trump play can win — dispose cleanly
  if (isCurrentlyTrumped) {
    return selectComboByStrategicValue(
      analysis.validCombos,
      trumpInfo,
      "strategic",
      "lowest",
      1,
      playerHand,
    );
  }

  const currentWinnerCards = perception.trick.currentWinnerCards;
  const leadSuit = perception.trick.leadingSuit ?? Suit.None;
  const ruffThreat = getSuitRuffThreat(leadSuit, perception);
  const remainingOppCanRuff = ruffThreat.remainingOpponentCanRuff;
  const isFinalTrick = perception.endgame.isFinalTrick;
  const urgency = getScoreUrgencyMultiplier(perception, trickPoints);

  const beatingCombos = analysis.validCombos.filter((combo) =>
    canBeatCombo(combo.cards, currentWinnerCards, trumpInfo),
  );

  const comboPoints = (combo: Combo): number =>
    combo.cards.reduce((sum, c) => sum + c.points, 0);

  const isComboBoss = (combo: Combo): boolean =>
    leadSuit !== Suit.None &&
    isComboUnbeatableFromPerception(combo, leadSuit, perception);

  const position = context.trickPosition;

  // Step 2: Seat-specific non-trump decision logic
  if (position === TrickPosition.Fourth) {
    // 4th seat (no one left to act): if opponent is winning, win cheaply or bank points!
    if (!isTeammateWinning && beatingCombos.length > 0) {
      // Bank guaranteed winning point combos first (e.g., 10♠ over 5♠, ahead of A♠)
      const pointBeaters = beatingCombos.filter((c) => comboPoints(c) > 0);
      if (pointBeaters.length > 0) {
        return selectComboByStrategicValue(
          pointBeaters,
          trumpInfo,
          "contribute",
          "lowest",
          1,
          playerHand,
        );
      }
      // Otherwise win with the CHEAPEST beating combo (save A♠ when 6♠ beats 5♠!)
      return selectComboByStrategicValue(
        beatingCombos,
        trumpInfo,
        "strategic",
        "lowest",
        1,
        playerHand,
      );
    }
  } else if (position === TrickPosition.Second) {
    // 2nd seat: opponent led, 3rd & 4th still act
    if (!isTeammateWinning && beatingCombos.length > 0) {
      // If a later opponent is known void in led suit and still holds trump, avoid burning A/K or feeding K/10
      if (remainingOppCanRuff && !isFinalTrick) {
        return selectComboByStrategicValue(
          analysis.validCombos,
          trumpInfo,
          "strategic",
          "lowest",
          1,
          playerHand,
        );
      }

      // Avoid feeding beatable point cards (K/10/5 that aren't unbeatable bosses) into 3rd/4th seat
      const safeBeaters = beatingCombos.filter(
        (c) => comboPoints(c) === 0 || isComboBoss(c),
      );
      if (safeBeaters.length > 0) {
        // Prefer an unbeatable boss if available (e.g., A♠ over 9♠), else highest safe non-point beater
        const bossBeaters = safeBeaters.filter((c) => isComboBoss(c));
        const pool = bossBeaters.length > 0 ? bossBeaters : safeBeaters;
        return selectComboByStrategicValue(
          pool,
          trumpInfo,
          "basic",
          bossBeaters.length > 0 ? "lowest" : "highest",
          1,
          playerHand,
        );
      }
      // Only beatable point cards (K/10/5) could beat — duck low to avoid feeding them!
    }
  } else if (position === TrickPosition.Third) {
    // 3rd seat: 4th seat (opponent) acts last
    if (remainingOppCanRuff && !isFinalTrick) {
      // Known 4th-seat ruff threat: do NOT burn A/K or feed K/10 into the ruff
      return selectComboByStrategicValue(
        analysis.validCombos,
        trumpInfo,
        "strategic",
        "lowest",
        1,
        playerHand,
      );
    }

    if (isTeammateWinning && beatingCombos.length > 0) {
      // Teammate is winning, NOT guaranteed safe. Protect vulnerable point leads
      // OR any unsafe final-trick lead so 4th seat doesn't steal the kitty!
      const teammateHasPoints =
        trickPoints >= 5 ||
        currentWinnerCards.some((c) => c.points > 0 && !isTrump(c, trumpInfo));
      if (isFinalTrick) {
        return selectComboByStrategicValue(
          beatingCombos,
          trumpInfo,
          "basic",
          "highest",
          1,
          playerHand,
        );
      }
      if (teammateHasPoints) {
        const bossBeaters = beatingCombos.filter((c) => isComboBoss(c));
        if (bossBeaters.length > 0) {
          return selectComboByStrategicValue(
            bossBeaters,
            trumpInfo,
            "strategic",
            "lowest",
            1,
            playerHand,
          );
        }
      }
    } else if (!isTeammateWinning && beatingCombos.length > 0) {
      // Opponent winning: prefer unbeatable boss or safe non-point beater;
      // only risk a beatable point beater if trick points / urgency warrant it.
      const bossBeaters = beatingCombos.filter((c) => isComboBoss(c));
      if (bossBeaters.length > 0) {
        return selectComboByStrategicValue(
          bossBeaters,
          trumpInfo,
          "strategic",
          "lowest",
          1,
          playerHand,
        );
      }
      const nonPointBeaters = beatingCombos.filter((c) => comboPoints(c) === 0);
      if (nonPointBeaters.length > 0) {
        return selectComboByStrategicValue(
          nonPointBeaters,
          trumpInfo,
          "basic",
          "highest",
          1,
          playerHand,
        );
      }
      // Only point beaters left: fight only when high-value or final trick
      if (isFinalTrick || (trickPoints >= 10 && urgency >= 1.25)) {
        return selectComboByStrategicValue(
          beatingCombos,
          trumpInfo,
          "strategic",
          "lowest",
          1,
          playerHand,
        );
      }
    }
  }

  // Step 3: Fallback - dispose smallest combo avoiding points
  const disposalCards = selectComboByStrategicValue(
    analysis.validCombos,
    trumpInfo,
    "strategic",
    "lowest",
    1,
    playerHand,
  );

  gameLogger.debug("following_dispose_nontrump", {
    player: currentPlayerId,
    selectedCards: disposalCards.map((c) => c.toString()),
    reason: "fallback_disposal",
  });

  return disposalCards;
}

/**
 * Threshold-based trump beat (score-urgency & final-trick aware).
 * Dead tautologies (`> 100` on trump cards, dead `< 10` teammate branch) removed.
 */
function attemptToBeatWithThreshold(
  validCombos: Combo[],
  perception: AIPerception,
  trumpInfo: TrumpInfo,
  playerHand?: Card[],
): Card[] | null {
  const currentWinnerCards = perception.trick.currentWinnerCards;
  if (currentWinnerCards.length === 0) {
    return null;
  }

  const beatingCombos = validCombos.filter((combo) =>
    canBeatCombo(combo.cards, currentWinnerCards, trumpInfo),
  );
  if (beatingCombos.length === 0) {
    return null;
  }

  const { isTeammateWinning, trickPoints } = perception.trick;
  const isFinalTrick = perception.endgame.isFinalTrick;
  const urgency = getScoreUrgencyMultiplier(perception, trickPoints);

  // Final trick: always take/secure the trick (even protecting an unsafe teammate lead)
  // because Step 2 already returned early if teammate's win was safe.
  if (isFinalTrick) {
    return selectComboByStrategicValue(
      beatingCombos,
      trumpInfo,
      isTeammateWinning ? "basic" : "contribute",
      isTeammateWinning ? "highest" : "lowest",
      1,
      playerHand,
    );
  }

  // When teammate is already winning (reachable only in 3rd seat), overtake only
  // on meaningful point tricks with a scarce high trump (> 150) when teammate is <= 150.
  if (isTeammateWinning) {
    if (trickPoints < 10 && urgency < 1.5) {
      return null;
    }
    if (perception.trick.currentWinnerStrength > 150) {
      return null;
    }
    const highShields = beatingCombos.filter(
      (combo) => getMaxBasicCardValue(combo.cards, trumpInfo) > 150,
    );
    if (highShields.length === 0) {
      return null;
    }
    return selectComboByStrategicValue(
      highShields,
      trumpInfo,
      "strategic",
      "lowest",
      1,
      playerHand,
    );
  }

  // Opponent winning: allow scarce trumps (> 150) when points >= 10 OR high score urgency
  const allowScarceTrump =
    trickPoints >= 10 || (trickPoints >= 5 && urgency >= 1.5);
  const eligible = allowScarceTrump
    ? beatingCombos
    : beatingCombos.filter(
        (combo) => getMaxBasicCardValue(combo.cards, trumpInfo) <= 150,
      );

  if (eligible.length === 0) {
    return null;
  }

  return selectComboByStrategicValue(
    eligible,
    trumpInfo,
    "strategic",
    "lowest",
    1,
    playerHand,
  );
}

// =============== POSITION-AWARE TRUMP STRATEGY ===============

function applyPositionAwareTrumpStrategy(
  validCombos: Combo[],
  perception: AIPerception,
  trumpInfo: TrumpInfo,
  playerHand?: Card[],
): Card[] | null {
  const currentWinnerCards = perception.trick.currentWinnerCards;
  if (currentWinnerCards.length === 0) {
    return null;
  }

  const currentWinnerStrength = perception.trick.currentWinnerStrength;
  const { isTeammateWinning, trickPoints, trickPosition } = perception.trick;

  switch (trickPosition) {
    case TrickPosition.Second:
      return handleSecondPlayerTrumpStrategy(
        validCombos,
        currentWinnerCards,
        currentWinnerStrength,
        trumpInfo,
        playerHand,
      );

    case TrickPosition.Third:
      return handleThirdPlayerTrumpStrategy(
        validCombos,
        currentWinnerCards,
        currentWinnerStrength,
        isTeammateWinning,
        trickPoints,
        perception,
        trumpInfo,
        playerHand,
      );

    case TrickPosition.Fourth:
      return handleFourthPlayerTrumpStrategy(
        validCombos,
        currentWinnerCards,
        perception,
        trumpInfo,
        playerHand,
      );

    default:
      return null;
  }
}

/**
 * 2nd Player (always against opponent leader): proactively raise weak trump leads (< 110)
 * while avoiding feeding Trump 10/K/5 into 3rd/4th seat.
 */
function handleSecondPlayerTrumpStrategy(
  validCombos: Combo[],
  currentWinnerCards: Card[],
  currentWinnerStrength: number,
  trumpInfo: TrumpInfo,
  playerHand?: Card[],
): Card[] | null {
  if (currentWinnerStrength >= 110) {
    return null;
  }

  const beatingCombos = validCombos.filter((combo) =>
    canBeatCombo(combo.cards, currentWinnerCards, trumpInfo),
  );
  if (beatingCombos.length === 0) {
    return null;
  }

  const cheapestBeat = selectComboByStrategicValue(
    beatingCombos,
    trumpInfo,
    "strategic",
    "lowest",
    1,
    playerHand,
  );
  const cheapestBeatStrength = getMaxBasicCardValue(cheapestBeat, trumpInfo);
  if (cheapestBeatStrength > 150) {
    return null;
  }

  gameLogger.debug("following_trump_2nd_proactive_raise", {
    reason: "taking_control_from_opponent",
    leaderStrength: currentWinnerStrength,
    raiseStrength: cheapestBeatStrength,
  });

  return cheapestBeat;
}

/**
 * 3rd Player (4th seat is always opponent in 4-player alternating teams):
 * - On point tricks with weak winner (<= 110), raise above 10 (<= 150) to block 4th seat.
 * - Against winning opponent, block with cheapest non-scarce trump (<= 150).
 * - Against weak winning teammate on non-zero point tricks, nudge up with non-scarce trump.
 */
function handleThirdPlayerTrumpStrategy(
  validCombos: Combo[],
  currentWinnerCards: Card[],
  currentWinnerStrength: number,
  isTeammateWinning: boolean,
  trickPoints: number,
  perception: AIPerception,
  trumpInfo: TrumpInfo,
  playerHand?: Card[],
): Card[] | null {
  const beatingCombos = validCombos.filter((combo) =>
    canBeatCombo(combo.cards, currentWinnerCards, trumpInfo),
  );
  if (beatingCombos.length === 0) {
    return null;
  }

  const MIN_BLOCKING_STRENGTH = 110; // Rank 10

  // 1. Weak point-trick blocking threshold (> 10, <= 150)
  if (trickPoints > 0 && currentWinnerStrength <= MIN_BLOCKING_STRENGTH) {
    const strongBeats = beatingCombos.filter(
      (combo) =>
        getMaxBasicCardValue(combo.cards, trumpInfo) > MIN_BLOCKING_STRENGTH,
    );
    if (strongBeats.length > 0) {
      const cheapestStrongBeat = selectComboByStrategicValue(
        strongBeats,
        trumpInfo,
        "strategic",
        "lowest",
        1,
        playerHand,
      );
      const raiseStrength = getMaxBasicCardValue(cheapestStrongBeat, trumpInfo);
      if (raiseStrength <= 150) {
        return cheapestStrongBeat;
      }
    }
  }

  // 2. Opponent winning: block cheaply (<= 150)
  if (!isTeammateWinning) {
    const cheapestBeat = selectComboByStrategicValue(
      beatingCombos,
      trumpInfo,
      "strategic",
      "lowest",
      1,
      playerHand,
    );
    const finalBeatStrength = getMaxBasicCardValue(cheapestBeat, trumpInfo);
    if (finalBeatStrength > 150) {
      return null;
    }
    return cheapestBeat;
  }

  // 3. Teammate winning (already known unsafe from Step 2): secure final trick or nudge weak point trick
  if (perception.endgame.isFinalTrick) {
    return selectComboByStrategicValue(
      beatingCombos,
      trumpInfo,
      "basic",
      "highest",
      1,
      playerHand,
    );
  }
  if (currentWinnerStrength < MIN_BLOCKING_STRENGTH && trickPoints > 0) {
    const cheapestRaise = selectComboByStrategicValue(
      beatingCombos,
      trumpInfo,
      "strategic",
      "lowest",
      1,
      playerHand,
    );
    const raiseStrength = getMaxBasicCardValue(cheapestRaise, trumpInfo);
    if (raiseStrength > 150) {
      return null;
    }
    return cheapestRaise;
  }

  return null;
}

/**
 * 4th Player (opponent is always winning here; teammate-winning is handled in Step 2):
 * Bank winning Trump 10/K/5 ahead of Trump A/ranks/jokers; conserve scarce trump (> 150)
 * on 0-point non-final tricks when the pot is empty.
 */
function handleFourthPlayerTrumpStrategy(
  validCombos: Combo[],
  currentWinnerCards: Card[],
  perception: AIPerception,
  trumpInfo: TrumpInfo,
  playerHand?: Card[],
): Card[] | null {
  const beatingCombos = validCombos.filter((combo) =>
    canBeatCombo(combo.cards, currentWinnerCards, trumpInfo),
  );
  if (beatingCombos.length === 0) {
    return null;
  }

  const cheapestBeat = selectComboByStrategicValue(
    beatingCombos,
    trumpInfo,
    "contribute",
    "lowest",
    1,
    playerHand,
  );

  // Save scarce high trumps (> 150: trump ranks / jokers) on 0-point non-final tricks
  const beatStrength = getMaxBasicCardValue(cheapestBeat, trumpInfo);
  if (
    perception.trick.trickPoints === 0 &&
    !perception.endgame.isFinalTrick &&
    beatStrength > 150
  ) {
    return null;
  }

  gameLogger.debug("following_trump_4th_optimal_beat", {
    reason: "4th_player_cheapest_beat",
    beatStrength,
  });

  return cheapestBeat;
}
