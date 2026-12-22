import { compareTrumpMultiCombos } from "../../game/cardComparison";
import { calculateCardStrategicValue, isTrump } from "../../game/cardValue";
import { getComboType, identifyCombos } from "../../game/comboDetection";
import {
  analyzeComboStructure,
  canMatchRequiredComponents,
  matchesRequiredComponents,
} from "../../game/multiComboAnalysis";
import {
  Card,
  Combo,
  ComboStructure,
  ComboType,
  GameContext,
  GameState,
  PlayerId,
  Trick,
  TrickPosition,
  TrumpInfo,
} from "../../types";
import { selectCardsByStrategicValue } from "./strategicSelection";

/**
 * Multi-Combo Following Strategy for AI
 *
 * Implements systematic multi-combo following algorithm:
 * Section A: Same-suit following (availability → length → pairs → tractors)
 * Section B: Trump following (availability → length → pairs → tractors → strategy)
 * Section C: Cross-suit disposal/contribution
 */

export interface MultiComboFollowingResult {
  cards: Card[];
  strategy: "same_suit_match" | "trump_beat" | "disposal" | "no_valid_response";
  reasoning: string;
  canBeat: boolean;
}

/**
 * Execute the systematic multi-combo following algorithm
 */
export function executeMultiComboFollowingAlgorithm(
  leadingCards: Card[],
  playerHand: Card[],
  gameState: GameState,
  playerId: PlayerId,
  context: GameContext,
): MultiComboFollowingResult {
  const trumpInfo = gameState.trumpInfo;

  // Multi-combo leads are always non-trump, so we follow the standard flow:
  const hasAnyTrump = leadingCards.some((card) => isTrump(card, trumpInfo));
  if (hasAnyTrump) {
    throw new Error("Multi-combo leads cannot contain trump cards");
  }

  // Section A: Same-suit following
  const sameSuitResult = trySameSuitFollowing(
    leadingCards,
    playerHand,
    trumpInfo,
    context,
  );
  if (sameSuitResult) {
    return sameSuitResult;
  }

  // Section B: Trump following (when void in led suit)
  const trumpResult = tryTrumpFollowing(
    leadingCards,
    playerHand,
    trumpInfo,
    gameState,
    playerId,
    context,
  );
  if (trumpResult) {
    return trumpResult;
  }

  // Section C: Cross-suit disposal/contribution
  return selectCrossSuitDisposal(leadingCards, playerHand, trumpInfo, context);
}

/**
 * Generic function to find matching multi-combo from available cards
 * Used by both same-suit and trump following logic
 */
function findMatchingMultiCombo(
  leadingCards: Card[],
  availableCards: Card[],
  trumpInfo: TrumpInfo,
  isTrumpResponse: boolean,
  sortingMode: "basic" | "strategic" | "contribute" = "basic",
): MultiComboFollowingResult | null {
  // Check if we have enough cards (by comparing length)
  if (availableCards.length < leadingCards.length) {
    return null; // Not enough cards
  }

  // Analyze structure requirements
  const leadingAnalysis = analyzeComboStructure(leadingCards, trumpInfo);
  const availableAnalysis = analyzeComboStructure(availableCards, trumpInfo);

  // Check if analysis succeeded
  if (!leadingAnalysis || !availableAnalysis) {
    return null; // Analysis failed
  }

  // Check if the available pool (length >= leading) can satisfy required structure
  if (!isTrumpResponse) {
    if (!canMatchRequiredComponents(availableAnalysis, leadingAnalysis)) {
      return null; // Cannot match structure requirements for same-suit response
    }
  }

  // Can match structure - create matching multi-combo
  return playMatchingMultiCombo(
    availableCards,
    leadingCards,
    trumpInfo,
    isTrumpResponse,
    true,
    sortingMode,
  );
}

/**
 * Section A: Same-suit following algorithm
 */
function trySameSuitFollowing(
  leadingCards: Card[],
  playerHand: Card[],
  trumpInfo: TrumpInfo,
  context: GameContext,
): MultiComboFollowingResult | null {
  const leadingSuit = leadingCards[0]?.suit;
  // A1: Do I have remaining cards in the led suit?
  const sameSuitCards = playerHand.filter(
    (card) => card.suit === leadingSuit && !isTrump(card, trumpInfo),
  );

  if (sameSuitCards.length === 0) {
    return null; // No same-suit cards, move to Section B
  }

  // A2: Do I have enough cards (by comparing length)?
  if (sameSuitCards.length < leadingCards.length) {
    // Use all remaining cards + cross-suit fill
    return createAllRemainingAndFillResponse(
      sameSuitCards,
      playerHand,
      leadingCards,
      trumpInfo,
      context,
    );
  }

  // A3-A5: Try to find matching multi-combo with mode awareness
  const sortingMode =
    context.trickWinnerAnalysis?.isTeammateWinning &&
    (!context.memoryContext.nextPlayerVoidLed ||
      context.trickPosition === TrickPosition.Fourth)
      ? "contribute"
      : "strategic";
  const matchingResult = findMatchingMultiCombo(
    leadingCards,
    sameSuitCards,
    trumpInfo,
    false, // Not trump response
    sortingMode,
  );

  if (matchingResult) {
    return matchingResult;
  }

  // Cannot match structure - use same-suit disposal
  return selectSameSuitDisposal(
    sameSuitCards,
    leadingCards,
    trumpInfo,
    context,
  );
}

/**
 * Section B: Trump following algorithm
 */
function tryTrumpFollowing(
  leadingCards: Card[],
  playerHand: Card[],
  trumpInfo: TrumpInfo,
  gameState: GameState,
  playerId: PlayerId,
  context: GameContext,
): MultiComboFollowingResult | null {
  // B1: Do I have remaining trump cards?
  const trumpCards = playerHand.filter((card) => isTrump(card, trumpInfo));

  if (trumpCards.length < leadingCards.length) {
    return null; // Not enough trump cards, move to cross-suit disposal
  }

  // B2-B4: Check structure capability directly without discarding a full selection pass
  const leadingAnalysis = analyzeComboStructure(leadingCards, trumpInfo);
  const trumpAnalysis = analyzeComboStructure(trumpCards, trumpInfo);
  if (
    !leadingAnalysis ||
    !trumpAnalysis ||
    !canMatchRequiredComponents(trumpAnalysis, leadingAnalysis)
  ) {
    return null; // Cannot match structure with trump cards
  }

  // B5: Strategic decision - trump it, beat existing trump, or dispose
  return makeStrategicTrumpDecision(
    trumpCards,
    leadingCards,
    trumpInfo,
    gameState,
    playerHand,
    playerId,
    context,
  );
}

/**
 * A2: Use all remaining cards + cross-suit fill
 */
function createAllRemainingAndFillResponse(
  sameSuitCards: Card[],
  playerHand: Card[],
  leadingCards: Card[],
  trumpInfo: TrumpInfo,
  context: GameContext,
): MultiComboFollowingResult {
  const remainingNeeded = leadingCards.length - sameSuitCards.length;
  const otherCards = playerHand.filter(
    (card) => !sameSuitCards.some((same) => same.id === card.id),
  );

  // Sort other cards by strategic value with pair preservation
  const sortingValue =
    context.trickWinnerAnalysis?.isTeammateWinning &&
    (!context.memoryContext.nextPlayerVoidLed ||
      context.trickPosition === TrickPosition.Fourth)
      ? "contribute"
      : "strategic";
  const fillCards = selectCardsByStrategicValue(
    otherCards,
    trumpInfo,
    sortingValue,
    "lowest",
    remainingNeeded,
  );
  const responseCards = [...sameSuitCards, ...fillCards];

  return {
    cards: responseCards,
    strategy: "same_suit_match",
    reasoning: `Using all ${sameSuitCards.length} same-suit cards + ${fillCards.length} fill cards`,
    canBeat: false,
  };
}

/**
 * A5 & A3: Same-suit disposal/contribution
 * IMPORTANT: Still prioritize using tractors/pairs first, then fill with singles
 */
function selectSameSuitDisposal(
  sameSuitCards: Card[],
  leadingCards: Card[],
  trumpInfo: TrumpInfo,
  context: GameContext,
): MultiComboFollowingResult {
  const leadingAnalysis = analyzeComboStructure(leadingCards, trumpInfo);
  const requiredTotalPairs = leadingAnalysis?.totalPairs ?? 0;
  const requiredTractorPairs = leadingAnalysis?.totalTractorPairs ?? 0;

  const availableCombos = identifyCombos(sameSuitCards, trumpInfo);

  const sortingValue =
    context.trickWinnerAnalysis?.isTeammateWinning &&
    (!context.memoryContext.nextPlayerVoidLed ||
      context.trickPosition === TrickPosition.Fourth)
      ? "contribute"
      : "strategic";

  const comboValue = (combo: Combo) =>
    combo.cards.reduce(
      (sum, card) =>
        sum + calculateCardStrategicValue(card, trumpInfo, sortingValue),
      0,
    );

  const responseCards: Card[] = [];
  const usedCardIds = new Set<string>();
  let remainingNeeded = leadingCards.length;
  let pairsSelected = 0;

  // 1. Select disjoint tractors maximizing tractor-pair coverage up to requiredTractorPairs
  // (satisfies validateAntiCheatStructure without needlessly dumping extra tractors)
  if (requiredTractorPairs > 0) {
    const tractors = availableCombos
      .filter((c) => getComboType(c.cards, trumpInfo) === ComboType.Tractor)
      .filter((c) => c.cards.length <= remainingNeeded)
      .sort((a, b) => comboValue(a) - comboValue(b));

    let bestTractorSet: Combo[] = [];
    let bestCoverage = 0;
    let bestCost = Infinity;

    const searchTractors = (
      idx: number,
      chosen: Combo[],
      usedIds: Set<string>,
      cardCount: number,
      pairCoverage: number,
      cost: number,
    ): void => {
      const cappedCoverage = Math.min(pairCoverage, requiredTractorPairs);
      if (
        cappedCoverage > bestCoverage ||
        (cappedCoverage === bestCoverage &&
          pairCoverage <= requiredTractorPairs &&
          cost < bestCost)
      ) {
        bestCoverage = cappedCoverage;
        bestCost = cost;
        bestTractorSet = [...chosen];
      }
      if (idx >= tractors.length || cappedCoverage >= requiredTractorPairs) {
        return;
      }

      const candidate = tractors[idx];
      const candidatePairCount = candidate.cards.length / 2;
      const overlaps = candidate.cards.some((c) => usedIds.has(c.id));
      if (
        !overlaps &&
        cardCount + candidate.cards.length <= remainingNeeded &&
        pairCoverage + candidatePairCount <=
          Math.max(requiredTractorPairs, Math.floor(remainingNeeded / 2))
      ) {
        const nextUsed = new Set(usedIds);
        candidate.cards.forEach((c) => nextUsed.add(c.id));
        chosen.push(candidate);
        searchTractors(
          idx + 1,
          chosen,
          nextUsed,
          cardCount + candidate.cards.length,
          pairCoverage + candidatePairCount,
          cost + comboValue(candidate),
        );
        chosen.pop();
      }
      searchTractors(idx + 1, chosen, usedIds, cardCount, pairCoverage, cost);
    };

    searchTractors(0, [], new Set<string>(), 0, 0, 0);

    for (const tractor of bestTractorSet) {
      responseCards.push(...tractor.cards);
      tractor.cards.forEach((c) => usedCardIds.add(c.id));
      remainingNeeded -= tractor.cards.length;
      pairsSelected += tractor.cards.length / 2;
    }
  }

  // 2. Cap standalone pair selection at requiredTotalPairs (don't dump extra pairs)
  const pairsNeeded = Math.max(0, requiredTotalPairs - pairsSelected);
  if (pairsNeeded > 0 && remainingNeeded >= 2) {
    const pairs = availableCombos
      .filter((c) => getComboType(c.cards, trumpInfo) === ComboType.Pair)
      .sort((a, b) => comboValue(a) - comboValue(b));

    let addedPairs = 0;
    for (const pair of pairs) {
      if (addedPairs >= pairsNeeded || remainingNeeded < 2) break;
      const hasUsedCard = pair.cards.some((card) => usedCardIds.has(card.id));
      if (!hasUsedCard) {
        responseCards.push(...pair.cards);
        pair.cards.forEach((card) => usedCardIds.add(card.id));
        remainingNeeded -= 2;
        addedPairs++;
      }
    }
  }

  // 3. Fill remaining slots with pair-preserving single selection
  if (remainingNeeded > 0) {
    const unusedCards = sameSuitCards.filter(
      (card) => !usedCardIds.has(card.id),
    );
    const additionalCards = selectCardsByStrategicValue(
      unusedCards,
      trumpInfo,
      sortingValue,
      "lowest",
      remainingNeeded,
    );
    responseCards.push(...additionalCards);
  }

  const finalCards = responseCards.slice(0, leadingCards.length);

  return {
    cards: finalCards,
    strategy: "same_suit_match",
    reasoning: `Same-suit disposal: matching up to required tractors/pairs, then lowest singles`,
    canBeat: false,
  };
}

/**
 * A4: Play matching multi-combo
 */
function playMatchingMultiCombo(
  availableCards: Card[],
  leadingCards: Card[],
  trumpInfo: TrumpInfo,
  isTrump: boolean,
  conservationMode: boolean,
  sortingMode: "basic" | "strategic" | "contribute" = "basic",
): MultiComboFollowingResult {
  // Select combinations that best match the leading structure
  const selectedCards = selectBestMatchingCombination(
    availableCards,
    leadingCards,
    trumpInfo,
    isTrump,
    conservationMode,
    sortingMode,
  );

  const canBeat =
    isTrump && canBeatLeadingCombo(selectedCards, leadingCards, trumpInfo);

  return {
    cards: selectedCards,
    strategy: isTrump ? "trump_beat" : "same_suit_match",
    reasoning: `Playing matching ${isTrump ? "trump " : ""}multi-combo structure`,
    canBeat,
  };
}

/**
 * B5: Strategic trump decision
 */
function makeStrategicTrumpDecision(
  trumpCards: Card[],
  leadingCards: Card[],
  trumpInfo: TrumpInfo,
  gameState: GameState,
  playerHand: Card[],
  playerId: PlayerId,
  context: GameContext,
): MultiComboFollowingResult {
  // Check if there's already a trump response to beat
  const currentWinner = getCurrentWinningCombo(gameState.currentTrick);
  const isCurrentWinnerTrump = currentWinner.some((card) =>
    isTrump(card, trumpInfo),
  );

  // Cost-benefit guard: avoid wasting scarce trumps (>150) or trump tractors on 0-pt non-final tricks
  const trickPoints = context.trickWinnerAnalysis?.trickPoints ?? 0;
  const isFinalTrick = gameState.currentTrick?.isFinalTrick ?? false;

  // Early return: Don't trump/overtrump when teammate is winning safely (including 4th seat,
  // all-trump hands, or 3rd-seat 0-point non-final tricks — dispose weakest cards instead!)
  const resolvedIndex = gameState.players.findIndex((p) => p.id === playerId);
  const currentIndex =
    resolvedIndex >= 0 ? resolvedIndex : gameState.currentPlayerIndex;
  const nextPlayerId =
    gameState.players[(currentIndex + 1) % gameState.players.length]?.id;
  const nextPlayerTrumpVoid =
    nextPlayerId !== undefined &&
    (context.memoryContext.playerMemories?.[nextPlayerId]?.trumpVoid ?? false);
  const teammateSafeFromRuff =
    context.trickPosition === TrickPosition.Fourth ||
    !context.memoryContext.nextPlayerVoidLed ||
    nextPlayerTrumpVoid ||
    (trickPoints === 0 && !isFinalTrick);

  if (context.trickWinnerAnalysis?.isTeammateWinning && teammateSafeFromRuff) {
    return selectCrossSuitDisposal(
      leadingCards,
      playerHand,
      trumpInfo,
      context,
    );
  }

  const isWorthRuffing = (cards: Card[]): boolean => {
    if (trickPoints > 0 || isFinalTrick) return true;
    const maxBasic = Math.max(
      ...cards.map((c) => calculateCardStrategicValue(c, trumpInfo, "basic")),
    );
    const structure = analyzeComboStructure(cards, trumpInfo);
    if (maxBasic > 150 || (structure && structure.tractors > 0)) {
      return false;
    }
    return true;
  };

  // Opponent is winning - handle trump vs non-trump scenarios
  if (isCurrentWinnerTrump) {
    // Opponent is winning with trump - try to beat them
    const trumpResponse = selectBestMatchingCombination(
      trumpCards,
      leadingCards,
      trumpInfo,
      true,
      false,
    );

    // Two-step check for beating existing trump:
    // 1. Can trump response beat original leading combo? (structure matching)
    const canBeatLeading = canBeatLeadingCombo(
      trumpResponse,
      leadingCards,
      trumpInfo,
    );
    if (canBeatLeading && isWorthRuffing(trumpResponse)) {
      // 2. Can this trump response beat the previous trump? (strength comparison)
      const canBeatPreviousTrump = compareTrumpMultiCombos(
        trumpResponse,
        currentWinner,
        trumpInfo,
        leadingCards, // Pass leading combo to constrain comparison
      );
      if (canBeatPreviousTrump) {
        // Beat existing trump using the selected trump response
        return {
          cards: trumpResponse,
          strategy: "trump_beat",
          reasoning: `Trump vs trump: using highest trump combos to beat opponent's trump response`,
          canBeat: true,
        };
      }
    }
  } else {
    // Opponent is winning with non-trump - trump to beat them
    const matchingResult = playMatchingMultiCombo(
      trumpCards,
      leadingCards,
      trumpInfo,
      true,
      // this is either Second player or Fourth player
      context.trickPosition === TrickPosition.Fourth,
    );

    if (matchingResult.canBeat && isWorthRuffing(matchingResult.cards)) {
      // Can beat existing non-trump with trump
      return matchingResult;
    }
  }

  // Cannot beat existing trump, use cross-suit disposal
  return selectCrossSuitDisposal(leadingCards, playerHand, trumpInfo, context);
}

/**
 * Section C: Cross-suit disposal/contribution
 */
function selectCrossSuitDisposal(
  leadingCards: Card[],
  playerHand: Card[],
  trumpInfo: TrumpInfo,
  context: GameContext,
): MultiComboFollowingResult {
  const sortingValue =
    context.trickWinnerAnalysis?.isTeammateWinning &&
    (!context.memoryContext.nextPlayerVoidLed ||
      context.trickPosition === TrickPosition.Fourth)
      ? "contribute"
      : "strategic";

  const responseCards = selectCardsByStrategicValue(
    playerHand,
    trumpInfo,
    sortingValue,
    "lowest",
    leadingCards.length,
  );

  return {
    cards: responseCards,
    strategy: "disposal",
    reasoning: `Cross-suit disposal: playing ${responseCards.length} lowest value cards`,
    canBeat: false,
  };
}

/**
 * Helper function to select best matching combination from available combos
 * IMPORTANT: This function should match the STRUCTURE of the leading combo
 */
function selectBestMatchingCombination(
  availableCards: Card[],
  leadingCards: Card[],
  trumpInfo: TrumpInfo,
  isTrumpResponse: boolean,
  conservationMode: boolean,
  sortingMode: "basic" | "strategic" | "contribute" = "basic",
): Card[] {
  // Analyze the leading structure to understand what we need to match
  const leadingAnalysis = analyzeComboStructure(leadingCards, trumpInfo);

  // This should not be null in normal flow - multi-combo is already validated
  if (!leadingAnalysis) {
    throw new Error(
      "analyzeComboStructure returned null for validated multi-combo",
    );
  }

  const availableCombos = identifyCombos(availableCards, trumpInfo);

  // For structure matching, we need to select specific combinations that match the lead
  return selectStructureMatchingCards(
    availableCombos,
    availableCards,
    leadingAnalysis,
    trumpInfo,
    isTrumpResponse,
    conservationMode,
    sortingMode,
  );
}

/**
 * Select cards to match the exact structure of the leading combo
 * IMPORTANT: Matches exact tractorSizes via non-overlapping backtracking
 */
function selectStructureMatchingCards(
  availableCombos: Combo[],
  availableCards: Card[],
  leadingAnalysis: ComboStructure,
  trumpInfo: TrumpInfo,
  isTrumpResponse: boolean,
  conservationMode: boolean,
  sortingMode: "basic" | "strategic" | "contribute" = "basic",
): Card[] {
  const selectedCards: Card[] = [];
  const usedCardIds = new Set<string>();

  const comboValue = (
    combo: Combo,
    mode: "basic" | "strategic" | "contribute",
  ) =>
    combo.cards.reduce(
      (sum, card) => sum + calculateCardStrategicValue(card, trumpInfo, mode),
      0,
    );

  // Sort function for strategic value (lowest first)
  const sortMode = isTrumpResponse ? "basic" : sortingMode;
  const sortByStrategicValue = (a: Combo, b: Combo) =>
    comboValue(a, sortMode) - comboValue(b, sortMode);

  // Helper function to move highest value combo to front for optimal trump usage
  const moveHighestToFront = (combos: Combo[]) => {
    if (combos.length > 0) {
      const highest = combos.pop();
      if (highest) {
        combos.unshift(highest);
      }
    }
  };

  // 1. Match exact required tractor sizes (longest first) via non-overlapping backtracking
  const requiredTractorSizes = [...(leadingAnalysis.tractorSizes ?? [])].sort(
    (a, b) => b - a,
  );
  if (requiredTractorSizes.length > 0) {
    const allTractors = availableCombos.filter(
      (combo) => getComboType(combo.cards, trumpInfo) === ComboType.Tractor,
    );

    const matchTractors = (
      reqIdx: number,
      used: Set<string>,
    ): Combo[] | null => {
      if (reqIdx === requiredTractorSizes.length) {
        return [];
      }
      const reqCardLen = requiredTractorSizes[reqIdx] * 2;
      const candidates = allTractors
        .filter((t) => t.cards.length === reqCardLen)
        .filter((t) => !t.cards.some((c) => used.has(c.id)))
        .sort(sortByStrategicValue);

      if (isTrumpResponse && !conservationMode && reqIdx === 0) {
        moveHighestToFront(candidates);
      }

      for (const candidate of candidates) {
        const nextUsed = new Set(used);
        candidate.cards.forEach((c) => nextUsed.add(c.id));
        const rest = matchTractors(reqIdx + 1, nextUsed);
        if (rest !== null) {
          return [candidate, ...rest];
        }
      }
      return null;
    };

    const matchedTractors = matchTractors(0, usedCardIds);
    if (matchedTractors) {
      for (const tractor of matchedTractors) {
        selectedCards.push(...tractor.cards);
        tractor.cards.forEach((card) => usedCardIds.add(card.id));
      }
    }
  }

  // 2. Match remaining pairs (total pairs - pairs already used in tractors)
  const availablePairs = availableCombos
    .filter((combo) => getComboType(combo.cards, trumpInfo) === ComboType.Pair)
    .sort(sortByStrategicValue);

  if (
    isTrumpResponse &&
    !conservationMode &&
    leadingAnalysis.tractors === 0 &&
    leadingAnalysis.totalPairs > 0
  ) {
    moveHighestToFront(availablePairs);
  }

  const remainingPairsNeeded =
    leadingAnalysis.totalPairs - leadingAnalysis.totalTractorPairs;
  let pairsSelected = 0;

  for (const pair of availablePairs) {
    if (pairsSelected >= remainingPairsNeeded) break;

    const hasUsedCard = pair.cards.some((card) => usedCardIds.has(card.id));
    if (!hasUsedCard) {
      selectedCards.push(...pair.cards);
      pair.cards.forEach((card) => usedCardIds.add(card.id));
      pairsSelected++;
    }
  }

  // 3. Fill remaining with singles
  const remainingSinglesNeeded =
    leadingAnalysis.totalLength - selectedCards.length;
  if (remainingSinglesNeeded > 0) {
    const unusedCards = availableCards.filter(
      (card) => !usedCardIds.has(card.id),
    );
    if (
      isTrumpResponse &&
      !conservationMode &&
      leadingAnalysis.tractors === 0 &&
      leadingAnalysis.totalPairs === 0
    ) {
      const sortedSingles = [...unusedCards].sort(
        (a, b) =>
          calculateCardStrategicValue(a, trumpInfo, "basic") -
          calculateCardStrategicValue(b, trumpInfo, "basic"),
      );
      const highest = sortedSingles.pop();
      if (highest) {
        selectedCards.push(highest);
        usedCardIds.add(highest.id);
      }
      const stillNeeded = leadingAnalysis.totalLength - selectedCards.length;
      if (stillNeeded > 0) {
        selectedCards.push(
          ...selectCardsByStrategicValue(
            sortedSingles,
            trumpInfo,
            "basic",
            "lowest",
            stillNeeded,
          ),
        );
      }
    } else {
      selectedCards.push(
        ...selectCardsByStrategicValue(
          unusedCards,
          trumpInfo,
          sortMode,
          "lowest",
          remainingSinglesNeeded,
        ),
      );
    }
  }

  return selectedCards;
}

/**
 * Check if trump cards can beat leading combo (trump vs non-trump structure matching)
 */
function canBeatLeadingCombo(
  responseCards: Card[],
  leadingCards: Card[],
  trumpInfo: TrumpInfo,
): boolean {
  // 1. All trump? no -> false (can't beat), yes -> next
  const allTrump = responseCards.every((card) => isTrump(card, trumpInfo));
  if (!allTrump) {
    return false;
  }

  // 2. Same length? no -> false (can't beat)
  if (responseCards.length !== leadingCards.length) {
    return false;
  }

  // Analyze structure of both combos
  const leadingAnalysis = analyzeComboStructure(leadingCards, trumpInfo);
  const trumpAnalysis = analyzeComboStructure(responseCards, trumpInfo);

  // Check if analysis succeeded
  if (!leadingAnalysis || !trumpAnalysis) {
    return false; // Analysis failed
  }

  // 3. Check if trump cards can match the required structure
  if (!matchesRequiredComponents(trumpAnalysis, leadingAnalysis)) {
    return false; // Can't beat - can't match structure requirements
  }

  // 4. true (can beat) - trump with matching structure always beats non-trump
  return true;
}

/**
 * Get current winning combo from trick
 */
function getCurrentWinningCombo(trickData: Trick | null): Card[] {
  if (!trickData?.winningPlayerId) {
    return trickData?.plays?.[0]?.cards || [];
  }

  const winningPlay = trickData.plays?.find(
    (play) => play.playerId === trickData.winningPlayerId,
  );
  return winningPlay ? winningPlay.cards : trickData.plays?.[0]?.cards || [];
}
