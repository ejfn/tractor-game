import * as llmAIClient from "../../src/ai/llm/llmAIClient";
import {
  callLLMForDecision,
  callLLMForKittySwap,
  getLLMFallbackStats,
  resetLLMStats,
} from "../../src/ai/llm/llmAIStrategy";
import { getAIKittySwapAsync } from "../../src/ai/aiLogic";
import { buildLLMKittySwapUserPrompt } from "../../src/ai/llm/llmGamePrompt";
import { buildKittySwapOptions } from "../../src/ai/llm/llmPositionDiagnosis";
import { STATIC_LLM_KITTY_SWAP_RULES } from "../../src/ai/llm/llmPromptTemplates";
import { createGameState, givePlayerCards } from "../helpers/gameStates";
import {
  Card,
  GamePhase,
  JokerType,
  PlayerId,
  Rank,
  Suit,
} from "../../src/types";

const single = (suit: Suit, rank: Rank, deck: 0 | 1 = 0) =>
  Card.createCard(suit, rank, deck);

describe("LLM Kitty Swap Phase (#448)", () => {
  const TRUMP = {
    trumpRank: Rank.Two,
    trumpSuit: Suit.Spades,
    declarerId: PlayerId.Bot1,
  };

  function build33CardHand(): Card[] {
    const hand: Card[] = [];
    // 10 Trump cards
    for (let i = 0; i < 10; i++) {
      hand.push(single(Suit.Spades, (i + 3) as unknown as Rank));
    }
    // 8 Hearts
    for (let i = 0; i < 8; i++) {
      hand.push(single(Suit.Hearts, (i + 3) as unknown as Rank));
    }
    // 8 Clubs
    for (let i = 0; i < 8; i++) {
      hand.push(single(Suit.Clubs, (i + 3) as unknown as Rank));
    }
    // 7 Diamonds
    for (let i = 0; i < 7; i++) {
      hand.push(single(Suit.Diamonds, (i + 3) as unknown as Rank));
    }
    return hand;
  }

  test("callLLMForKittySwap returns rule AI fallback when LLM is disabled", async () => {
    const hand = build33CardHand();
    const state = createGameState({
      trumpInfo: TRUMP,
      gamePhase: GamePhase.KittySwap,
      currentPlayerIndex: 1,
    });
    const withHand = givePlayerCards(state, 1, hand);

    const fallback = [
      hand[10],
      hand[11],
      hand[12],
      hand[13],
      hand[14],
      hand[15],
      hand[16],
      hand[17],
    ];

    const result = await callLLMForKittySwap(
      withHand,
      PlayerId.Bot1,
      hand,
      fallback,
    );
    expect(result).toHaveLength(8);
    expect(result).toEqual(fallback);
  });

  test("getAIKittySwapAsync returns exactly 8 cards for kitty swap", async () => {
    const hand = build33CardHand();
    const state = createGameState({
      trumpInfo: TRUMP,
      gamePhase: GamePhase.KittySwap,
      currentPlayerIndex: 1,
    });
    const withHand = givePlayerCards(state, 1, hand);

    const selected = await getAIKittySwapAsync(withHand, PlayerId.Bot1);
    expect(selected).toHaveLength(8);
  });

  test("buildLLMKittySwapUserPrompt uses KittySwap mode, standalone rules, and single JSON instruction", () => {
    const hand = build33CardHand();
    const state = givePlayerCards(
      createGameState({
        trumpInfo: TRUMP,
        gamePhase: GamePhase.KittySwap,
        currentPlayerIndex: 1,
      }),
      1,
      hand,
    );

    const prompt = buildLLMKittySwapUserPrompt(state, PlayerId.Bot1, hand);
    expect(prompt.system).toBe(STATIC_LLM_KITTY_SWAP_RULES);
    expect(prompt.user).toContain("## Kitty Swap Options");
    expect(prompt.user).not.toContain("## Lead Options");
    expect(prompt.user).not.toContain("## Recent Tricks");
    expect(prompt.user).not.toContain("## Confirmed Voids");
    expect(prompt.user.match(/Reply with JSON ONLY:/g)).toHaveLength(1);
  });

  test("buildKittySwapOptions subtracts buried trumps and excludes trump-rank cards from off-suit void counts", () => {
    // Construct a 33-card hand with 27 trumps (must bury >= 2 trumps) and 2 Hearts (including 2♥ trump-rank) + 4 Clubs.
    const heavyTrumpHand: Card[] = [
      Card.createJoker(JokerType.Big, 0),
      Card.createJoker(JokerType.Big, 1),
      Card.createJoker(JokerType.Small, 0),
      Card.createJoker(JokerType.Small, 1),
      single(Suit.Spades, Rank.Two, 0),
      single(Suit.Spades, Rank.Two, 1),
      single(Suit.Hearts, Rank.Two, 0), // Trump-rank in Hearts (must NOT count as off-suit Hearts)
      single(Suit.Clubs, Rank.Two, 0),
      single(Suit.Diamonds, Rank.Two, 0),
    ];
    // Add 18 more Spades (ranks 3..Jack in both decks) -> 27 trumps total
    const spadeRanks = [
      Rank.Three,
      Rank.Four,
      Rank.Five,
      Rank.Six,
      Rank.Seven,
      Rank.Eight,
      Rank.Nine,
      Rank.Ten,
      Rank.Jack,
    ];
    for (const r of spadeRanks) {
      heavyTrumpHand.push(single(Suit.Spades, r, 0));
      heavyTrumpHand.push(single(Suit.Spades, r, 1));
    }
    // Add 6 off-suit cards (2 Hearts + 4 Clubs) -> 33 total
    heavyTrumpHand.push(
      single(Suit.Hearts, Rank.Three, 0),
      single(Suit.Hearts, Rank.Four, 0),
      single(Suit.Clubs, Rank.Three, 0),
      single(Suit.Clubs, Rank.Four, 0),
      single(Suit.Clubs, Rank.Six, 0),
      single(Suit.Clubs, Rank.Seven, 0),
    );

    const state = givePlayerCards(
      createGameState({
        trumpInfo: TRUMP,
        gamePhase: GamePhase.KittySwap,
        currentPlayerIndex: 1,
      }),
      1,
      heavyTrumpHand,
    );

    const options = buildKittySwapOptions(state, PlayerId.Bot1, heavyTrumpHand);
    expect(options).toContain("Suit breakdown (33 cards): Trump 27");
    expect(options).toContain("Hearts 2 (0 pts, 0 pairs)");
    expect(options).toContain("buries 2 trump(s)");
    expect(options).toContain("preserves 25 trump card(s)");
    expect(options).toContain("creates void in Hearts, Clubs");
  });

  describe("LLM retry and telemetry edge cases", () => {
    beforeEach(() => {
      resetLLMStats();
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    function mockEnabledLLMConfig(): void {
      jest.spyOn(global.localStorage, "getItem").mockImplementation((key) => {
        if (key === "tractor_llm_config") {
          return JSON.stringify({
            enabled: true,
            apiKey: "test-key",
            model: "default",
            applyToPlayers: [PlayerId.Bot1],
          });
        }
        return null;
      });
    }

    test("callLLMForDecision retries with bad token hint when play contains non-string element", async () => {
      mockEnabledLLMConfig();
      const hand = [
        single(Suit.Hearts, Rank.Three, 0),
        single(Suit.Clubs, Rank.Four, 0),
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
        .mockResolvedValueOnce('{"reasoning":"bad","play":[123]}')
        .mockResolvedValueOnce('{"reasoning":"exit low","play":["3♥"]}');

      const result = await callLLMForDecision(state, PlayerId.Bot1, hand, [
        hand[1],
      ]);

      expect(spy).toHaveBeenCalledTimes(2);
      const retryMessages = spy.mock.calls[1][3];
      expect(retryMessages[1].content).toContain('"123"');
      expect(result.map((c) => c.toString())).toEqual(["3♥"]);
      const stats = getLLMFallbackStats();
      expect(stats.apiErrorFallbacks).toBe(0);
      expect(stats.invalidCardRetries).toBe(1);
    });

    test("callLLMForKittySwap does not double-count invalidCardFallbacks on API error", async () => {
      mockEnabledLLMConfig();
      const hand = build33CardHand();
      const state = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP,
          gamePhase: GamePhase.KittySwap,
          currentPlayerIndex: 1,
        }),
        1,
        hand,
      );
      const fallback = hand.slice(10, 18);

      jest
        .spyOn(llmAIClient, "callOpenRouter")
        .mockRejectedValueOnce(new Error("network timeout"));

      const result = await callLLMForKittySwap(
        state,
        PlayerId.Bot1,
        hand,
        fallback,
      );
      expect(result).toEqual(fallback);
      const stats = getLLMFallbackStats();
      expect(stats.apiErrorFallbacks).toBe(1);
      expect(stats.invalidCardFallbacks).toBe(0);
    });
  });
});
