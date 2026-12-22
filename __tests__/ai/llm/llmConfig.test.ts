import {
  DEFAULT_LLM_CONFIG,
  LLM_CONFIG_STORAGE_KEY,
  getLLMConfig,
  getLLMConfigVersion,
  invalidateLLMConfigCache,
  registerLLMConfigChangeListener,
  saveLLMConfig,
} from "../../../src/ai/llm/llmConfig";

describe("LLM Config Caching & Storage", () => {
  afterEach(() => {
    invalidateLLMConfigCache();
    jest.restoreAllMocks();
  });

  test("caches parsed config by raw localStorage string and refreshes when raw string changes", () => {
    let raw = JSON.stringify({
      enabled: true,
      apiKey: "key-1",
      model: "custom/model-a",
      applyToPlayers: ["bot1"],
    });
    jest.spyOn(global.localStorage, "getItem").mockImplementation((key) => {
      return key === LLM_CONFIG_STORAGE_KEY ? raw : null;
    });
    const parseSpy = jest.spyOn(JSON, "parse");

    const first = getLLMConfig();
    const second = getLLMConfig();
    expect(first.apiKey).toBe("key-1");
    expect(second.apiKey).toBe("key-1");
    expect(parseSpy).toHaveBeenCalledTimes(1);

    // Mutate raw string behind the scenes (simulating test mock or storage update)
    raw = JSON.stringify({
      enabled: true,
      apiKey: "key-2",
      model: "default",
      applyToPlayers: ["bot2"],
    });
    const third = getLLMConfig();
    expect(third.apiKey).toBe("key-2");
    expect(third.model).toBe("default");
    expect(parseSpy).toHaveBeenCalledTimes(2);
  });

  test("saveLLMConfig invalidates cache, increments version, and notifies listeners", () => {
    const setItemSpy = jest.spyOn(global.localStorage, "setItem");
    const listener = jest.fn();
    const unsubscribe = registerLLMConfigChangeListener(listener);
    const versionBefore = getLLMConfigVersion();

    try {
      saveLLMConfig({
        ...DEFAULT_LLM_CONFIG,
        enabled: true,
        apiKey: "saved-key",
      });
      expect(setItemSpy).toHaveBeenCalledWith(
        LLM_CONFIG_STORAGE_KEY,
        expect.stringContaining("saved-key"),
      );
      expect(getLLMConfigVersion()).toBe(versionBefore + 1);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });
});
