import { canBeatCombo } from "../../game/cardComparison";
import { isTrump } from "../../game/cardValue";
import {
  Card,
  ComboType,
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
} from "../perception";
import {
  StrategicSelectionOptions,
  selectCardsByStrategicValue,
  selectComboByStrategicValue,
} from "./strategicSelection";
import {
  analyzeSuitAvailability,
  SuitAvailabilityResult,
} from "./suitAvailabilityAnalysis";
import { shouldContributeToTeammate } from "./teammateAnalysis";

/**
 * Void Decision Module
 *
 * Handles the void scenario where players have no cards in the leading suit.
 * Decision flow: shouldContribute → trump evaluation (EV/seat/final-trick aware)
 * → cross-suit fallback with suit-shortening / void-creation preference.
 */

function evaluateTrumpSelection(
  trumpCards: Card[],
  perception: AIPerception,
  trumpInfo: TrumpInfo,
  analysis: SuitAvailabilityResult,
  fullHand?: Card[],
): Card[] | null {
  const { trick, endgame } = perception;
  const isTeammateWinning = trick.isTeammateWinning;
  const isFinalTrick = endgame.isFinalTrick;
  const trickPoints = trick.trickPoints;
  const urgency = getScoreUrgencyMultiplier(perception, trickPoints);

  const leadingCards = trick.leadingCards;
  const trumpAvailability = analyzeSuitAvailability(
    leadingCards,
    trumpCards,
    trumpInfo,
    Suit.None,
  );

  if (
    trumpAvailability.scenario !== "valid_combos" ||
    !trumpAvailability.validCombos
  ) {
    return null;
  }

  const currentWinnerCards = trick.currentWinnerCards;
  const beatingCombos = trick.isCurrentlyTrumped
    ? trumpAvailability.validCombos.filter((combo) =>
        canBeatCombo(combo.cards, currentWinnerCards, trumpInfo),
      )
    : trumpAvailability.validCombos;

  if (beatingCombos.length === 0) {
    return null;
  }

  const isTractor = beatingCombos[0]?.type === ComboType.Tractor;
  const isLastPlayer = trick.trickPosition === TrickPosition.Fourth;
  const isNextPlayerVoidLed = trick.nextPlayerVoidLed;
  const isNextPlayerTrumpVoid = trick.nextPlayerTrumpVoid;
  const nextPlayerCanOverRuff =
    !isLastPlayer && isNextPlayerVoidLed && !isNextPlayerTrumpVoid;

  // Count safe 0-point off-suit cards available if we choose NOT to ruff
  const nonTrumpZeroPointCount = (fullHand ?? []).filter(
    (c) => !isTrump(c, trumpInfo) && c.points === 0,
  ).length;
  const canSluffZeroPoints = nonTrumpZeroPointCount >= analysis.requiredLength;

  // 1. Final trick: always ruff (even protecting an unsafe teammate lead, since Step 1
  //    already returned early if teammate's win was guaranteed safe) to secure the kitty bonus.
  if (isFinalTrick) {
    return selectComboByStrategicValue(
      beatingCombos,
      trumpInfo,
      nextPlayerCanOverRuff ? "basic" : "contribute",
      nextPlayerCanOverRuff ? "highest" : "lowest",
      1,
      fullHand,
    );
  }

  // 2. Tractor ruffing: allow 3rd/4th seat on 5+ point tractors or final trick;
  //    gate 2nd seat so it doesn't waste scarce Joker/trump-rank tractors on 0-pt tricks.
  if (isTractor) {
    if (isTeammateWinning) {
      return null;
    }
    const lowestTractor = selectComboByStrategicValue(
      beatingCombos,
      trumpInfo,
      "contribute",
      "lowest",
      1,
      fullHand,
    );
    const maxVal = getMaxBasicCardValue(lowestTractor, trumpInfo);
    const worthTractorRuff =
      trickPoints >= 5 ||
      (trick.trickPosition === TrickPosition.Second &&
        (trickPoints > 0 || maxVal <= 150)) ||
      (urgency >= 1.5 && trickPoints > 0);
    return worthTractorRuff ? lowestTractor : null;
  }

  // 3. Single / Pair ruffing
  // Never ruff teammate on a 0-pt non-final trick when we have 0-pt off-suit sluffs available
  if (isTeammateWinning && trickPoints === 0 && canSluffZeroPoints) {
    return null;
  }

  // Safe path: 4th seat, next player has led suit, OR next player is confirmed trump-void
  if (isLastPlayer || !nextPlayerCanOverRuff) {
    const selectedCards = selectComboByStrategicValue(
      beatingCombos,
      trumpInfo,
      "contribute",
      "lowest",
      1,
      fullHand,
    );
    const value = getMaxBasicCardValue(selectedCards, trumpInfo);

    // On 0-pt tricks or when teammate is winning, save scarce high trumps (> 150)
    if ((trickPoints === 0 || isTeammateWinning) && value > 150) {
      return null;
    }
    return selectedCards;
  }

  // Protective / over-ruff-risk path: next opponent IS void in led suit AND still holds trump
  if (isTeammateWinning && trickPoints === 0) {
    // Already handled safe sluff above; if forced to pick between point sluff or trump, keep cheap non-scarce trump
    const nonScarce = beatingCombos.filter(
      (combo) => getMaxBasicCardValue(combo.cards, trumpInfo) <= 150,
    );
    if (nonScarce.length === 0) {
      return null;
    }
    return selectComboByStrategicValue(
      nonScarce,
      trumpInfo,
      "strategic",
      "lowest",
      1,
      fullHand,
    );
  }

  if (trickPoints >= 10 || urgency >= 1.5) {
    const highValueCombos = beatingCombos.filter(
      (combo) => getMaxBasicCardValue(combo.cards, trumpInfo) > 150,
    );
    return selectComboByStrategicValue(
      highValueCombos.length > 0 ? highValueCombos : beatingCombos,
      trumpInfo,
      highValueCombos.length > 0 ? "strategic" : "basic",
      highValueCombos.length > 0 ? "lowest" : "highest",
      1,
      fullHand,
    );
  }

  // Low-value (< 10 pts) with next opponent able to over-ruff: avoid throwing Trump A/K/10
  // unless we have no safe 0-pt sluff; use cheapest beating trump if forced.
  const lowRuffCombos = beatingCombos.filter(
    (combo) => getMaxBasicCardValue(combo.cards, trumpInfo) <= 150,
  );
  if (lowRuffCombos.length === 0) {
    return null;
  }
  return selectComboByStrategicValue(
    lowRuffCombos,
    trumpInfo,
    "strategic",
    "lowest",
    1,
    fullHand,
  );
}

/**
 * Handle void scenario - TRUMP vs CROSS-SUIT decision
 */
export function handleVoidScenario(
  analysis: SuitAvailabilityResult,
  playerHand: Card[],
  context: GameContext,
  trumpInfo: TrumpInfo,
  gameState: GameState,
  currentPlayerId: PlayerId,
): Card[] {
  const perception = getOrBuildPerception(context, gameState, currentPlayerId);
  const discardOptions: StrategicSelectionOptions = {
    suitLengths: perception.suitLengths,
    hasTrumpForRuffing: perception.trumpCount >= 1,
    futureBossCardIds: perception.futureBossCardIds,
    isFinalTrick: perception.endgame.isFinalTrick,
  };

  gameLogger.debug("following_void_analysis", {
    player: currentPlayerId,
    requiredLength: analysis.requiredLength,
    leadingSuit: analysis.leadingSuit,
    trickPoints: perception.trick.trickPoints,
  });

  // Step 1: shouldContribute decision (unified teammate win safety)
  const shouldContribute = shouldContributeToTeammate(
    context,
    gameState,
    currentPlayerId,
  );

  // Step 2: If shouldContribute, prefer non-trump point cards (never accidentally ruff own teammate)
  const isTrumpLead = perception.trick.isTrumpLead;
  if (shouldContribute) {
    let contributeSelection: Card[];
    if (!isTrumpLead) {
      const nonTrumpCards = playerHand.filter(
        (card) => !isTrump(card, trumpInfo),
      );
      const trumpOnlyCards = playerHand.filter((card) =>
        isTrump(card, trumpInfo),
      );
      if (nonTrumpCards.length >= analysis.requiredLength) {
        contributeSelection = selectCardsByStrategicValue(
          nonTrumpCards,
          trumpInfo,
          "contribute",
          "lowest",
          analysis.requiredLength,
          discardOptions,
        );
      } else {
        const needed = analysis.requiredLength - nonTrumpCards.length;
        const trumpFill = selectCardsByStrategicValue(
          trumpOnlyCards,
          trumpInfo,
          "strategic",
          "lowest",
          needed,
          discardOptions,
        );
        contributeSelection = [...nonTrumpCards, ...trumpFill];
      }
    } else {
      contributeSelection = selectCardsByStrategicValue(
        playerHand,
        trumpInfo,
        "contribute",
        "lowest",
        analysis.requiredLength,
        discardOptions,
      );
    }

    gameLogger.debug("following_void_contribute", {
      player: currentPlayerId,
      reason: "shouldContribute_true",
      selectedCards: contributeSelection.map((c) => c.toString()),
    });

    return contributeSelection;
  }

  // Step 3: If NOT contributing, evaluate trump (only for non-trump leads)
  const trumpCards = playerHand.filter((card) => isTrump(card, trumpInfo));

  let trumpSelection: Card[] | null = null;
  if (!isTrumpLead && trumpCards.length >= analysis.requiredLength) {
    trumpSelection = evaluateTrumpSelection(
      trumpCards,
      perception,
      trumpInfo,
      analysis,
      playerHand,
    );
  }

  if (trumpSelection && trumpSelection.length === analysis.requiredLength) {
    gameLogger.debug("following_void_trump", {
      player: currentPlayerId,
      trickPoints: perception.trick.trickPoints,
      isTeammateWinning: perception.trick.isTeammateWinning,
      selectedCards: trumpSelection.map((c: Card) => c.toString()),
    });

    return trumpSelection;
  }

  // Step 4: Final fallback - cross-suit dispose with suit-shortening / void-creation preference
  const disposeSelection = selectCardsByStrategicValue(
    playerHand,
    trumpInfo,
    "strategic",
    "lowest",
    analysis.requiredLength,
    discardOptions,
  );

  gameLogger.debug("following_void_dispose", {
    player: currentPlayerId,
    reason: "cross_suit_dispose",
    selectedCards: disposeSelection.map((c) => c.toString()),
  });

  return disposeSelection;
}
