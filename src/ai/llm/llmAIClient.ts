import { gameLogger } from "../../utils/gameLogger";
import { DEFAULT_API_URL, DEFAULT_MODEL_ID } from "./llmModels";

/**
 * Interface representing the structure of OpenRouter chat completion request messages.
 */
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CacheableTextPart {
  type: "text";
  text: string;
  cache_control: { type: "ephemeral" };
}

export interface WireChatMessage {
  role: "system" | "user" | "assistant";
  content: string | CacheableTextPart[];
}

export interface OpenRouterReasoningConfig {
  effort: "minimal" | "low" | "medium" | "high" | "none";
}

export interface OpenRouterUsageTelemetry {
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  cachedTokens?: number;
  cost?: number;
}

export interface OpenRouterPayload {
  model: string;
  messages: WireChatMessage[];
  temperature: number;
  max_tokens: number;
  response_format?: { type: "json_object" };
  reasoning?: OpenRouterReasoningConfig;
}

export const DEFAULT_MAX_TOKENS = 512;

interface OpenRouterCompatOptions {
  useJsonFormat: boolean;
  includeReasoning: boolean;
  usePromptCacheControl: boolean;
}

class OpenRouterHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "OpenRouterHttpError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function localExtractUsageTelemetry(usage: unknown): OpenRouterUsageTelemetry {
  if (!isRecord(usage)) return {};
  const telemetry: OpenRouterUsageTelemetry = {};
  if (typeof usage.prompt_tokens === "number") {
    telemetry.promptTokens = usage.prompt_tokens;
  }
  if (typeof usage.completion_tokens === "number") {
    telemetry.completionTokens = usage.completion_tokens;
  }
  if (typeof usage.cost === "number") {
    telemetry.cost = usage.cost;
  }
  if (isRecord(usage.completion_tokens_details)) {
    const rt = usage.completion_tokens_details.reasoning_tokens;
    if (typeof rt === "number") {
      telemetry.reasoningTokens = rt;
    }
  }
  if (isRecord(usage.prompt_tokens_details)) {
    const ct = usage.prompt_tokens_details.cached_tokens;
    if (typeof ct === "number") {
      telemetry.cachedTokens = ct;
    }
  }
  return telemetry;
}

export function buildOpenRouterPayload(
  model: string,
  messages: ChatMessage[],
  useJsonFormat: boolean,
  maxTokens = DEFAULT_MAX_TOKENS,
  compat: OpenRouterCompatOptions = {
    useJsonFormat,
    includeReasoning: true,
    usePromptCacheControl: true,
  },
): OpenRouterPayload {
  // Attach ephemeral prompt cache marker to the static system message only;
  // keep user message content as a plain string.
  const wireMessages: WireChatMessage[] = messages.map((msg, idx) => {
    if (idx === 0 && msg.role === "system" && compat.usePromptCacheControl) {
      return {
        role: msg.role,
        content: [
          {
            type: "text",
            text: msg.content,
            cache_control: { type: "ephemeral" },
          },
        ],
      };
    }
    return {
      role: msg.role,
      content: msg.content,
    };
  });

  const payload: OpenRouterPayload = {
    model,
    messages: wireMessages,
    temperature: 0.1, // Low temperature for deterministic card selection and formatting
    max_tokens: maxTokens,
  };
  if (compat.includeReasoning) {
    payload.reasoning = { effort: "minimal" };
  }
  if (compat.useJsonFormat) {
    payload.response_format = { type: "json_object" };
  }
  return payload;
}

function cleanErrorMessage(
  status: number,
  statusText: string,
  rawBody: string,
): string {
  const details = rawBody.trim();
  if (details) {
    try {
      const parsed = JSON.parse(details);
      if (parsed?.error?.message) {
        return parsed.error.message;
      } else if (parsed?.message) {
        return parsed.message;
      }
    } catch {
      // Keep raw details if not JSON
    }
  }
  return details || statusText || "Unknown error";
}

function isCompatRetryableStatus(status: number): boolean {
  return status === 400 || status === 422;
}

async function executeWithCompatRetry(
  model: string,
  messages: ChatMessage[],
  useJsonFormat: boolean,
  maxTokens: number,
  sendPayload: (payload: OpenRouterPayload) => Promise<string>,
): Promise<string> {
  const primaryPayload = buildOpenRouterPayload(
    model,
    messages,
    useJsonFormat,
    maxTokens,
    {
      useJsonFormat,
      includeReasoning: true,
      usePromptCacheControl: true,
    },
  );
  try {
    return await sendPayload(primaryPayload);
  } catch (err) {
    if (
      err instanceof OpenRouterHttpError &&
      isCompatRetryableStatus(err.status)
    ) {
      gameLogger.warn("llm_api_compat_retry", {
        model,
        status: err.status,
        reason: "stripping_reasoning_response_format_and_cache_control",
      });
      const fallbackPayload = buildOpenRouterPayload(
        model,
        messages,
        false,
        maxTokens,
        {
          useJsonFormat: false,
          includeReasoning: false,
          usePromptCacheControl: false,
        },
      );
      return await sendPayload(fallbackPayload);
    }
    throw err;
  }
}

async function sendViaFetch(
  apiKey: string,
  apiUrl: string,
  payload: OpenRouterPayload,
  timeoutMs: number,
): Promise<string> {
  const postData = JSON.stringify(payload);
  gameLogger.info("llm_api_call_start", {
    model: payload.model,
    apiUrl,
    messageCount: payload.messages.length,
    timeoutMs,
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const startTime = Date.now();

  try {
    const response = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": "https://github.com/ejfn/tractor-game",
        "X-Title": "Tractor Shengji AI",
      },
      body: postData,
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorText = await response.text().catch(() => "Unknown error");
      gameLogger.error("llm_api_error_response", {
        status: response.status,
        statusText: response.statusText,
        error: errorText,
      });
      const friendlyDetails = cleanErrorMessage(
        response.status,
        response.statusText,
        errorText,
      );
      throw new OpenRouterHttpError(
        response.status,
        `OpenRouter API error (HTTP ${response.status}): ${friendlyDetails}`,
      );
    }

    const data = await response.json();
    const assistantMessage = data?.choices?.[0]?.message?.content;

    if (!assistantMessage) {
      gameLogger.error("llm_api_empty_response", { data });
      throw new Error(
        "OpenRouter API returned an empty or invalid chat completion payload.",
      );
    }

    gameLogger.info("llm_api_call_success", {
      responseLength: assistantMessage.length,
      durationMs: Date.now() - startTime,
      ...localExtractUsageTelemetry(data?.usage),
    });

    return assistantMessage;
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof Error && error.name === "AbortError") {
      gameLogger.error("llm_api_timeout", { timeoutMs });
      throw new Error(`OpenRouter API request timed out after ${timeoutMs}ms.`);
    }
    gameLogger.error("llm_api_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

/**
 * OpenRouter LLM HTTP client wrapper using the global fetch API.
 * Works in React Native / Expo. Uses Node `https` under Jest.
 * Automatically retries once on HTTP 400/422 with a stripped compatibility payload.
 */
export async function callOpenRouter(
  apiKey: string,
  model: string,
  apiUrl: string,
  messages: ChatMessage[],
  timeoutMs = 20000,
  useJsonFormat = true,
  maxTokens = DEFAULT_MAX_TOKENS,
): Promise<string> {
  const isJest =
    typeof process !== "undefined" && process.env && process.env.JEST_WORKER_ID;

  return executeWithCompatRetry(
    model,
    messages,
    useJsonFormat,
    maxTokens,
    (payload) =>
      isJest
        ? sendViaNodeHttps(apiKey, apiUrl, payload, timeoutMs)
        : sendViaFetch(apiKey, apiUrl, payload, timeoutMs),
  );
}

/**
 * Fallback implementation using Node.js native https module for Jest/Node CLI environments.
 * This completely avoids issues with react-native fetch polyfills/stubs.
 */
function sendViaNodeHttps(
  apiKey: string,
  apiUrl: string,
  payload: OpenRouterPayload,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      const modName = "https";

      const https =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        typeof require !== "undefined" ? require(modName) : undefined;
      if (!https) {
        throw new Error(
          "Node.js https module is not available in this environment.",
        );
      }

      const postData = JSON.stringify(payload);
      const url = new URL(apiUrl);
      const options = {
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname + url.search,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "HTTP-Referer": "https://github.com/ejfn/tractor-game",
          "X-Title": "Tractor Shengji AI",
          "Content-Length": Buffer.byteLength(postData),
        },
        timeout: timeoutMs,
      };

      gameLogger.info("llm_api_call_start", {
        model: payload.model,
        apiUrl,
        messageCount: payload.messages.length,
        timeoutMs,
        transport: "node-https",
      });

      let settled = false;
      const startTime = Date.now();

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const req = https.request(options, (res: any) => {
        const statusCode = res.statusCode || 0;
        res.setEncoding("utf8");
        let body = "";

        res.on("data", (chunk: string) => {
          body += chunk;
        });

        res.on("end", () => {
          if (settled) return;
          if (statusCode < 200 || statusCode >= 300) {
            gameLogger.error("llm_api_error_response", {
              status: statusCode,
              statusText: res.statusMessage || "HTTP Error",
              error: body,
            });
            const friendlyDetails = cleanErrorMessage(
              statusCode,
              res.statusMessage || "HTTP Error",
              body,
            );
            finishError(
              new OpenRouterHttpError(
                statusCode,
                `OpenRouter API error (HTTP ${statusCode}): ${friendlyDetails}`,
              ),
            );
            return;
          }

          try {
            const data = JSON.parse(body);
            const assistantMessage = data?.choices?.[0]?.message?.content;

            if (!assistantMessage) {
              gameLogger.error("llm_api_empty_response", { data });
              finishError(
                new Error(
                  "OpenRouter API returned an empty or invalid chat completion payload.",
                ),
              );
              return;
            }

            gameLogger.info("llm_api_call_success", {
              responseLength: assistantMessage.length,
              durationMs: Date.now() - startTime,
              ...localExtractUsageTelemetry(data?.usage),
            });
            finishSuccess(assistantMessage);
          } catch (error) {
            finishError(
              new Error(`Failed to parse OpenRouter response JSON: ${error}`),
            );
          }
        });
      });

      const wallClockTimer = setTimeout(() => {
        if (settled) return;
        gameLogger.error("llm_api_timeout", { timeoutMs, kind: "wallClock" });
        finishError(
          new Error(`OpenRouter API request timed out after ${timeoutMs}ms.`),
        );
        req.destroy();
      }, timeoutMs);

      const finishError = (err: unknown): void => {
        if (settled) return;
        settled = true;
        clearTimeout(wallClockTimer);
        reject(err);
      };
      const finishSuccess = (content: string): void => {
        if (settled) return;
        settled = true;
        clearTimeout(wallClockTimer);
        resolve(content);
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      req.on("error", (error: any) => {
        if (settled) return;
        gameLogger.error("llm_api_failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        finishError(error);
      });

      req.on("timeout", () => {
        if (settled) return;
        gameLogger.error("llm_api_timeout", { timeoutMs, kind: "socket" });
        finishError(
          new Error(`OpenRouter API request timed out after ${timeoutMs}ms.`),
        );
        req.destroy();
      });

      req.write(postData);
      req.end();
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Fast check to test if an API Key can connect to OpenRouter successfully.
 * Tries a very small query with a short timeout.
 */
export async function testOpenRouterConnection(
  apiKey: string,
  model = DEFAULT_MODEL_ID,
  apiUrl = DEFAULT_API_URL,
): Promise<{ success: boolean; message: string }> {
  try {
    const messages: ChatMessage[] = [
      { role: "system", content: "You are a test helper." },
      {
        role: "user",
        content: 'Respond with the single word "ok".',
      },
    ];

    const result = await callOpenRouter(
      apiKey,
      model,
      apiUrl,
      messages,
      12000,
      false,
      32,
    );
    const cleaned = result.trim().toLowerCase();

    if (cleaned.includes("ok")) {
      return { success: true, message: "Connection successful!" };
    }
    return { success: false, message: `Unexpected payload: ${result}` };
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
