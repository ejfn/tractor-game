import {
  canBeatCombo,
  getCurrentWinningCombo,
} from "../../game/cardComparison";
import { isTrump } from "../../game/cardValue";
import {
  classifyComboType,
  findPairsInCardList,
} from "../../game/publicCardTracking";
import {
  AIPerception,
  getOrBuildPerception,
  isFutureBoss,
  isScarceTrump,
} from "../perception";
import { searchFollowingMove } from "../search";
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

  // Optional belief-consistent endgame alpha-beta / mid-game PIMC refinement
  const searchPick = searchFollowingMove(
    gameState,
    currentPlayerId,
    context,
    analysis,
    selectedCards,
  );
  if (
    searchPick &&
    validateSelectedCards(
      searchPick,
      currentPlayer.hand,
      analysis.requiredLength,
      currentPlayerId,
      gameState,
    )
  ) {
    selectedCards = searchPick;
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

function localComboCommonIdSignature(cards: Card[]): string {
  return cards
    .map((c) => c.commonId)
    .sort()
    .join("|");
}

function localIsBreakingPairOrTractor(
  cards: Card[],
  perception: AIPerception,
): boolean {
  const playCounts = new Map<string, number>();
  for (const card of cards) {
    playCounts.set(card.commonId, (playCounts.get(card.commonId) ?? 0) + 1);
  }
  for (const [commonId, playedCount] of playCounts.entries()) {
    const heldPair = perception.handPairsByCommonId.get(commonId);
    if (heldPair && heldPair.length >= 2 && playedCount < heldPair.length) {
      return true;
    }
  }
  const playedIds = new Set<string>(cards.map((c) => c.id));
  for (const tractor of perception.handTractors) {
    const overlap = tractor.cards.filter((c) => playedIds.has(c.id)).length;
    if (overlap > 0 && overlap < tractor.cards.length) {
      return true;
    }
  }
  return false;
}

/**
 * Async following strategy — same analysis and routing as selectFollowingPlay,
 * but at genuinely ambiguous decision points it delegates to the LLM.
 * The rule-based/search pick is computed lazily only when needed as fallback.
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
  const perception = getOrBuildPerception(context, gameState, currentPlayerId);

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

  // Shortcut 4: Multiple valid combos representing identical card multisets
  if (analysis.scenario === "valid_combos" && analysis.validCombos.length > 1) {
    const firstSig = localComboCommonIdSignature(analysis.validCombos[0].cards);
    const allIdentical = analysis.validCombos.every(
      (combo) => localComboCommonIdSignature(combo.cards) === firstSig,
    );
    if (allIdentical) {
      const pick = analysis.validCombos[0].cards;
      await logLLMShortcut(
        "llm_adaptive_shortcut_follow_identical_cards",
        currentPlayerId,
        pick,
      );
      return pick;
    }

    // Shortcut 5: All valid combos are interchangeable 0-pt non-boss, non-scarce losers
    const winningCombo = gameState.currentTrick
      ? getCurrentWinningCombo(gameState.currentTrick)
      : [];
    if (winningCombo.length > 0) {
      const firstBreakStatus = localIsBreakingPairOrTractor(
        analysis.validCombos[0].cards,
        perception,
      );
      const allInterchangeableLosers = analysis.validCombos.every((combo) => {
        if (canBeatCombo(combo.cards, winningCombo, trumpInfo)) return false;
        if (combo.cards.some((c) => c.points > 0)) return false;
        if (
          combo.cards.some(
            (c) =>
              isFutureBoss(c, perception) ||
              perception.trumpBossCardIds.has(c.id) ||
              isScarceTrump(c, trumpInfo),
          )
        ) {
          return false;
        }
        return (
          localIsBreakingPairOrTractor(combo.cards, perception) ===
          firstBreakStatus
        );
      });
      if (allInterchangeableLosers) {
        const pick = analysis.validCombos[0].cards;
        await logLLMShortcut(
          "llm_adaptive_shortcut_follow_interchangeable_losers",
          currentPlayerId,
          pick,
        );
        return pick;
      }
    }
  }

  // Shortcut 6: enough_remaining where forced pairs leave exactly 1 unique choice
  if (
    analysis.scenario === "enough_remaining" &&
    (analysis.leadingComboType === ComboType.Pair ||
      analysis.leadingComboType === ComboType.Tractor)
  ) {
    const heldPairs = findPairsInCardList(analysis.remainingCards);
    const requiredPairs = Math.min(
      heldPairs.length,
      Math.floor(analysis.requiredLength / 2),
    );
    if (
      heldPairs.length > 0 &&
      heldPairs.length === requiredPairs &&
      requiredPairs * 2 === analysis.requiredLength
    ) {
      const forcedPairCards = heldPairs.flat();
      await logLLMShortcut(
        "llm_adaptive_shortcut_follow_forced_pairs",
        currentPlayerId,
        forcedPairCards,
      );
      return forcedPairCards;
    }
  }

  // --- Ambiguous: defer rule-based/search fallback until actually needed ---
  const resolveFallback = (): Card[] => {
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

    const searchPick = searchFollowingMove(
      gameState,
      currentPlayerId,
      context,
      analysis,
      fallbackCards,
    );
    if (
      searchPick &&
      validateSelectedCards(
        searchPick,
        currentPlayer.hand,
        analysis.requiredLength,
        currentPlayerId,
        gameState,
      )
    ) {
      fallbackCards = searchPick;
    }

    gameLogger.debug("ai_following_decision", {
      decisionPoint: searchPick ? "search_following_play" : "following_play",
      player: currentPlayerId,
      decision: fallbackCards,
      reasoning: analysis.reasoning,
      context: {
        isAttackingTeam: context.isAttackingTeam,
        scenario: analysis.scenario,
        trickPosition: context.trickPosition,
        usedSearch: searchPick !== null,
      },
    });

    return fallbackCards;
  };

  gameLogger.debug("llm_following_decision", {
    playerId: currentPlayerId,
    scenario: analysis.scenario,
  });

  return callLLMForDecision(
    gameState,
    currentPlayerId,
    currentPlayer.hand,
    resolveFallback,
    context,
    undefined,
    analysis,
  );
}
