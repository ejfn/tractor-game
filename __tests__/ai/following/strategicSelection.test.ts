import { getAIMove } from "../../../src/ai/aiLogic";
import {
  selectCardsByStrategicValue,
  selectComboByStrategicValue,
} from "../../../src/ai/following/strategicSelection";
import { calculateCardStrategicValue } from "../../../src/game/cardValue";
import {
  Card,
  Combo,
  ComboType,
  GamePhase,
  JokerType,
  PlayerId,
  Rank,
  Suit,
  TrumpInfo,
} from "../../../src/types";
import { initializeGame } from "../../../src/utils/gameInitialization";
import { getPlayerById } from "../../helpers/gameStates";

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

  describe("Tier ordering, boss protection, and tractor preservation", () => {
    test("calculateCardStrategicValue preserves strict tier ordering in all modes", () => {
      const nonTrumpK = Card.createCard(Suit.Spades, Rank.King, 0);
      const trumpThree = Card.createCard(Suit.Hearts, Rank.Three, 0);
      const trumpK = Card.createCard(Suit.Hearts, Rank.King, 0);
      const trumpTen = Card.createCard(Suit.Hearts, Rank.Ten, 0);
      const offRankTwo = Card.createCard(Suit.Spades, Rank.Two, 0);
      const nonTrumpSix = Card.createCard(Suit.Spades, Rank.Six, 0);

      expect(
        calculateCardStrategicValue(nonTrumpK, trumpInfo, "strategic"),
      ).toBeLessThan(
        calculateCardStrategicValue(trumpThree, trumpInfo, "strategic"),
      );
      expect(
        calculateCardStrategicValue(trumpK, trumpInfo, "strategic"),
      ).toBeLessThan(
        calculateCardStrategicValue(offRankTwo, trumpInfo, "strategic"),
      );
      expect(
        calculateCardStrategicValue(nonTrumpSix, trumpInfo, "contribute"),
      ).toBeLessThan(
        calculateCardStrategicValue(trumpTen, trumpInfo, "contribute"),
      );
    });

    test("never discards Big Joker to save 3-3 and following never forfeits A-A for 3", () => {
      const handWithBJ = [
        Card.createJoker(JokerType.Big, 0),
        Card.createCard(Suit.Clubs, Rank.Three, 0),
        Card.createCard(Suit.Clubs, Rank.Three, 1),
      ];
      const disposed = selectCardsByStrategicValue(
        handWithBJ,
        trumpInfo,
        "strategic",
        "lowest",
        1,
      );
      expect(disposed[0].joker).toBeUndefined();

      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = trumpInfo;
      state.currentPlayerIndex = 1;
      state.currentTrick = {
        plays: [
          {
            playerId: PlayerId.Human,
            cards: [Card.createCard(Suit.Spades, Rank.King, 0)],
          },
        ],
        winningPlayerId: PlayerId.Human,
        points: 10,
        isFinalTrick: false,
      };
      getPlayerById(state, PlayerId.Bot1).hand = [
        Card.createCard(Suit.Spades, Rank.Three, 0),
        Card.createCard(Suit.Spades, Rank.Ace, 0),
        Card.createCard(Suit.Spades, Rank.Ace, 1),
      ];
      const aiMove = getAIMove(state, PlayerId.Bot1);
      expect(aiMove).toHaveLength(1);
      expect(aiMove[0].rank).toBe(Rank.Ace);
    });

    test("highest never penalizes pairs; strategic lowest protects boss A; contribute lowest breaks 5-5; 3-pair tractor keeps 66-77 over KK", () => {
      const highest = selectCardsByStrategicValue(
        [
          Card.createCard(Suit.Spades, Rank.Three, 0),
          Card.createCard(Suit.Spades, Rank.Ace, 0),
          Card.createCard(Suit.Spades, Rank.Ace, 1),
        ],
        trumpInfo,
        "basic",
        "highest",
        1,
      );
      expect(highest[0].rank).toBe(Rank.Ace);

      const disposal = selectCardsByStrategicValue(
        [
          Card.createCard(Suit.Spades, Rank.Ace, 0),
          Card.createCard(Suit.Clubs, Rank.Three, 0),
          Card.createCard(Suit.Clubs, Rank.Three, 1),
        ],
        trumpInfo,
        "strategic",
        "lowest",
        1,
      );
      expect(disposal[0].suit).toBe(Suit.Clubs);
      expect(disposal[0].rank).toBe(Rank.Three);

      const contribute = selectCardsByStrategicValue(
        [
          Card.createCard(Suit.Spades, Rank.Four, 0),
          Card.createCard(Suit.Spades, Rank.Five, 0),
          Card.createCard(Suit.Spades, Rank.Five, 1),
        ],
        trumpInfo,
        "contribute",
        "lowest",
        1,
      );
      expect(contribute[0].rank).toBe(Rank.Five);

      const p66 = {
        type: ComboType.Pair,
        cards: [
          Card.createCard(Suit.Spades, Rank.Six, 0),
          Card.createCard(Suit.Spades, Rank.Six, 1),
        ],
        suit: Suit.Spades,
        value: 0,
      };
      const p77 = {
        type: ComboType.Pair,
        cards: [
          Card.createCard(Suit.Spades, Rank.Seven, 0),
          Card.createCard(Suit.Spades, Rank.Seven, 1),
        ],
        suit: Suit.Spades,
        value: 0,
      };
      const p99 = {
        type: ComboType.Pair,
        cards: [
          Card.createCard(Suit.Spades, Rank.Nine, 0),
          Card.createCard(Suit.Spades, Rank.Nine, 1),
        ],
        suit: Suit.Spades,
        value: 0,
      };
      const pKK = {
        type: ComboType.Pair,
        cards: [
          Card.createCard(Suit.Spades, Rank.King, 0),
          Card.createCard(Suit.Spades, Rank.King, 1),
        ],
        suit: Suit.Spades,
        value: 0,
      };
      const tractorFollow = selectComboByStrategicValue(
        [p66, p77, p99, pKK],
        trumpInfo,
        "strategic",
        "lowest",
        3,
        [...p66.cards, ...p77.cards, ...p99.cards, ...pKK.cards],
      );
      expect(tractorFollow.every((c) => c.rank !== Rank.King)).toBe(true);
      expect(tractorFollow).toHaveLength(6);
    });
  });
});
