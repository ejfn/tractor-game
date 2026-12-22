import { isTrump } from "../../game/cardValue";
import { identifyCombos } from "../../game/comboDetection";
import { analyzeComboStructure } from "../../game/multiComboAnalysis";
import {
  checkOtherPlayersVoidStatus,
  isComboUnbeatable,
} from "../../game/multiComboValidation";
import {
  Card,
  Combo,
  ComboType,
  GameState,
  PlayerId,
  Suit,
  TrumpInfo,
} from "../../types";
import {
  AIPerception,
  buildAIPerception,
  getSuitRuffThreat,
  isComboUnbeatableFromPerception,
} from "../perception";

/**
 * Candidate lead for scoring evaluation
 */
export interface CandidateLead {
  type: ComboType;
  cards: Card[];
  metadata: {
    suit: Suit; // Suit.None for trumps
    length: number; // Number of cards
    points: number; // Total point value
    isUnbeatable: boolean; // Whether this combo is unbeatable
    totalPairs: number; // Number of pairs (including tractor pairs)
    isTrump: boolean; // Whether this combo is trump
    isBreakingPair?: boolean; // Whether leading this breaks an intact pair
  };
}

/**
 * Detect ALL possible candidate leads for scoring evaluation.
 * Finds multi-combos (including trimmed safe subsets), tractors, pairs, and singles
 * (both unbeatable AND beatable), using cached `AIPerception` when provided so
 * zero extra trick-history replays occur.
 */
export function detectCandidateLeads(
  playerHand: Card[],
  gameState: GameState,
  playerId: PlayerId,
  trumpInfo: TrumpInfo,
  perception?: AIPerception,
): CandidateLead[] {
  const resolvedPerception =
    perception && perception.observerId === playerId
      ? perception
      : buildAIPerception(gameState, playerId);

  const candidates: CandidateLead[] = [];

  // 1. Find ALL multi-combo, trimmed multi-combo, and unbeatable suit candidates
  const { multiCandidates, unbeatableSignatures } = detectMultiComboCandidates(
    playerHand,
    gameState,
    playerId,
    trumpInfo,
    resolvedPerception,
  );
  candidates.push(...multiCandidates);

  // 2. Find ALL straight combo candidates (including trump unbeatability checks)
  const allStraightCandidates = detectStraightComboCandidates(
    playerHand,
    trumpInfo,
    resolvedPerception,
    unbeatableSignatures,
  );

  // 3. Deduplicate: exclude straight combos already emitted verbatim in multiCandidates
  const alreadyDetectedSignatures = new Set(
    multiCandidates.map((candidate) => getComboSignature(candidate.cards)),
  );

  const uniqueStraightCandidates = allStraightCandidates.filter(
    (candidate) =>
      !alreadyDetectedSignatures.has(getComboSignature(candidate.cards)),
  );

  candidates.push(...uniqueStraightCandidates);

  return candidates;
}

/**
 * Detect multi-combo and unbeatable straight combo candidates in non-trump suits.
 * Preserves `isUnbeatable: true` on individual components extracted from multi-component
 * unbeatable suits, and emits trimmed multi-combo candidates when opponents can ruff.
 */
function detectMultiComboCandidates(
  playerHand: Card[],
  gameState: GameState,
  playerId: PlayerId,
  trumpInfo: TrumpInfo,
  perception: AIPerception,
): { multiCandidates: CandidateLead[]; unbeatableSignatures: Set<string> } {
  const multiCandidates: CandidateLead[] = [];
  const unbeatableSignatures = new Set<string>();

  // Check each non-trump suit for unbeatable opportunities
  for (const suit of [Suit.Hearts, Suit.Diamonds, Suit.Clubs, Suit.Spades]) {
    if (suit === trumpInfo.trumpSuit) continue; // Skip trump suit

    const { unbeatableCards, unbeatableCombos } = getAllUnbeatableCardsInSuit(
      suit,
      playerHand,
      gameState,
      playerId,
      perception,
    );

    // Record signatures of every individual unbeatable component so straight detection preserves isUnbeatable
    for (const combo of unbeatableCombos) {
      unbeatableSignatures.add(getComboSignature(combo.cards));
    }

    if (unbeatableCards.length === 0) {
      continue;
    }

    const structure = analyzeComboStructure(unbeatableCards, trumpInfo);
    if (!structure) {
      continue;
    }

    if (structure.combos.length >= 2) {
      // Full multi-combo (2+ components)
      multiCandidates.push({
        type: ComboType.MultiCombo,
        cards: unbeatableCards,
        metadata: createMetadata(
          unbeatableCards,
          suit,
          true,
          structure.totalPairs,
          false,
        ),
      });

      // Emit trimmed multi-combo candidate holding back vulnerable point components
      // when any opponent can ruff this suit (or dropping lowest component if > 2 components).
      const ruffThreat = getSuitRuffThreat(suit, perception);
      if (ruffThreat.anyOpponentCanRuff || structure.combos.length > 2) {
        const nonPointComponents = structure.combos.filter(
          (c) => c.cards.reduce((s, card) => s + card.points, 0) === 0,
        );
        if (
          nonPointComponents.length >= 2 &&
          nonPointComponents.length < structure.combos.length
        ) {
          const trimmedCards = nonPointComponents.flatMap((c) => c.cards);
          const trimmedStructure = analyzeComboStructure(
            trimmedCards,
            trumpInfo,
          );
          if (trimmedStructure && trimmedStructure.combos.length >= 2) {
            multiCandidates.push({
              type: ComboType.MultiCombo,
              cards: trimmedCards,
              metadata: createMetadata(
                trimmedCards,
                suit,
                true,
                trimmedStructure.totalPairs,
                false,
              ),
            });
          }
        }
      }
    } else if (structure.combos.length === 1) {
      // Unbeatable straight combo (single component)
      const combo = structure.combos[0];
      multiCandidates.push({
        type: combo.type,
        cards: unbeatableCards,
        metadata: createMetadata(
          unbeatableCards,
          suit,
          true,
          structure.totalPairs,
          false,
        ),
      });
    }
  }

  return { multiCandidates, unbeatableSignatures };
}

/**
 * Detect ALL straight combo candidates (tractors, pairs, singles).
 * Checks trump combos for unbeatability and preserves `isUnbeatable` and `isBreakingPair`.
 */
function detectStraightComboCandidates(
  playerHand: Card[],
  trumpInfo: TrumpInfo,
  perception: AIPerception,
  unbeatableSignatures: Set<string>,
): CandidateLead[] {
  const straightCombos: CandidateLead[] = [];

  // Get all possible combos from hand
  const allCombos = identifyCombos(playerHand, trumpInfo);

  for (const combo of allCombos) {
    if (combo.type === ComboType.Invalid) continue;

    const isTrumpCombo =
      combo.cards.length > 0 && isTrump(combo.cards[0], trumpInfo);
    const suit: Suit = isTrumpCombo ? Suit.None : combo.cards[0].suit;
    const totalPairs = calculateComboPairs(combo);
    const sig = getComboSignature(combo.cards);

    // Check unbeatability: either pre-marked from unbeatable suit analysis, or evaluate trump combos directly
    let isUnbeatable = unbeatableSignatures.has(sig);
    if (!isUnbeatable && isTrumpCombo) {
      isUnbeatable = isComboUnbeatableFromPerception(
        combo,
        Suit.None,
        perception,
      );
    }

    straightCombos.push({
      type: combo.type,
      cards: combo.cards,
      metadata: createMetadata(
        combo.cards,
        suit,
        isUnbeatable,
        totalPairs,
        combo.isBreakingPair ?? false,
      ),
    });
  }

  return straightCombos;
}

/**
 * Get all unbeatable cards and individual unbeatable component combos in a specific non-trump suit.
 * Uses precomputed `AIPerception` (zero extra `createMemoryContext()` calls).
 */
function getAllUnbeatableCardsInSuit(
  suit: Suit,
  playerHand: Card[],
  gameState: GameState,
  playerId: PlayerId,
  perception: AIPerception,
): { unbeatableCards: Card[]; unbeatableCombos: Combo[] } {
  const suitCards = playerHand.filter(
    (card) => card.suit === suit && !isTrump(card, gameState.trumpInfo),
  );

  if (suitCards.length === 0) {
    return { unbeatableCards: [], unbeatableCombos: [] };
  }

  // Check if all other players are void using cached perception voids
  const voidStatus = checkOtherPlayersVoidStatus(suit, gameState, playerId, {
    playedCards: perception.playedCards,
    suitVoidsByPlayer: perception.suitVoidsByPlayer,
  });
  const allCombos = identifyCombos(suitCards, gameState.trumpInfo);

  if (voidStatus.allOpponentsVoid) {
    return { unbeatableCards: suitCards, unbeatableCombos: allCombos };
  }

  const unbeatableCards: Card[] = [];
  const unbeatableCombos: Combo[] = [];

  for (const combo of allCombos) {
    const unbeatable = isComboUnbeatable(
      combo,
      suit,
      perception.playedCards,
      playerHand,
      gameState.trumpInfo,
      perception.visibleKittyCards,
    );

    if (unbeatable) {
      unbeatableCombos.push(combo);
      unbeatableCards.push(...combo.cards);
    }
  }

  // Deduplicate by deck-specific card ID
  const uniqueCards = Array.from(
    new Map(unbeatableCards.map((card) => [card.id, card])).values(),
  );

  return { unbeatableCards: uniqueCards, unbeatableCombos };
}

/**
 * Get a unique signature for a combo based on its card IDs
 */
function getComboSignature(cards: Card[]): string {
  return cards
    .map((card) => card.id)
    .sort()
    .join(",");
}

/**
 * Create metadata for a candidate lead
 */
function createMetadata(
  cards: Card[],
  suit: Suit,
  isUnbeatable: boolean,
  totalPairs: number,
  isBreakingPair: boolean,
): CandidateLead["metadata"] {
  const isTrumpSuit = suit === Suit.None;
  return {
    suit,
    length: cards.length,
    points: cards.reduce((sum, card) => sum + card.points, 0),
    isUnbeatable,
    totalPairs,
    isTrump: isTrumpSuit,
    isBreakingPair,
  };
}

/**
 * Calculate total pairs in a combo
 */
function calculateComboPairs(combo: Combo): number {
  switch (combo.type) {
    case ComboType.Single:
      return 0;
    case ComboType.Pair:
      return 1;
    case ComboType.Tractor:
      return combo.cards.length / 2;
    default:
      return 0;
  }
}
