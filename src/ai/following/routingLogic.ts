import { isTrump } from "../../game/cardValue";
import { analyzeComboStructure } from "../../game/multiComboAnalysis";
import { findAllTractors } from "../../game/tractorLogic";
import {
  Card,
  GameContext,
  GameState,
  PlayerId,
  Suit,
  TrumpInfo,
} from "../../types";
import { gameLogger } from "../../utils/gameLogger";
import { handleInsufficientScenario } from "./crossSuitDecision";
import { handleEnoughRemainingScenario } from "./sameSuitDecision";
import { selectStrategicDisposal } from "./strategicSelection";
import { SuitAvailabilityResult } from "./suitAvailabilityAnalysis";
import {
  handleNonTrumpLeadValidCombos,
  handleTrumpLeadValidCombos,
} from "./validCombosDecision";
import { handleVoidScenario } from "./voidDecision";

/**
 * Routing Logic - Main decision router for enhanced following strategy
 *
 * Routes to appropriate decision paths based on scenario classification.
 * Phase 1 implementation uses existing functions as placeholders.
 */

/**
 * Main routing function that directs to appropriate decision path
 *
 * Based on the scenario classification from suit availability analysis,
 * routes to the correct decision handler.
 */
export function routeToDecision(
  analysis: SuitAvailabilityResult,
  playerHand: Card[],
  context: GameContext,
  trumpInfo: TrumpInfo,
  gameState: GameState,
  currentPlayerId: PlayerId,
): Card[] {
  // Extract trick analysis for use across scenarios
  const { isTrumpLead } = context.trickWinnerAnalysis || {};

  gameLogger.debug("following_routing", {
    player: currentPlayerId,
    scenario: analysis.scenario,
    leadingSuit: analysis.leadingSuit,
    leadingComboType: analysis.leadingComboType,
    requiredLength: analysis.requiredLength,
    availableCount: analysis.availableCount,
    reasoning: analysis.reasoning,
    isTrumpLead,
  });

  try {
    switch (analysis.scenario) {
      case "valid_combos":
        // Split valid combos by trump lead vs non-trump lead
        if (isTrumpLead) {
          return handleTrumpLeadValidCombos(
            analysis,
            context,
            trumpInfo,
            gameState,
            currentPlayerId,
          );
        } else {
          return handleNonTrumpLeadValidCombos(
            analysis,
            context,
            trumpInfo,
            gameState,
            currentPlayerId,
          );
        }

      case "enough_remaining":
        return handleEnoughRemainingScenario(
          analysis,
          context,
          trumpInfo,
          gameState,
          currentPlayerId,
        );

      case "insufficient":
        return handleInsufficientScenario(
          analysis,
          playerHand,
          context,
          trumpInfo,
          gameState,
          currentPlayerId,
        );

      case "void":
        return handleVoidScenario(
          analysis,
          playerHand,
          context,
          trumpInfo,
          gameState,
          currentPlayerId,
        );

      default:
        gameLogger.warn("unknown_following_scenario", {
          scenario: analysis.scenario,
          player: currentPlayerId,
        });
        return fallbackSelection(
          playerHand,
          analysis,
          context,
          gameState,
          trumpInfo,
        );
    }
  } catch (error) {
    gameLogger.error("following_routing_error", {
      error: error instanceof Error ? error.message : String(error),
      scenario: analysis.scenario,
      player: currentPlayerId,
    });

    return fallbackSelection(
      playerHand,
      analysis,
      context,
      gameState,
      trumpInfo,
    );
  }
}

/**
 * Build a legally structured fallback following play matching led suit, required count,
 * and mandatory tractor/pair structure when normal routing/selection fails.
 */
export function buildLegalFollowingFallback(
  playerHand: Card[],
  leadingCards: Card[],
  trumpInfo: TrumpInfo,
  analysis?: SuitAvailabilityResult,
): Card[] {
  if (playerHand.length === 0) {
    return [];
  }

  const count = Math.min(leadingCards.length, playerHand.length);
  if (count === 0) {
    return [];
  }

  if (analysis?.validCombos && analysis.validCombos.length > 0) {
    const valid = analysis.validCombos[0].cards;
    if (valid.length === count) {
      return valid;
    }
  }

  const leadingSuit = isTrump(leadingCards[0], trumpInfo)
    ? Suit.None
    : leadingCards[0].suit;
  const matchingSuit = playerHand.filter((card) =>
    leadingSuit === Suit.None
      ? isTrump(card, trumpInfo)
      : !isTrump(card, trumpInfo) && card.suit === leadingSuit,
  );
  const others = playerHand.filter(
    (card) => !matchingSuit.some((match) => match.id === card.id),
  );

  // If holding <= count cards in led suit, must play all of them (+ filler if short)
  if (matchingSuit.length <= count || count === 1) {
    return [...matchingSuit, ...others].slice(0, count);
  }

  // Otherwise matchingSuit.length > count and count >= 2: obey forced tractors & pairs
  const leadingStructure = analyzeComboStructure(leadingCards, trumpInfo);
  const requiredTractorPairs = leadingStructure?.totalTractorPairs ?? 0;
  const requiredTotalPairs = leadingStructure?.totalPairs ?? 0;

  const selected: Card[] = [];
  const usedIds = new Set<string>();

  if (requiredTractorPairs > 0) {
    const tractors = findAllTractors(matchingSuit, trumpInfo).filter(
      (t) => t.cards.length <= count,
    );
    // Exact backtracking to maximize disjoint tractor pairs up to requiredTractorPairs within count
    let bestCards: Card[] = [];
    let bestPairs = 0;

    const search = (
      startIdx: number,
      chosen: Card[],
      chosenIds: Set<string>,
      pairsSoFar: number,
    ): void => {
      if (pairsSoFar > bestPairs) {
        bestPairs = pairsSoFar;
        bestCards = [...chosen];
      }
      if (pairsSoFar >= requiredTractorPairs) {
        return;
      }
      for (let i = startIdx; i < tractors.length; i++) {
        const t = tractors[i];
        if (chosen.length + t.cards.length > count) continue;
        if (t.cards.some((c) => chosenIds.has(c.id))) continue;
        const nextIds = new Set(chosenIds);
        t.cards.forEach((c) => nextIds.add(c.id));
        search(
          i + 1,
          [...chosen, ...t.cards],
          nextIds,
          pairsSoFar + t.cards.length / 2,
        );
      }
    };

    search(0, [], new Set<string>(), 0);
    for (const card of bestCards) {
      selected.push(card);
      usedIds.add(card.id);
    }
  }

  const remainingPairNeed = Math.max(
    0,
    requiredTotalPairs - Math.floor(selected.length / 2),
  );
  if (remainingPairNeed > 0 && selected.length + 2 <= count) {
    const groups = new Map<string, Card[]>();
    for (const card of matchingSuit) {
      if (usedIds.has(card.id)) continue;
      const list = groups.get(card.commonId) || [];
      list.push(card);
      groups.set(card.commonId, list);
    }
    let pairsAdded = 0;
    for (const group of groups.values()) {
      if (
        group.length >= 2 &&
        pairsAdded < remainingPairNeed &&
        selected.length + 2 <= count
      ) {
        selected.push(group[0], group[1]);
        usedIds.add(group[0].id);
        usedIds.add(group[1].id);
        pairsAdded++;
      }
    }
  }

  const needed = count - selected.length;
  if (needed > 0) {
    const remainingSuit = matchingSuit.filter((c) => !usedIds.has(c.id));
    selected.push(
      ...selectStrategicDisposal(
        remainingSuit,
        trumpInfo,
        Math.min(needed, remainingSuit.length),
      ),
    );
  }

  return selected.slice(0, count);
}

/**
 * Fallback selection when other logic fails
 *
 * Returns a legally structured play matching led suit and required count.
 */
function fallbackSelection(
  playerHand: Card[],
  analysis: SuitAvailabilityResult,
  _context: GameContext,
  gameState: GameState,
  trumpInfo: TrumpInfo,
): Card[] {
  gameLogger.debug("following_fallback_selection", {
    handSize: playerHand.length,
    requiredLength: analysis.requiredLength,
    reason: "routing_fallback",
  });

  if (playerHand.length === 0) {
    gameLogger.error("following_empty_hand", {});
    return [];
  }

  const leadingCards = gameState.currentTrick?.plays[0]?.cards;
  if (leadingCards && leadingCards.length > 0) {
    try {
      return buildLegalFollowingFallback(
        playerHand,
        leadingCards,
        trumpInfo,
        analysis,
      );
    } catch (error) {
      gameLogger.error("following_fallback_error", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const count = Math.min(analysis.requiredLength, playerHand.length);
  const matchingSuit = playerHand.filter((card) =>
    analysis.leadingSuit === Suit.None
      ? isTrump(card, trumpInfo)
      : !isTrump(card, trumpInfo) && card.suit === analysis.leadingSuit,
  );
  const remaining = playerHand.filter(
    (card) => !matchingSuit.some((match) => match.id === card.id),
  );
  return [...matchingSuit, ...remaining].slice(0, count);
}
