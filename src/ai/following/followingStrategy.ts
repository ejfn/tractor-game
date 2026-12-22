import { isTrump } from "../../game/cardValue";
import { classifyComboType } from "../../game/publicCardTracking";
import { getOrBuildPerception } from "../perception";
import { isValidPlay } from "../../game/playValidation";
import {
  Card,
  ComboType,
  GameContext,
  GameState,
  PlayerId,
  Suit,
  TrumpInfo,
} from "../../types";
import { gameLogger } from "../../utils/gameLogger";
import { executeMultiComboFollowingAlgorithm } from "./multiComboFollowingStrategy";
import { buildLegalFollowingFallback, routeToDecision } from "./routingLogic";
import {
  SuitAvailabilityResult,
  analyzeSuitAvailability,
} from "./suitAvailabilityAnalysis";
import { callLLMForDecision, logLLMShortcut } from "../llm/llmAIStrategy";

/**
 * Enhanced Following Strategy V2 - Main Entry Point
 *
 * Implements a systematic approach to following play decisions through:
 * 1. Analyze suit availability → Classify scenario
 * 2. Route to decision path → Based on classification
 * 3. Apply memory-enhanced logic → Integrate memory context
 * 4. Return optimal cards → Clean, traceable decisions
 *
 * This replaces the scattered position-specific logic with small, targeted
 * decisions that are easier to understand and maintain.
 */

export function selectFollowingPlay(
  context: GameContext,
  trumpInfo: TrumpInfo,
  gameState: GameState,
  currentPlayerId: PlayerId,
): Card[] {
  // Performance tracking start
  const startTime = performance.now();

  // Get current player from game state first
  const currentPlayer = gameState.players.find((p) => p.id === currentPlayerId);
  if (!currentPlayer) {
    gameLogger.error("following_player_not_found", {
      player: currentPlayerId,
      gameState: gameState,
    });
    throw new Error("Current player not found in game state");
  }

  // Extract leading cards from game state
  const leadingCards = gameState.currentTrick?.plays[0]?.cards;
  if (!leadingCards || leadingCards.length === 0) {
    gameLogger.error("following_no_leading_cards", {
      player: currentPlayerId,
      trickPosition: context.trickPosition,
    });
    throw new Error("No leading cards found in current trick");
  }

  // Ensure single cached AIPerception snapshot is built for this following turn
  getOrBuildPerception(context, gameState, currentPlayerId);

  // Priority 0: Multi-combo handling (reuse existing implementation)
  const leadingComboType = classifyComboType(leadingCards, trumpInfo);
  if (leadingComboType === ComboType.MultiCombo) {
    const multiComboResult = executeMultiComboFollowingAlgorithm(
      leadingCards,
      currentPlayer.hand,
      gameState,
      currentPlayerId,
      context,
    );

    if (multiComboResult && multiComboResult.strategy !== "no_valid_response") {
      gameLogger.debug("following_multi_combo", {
        player: currentPlayerId,
        strategy: multiComboResult.strategy,
        cardCount: multiComboResult.cards.length,
        reasoning: multiComboResult.reasoning,
        canBeat: multiComboResult.canBeat,
      });

      return multiComboResult.cards;
    }
  }

  // Log following algorithm start
  gameLogger.debug("following_algorithm_start", {
    player: currentPlayerId,
    position: context.trickPosition,
    leadingCardCount: leadingCards.length,
    leadingCards: leadingCards.map((c) => `${c.rank}${c.suit}`),
    handSize: currentPlayer.hand.length,
    memoryAvailable: !!context.memoryContext.playerMemories,
    trickPoints: context.trickWinnerAnalysis?.trickPoints ?? 0,
  });

  // Step 1: Analyze suit availability and classify scenario
  const analysis = analyzeSuitAvailability(
    leadingCards,
    currentPlayer.hand,
    trumpInfo,
  );

  gameLogger.debug("following_scenario_classification", {
    player: currentPlayerId,
    scenario: analysis.scenario,
    leadingSuit: analysis.leadingSuit,
    leadingComboType: analysis.leadingComboType,
    requiredLength: analysis.requiredLength,
    availableCount: analysis.availableCount,
    reasoning: analysis.reasoning,
  });

  // Step 2: Route to appropriate decision path
  let selectedCards: Card[];

  try {
    selectedCards = routeToDecision(
      analysis,
      currentPlayer.hand,
      context,
      trumpInfo,
      gameState,
      currentPlayerId,
    );
  } catch (error) {
    gameLogger.error("following_routing_error", {
      player: currentPlayerId,
      scenario: analysis.scenario,
      error: error instanceof Error ? error.message : String(error),
    });

    // Emergency fallback matching led suit and required length
    selectedCards = selectEmergencyFollowingFallback(
      currentPlayer.hand,
      leadingCards,
      analysis.leadingSuit,
      analysis.requiredLength,
      trumpInfo,
      analysis,
    );
  }

  // Card validation before returning
  if (!selectedCards || selectedCards.length === 0) {
    gameLogger.warn("following_empty_selection", {
      player: currentPlayerId,
      scenario: analysis.scenario,
      fallbackToEmergency: true,
    });

    selectedCards = selectEmergencyFollowingFallback(
      currentPlayer.hand,
      leadingCards,
      analysis.leadingSuit,
      analysis.requiredLength,
      trumpInfo,
      analysis,
    );
  }

  // Validate selected cards for safety
  const isValid = validateSelectedCards(
    selectedCards,
    currentPlayer.hand,
    analysis.requiredLength,
    currentPlayerId,
    gameState,
  );

  if (!isValid) {
    gameLogger.error("following_validation_failed", {
      player: currentPlayerId,
      scenario: analysis.scenario,
      fallbackToEmergency: true,
    });

    // Ultimate fallback matching led suit and required length
    selectedCards = selectEmergencyFollowingFallback(
      currentPlayer.hand,
      leadingCards,
      analysis.leadingSuit,
      analysis.requiredLength,
      trumpInfo,
      analysis,
    );
  }

  // Final result logging
  gameLogger.debug("ai_following_decision", {
    decisionPoint: "following_play",
    player: currentPlayerId,
    decision: selectedCards,
    reasoning: analysis.reasoning,
    context: {
      isAttackingTeam: context.isAttackingTeam,
      scenario: analysis.scenario,
      trickPosition: context.trickPosition,
    },
  });

  gameLogger.debug("following_algorithm_result", {
    player: currentPlayerId,
    position: context.trickPosition,
    scenario: analysis.scenario,
    selectedCardCount: selectedCards.length,
    selectedCards: selectedCards.map((c) => `${c.rank}${c.suit}`),
    success: selectedCards.length > 0,
  });

  // Complete performance tracking
  const endTime = performance.now();
  const processingTime = endTime - startTime;

  gameLogger.debug("following_algorithm_performance", {
    player: currentPlayerId,
    processingSteps: [
      "suit_availability_analysis",
      "scenario_classification",
      "decision_routing",
      "card_selection",
      "validation",
    ],
    decisionPath: analysis.scenario,
    processingTime: `${processingTime.toFixed(2)}ms`,
  });

  return selectedCards;
}

function selectEmergencyFollowingFallback(
  playerHand: Card[],
  leadingCards: Card[],
  leadingSuit: Suit,
  requiredLength: number,
  trumpInfo: TrumpInfo,
  analysis?: SuitAvailabilityResult,
): Card[] {
  if (playerHand.length === 0) return [];
  if (leadingCards.length > 0) {
    return buildLegalFollowingFallback(
      playerHand,
      leadingCards,
      trumpInfo,
      analysis,
    );
  }
  const count = Math.min(requiredLength, playerHand.length);
  const matchingSuit = playerHand.filter((card) =>
    leadingSuit === Suit.None
      ? isTrump(card, trumpInfo)
      : !isTrump(card, trumpInfo) && card.suit === leadingSuit,
  );
  const others = playerHand.filter(
    (card) => !matchingSuit.some((match) => match.id === card.id),
  );
  return [...matchingSuit, ...others].slice(0, count);
}

/**
 * Validate that selected cards are legal for the current game state.
 * Safety check to ensure the following algorithm doesn't return invalid selections.
 */
function validateSelectedCards(
  selectedCards: Card[],
  playerHand: Card[],
  requiredLength: number,
  currentPlayerId: PlayerId,
  gameState: GameState,
): boolean {
  // Verify exact deck-specific card ID multiplicity against playerHand:
  // Blocks duplicate plays of a held card (1 copy held, 2 played) and Big/Small Joker confusion,
  // while remaining safe for synthetic test fixtures with repeated deckId: 0.
  const handCounts = new Map<string, number>();
  for (const card of playerHand) {
    handCounts.set(card.id, (handCounts.get(card.id) || 0) + 1);
  }
  const selectedCounts = new Map<string, number>();
  for (const card of selectedCards) {
    const nextCount = (selectedCounts.get(card.id) || 0) + 1;
    selectedCounts.set(card.id, nextCount);
    if (nextCount > (handCounts.get(card.id) || 0)) {
      gameLogger.error("following_invalid_card_selection", {
        player: currentPlayerId,
        selectedCards: selectedCards.map((c) => c.toString()),
        reason:
          (handCounts.get(card.id) || 0) === 0
            ? "cards_not_in_hand"
            : "duplicate_card_ids",
      });
      return false;
    }
  }

  // Check length requirement strictly against available hand size
  const expectedLength = Math.min(requiredLength, playerHand.length);
  if (selectedCards.length !== expectedLength) {
    gameLogger.warn("following_length_mismatch", {
      player: currentPlayerId,
      selectedLength: selectedCards.length,
      requiredLength: expectedLength,
      reason: "length_mismatch",
    });
    return false;
  }

  // Validate full Shengji play legality when following an active trick
  if (gameState.currentTrick && gameState.currentTrick.plays.length > 0) {
    if (!isValidPlay(selectedCards, playerHand, currentPlayerId, gameState)) {
      gameLogger.warn("following_rule_validation_failed", {
        player: currentPlayerId,
        selectedCards: selectedCards.map((c) => c.toString()),
        reason: "isValidPlay_returned_false",
      });
      return false;
    }
  }

  return true;
}

/**
 * Async following strategy — same analysis and routing as selectFollowingPlay,
 * but at genuinely ambiguous decision points it delegates to the LLM.
 * The rule-based pick from routeToDecision is always computed first and used as fallback.
 */
export async function selectFollowingPlayAsync(
  context: GameContext,
  trumpInfo: TrumpInfo,
  gameState: GameState,
  currentPlayerId: PlayerId,
): Promise<Card[]> {
  const currentPlayer = gameState.players.find((p) => p.id === currentPlayerId);
  if (!currentPlayer) {
    throw new Error("Current player not found in game state");
  }

  const leadingCards = gameState.currentTrick?.plays[0]?.cards;
  if (!leadingCards || leadingCards.length === 0) {
    throw new Error("No leading cards found in current trick");
  }

  // Ensure single cached AIPerception snapshot is built for this following turn
  getOrBuildPerception(context, gameState, currentPlayerId);

  // Priority 0: Multi-combo — not ambiguous, delegate to the existing algorithm
  const leadingComboType = classifyComboType(leadingCards, trumpInfo);
  if (leadingComboType === ComboType.MultiCombo) {
    const multiComboResult = executeMultiComboFollowingAlgorithm(
      leadingCards,
      currentPlayer.hand,
      gameState,
      currentPlayerId,
      context,
    );
    if (multiComboResult && multiComboResult.strategy !== "no_valid_response") {
      await logLLMShortcut(
        "llm_adaptive_shortcut_follow_multi_combo",
        currentPlayerId,
        multiComboResult.cards,
      );
      return multiComboResult.cards;
    }
  }

  // Analyze suit availability (same as sync version)
  const analysis = analyzeSuitAvailability(
    leadingCards,
    currentPlayer.hand,
    trumpInfo,
  );

  // --- Forced shortcuts: play is predetermined, no LLM value ---

  // Shortcut 1: Hand size <= required — must play all remaining cards
  if (currentPlayer.hand.length <= leadingCards.length) {
    await logLLMShortcut(
      "llm_adaptive_shortcut_follow_hand_size",
      currentPlayerId,
      currentPlayer.hand,
    );
    return currentPlayer.hand;
  }

  // Shortcut 2: Exactly enough same-suit cards — forced follow
  if (
    analysis.remainingCards &&
    analysis.remainingCards.length === analysis.requiredLength
  ) {
    await logLLMShortcut(
      "llm_adaptive_shortcut_follow_forced_suit",
      currentPlayerId,
      analysis.remainingCards,
    );
    return analysis.remainingCards;
  }

  // Shortcut 3: Only one valid combo — nothing to choose from
  if (
    analysis.scenario === "valid_combos" &&
    analysis.validCombos &&
    analysis.validCombos.length === 1
  ) {
    const onlyCombo = analysis.validCombos[0].cards;
    await logLLMShortcut(
      "llm_adaptive_shortcut_follow_single_combo",
      currentPlayerId,
      onlyCombo,
    );
    return onlyCombo;
  }

  // --- Ambiguous: compute rule-based pick, then engage LLM ---

  // Get rule-based pick as fallback (same routing as sync version)
  let fallbackCards: Card[];
  try {
    fallbackCards = routeToDecision(
      analysis,
      currentPlayer.hand,
      context,
      trumpInfo,
      gameState,
      currentPlayerId,
    );
  } catch {
    fallbackCards = selectEmergencyFollowingFallback(
      currentPlayer.hand,
      leadingCards,
      analysis.leadingSuit,
      analysis.requiredLength,
      trumpInfo,
      analysis,
    );
  }

  if (
    !fallbackCards ||
    fallbackCards.length === 0 ||
    !validateSelectedCards(
      fallbackCards,
      currentPlayer.hand,
      analysis.requiredLength,
      currentPlayerId,
      gameState,
    )
  ) {
    fallbackCards = selectEmergencyFollowingFallback(
      currentPlayer.hand,
      leadingCards,
      analysis.leadingSuit,
      analysis.requiredLength,
      trumpInfo,
      analysis,
    );
  }

  gameLogger.debug("ai_following_decision", {
    decisionPoint: "following_play",
    player: currentPlayerId,
    decision: fallbackCards,
    reasoning: analysis.reasoning,
    context: {
      isAttackingTeam: context.isAttackingTeam,
      scenario: analysis.scenario,
      trickPosition: context.trickPosition,
    },
  });

  gameLogger.debug("llm_following_decision", {
    playerId: currentPlayerId,
    scenario: analysis.scenario,
    rulesBasedPick: fallbackCards.map((c) => c.toString()),
  });

  return callLLMForDecision(
    gameState,
    currentPlayerId,
    currentPlayer.hand,
    fallbackCards,
    context,
  );
}
