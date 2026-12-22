import { isTrump } from "../game/cardValue";
import { generateAllCardsForSuitOrTrump } from "../game/publicCardTracking";
import {
  Card,
  GameContext,
  GameState,
  PlayerId,
  PointPressure,
  Suit,
  TrickPosition,
  TrickWinnerAnalysis,
} from "../types";
import {
  createMemoryContext,
  getNextPlayerId,
  isNextPlayerVoidInSuit,
} from "./aiCardMemory";
import { buildAIPerception } from "./perception/buildPerception";

/**
 * Analyzes the current game state to provide strategic context for AI decision making
 */

export function createGameContext(
  gameState: GameState,
  playerId: PlayerId,
): GameContext {
  // Core game context
  const isAttackingTeam = isPlayerOnAttackingTeam(gameState, playerId);
  const currentPoints = getCurrentAttackingPoints(gameState);

  // Analyze current trick winner for enhanced strategy (only if trick has plays)
  const trickWinnerAnalysis =
    gameState.currentTrick && gameState.currentTrick.plays.length > 0
      ? analyzeTrickWinner(gameState, playerId)
      : undefined;
  const trickPosition = getTrickPosition(gameState, playerId);
  const tricksRemaining = calculateTricksRemaining(gameState);
  const pointPressure = calculatePointPressure(
    currentPoints,
    isAttackingTeam,
    tricksRemaining,
  );

  // Create memory context ONCE per turn
  const memoryContext = createMemoryContext(gameState);

  // Calculate nextPlayerVoidLed (resolve index from playerId, not assuming currentPlayerIndex)
  let nextPlayerVoidLed = false;
  const leadCard = gameState.currentTrick?.plays[0]?.cards[0];
  const playerIndex = gameState.players.findIndex((p) => p.id === playerId);
  const resolvedPlayerIndex =
    playerIndex !== -1 ? playerIndex : gameState.currentPlayerIndex;
  const nextPlayerId = getNextPlayerId(gameState, resolvedPlayerIndex);

  if (leadCard && nextPlayerId) {
    const leadSuit = isTrump(leadCard, gameState.trumpInfo)
      ? Suit.None
      : leadCard.suit;
    nextPlayerVoidLed = isNextPlayerVoidInSuit(
      nextPlayerId,
      leadSuit,
      memoryContext,
    );
  }

  // Update the nextPlayerVoidLed field
  memoryContext.nextPlayerVoidLed = nextPlayerVoidLed;

  // Build unified cached AIPerception snapshot reusing the single memoryContext
  const perception = buildAIPerception(gameState, playerId, memoryContext);

  // Return clean GameContext + MemoryContext + cached AIPerception structure
  return {
    // Core Game Info
    isAttackingTeam,
    currentPoints,
    trickPosition,
    pointPressure,
    currentPlayer: playerId,
    trumpInfo: gameState.trumpInfo,
    trickWinnerAnalysis,

    // Memory System
    memoryContext,

    // Unified perception snapshot
    perception,
  };
}

/**
 * NEW: Analyzes the current trick winner for enhanced AI strategy
 * This leverages the new real-time winningPlayerId tracking
 */
export function analyzeTrickWinner(
  gameState: GameState,
  playerId: PlayerId,
): TrickWinnerAnalysis {
  const currentTrick = gameState.currentTrick;

  // This function should only be called when there's an active trick with at least one play
  if (!currentTrick) {
    throw new Error("analyzeTrickWinner called with no active trick");
  }
  if (currentTrick.plays.length === 0) {
    throw new Error("analyzeTrickWinner called with no active plays in trick");
  }

  const currentWinner =
    currentTrick.winningPlayerId || currentTrick.plays[0]?.playerId;
  const currentPlayer = gameState.players.find((p) => p.id === playerId);
  if (!currentPlayer) {
    throw new Error(`Player ${playerId} not found`);
  }

  // Determine team relationships
  const isTeammateWinning = isTeammate(gameState, playerId, currentWinner);
  const trickPoints = currentTrick.points;

  // Determine trump situation
  const leadingCards = currentTrick.plays[0]?.cards || [];
  const winningCards =
    currentTrick.plays.find((play) => play.playerId === currentWinner)?.cards ||
    leadingCards;

  const isTrumpLead = leadingCards.some((card) =>
    isTrump(card, gameState.trumpInfo),
  );
  const isCurrentlyTrumped =
    !isTrumpLead &&
    winningCards.some((card) => isTrump(card, gameState.trumpInfo));

  return {
    currentWinner,
    isTeammateWinning,
    isTrumpLead,
    isCurrentlyTrumped,
    trickPoints,
  };
}

/**
 * Determines if a player is on the attacking team
 * Team A (Human + Bot2) vs Team B (Bot1 + Bot3)
 * The attacking team is determined by which team is NOT defending in the current round
 */
function isPlayerOnAttackingTeam(
  gameState: GameState,
  playerId: PlayerId,
): boolean {
  // Find the player's team
  const player = gameState.players.find((p) => p.id === playerId);
  if (!player) {
    throw new Error(`Player ${playerId} not found in game state`);
  }

  // Find the team data for this player
  const playerTeam = gameState.teams.find((team) => team.id === player.team);
  if (!playerTeam) {
    throw new Error(`Team ${player.team} not found for player ${playerId}`);
  }

  // Attacking team is the team that is NOT defending
  return !playerTeam.isDefending;
}

/**
 * Calculates total points collected by the attacking team so far
 */
function getCurrentAttackingPoints(gameState: GameState): number {
  // Find the attacking team (the team that is NOT defending)
  const attackingTeam = gameState.teams.find((team) => !team.isDefending);

  if (!attackingTeam) {
    throw new Error("No attacking team found in game state");
  }

  // Return the current points accumulated by the attacking team
  // This includes points from all completed tricks won by the attacking team
  return attackingTeam.points;
}

/**
 * Calculates approximate tricks remaining per player in the current round
 */
function calculateTricksRemaining(gameState: GameState): number {
  const totalCardsRemaining = gameState.players.reduce(
    (sum, player) => sum + player.hand.length,
    0,
  );
  return Math.floor(totalCardsRemaining / 4);
}

/**
 * Determines the player's position in the current trick
 */
export function getTrickPosition(
  gameState: GameState,
  playerId: PlayerId,
): TrickPosition {
  const { currentTrick } = gameState;

  if (!currentTrick) {
    // Player is leading
    return TrickPosition.First;
  }

  // Check if this player has already played in the trick
  const playerPlayIndex = currentTrick.plays.findIndex(
    (play) => play.playerId === playerId,
  );

  if (playerPlayIndex !== -1) {
    // Player has already played, return their actual position
    switch (playerPlayIndex) {
      case 0:
        return TrickPosition.First; // Leader
      case 1:
        return TrickPosition.Second;
      case 2:
        return TrickPosition.Third;
      case 3:
        return TrickPosition.Fourth;
      default:
        return TrickPosition.First; // Fallback
    }
  }

  // Player hasn't played yet, determine their upcoming position
  switch (currentTrick.plays.length) {
    case 0:
      return TrickPosition.First; // First player (leader)
    case 1:
      return TrickPosition.Second; // Second player (first follower)
    case 2:
      return TrickPosition.Third; // Third player (second follower)
    case 3:
      return TrickPosition.Fourth; // Fourth player (third follower)
  }
  // Unreachable for a valid 4-player trick (plays.length is always 0-3)
  return TrickPosition.First;
}

/**
 * Calculates point pressure based on attacking team's progress, distance to upgrade
 * boundaries (0 / 40 / 80 / 120 / 160), and remaining tricks.
 */
function calculatePointPressure(
  currentPoints: number,
  isAttackingTeam: boolean,
  tricksRemaining: number = 12,
): PointPressure {
  const pointsToFlip = Math.max(0, 80 - currentPoints);
  const progressRatio = currentPoints / 80;
  const nearUpgradeBoundary =
    currentPoints === 0 ||
    Math.abs(currentPoints - 40) <= 15 ||
    Math.abs(currentPoints - 80) <= 15 ||
    Math.abs(currentPoints - 120) <= 15 ||
    Math.abs(currentPoints - 160) <= 15;
  const lateGame = tricksRemaining <= 6;

  if (isAttackingTeam) {
    if (pointsToFlip > 0 && lateGame && pointsToFlip <= tricksRemaining * 15) {
      return PointPressure.HIGH;
    }
    if (progressRatio < 0.3) {
      return PointPressure.HIGH;
    }
    if (progressRatio < 0.7 || (nearUpgradeBoundary && currentPoints >= 80)) {
      return PointPressure.MEDIUM;
    }
    return PointPressure.LOW;
  } else {
    if (
      progressRatio >= 0.7 ||
      (lateGame && pointsToFlip <= 25 && pointsToFlip > 0)
    ) {
      return PointPressure.HIGH;
    }
    if (progressRatio >= 0.3 || (lateGame && nearUpgradeBoundary)) {
      return PointPressure.MEDIUM;
    }
    return PointPressure.LOW;
  }
}

/**
 * Generate remaining unseen cards for a specific suit or trump group
 *
 * @param suit - The suit to analyze (or Suit.None for all trump cards)
 * @param context - Game context containing all necessary state and memory
 * @param gameState - Current game state
 * @returns Array of unseen cards in the specified suit/trump group
 */
export function getRemainingUnseenCards(
  suit: Suit,
  context: GameContext,
  gameState: GameState,
): Card[] {
  const currentPlayerId = context.currentPlayer;
  const trumpInfo = context.trumpInfo;

  // Use the memory context directly
  const cardMemory = context.memoryContext;
  const currentPlayer = gameState.players.find((p) => p.id === currentPlayerId);
  if (!currentPlayer) return [];

  // Generate all cards for the suit/trump group (from 2 decks)
  const allCardsInGroup = generateAllCardsForSuitOrTrump(suit, trumpInfo);

  // Helper to check if card belongs to the target suit/trump group
  const belongsToGroup = (card: Card): boolean =>
    suit === Suit.None
      ? isTrump(card, trumpInfo)
      : !isTrump(card, trumpInfo) && card.suit === suit;

  // Get all seen deck-specific card IDs (in a 2-deck game, seeing 1 copy must not erase both)
  const seenCardIds = new Set<string>();

  // 1. All played cards from memory (includes currentTrick via createMemoryContext)
  cardMemory.playedCards.forEach((card) => {
    if (belongsToGroup(card)) {
      seenCardIds.add(card.id);
    }
  });

  // 2. Current player's hand
  currentPlayer.hand.forEach((card) => {
    if (belongsToGroup(card)) {
      seenCardIds.add(card.id);
    }
  });

  // 3. Kitty cards (if current player is round starter and kitty is visible)
  const isRoundStarter =
    gameState.players[gameState.roundStartingPlayerIndex]?.id ===
    currentPlayerId;
  if (isRoundStarter && gameState.kittyCards) {
    gameState.kittyCards.forEach((card) => {
      if (belongsToGroup(card)) {
        seenCardIds.add(card.id);
      }
    });
  }

  // Filter out seen cards by deck-specific id
  return allCardsInGroup.filter((card) => !seenCardIds.has(card.id));
}

function isTeammate(
  gameState: GameState,
  playerId1: PlayerId,
  playerId2: PlayerId,
): boolean {
  // Get both players from gameState
  const player1 = gameState.players.find((p) => p.id === playerId1);
  const player2 = gameState.players.find((p) => p.id === playerId2);

  if (!player1 || !player2) {
    return false;
  }

  // Players are teammates if they're on the same team
  return player1.team === player2.team;
}
