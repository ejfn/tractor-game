import { createGameContext } from "../../../src/ai/aiGameContext";
import { selectFollowingPlayAsync } from "../../../src/ai/following/followingStrategy";
import * as llmAIClient from "../../../src/ai/llm/llmAIClient";
import {
  Card,
  GamePhase,
  JokerType,
  PlayerId,
  Rank,
  Suit,
  TrumpInfo,
} from "../../../src/types";
import { createGameState, givePlayerCards } from "../../helpers/gameStates";
import { createTrick } from "../../helpers/tricks";

const card = (suit: Suit, rank: Rank, deck: 0 | 1 = 0): Card =>
  Card.createCard(suit, rank, deck);

const TRUMP: TrumpInfo = {
  trumpRank: Rank.Two,
  trumpSuit: Suit.Spades,
  declarerId: PlayerId.Human,
};

describe("Following Adaptive Shortcuts", () => {
  beforeEach(() => {
    jest.spyOn(global.localStorage, "getItem").mockImplementation((key) =>
      key === "tractor_llm_config"
        ? JSON.stringify({
            enabled: true,
            apiKey: "test-key",
            model: "default",
            applyToPlayers: [PlayerId.Bot1],
          })
        : null,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("shortcuts when multiple valid combos are identical card multisets", async () => {
    const llmSpy = jest.spyOn(llmAIClient, "callOpenRouter");
    const hand = [
      card(Suit.Hearts, Rank.Seven, 0),
      card(Suit.Hearts, Rank.Seven, 1),
      card(Suit.Clubs, Rank.Four, 0),
    ];
    const state = givePlayerCards(
      createGameState({
        trumpInfo: TRUMP,
        gamePhase: GamePhase.Playing,
        currentPlayerIndex: 1,
        currentTrick: createTrick(
          PlayerId.Human,
          [card(Suit.Hearts, Rank.Ace, 0)],
          [],
          0,
          PlayerId.Human,
        ),
      }),
      1,
      hand,
    );
    const context = createGameContext(state, PlayerId.Bot1);
    const play = await selectFollowingPlayAsync(
      context,
      TRUMP,
      state,
      PlayerId.Bot1,
    );

    expect(play).toHaveLength(1);
    expect(play[0].rank).toBe(Rank.Seven);
    expect(llmSpy).not.toHaveBeenCalled();
  });

  test("shortcuts when all valid combos are interchangeable 0-pt non-boss losers", async () => {
    const llmSpy = jest.spyOn(llmAIClient, "callOpenRouter");
    const hand = [
      card(Suit.Hearts, Rank.Three, 0),
      card(Suit.Hearts, Rank.Four, 0),
      card(Suit.Hearts, Rank.Six, 0),
      card(Suit.Clubs, Rank.Four, 0),
    ];
    const state = givePlayerCards(
      createGameState({
        trumpInfo: TRUMP,
        gamePhase: GamePhase.Playing,
        currentPlayerIndex: 1,
        currentTrick: createTrick(
          PlayerId.Human,
          [card(Suit.Hearts, Rank.Ace, 0)],
          [],
          0,
          PlayerId.Human,
        ),
      }),
      1,
      hand,
    );
    const context = createGameContext(state, PlayerId.Bot1);
    const play = await selectFollowingPlayAsync(
      context,
      TRUMP,
      state,
      PlayerId.Bot1,
    );

    expect(play).toHaveLength(1);
    expect(play[0].suit).toBe(Suit.Hearts);
    expect(play[0].points).toBe(0);
    expect(llmSpy).not.toHaveBeenCalled();
  });

  test("does not shortcut when a loser is a point card or scarce trump", async () => {
    const llmSpy = jest
      .spyOn(llmAIClient, "callOpenRouter")
      .mockResolvedValue('{"reasoning":"dump low","play":["3♥"]}');
    const hand = [
      card(Suit.Hearts, Rank.Three, 0),
      card(Suit.Hearts, Rank.Ten, 0),
      card(Suit.Clubs, Rank.Four, 0),
    ];
    const state = givePlayerCards(
      createGameState({
        trumpInfo: TRUMP,
        gamePhase: GamePhase.Playing,
        currentPlayerIndex: 1,
        currentTrick: createTrick(
          PlayerId.Human,
          [card(Suit.Hearts, Rank.Ace, 0)],
          [],
          0,
          PlayerId.Human,
        ),
      }),
      1,
      hand,
    );
    const context = createGameContext(state, PlayerId.Bot1);
    await selectFollowingPlayAsync(context, TRUMP, state, PlayerId.Bot1);
    expect(llmSpy).toHaveBeenCalledTimes(1);

    llmSpy.mockClear();
    llmSpy.mockResolvedValueOnce('{"reasoning":"save SJ","play":["4♠"]}');
    const trumpHand = [
      card(Suit.Spades, Rank.Four, 0),
      Card.createJoker(JokerType.Small, 0),
      card(Suit.Clubs, Rank.Four, 0),
    ];
    const trumpState = givePlayerCards(
      createGameState({
        trumpInfo: TRUMP,
        gamePhase: GamePhase.Playing,
        currentPlayerIndex: 1,
        currentTrick: createTrick(
          PlayerId.Human,
          [Card.createJoker(JokerType.Big, 0)],
          [],
          0,
          PlayerId.Human,
        ),
      }),
      1,
      trumpHand,
    );
    const trumpContext = createGameContext(trumpState, PlayerId.Bot1);
    await selectFollowingPlayAsync(
      trumpContext,
      TRUMP,
      trumpState,
      PlayerId.Bot1,
    );
    expect(llmSpy).toHaveBeenCalledTimes(1);
  });

  test("shortcuts enough_remaining when forced pairs fill the entire required length", async () => {
    const llmSpy = jest.spyOn(llmAIClient, "callOpenRouter");
    const hand = [
      card(Suit.Hearts, Rank.Three, 0),
      card(Suit.Hearts, Rank.Three, 1),
      card(Suit.Hearts, Rank.Seven, 0),
      card(Suit.Hearts, Rank.Seven, 1),
      card(Suit.Clubs, Rank.Four, 0),
    ];
    const state = givePlayerCards(
      createGameState({
        trumpInfo: TRUMP,
        gamePhase: GamePhase.Playing,
        currentPlayerIndex: 1,
        currentTrick: createTrick(
          PlayerId.Human,
          [
            card(Suit.Hearts, Rank.Nine, 0),
            card(Suit.Hearts, Rank.Nine, 1),
            card(Suit.Hearts, Rank.Ten, 0),
            card(Suit.Hearts, Rank.Ten, 1),
          ],
          [],
          20,
          PlayerId.Human,
        ),
      }),
      1,
      hand,
    );
    const context = createGameContext(state, PlayerId.Bot1);
    const play = await selectFollowingPlayAsync(
      context,
      TRUMP,
      state,
      PlayerId.Bot1,
    );

    expect(play).toHaveLength(4);
    expect(play.every((c) => c.suit === Suit.Hearts)).toBe(true);
    expect(llmSpy).not.toHaveBeenCalled();
  });
});
