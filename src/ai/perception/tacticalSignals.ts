import { compareCards } from "../../game/cardComparison";
import { calculateCardStrategicValue, isTrump } from "../../game/cardValue";
import { getComboType } from "../../game/comboDetection";
import { isComboUnbeatable } from "../../game/multiComboValidation";
import {
  Card,
  Combo,
  ComboType,
  JokerType,
  PlayableSuit,
  Suit,
  TrickPosition,
  TrumpInfo,
} from "../../types";
import { AIPerception, SuitRuffThreat, TeammateWinSafety } from "./types";

/**
 * Check if a non-trump card in the observer's hand is a future promoted suit boss
 * (highest remaining live card of its suit).
 */
export function isFutureBoss(card: Card, perception: AIPerception): boolean {
  if (isTrump(card, perception.trumpInfo) || card.suit === Suit.None) {
    return false;
  }
  if (perception.futureBossCardIds.has(card.id)) {
    return true;
  }
  const unseen = perception.unseenBySuit.get(card.suit) ?? [];
  return !unseen.some((u) => compareCards(u, card, perception.trumpInfo) > 0);
}

/**
 * Check if a trump card is scarce high trump (jokers & trump-rank cards).
 */
export function isScarceTrump(card: Card, trumpInfo: TrumpInfo): boolean {
  return (
    isTrump(card, trumpInfo) &&
    calculateCardStrategicValue(card, trumpInfo, "basic") >= 170
  );
}

/**
 * Per-opponent ruff threat summary for a playable non-trump suit.
 */
export function getSuitRuffThreat(
  suit: Suit,
  perception: AIPerception,
): SuitRuffThreat {
  if (suit === Suit.None) {
    return {
      suit: Suit.Spades,
      voidRuffOpponents: [],
      anyOpponentCanRuff: false,
      remainingRuffOpponents: [],
      remainingOpponentCanRuff: false,
      immediateNextOpponentCanRuff: false,
      allOpponentsVoid: false,
      allOtherPlayersVoid: false,
      allOpponentsTrumpVoid: perception.allOpponentsTrumpVoid,
    };
  }
  return perception.suits[suit as PlayableSuit].ruffThreat;
}

/**
 * Unified, fail-closed unbeatability check backed by cached `AIPerception`
 * (includes Big Joker fast-path, trump unbeatability, and banker-only kitty visibility).
 */
export function isComboUnbeatableFromPerception(
  combo: Combo,
  suit: Suit,
  perception: AIPerception,
): boolean {
  if (!combo || !combo.cards || combo.cards.length === 0) {
    return false;
  }

  const { trumpInfo, playedCards, observerHand, visibleKittyCards } =
    perception;

  // Fast-path: Big Joker single or pair is always unbeatable
  if (
    suit === Suit.None &&
    (combo.type === ComboType.Single || combo.type === ComboType.Pair) &&
    combo.cards.every((c) => c.joker === JokerType.Big)
  ) {
    return true;
  }

  if (combo.type === ComboType.Single) {
    const target = combo.cards[0];
    const unseen =
      suit === Suit.None
        ? perception.unseenTrumps
        : (perception.unseenBySuit.get(suit) ?? []);
    return !unseen.some((u) => compareCards(u, target, trumpInfo) > 0);
  }

  if (combo.type !== ComboType.Pair && combo.type !== ComboType.Tractor) {
    return false;
  }

  return isComboUnbeatable(
    combo,
    suit,
    playedCards,
    observerHand,
    trumpInfo,
    visibleKittyCards,
  );
}

/**
 * Unified teammate-win safety evaluation shared by rule-based `teammateAnalysis`
 * and the LLM position diagnosis builder.
 *
 * Guarantees:
 * - 4th seat (`remainingOpponents.length === 0`) is always safe.
 * - Big Joker / unbeatable trump winner is always immune.
 * - Confirmed `trumpVoid` on a suit-void opponent means they CANNOT ruff.
 * - Fails closed (`isSafe: false`) on missing/empty winning cards.
 */
export function evaluateTeammateWinSafety(
  perception: AIPerception,
): TeammateWinSafety {
  const { trick, trumpInfo } = perception;

  if (!trick.hasActivePlays || !trick.isTeammateWinning) {
    return {
      isSafe: false,
      reason: "teammate_not_winning",
      remainingOpponentCanRuff: false,
      isBoss: false,
      unseenLeadSuitCount: 0,
    };
  }

  // 4th seat: no opponent left to act
  if (
    trick.trickPosition === TrickPosition.Fourth ||
    trick.remainingOpponents.length === 0
  ) {
    return {
      isSafe: true,
      reason: "fourth_seat_guaranteed",
      remainingOpponentCanRuff: false,
      isBoss: true,
      unseenLeadSuitCount: 0,
    };
  }

  const winningCards = trick.currentWinnerCards;
  if (winningCards.length === 0) {
    return {
      isSafe: false,
      reason: "missing_winner_cards",
      remainingOpponentCanRuff: false,
      isBoss: false,
      unseenLeadSuitCount: 0,
    };
  }

  const allRemainingOppsTrumpVoid = trick.remainingOpponents.every(
    (oppId) => perception.players[oppId]?.trumpVoid === true,
  );

  // Case 1: Trump lead or currently trumped winning play
  if (trick.isTrumpLead || trick.isCurrentlyTrumped) {
    if (allRemainingOppsTrumpVoid) {
      return {
        isSafe: true,
        reason: "remaining_opponents_trump_void",
        remainingOpponentCanRuff: false,
        isBoss: true,
        unseenLeadSuitCount: perception.unseenTrumps.length,
      };
    }

    const winningType = getComboType(winningCards, trumpInfo);
    const isBoss = isComboUnbeatableFromPerception(
      { type: winningType, cards: winningCards, value: 0 },
      Suit.None,
      perception,
    );

    return {
      isSafe: isBoss,
      reason: isBoss ? "unbeatable_trump_winner" : "beatable_trump_winner",
      remainingOpponentCanRuff: false,
      isBoss,
      unseenLeadSuitCount: perception.unseenTrumps.length,
    };
  }

  // Case 2: Non-trump lead, not currently trumped
  const leadSuit = trick.leadingSuit;
  if (!leadSuit || leadSuit === Suit.None) {
    return {
      isSafe: false,
      reason: "unknown_lead_suit",
      remainingOpponentCanRuff: false,
      isBoss: false,
      unseenLeadSuitCount: 0,
    };
  }

  const ruffThreat = getSuitRuffThreat(leadSuit, perception);
  const unseenLeadSuitCount =
    perception.unseenBySuit.get(leadSuit)?.length ?? 0;

  if (ruffThreat.remainingOpponentCanRuff) {
    return {
      isSafe: false,
      reason: "remaining_opponent_can_ruff",
      remainingOpponentCanRuff: true,
      isBoss: false,
      unseenLeadSuitCount,
    };
  }

  const winningType = getComboType(winningCards, trumpInfo);
  const isBoss = isComboUnbeatableFromPerception(
    { type: winningType, cards: winningCards, value: 0 },
    leadSuit,
    perception,
  );

  if (!isBoss) {
    return {
      isSafe: false,
      reason: "beatable_in_suit",
      remainingOpponentCanRuff: false,
      isBoss: false,
      unseenLeadSuitCount,
    };
  }

  // In 3rd seat, if very few cards remain unseen in the led suit late in the round
  // and 4th seat is NOT confirmed trump-void, treat unrevealed ruff risk conservatively
  // (count-based void when unseen === 0 is already handled above via suitVoids).
  if (
    trick.trickPosition === TrickPosition.Third &&
    !allRemainingOppsTrumpVoid &&
    unseenLeadSuitCount <= 3 &&
    perception.endgame.completedTricksCount >= 6
  ) {
    return {
      isSafe: false,
      reason: "high_hidden_ruff_risk_late_suit",
      remainingOpponentCanRuff: true,
      isBoss: true,
      unseenLeadSuitCount,
    };
  }

  return {
    isSafe: true,
    reason: "unbeatable_suit_winner_no_ruff_threat",
    remainingOpponentCanRuff: false,
    isBoss: true,
    unseenLeadSuitCount,
  };
}
