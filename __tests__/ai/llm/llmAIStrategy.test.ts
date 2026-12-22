import * as llmAIClient from "../../../src/ai/llm/llmAIClient";
import * as llmGamePrompt from "../../../src/ai/llm/llmGamePrompt";
import {
  callLLMForDecision,
  resetConsecutiveLLMFailures,
  resetLLMStats,
  simulateLLMLatency,
  subscribeToLLMNotifications,
} from "../../../src/ai/llm/llmAIStrategy";
import { invalidateLLMConfigCache } from "../../../src/ai/llm/llmConfig";
import { Card, GamePhase, PlayerId, Rank, Suit } from "../../../src/types";
import { createGameState, givePlayerCards } from "../../helpers/gameStates";

const card = (suit: Suit, rank: Rank, deck: 0 | 1 = 0): Card =>
  Card.createCard(suit, rank, deck);

describe("LLM AI Strategy", () => {
  const TRUMP = {
    trumpRank: Rank.Two,
    trumpSuit: Suit.Spades,
    declarerId: PlayerId.Human,
  };

  beforeEach(() => {
    resetLLMStats();
    resetConsecutiveLLMFailures();
    invalidateLLMConfigCache();
  });

  afterEach(() => {
    invalidateLLMConfigCache();
    jest.restoreAllMocks();
  });

  function mockEnabledDefaultLLMConfig(setItem = jest.fn()): void {
    jest.spyOn(global.localStorage, "getItem").mockImplementation((key) =>
      key === "tractor_llm_config"
        ? JSON.stringify({
            enabled: true,
            apiKey: "test-key",
            model: "default",
            apiUrl: "https://openrouter.ai/api/v1/chat/completions",
            timeoutMs: 15000,
            applyToPlayers: [PlayerId.Bot1],
          })
        : null,
    );
    jest.spyOn(global.localStorage, "setItem").mockImplementation(setItem);
  }

  test("simulateLLMLatency skips sleep under JEST_WORKER_ID even when LLM enabled", async () => {
    mockEnabledDefaultLLMConfig();
    const start = Date.now();
    await simulateLLMLatency();
    expect(Date.now() - start).toBeLessThan(50);
  });

  test("extracts JSON object substring from surrounding prose before retrying", async () => {
    mockEnabledDefaultLLMConfig();
    const hand = [
      card(Suit.Hearts, Rank.Three, 0),
      card(Suit.Clubs, Rank.Four, 0),
    ];
    const state = givePlayerCards(
      createGameState({
        trumpInfo: TRUMP,
        gamePhase: GamePhase.Playing,
        currentPlayerIndex: 1,
      }),
      1,
      hand,
    );
    const spy = jest
      .spyOn(llmAIClient, "callOpenRouter")
      .mockResolvedValueOnce(
        'Here is my pick:\n{"reasoning":"low exit","play":["3♥"]}\nGood luck!',
      );

    const result = await callLLMForDecision(state, PlayerId.Bot1, hand, [
      hand[1],
    ]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.map((c) => c.toString())).toEqual(["3♥"]);
  });

  test("does not invoke lazy fallback closure when LLM succeeds, and invokes once on failure", async () => {
    mockEnabledDefaultLLMConfig();
    const hand = [
      card(Suit.Hearts, Rank.Three, 0),
      card(Suit.Clubs, Rank.Four, 0),
    ];
    const state = givePlayerCards(
      createGameState({
        trumpInfo: TRUMP,
        gamePhase: GamePhase.Playing,
        currentPlayerIndex: 1,
      }),
      1,
      hand,
    );
    const lazyFallbackSuccess = jest.fn(() => [hand[1]]);
    jest
      .spyOn(llmAIClient, "callOpenRouter")
      .mockResolvedValueOnce('{"reasoning":"exit","play":["3♥"]}');

    const okResult = await callLLMForDecision(
      state,
      PlayerId.Bot1,
      hand,
      lazyFallbackSuccess,
    );
    expect(okResult.map((c) => c.toString())).toEqual(["3♥"]);
    expect(lazyFallbackSuccess).not.toHaveBeenCalled();

    const lazyFallbackFail = jest.fn(() => [hand[1]]);
    jest
      .spyOn(llmAIClient, "callOpenRouter")
      .mockRejectedValueOnce(new Error("timeout"));
    const failResult = await callLLMForDecision(
      state,
      PlayerId.Bot1,
      hand,
      lazyFallbackFail,
    );
    expect(failResult.map((c) => c.toString())).toEqual(["4♣"]);
    expect(lazyFallbackFail).toHaveBeenCalledTimes(1);
  });

  test("builds user prompt once across retry loop", async () => {
    mockEnabledDefaultLLMConfig();
    const hand = [
      card(Suit.Hearts, Rank.Three, 0),
      card(Suit.Clubs, Rank.Four, 0),
    ];
    const state = givePlayerCards(
      createGameState({
        trumpInfo: TRUMP,
        gamePhase: GamePhase.Playing,
        currentPlayerIndex: 1,
      }),
      1,
      hand,
    );
    const promptSpy = jest.spyOn(llmGamePrompt, "buildLLMUserPrompt");
    jest
      .spyOn(llmAIClient, "callOpenRouter")
      .mockResolvedValueOnce('{"reasoning":"bad","play":["A♠"]}')
      .mockResolvedValueOnce('{"reasoning":"ok","play":["3♥"]}');

    const result = await callLLMForDecision(state, PlayerId.Bot1, hand, [
      hand[1],
    ]);
    expect(result.map((c) => c.toString())).toEqual(["3♥"]);
    expect(promptSpy).toHaveBeenCalledTimes(1);
  });

  test("auto-disables default model after 3 consecutive failures and resets on success", async () => {
    const setItem = jest.fn();
    mockEnabledDefaultLLMConfig(setItem);
    const hand = [
      card(Suit.Hearts, Rank.Three, 0),
      card(Suit.Clubs, Rank.Four, 0),
    ];
    const state = givePlayerCards(
      createGameState({
        trumpInfo: TRUMP,
        gamePhase: GamePhase.Playing,
        currentPlayerIndex: 1,
      }),
      1,
      hand,
    );
    const events: unknown[] = [];
    const unsubscribe = subscribeToLLMNotifications((e) => events.push(e));
    try {
      const apiSpy = jest
        .spyOn(llmAIClient, "callOpenRouter")
        .mockRejectedValueOnce(new Error("err1"))
        .mockRejectedValueOnce(new Error("err2"))
        .mockResolvedValueOnce('{"reasoning":"ok","play":["3♥"]}')
        .mockRejectedValueOnce(new Error("err3"))
        .mockRejectedValueOnce(new Error("err4"))
        .mockRejectedValueOnce(new Error("err5"));

      await callLLMForDecision(state, PlayerId.Bot1, hand, [hand[1]]);
      await callLLMForDecision(state, PlayerId.Bot1, hand, [hand[1]]);
      expect(events).toHaveLength(0);

      // Success resets counter
      await callLLMForDecision(state, PlayerId.Bot1, hand, [hand[1]]);
      expect(events).toHaveLength(0);

      await callLLMForDecision(state, PlayerId.Bot1, hand, [hand[1]]);
      await callLLMForDecision(state, PlayerId.Bot1, hand, [hand[1]]);
      expect(events).toHaveLength(0);

      // 3rd consecutive failure triggers auto-disable even on default model
      await callLLMForDecision(state, PlayerId.Bot1, hand, [hand[1]]);
      expect(apiSpy).toHaveBeenCalledTimes(6);
      expect(events).toHaveLength(1);
      expect(setItem).toHaveBeenCalledWith(
        "tractor_llm_config",
        expect.stringContaining('"enabled":false'),
      );
    } finally {
      unsubscribe();
    }
  });
});
