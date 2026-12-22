import { Card, GameContext, GameState, PlayerId } from "../../types";
import { gameLogger } from "../../utils/gameLogger";
import { createGameContext } from "../aiGameContext";
import {
  callLLMForDecision,
  logLLMShortcut,
  simulateLLMLatency,
} from "../llm/llmAIStrategy";
import { getOrBuildPerception } from "../perception";
import { searchLeadingMove } from "../search";
import { CandidateLead, detectCandidateLeads } from "./candidateLeadDetection";
import { LeadingContext, collectLeadingContext } from "./leadingContext";
import {
  ScoringResult,
  scoreNonTrumpLead,
  scoreTrumpLead,
} from "./leadingScoring";

/**
 * Leading Strategy - Unified EV-based leading logic.
 *
 * Trump and non-trump candidates compete directly on the same EV scale
 * (no rigid `bestNonTrump.score > 15` gate). Both sync and async paths share
 * a single `AIPerception` snapshot (≤ 1 history replay per turn).
 */

interface ScoredCandidate {
  candidate: CandidateLead;
  result: ScoringResult;
}

interface LeadingEvaluation {
  gameContext: GameContext;
  leadingContext: LeadingContext;
  candidates: CandidateLead[];
  scoredAll: ScoredCandidate[];
  bestNonTrump: ScoredCandidate | null;
  bestTrump: ScoredCandidate | null;
  selected: ScoredCandidate | null;
  decisionPath: string;
}

function evaluateLeadingCandidates(
  gameState: GameState,
  playerId: PlayerId,
  precomputedContext?: GameContext,
): LeadingEvaluation | null {
  const currentPlayer = gameState.players.find((p) => p.id === playerId);
  if (!currentPlayer) {
    throw new Error("No current player found");
  }

  const trumpInfo = gameState.trumpInfo;
  const gameContext =
    precomputedContext ?? createGameContext(gameState, playerId);
  const perception = getOrBuildPerception(gameContext, gameState, playerId);

  // 1. Detect all possible candidate leads using cached perception
  const candidates = detectCandidateLeads(
    currentPlayer.hand,
    gameState,
    playerId,
    trumpInfo,
    perception,
  );

  if (candidates.length === 0) {
    return null;
  }

  // 2. Collect leading context from the exact same cached perception
  const leadingContext = collectLeadingContext(
    gameState,
    playerId,
    gameContext,
  );

  // 3. Score ALL candidates (trump + non-trump) on the unified EV scale
  const scoredAll: ScoredCandidate[] = candidates
    .map((candidate) => ({
      candidate,
      result: candidate.metadata.isTrump
        ? scoreTrumpLead(candidate, trumpInfo, leadingContext)
        : scoreNonTrumpLead(candidate, trumpInfo, leadingContext),
    }))
    .sort((a, b) => b.result.score - a.result.score);

  const bestNonTrump =
    scoredAll.find((s) => !s.candidate.metadata.isTrump) ?? null;
  const bestTrump = scoredAll.find((s) => s.candidate.metadata.isTrump) ?? null;
  const selected = scoredAll[0] ?? null;

  let decisionPath = "overall_best_ev";
  if (selected) {
    if (bestNonTrump && bestTrump) {
      decisionPath = selected.candidate.metadata.isTrump
        ? "trump_best_ev"
        : "non_trump_best_ev";
    } else if (bestNonTrump) {
      decisionPath = "non_trump_only";
    } else if (bestTrump) {
      decisionPath = "trump_only";
    }
  }

  return {
    gameContext,
    leadingContext,
    candidates,
    scoredAll,
    bestNonTrump,
    bestTrump,
    selected,
    decisionPath,
  };
}

/**
 * EV-BASED LEADING STRATEGY
 * Main synchronous entry point for all leading play decisions.
 */
export function selectLeadingPlay(
  gameState: GameState,
  playerId?: PlayerId,
  precomputedContext?: GameContext,
): Card[] {
  const currentPlayer = playerId
    ? gameState.players.find((p) => p.id === playerId)
    : gameState.players[gameState.currentPlayerIndex];
  if (!currentPlayer) {
    throw new Error("No current player found");
  }

  const evaluation = evaluateLeadingCandidates(
    gameState,
    currentPlayer.id,
    precomputedContext,
  );

  if (!evaluation) {
    gameLogger.warn("no_candidate_leads_found", {
      player: currentPlayer.id,
      handSize: currentPlayer.hand.length,
      message: "No candidate leads found, using fallback strategy",
    });
    return currentPlayer.hand.length > 0 ? [currentPlayer.hand[0]] : [];
  }

  const {
    gameContext,
    candidates,
    scoredAll,
    bestNonTrump,
    bestTrump,
    selected,
    decisionPath,
    leadingContext,
  } = evaluation;

  const evFallbackCards = selected?.candidate.cards ?? [];
  const searchPick = searchLeadingMove(
    gameState,
    currentPlayer.id,
    gameContext,
    scoredAll.map((s) => ({ cards: s.candidate.cards, score: s.result.score })),
  );
  const chosenCards = searchPick ?? evFallbackCards;

  gameLogger.debug("ai_leading_decision", {
    decisionPoint: searchPick ? "search_leading" : "ev_based_leading",
    player: currentPlayer.id,
    decision: chosenCards,
    score: selected?.result.score,
    reasoning: selected?.result.reasoning,
    context: {
      totalCandidates: candidates.length,
      decisionPath,
      nonTrumpCount: scoredAll.filter((s) => !s.candidate.metadata.isTrump)
        .length,
      trumpCount: scoredAll.filter((s) => s.candidate.metadata.isTrump).length,
      bestNonTrumpScore: bestNonTrump?.result.score ?? 0,
      bestTrumpScore: bestTrump?.result.score ?? 0,
      isAttackingTeam: leadingContext.isAttackingTeam,
      usedSearch: searchPick !== null,
    },
  });

  return chosenCards;
}

/**
 * Async leading strategy — same EV scoring as `selectLeadingPlay`, reusing the
 * single `GameContext`/`AIPerception` and precomputed candidates for the LLM call.
 */
export async function selectLeadingPlayAsync(
  gameState: GameState,
  playerIdOverride?: PlayerId,
  precomputedContext?: GameContext,
): Promise<Card[]> {
  const currentPlayer = playerIdOverride
    ? gameState.players.find((p) => p.id === playerIdOverride)
    : gameState.players[gameState.currentPlayerIndex];
  if (!currentPlayer) {
    throw new Error("No current player found");
  }

  const playerId = currentPlayer.id;
  const evaluation = evaluateLeadingCandidates(
    gameState,
    playerId,
    precomputedContext,
  );

  if (!evaluation) {
    gameLogger.warn("no_candidate_leads_found", {
      player: playerId,
      handSize: currentPlayer.hand.length,
      message: "No candidate leads found, using fallback strategy",
    });
    return currentPlayer.hand.length > 0 ? [currentPlayer.hand[0]] : [];
  }

  const {
    gameContext,
    candidates,
    scoredAll,
    bestNonTrump,
    bestTrump,
    selected,
    decisionPath,
    leadingContext,
  } = evaluation;

  const evFallbackCards = selected?.candidate.cards ?? [];
  const resolveFallback = (): Card[] => {
    const searchPick = searchLeadingMove(
      gameState,
      playerId,
      gameContext,
      scoredAll.map((s) => ({
        cards: s.candidate.cards,
        score: s.result.score,
      })),
    );
    const chosen = searchPick ?? evFallbackCards;
    gameLogger.debug("ai_leading_decision", {
      decisionPoint: searchPick ? "search_leading" : "ev_based_leading",
      player: playerId,
      decision: chosen,
      score: selected?.result.score,
      reasoning: selected?.result.reasoning,
      context: {
        totalCandidates: candidates.length,
        decisionPath,
        nonTrumpCount: scoredAll.filter((s) => !s.candidate.metadata.isTrump)
          .length,
        trumpCount: scoredAll.filter((s) => s.candidate.metadata.isTrump)
          .length,
        bestNonTrumpScore: bestNonTrump?.result.score ?? 0,
        bestTrumpScore: bestTrump?.result.score ?? 0,
        isAttackingTeam: leadingContext.isAttackingTeam,
        usedSearch: searchPick !== null,
      },
    });
    return chosen;
  };

  if (selected) {
    if (candidates.length === 1) {
      await logLLMShortcut(
        "llm_adaptive_shortcut_lead_single_candidate",
        playerId,
        evFallbackCards,
      );
      return evFallbackCards;
    }
  } else {
    await simulateLLMLatency();
    return currentPlayer.hand.length > 0 ? [currentPlayer.hand[0]] : [];
  }

  gameLogger.debug("llm_leading_decision", {
    playerId,
    candidateCount: candidates.length,
    rulesBasedPick: evFallbackCards.map((c) => c.toString()),
  });

  return callLLMForDecision(
    gameState,
    playerId,
    currentPlayer.hand,
    resolveFallback,
    gameContext,
    candidates,
  );
}
