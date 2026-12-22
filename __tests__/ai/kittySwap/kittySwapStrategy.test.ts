import { getAIKittySwap } from "../../../src/ai/aiLogic";
import { selectAIKittySwapCards } from "../../../src/ai/kittySwap/kittySwapStrategy";
import {
  Card,
  GamePhase,
  JokerType,
  PlayerId,
  Rank,
  Suit,
} from "../../../src/types";
import { initializeGame } from "../../../src/utils/gameInitialization";
import { getPlayerById } from "../../helpers/gameStates";

describe("AI Kitty Swap Strategy — Void Packing & Protection Tiers", () => {
  test("picks true 4+4=8 voids over disposable-only subset", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.KittySwap;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
    const bot1 = getPlayerById(state, PlayerId.Bot1);
    bot1.hand = [
      Card.createCard(Suit.Hearts, Rank.Ace, 0),
      Card.createCard(Suit.Hearts, Rank.King, 0),
      Card.createCard(Suit.Hearts, Rank.Queen, 0),
      Card.createCard(Suit.Hearts, Rank.Queen, 1),
      Card.createCard(Suit.Hearts, Rank.Jack, 0),
      Card.createCard(Suit.Hearts, Rank.Jack, 1),
      Card.createCard(Suit.Hearts, Rank.Three, 0),
      Card.createCard(Suit.Clubs, Rank.Three, 0),
      Card.createCard(Suit.Clubs, Rank.Four, 0),
      Card.createCard(Suit.Clubs, Rank.Six, 0),
      Card.createCard(Suit.Clubs, Rank.Seven, 0),
      Card.createCard(Suit.Diamonds, Rank.Three, 0),
      Card.createCard(Suit.Diamonds, Rank.Four, 0),
      Card.createCard(Suit.Diamonds, Rank.Six, 0),
      Card.createCard(Suit.Diamonds, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Three, 0),
      Card.createCard(Suit.Spades, Rank.Three, 1),
      Card.createCard(Suit.Spades, Rank.Four, 0),
      Card.createCard(Suit.Spades, Rank.Four, 1),
      Card.createCard(Suit.Spades, Rank.Five, 0),
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Eight, 0),
      Card.createCard(Suit.Spades, Rank.Nine, 0),
      Card.createCard(Suit.Spades, Rank.Ten, 0),
      Card.createCard(Suit.Spades, Rank.Jack, 0),
      Card.createCard(Suit.Spades, Rank.Queen, 0),
      Card.createCard(Suit.Spades, Rank.King, 0),
      Card.createCard(Suit.Spades, Rank.Ace, 0),
      Card.createCard(Suit.Spades, Rank.Two, 0),
      Card.createCard(Suit.Hearts, Rank.Two, 0),
      Card.createJoker(JokerType.Small, 0),
      Card.createJoker(JokerType.Big, 0),
    ];
    const selected = selectAIKittySwapCards(state, PlayerId.Bot1);
    expect(selected).toHaveLength(8);
    expect(
      selected.every((c) => c.suit === Suit.Clubs || c.suit === Suit.Diamonds),
    ).toBe(true);
  });

  test("getAIKittySwap rejects duplicate card IDs in selection", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.KittySwap;
    const bot1 = getPlayerById(state, PlayerId.Bot1);
    bot1.hand = Array.from({ length: 33 }, (_, i) =>
      Card.createCard(Suit.Hearts, Rank.Three, i % 2 === 0 ? 0 : 1),
    );
    expect(() => getAIKittySwap(state, PlayerId.Bot1)).toThrow(
      /duplicate card IDs/,
    );
  });

  test("selectFromExclusions preserves trump-rank, boss Ace, and tractor ahead of low non-boss pairs", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.KittySwap;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
    const bot1 = getPlayerById(state, PlayerId.Bot1);
    const lowPair1 = Card.createCard(Suit.Clubs, Rank.Five, 0);
    const lowPair2 = Card.createCard(Suit.Clubs, Rank.Five, 1);
    const nonTrumpTractor = [
      Card.createCard(Suit.Hearts, Rank.Six, 0),
      Card.createCard(Suit.Hearts, Rank.Six, 1),
      Card.createCard(Suit.Hearts, Rank.Seven, 0),
      Card.createCard(Suit.Hearts, Rank.Seven, 1),
    ];
    const bossAce = Card.createCard(Suit.Diamonds, Rank.Ace, 0);
    const trumpRankCard = Card.createCard(Suit.Hearts, Rank.Two, 0);
    bot1.hand = [
      lowPair1,
      lowPair2,
      ...nonTrumpTractor,
      bossAce,
      trumpRankCard,
      Card.createCard(Suit.Diamonds, Rank.Eight, 0),
      Card.createCard(Suit.Diamonds, Rank.Eight, 1),
      Card.createCard(Suit.Clubs, Rank.Ten, 0),
      Card.createCard(Suit.Clubs, Rank.Ten, 1),
      Card.createCard(Suit.Clubs, Rank.Jack, 0),
      Card.createCard(Suit.Clubs, Rank.Jack, 1),
      Card.createCard(Suit.Clubs, Rank.Queen, 0),
      Card.createCard(Suit.Clubs, Rank.Queen, 1),
      Card.createCard(Suit.Clubs, Rank.King, 0),
      Card.createCard(Suit.Clubs, Rank.Ace, 0),
      Card.createCard(Suit.Spades, Rank.Three, 0),
      Card.createCard(Suit.Spades, Rank.Four, 0),
      Card.createCard(Suit.Spades, Rank.Five, 0),
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Eight, 0),
      Card.createCard(Suit.Spades, Rank.Nine, 0),
      Card.createCard(Suit.Spades, Rank.Ten, 0),
      Card.createCard(Suit.Spades, Rank.Jack, 0),
      Card.createCard(Suit.Spades, Rank.Queen, 0),
      Card.createCard(Suit.Spades, Rank.King, 0),
      Card.createCard(Suit.Spades, Rank.Ace, 0),
      Card.createCard(Suit.Spades, Rank.Two, 0),
      Card.createJoker(JokerType.Small, 0),
      Card.createJoker(JokerType.Big, 0),
    ];
    expect(bot1.hand).toHaveLength(33);
    const selected = selectAIKittySwapCards(state, PlayerId.Bot1);
    const selectedIds = new Set(selected.map((c) => c.id));
    expect(selectedIds.has(lowPair1.id)).toBe(true);
    expect(selectedIds.has(lowPair2.id)).toBe(true);
    expect(selectedIds.has(trumpRankCard.id)).toBe(false);
    expect(selectedIds.has(bossAce.id)).toBe(false);
    expect(nonTrumpTractor.every((c) => !selectedIds.has(c.id))).toBe(true);
  });

  test("trumpRank === Ace protects King as suit boss instead of Ace", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.KittySwap;
    state.trumpInfo = { trumpRank: Rank.Ace, trumpSuit: Suit.Spades };
    const bot1 = getPlayerById(state, PlayerId.Bot1);
    const kingClubs = Card.createCard(Suit.Clubs, Rank.King, 0);
    const kingDiamonds = Card.createCard(Suit.Diamonds, Rank.King, 0);
    bot1.hand = [
      kingClubs,
      kingDiamonds,
      Card.createCard(Suit.Clubs, Rank.Three, 0),
      Card.createCard(Suit.Clubs, Rank.Four, 0),
      Card.createCard(Suit.Clubs, Rank.Five, 0),
      Card.createCard(Suit.Clubs, Rank.Six, 0),
      Card.createCard(Suit.Clubs, Rank.Seven, 0),
      Card.createCard(Suit.Diamonds, Rank.Three, 0),
      Card.createCard(Suit.Diamonds, Rank.Four, 0),
      Card.createCard(Suit.Diamonds, Rank.Five, 0),
      Card.createCard(Suit.Diamonds, Rank.Six, 0),
      Card.createCard(Suit.Diamonds, Rank.Seven, 0),
      Card.createCard(Suit.Hearts, Rank.Three, 0),
      Card.createCard(Suit.Hearts, Rank.Four, 0),
      Card.createCard(Suit.Hearts, Rank.Six, 0),
      Card.createCard(Suit.Hearts, Rank.Seven, 0),
      Card.createCard(Suit.Hearts, Rank.Eight, 0),
      Card.createCard(Suit.Hearts, Rank.Nine, 0),
      Card.createCard(Suit.Hearts, Rank.Ten, 0),
      Card.createCard(Suit.Hearts, Rank.Jack, 0),
      Card.createCard(Suit.Hearts, Rank.Queen, 0),
      Card.createCard(Suit.Spades, Rank.Three, 0),
      Card.createCard(Suit.Spades, Rank.Four, 0),
      Card.createCard(Suit.Spades, Rank.Five, 0),
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Eight, 0),
      Card.createCard(Suit.Spades, Rank.Nine, 0),
      Card.createCard(Suit.Spades, Rank.Ten, 0),
      Card.createCard(Suit.Spades, Rank.Jack, 0),
      Card.createCard(Suit.Spades, Rank.Queen, 0),
      Card.createCard(Suit.Spades, Rank.King, 0),
      Card.createCard(Suit.Spades, Rank.Ace, 0),
    ];
    const selected = selectAIKittySwapCards(state, PlayerId.Bot1);
    const selectedIds = new Set(selected.map((c) => c.id));
    expect(selectedIds.has(kingClubs.id)).toBe(false);
    expect(selectedIds.has(kingDiamonds.id)).toBe(false);
  });
});
