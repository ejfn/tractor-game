import {
  GameContext,
  GameState,
  PlayableSuit,
  PlayerId,
  PointPressure,
  Suit,
} from "../../types";
import { createGameContext } from "../aiGameContext";
import { AIPerception, getOrBuildPerception } from "../perception";

/**
 * Context information for leading strategy EV scoring.
 * Backed directly by the single cached `AIPerception` snapshot.
 */
export interface LeadingContext {
  leadTrumpPairsPlayed: number; // Number of trump pairs played as leads
  trumpCardsPlayed: number; // Total trump cards played so far
  playerTrumpPairs: number; // Total trump pairs in current player's hand
  isAttackingTeam: boolean; // Whether current player is on attacking team
  pointPressure: PointPressure; // Point pressure level for strategic decisions
  teammate: {
    voidSuits: Set<PlayableSuit>; // Suits teammate is void in
    isTrumpVoid: boolean; // Whether teammate is void in trump
  };
  opponents: {
    voidSuits: Set<PlayableSuit>; // Suits ALL opponents are void in
    anyVoidSuits: Set<PlayableSuit>; // Suits ANY opponent is void in
    ruffThreatSuits: Set<PlayableSuit>; // Suits where >=1 opponent is void AND NOT trump-void
    isTrumpVoid: boolean; // Whether ALL opponents are void in trump
  };
  perception: AIPerception;
}

const PLAYABLE_SUITS: readonly PlayableSuit[] = [
  Suit.Spades,
  Suit.Hearts,
  Suit.Diamonds,
  Suit.Clubs,
];

/**
 * Collect leading context directly from cached `AIPerception` (zero extra history replays).
 */
export function collectLeadingContext(
  gameState: GameState,
  playerId: PlayerId,
  precomputedContext?: GameContext,
): LeadingContext {
  const gameContext =
    precomputedContext ?? createGameContext(gameState, playerId);
  const perception = getOrBuildPerception(gameContext, gameState, playerId);

  const teammatePerception = perception.teammateId
    ? perception.players[perception.teammateId]
    : undefined;
  const teammateVoids = new Set<PlayableSuit>(
    teammatePerception ? teammatePerception.suitVoids : [],
  );

  const allOpponentVoidSuits = new Set<PlayableSuit>();
  const anyOpponentVoidSuits = new Set<PlayableSuit>();
  const ruffThreatSuits = new Set<PlayableSuit>();

  for (const suit of PLAYABLE_SUITS) {
    const suitInfo = perception.suits[suit];
    if (suitInfo.ruffThreat.allOpponentsVoid) {
      allOpponentVoidSuits.add(suit);
    }
    const anyVoid = perception.opponentIds.some((id) =>
      perception.players[id]?.suitVoids.has(suit),
    );
    if (anyVoid) {
      anyOpponentVoidSuits.add(suit);
    }
    if (suitInfo.ruffThreat.anyOpponentCanRuff) {
      ruffThreatSuits.add(suit);
    }
  }

  return {
    leadTrumpPairsPlayed: perception.leadTrumpPairsPlayed,
    trumpCardsPlayed: perception.trumpCardsPlayed,
    playerTrumpPairs: perception.trumpPairsCount,
    isAttackingTeam: gameContext.isAttackingTeam,
    pointPressure: gameContext.pointPressure,
    teammate: {
      voidSuits: teammateVoids,
      isTrumpVoid: perception.teammateTrumpVoid,
    },
    opponents: {
      voidSuits: allOpponentVoidSuits,
      anyVoidSuits: anyOpponentVoidSuits,
      ruffThreatSuits,
      isTrumpVoid: perception.allOpponentsTrumpVoid,
    },
    perception,
  };
}
