import { compareCards } from "../../game/cardComparison";
import { calculateCardStrategicValue, isTrump } from "../../game/cardValue";
import { getFinalTrickMultiplier } from "../../game/kittyManager";
import {
  collectPlayedCards,
  generateAllCardsForSuitOrTrump,
  getWinningCardsByPlayerId,
  groupCardsByCommonId,
} from "../../game/publicCardTracking";
import { findAllTractors } from "../../game/tractorLogic";
import {
  Card,
  GameContext,
  GamePhase,
  GameState,
  MemoryContext,
  PlayableSuit,
  PlayerId,
  Suit,
  TrickPosition,
  TrumpInfo,
} from "../../types";
import { createMemoryContext } from "../aiCardMemory";
import {
  AIPerception,
  EndgameFlags,
  PartnerLeadSignal,
  PlayerPerception,
  ScoreRacePerception,
  SuitPerception,
  SuitRuffThreat,
} from "./types";

const PLAYABLE_SUITS: readonly PlayableSuit[] = [
  Suit.Spades,
  Suit.Hearts,
  Suit.Diamonds,
  Suit.Clubs,
];

const UPGRADE_BOUNDARIES: readonly number[] = [0, 40, 80, 120, 160, 200];

const DEFAULT_ESTIMATED_KITTY_POINTS = 15;

/**
 * Helper: determine whether the round is No-Trump.
 */
export function isNoTrumpRound(trumpInfo: TrumpInfo): boolean {
  return !trumpInfo.trumpSuit || trumpInfo.trumpSuit === Suit.None;
}

/**
 * Helper: determine the seat position for `playerId` without relying on `currentPlayerIndex`.
 */
function resolveTrickPosition(
  gameState: GameState,
  playerId: PlayerId,
): TrickPosition {
  const trick = gameState.currentTrick;
  if (!trick || trick.plays.length === 0) {
    return TrickPosition.First;
  }
  const existingIdx = trick.plays.findIndex((p) => p.playerId === playerId);
  const posIdx = existingIdx !== -1 ? existingIdx : trick.plays.length;
  switch (posIdx) {
    case 0:
      return TrickPosition.First;
    case 1:
      return TrickPosition.Second;
    case 2:
      return TrickPosition.Third;
    case 3:
      return TrickPosition.Fourth;
    default:
      return TrickPosition.First;
  }
}

/**
 * Helper: maximum `"basic"` strategic value across a set of cards.
 */
export function getMaxBasicCardValue(
  cards: Card[],
  trumpInfo: TrumpInfo,
): number {
  if (cards.length === 0) {
    return 0;
  }
  let maxVal = 0;
  for (const card of cards) {
    const val = calculateCardStrategicValue(card, trumpInfo, "basic");
    if (val > maxVal) {
      maxVal = val;
    }
  }
  return maxVal;
}

/**
 * Helper: compute the next relevant upgrade boundary and distance for the attacking team score.
 */
function computeScoreBoundary(attackingPoints: number): {
  nextBoundary: number;
  distance: number;
} {
  for (const boundary of UPGRADE_BOUNDARIES) {
    if (attackingPoints < boundary) {
      return {
        nextBoundary: boundary,
        distance: boundary - attackingPoints,
      };
    }
  }
  const next = (Math.floor(attackingPoints / 40) + 1) * 40;
  return {
    nextBoundary: next,
    distance: next - attackingPoints,
  };
}

/**
 * Build a unified, strictly public-information-only `AIPerception` snapshot for `observerId`.
 *
 * Public-information contract:
 * - NEVER reads `player.hand` contents for any player other than `observerId`.
 * - Reads `gameState.kittyCards` ONLY when `observerId` is the round starter AND
 *   `gameState.gamePhase === GamePhase.Playing` (during `KittySwap`, `kittyCards` still holds
 *   the 8 dealt cards already inside the starter's hand).
 * - Accepts an already-built `memoryContext` so callers do ≤ 1 trick-history replay per turn.
 */
export function buildAIPerception(
  gameState: GameState,
  observerId: PlayerId,
  existingMemory?: MemoryContext,
): AIPerception {
  const { players, trumpInfo, teams, tricks, currentTrick } = gameState;
  const memoryContext = existingMemory ?? createMemoryContext(gameState);

  const observerIndex = players.findIndex((p) => p.id === observerId);
  const observerPlayer = observerIndex !== -1 ? players[observerIndex] : null;
  const observerHand = observerPlayer ? observerPlayer.hand : [];
  const observerTeam = observerPlayer?.team;

  const roundStarter =
    gameState.roundStartingPlayerIndex >= 0 &&
    gameState.roundStartingPlayerIndex < players.length
      ? players[gameState.roundStartingPlayerIndex]
      : null;
  const roundStarterId = roundStarter ? roundStarter.id : null;
  const isRoundStarter = roundStarterId === observerId;

  // Kitty cards are visible only to the banker after burying them (Playing phase)
  const visibleKittyCards: Card[] =
    isRoundStarter &&
    gameState.gamePhase === GamePhase.Playing &&
    Array.isArray(gameState.kittyCards)
      ? gameState.kittyCards
      : [];

  const teammatePlayer = observerTeam
    ? players.find((p) => p.id !== observerId && p.team === observerTeam)
    : undefined;
  const teammateId = teammatePlayer ? teammatePlayer.id : null;
  const opponentIds = observerTeam
    ? players.filter((p) => p.team !== observerTeam).map((p) => p.id)
    : players.filter((p) => p.id !== observerId).map((p) => p.id);

  // Use played cards from memoryContext (avoid rescanning tricks)
  const playedCards =
    memoryContext.playedCards.length > 0 ||
    (tricks.length === 0 && (!currentTrick || currentTrick.plays.length === 0))
      ? memoryContext.playedCards
      : collectPlayedCards(gameState);
  const playedCardIds = new Set<string>(playedCards.map((c) => c.id));

  // Build set of all card IDs accounted for by this observer (played ∪ own hand ∪ visible kitty)
  const accountedCardIds = new Set<string>(playedCardIds);
  for (const card of observerHand) {
    accountedCardIds.add(card.id);
  }
  for (const card of visibleKittyCards) {
    accountedCardIds.add(card.id);
  }

  // Compute unseen cards & unseen points for all 4 playable suits (non-trump) + Suit.None (trump)
  const unseenBySuit = new Map<Suit, Card[]>();
  const unseenPointsBySuit = new Map<Suit, number>();
  const noTrump = isNoTrumpRound(trumpInfo);

  const populateSuitUnseen = (suit: Suit): Card[] => {
    const allCards = generateAllCardsForSuitOrTrump(suit, trumpInfo);
    const unseen = allCards.filter((card) => !accountedCardIds.has(card.id));
    unseenBySuit.set(suit, unseen);
    let pts = 0;
    for (const card of unseen) {
      pts += card.points;
    }
    unseenPointsBySuit.set(suit, pts);
    return unseen;
  };

  for (const suit of PLAYABLE_SUITS) {
    if (!noTrump && trumpInfo.trumpSuit === suit) {
      unseenBySuit.set(suit, []);
      unseenPointsBySuit.set(suit, 0);
    } else {
      populateSuitUnseen(suit);
    }
  }
  const unseenTrumps = populateSuitUnseen(Suit.None);
  const unseenTrumpPoints = unseenPointsBySuit.get(Suit.None) ?? 0;

  // Initialize player perceptions from memoryContext + public hand lengths + count-based voids
  const playerPerceptions: Record<string, PlayerPerception> = {};
  const suitVoidsByPlayer: Record<string, Set<PlayableSuit>> = {};

  for (const player of players) {
    const mem = memoryContext.playerMemories[player.id];
    const suitVoids = new Set<PlayableSuit>(mem ? mem.suitVoids : []);
    const pairVoidSuits = new Set<PlayableSuit>(
      mem?.pairVoidSuits ? mem.pairVoidSuits : [],
    );
    const tractorVoidSuits = new Set<PlayableSuit>(
      mem?.tractorVoidSuits ? mem.tractorVoidSuits : [],
    );
    let trumpVoid = mem ? mem.trumpVoid : false;
    let trumpPairVoid = mem?.trumpPairVoid ?? false;
    let trumpTractorVoid = mem?.trumpTractorVoid ?? false;

    // Public hand-length void: only treat 0 cards as void in a genuine endgame
    // (guards against synthetic unit tests that leave other players' hands unpopulated).
    const isGenuineEmptyHand =
      player.hand.length === 0 && tricks.length > 0 && observerHand.length <= 1;
    if (isGenuineEmptyHand) {
      trumpVoid = true;
      trumpPairVoid = true;
      trumpTractorVoid = true;
      for (const suit of PLAYABLE_SUITS) {
        suitVoids.add(suit);
        pairVoidSuits.add(suit);
        tractorVoidSuits.add(suit);
      }
    }

    // Count-based voids for other players: if 0 unseen cards remain, no other player can hold any
    if (player.id !== observerId) {
      for (const suit of PLAYABLE_SUITS) {
        const isTrumpSuit = !noTrump && trumpInfo.trumpSuit === suit;
        if (isTrumpSuit) {
          continue;
        }
        const unseen = unseenBySuit.get(suit) ?? [];
        if (unseen.length === 0) {
          suitVoids.add(suit);
          pairVoidSuits.add(suit);
          tractorVoidSuits.add(suit);
        }
      }
      if (unseenTrumps.length === 0) {
        trumpVoid = true;
        trumpPairVoid = true;
        trumpTractorVoid = true;
      }
    }

    playerPerceptions[player.id] = {
      playerId: player.id,
      publicHandLength: player.hand.length,
      suitVoids,
      trumpVoid,
      pairVoidSuits,
      tractorVoidSuits,
      trumpPairVoid,
      trumpTractorVoid,
      pinnedCards: [],
      knownMinTrumps: 0,
    };
    suitVoidsByPlayer[player.id] = suitVoids;
  }

  // declarationHistory card pinning: publicly revealed trump cards held until played/seen
  const declarationHistory =
    gameState.trumpDeclarationState?.declarationHistory ?? [];
  const seenPinnedKeys = new Set<string>();
  for (const decl of declarationHistory) {
    const ownerPerception = playerPerceptions[decl.playerId];
    if (!ownerPerception) {
      continue;
    }
    const isCertain = decl.playerId !== roundStarterId;
    for (const card of decl.cards) {
      // Skip cards already played, in observer's own hand, or visible in banker's kitty
      if (accountedCardIds.has(card.id)) {
        continue;
      }
      // If the declarer is already confirmed trump-void, declared card cannot still be held
      if (ownerPerception.trumpVoid) {
        continue;
      }
      const key = `${decl.playerId}:${card.id}`;
      if (seenPinnedKeys.has(key)) {
        continue;
      }
      seenPinnedKeys.add(key);
      ownerPerception.pinnedCards.push({
        card,
        ownerId: decl.playerId,
        isCertain,
      });
      if (isCertain && isTrump(card, trumpInfo)) {
        ownerPerception.knownMinTrumps += 1;
      }
    }
  }

  // Observer hand structural facts
  const suitLengths: Record<PlayableSuit, number> = {
    [Suit.Spades]: 0,
    [Suit.Hearts]: 0,
    [Suit.Diamonds]: 0,
    [Suit.Clubs]: 0,
  };
  const ownCardsBySuit: Record<PlayableSuit, Card[]> = {
    [Suit.Spades]: [],
    [Suit.Hearts]: [],
    [Suit.Diamonds]: [],
    [Suit.Clubs]: [],
  };
  let trumpCount = 0;
  const ownTrumpCards: Card[] = [];

  for (const card of observerHand) {
    if (isTrump(card, trumpInfo)) {
      trumpCount += 1;
      ownTrumpCards.push(card);
    } else if (card.suit !== Suit.None) {
      const ps = card.suit as PlayableSuit;
      suitLengths[ps] += 1;
      ownCardsBySuit[ps].push(card);
    }
  }

  const handPairsByCommonId = groupCardsByCommonId(observerHand);
  let trumpPairsCount = 0;
  handPairsByCommonId.forEach((cards) => {
    if (cards.length === 2 && isTrump(cards[0], trumpInfo)) {
      trumpPairsCount += 1;
    }
  });
  const handTractors = findAllTractors(observerHand, trumpInfo);

  // Precompute future bosses (non-trump) and trump bosses in observer's hand
  const futureBossCardIds = new Set<string>();
  const trumpBossCardIds = new Set<string>();
  for (const card of observerHand) {
    if (isTrump(card, trumpInfo)) {
      const beatenByUnseen = unseenTrumps.some(
        (u) => compareCards(u, card, trumpInfo) > 0,
      );
      if (!beatenByUnseen) {
        trumpBossCardIds.add(card.id);
      }
    } else if (card.suit !== Suit.None) {
      const unseenInSuit = unseenBySuit.get(card.suit) ?? [];
      const beatenByUnseen = unseenInSuit.some(
        (u) => compareCards(u, card, trumpInfo) > 0,
      );
      if (!beatenByUnseen) {
        futureBossCardIds.add(card.id);
      }
    }
  }

  // Trick & actor perception
  const hasActivePlays = Boolean(currentTrick && currentTrick.plays.length > 0);
  const trickPosition = resolveTrickPosition(gameState, observerId);
  const leadingCards =
    hasActivePlays && currentTrick ? currentTrick.plays[0].cards : [];
  const isTrumpLead =
    hasActivePlays && leadingCards.some((c) => isTrump(c, trumpInfo));
  const leadingSuit: Suit | undefined = hasActivePlays
    ? isTrumpLead
      ? Suit.None
      : leadingCards[0]?.suit
    : undefined;

  const currentWinnerId: PlayerId | null =
    hasActivePlays && currentTrick
      ? currentTrick.winningPlayerId || currentTrick.plays[0].playerId
      : null;
  const currentWinnerCards =
    hasActivePlays && currentTrick
      ? getWinningCardsByPlayerId(currentTrick, currentWinnerId ?? undefined)
      : [];
  const currentWinnerStrength = getMaxBasicCardValue(
    currentWinnerCards,
    trumpInfo,
  );
  const isCurrentlyTrumped =
    hasActivePlays &&
    !isTrumpLead &&
    currentWinnerCards.some((c) => isTrump(c, trumpInfo));
  const isTeammateWinning = Boolean(
    currentWinnerId && teammateId && currentWinnerId === teammateId,
  );
  const trickPoints = hasActivePlays && currentTrick ? currentTrick.points : 0;

  // Determine players yet to act AFTER `observerId` in trick order
  const yetToPlay: PlayerId[] = [];
  if (
    hasActivePlays &&
    currentTrick &&
    observerIndex !== -1 &&
    players.length > 0
  ) {
    const alreadyPlayedIds = new Set(currentTrick.plays.map((p) => p.playerId));
    for (let step = 1; step < players.length; step++) {
      const idx = (observerIndex + step) % players.length;
      const pid = players[idx].id;
      if (pid !== observerId && !alreadyPlayedIds.has(pid)) {
        yetToPlay.push(pid);
      }
    }
  }
  const remainingOpponents = yetToPlay.filter((pid) =>
    opponentIds.includes(pid),
  );

  // Compute nextPlayerId directly (avoid calling mocked getNextPlayerId in tests)
  const resolvedPlayerIndex =
    observerIndex !== -1 ? observerIndex : gameState.currentPlayerIndex;
  const nextPlayerId: PlayerId | null =
    hasActivePlays &&
    currentTrick &&
    currentTrick.plays.length < players.length - 1
      ? (yetToPlay[0] ??
        players[(resolvedPlayerIndex + 1) % players.length]?.id ??
        null)
      : null;
  const nextPlayerPerception = nextPlayerId
    ? playerPerceptions[nextPlayerId]
    : undefined;
  const nextPlayerTrumpVoid = Boolean(nextPlayerPerception?.trumpVoid);
  let nextPlayerVoidLed = false;
  if (hasActivePlays && nextPlayerPerception && leadingSuit !== undefined) {
    if (leadingSuit === Suit.None) {
      nextPlayerVoidLed = nextPlayerPerception.trumpVoid;
    } else {
      nextPlayerVoidLed = nextPlayerPerception.suitVoids.has(
        leadingSuit as PlayableSuit,
      );
    }
  }

  // Per-suit ruff threat & SuitPerception
  const allOpponentsTrumpVoid =
    opponentIds.length > 0 &&
    opponentIds.every((id) => playerPerceptions[id]?.trumpVoid === true);
  const teammateTrumpVoid = Boolean(
    teammateId && playerPerceptions[teammateId]?.trumpVoid === true,
  );

  const suits = {} as Record<PlayableSuit, SuitPerception>;
  for (const suit of PLAYABLE_SUITS) {
    const voidRuffOpponents = opponentIds.filter((id) => {
      const p = playerPerceptions[id];
      return p !== undefined && p.suitVoids.has(suit) && !p.trumpVoid;
    });
    const remainingRuffOpponents = remainingOpponents.filter((id) => {
      const p = playerPerceptions[id];
      return p !== undefined && p.suitVoids.has(suit) && !p.trumpVoid;
    });
    const immediateNextOpponentCanRuff = Boolean(
      nextPlayerId &&
      opponentIds.includes(nextPlayerId) &&
      playerPerceptions[nextPlayerId]?.suitVoids.has(suit) &&
      !playerPerceptions[nextPlayerId]?.trumpVoid,
    );
    const allOpponentsVoid =
      opponentIds.length > 0 &&
      opponentIds.every((id) => playerPerceptions[id]?.suitVoids.has(suit));
    const allOtherPlayersIds = players
      .filter((p) => p.id !== observerId)
      .map((p) => p.id);
    const allOtherPlayersVoid =
      allOtherPlayersIds.length > 0 &&
      allOtherPlayersIds.every((id) =>
        playerPerceptions[id]?.suitVoids.has(suit),
      );

    const ruffThreat: SuitRuffThreat = {
      suit,
      voidRuffOpponents,
      anyOpponentCanRuff: voidRuffOpponents.length > 0,
      remainingRuffOpponents,
      remainingOpponentCanRuff: remainingRuffOpponents.length > 0,
      immediateNextOpponentCanRuff,
      allOpponentsVoid,
      allOtherPlayersVoid,
      allOpponentsTrumpVoid,
    };

    suits[suit] = {
      suit,
      unseenCards: unseenBySuit.get(suit) ?? [],
      unseenPoints: unseenPointsBySuit.get(suit) ?? 0,
      ownCards: ownCardsBySuit[suit],
      ownLength: suitLengths[suit],
      ruffThreat,
    };
  }

  // Endgame flags
  const handSize = observerHand.length;
  const isFinalTrickNow =
    Boolean(currentTrick?.isFinalTrick) ||
    (handSize > 0 &&
      (handSize === 1 || (hasActivePlays && leadingCards.length === handSize)));
  const tricksRemaining =
    hasActivePlays && leadingCards.length > 0
      ? Math.max(1, Math.ceil(handSize / leadingCards.length))
      : Math.max(0, handSize);
  const endgame: EndgameFlags = {
    handSize,
    tricksRemaining,
    completedTricksCount: tricks.length,
    isEndgame: handSize > 0 && handSize <= 4,
    isPenultimateTrick: !isFinalTrickNow && handSize === 2,
    isFinalTrick: isFinalTrickNow,
  };

  // Score-race & kitty multiplier perception
  const attackingTeam = teams.find((t) => !t.isDefending);
  const observerTeamObj = teams.find((t) => t.id === observerTeam);
  const isAttackingTeam = observerTeamObj ? !observerTeamObj.isDefending : true;
  const attackingPoints = attackingTeam ? attackingTeam.points : 0;
  const { nextBoundary, distance } = computeScoreBoundary(attackingPoints);

  const knownKittyPoints =
    isRoundStarter &&
    gameState.gamePhase === GamePhase.Playing &&
    visibleKittyCards.length > 0
      ? visibleKittyCards.reduce((sum, c) => sum + c.points, 0)
      : null;
  const estimatedKittyPoints =
    knownKittyPoints !== null
      ? knownKittyPoints
      : DEFAULT_ESTIMATED_KITTY_POINTS;
  const currentTrickKittyMultiplier =
    isFinalTrickNow && hasActivePlays && currentTrick
      ? getFinalTrickMultiplier(currentTrick, gameState)
      : 1;

  const scoreRace: ScoreRacePerception = {
    attackingPoints,
    isAttackingTeam,
    pointsToBreakEven: Math.max(0, 80 - attackingPoints),
    nextUpgradeBoundary: nextBoundary,
    distanceToNextBoundary: distance,
    knownKittyPoints,
    estimatedKittyPoints,
    currentTrickKittyMultiplier,
  };

  // Partner historical lead signals
  const partnerLeadSignals: PartnerLeadSignal[] = [];
  if (teammateId) {
    tricks.forEach((trick, idx) => {
      const leadPlay = trick.plays[0];
      if (
        !leadPlay ||
        leadPlay.playerId !== teammateId ||
        leadPlay.cards.length === 0
      ) {
        return;
      }
      const leadCard = leadPlay.cards[0];
      const leadIsTrump = isTrump(leadCard, trumpInfo);
      partnerLeadSignals.push({
        trickIndex: idx,
        suit: leadIsTrump ? Suit.None : leadCard.suit,
        isTrump: leadIsTrump,
        cardsCount: leadPlay.cards.length,
      });
    });
  }

  // Keep memoryContext.nextPlayerVoidLed aligned with exact perception
  memoryContext.nextPlayerVoidLed = nextPlayerVoidLed;

  return {
    observerId,
    observerIndex,
    roundStarterId,
    isRoundStarter,
    teammateId,
    opponentIds,
    trumpInfo,
    isNoTrump: noTrump,
    observerHand,
    visibleKittyCards,
    playedCards,
    playedCardIds,
    memoryContext,
    players: playerPerceptions,
    suitVoidsByPlayer,
    allOpponentsTrumpVoid,
    teammateTrumpVoid,
    unseenBySuit,
    unseenPointsBySuit,
    unseenTrumps,
    unseenTrumpPoints,
    suits,
    suitLengths,
    trumpCount,
    trumpPairsCount,
    handPairsByCommonId,
    handTractors,
    futureBossCardIds,
    trumpBossCardIds,
    trick: {
      hasActivePlays,
      trickPosition,
      leadingCards,
      leadingSuit,
      isTrumpLead,
      isCurrentlyTrumped,
      currentWinnerId,
      currentWinnerCards,
      currentWinnerStrength,
      isTeammateWinning,
      trickPoints,
      yetToPlay,
      remainingOpponents,
      nextPlayerId,
      nextPlayerVoidLed,
      nextPlayerTrumpVoid,
    },
    endgame,
    scoreRace,
    partnerLeadSignals,
    trumpCardsPlayed: memoryContext.trumpCardsPlayed,
    leadTrumpPairsPlayed: memoryContext.leadTrumpPairsPlayed,
    trumpPairsPlayed:
      memoryContext.trumpPairsPlayed ?? memoryContext.leadTrumpPairsPlayed,
  };
}

/**
 * Retrieve cached `AIPerception` from `context`, or build and cache it if absent
 * (handles synthetic `GameContext` literals in unit tests and direct module calls).
 */
export function getOrBuildPerception(
  context: GameContext,
  gameState: GameState,
  playerId: PlayerId,
): AIPerception {
  if (context.perception && context.perception.observerId === playerId) {
    return context.perception;
  }
  const perception = buildAIPerception(
    gameState,
    playerId,
    context.memoryContext,
  );
  context.perception = perception;
  return perception;
}
