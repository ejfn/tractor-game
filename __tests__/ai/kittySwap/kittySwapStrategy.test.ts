import { getAIKittySwap } from "../../../src/ai/aiLogic";
import {
  evaluateTrumpQuality,
  selectAIKittySwapCards,
} from "../../../src/ai/kittySwap/kittySwapStrategy";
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

  test("evaluateTrumpQuality requires top-end control and caps low tractor bonuses", () => {
    const trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };

    const normalLowTractorHand = [
      Card.createCard(Suit.Spades, Rank.Three, 0),
      Card.createCard(Suit.Spades, Rank.Three, 1),
      Card.createCard(Suit.Spades, Rank.Four, 0),
      Card.createCard(Suit.Spades, Rank.Four, 1),
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Eight, 0),
      Card.createCard(Suit.Spades, Rank.Nine, 0),
      Card.createCard(Suit.Spades, Rank.Jack, 0),
      Card.createCard(Suit.Spades, Rank.Queen, 0),
      Card.createCard(Suit.Spades, Rank.King, 0),
      Card.createCard(Suit.Spades, Rank.Ace, 0),
      Card.createCard(Suit.Hearts, Rank.Two, 0),
      Card.createCard(Suit.Diamonds, Rank.Two, 0),
    ];
    expect(evaluateTrumpQuality(normalLowTractorHand, trumpInfo)).toBe(
      "normal",
    );

    const strongHand = [
      Card.createJoker(JokerType.Big, 0),
      Card.createJoker(JokerType.Small, 0),
      Card.createCard(Suit.Spades, Rank.Two, 0),
      Card.createCard(Suit.Spades, Rank.Three, 0),
      Card.createCard(Suit.Spades, Rank.Four, 0),
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Eight, 0),
      Card.createCard(Suit.Spades, Rank.Nine, 0),
      Card.createCard(Suit.Spades, Rank.Jack, 0),
      Card.createCard(Suit.Spades, Rank.Queen, 0),
      Card.createCard(Suit.Spades, Rank.King, 0),
    ];
    expect(evaluateTrumpQuality(strongHand, trumpInfo)).toBe("strong");

    const veryStrongHand = [
      Card.createJoker(JokerType.Big, 0),
      Card.createJoker(JokerType.Small, 0),
      Card.createCard(Suit.Spades, Rank.Two, 0),
      Card.createCard(Suit.Spades, Rank.Two, 1),
      Card.createCard(Suit.Spades, Rank.Three, 0),
      Card.createCard(Suit.Spades, Rank.Three, 1),
      Card.createCard(Suit.Spades, Rank.Four, 0),
      Card.createCard(Suit.Spades, Rank.Four, 1),
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Eight, 0),
      Card.createCard(Suit.Spades, Rank.Nine, 0),
      Card.createCard(Suit.Spades, Rank.Jack, 0),
      Card.createCard(Suit.Spades, Rank.Queen, 0),
      Card.createCard(Suit.Spades, Rank.King, 0),
    ];
    expect(evaluateTrumpQuality(veryStrongHand, trumpInfo)).toBe("very_strong");
  });

  test("normal trump avoids burying 20-pt short suit while voiding 5-pt short suit", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.KittySwap;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
    const bot1 = getPlayerById(state, PlayerId.Bot1);
    const clubKing = Card.createCard(Suit.Clubs, Rank.King, 0);
    const clubTen = Card.createCard(Suit.Clubs, Rank.Ten, 0);
    const diamondFive = Card.createCard(Suit.Diamonds, Rank.Five, 0);
    const diamondThree = Card.createCard(Suit.Diamonds, Rank.Three, 0);
    const diamondFour = Card.createCard(Suit.Diamonds, Rank.Four, 0);
    bot1.hand = [
      // 15 trumps with zero top control => "normal"
      Card.createCard(Suit.Spades, Rank.Three, 0),
      Card.createCard(Suit.Spades, Rank.Three, 1),
      Card.createCard(Suit.Spades, Rank.Four, 0),
      Card.createCard(Suit.Spades, Rank.Four, 1),
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Eight, 0),
      Card.createCard(Suit.Spades, Rank.Nine, 0),
      Card.createCard(Suit.Spades, Rank.Ten, 0),
      Card.createCard(Suit.Spades, Rank.Jack, 0),
      Card.createCard(Suit.Spades, Rank.Queen, 0),
      Card.createCard(Suit.Spades, Rank.King, 0),
      Card.createCard(Suit.Spades, Rank.Ace, 0),
      Card.createCard(Suit.Spades, Rank.Six, 1),
      Card.createCard(Suit.Spades, Rank.Seven, 1),
      // 12 Hearts (long suit, 7 disposable 0-pt cards, no accidental tractor)
      Card.createCard(Suit.Hearts, Rank.Ace, 0),
      Card.createCard(Suit.Hearts, Rank.Queen, 0),
      Card.createCard(Suit.Hearts, Rank.Queen, 1),
      Card.createCard(Suit.Hearts, Rank.Jack, 0),
      Card.createCard(Suit.Hearts, Rank.Jack, 1),
      Card.createCard(Suit.Hearts, Rank.Nine, 0),
      Card.createCard(Suit.Hearts, Rank.Eight, 0),
      Card.createCard(Suit.Hearts, Rank.Seven, 0),
      Card.createCard(Suit.Hearts, Rank.Six, 0),
      Card.createCard(Suit.Hearts, Rank.Four, 0),
      Card.createCard(Suit.Hearts, Rank.Three, 0),
      Card.createCard(Suit.Hearts, Rank.Three, 1),
      // 3 Clubs (20 pts) - must NOT be voided
      clubKing,
      clubTen,
      Card.createCard(Suit.Clubs, Rank.Three, 0),
      // 3 Diamonds (5 pts) - safe to void
      diamondFive,
      diamondThree,
      diamondFour,
    ];
    expect(bot1.hand).toHaveLength(33);
    expect(evaluateTrumpQuality(bot1.hand, state.trumpInfo)).toBe("normal");
    const selected = selectAIKittySwapCards(state, PlayerId.Bot1);
    const selectedIds = new Set(selected.map((c) => c.id));
    expect(selected).toHaveLength(8);
    expect(selectedIds.has(clubKing.id)).toBe(false);
    expect(selectedIds.has(clubTen.id)).toBe(false);
    expect(selectedIds.has(diamondFive.id)).toBe(true);
    expect(selectedIds.has(diamondThree.id)).toBe(true);
    expect(selectedIds.has(diamondFour.id)).toBe(true);
    expect(selected.reduce((sum, c) => sum + c.points, 0)).toBe(5);
  });

  test("very_strong trump caps bare 10/K filler burial at 20 pts", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.KittySwap;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
    const bot1 = getPlayerById(state, PlayerId.Bot1);
    bot1.hand = [
      // 15 trumps => "very_strong"
      Card.createJoker(JokerType.Big, 0),
      Card.createJoker(JokerType.Small, 0),
      Card.createCard(Suit.Spades, Rank.Two, 0),
      Card.createCard(Suit.Spades, Rank.Two, 1),
      Card.createCard(Suit.Spades, Rank.Three, 0),
      Card.createCard(Suit.Spades, Rank.Three, 1),
      Card.createCard(Suit.Spades, Rank.Four, 0),
      Card.createCard(Suit.Spades, Rank.Four, 1),
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Eight, 0),
      Card.createCard(Suit.Spades, Rank.Nine, 0),
      Card.createCard(Suit.Spades, Rank.Jack, 0),
      Card.createCard(Suit.Spades, Rank.Queen, 0),
      Card.createCard(Suit.Spades, Rank.King, 0),
      // 9 Hearts (not voidable) with bare 10 and K
      Card.createCard(Suit.Hearts, Rank.Ace, 0),
      Card.createCard(Suit.Hearts, Rank.King, 0),
      Card.createCard(Suit.Hearts, Rank.Ten, 0),
      Card.createCard(Suit.Hearts, Rank.Nine, 0),
      Card.createCard(Suit.Hearts, Rank.Eight, 0),
      Card.createCard(Suit.Hearts, Rank.Seven, 0),
      Card.createCard(Suit.Hearts, Rank.Six, 0),
      Card.createCard(Suit.Hearts, Rank.Four, 0),
      Card.createCard(Suit.Hearts, Rank.Three, 0),
      // 9 Clubs (not voidable) with bare 10 and K
      Card.createCard(Suit.Clubs, Rank.Ace, 0),
      Card.createCard(Suit.Clubs, Rank.King, 0),
      Card.createCard(Suit.Clubs, Rank.Ten, 0),
      Card.createCard(Suit.Clubs, Rank.Nine, 0),
      Card.createCard(Suit.Clubs, Rank.Eight, 0),
      Card.createCard(Suit.Clubs, Rank.Seven, 0),
      Card.createCard(Suit.Clubs, Rank.Six, 0),
      Card.createCard(Suit.Clubs, Rank.Four, 0),
      Card.createCard(Suit.Clubs, Rank.Three, 0),
    ];
    expect(bot1.hand).toHaveLength(33);
    expect(evaluateTrumpQuality(bot1.hand, state.trumpInfo)).toBe(
      "very_strong",
    );
    const selected = selectAIKittySwapCards(state, PlayerId.Bot1);
    expect(selected).toHaveLength(8);
    expect(selected.reduce((sum, c) => sum + c.points, 0)).toBeLessThanOrEqual(
      20,
    );
  });

  test("strong trump voids a 10-pt short suit but refuses a 25-pt short suit", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.KittySwap;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
    const bot1 = getPlayerById(state, PlayerId.Bot1);
    const clubTen = Card.createCard(Suit.Clubs, Rank.Ten, 0);
    const clubThree = Card.createCard(Suit.Clubs, Rank.Three, 0);
    const clubFour = Card.createCard(Suit.Clubs, Rank.Four, 0);
    const diamondKing = Card.createCard(Suit.Diamonds, Rank.King, 0);
    const diamondTen = Card.createCard(Suit.Diamonds, Rank.Ten, 0);
    const diamondFive = Card.createCard(Suit.Diamonds, Rank.Five, 0);
    bot1.hand = [
      // 12 trumps with BJ, SJ, 2♠ => "strong"
      Card.createJoker(JokerType.Big, 0),
      Card.createJoker(JokerType.Small, 0),
      Card.createCard(Suit.Spades, Rank.Two, 0),
      Card.createCard(Suit.Spades, Rank.Three, 0),
      Card.createCard(Suit.Spades, Rank.Four, 0),
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Eight, 0),
      Card.createCard(Suit.Spades, Rank.Nine, 0),
      Card.createCard(Suit.Spades, Rank.Jack, 0),
      Card.createCard(Suit.Spades, Rank.Queen, 0),
      Card.createCard(Suit.Spades, Rank.King, 0),
      // 15 Hearts (long suit, 7 disposable 0-pt cards, no accidental tractor)
      Card.createCard(Suit.Hearts, Rank.Ace, 0),
      Card.createCard(Suit.Hearts, Rank.Ace, 1),
      Card.createCard(Suit.Hearts, Rank.King, 0),
      Card.createCard(Suit.Hearts, Rank.King, 1),
      Card.createCard(Suit.Hearts, Rank.Queen, 0),
      Card.createCard(Suit.Hearts, Rank.Queen, 1),
      Card.createCard(Suit.Hearts, Rank.Jack, 0),
      Card.createCard(Suit.Hearts, Rank.Jack, 1),
      Card.createCard(Suit.Hearts, Rank.Nine, 0),
      Card.createCard(Suit.Hearts, Rank.Eight, 0),
      Card.createCard(Suit.Hearts, Rank.Seven, 0),
      Card.createCard(Suit.Hearts, Rank.Six, 0),
      Card.createCard(Suit.Hearts, Rank.Four, 0),
      Card.createCard(Suit.Hearts, Rank.Three, 0),
      Card.createCard(Suit.Hearts, Rank.Three, 1),
      // 3 Clubs (10 pts) - worth voiding with strong trump
      clubTen,
      clubThree,
      clubFour,
      // 3 Diamonds (25 pts) - too risky to void
      diamondKing,
      diamondTen,
      diamondFive,
    ];
    expect(bot1.hand).toHaveLength(33);
    expect(evaluateTrumpQuality(bot1.hand, state.trumpInfo)).toBe("strong");
    const selected = selectAIKittySwapCards(state, PlayerId.Bot1);
    const selectedIds = new Set(selected.map((c) => c.id));
    expect(selected).toHaveLength(8);
    expect(selectedIds.has(clubTen.id)).toBe(true);
    expect(selectedIds.has(clubThree.id)).toBe(true);
    expect(selectedIds.has(clubFour.id)).toBe(true);
    expect(selectedIds.has(diamondKing.id)).toBe(false);
    expect(selectedIds.has(diamondTen.id)).toBe(false);
    expect(selectedIds.has(diamondFive.id)).toBe(false);
  });

  test("No-Trump rounds avoid burying points to chase a side-suit void", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.KittySwap;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.None };
    const bot1 = getPlayerById(state, PlayerId.Bot1);
    const clubTen = Card.createCard(Suit.Clubs, Rank.Ten, 0);
    bot1.hand = [
      // 3 trumps => "normal"
      Card.createJoker(JokerType.Big, 0),
      Card.createCard(Suit.Spades, Rank.Two, 0),
      Card.createCard(Suit.Hearts, Rank.Two, 0),
      // 3 Clubs (10 pts) - should NOT be voided in No-Trump
      clubTen,
      Card.createCard(Suit.Clubs, Rank.Three, 0),
      Card.createCard(Suit.Clubs, Rank.Four, 0),
      // 13 Hearts
      Card.createCard(Suit.Hearts, Rank.Ace, 0),
      Card.createCard(Suit.Hearts, Rank.Queen, 0),
      Card.createCard(Suit.Hearts, Rank.Queen, 1),
      Card.createCard(Suit.Hearts, Rank.Jack, 0),
      Card.createCard(Suit.Hearts, Rank.Jack, 1),
      Card.createCard(Suit.Hearts, Rank.Nine, 0),
      Card.createCard(Suit.Hearts, Rank.Nine, 1),
      Card.createCard(Suit.Hearts, Rank.Eight, 0),
      Card.createCard(Suit.Hearts, Rank.Seven, 0),
      Card.createCard(Suit.Hearts, Rank.Six, 0),
      Card.createCard(Suit.Hearts, Rank.Four, 0),
      Card.createCard(Suit.Hearts, Rank.Three, 0),
      Card.createCard(Suit.Hearts, Rank.Three, 1),
      // 14 Diamonds
      Card.createCard(Suit.Diamonds, Rank.Ace, 0),
      Card.createCard(Suit.Diamonds, Rank.Queen, 0),
      Card.createCard(Suit.Diamonds, Rank.Queen, 1),
      Card.createCard(Suit.Diamonds, Rank.Jack, 0),
      Card.createCard(Suit.Diamonds, Rank.Jack, 1),
      Card.createCard(Suit.Diamonds, Rank.Nine, 0),
      Card.createCard(Suit.Diamonds, Rank.Nine, 1),
      Card.createCard(Suit.Diamonds, Rank.Eight, 0),
      Card.createCard(Suit.Diamonds, Rank.Seven, 0),
      Card.createCard(Suit.Diamonds, Rank.Six, 0),
      Card.createCard(Suit.Diamonds, Rank.Four, 0),
      Card.createCard(Suit.Diamonds, Rank.Four, 1),
      Card.createCard(Suit.Diamonds, Rank.Three, 0),
      Card.createCard(Suit.Diamonds, Rank.Three, 1),
    ];
    expect(bot1.hand).toHaveLength(33);
    expect(evaluateTrumpQuality(bot1.hand, state.trumpInfo)).toBe("normal");
    const selected = selectAIKittySwapCards(state, PlayerId.Bot1);
    const selectedIds = new Set(selected.map((c) => c.id));
    expect(selected).toHaveLength(8);
    expect(selectedIds.has(clubTen.id)).toBe(false);
    expect(selected.reduce((sum, c) => sum + c.points, 0)).toBe(0);
  });

  test("selectFromExclusions prefers 0-pt pairs and weak 0-pt trumps over 10-10/K-K pairs in normal trump", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.KittySwap;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
    const bot1 = getPlayerById(state, PlayerId.Bot1);
    const zeroPtPair = [
      Card.createCard(Suit.Diamonds, Rank.Eight, 0),
      Card.createCard(Suit.Diamonds, Rank.Eight, 1),
    ];
    const highPtPairs = [
      Card.createCard(Suit.Clubs, Rank.Ten, 0),
      Card.createCard(Suit.Clubs, Rank.Ten, 1),
      Card.createCard(Suit.Clubs, Rank.King, 0),
      Card.createCard(Suit.Clubs, Rank.King, 1),
      Card.createCard(Suit.Hearts, Rank.Ten, 0),
      Card.createCard(Suit.Hearts, Rank.Ten, 1),
      Card.createCard(Suit.Hearts, Rank.King, 0),
      Card.createCard(Suit.Hearts, Rank.King, 1),
    ];
    const weakTrumps = [
      Card.createCard(Suit.Spades, Rank.Three, 0),
      Card.createCard(Suit.Spades, Rank.Four, 0),
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Eight, 0),
      Card.createCard(Suit.Spades, Rank.Nine, 0),
    ];
    bot1.hand = [
      ...zeroPtPair,
      ...highPtPairs,
      ...weakTrumps,
      Card.createCard(Suit.Spades, Rank.Jack, 0),
      Card.createCard(Suit.Spades, Rank.Queen, 0),
      Card.createCard(Suit.Spades, Rank.King, 0),
      Card.createCard(Suit.Spades, Rank.Ace, 0),
      Card.createCard(Suit.Spades, Rank.Jack, 1),
      Card.createCard(Suit.Spades, Rank.Queen, 1),
      Card.createCard(Suit.Clubs, Rank.Ace, 0),
      Card.createCard(Suit.Hearts, Rank.Ace, 0),
      Card.createCard(Suit.Diamonds, Rank.Ace, 0),
      Card.createCard(Suit.Hearts, Rank.Six, 0),
      Card.createCard(Suit.Hearts, Rank.Six, 1),
      Card.createCard(Suit.Hearts, Rank.Seven, 0),
      Card.createCard(Suit.Hearts, Rank.Seven, 1),
      Card.createCard(Suit.Clubs, Rank.Six, 0),
      Card.createCard(Suit.Clubs, Rank.Six, 1),
      Card.createCard(Suit.Clubs, Rank.Seven, 0),
      Card.createCard(Suit.Clubs, Rank.Seven, 1),
    ];
    expect(bot1.hand).toHaveLength(33);
    expect(evaluateTrumpQuality(bot1.hand, state.trumpInfo)).toBe("normal");
    const selected = selectAIKittySwapCards(state, PlayerId.Bot1);
    const selectedIds = new Set(selected.map((c) => c.id));
    expect(selected).toHaveLength(8);
    expect(zeroPtPair.every((c) => selectedIds.has(c.id))).toBe(true);
    expect(weakTrumps.every((c) => selectedIds.has(c.id))).toBe(true);
    expect(highPtPairs.every((c) => !selectedIds.has(c.id))).toBe(true);
  });

  test("thin trump (<= 8 trumps) avoids burying a 10-pt short suit for a void", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.KittySwap;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
    const bot1 = getPlayerById(state, PlayerId.Bot1);
    const clubTen = Card.createCard(Suit.Clubs, Rank.Ten, 0);
    bot1.hand = [
      // 8 trumps with zero top control => thin trump, "normal"
      Card.createCard(Suit.Spades, Rank.Three, 0),
      Card.createCard(Suit.Spades, Rank.Four, 0),
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Eight, 0),
      Card.createCard(Suit.Spades, Rank.Nine, 0),
      Card.createCard(Suit.Spades, Rank.Jack, 0),
      Card.createCard(Suit.Spades, Rank.Queen, 0),
      // 3 Clubs (10 pts) - must NOT be voided with thin trump
      clubTen,
      Card.createCard(Suit.Clubs, Rank.Three, 0),
      Card.createCard(Suit.Clubs, Rank.Four, 0),
      // 11 Hearts (non-voidable, 6 disposable 0-pt cards, no accidental tractor)
      Card.createCard(Suit.Hearts, Rank.Ace, 0),
      Card.createCard(Suit.Hearts, Rank.Queen, 0),
      Card.createCard(Suit.Hearts, Rank.Queen, 1),
      Card.createCard(Suit.Hearts, Rank.Jack, 0),
      Card.createCard(Suit.Hearts, Rank.Jack, 1),
      Card.createCard(Suit.Hearts, Rank.Nine, 0),
      Card.createCard(Suit.Hearts, Rank.Eight, 0),
      Card.createCard(Suit.Hearts, Rank.Seven, 0),
      Card.createCard(Suit.Hearts, Rank.Six, 0),
      Card.createCard(Suit.Hearts, Rank.Four, 0),
      Card.createCard(Suit.Hearts, Rank.Three, 0),
      // 11 Diamonds (non-voidable, 6 disposable 0-pt cards, no accidental tractor)
      Card.createCard(Suit.Diamonds, Rank.Ace, 0),
      Card.createCard(Suit.Diamonds, Rank.Queen, 0),
      Card.createCard(Suit.Diamonds, Rank.Queen, 1),
      Card.createCard(Suit.Diamonds, Rank.Jack, 0),
      Card.createCard(Suit.Diamonds, Rank.Jack, 1),
      Card.createCard(Suit.Diamonds, Rank.Nine, 0),
      Card.createCard(Suit.Diamonds, Rank.Eight, 0),
      Card.createCard(Suit.Diamonds, Rank.Seven, 0),
      Card.createCard(Suit.Diamonds, Rank.Six, 0),
      Card.createCard(Suit.Diamonds, Rank.Four, 0),
      Card.createCard(Suit.Diamonds, Rank.Three, 0),
    ];
    expect(bot1.hand).toHaveLength(33);
    expect(evaluateTrumpQuality(bot1.hand, state.trumpInfo)).toBe("normal");
    const selected = selectAIKittySwapCards(state, PlayerId.Bot1);
    const selectedIds = new Set(selected.map((c) => c.id));
    expect(selected).toHaveLength(8);
    expect(selectedIds.has(clubTen.id)).toBe(false);
    expect(selected.reduce((sum, c) => sum + c.points, 0)).toBe(0);
  });
});
