import {
  Card,
  Combo,
  MemoryContext,
  PlayableSuit,
  PlayerId,
  Suit,
  TrickPosition,
  TrumpInfo,
} from "../../types";

/**
 * Public-information-only tactical perception snapshot built once per AI turn
 * and shared by both the rule-based engine and the LLM prompt layer.
 */

export interface PinnedCardInfo {
  card: Card;
  ownerId: PlayerId;
  /** True when the owner cannot have buried the card in the kitty (non-banker). */
  isCertain: boolean;
}

export interface PlayerPerception {
  playerId: PlayerId;
  publicHandLength: number;
  suitVoids: Set<PlayableSuit>;
  trumpVoid: boolean;
  pairVoidSuits: Set<PlayableSuit>;
  tractorVoidSuits: Set<PlayableSuit>;
  trumpPairVoid: boolean;
  trumpTractorVoid: boolean;
  pinnedCards: PinnedCardInfo[];
  knownMinTrumps: number;
}

export interface SuitRuffThreat {
  suit: PlayableSuit;
  /** Opponents confirmed void in `suit` who are NOT confirmed trump-void. */
  voidRuffOpponents: PlayerId[];
  /** True if at least one opponent can currently ruff `suit`. */
  anyOpponentCanRuff: boolean;
  /** Opponents still to act in the active trick who can ruff `suit`. */
  remainingRuffOpponents: PlayerId[];
  /** True if an opponent still to act in the active trick can ruff `suit`. */
  remainingOpponentCanRuff: boolean;
  /** True if the immediate next player (when an opponent) can ruff `suit`. */
  immediateNextOpponentCanRuff: boolean;
  /** True if all opponents are confirmed void in `suit`. */
  allOpponentsVoid: boolean;
  /** True if all other three players (teammate + opponents) are confirmed void in `suit`. */
  allOtherPlayersVoid: boolean;
  /** True if all opponents are confirmed trump-void. */
  allOpponentsTrumpVoid: boolean;
}

export interface SuitPerception {
  suit: PlayableSuit;
  unseenCards: Card[];
  unseenPoints: number;
  ownCards: Card[];
  ownLength: number;
  ruffThreat: SuitRuffThreat;
}

export interface TeammateWinSafety {
  isSafe: boolean;
  reason: string;
  remainingOpponentCanRuff: boolean;
  isBoss: boolean;
  unseenLeadSuitCount: number;
}

export interface ScoreRacePerception {
  attackingPoints: number;
  isAttackingTeam: boolean;
  pointsToBreakEven: number;
  nextUpgradeBoundary: number;
  distanceToNextBoundary: number;
  /** Known kitty points when observer is the banker during Playing; else null. */
  knownKittyPoints: number | null;
  /** Conservative estimate when kitty is hidden. */
  estimatedKittyPoints: number;
  /** Final-trick kitty multiplier (`2^(numLeadPairs + 1)`) if active trick is final, else 1. */
  currentTrickKittyMultiplier: number;
}

export interface EndgameFlags {
  handSize: number;
  tricksRemaining: number;
  completedTricksCount: number;
  isEndgame: boolean;
  isPenultimateTrick: boolean;
  isFinalTrick: boolean;
}

export interface PartnerLeadSignal {
  trickIndex: number;
  suit: Suit;
  isTrump: boolean;
  cardsCount: number;
}

export interface TrickPerception {
  hasActivePlays: boolean;
  trickPosition: TrickPosition;
  leadingCards: Card[];
  leadingSuit: Suit | undefined;
  isTrumpLead: boolean;
  isCurrentlyTrumped: boolean;
  currentWinnerId: PlayerId | null;
  currentWinnerCards: Card[];
  currentWinnerStrength: number;
  isTeammateWinning: boolean;
  trickPoints: number;
  yetToPlay: PlayerId[];
  remainingOpponents: PlayerId[];
  nextPlayerId: PlayerId | null;
  nextPlayerVoidLed: boolean;
  nextPlayerTrumpVoid: boolean;
}

export interface AIPerception {
  observerId: PlayerId;
  observerIndex: number;
  roundStarterId: PlayerId | null;
  isRoundStarter: boolean;
  teammateId: PlayerId | null;
  opponentIds: PlayerId[];
  trumpInfo: TrumpInfo;
  isNoTrump: boolean;
  observerHand: Card[];
  visibleKittyCards: Card[];
  playedCards: Card[];
  playedCardIds: Set<string>;
  memoryContext: MemoryContext;

  // Player-level public inference
  players: Record<string, PlayerPerception>;
  suitVoidsByPlayer: Record<string, Set<PlayableSuit>>;
  allOpponentsTrumpVoid: boolean;
  teammateTrumpVoid: boolean;

  // Unseen cards & points per suit/trump
  unseenBySuit: Map<Suit, Card[]>;
  unseenPointsBySuit: Map<Suit, number>;
  unseenTrumps: Card[];
  unseenTrumpPoints: number;
  suits: Record<PlayableSuit, SuitPerception>;

  // Observer hand structural facts
  suitLengths: Record<PlayableSuit, number>;
  trumpCount: number;
  trumpPairsCount: number;
  handPairsByCommonId: Map<string, Card[]>;
  handTractors: Combo[];
  futureBossCardIds: Set<string>;
  trumpBossCardIds: Set<string>;

  // Trick, endgame, score-race, and historical signals
  trick: TrickPerception;
  endgame: EndgameFlags;
  scoreRace: ScoreRacePerception;
  partnerLeadSignals: PartnerLeadSignal[];
  trumpCardsPlayed: number;
  leadTrumpPairsPlayed: number;
  trumpPairsPlayed: number;
}
