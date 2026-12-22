import { GameContext, GameState, PlayerId } from "../../types";
import { evaluateTeammateWinSafety, getOrBuildPerception } from "../perception";

/**
 * Teammate Analysis Module
 *
 * Delegates directly to the unified `evaluateTeammateWinSafety` perception signal
 * so rule-based AI and LLM position diagnosis share identical safety semantics
 * (Big Joker immunity, trump-void awareness, fail-closed defaults, and 3rd-seat
 * hidden-ruff risk handling).
 */
export function shouldContributeToTeammate(
  context: GameContext,
  gameState: GameState,
  currentPlayerId: PlayerId,
): boolean {
  const perception = getOrBuildPerception(context, gameState, currentPlayerId);
  return evaluateTeammateWinSafety(perception).isSafe;
}
