import {
  Card,
  Combo,
  ComboType,
  GameContext,
  GameState,
  getPartnerId,
  PlayerId,
  Suit,
  TrumpInfo,
} from "../../types";
import {
  calculateCardStrategicValue,
  isBiggestInSuit,
} from "../../game/cardValue";
import {
  canBeatCombo,
  compareCards,
  getCurrentWinningCombo,
} from "../../game/cardComparison";
import { findPairsInCardList } from "../../game/publicCardTracking";
import { findAllTractors } from "../../game/tractorLogic";
import {
  SuitAvailabilityResult,
  analyzeSuitAvailability,
} from "../following/suitAvailabilityAnalysis";
import {
  CandidateLead,
  detectCandidateLeads,
} from "../leading/candidateLeadDetection";
import { selectAIKittySwapCards } from "../kittySwap/kittySwapStrategy";
import {
  evaluateTeammateWinSafety,
  getOrBuildPerception,
  getSuitRuffThreat,
  isFutureBoss as isFutureBossFromPerception,
  isScarceTrump as localIsScarceTrump,
} from "../perception";

/**
 * Position Diagnosis — facts and consequences, never recommendations.
 *
 * This module is the "analyst" half of the LLM bot: the TypeScript engine does
 * the cognition a small model is bad at (counting unseen cards, lookahead,
 * structure extraction, over-ruff survival) and lays out, for each legal play,
 * what it would *cost and yield in POINTS* — then stops. It never ranks, scores,
 * stars, or picks a card; the LLM makes the strategic call from these facts.
 *
 * Two disciplines hold this neutral:
 *   1. Consequences are stated in point-flow (capture / concede / bank / protect /
 *      control), because the round is won on points, not tricks.
 *   2. Equivalent plays are collapsed into one class (using unseen-card knowledge),
 *      and graded choices (how big to ruff, point-card or not) are spelled out —
 *      but every option gets the same neutral, symmetric framing.
 */

const comboLabel = (cards: Card[]): string =>
  cards.map((c) => c.toString()).join(" ");

/** A play label, bracketed when it is a multi-card combo so the unit reads clearly. */
const playLabel = (cards: Card[]): string =>
  cards.length > 1 ? `[${comboLabel(cards)}]` : comboLabel(cards);

const listLabel = (cards: Card[]): string =>
  cards.map((c) => c.toString()).join(", ");

const sumPoints = (cards: Card[]): number =>
  cards.reduce((sum, c) => sum + c.points, 0);

/** Line for a non-winning card that is still the top of its suit: loses this
 * trick, but wins a later lead in that suit — stated as a fact, not "keep it". */
const futureBossLine = (card: Card, indent = ""): string =>
  `${indent}- ${card.toString()} → loses here; it is the highest live ${card.suit} (would win a later ${card.suit} lead)`;

/** Number of pairs sitting inside a flat set of cards (by card identity). */
function countHeldPairs(cards: Card[]): number {
  return findPairsInCardList(cards).length;
}

interface BreakAnnotationContext {
  pairCommonIds: Set<string>;
  tractorCardIds: Set<string>;
}

function localBuildBreakContext(
  hand: Card[],
  trumpInfo: TrumpInfo,
): BreakAnnotationContext {
  const counts = localCountCardCopies(hand);
  const pairCommonIds = new Set<string>();
  for (const [commonId, count] of counts.entries()) {
    if (count >= 2) {
      pairCommonIds.add(commonId);
    }
  }
  const tractorCardIds = new Set<string>();
  for (const tractor of findAllTractors(hand, trumpInfo)) {
    for (const card of tractor.cards) {
      tractorCardIds.add(card.id);
    }
  }
  return { pairCommonIds, tractorCardIds };
}

function localIsComboBreakingPairOrTractor(
  cards: Card[],
  breakCtx: BreakAnnotationContext,
  handCounts: Map<string, number>,
): { breaksPair: boolean; breaksTractor: boolean } {
  const playCounts = localCountCardCopies(cards);
  let breaksPair = false;
  for (const [commonId, playCount] of playCounts.entries()) {
    const heldCount = handCounts.get(commonId) ?? 0;
    if (heldCount >= 2 && playCount < heldCount) {
      breaksPair = true;
      break;
    }
  }
  let breaksTractor = false;
  if (cards.some((c) => breakCtx.tractorCardIds.has(c.id))) {
    // Playing fewer than 4 cards or only part of a pair breaks a tractor structure
    if (cards.length < 4 || breaksPair) {
      breaksTractor = true;
    }
  }
  return { breaksPair, breaksTractor };
}

function localFormatBreakSuffix(
  cards: Card[],
  breakCtx: BreakAnnotationContext,
  handCounts: Map<string, number>,
): string {
  const { breaksPair, breaksTractor } = localIsComboBreakingPairOrTractor(
    cards,
    breakCtx,
    handCounts,
  );
  if (breaksTractor) return "; breaks tractor";
  if (breaksPair) return "; breaks pair";
  return "";
}

/**
 * State the outcome of taking the trick now in points — winning an empty trick
 * is worth only tempo, so it is not dressed up as a gain.
 */
function winYield(trickPoints: number): string {
  return trickPoints > 0
    ? `wins the trick → captures ${trickPoints} pts for your team`
    : `takes the trick, but it holds 0 pts → gains only the next lead`;
}

// ---------------------------------------------------------------------------
// Following diagnosis
// ---------------------------------------------------------------------------

/**
 * Build the `## Your Options` content for the following path: the legal plays
 * grouped into strategically-distinct classes, each with its point consequence.
 * Returns the inner markdown (no header); empty string when there is no trick.
 */
export function buildFollowingOptions(
  gameState: GameState,
  playerId: PlayerId,
  hand: Card[],
  gameContext: GameContext,
  voids: Record<string, string[]>,
  precomputedAnalysis?: SuitAvailabilityResult,
): string {
  const trumpInfo = gameState.trumpInfo;
  const currentTrick = gameState.currentTrick;
  const winnerAnalysis = gameContext.trickWinnerAnalysis;
  if (!currentTrick || currentTrick.plays.length === 0 || !winnerAnalysis) {
    return "";
  }

  const plays = currentTrick.plays;
  const leadCards = plays[0].cards;
  const winningCombo = getCurrentWinningCombo(currentTrick);
  const winnerId = winnerAnalysis.currentWinner;
  const { isTeammateWinning, isTrumpLead, trickPoints } = winnerAnalysis;
  const partnerId = getPartnerId(playerId);

  const playedIds = plays.map((p) => p.playerId);
  const yetToPlay = gameState.players
    .map((p) => p.id)
    .filter((id) => id !== playerId && !playedIds.includes(id));
  const remainingOpponents = yetToPlay.filter((id) => id !== partnerId);
  const ledSuit = isTrumpLead ? "Trump Group" : leadCards[0].suit;
  const perception = getOrBuildPerception(gameContext, gameState, playerId);
  const voidRuffOpps =
    !isTrumpLead && leadCards[0]
      ? getSuitRuffThreat(leadCards[0].suit, perception).remainingRuffOpponents
      : [];

  const teammateWinSafe = evaluateTeammateWinSafety(perception).isSafe;

  // How a non-winning play moves points, anchored to the 80 threshold so the
  // direction of a concession is unambiguous for either role: only the attacking
  // team's total counts toward 80, so points an opponent wins either build the
  // attackers' total (if you defend) or are lost from yours (if you attack).
  const isAttacking = gameContext.isAttackingTeam;
  const oppList = remainingOpponents.join("/");
  const concedeNote = (points: number): string => {
    const totalLost = trickPoints + points;
    if (points === 0) {
      if (isTeammateWinning && teammateWinSafe) {
        return `no points at stake — your team keeps the trick`;
      }
      if (!isTeammateWinning && trickPoints > 0) {
        return isAttacking
          ? `surrenders the ${trickPoints} pts on the table to defenders (lost from your 80)`
          : `surrenders the ${trickPoints} pts on the table to attackers (adds to their 80)`;
      }
      if (isTeammateWinning && !teammateWinSafe && trickPoints > 0) {
        return `plays 0 pts (safe — risks no extra points if ${oppList} takes the trick)`;
      }
      return `loses; concedes nothing of yours`;
    }
    if (isTeammateWinning && teammateWinSafe) {
      return isAttacking
        ? `banks ${points} pts toward your team's 80`
        : `banks ${points} pts for your team — denied from the attackers`;
    }
    if (isTeammateWinning) {
      return `RISKY: puts ${points} more pts at risk (${totalLost} pts total on table) — ${oppList} still acts and can capture it`;
    }
    return isAttacking
      ? `gives the defenders ${totalLost} pts (${trickPoints > 0 ? `${trickPoints} on table + ` : ""}${points} played) — lost from your 80`
      : `adds ${totalLost} pts to the attackers' total (${trickPoints > 0 ? `${trickPoints} on table + ` : ""}${points} played)`;
  };

  // What "beating the current winner" yields. Against an opponent it captures
  // the points; over your OWN teammate it is no point gain — only worth it to
  // shield a win the remaining opponents could still take — so it is never
  // framed as a capture.
  const beatYield = (cards: Card[]): string => {
    if (!isTeammateWinning) {
      if (remainingOpponents.length > 0 && trickPoints === 0) {
        return `takes the lead ahead of ${oppList} (sets threshold for ${oppList})${pointCost(cards)}`;
      }
      return `${winYield(trickPoints)}${pointCost(cards)}`;
    }
    if (teammateWinSafe)
      return `overtakes your teammate's already-safe win — spends ${playLabel(cards)} for no gain`;
    return trickPoints > 0
      ? `overtakes your teammate to shield the ${trickPoints} pts from ${oppList}; costs ${playLabel(cards)}`
      : `overtakes your teammate to raise the threshold against ${oppList}; costs ${playLabel(cards)}`;
  };

  // A non-winning card is not "trash" if it is the highest live card of its
  // suit — it loses now but wins a later lead in that suit, so it must not be
  // collapsed in with the rubbish (which is how an Ace gets dumped under a led
  // Ace of the same suit). Off-suit only; scarce trumps are separated below.
  const isFutureBoss = (card: Card): boolean =>
    isFutureBossFromPerception(card, perception);

  const breakCtx = localBuildBreakContext(hand, trumpInfo);
  const handCounts = localCountCardCopies(hand);
  const analysis =
    precomputedAnalysis ?? analyzeSuitAvailability(leadCards, hand, trumpInfo);
  let requirementLine: string;
  if (analysis.scenario === "void") {
    if (isTrumpLead) {
      const offSuitCount = hand.filter((c) => !c.isTrump(trumpInfo)).length;
      requirementLine =
        offSuitCount >= analysis.requiredLength
          ? `Led group: trump — you hold none; discard ${analysis.requiredLength} off-suit card(s). Copy cards verbatim from YOUR HAND (×2 means you hold a pair). Plays below are the full legal set.`
          : `Led group: trump — you hold none; discard ${analysis.requiredLength} card(s) (only ${offSuitCount} off-suit card(s) remain). Copy cards verbatim from YOUR HAND (×2 means you hold a pair). Plays below are the full legal set.`;
    } else {
      requirementLine = `Led group: ${suitName(ledSuit)} — you hold none; ruff with ${analysis.requiredLength} trump card(s) or sluff ${analysis.requiredLength} off-suit card(s). Copy cards verbatim from YOUR HAND (×2 means you hold a pair). Plays below are the full legal set.`;
    }
  } else if (analysis.scenario === "insufficient") {
    requirementLine = `Led group: ${suitName(ledSuit)} — you hold only ${analysis.availableCount} of ${analysis.requiredLength} required; play all ${analysis.availableCount} and fill the remaining ${analysis.requiredLength - analysis.availableCount} from any suit. Copy cards verbatim from YOUR HAND (×2 means you hold a pair).`;
  } else {
    requirementLine = `Led group: ${suitName(ledSuit)} — play exactly ${analysis.requiredLength} card(s) from this group only. Copy cards verbatim from YOUR HAND (×2 means you hold a pair). Plays below are the full legal set.`;
  }
  const lines: string[] = [requirementLine];

  switch (analysis.scenario) {
    case "valid_combos": {
      // You hold combos matching the led structure — those are your legal plays.
      const winners = analysis.validCombos.filter((c) =>
        canBeatCombo(c.cards, winningCombo, trumpInfo),
      );
      const losers = analysis.validCombos.filter(
        (c) => !canBeatCombo(c.cards, winningCombo, trumpInfo),
      );
      for (const combo of sortCombosAsc(winners, trumpInfo)) {
        lines.push(`- ${playLabel(combo.cards)} → ${beatYield(combo.cards)}`);
      }
      if (winners.length === 0 && losers.length > 0) {
        lines.push(
          isTeammateWinning
            ? `- Teammate ${winnerId} currently wins; none of your legal ${suitName(ledSuit)} plays overtakes them:`
            : `- None of your legal ${suitName(ledSuit)} plays can beat ${winnerId} (equal rank loses to earlier play):`,
        );
      }
      lines.push(
        ...renderLosers(
          losers,
          concedeNote,
          trumpInfo,
          isFutureBoss,
          isTeammateWinning,
          breakCtx,
          handCounts,
        ),
      );
      break;
    }

    case "enough_remaining": {
      // Cards in suit but cannot match the led structure → you cannot win this
      // trick; the only choice is which cards to give up.
      lines.push(
        `- You hold ${analysis.availableCount} ${suitName(ledSuit)} card(s) but no matching ${analysis.leadingComboType.toLowerCase()} — you cannot beat ${winnerId}. Play ${analysis.requiredLength} from this suit:`,
      );
      const heldPairs = countHeldPairs(analysis.remainingCards);
      if (
        (analysis.leadingComboType === ComboType.Pair ||
          analysis.leadingComboType === ComboType.Tractor) &&
        heldPairs > 0
      ) {
        const requiredPairs = Math.min(heldPairs, analysis.requiredLength / 2);
        lines.push(
          `  FORCED: you hold ${heldPairs} pair(s) here — you must keep ${requiredPairs} of them intact (cannot split a pair while you hold one).`,
        );
      }
      lines.push(
        ...renderDisposalClasses(
          analysis.remainingCards,
          concedeNote,
          trumpInfo,
          isFutureBoss,
          "",
          breakCtx,
          handCounts,
        ),
      );
      break;
    }

    case "insufficient": {
      // Must play every suit card you hold, then fill the rest from elsewhere.
      const forcedPoints = sumPoints(analysis.remainingCards);
      const forcedPtsNote =
        forcedPoints > 0 ? ` (carries ${forcedPoints} forced pts)` : "";
      lines.push(
        `- Only ${analysis.availableCount} ${suitName(ledSuit)} card(s), ${analysis.requiredLength} required — you cannot win. FORCED to play all of: ${listLabel(analysis.remainingCards)}${forcedPtsNote}.`,
      );
      const fillCount = analysis.requiredLength - analysis.availableCount;
      const fillConcedeNote = (fillPts: number): string =>
        concedeNote(forcedPoints + fillPts);
      lines.push(
        `  Fill the remaining ${fillCount} card(s) from any suit (trump or off-suit). ${fillConcedeNote(0)} with 0-pt fill:`,
      );
      const fillPool = hand.filter(
        (c) => !analysis.remainingCards.some((r) => r.id === c.id),
      );
      lines.push(
        ...renderDisposalClasses(
          fillPool,
          fillConcedeNote,
          trumpInfo,
          isFutureBoss,
          "",
          breakCtx,
          handCounts,
        ),
      );
      break;
    }

    case "void": {
      lines.push(
        ...renderVoidOptions({
          gameState,
          leadCards,
          winningCombo,
          winnerId,
          trickPoints,
          isTrumpLead,
          isTeammateWinning,
          teammateWinSafe,
          remainingOpponents,
          voidRuffOpps,
          ledSuit,
          hand,
          trumpInfo,
          concedeNote,
          isFutureBoss,
          breakCtx,
          handCounts,
        }),
      );
      break;
    }
  }

  return lines.join("\n");
}

interface VoidArgs {
  gameState: GameState;
  leadCards: Card[];
  winningCombo: Card[];
  winnerId: PlayerId;
  trickPoints: number;
  isTrumpLead: boolean;
  isTeammateWinning: boolean;
  teammateWinSafe: boolean;
  remainingOpponents: PlayerId[];
  voidRuffOpps: PlayerId[];
  ledSuit: string;
  hand: Card[];
  trumpInfo: TrumpInfo;
  concedeNote: (points: number) => string;
  isFutureBoss: (card: Card) => boolean;
  breakCtx: BreakAnnotationContext;
  handCounts: Map<string, number>;
}

function localRuffCostNote(cards: Card[]): string {
  const pts = sumPoints(cards);
  return pts > 0
    ? `; spends a ${pts}-pt trump`
    : `; spends trump ${playLabel(cards)}`;
}

/** Void in the led suit: lay out ruff-to-win grades and sluff classes. */
function renderVoidOptions(a: VoidArgs): string[] {
  const lines: string[] = [];
  const oppList = a.remainingOpponents.join("/");

  // Void in a trump lead cannot ruff; only off-suit leads admit ruffing.
  if (!a.isTrumpLead) {
    // Ruff options that actually win: trump combos matching the led structure
    // that beat the current winner. (analyzeSuitAvailability on the trump group
    // returns exactly the trump combos of the led type.)
    const trumpAnalysis = analyzeSuitAvailability(
      a.leadCards,
      a.hand,
      a.trumpInfo,
      Suit.None,
    );
    const ruffWinners = trumpAnalysis.validCombos.filter((c) =>
      canBeatCombo(c.cards, a.winningCombo, a.trumpInfo),
    );

    const overRuffRisk =
      a.voidRuffOpps.length > 0
        ? ` (caution: ${a.voidRuffOpps.join("/")} is void in ${suitName(a.ledSuit)} and could over-ruff a low trump)`
        : "";

    if (!a.isTeammateWinning) {
      if (ruffWinners.length > 0) {
        for (const combo of sortCombosAsc(ruffWinners, a.trumpInfo)) {
          const ruffYield =
            a.remainingOpponents.length > 0 && a.trickPoints === 0
              ? `takes the lead ahead of ${oppList} (sets trump threshold)`
              : winYield(a.trickPoints);
          lines.push(
            `- ruff with ${playLabel(combo.cards)} → ${ruffYield}${localRuffCostNote(combo.cards)}${overRuffRisk}`,
          );
        }
      } else {
        lines.push(
          `- No trump you hold beats ${a.winnerId} — ruffing only spends trump for nothing.`,
        );
      }
    } else if (!a.teammateWinSafe && ruffWinners.length > 0) {
      for (const combo of sortCombosAsc(ruffWinners, a.trumpInfo)) {
        const protectYield =
          a.trickPoints > 0
            ? `overtakes your teammate (${a.winnerId}) to shield the ${a.trickPoints} pts from ${oppList}`
            : `overtakes your teammate (${a.winnerId}) to raise the trump threshold against ${oppList}`;
        lines.push(
          `- protective ruff with ${playLabel(combo.cards)} → ${protectYield}${localRuffCostNote(combo.cards)}${overRuffRisk}`,
        );
      }
    }
  }

  // Sluff: discard non-winning cards (off-suit when enough exist to cover the
  // required length; otherwise the full hand so trump cards can fill the deficit).
  const offSuit = a.hand.filter((c) => !c.isTrump(a.trumpInfo));
  const enoughOffSuit = offSuit.length >= a.leadCards.length;
  const discardPool = enoughOffSuit ? offSuit : a.hand;
  const discardLabel = enoughOffSuit
    ? "off-suit"
    : offSuit.length > 0
      ? "off-suit + trump (insufficient off-suit cards)"
      : "trump (only trumps remain)";
  if (discardPool.length > 0) {
    if (a.isTeammateWinning && a.teammateWinSafe) {
      lines.push(
        `- ${a.winnerId} (teammate) is winning safely — points you sluff are banked for your team:`,
      );
    } else if (a.isTeammateWinning) {
      lines.push(
        `- ${a.winnerId} (teammate) leads but it isn't locked — sluffing:`,
      );
    } else {
      const sluffNote =
        a.trickPoints > 0
          ? `concedes the trick — surrenders ${a.trickPoints} pts on table to opponent`
          : "concedes the trick; spends no trump";
      lines.push(`- Sluff ${discardLabel} (${sluffNote}):`);
    }
    lines.push(
      ...renderDisposalClasses(
        discardPool,
        a.concedeNote,
        a.trumpInfo,
        a.isFutureBoss,
        "  ",
        a.breakCtx,
        a.handCounts,
      ),
    );
  }

  return lines;
}

/**
 * Collapse a set of losing combos into classes: non-point combos share one line
 * (they are interchangeable), point-bearing combos and scarce high trumps each
 * get their own line so Aces/Jokers/trump-ranks aren't hidden inside low rubbish.
 */
function renderLosers(
  losers: Combo[],
  concedeNote: (points: number) => string,
  trumpInfo: TrumpInfo,
  isFutureBoss: (card: Card) => boolean,
  isTeammateWinning: boolean,
  breakCtx: BreakAnnotationContext,
  handCounts: Map<string, number>,
): string[] {
  if (losers.length === 0) return [];
  const lines: string[] = [];
  const nonPoint = losers.filter((c) => sumPoints(c.cards) === 0);
  const pointBearing = losers.filter((c) => sumPoints(c.cards) > 0);

  // A single that is still the top of its suit isn't trash — surface it apart
  // from the collapsed rubbish so it doesn't get dumped with the low cards.
  const bossSingles = nonPoint.filter(
    (c) => c.cards.length === 1 && isFutureBoss(c.cards[0]),
  );
  const scarceTrumps = nonPoint.filter(
    (c) =>
      !bossSingles.includes(c) &&
      c.cards.some((card) => localIsScarceTrump(card, trumpInfo)),
  );
  const breakingLosers = nonPoint.filter(
    (c) =>
      !bossSingles.includes(c) &&
      !scarceTrumps.includes(c) &&
      localFormatBreakSuffix(c.cards, breakCtx, handCounts) !== "",
  );
  const lowLosers = nonPoint.filter(
    (c) =>
      !bossSingles.includes(c) &&
      !scarceTrumps.includes(c) &&
      !breakingLosers.includes(c),
  );
  const losePrefix = isTeammateWinning ? "follows under teammate" : "loses";

  if (lowLosers.length > 0) {
    const labels = sortCombosAsc(lowLosers, trumpInfo)
      .map((c) => playLabel(c.cards))
      .join(" · ");
    lines.push(`- ${labels} → ${concedeNote(0)}`);
  }
  for (const combo of sortCombosAsc(breakingLosers, trumpInfo)) {
    const breakSuffix = localFormatBreakSuffix(
      combo.cards,
      breakCtx,
      handCounts,
    );
    lines.push(`- ${playLabel(combo.cards)} → ${concedeNote(0)}${breakSuffix}`);
  }
  for (const combo of sortCombosAsc(bossSingles, trumpInfo)) {
    const breakSuffix = localFormatBreakSuffix(
      combo.cards,
      breakCtx,
      handCounts,
    );
    lines.push(`${futureBossLine(combo.cards[0])}${breakSuffix}`);
  }
  for (const combo of sortCombosAsc(scarceTrumps, trumpInfo)) {
    const breakSuffix = localFormatBreakSuffix(
      combo.cards,
      breakCtx,
      handCounts,
    );
    lines.push(
      `- ${playLabel(combo.cards)} → ${losePrefix}; spends scarce high trump (joker/trump-rank)${breakSuffix}`,
    );
  }
  for (const combo of sortCombosAsc(pointBearing, trumpInfo)) {
    const bossSuffix =
      combo.cards.length === 1 && isFutureBoss(combo.cards[0])
        ? `; also highest live ${combo.cards[0].suit} (future suit boss)`
        : "";
    const breakSuffix = localFormatBreakSuffix(
      combo.cards,
      breakCtx,
      handCounts,
    );
    lines.push(
      `- ${playLabel(combo.cards)} → ${losePrefix}; ${concedeNote(sumPoints(combo.cards))}${bossSuffix}${breakSuffix}`,
    );
  }
  return lines;
}

/**
 * Collapse a flat pool of disposable cards into point-flow classes: low non-point
 * cards (interchangeable, one line), future suit bosses, scarce high trumps,
 * and each point card (distinct consequence).
 */
function renderDisposalClasses(
  cards: Card[],
  concedeNote: (points: number) => string,
  trumpInfo: TrumpInfo,
  isFutureBoss: (card: Card) => boolean,
  indent = "",
  breakCtx?: BreakAnnotationContext,
  handCounts?: Map<string, number>,
): string[] {
  if (cards.length === 0) return [];
  const lines: string[] = [];
  const nonPoint = cards.filter((c) => c.points === 0);
  const pointCards = cards.filter((c) => c.points > 0);
  const getBreak = (c: Card): string =>
    breakCtx && handCounts
      ? localFormatBreakSuffix([c], breakCtx, handCounts)
      : "";

  // Top-of-suit cards and scarce trumps aren't rubbish: keep them distinct.
  const bosses = nonPoint.filter(isFutureBoss);
  const scarceTrumps = nonPoint.filter(
    (c) => !isFutureBoss(c) && localIsScarceTrump(c, trumpInfo),
  );
  const breakingNonPoint = nonPoint.filter(
    (c) =>
      !isFutureBoss(c) &&
      !localIsScarceTrump(c, trumpInfo) &&
      getBreak(c) !== "",
  );
  const low = nonPoint.filter(
    (c) =>
      !isFutureBoss(c) &&
      !localIsScarceTrump(c, trumpInfo) &&
      getBreak(c) === "",
  );

  if (low.length > 0) {
    const sorted = [...low].sort(
      (x, y) =>
        calculateCardStrategicValue(x, trumpInfo, "basic") -
        calculateCardStrategicValue(y, trumpInfo, "basic"),
    );
    lines.push(
      `${indent}- low cards (${listLabel(sorted)}) → ${concedeNote(0)}`,
    );
  }
  for (const card of [...breakingNonPoint].sort(
    (x, y) =>
      calculateCardStrategicValue(x, trumpInfo, "basic") -
      calculateCardStrategicValue(y, trumpInfo, "basic"),
  )) {
    lines.push(
      `${indent}- ${card.toString()} → ${concedeNote(0)}${getBreak(card)}`,
    );
  }
  for (const card of [...bosses].sort(
    (x, y) =>
      calculateCardStrategicValue(x, trumpInfo, "basic") -
      calculateCardStrategicValue(y, trumpInfo, "basic"),
  )) {
    lines.push(`${futureBossLine(card, indent)}${getBreak(card)}`);
  }
  for (const card of [...scarceTrumps].sort(
    (x, y) =>
      calculateCardStrategicValue(x, trumpInfo, "basic") -
      calculateCardStrategicValue(y, trumpInfo, "basic"),
  )) {
    lines.push(
      `${indent}- ${card.toString()} → spends scarce high trump (joker/trump-rank); ${concedeNote(0)}${getBreak(card)}`,
    );
  }
  for (const card of pointCards.sort((x, y) => x.points - y.points)) {
    const bossSuffix = isFutureBoss(card)
      ? `; also highest live ${card.suit} (future suit boss)`
      : "";
    lines.push(
      `${indent}- ${card.toString()} → ${concedeNote(card.points)}${bossSuffix}${getBreak(card)}`,
    );
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Leading diagnosis
// ---------------------------------------------------------------------------

/**
 * Build the `## Lead Options` content: the legal leads enumerated by structure,
 * each with its point/control consequence. No score, no ranking.
 */
export function buildLeadingOptions(
  gameState: GameState,
  playerId: PlayerId,
  hand: Card[],
  trumpInfo: TrumpInfo,
  gameContext: GameContext,
  voids: Record<string, string[]>,
  precomputedCandidates?: CandidateLead[],
): string {
  const perception = getOrBuildPerception(gameContext, gameState, playerId);
  const breakCtx = localBuildBreakContext(hand, trumpInfo);
  const handCounts = localCountCardCopies(hand);
  const candidates =
    precomputedCandidates ??
    detectCandidateLeads(hand, gameState, playerId, trumpInfo, perception);
  const lines: string[] = [];
  const hasExplicitVoids = Object.keys(voids).length > 0;

  const localVoidRuffRiskNote = (suit: Suit): string => {
    if (suit === Suit.None) return "";
    const riskOpps = hasExplicitVoids
      ? perception.opponentIds.filter(
          (id) =>
            (voids[id] || []).includes(suit) &&
            !(voids[id] || []).includes("Trump Group"),
        )
      : getSuitRuffThreat(suit, perception).voidRuffOpponents;
    return riskOpps.length > 0
      ? ` (caution: ${riskOpps.join("/")} confirmed void in ${suit} — may ruff)`
      : "";
  };

  const offSuit = candidates.filter((c) => !c.metadata.isTrump);
  const trump = candidates.filter((c) => c.metadata.isTrump);

  // Two copies of a card yield identical single-lead candidates — show one.
  const dedupeSingles = (cands: CandidateLead[]): CandidateLead[] => {
    const seen = new Set<string>();
    return cands.filter((c) => {
      if (seen.has(c.cards[0].commonId)) return false;
      seen.add(c.cards[0].commonId);
      return true;
    });
  };

  // Off-suit, structured (multi-combo / tractor / pair) — highest leverage.
  const offStructured = offSuit.filter((c) => c.cards.length > 1);
  for (const c of offStructured) {
    const kind =
      c.type === ComboType.MultiCombo || c.type === ComboType.Invalid
        ? "multi-combo"
        : c.type.toLowerCase();
    const pts = c.metadata.points > 0 ? `, ${c.metadata.points} pts` : "";
    const endgameNote =
      perception.endgame.isEndgame && c.type === ComboType.Pair
        ? " (Endgame: spends your pair before final trick)"
        : "";
    const ruffRisk = localVoidRuffRiskNote(c.metadata.suit);
    const fate = c.metadata.isUnbeatable
      ? `unbeatable in-suit → wins unless an opponent ruffs; keeps the lead (spends a boss, not trump)${c.metadata.points > 0 ? ` — banks ${c.metadata.points} pts` : ""}${endgameNote}${ruffRisk}`
      : `a higher ${c.metadata.suit} combo or a ruff can beat it${c.metadata.points > 0 ? ` — if taken you feed ${c.metadata.points} pts` : ""}${endgameNote}${ruffRisk}`;
    lines.push(`- ${playLabel(c.cards)} (${kind}${pts}) → ${fate}`);
  }

  // Off-suit singles: bosses (guaranteed/top live winners) first, then safe
  // 0-pt exits, and finally risky beaten point singles clearly tagged.
  const offSingles = dedupeSingles(offSuit.filter((c) => c.cards.length === 1));
  const bossOffSingles = offSingles.filter(
    (c) => c.metadata.isUnbeatable || isBiggestInSuit(c.cards[0], trumpInfo),
  );
  const beatenPointOffSingles = offSingles.filter(
    (c) => !bossOffSingles.includes(c) && c.metadata.points > 0,
  );
  const rubbishSingles = offSingles.filter(
    (c) => !bossOffSingles.includes(c) && !beatenPointOffSingles.includes(c),
  );

  for (const c of sortCandidatesDesc(bossOffSingles, trumpInfo)) {
    const card = c.cards[0];
    const pts = card.points > 0 ? `, ${card.points} pts` : "";
    const ruffRisk = localVoidRuffRiskNote(card.suit);
    const fate = c.metadata.isUnbeatable
      ? `unbeatable in-suit → wins unless an opponent ruffs; keeps the lead (spends a boss, not trump)${card.points > 0 ? ` — banks ${card.points} pts` : ""}`
      : `suit boss → wins unless ruffed${card.points > 0 ? `; if ruffed you feed ${card.points} pts` : ""}`;
    lines.push(
      `- ${card.toString()} (${suitName(card.suit)}${pts}) → ${fate}${ruffRisk}`,
    );
  }
  if (rubbishSingles.length > 0) {
    const cards = rubbishSingles.map((c) => c.cards[0]);
    lines.push(
      `- low singles (${listLabel(cards)}) → low cards; give up the lead, carry no points`,
    );
  }
  for (const c of sortCandidatesDesc(beatenPointOffSingles, trumpInfo)) {
    const card = c.cards[0];
    const pts = card.points > 0 ? `, ${card.points} pts` : "";
    const unseenSuitCards = perception.unseenBySuit.get(card.suit) ?? [];
    const higherUnseen = unseenSuitCards.filter(
      (u) => !u.isTrump(trumpInfo) && compareCards(u, card, trumpInfo) > 0,
    );
    const ruffRisk = localVoidRuffRiskNote(card.suit);
    let fate: string;
    if (higherUnseen.length > 0) {
      const distinctRanks = Array.from(
        new Set(higherUnseen.map((h) => h.toString())),
      ).join("/");
      fate = `NOT a boss; ${higherUnseen.length} higher card(s) unplayed (${distinctRanks}) — RISKY to lead (feeds ${card.points} pts if an opponent takes it)`;
    } else {
      fate = `NOT a boss; a higher ${suitName(card.suit)} is still out — RISKY to lead (feeds ${card.points} pts if an opponent takes it)`;
    }
    lines.push(
      `- ${card.toString()} (${suitName(card.suit)}${pts}) → ${fate}${ruffRisk}`,
    );
  }

  // Trump leads stated as point facts. A trump lead never wins points from
  // opponents by force (they follow with their lowest), so: a high trump SINGLE
  // wastes your scarcest card; strong trump PAIRS, led when you hold several,
  // drain opponents' trump and force out their trump point cards; a low trump
  // simply hands on the lead. The dominance line lets the LLM judge draining.
  if (trump.length > 0) {
    const heldTrumpPairs = perception.trumpPairsCount;
    const unseenTrump = perception.unseenTrumps;
    const pairsLed = perception.leadTrumpPairsPlayed;
    lines.push(
      `Trump leads — you hold ${heldTrumpPairs} trump pair(s); ~${unseenTrump.length} trump still out in other hands; ${pairsLed} trump pair(s) already led this round:`,
    );

    const trumpStructured = trump.filter((c) => c.cards.length > 1);
    for (const c of trumpStructured) {
      const kind =
        c.type === ComboType.MultiCombo || c.type === ComboType.Invalid
          ? "multi-combo"
          : c.type.toLowerCase();
      const scarce = c.cards.some((card) =>
        localIsScarceTrump(card, trumpInfo),
      );
      const endgameNote =
        perception.endgame.isEndgame &&
        (c.type === ComboType.Pair || c.type === ComboType.Tractor)
          ? ` (Endgame: spends your trump ${kind} before final trick)`
          : "";
      const cost = scarce
        ? "spends scarce high trump (jokers/trump-rank)"
        : `spends a trump ${kind}`;
      lines.push(
        `- ${playLabel(c.cards)} (trump ${kind}) → opponents must follow with a trump ${kind}; repeated trump-pair/tractor leads drain their trump and force out trump point cards you capture, but a higher trump ${kind} beats this one; ${cost}${endgameNote}`,
      );
    }

    const trumpSingles = dedupeSingles(
      trump.filter((c) => c.cards.length === 1),
    );
    if (trumpSingles.length > 0) {
      // A trump single wins only if no higher trump is unseen in another hand —
      // the engine does that accounting so the model does not mistake a high but
      // beatable trump (e.g. SJ while a BJ is out) for "the strongest".
      const isBeaten = (card: Card): boolean =>
        unseenTrump.some((u) => compareCards(u, card, trumpInfo) > 0);
      const winners = trumpSingles.filter((c) => !isBeaten(c.cards[0]));
      const beaten = trumpSingles.filter((c) => isBeaten(c.cards[0]));

      for (const c of sortCandidatesDesc(winners, trumpInfo)) {
        lines.push(
          `- ${c.cards[0].toString()} (trump) → no trump still out beats it, but opponents follow low so you win ≈no points; spends your top trump (gone for ruffing or the final trick)`,
        );
      }
      if (beaten.length > 0) {
        const beatenPointSingles = beaten.filter((c) => c.cards[0].points > 0);
        const beatenNonPointSingles = beaten.filter(
          (c) => c.cards[0].points === 0,
        );

        if (beatenNonPointSingles.length > 0) {
          const nonBreaking = beatenNonPointSingles.filter(
            (c) => localFormatBreakSuffix(c.cards, breakCtx, handCounts) === "",
          );
          const breaking = beatenNonPointSingles.filter(
            (c) => localFormatBreakSuffix(c.cards, breakCtx, handCounts) !== "",
          );
          const sortByVal = (arr: CandidateLead[]) =>
            arr
              .map((c) => c.cards[0])
              .sort(
                (x, y) =>
                  calculateCardStrategicValue(x, trumpInfo, "basic") -
                  calculateCardStrategicValue(y, trumpInfo, "basic"),
              );
          if (nonBreaking.length > 0) {
            lines.push(
              `- trump singles (${listLabel(sortByVal(nonBreaking))}) → a higher trump is still out, so leading one likely loses — it passes the lead and gives up no points; spends a trump`,
            );
          }
          for (const card of sortByVal(breaking)) {
            const breakSuffix = localFormatBreakSuffix(
              [card],
              breakCtx,
              handCounts,
            );
            lines.push(
              `- trump singles (${card.toString()}) → a higher trump is still out, so leading one likely loses — it passes the lead and gives up no points; spends a trump${breakSuffix}`,
            );
          }
        }
        for (const c of sortCandidatesDesc(beatenPointSingles, trumpInfo)) {
          const card = c.cards[0];
          const breakSuffix = localFormatBreakSuffix(
            c.cards,
            breakCtx,
            handCounts,
          );
          lines.push(
            `- ${card.toString()} (trump, ${card.points} pts) → NOT a boss; a higher trump is still out — RISKY to lead (feeds ${card.points} pts if an opponent takes it); spends a trump${breakSuffix}`,
          );
        }
      }
    }
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function suitName(suit: string): string {
  return suit === Suit.None || suit === "Trump Group" ? "trump" : suit;
}

/** Point cost suffix for a winning play that spends point cards (e.g. a K). */
function pointCost(cards: Card[]): string {
  const pts = sumPoints(cards);
  return pts > 0 ? ` (note: this play itself carries ${pts} pts)` : "";
}

function sortCombosAsc(combos: Combo[], trumpInfo: TrumpInfo): Combo[] {
  return [...combos].sort(
    (a, b) =>
      calculateCardStrategicValue(a.cards[0], trumpInfo, "basic") -
      calculateCardStrategicValue(b.cards[0], trumpInfo, "basic"),
  );
}

function sortCandidatesDesc(
  candidates: CandidateLead[],
  trumpInfo: TrumpInfo,
): CandidateLead[] {
  return [...candidates].sort(
    (a, b) =>
      calculateCardStrategicValue(b.cards[0], trumpInfo, "basic") -
      calculateCardStrategicValue(a.cards[0], trumpInfo, "basic"),
  );
}

function localCountCardCopies(cards: Card[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const c of cards) {
    counts.set(c.commonId, (counts.get(c.commonId) ?? 0) + 1);
  }
  return counts;
}

function localBuildVoidKittyCandidate(
  hand: Card[],
  trumpInfo: TrumpInfo,
): Card[] {
  const nonTrumpSuits = [
    Suit.Spades,
    Suit.Hearts,
    Suit.Clubs,
    Suit.Diamonds,
  ].filter((s) => s !== trumpInfo.trumpSuit);
  const handCounts = localCountCardCopies(hand);

  const suitGroups = nonTrumpSuits
    .map((suit) => {
      const cards = hand.filter(
        (c) => !c.isTrump(trumpInfo) && c.suit === suit,
      );
      const pts = sumPoints(cards);
      const pairs = countHeldPairs(cards);
      const hasBoss = cards.some((c) => isBiggestInSuit(c, trumpInfo));
      return { suit, cards, pts, pairs, hasBoss };
    })
    .filter((g) => g.cards.length > 0 && g.cards.length <= 8)
    .sort((a, b) => {
      if (a.hasBoss !== b.hasBoss) return a.hasBoss ? 1 : -1;
      if (a.pairs !== b.pairs) return a.pairs - b.pairs;
      if (a.pts !== b.pts) return a.pts - b.pts;
      return a.cards.length - b.cards.length;
    });

  const selected: Card[] = [];
  const selectedIds = new Set<string>();

  for (const group of suitGroups) {
    if (selected.length + group.cards.length <= 8) {
      for (const c of group.cards) {
        selected.push(c);
        selectedIds.add(c.id);
      }
    }
  }

  if (selected.length < 8) {
    const remaining = hand
      .filter((c) => !selectedIds.has(c.id))
      .sort((a, b) => {
        const trumpDiff =
          (a.isTrump(trumpInfo) ? 1 : 0) - (b.isTrump(trumpInfo) ? 1 : 0);
        if (trumpDiff !== 0) return trumpDiff;
        const ptDiff = a.points - b.points;
        if (ptDiff !== 0) return ptDiff;
        const pairDiff =
          ((handCounts.get(a.commonId) ?? 0) >= 2 ? 1 : 0) -
          ((handCounts.get(b.commonId) ?? 0) >= 2 ? 1 : 0);
        if (pairDiff !== 0) return pairDiff;
        return (
          calculateCardStrategicValue(a, trumpInfo, "basic") -
          calculateCardStrategicValue(b, trumpInfo, "basic")
        );
      });
    selected.push(...remaining.slice(0, 8 - selected.length));
  }

  return selected;
}

function localBuildMinPointKittyCandidate(
  hand: Card[],
  trumpInfo: TrumpInfo,
): Card[] {
  const handCounts = localCountCardCopies(hand);
  return [...hand]
    .sort((a, b) => {
      const trumpDiff =
        (a.isTrump(trumpInfo) ? 1 : 0) - (b.isTrump(trumpInfo) ? 1 : 0);
      if (trumpDiff !== 0) return trumpDiff;
      const ptDiff = a.points - b.points;
      if (ptDiff !== 0) return ptDiff;
      const pairDiff =
        ((handCounts.get(a.commonId) ?? 0) >= 2 ? 1 : 0) -
        ((handCounts.get(b.commonId) ?? 0) >= 2 ? 1 : 0);
      if (pairDiff !== 0) return pairDiff;
      return (
        calculateCardStrategicValue(a, trumpInfo, "basic") -
        calculateCardStrategicValue(b, trumpInfo, "basic")
      );
    })
    .slice(0, Math.min(8, hand.length));
}

function localFormatKittyCandidate(
  label: string,
  cards: Card[],
  hand: Card[],
  trumpInfo: TrumpInfo,
  handCounts: Map<string, number>,
  handTractors: Combo[],
): string {
  const pts = sumPoints(cards);
  const trumpsInHand = hand.filter((c) => c.isTrump(trumpInfo)).length;
  const trumpsBuried = cards.filter((c) => c.isTrump(trumpInfo)).length;
  const preservedTrumps = trumpsInHand - trumpsBuried;

  const suitsVoided: Suit[] = [];
  [Suit.Spades, Suit.Hearts, Suit.Clubs, Suit.Diamonds]
    .filter((s) => s !== trumpInfo.trumpSuit)
    .forEach((suit) => {
      const suitHand = hand.filter(
        (c) => !c.isTrump(trumpInfo) && c.suit === suit,
      );
      const suitDiscarded = cards.filter(
        (c) => !c.isTrump(trumpInfo) && c.suit === suit,
      );
      if (suitHand.length > 0 && suitHand.length === suitDiscarded.length) {
        suitsVoided.push(suit);
      }
    });

  const discardCounts = localCountCardCopies(cards);
  const discardIds = new Set<string>(cards.map((c) => c.id));
  let pairsBroken = 0;
  for (const [commonId, handCount] of handCounts.entries()) {
    const discardCount = discardCounts.get(commonId) ?? 0;
    if (handCount >= 2 && discardCount === 1) {
      pairsBroken++;
    }
  }
  let tractorsBroken = 0;
  for (const tractor of handTractors) {
    if (tractor.cards.some((c) => discardIds.has(c.id))) {
      tractorsBroken++;
    }
  }

  const voidNote =
    suitsVoided.length > 0
      ? `creates void in ${suitsVoided.join(", ")}`
      : "no new void";
  const brokenParts: string[] = [];
  if (pairsBroken > 0) brokenParts.push(`breaks ${pairsBroken} pair(s)`);
  if (tractorsBroken > 0)
    brokenParts.push(`breaks ${tractorsBroken} tractor(s)`);
  const brokenNote =
    brokenParts.length > 0 ? `; ${brokenParts.join(", ")}` : "";
  const trumpBuriedNote =
    trumpsBuried > 0 ? `; buries ${trumpsBuried} trump(s)` : "";

  return `- ${label} [${cards.map((c) => c.toString()).join(", ")}] → buries ${pts} pts; ${voidNote}; preserves ${preservedTrumps} trump card(s)${trumpBuriedNote}${brokenNote}`;
}

/**
 * Builds candidate kitty swap options as neutral, factual choices alongside a
 * compact per-suit hand breakdown.
 */
export function buildKittySwapOptions(
  gameState: GameState,
  playerId: PlayerId,
  hand: Card[],
  precomputedRuleKittyCards?: Card[],
): string {
  const trumpInfo = gameState.trumpInfo;
  const trumpsInHand = hand.filter((c) => c.isTrump(trumpInfo));
  const nonTrumpSuits = [
    Suit.Spades,
    Suit.Hearts,
    Suit.Clubs,
    Suit.Diamonds,
  ].filter((s) => s !== trumpInfo.trumpSuit);

  const suitSummaries = [
    `Trump ${trumpsInHand.length}`,
    ...nonTrumpSuits.map((suit) => {
      const suitCards = hand.filter(
        (c) => !c.isTrump(trumpInfo) && c.suit === suit,
      );
      const pts = sumPoints(suitCards);
      const pairs = countHeldPairs(suitCards);
      return `${suit} ${suitCards.length} (${pts} pts, ${pairs} pair${pairs === 1 ? "" : "s"})`;
    }),
  ];

  const handCounts = localCountCardCopies(hand);
  const handTractors = findAllTractors(hand, trumpInfo);
  const rawCandidates: { label: string; cards: Card[] }[] = [
    {
      label: "Balanced/rule set",
      cards:
        precomputedRuleKittyCards ??
        selectAIKittySwapCards(gameState, playerId),
    },
    {
      label: "Void-focused set",
      cards: localBuildVoidKittyCandidate(hand, trumpInfo),
    },
    {
      label: "Low-point set",
      cards: localBuildMinPointKittyCandidate(hand, trumpInfo),
    },
  ];

  const seenSignatures = new Set<string>();
  const uniqueCandidates = rawCandidates.filter((cand) => {
    if (cand.cards.length !== 8) return false;
    const signature = [...cand.cards]
      .map((c) => c.id)
      .sort()
      .join("|");
    if (seenSignatures.has(signature)) return false;
    seenSignatures.add(signature);
    return true;
  });

  const candidateLines = uniqueCandidates.map((cand) =>
    localFormatKittyCandidate(
      cand.label,
      cand.cards,
      hand,
      trumpInfo,
      handCounts,
      handTractors,
    ),
  );

  return [
    `Suit breakdown (${hand.length} cards): ${suitSummaries.join(" · ")}`,
    `Candidate kitty discards (8 cards to bury):`,
    ...candidateLines,
  ].join("\n");
}
