import { beforeEach, describe, expect, it } from "@jest/globals";
import { isTrump } from "../../src/game/cardValue";
import {
  analyzeComboStructure,
  canMatchTractorSizes,
  matchesRequiredComponents,
} from "../../src/game/multiComboAnalysis";
import { validateMultiComboFollowing } from "../../src/game/playValidation";
import { Rank, Suit, TrumpInfo } from "../../src/types";
import { Card } from "../../src/types/card";

describe("Multi-Combo Structure Analysis Tests", () => {
  let trumpInfo: TrumpInfo;

  beforeEach(() => {
    trumpInfo = {
      trumpRank: Rank.Two,
      trumpSuit: Suit.Spades,
    };
  });

  describe("Multi-Combo Component Analysis", () => {
    it("Should correctly analyze tractor + singles structure", () => {
      // Create cards: A-A-K-K-Q-J (tractor + singles)
      const spadeApair = Card.createPair(Suit.Spades, Rank.Ace);
      const spadeKpair = Card.createPair(Suit.Spades, Rank.King);
      const spadeQ = Card.createCard(Suit.Spades, Rank.Queen, 0);
      const spadeJ = Card.createCard(Suit.Spades, Rank.Jack, 0);

      const hand = [...spadeApair, ...spadeKpair, spadeQ, spadeJ];

      // Analyze multi-combo structure
      const structure = analyzeComboStructure(hand, trumpInfo);

      expect(structure?.tractors).toBe(1); // One tractor: A-A-K-K
      expect(structure?.totalPairs).toBe(2); // Two pairs in tractor
      expect(structure?.totalLength).toBe(6);
    });

    it("Should correctly analyze tractor + single structure", () => {
      // Create 5 cards: A-A-K-K-Q (tractor + single)
      const spadeApair = Card.createPair(Suit.Spades, Rank.Ace);
      const spadeKpair = Card.createPair(Suit.Spades, Rank.King);
      const spadeQ = Card.createCard(Suit.Spades, Rank.Queen, 0);

      const hand = [...spadeApair, ...spadeKpair, spadeQ];

      // Analyze structure components
      const structure = analyzeComboStructure(hand, trumpInfo);

      expect(structure?.tractors).toBe(1); // One tractor: A-A-K-K
      expect(structure?.totalPairs).toBe(2); // Two pairs in tractor
      expect(structure?.totalLength).toBe(5);
    });

    it("Should correctly analyze pair + multiple singles structure", () => {
      // Create cards: K♠-K♠ + Q♠ + 9♠ + 7♠ (pair + singles)
      const spadeKpair = Card.createPair(Suit.Spades, Rank.King);
      const spadeQ = Card.createCard(Suit.Spades, Rank.Queen, 0);
      const spade9 = Card.createCard(Suit.Spades, Rank.Nine, 0);
      const spade7 = Card.createCard(Suit.Spades, Rank.Seven, 0);

      const hand = [...spadeKpair, spadeQ, spade9, spade7];

      // Analyze structure components
      const structure = analyzeComboStructure(hand, trumpInfo);

      expect(structure?.tractors).toBe(0); // No tractors
      expect(structure?.totalPairs).toBe(1); // One pair: K-K
      expect(structure?.totalLength).toBe(5);
    });

    it("Should correctly analyze complex tractor + pairs + single structure", () => {
      // Create cards: A♠-A♠-K♠-K♠ + 9♠-9♠ + 7♠-7♠ + 5♠ (tractor + pairs + single)
      const spadeApair = Card.createPair(Suit.Spades, Rank.Ace);
      const spadeKpair = Card.createPair(Suit.Spades, Rank.King);
      const spade9pair = Card.createPair(Suit.Spades, Rank.Nine);
      const spade7pair = Card.createPair(Suit.Spades, Rank.Seven);
      const spade5 = Card.createCard(Suit.Spades, Rank.Five, 0);

      const hand = [
        ...spadeApair,
        ...spadeKpair,
        ...spade9pair,
        ...spade7pair,
        spade5,
      ];

      // Analyze structure components
      const structure = analyzeComboStructure(hand, trumpInfo);

      expect(structure?.tractors).toBe(1); // One tractor: A-A-K-K
      expect(structure?.totalPairs).toBe(4); // Four pairs total: 2 in tractor + 2 standalone
      expect(structure?.totalLength).toBe(9);
    });
  });

  describe("Trump Multi-Combo Analysis", () => {
    it("Should correctly analyze trump multi-combo structure", () => {
      // Create trump multi-combo with trump rank cards + trump suit card
      const trump2Hearts = Card.createPair(Suit.Hearts, Rank.Two); // Trump rank pair
      const trumpSpade5 = Card.createCard(Suit.Spades, Rank.Five, 0); // Trump suit single

      const hand = [...trump2Hearts, trumpSpade5];

      // Verify cards are trump
      expect(isTrump(trump2Hearts[0], trumpInfo)).toBe(true);
      expect(isTrump(trumpSpade5, trumpInfo)).toBe(true);

      // Analyze trump multi-combo structure
      const structure = analyzeComboStructure(hand, trumpInfo); // Trump multi-combo

      expect(structure?.totalPairs).toBe(1); // One trump rank pair
      expect(structure?.totalLength).toBe(3);
    });
  });

  describe("Structure Validation", () => {
    it("Should validate well-structured multi-combos", () => {
      // Create a well-structured multi-combo: tractor + singles
      const spadeApair = Card.createPair(Suit.Spades, Rank.Ace);
      const spadeKpair = Card.createPair(Suit.Spades, Rank.King);
      const spadeQ = Card.createCard(Suit.Spades, Rank.Queen, 0);
      const spadeJ = Card.createCard(Suit.Spades, Rank.Jack, 0);
      const spade10 = Card.createCard(Suit.Spades, Rank.Ten, 0);

      const hand = [...spadeApair, ...spadeKpair, spadeQ, spadeJ, spade10];

      // Should be considered well-structured (3+ singles)
      const structure = analyzeComboStructure(hand, trumpInfo);

      expect(structure?.tractors).toBe(1);
      expect(structure?.totalLength).toBe(7); // 4 cards in tractor + 3 singles
    });

    it("Should identify poorly structured multi-combos", () => {
      // Create a poorly structured multi-combo: pair + single
      const spadeKpair = Card.createPair(Suit.Spades, Rank.King);
      const spadeQ = Card.createCard(Suit.Spades, Rank.Queen, 0);

      const hand = [...spadeKpair, spadeQ];

      // Should be considered poorly structured (only 1 single)
      const structure = analyzeComboStructure(hand, trumpInfo);

      expect(structure?.totalPairs).toBe(1);
      expect(structure?.totalLength).toBe(3); // 2 cards in pair + 1 single
    });
  });

  describe("Tractor size decomposition & anti-cheat matching", () => {
    it("validateAntiCheatStructure does not soft-lock on two disjoint 2-pair tractors", () => {
      const localTrump: TrumpInfo = {
        trumpRank: Rank.Two,
        trumpSuit: Suit.Hearts,
      };
      const lead = [
        Card.createCard(Suit.Spades, Rank.Ace, 0),
        Card.createCard(Suit.Spades, Rank.Ace, 1),
        Card.createCard(Suit.Spades, Rank.King, 0),
        Card.createCard(Suit.Spades, Rank.King, 1),
        Card.createCard(Suit.Spades, Rank.Queen, 0),
        Card.createCard(Suit.Spades, Rank.Queen, 1),
        Card.createCard(Suit.Spades, Rank.Jack, 0),
      ];
      const leadStructure = analyzeComboStructure(lead, localTrump);
      expect(leadStructure).not.toBeNull();
      if (!leadStructure) return;

      const hand = [
        Card.createCard(Suit.Spades, Rank.Three, 0),
        Card.createCard(Suit.Spades, Rank.Three, 1),
        Card.createCard(Suit.Spades, Rank.Four, 0),
        Card.createCard(Suit.Spades, Rank.Four, 1),
        Card.createCard(Suit.Spades, Rank.Six, 0),
        Card.createCard(Suit.Spades, Rank.Six, 1),
        Card.createCard(Suit.Spades, Rank.Seven, 0),
        Card.createCard(Suit.Spades, Rank.Seven, 1),
      ];
      const played = hand.slice(0, 7);
      expect(
        validateMultiComboFollowing(played, leadStructure, hand, localTrump),
      ).toBe(true);
    });

    it("canMatchTractorSizes handles [4] -> [2,2] and rejects [4,2] -> [3,3]", () => {
      expect(canMatchTractorSizes([4], [2, 2])).toBe(true);
      expect(canMatchTractorSizes([4, 2], [3, 3])).toBe(false);

      const localTrump: TrumpInfo = {
        trumpRank: Rank.Two,
        trumpSuit: Suit.Hearts,
      };
      const req = analyzeComboStructure(
        [
          Card.createCard(Suit.Spades, Rank.Ace, 0),
          Card.createCard(Suit.Spades, Rank.Ace, 1),
          Card.createCard(Suit.Spades, Rank.King, 0),
          Card.createCard(Suit.Spades, Rank.King, 1),
          Card.createCard(Suit.Spades, Rank.Jack, 0),
          Card.createCard(Suit.Spades, Rank.Jack, 1),
          Card.createCard(Suit.Spades, Rank.Ten, 0),
          Card.createCard(Suit.Spades, Rank.Ten, 1),
        ],
        localTrump,
      );
      const fourPair = analyzeComboStructure(
        [
          Card.createCard(Suit.Hearts, Rank.Three, 0),
          Card.createCard(Suit.Hearts, Rank.Three, 1),
          Card.createCard(Suit.Hearts, Rank.Four, 0),
          Card.createCard(Suit.Hearts, Rank.Four, 1),
          Card.createCard(Suit.Hearts, Rank.Five, 0),
          Card.createCard(Suit.Hearts, Rank.Five, 1),
          Card.createCard(Suit.Hearts, Rank.Six, 0),
          Card.createCard(Suit.Hearts, Rank.Six, 1),
        ],
        localTrump,
      );
      expect(
        req && fourPair ? matchesRequiredComponents(fourPair, req) : false,
      ).toBe(true);
    });
  });
});
