import { isBiggestInSuit } from "../../game/cardValue";
import {
  getDealingProgress,
  getPlayerDeclarationOptions,
} from "../../game/dealingAndDeclaration";
import { findAllTractors } from "../../game/tractorLogic";
import {
  Card,
  GameState,
  JokerType,
  PlayerId,
  Rank,
  Suit,
  getPartnerId,
} from "../../types";
import {
  DeclarationType,
  TrumpDeclaration,
  getDeclarationStrength,
} from "../../types/trumpDeclaration";

export interface AIDeclarationDecision {
  shouldDeclare: boolean;
  declaration?: {
    type: DeclarationType;
    cards: Card[];
    suit: Suit;
  };
  reasoning: string;
}

/**
 * AI trump declaration strategy during dealing phase
 */
export function getAITrumpDeclarationDecision(
  gameState: GameState,
  playerId: PlayerId,
  random: () => number = Math.random,
): AIDeclarationDecision {
  const declarationOptions = getPlayerDeclarationOptions(gameState, playerId);

  if (declarationOptions.length === 0) {
    return {
      shouldDeclare: false,
      reasoning: "No valid declaration options available",
    };
  }

  const currentDeclaration =
    gameState.trumpDeclarationState?.currentDeclaration;
  const dealingProgress = getDealingProgress(gameState);
  const player = gameState.players.find((p) => p.id === playerId);

  if (!player) {
    return {
      shouldDeclare: false,
      reasoning: "Player not found",
    };
  }

  // Self-strengthening: always upgrade own Single declaration to Pair immediately
  if (
    currentDeclaration &&
    currentDeclaration.playerId === playerId &&
    currentDeclaration.type === DeclarationType.Single
  ) {
    const strengtheningOption = declarationOptions.find(
      (opt) =>
        opt.type === DeclarationType.Pair &&
        opt.suit === currentDeclaration.suit,
    );
    if (strengtheningOption) {
      return {
        shouldDeclare: true,
        declaration: strengtheningOption,
        reasoning: `Strengthening own ${strengtheningOption.suit} declaration from single to pair`,
      };
    }
  }

  const playerTeam = gameState.teams.find((t) => t.id === player.team);
  const isRoundOne = gameState.roundNumber === 1;
  const isDefending = playerTeam?.isDefending ?? false;
  const isKittyHolder =
    gameState.players[gameState.roundStartingPlayerIndex]?.id === playerId;
  const partnerId = getPartnerId(playerId);
  const isTeammateDeclaration =
    currentDeclaration !== undefined &&
    currentDeclaration.playerId === partnerId;

  const bestEvaluation = evaluateAllPossibleDeclarations(
    declarationOptions,
    dealingProgress,
    currentDeclaration,
    player.hand,
    gameState.trumpInfo.trumpRank,
    gameState.players.length,
    { isRoundOne, isDefending, isKittyHolder, isTeammateDeclaration },
    random,
  );

  if (!bestEvaluation) {
    return {
      shouldDeclare: false,
      reasoning: "No suit meets declaration thresholds",
    };
  }

  return {
    shouldDeclare: true,
    declaration: bestEvaluation.declaration,
    reasoning: bestEvaluation.reasoning,
  };
}

interface SuitEvaluation {
  declaration: { type: DeclarationType; cards: Card[]; suit: Suit };
  reasoning: string;
  suitStrength: number;
}

interface DeclarationContext {
  isRoundOne: boolean;
  isDefending: boolean;
  isKittyHolder: boolean;
  isTeammateDeclaration: boolean;
}

/**
 * Evaluate regular suits and No-Trump Joker pairs, returning the best candidate.
 */
function evaluateAllPossibleDeclarations(
  declarationOptions: { type: DeclarationType; cards: Card[]; suit: Suit }[],
  dealingProgress: { current: number; total: number },
  currentDeclaration: TrumpDeclaration | undefined,
  hand: Card[],
  trumpRank: Rank,
  playerCount: number,
  declContext: DeclarationContext,
  random: () => number,
): SuitEvaluation | null {
  const progressRatio =
    dealingProgress.total > 0
      ? dealingProgress.current / dealingProgress.total
      : Math.min(1, hand.length / 25);

  const remainingCards =
    dealingProgress.total > 0
      ? Math.max(0, dealingProgress.total - dealingProgress.current)
      : Math.max(0, playerCount * 25 - hand.length * playerCount);
  const remainingPolls = Math.max(1, Math.ceil(remainingCards / playerCount));

  // Role-based calibration: Round 1 (wins kitty/defense) > Round 2+ defending > Round 2+ attacking
  const overrideThreshold = declContext.isRoundOne
    ? 10
    : declContext.isDefending
      ? 16
      : 22;
  const probMultiplier = declContext.isRoundOne
    ? 1.25
    : declContext.isDefending
      ? declContext.isKittyHolder
        ? 1.1
        : 1.0
      : 0.8;
  const minBaseLength = declContext.isRoundOne
    ? 3
    : declContext.isDefending
      ? 3
      : 4;

  // Never override teammate's declaration (Single, Pair, or Joker Pair)
  if (declContext.isTeammateDeclaration && currentDeclaration) {
    return null;
  }

  let currentSuitStrength = 0;
  if (currentDeclaration && currentDeclaration.suit !== Suit.None) {
    const currentSuitEval = calculateSuitStrength(
      hand,
      currentDeclaration.suit,
      trumpRank,
    );
    currentSuitStrength = currentSuitEval.strength;
  }

  // Group regular suit options separately from No-Trump Joker pairs (Suit.None)
  const suitGroups = new Map<Suit, typeof declarationOptions>();
  const jokerOptions: typeof declarationOptions = [];
  for (const option of declarationOptions) {
    if (
      option.suit === Suit.None ||
      option.type === DeclarationType.SmallJokerPair ||
      option.type === DeclarationType.BigJokerPair
    ) {
      jokerOptions.push(option);
    } else {
      const existing = suitGroups.get(option.suit) || [];
      existing.push(option);
      suitGroups.set(option.suit, existing);
    }
  }

  // 1. Find best viable regular suit candidate BEFORE rolling RNG
  let bestRegular: (SuitEvaluation & { pollLength: number }) | null = null;
  for (const [suit, options] of suitGroups) {
    const suitResult = calculateSuitStrength(hand, suit, trumpRank);
    const bestDeclaration = [...options].sort(
      (a, b) => getDeclarationStrength(b.type) - getDeclarationStrength(a.type),
    )[0];

    const isPairDecl = bestDeclaration.type === DeclarationType.Pair;
    const effectiveStrength = suitResult.strength + (isPairDecl ? 10 : 0);

    // Role-specific minimum length check
    const requiredLength =
      isPairDecl && effectiveStrength >= 50
        ? Math.min(minBaseLength, 3)
        : minBaseLength;
    if (suitResult.length < requiredLength) {
      continue;
    }

    if (currentDeclaration) {
      if (!canOverrideByStrength(currentDeclaration, bestDeclaration)) {
        continue;
      }
      if (suit === currentDeclaration.suit) {
        continue;
      }
      if (currentSuitStrength > 0) {
        const margin =
          currentDeclaration.type === DeclarationType.Single &&
          isPairDecl &&
          declContext.isRoundOne
            ? 0
            : overrideThreshold;
        if (effectiveStrength <= currentSuitStrength + margin) {
          continue;
        }
      }
    }

    const evaluation: SuitEvaluation & { pollLength: number } = {
      declaration: bestDeclaration,
      reasoning: `Declaring ${suit} (${bestDeclaration.type}) with ${suitResult.length} cards (${Math.round(progressRatio * 100)}% dealt)`,
      suitStrength: effectiveStrength,
      pollLength: suitResult.length,
    };

    if (!bestRegular || evaluation.suitStrength > bestRegular.suitStrength) {
      bestRegular = evaluation;
    }
  }

  // 2. Evaluate best viable No-Trump Joker Pair candidate BEFORE rolling RNG
  let bestJoker: (SuitEvaluation & { pollLength: number }) | null = null;
  if (jokerOptions.length > 0) {
    const sortedJokerOptions = [...jokerOptions].sort(
      (a, b) => getDeclarationStrength(b.type) - getDeclarationStrength(a.type),
    );
    const bestJokerOption = sortedJokerOptions[0];

    if (
      !currentDeclaration ||
      canOverrideByStrength(currentDeclaration, bestJokerOption)
    ) {
      const noTrumpEval = evaluateNoTrumpStrength(
        hand,
        trumpRank,
        bestJokerOption.type,
      );

      if (noTrumpEval.isViable) {
        const beatsRegular =
          !bestRegular || noTrumpEval.strength >= bestRegular.suitStrength + 10;
        const beatsCurrent =
          !currentDeclaration ||
          currentDeclaration.suit === Suit.None ||
          noTrumpEval.strength >= currentSuitStrength + overrideThreshold;

        if (beatsRegular && beatsCurrent) {
          bestJoker = {
            declaration: bestJokerOption,
            reasoning: `Declaring No-Trump (${bestJokerOption.type}) with ${noTrumpEval.totalNoTrumpTrumps} trumps (${Math.round(progressRatio * 100)}% dealt)`,
            suitStrength: noTrumpEval.strength,
            pollLength: noTrumpEval.totalNoTrumpTrumps,
          };
        }
      }
    }
  }

  // 3. Pick overall strongest viable candidate, then roll calibrated probability ONCE
  const winner = bestJoker ?? bestRegular;
  if (!winner) {
    return null;
  }

  if (
    !meetsCalibratedProbability(
      winner.pollLength,
      progressRatio,
      winner.suitStrength,
      probMultiplier,
      remainingPolls,
      random,
    )
  ) {
    return null;
  }

  return {
    declaration: winner.declaration,
    reasoning: winner.reasoning,
    suitStrength: winner.suitStrength,
  };
}

/**
 * Evaluate No-Trump hand viability and strength for Joker-pair declarations.
 */
function evaluateNoTrumpStrength(
  hand: Card[],
  trumpRank: Rank,
  declarationType: DeclarationType,
): { isViable: boolean; strength: number; totalNoTrumpTrumps: number } {
  const bigJokers = hand.filter((c) => c.joker === JokerType.Big).length;
  const smallJokers = hand.filter((c) => c.joker === JokerType.Small).length;
  const trumpRankCards = hand.filter((c) => !c.joker && c.rank === trumpRank);

  const suitCounts = new Map<Suit, number>();
  trumpRankCards.forEach((c) => {
    suitCounts.set(c.suit, (suitCounts.get(c.suit) || 0) + 1);
  });
  let trumpRankPairs = 0;
  for (const count of suitCounts.values()) {
    if (count >= 2) trumpRankPairs += 1;
  }

  const sideBosses = hand.filter((c) =>
    isBiggestInSuit(c, { trumpRank, trumpSuit: Suit.None }),
  ).length;

  const totalNoTrumpTrumps = bigJokers + smallJokers + trumpRankCards.length;
  const isViable =
    declarationType === DeclarationType.BigJokerPair
      ? totalNoTrumpTrumps >= 6
      : totalNoTrumpTrumps >= 7 || (totalNoTrumpTrumps >= 6 && sideBosses >= 2);

  const noTrumpTractors = findAllTractors(hand, {
    trumpRank,
    trumpSuit: Suit.None,
  }).filter((t) => t.cards.every((c) => !!c.joker || c.rank === trumpRank));
  const maxTractorPairs =
    noTrumpTractors.length > 0
      ? Math.max(...noTrumpTractors.map((t) => Math.floor(t.cards.length / 2)))
      : 0;

  const strength =
    bigJokers * 12 +
    smallJokers * 10 +
    trumpRankCards.length * 10 +
    trumpRankPairs * 8 +
    maxTractorPairs * 10 +
    sideBosses * 6;

  return { isViable, strength, totalNoTrumpTrumps };
}

/**
 * Calibrated hazard-rate probability check so per-card polling does not cause
 * weak suits to declare prematurely (~97% cumulative rate before mid-deal).
 */
function meetsCalibratedProbability(
  length: number,
  progressRatio: number,
  strength: number,
  probMultiplier: number,
  remainingPolls: number,
  random: () => number,
): boolean {
  if (length < 3) {
    return false;
  }

  const lengthFactor = Math.min(1.0, Math.pow(length / 6, 1.8));
  const progressFactor = 0.25 + Math.min(1, progressRatio) * 0.75;
  const qualityFactor =
    1.0 + Math.min(0.5, Math.max(-0.2, (strength - length * 10) / 40));

  const targetCumulativeProb = Math.max(
    0,
    Math.min(1, lengthFactor * progressFactor * qualityFactor * probMultiplier),
  );

  const perPollProb =
    targetCumulativeProb >= 1
      ? 1
      : 1 - Math.pow(1 - targetCumulativeProb, 1 / Math.max(1, remainingPolls));

  return random() < perPollProb;
}

/**
 * Calculate overall strength of a suit (length + pairs + high cards + trump ranks + Jokers + tractors)
 */
function calculateSuitStrength(
  hand: Card[],
  suit: Suit,
  trumpRank: Rank,
): { strength: number; length: number } {
  const suitCards = hand.filter(
    (card) => card.suit === suit && !card.joker && card.rank !== trumpRank,
  );

  const length = suitCards.length;
  if (length === 0) return { strength: 0, length: 0 };

  let strength = length * 10;
  const candidateTrumpInfo = { trumpRank, trumpSuit: suit };
  const secondHighestRank = trumpRank === Rank.Ace ? Rank.Queen : Rank.King;

  const rankCounts = new Map<Rank, number>();
  suitCards.forEach((card) => {
    rankCounts.set(card.rank, (rankCounts.get(card.rank) || 0) + 1);
    if (isBiggestInSuit(card, candidateTrumpInfo)) {
      strength += 3;
    } else if (card.rank === secondHighestRank) {
      strength += 2;
    }
  });

  for (const count of rankCounts.values()) {
    if (count >= 2) {
      strength += 8;
    }
  }

  // Factor in trump-rank holdings and Jokers (only boosts strength; length check still guards suit depth)
  for (const card of hand) {
    if (card.joker === JokerType.Big) {
      strength += 5;
    } else if (card.joker === JokerType.Small) {
      strength += 3;
    } else if (card.rank === trumpRank) {
      strength += card.suit === suit ? 6 : 3;
    }
  }

  // Factor in trump tractors formed if this suit becomes trump
  const trumpTractors = findAllTractors(hand, candidateTrumpInfo).filter((t) =>
    t.cards.every((c) => !!c.joker || c.rank === trumpRank || c.suit === suit),
  );
  if (trumpTractors.length > 0) {
    const maxTractorPairs = Math.max(
      ...trumpTractors.map((t) => Math.floor(t.cards.length / 2)),
    );
    strength += Math.min(24, maxTractorPairs * 10);
  }

  return { strength, length };
}

/**
 * Check if proposed declaration can override current one by strength
 */
function canOverrideByStrength(
  current: TrumpDeclaration,
  proposed: { type: DeclarationType },
): boolean {
  const currentStrength = getDeclarationStrength(current.type);
  const proposedStrength = getDeclarationStrength(proposed.type);
  return proposedStrength > currentStrength;
}
