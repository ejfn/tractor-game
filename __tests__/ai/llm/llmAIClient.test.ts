import {
  DEFAULT_MAX_TOKENS,
  buildOpenRouterPayload,
  callOpenRouter,
} from "../../../src/ai/llm/llmAIClient";

describe("OpenRouter LLM Client", () => {
  const originalFetch = global.fetch;
  const originalJestWorkerId = process.env.JEST_WORKER_ID;

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalJestWorkerId !== undefined) {
      process.env.JEST_WORKER_ID = originalJestWorkerId;
    } else {
      delete process.env.JEST_WORKER_ID;
    }
    jest.restoreAllMocks();
  });

  test("buildOpenRouterPayload sets max_tokens and ephemeral cache_control on system message only", () => {
    const payload = buildOpenRouterPayload(
      "test-model",
      [
        { role: "system", content: "Static rules" },
        { role: "user", content: "Current hand state" },
      ],
      true,
    );

    expect(payload.max_tokens).toBe(DEFAULT_MAX_TOKENS);
    expect(payload.response_format).toEqual({ type: "json_object" });
    expect(payload.reasoning).toEqual({ effort: "minimal" });
    expect(Array.isArray(payload.messages[0].content)).toBe(true);
    expect(payload.messages[0].content).toEqual([
      {
        type: "text",
        text: "Static rules",
        cache_control: { type: "ephemeral" },
      },
    ]);
    expect(typeof payload.messages[1].content).toBe("string");
    expect(payload.messages[1].content).toBe("Current hand state");
  });

  test("retries once on HTTP 400 with stripped reasoning, response_format, and cache_control", async () => {
    delete process.env.JEST_WORKER_ID;
    const sentBodies: Record<string, unknown>[] = [];
    global.fetch = jest.fn().mockImplementation(async (_url, init) => {
      sentBodies.push(JSON.parse(String(init?.body)));
      if (sentBodies.length === 1) {
        return {
          ok: false,
          status: 400,
          statusText: "Bad Request",
          text: async () =>
            JSON.stringify({ error: { message: "unsupported param" } }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            { message: { content: '{"reasoning":"ok","play":["3♣"]}' } },
          ],
        }),
      };
    });

    const result = await callOpenRouter(
      "test-key",
      "compat-model",
      "https://example.com/v1/chat/completions",
      [
        { role: "system", content: "Rules" },
        { role: "user", content: "Prompt" },
      ],
      5000,
      true,
    );

    expect(result).toContain('"3♣"');
    expect(sentBodies).toHaveLength(2);
    expect(sentBodies[0].reasoning).toEqual({ effort: "minimal" });
    expect(sentBodies[0].response_format).toEqual({ type: "json_object" });
    expect(sentBodies[1].reasoning).toBeUndefined();
    expect(sentBodies[1].response_format).toBeUndefined();
    const retryMessages = sentBodies[1].messages as { content: unknown }[];
    expect(retryMessages[0].content).toBe("Rules");
  });

  test("does not retry on HTTP 401 authentication error", async () => {
    delete process.env.JEST_WORKER_ID;
    const fetchMock = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      statusText: "Unauthorized",
      text: async () => JSON.stringify({ error: { message: "Invalid key" } }),
    });
    global.fetch = fetchMock;

    await expect(
      callOpenRouter(
        "bad-key",
        "model",
        "https://example.com/v1/chat/completions",
        [
          { role: "system", content: "Rules" },
          { role: "user", content: "Prompt" },
        ],
        5000,
      ),
    ).rejects.toThrow("HTTP 401");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
