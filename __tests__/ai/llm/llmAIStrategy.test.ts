import { simulateLLMLatency } from "../../../src/ai/llm/llmAIStrategy";

describe("LLM AI Strategy", () => {
  test("simulateLLMLatency skips sleep under JEST_WORKER_ID even when LLM enabled", async () => {
    const originalGetItem = global.localStorage?.getItem;
    const mockStorage = {
      getItem: jest.fn().mockImplementation((key: string) =>
        key === "tractor_llm_config"
          ? JSON.stringify({
              enabled: true,
              apiKey: "test-key",
              model: "default",
              apiUrl: "https://openrouter.ai/api/v1/chat/completions",
              timeoutMs: 15000,
              applyToPlayers: ["bot1"],
            })
          : null,
      ),
      setItem: jest.fn(),
      removeItem: jest.fn(),
      clear: jest.fn(),
    };
    if (global.localStorage) {
      global.localStorage.getItem = mockStorage.getItem;
    } else {
      Object.defineProperty(global, "localStorage", {
        value: mockStorage,
        configurable: true,
      });
    }
    try {
      const start = Date.now();
      await simulateLLMLatency();
      expect(Date.now() - start).toBeLessThan(50);
    } finally {
      if (originalGetItem && global.localStorage) {
        global.localStorage.getItem = originalGetItem;
      }
    }
  });
});
