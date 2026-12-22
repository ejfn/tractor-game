import { Card, GameState, PlayerId, TeamId } from "../../types";
import { AIPerception } from "../perception/types";
import { sampleBeliefWorld } from "./beliefSampler";
import {
  SearchConfig,
  createDeterministicRng,
  getMoveSignature,
} from "./searchConfig";
import {
  SimState,
  applySimMove,
  createSimStateFromWorld,
  evaluateSimTerminal,
  generateLegalSimMoves,
} from "./simState";

/**
 * Determinized team alpha-beta minimax endgame solver (last 4–5 tricks).
 *
 * Uses exact `2^(countPairs(leadingCards) + 1)` final-trick kitty multiplier
 * via `applySimMove` and checks node/deadline budgets every 64 nodes.
 */

export interface EndgameSearchStats {
  nodes: number;
  timedOut: boolean;
}

export interface EndgameSolveResult {
  bestMove: Card[];
  scoreBySignature: Map<string, number>;
  worldsCompleted: number;
  nodesVisited: number;
  timedOut: boolean;
}

function alphaBeta(
  state: SimState,
  alpha: number,
  beta: number,
  observerTeamId: TeamId,
  maxNodes: number,
  deadlineMs: number,
  stats: EndgameSearchStats,
): number {
  stats.nodes++;
  if (stats.nodes >= maxNodes) {
    stats.timedOut = true;
    return evaluateSimTerminal(state, observerTeamId);
  }
  if ((stats.nodes & 63) === 0 && performance.now() >= deadlineMs) {
    stats.timedOut = true;
    return evaluateSimTerminal(state, observerTeamId);
  }

  if (state.isTerminal) {
    return evaluateSimTerminal(state, observerTeamId);
  }

  const isMaximizing = state.teams[state.turnIndex] === observerTeamId;
  const moves = generateLegalSimMoves(state, 5);
  if (moves.length === 0) {
    return evaluateSimTerminal(state, observerTeamId);
  }

  let localAlpha = alpha;
  let localBeta = beta;

  if (isMaximizing) {
    let best = Number.NEGATIVE_INFINITY;
    for (const move of moves) {
      const next = applySimMove(state, move);
      const val = alphaBeta(
        next,
        localAlpha,
        localBeta,
        observerTeamId,
        maxNodes,
        deadlineMs,
        stats,
      );
      if (stats.timedOut) return best === Number.NEGATIVE_INFINITY ? val : best;
      if (val > best) best = val;
      if (val > localAlpha) localAlpha = val;
      if (localAlpha >= localBeta) break;
    }
    return best;
  }

  let best = Number.POSITIVE_INFINITY;
  for (const move of moves) {
    const next = applySimMove(state, move);
    const val = alphaBeta(
      next,
      localAlpha,
      localBeta,
      observerTeamId,
      maxNodes,
      deadlineMs,
      stats,
    );
    if (stats.timedOut) return best === Number.POSITIVE_INFINITY ? val : best;
    if (val < best) best = val;
    if (val < localBeta) localBeta = val;
    if (localAlpha >= localBeta) break;
  }
  return best;
}

/**
 * Solve a single deterministic `SimState` across `rootMoves`.
 * Returns a map from move signature to exact minimax score.
 */
export function solveDeterministicSim(
  state: SimState,
  rootMoves: Card[][],
  observerTeamId: TeamId,
  maxNodes: number,
  deadlineMs: number,
  stats: EndgameSearchStats,
): Map<string, number> {
  const scores = new Map<string, number>();

  for (const move of rootMoves) {
    if (
      stats.timedOut ||
      stats.nodes >= maxNodes ||
      performance.now() >= deadlineMs
    ) {
      stats.timedOut = true;
      break;
    }
    const next = applySimMove(state, move);
    const val = alphaBeta(
      next,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      observerTeamId,
      maxNodes,
      deadlineMs,
      stats,
    );
    if (stats.timedOut) {
      break;
    }
    scores.set(getMoveSignature(move), val);
  }

  return scores;
}

/**
 * Determinized endgame alpha-beta solver averaging minimax values across
 * belief-consistent worlds sampled strictly from `perception`.
 */
export function solveEndgameMove(
  gameState: GameState,
  observerId: PlayerId,
  perception: AIPerception,
  rootMoves: Card[][],
  config: SearchConfig,
  seed: number,
  priorScores?: Map<string, number>,
): EndgameSolveResult | null {
  if (rootMoves.length === 0) return null;
  if (rootMoves.length === 1) {
    const sig = getMoveSignature(rootMoves[0]);
    return {
      bestMove: rootMoves[0],
      scoreBySignature: new Map([[sig, 0]]),
      worldsCompleted: 0,
      nodesVisited: 0,
      timedOut: false,
    };
  }

  const rng = createDeterministicRng(seed);
  const deadlineMs = performance.now() + config.timeBudgetMs;
  const totalScores = new Map<string, number>();
  const moveBySig = new Map<string, Card[]>();
  for (const move of rootMoves) {
    const sig = getMoveSignature(move);
    totalScores.set(sig, 0);
    moveBySig.set(sig, move);
  }

  let worldsCompleted = 0;
  let nodesVisited = 0;
  let anyTimedOut = false;

  for (let w = 0; w < config.endgameWorlds; w++) {
    if (performance.now() >= deadlineMs) {
      anyTimedOut = true;
      break;
    }
    const world = sampleBeliefWorld(perception, gameState, rng);
    if (!world) continue;

    const simState = createSimStateFromWorld(gameState, world, observerId);
    const stats: EndgameSearchStats = { nodes: 0, timedOut: false };
    const worldScores = solveDeterministicSim(
      simState,
      rootMoves,
      simState.observerTeamId,
      config.endgameNodeLimit,
      deadlineMs,
      stats,
    );
    nodesVisited += stats.nodes;

    if (stats.timedOut || worldScores.size < rootMoves.length) {
      anyTimedOut = true;
      break;
    }

    for (const [sig, val] of worldScores.entries()) {
      totalScores.set(sig, (totalScores.get(sig) ?? 0) + val);
    }
    worldsCompleted++;
  }

  const minRequired = Math.min(config.minWorldsRequired, config.endgameWorlds);
  if (worldsCompleted < minRequired) {
    return null;
  }

  const avgScores = new Map<string, number>();
  let bestMove = rootMoves[0];
  let bestCombined = Number.NEGATIVE_INFINITY;

  for (const [sig, sum] of totalScores.entries()) {
    const avg = sum / worldsCompleted;
    avgScores.set(sig, avg);
    // Tiny rule-EV prior tie-break preserves heuristic wisdom on equal-value lines
    const prior = priorScores?.get(sig) ?? 0;
    const combined = avg + prior * 0.001;
    if (combined > bestCombined) {
      bestCombined = combined;
      const candidate = moveBySig.get(sig);
      if (candidate) {
        bestMove = candidate;
      }
    }
  }

  return {
    bestMove,
    scoreBySignature: avgScores,
    worldsCompleted,
    nodesVisited,
    timedOut: anyTimedOut,
  };
}
