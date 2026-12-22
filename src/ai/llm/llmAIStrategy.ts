import { Card, GameContext, GameState, PlayerId } from "../../types";
import type { SuitAvailabilityResult } from "../following/suitAvailabilityAnalysis";
import type { CandidateLead } from "../leading/candidateLeadDetection";
import { gameLogger } from "../../utils/gameLogger";
import {
  getLLMConfig,
  isLLMEnabled,
  registerLLMConfigChangeListener,
  saveLLMConfig,
} from "./llmConfig";
import { callOpenRouter, ChatMessage } from "./llmAIClient";
import { resolveOpenRouterModelId } from "./llmModels";
import {
  buildLLMUserPrompt,
  buildLLMKittySwapUserPrompt,
} from "./llmGamePrompt";
import { getPlayValidationError } from "../../game/playValidation";

export type LazyCardFallback = Card[] | (() => Card[]);

function resolveFallbackCards(fallback: LazyCardFallback): Card[] {
  return typeof fallback === "function" ? fallback() : fallback;
}

/** Log a shortcut event and simulate LLM latency. No-op when LLM is disabled. */
export async function logLLMShortcut(
  event: string,
  playerId: PlayerId,
  cards: Card[],
): Promise<void> {
  if (!isLLMEnabled()) return;
  gameLogger.info(event, { playerId, play: cards.map((c) => c.toString()) });
  await simulateLLMLatency();
}

// Telemetry metrics tracking
let llmTotalPlaysRequested = 0;
let llmSuccessfulPlays = 0;
let llmAPIErrorFallbacks = 0;
let llmInvalidCardRetries = 0;
let llmInvalidCardFallbacks = 0;

// Tracking consecutive failures for auto switch-back
let consecutiveLLMFailures = 0;
const CONSECUTIVE_FAILURE_THRESHOLD = 3;

export function resetConsecutiveLLMFailures(): void {
  consecutiveLLMFailures = 0;
}

// Reset consecutive failure count whenever config is explicitly saved
registerLLMConfigChangeListener(() => {
  consecutiveLLMFailures = 0;
});

// Rolling window of recent LLM call durations (ms) for bypass timing
const ROLLING_WINDOW_SIZE = 10;
const llmCallDurations: number[] = [];

function recordLLMDuration(ms: number): void {
  llmCallDurations.push(ms);
  if (llmCallDurations.length > ROLLING_WINDOW_SIZE) {
    llmCallDurations.shift();
  }
}

function getAverageLLMDuration(): number {
  if (llmCallDurations.length === 0) return 0;
  const sum = llmCallDurations.reduce((a, b) => a + b, 0);
  return sum / llmCallDurations.length;
}

/**
 * When LLM is bypassed (disabled, wrong player, or fallback), sleep for a
 * random duration centered on the rolling average of actual LLM call times.
 * This prevents timing leaks — e.g. an instant response revealing that the
 * AI had only one legal play. Only applies when LLM is enabled.
 */
export async function simulateLLMLatency(): Promise<void> {
  if (!isLLMEnabled()) return;
  if (typeof process !== "undefined" && process.env?.JEST_WORKER_ID) return;

  const avg = getAverageLLMDuration();
  if (avg === 0) {
    // No LLM calls recorded yet — use a reasonable default centered on 500–1500ms
    await new Promise((r) => setTimeout(r, 500 + Math.random() * 1000));
    return;
  }

  // Random duration: 50%–75% of the rolling average, clamped to [250ms, 3750ms]
  const jitter = 0.5 + Math.random() * 0.25;
  const delay = Math.max(250, Math.min(3750, Math.round(avg * jitter)));

  gameLogger.debug("llm_bypass_simulated_latency", { avg, delay });
  await new Promise((r) => setTimeout(r, delay));
}

export interface LLMTelemetryStats {
  totalPlaysRequested: number;
  successfulPlays: number;
  apiErrorFallbacks: number;
  invalidCardRetries: number;
  invalidCardFallbacks: number;
  successRate: number;
  fallbackRate: number;
}

/**
 * Retrieve LLM telemetry statistics.
 */
export function getLLMFallbackStats(): LLMTelemetryStats {
  const totalRequests = llmTotalPlaysRequested;
  const successRate =
    totalRequests > 0 ? (llmSuccessfulPlays / totalRequests) * 100 : 0;
  const totalFallbacks = llmAPIErrorFallbacks + llmInvalidCardFallbacks;
  const fallbackRate =
    totalRequests > 0 ? (totalFallbacks / totalRequests) * 100 : 0;

  return {
    totalPlaysRequested: llmTotalPlaysRequested,
    successfulPlays: llmSuccessfulPlays,
    apiErrorFallbacks: llmAPIErrorFallbacks,
    invalidCardRetries: llmInvalidCardRetries,
    invalidCardFallbacks: llmInvalidCardFallbacks,
    successRate,
    fallbackRate,
  };
}

/**
 * Reset LLM telemetry statistics.
 */
export function resetLLMStats(): void {
  llmTotalPlaysRequested = 0;
  llmSuccessfulPlays = 0;
  llmAPIErrorFallbacks = 0;
  llmInvalidCardRetries = 0;
  llmInvalidCardFallbacks = 0;
  consecutiveLLMFailures = 0;
}

export interface LLMDisabledEvent {
  kind: "auto_disabled";
  model: string;
  consecutiveFailures: number;
}

export type LLMNotificationEvent = LLMDisabledEvent;

type FallbackListener = (event: LLMNotificationEvent) => void;
const fallbackListeners = new Set<FallbackListener>();

export function subscribeToLLMNotifications(
  listener: FallbackListener,
): () => void {
  fallbackListeners.add(listener);
  return () => {
    fallbackListeners.delete(listener);
  };
}

function notifyLLMEvent(event: LLMNotificationEvent): void {
  fallbackListeners.forEach((listener) => {
    try {
      listener(event);
    } catch (e) {
      gameLogger.error("llm_notification_listener_error", { error: String(e) });
    }
  });
}

interface ParsedLLMPlayResponse {
  reasoning?: string;
  play?: unknown;
}

function parseLLMJsonResponse(responseText: string): ParsedLLMPlayResponse {
  let cleanedJson = responseText
    .trim()
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();

  const codeBlockMatch = cleanedJson.match(/```json\s*([\s\S]*?)\s*```/i);
  if (codeBlockMatch) {
    cleanedJson = codeBlockMatch[1].trim();
  } else {
    const genericBlockMatch = cleanedJson.match(/```\s*([\s\S]*?)\s*```/);
    if (genericBlockMatch) {
      cleanedJson = genericBlockMatch[1].trim();
    }
  }

  try {
    return JSON.parse(cleanedJson) as ParsedLLMPlayResponse;
  } catch (directError) {
    // Extract the outermost {...} JSON substring before giving up and retrying
    const firstBrace = cleanedJson.indexOf("{");
    const lastBrace = cleanedJson.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const candidate = cleanedJson.slice(firstBrace, lastBrace + 1);
      return JSON.parse(candidate) as ParsedLLMPlayResponse;
    }
    throw directError;
  }
}

function mapTokensToHandCards(
  tokens: unknown[],
  hand: Card[],
): { selectedCards: Card[]; mappingFailed: boolean; badToken: string } {
  const remainingHand = [...hand];
  const selectedCards: Card[] = [];

  for (const token of tokens) {
    if (typeof token !== "string") {
      return {
        selectedCards,
        mappingFailed: true,
        badToken: String(token),
      };
    }
    const target = token.trim();
    const idx = remainingHand.findIndex((c) => c.toString() === target);
    if (idx === -1) {
      return {
        selectedCards,
        mappingFailed: true,
        badToken: target,
      };
    }
    selectedCards.push(remainingHand[idx]);
    remainingHand.splice(idx, 1);
  }

  return {
    selectedCards,
    mappingFailed: selectedCards.length !== tokens.length,
    badToken: "",
  };
}

interface LLMSelectionLoopParams {
  playerId: PlayerId;
  hand: Card[];
  fallback: LazyCardFallback;
  buildPrompt: () => { system: string; user: string };
  validatePlayArray: (
    parsedPlay: unknown,
    parsed: ParsedLLMPlayResponse,
  ) => string | null;
  validateMappedCards: (selectedCards: Card[]) => string | null;
  formatRetryNotification: (errorHint: string) => string;
  parseErrorHint: string;
  logPrefix: string;
  exactCount?: number;
}

async function runLLMSelectionLoop(
  params: LLMSelectionLoopParams,
): Promise<Card[]> {
  if (!isLLMEnabled()) {
    return resolveFallbackCards(params.fallback);
  }

  const config = getLLMConfig();
  if (!config.applyToPlayers.includes(params.playerId)) {
    await simulateLLMLatency();
    return resolveFallbackCards(params.fallback);
  }

  llmTotalPlaysRequested++;
  const decisionStartTime = Date.now();
  const maxAttempts = 2;
  let attempt = 0;
  let errorHint = "";
  let abortedByApiError = false;

  // Build prompt once outside the retry loop
  const prompt = params.buildPrompt();

  while (attempt < maxAttempts) {
    attempt++;
    try {
      const userPromptContent = errorHint
        ? `${prompt.user}\n\n${params.formatRetryNotification(errorHint)}`
        : prompt.user;

      const messages: ChatMessage[] = [
        { role: "system", content: prompt.system },
        { role: "user", content: userPromptContent },
      ];

      const responseText = await callOpenRouter(
        config.apiKey,
        resolveOpenRouterModelId(config.model),
        config.apiUrl,
        messages,
        config.timeoutMs,
      );

      let parsed: ParsedLLMPlayResponse;
      try {
        parsed = parseLLMJsonResponse(responseText);
      } catch (parseError) {
        gameLogger.warn(`${params.logPrefix}_json_parse_failed`, {
          playerId: params.playerId,
          attempt,
          rawResponse: responseText,
          error:
            parseError instanceof Error
              ? parseError.message
              : String(parseError),
        });
        errorHint = params.parseErrorHint;
        llmInvalidCardRetries++;
        continue;
      }

      const arrayError = params.validatePlayArray(parsed?.play, parsed);
      if (arrayError !== null || !Array.isArray(parsed?.play)) {
        errorHint =
          arrayError ??
          "Your response did not contain a valid 'play' array of cards.";
        llmInvalidCardRetries++;
        continue;
      }

      const parsedPlay = parsed.play;
      const { selectedCards, mappingFailed, badToken } = mapTokensToHandCards(
        parsedPlay,
        params.hand,
      );

      if (
        mappingFailed ||
        (params.exactCount !== undefined &&
          selectedCards.length !== params.exactCount)
      ) {
        gameLogger.warn(`${params.logPrefix}_card_mapping_failed`, {
          playerId: params.playerId,
          parsedPlay,
          badToken,
          handSize: params.hand.length,
        });
        errorHint =
          params.exactCount !== undefined
            ? `Your previous selection ${JSON.stringify(parsedPlay)} included "${badToken}", which is not available in YOUR HAND (or was repeated more times than you hold it). Select exactly ${params.exactCount} cards shown in YOUR HAND using exact notation (e.g. "3♣", "10♥", "BJ").`
            : `Your previous play ${JSON.stringify(parsedPlay)} included "${badToken}", which is not available in YOUR HAND (or was repeated more times than you hold it). Select only cards shown in YOUR HAND using exact notation (e.g. "3♣", "10♥", "BJ"); ×2 means you hold a pair.`;
        llmInvalidCardRetries++;
        continue;
      }

      const ruleError = params.validateMappedCards(selectedCards);
      if (ruleError === null) {
        const durationMs = Date.now() - decisionStartTime;
        recordLLMDuration(durationMs);
        llmSuccessfulPlays++;
        consecutiveLLMFailures = 0;

        gameLogger.info(`${params.logPrefix}_decision_success`, {
          playerId: params.playerId,
          reasoning: parsed.reasoning ?? "No reasoning provided.",
          play: selectedCards.map((c) => c.toString()),
          attempts: attempt,
          durationMs,
        });

        return selectedCards;
      }

      gameLogger.warn(`${params.logPrefix}_decision_invalid_rule`, {
        playerId: params.playerId,
        attempt,
        invalidPlay: selectedCards.map((c) => c.toString()),
        error: ruleError,
      });
      errorHint = `Your previous play [${selectedCards.map((c) => c.toString()).join(", ")}] was invalid because: ${ruleError}. Select a valid play listed under ## Your Options / ## Lead Options.`;
      llmInvalidCardRetries++;
    } catch (apiError) {
      gameLogger.error(`${params.logPrefix}_api_error`, {
        playerId: params.playerId,
        attempt,
        error: apiError instanceof Error ? apiError.message : String(apiError),
      });
      abortedByApiError = true;
      break;
    }
  }

  if (!abortedByApiError) {
    llmInvalidCardFallbacks++;
    gameLogger.error(`${params.logPrefix}_retries_exhausted`, {
      playerId: params.playerId,
      maxAttempts,
      message: "Exhausted all retries. Falling back to rule-based AI play.",
    });
  } else {
    llmAPIErrorFallbacks++;
    gameLogger.error(`${params.logPrefix}_fallback_triggered`, {
      playerId: params.playerId,
      message: "API error triggered fallback to rule-based AI play.",
    });
  }

  // Auto-disable after consecutive failures regardless of default vs custom model
  consecutiveLLMFailures++;
  if (consecutiveLLMFailures >= CONSECUTIVE_FAILURE_THRESHOLD) {
    const failedCount = consecutiveLLMFailures;
    const currentConfig = getLLMConfig();
    saveLLMConfig({ ...currentConfig, enabled: false });
    consecutiveLLMFailures = 0;

    notifyLLMEvent({
      kind: "auto_disabled",
      model: config.model,
      consecutiveFailures: failedCount,
    });
  }

  recordLLMDuration(Date.now() - decisionStartTime);
  return resolveFallbackCards(params.fallback);
}

/**
 * Core LLM decision helper — called directly from inside strategy functions
 * at genuine ambiguous decision points.
 *
 * Returns the LLM-chosen cards on success, or `fallback` on any failure
 * (API error, invalid JSON, rule-invalid play after retries, or LLM disabled).
 */
export async function callLLMForDecision(
  gameState: GameState,
  playerId: PlayerId,
  hand: Card[],
  fallback: LazyCardFallback,
  precomputedContext?: GameContext,
  precomputedCandidates?: CandidateLead[],
  precomputedAnalysis?: SuitAvailabilityResult,
): Promise<Card[]> {
  return runLLMSelectionLoop({
    playerId,
    hand,
    fallback,
    buildPrompt: () =>
      buildLLMUserPrompt(
        gameState,
        playerId,
        hand,
        precomputedContext,
        precomputedCandidates,
        precomputedAnalysis,
      ),
    validatePlayArray: (parsedPlay, parsed) => {
      if (!Array.isArray(parsedPlay) || parsedPlay.length === 0) {
        gameLogger.warn("llm_invalid_format_keys", { playerId, parsed });
        return 'Your response did not contain a valid \'play\' array of cards (e.g. ["3♣","3♣"]). Please select cards from your hand using their exact notation.';
      }
      return null;
    },
    validateMappedCards: (selectedCards) =>
      getPlayValidationError(selectedCards, hand, playerId, gameState),
    formatRetryNotification: (errorHint) =>
      `=== RETRY NOTIFICATION ===\nYour previous selection was invalid because: ${errorHint}\nPlease select a valid play, outputting strictly the JSON format.`,
    parseErrorHint:
      'Failed to parse your response as JSON. Please ensure your play selection strictly follows JSON formatting. Example: { "reasoning": "explanation", "play": ["3♣"] }',
    logPrefix: "llm",
  });
}

/**
 * Core LLM decision helper for Kitty Swap phase.
 * Queries the LLM for an 8-card discard selection, validating that exactly
 * 8 cards held in player's 33-card hand are returned. Falls back to rule AI on failure.
 */
export async function callLLMForKittySwap(
  gameState: GameState,
  playerId: PlayerId,
  hand: Card[],
  fallback: LazyCardFallback,
  precomputedRuleKittyCards?: LazyCardFallback,
  precomputedContext?: GameContext,
): Promise<Card[]> {
  return runLLMSelectionLoop({
    playerId,
    hand,
    fallback,
    buildPrompt: () => {
      const ruleCards =
        precomputedRuleKittyCards !== undefined
          ? resolveFallbackCards(precomputedRuleKittyCards)
          : undefined;
      return buildLLMKittySwapUserPrompt(
        gameState,
        playerId,
        hand,
        precomputedContext,
        ruleCards,
      );
    },
    validatePlayArray: (parsedPlay, parsed) => {
      if (!Array.isArray(parsedPlay) || parsedPlay.length !== 8) {
        gameLogger.warn("llm_kitty_swap_invalid_count", { playerId, parsed });
        return `Your 'play' array contained ${Array.isArray(parsedPlay) ? parsedPlay.length : 0} card(s), but you must select EXACTLY 8 cards from your hand.`;
      }
      return null;
    },
    validateMappedCards: () => null,
    formatRetryNotification: (errorHint) =>
      `=== RETRY NOTIFICATION ===\nYour previous selection was invalid because: ${errorHint}\nPlease select exactly 8 valid cards from your hand, outputting strictly the JSON format: { "reasoning": "...", "play": [...] }`,
    parseErrorHint:
      'Failed to parse your response as JSON. Please ensure your selection strictly follows JSON formatting: { "reasoning": "explanation", "play": ["3♣", "4♣", ...] }',
    logPrefix: "llm_kitty_swap",
    exactCount: 8,
  });
}
