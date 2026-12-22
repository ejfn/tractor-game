import {
  selectCardsByStrategicValue,
  selectComboByStrategicValue,
} from "../../../src/ai/following/strategicSelection";
import {
  Card,
  Combo,
  ComboType,
  Rank,
  Suit,
  TrumpInfo,
} from "../../../src/types";

describe("Strategic Selection - Pair Preservation", () => {
  const trumpInfo: TrumpInfo = {
    trumpSuit: Suit.Hearts,
    trumpRank: Rank.Two,
  };

  describe("selectCardsByStrategicValue", () => {
    it("should select highest-value card in highest direction without penalizing pairs", () => {
      // Hand: K♠K♠ (pair), Q♠, J♠, 10♠ (multiple singles from same suit)
      const cards = [
        ...Card.createPair(Suit.Spades, Rank.King), // K♠K♠ pair
        Card.createCard(Suit.Spades, Rank.Queen, 0), // Q♠ single
        Card.createCard(Suit.Spades, Rank.Jack, 0), // J♠ single
        Card.createCard(Suit.Spades, Rank.Ten, 0), // 10♠ single
      ];

      // Select 1 card - "highest" must never forfeit card strength to preserve a pair
      const result = selectCardsByStrategicValue(
        cards,
        trumpInfo,
        "basic",
        "highest",
        1,
      );

      expect(result).toHaveLength(1);
      expect(result[0].rank).toBe(Rank.King);
    });

    it("should only break pairs when no unpaired cards available", () => {
      // Hand: K♠K♠ (pair), Q♠Q♠ (pair) - no singles
      const cards = [
        ...Card.createPair(Suit.Spades, Rank.King),
        ...Card.createPair(Suit.Spades, Rank.Queen),
      ];

      // Select 1 card - must break a pair since no unpaired cards exist
      const result = selectCardsByStrategicValue(
        cards,
        trumpInfo,
        "basic",
        "highest",
        1,
      );

      expect(result).toHaveLength(1);
      // Since all cards are paired, it will pick from paired cards by strategic value
      // King has higher strategic value than Queen
      expect(result[0].rank).toBe(Rank.King);
    });

    it("should select highest-value cards when selecting multiple singles in highest direction", () => {
      // Hand: A♠A♠ (pair), K♠, Q♠, J♠ (singles)
      const cards = [
        ...Card.createPair(Suit.Spades, Rank.Ace),
        Card.createCard(Suit.Spades, Rank.King, 0),
        Card.createCard(Suit.Spades, Rank.Queen, 0),
        Card.createCard(Suit.Spades, Rank.Jack, 0),
      ];

      // Select 2 cards - "highest" picks the two strongest cards (A♠, A♠)
      const result = selectCardsByStrategicValue(
        cards,
        trumpInfo,
        "basic",
        "highest",
        2,
      );

      expect(result).toHaveLength(2);
      const ranks = result.map((card) => card.rank).sort();
      expect(ranks).toEqual([Rank.Ace, Rank.Ace]);
    });

    it("should select highest-value cards across mixed pairs and singles in highest direction", () => {
      // Hand: K♠K♠, Q♠Q♠ (pairs), J♠, 10♠, 9♠ (singles)
      const cards = [
        ...Card.createPair(Suit.Spades, Rank.King),
        ...Card.createPair(Suit.Spades, Rank.Queen),
        Card.createCard(Suit.Spades, Rank.Jack, 0),
        Card.createCard(Suit.Spades, Rank.Ten, 0),
        Card.createCard(Suit.Spades, Rank.Nine, 0),
      ];

      // Select 3 cards - "highest" selects K♠, K♠, Q♠
      const result = selectCardsByStrategicValue(
        cards,
        trumpInfo,
        "basic",
        "highest",
        3,
      );

      expect(result).toHaveLength(3);
      const ranks = result.map((card) => card.rank).sort();
      expect(ranks).toEqual([Rank.King, Rank.King, Rank.Queen]);
    });

    it("should respect direction (lowest) while preserving pairs", () => {
      // Hand: A♠A♠ (pair), K♠, Q♠ (singles)
      const cards = [
        ...Card.createPair(Suit.Spades, Rank.Ace),
        Card.createCard(Suit.Spades, Rank.King, 0),
        Card.createCard(Suit.Spades, Rank.Queen, 0),
      ];

      // Select 1 card with "lowest" direction - should pick lowest unpaired card
      const result = selectCardsByStrategicValue(
        cards,
        trumpInfo,
        "basic",
        "lowest",
        1,
      );

      expect(result).toHaveLength(1);
      // Should pick Queen (lowest unpaired card), preserve A♠A♠ pair
      expect(result[0].rank).toBe(Rank.Queen);
    });
  });

  describe("selectComboByStrategicValue - Tractor Preservation", () => {
    it("should preserve a tractor when selecting a pair (lowest direction)", () => {
      // Hand has: K♠K♠, Q♠Q♠ (forms a tractor) and 9♠9♠ (standalone pair)
      const kPair = Card.createPair(Suit.Spades, Rank.King);
      const qPair = Card.createPair(Suit.Spades, Rank.Queen);
      const ninePair = Card.createPair(Suit.Spades, Rank.Nine);

      const hand = [...kPair, ...qPair, ...ninePair];

      const validCombos: Combo[] = [
        { type: ComboType.Pair, cards: kPair, value: 0 },
        { type: ComboType.Pair, cards: qPair, value: 0 },
        { type: ComboType.Pair, cards: ninePair, value: 0 },
      ];

      // Select 1 pair with "lowest" direction - should pick 9♠9♠ to preserve the K♠-Q♠ tractor
      const result = selectComboByStrategicValue(
        validCombos,
        trumpInfo,
        "basic",
        "lowest",
        1,
        hand,
      );

      expect(result).toHaveLength(2);
      expect(result[0].rank).toBe(Rank.Nine);
      expect(result[1].rank).toBe(Rank.Nine);
    });

    it("should select highest-value pair in highest direction without penalizing tractors", () => {
      // Hand has: K♠K♠, Q♠Q♠ (forms a tractor) and 10♠10♠ (standalone pair)
      const kPair = Card.createPair(Suit.Spades, Rank.King);
      const qPair = Card.createPair(Suit.Spades, Rank.Queen);
      const tenPair = Card.createPair(Suit.Spades, Rank.Ten);

      const hand = [...kPair, ...qPair, ...tenPair];

      const validCombos: Combo[] = [
        { type: ComboType.Pair, cards: kPair, value: 0 },
        { type: ComboType.Pair, cards: qPair, value: 0 },
        { type: ComboType.Pair, cards: tenPair, value: 0 },
      ];

      // "highest" must pick the strongest pair (K♠K♠) without forfeiting strength
      const result = selectComboByStrategicValue(
        validCombos,
        trumpInfo,
        "basic",
        "highest",
        1,
        hand,
      );

      expect(result).toHaveLength(2);
      expect(result[0].rank).toBe(Rank.King);
      expect(result[1].rank).toBe(Rank.King);
    });

    it("should break a tractor if no other standalone pairs are available", () => {
      // Hand has only the tractor: K♠K♠, Q♠Q♠
      const kPair = Card.createPair(Suit.Spades, Rank.King);
      const qPair = Card.createPair(Suit.Spades, Rank.Queen);

      const hand = [...kPair, ...qPair];

      const validCombos: Combo[] = [
        { type: ComboType.Pair, cards: kPair, value: 0 },
        { type: ComboType.Pair, cards: qPair, value: 0 },
      ];

      // Select 1 pair with "highest" direction - must break tractor, and should pick the higher pair (King)
      const result = selectComboByStrategicValue(
        validCombos,
        trumpInfo,
        "basic",
        "highest",
        1,
        hand,
      );

      expect(result).toHaveLength(2);
      expect(result[0].rank).toBe(Rank.King);
      expect(result[1].rank).toBe(Rank.King);
    });

    it("should be backward compatible and work without playerHand passed", () => {
      // Hand has: K♠K♠, Q♠Q♠
      const kPair = Card.createPair(Suit.Spades, Rank.King);
      const qPair = Card.createPair(Suit.Spades, Rank.Queen);

      const validCombos: Combo[] = [
        { type: ComboType.Pair, cards: kPair, value: 0 },
        { type: ComboType.Pair, cards: qPair, value: 0 },
      ];

      // Select 1 pair with "highest" direction without passing hand - should select King purely by strategic value
      const result = selectComboByStrategicValue(
        validCombos,
        trumpInfo,
        "basic",
        "highest",
        1,
      );

      expect(result).toHaveLength(2);
      expect(result[0].rank).toBe(Rank.King);
      expect(result[1].rank).toBe(Rank.King);
    });
  });
});
