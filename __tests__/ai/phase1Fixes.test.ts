import {
  createGameContext,
  getRemainingUnseenCards,
} from "../../src/ai/aiGameContext";
import { getAIKittySwap, getAIMove } from "../../src/ai/aiLogic";
import { executeMultiComboFollowingAlgorithm } from "../../src/ai/following/multiComboFollowingStrategy";
import {
  selectCardsByStrategicValue,
  selectComboByStrategicValue,
} from "../../src/ai/following/strategicSelection";
import { analyzeSuitAvailability } from "../../src/ai/following/suitAvailabilityAnalysis";
import { handleTrumpLeadValidCombos } from "../../src/ai/following/validCombosDecision";
import { handleVoidScenario } from "../../src/ai/following/voidDecision";
import { selectAIKittySwapCards } from "../../src/ai/kittySwap/kittySwapStrategy";
import { simulateLLMLatency } from "../../src/ai/llm/llmAIStrategy";
import { getAITrumpDeclarationDecision } from "../../src/ai/trumpDeclaration/trumpDeclarationStrategy";
import {
  canBeatCombo,
  compareTrumpMultiCombos,
} from "../../src/game/cardComparison";
import { calculateCardStrategicValue, isTrump } from "../../src/game/cardValue";
import { putbackKittyCards } from "../../src/game/kittyManager";
import {
  analyzeComboStructure,
  canMatchTractorSizes,
  matchesRequiredComponents,
} from "../../src/game/multiComboAnalysis";
import { validateMultiComboFollowing } from "../../src/game/playValidation";
import { findAllTractors, getTractorRank } from "../../src/game/tractorLogic";
import {
  Card,
  ComboType,
  DeclarationType,
  GamePhase,
  JokerType,
  PlayerId,
  Rank,
  Suit,
  TrumpInfo,
} from "../../src/types";
import { initializeGame } from "../../src/utils/gameInitialization";
import {
  createSeededRng,
  defaultRuleBasedPolicy,
  runDuplicateBenchmark,
} from "../helpers/duplicateArena";
import { getPlayerById } from "../helpers/gameStates";

describe("Phase 1 AI Correctness Fixes (#478)", () => {
  describe("2-deck card counting & No-Trump phantom cards", () => {
    test("getRemainingUnseenCards keeps the 2nd copy when only 1 copy is seen", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Hearts };
      state.currentPlayerIndex = 0;

      const human = getPlayerById(state, PlayerId.Human);
      human.hand = [
        Card.createCard(Suit.Spades, Rank.Ace, 0),
        Card.createJoker(JokerType.Big, 0),
      ];
      state.tricks = [];
      state.currentTrick = null;

      const context = createGameContext(state, PlayerId.Human);
      const unseenSpades = getRemainingUnseenCards(Suit.Spades, context, state);
      const unseenAceSpades = unseenSpades.filter((c) => c.rank === Rank.Ace);
      expect(unseenAceSpades).toHaveLength(1);
      expect(unseenAceSpades[0].deckId).toBe(1);

      const unseenTrumps = getRemainingUnseenCards(Suit.None, context, state);
      const unseenBigJokers = unseenTrumps.filter(
        (c) => c.joker === JokerType.Big,
      );
      expect(unseenBigJokers).toHaveLength(1);
      expect(unseenBigJokers[0].deckId).toBe(1);
    });

    test("No-Trump rounds generate exactly 12 trumps (0 phantom Suit.None cards)", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.None };
      state.currentPlayerIndex = 0;
      getPlayerById(state, PlayerId.Human).hand = [];
      state.tricks = [];
      state.currentTrick = null;

      const context = createGameContext(state, PlayerId.Human);
      const unseenTrumps = getRemainingUnseenCards(Suit.None, context, state);
      expect(unseenTrumps).toHaveLength(12);
      expect(
        unseenTrumps.every(
          (c) => c.joker !== undefined || c.suit !== Suit.None,
        ),
      ).toBe(true);

      expect(
        isTrump(Card.createCard(Suit.None, Rank.Five, 0), state.trumpInfo),
      ).toBe(false);
    });
  });

  describe("Tractor comparison sort-order & duplicate rank 1015", () => {
    const trumpInfo: TrumpInfo = {
      trumpRank: Rank.Two,
      trumpSuit: Suit.Hearts,
    };

    test("canBeatCombo is independent of ascending vs descending tractor order", () => {
      const kqDesc = [
        Card.createCard(Suit.Spades, Rank.King, 0),
        Card.createCard(Suit.Spades, Rank.King, 1),
        Card.createCard(Suit.Spades, Rank.Queen, 0),
        Card.createCard(Suit.Spades, Rank.Queen, 1),
      ];
      const akAsc = [
        Card.createCard(Suit.Spades, Rank.King, 0),
        Card.createCard(Suit.Spades, Rank.King, 1),
        Card.createCard(Suit.Spades, Rank.Ace, 0),
        Card.createCard(Suit.Spades, Rank.Ace, 1),
      ];
      expect(canBeatCombo(akAsc, kqDesc, trumpInfo)).toBe(true);
      expect(canBeatCombo(kqDesc, akAsc, trumpInfo)).toBe(false);
      expect(canBeatCombo([], kqDesc, trumpInfo)).toBe(false);
    });

    test("findAllTractors finds 2-pair and 3-pair tractors across duplicate rank-1015 pairs", () => {
      const cards = [
        Card.createCard(Suit.Hearts, Rank.Ace, 0),
        Card.createCard(Suit.Hearts, Rank.Ace, 1),
        Card.createCard(Suit.Spades, Rank.Two, 0),
        Card.createCard(Suit.Spades, Rank.Two, 1),
        Card.createCard(Suit.Clubs, Rank.Two, 0),
        Card.createCard(Suit.Clubs, Rank.Two, 1),
        Card.createCard(Suit.Hearts, Rank.Two, 0),
        Card.createCard(Suit.Hearts, Rank.Two, 1),
      ];
      const tractors = findAllTractors(cards, trumpInfo);
      const sixCardTractors = tractors.filter((t) => t.cards.length === 6);
      expect(sixCardTractors.length).toBeGreaterThanOrEqual(2);
    });

    test("No-Trump trump-rank pairs are adjacent to Small Joker (1016 -> 1017)", () => {
      const noTrump: TrumpInfo = {
        trumpRank: Rank.Two,
        trumpSuit: Suit.None,
      };
      expect(
        getTractorRank(Card.createCard(Suit.Spades, Rank.Two, 0), noTrump),
      ).toBe(1016);
      const tractors = findAllTractors(
        [
          Card.createCard(Suit.Spades, Rank.Two, 0),
          Card.createCard(Suit.Spades, Rank.Two, 1),
          Card.createJoker(JokerType.Small, 0),
          Card.createJoker(JokerType.Small, 1),
        ],
        noTrump,
      );
      expect(tractors.some((t) => t.cards.length === 4)).toBe(true);
    });
  });

  describe("Anti-cheat validation & card valuation/pair-preservation", () => {
    const trumpInfo: TrumpInfo = {
      trumpRank: Rank.Two,
      trumpSuit: Suit.Hearts,
    };

    test("validateAntiCheatStructure does not soft-lock on two disjoint 2-pair tractors", () => {
      const lead = [
        Card.createCard(Suit.Spades, Rank.Ace, 0),
        Card.createCard(Suit.Spades, Rank.Ace, 1),
        Card.createCard(Suit.Spades, Rank.King, 0),
        Card.createCard(Suit.Spades, Rank.King, 1),
        Card.createCard(Suit.Spades, Rank.Queen, 0),
        Card.createCard(Suit.Spades, Rank.Queen, 1),
        Card.createCard(Suit.Spades, Rank.Jack, 0),
      ];
      const leadStructure = analyzeComboStructure(lead, trumpInfo);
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
        validateMultiComboFollowing(played, leadStructure, hand, trumpInfo),
      ).toBe(true);
    });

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

    test("strategicSelection never discards Big Joker to save 3-3 and following never forfeits A-A for 3", () => {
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
      state.currentPlayerIndex = 1; // Bot1 (Team B) following Human's K♠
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
  });

  describe("Multi-combo tractor decomposition & teammate protection", () => {
    test("canMatchTractorSizes handles [4] -> [2,2] and rejects [4,2] -> [3,3]", () => {
      expect(canMatchTractorSizes([4], [2, 2])).toBe(true);
      expect(canMatchTractorSizes([4, 2], [3, 3])).toBe(false);

      const trumpInfo: TrumpInfo = {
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
        trumpInfo,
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
        trumpInfo,
      );
      expect(
        req && fourPair ? matchesRequiredComponents(fourPair, req) : false,
      ).toBe(true);
    });

    test("all-trump 4th seat does not overtrump winning teammate on multi-combo", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Hearts };
      state.currentPlayerIndex = 3; // Bot3 (Team B)
      const leadingCards = [
        Card.createCard(Suit.Spades, Rank.King, 0),
        Card.createCard(Suit.Spades, Rank.King, 1),
        Card.createCard(Suit.Spades, Rank.Queen, 0),
      ];
      state.currentTrick = {
        plays: [
          { playerId: PlayerId.Human, cards: leadingCards },
          {
            playerId: PlayerId.Bot1, // Teammate of Bot3 winning with trump
            cards: [
              Card.createCard(Suit.Hearts, Rank.Five, 0),
              Card.createCard(Suit.Hearts, Rank.Five, 1),
              Card.createCard(Suit.Hearts, Rank.Six, 0),
            ],
          },
          {
            playerId: PlayerId.Bot2,
            cards: [
              Card.createCard(Suit.Clubs, Rank.Three, 0),
              Card.createCard(Suit.Clubs, Rank.Four, 0),
              Card.createCard(Suit.Clubs, Rank.Six, 0),
            ],
          },
        ],
        winningPlayerId: PlayerId.Bot1,
        points: 10,
        isFinalTrick: false,
      };
      const allTrumpHand = [
        Card.createCard(Suit.Hearts, Rank.Three, 0),
        Card.createCard(Suit.Hearts, Rank.Four, 0),
        Card.createCard(Suit.Hearts, Rank.Seven, 0),
        Card.createCard(Suit.Hearts, Rank.Ace, 0),
        Card.createCard(Suit.Hearts, Rank.Ace, 1),
        Card.createJoker(JokerType.Big, 0),
      ];
      const context = createGameContext(state, PlayerId.Bot3);
      const result = executeMultiComboFollowingAlgorithm(
        leadingCards,
        allTrumpHand,
        state,
        PlayerId.Bot3,
        context,
      );
      expect(result.strategy).toBe("disposal");
      expect(result.canBeat).toBe(false);
    });
  });

  describe("Trump declaration & kitty swap fixes", () => {
    test("AI can declare BigJokerPair (No-Trump) with strong no-trump hand", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Dealing;
      state.dealingState = {
        cardsPerPlayer: 25,
        currentRound: 24,
        currentDealingPlayerIndex: 1,
        startingDealingPlayerIndex: 0,
        totalRounds: 25,
        completed: false,
        kittyDealt: false,
        paused: false,
      };
      const bot1 = getPlayerById(state, PlayerId.Bot1);
      bot1.hand = [
        Card.createJoker(JokerType.Big, 0),
        Card.createJoker(JokerType.Big, 1),
        Card.createCard(Suit.Spades, Rank.Two, 0),
        Card.createCard(Suit.Spades, Rank.Two, 1),
        Card.createCard(Suit.Hearts, Rank.Two, 0),
        Card.createCard(Suit.Clubs, Rank.Two, 0),
        Card.createCard(Suit.Diamonds, Rank.Ace, 0),
        Card.createCard(Suit.Clubs, Rank.Ace, 0),
      ];
      const decision = getAITrumpDeclarationDecision(
        state,
        PlayerId.Bot1,
        () => 0.0,
      );
      expect(decision.shouldDeclare).toBe(true);
      expect(decision.declaration?.type).toBe(DeclarationType.BigJokerPair);
      expect(decision.declaration?.suit).toBe(Suit.None);
    });

    test("AI deterministically strengthens its own Single declaration into a Pair", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Dealing;
      state.trumpDeclarationState = {
        currentDeclaration: {
          playerId: PlayerId.Bot1,
          rank: Rank.Two,
          suit: Suit.Spades,
          type: DeclarationType.Single,
          cards: [Card.createCard(Suit.Spades, Rank.Two, 0)],
          timestamp: Date.now(),
        },
        declarationHistory: [],
        declarationWindow: true,
      };
      getPlayerById(state, PlayerId.Bot1).hand = [
        Card.createCard(Suit.Spades, Rank.Two, 0),
        Card.createCard(Suit.Spades, Rank.Two, 1),
      ];
      const decision = getAITrumpDeclarationDecision(
        state,
        PlayerId.Bot1,
        () => 0.99,
      );
      expect(decision.shouldDeclare).toBe(true);
      expect(decision.declaration?.type).toBe(DeclarationType.Pair);
      expect(decision.declaration?.suit).toBe(Suit.Spades);
    });

    test("kitty swap picks true 4+4=8 voids over fake disposable-only subset", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.KittySwap;
      state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
      const bot1 = getPlayerById(state, PlayerId.Bot1);
      // 7-card Hearts suit (only 1 disposable card `3♥` because of A/K/pairs)
      // plus true 4-card Clubs & 4-card Diamonds suits
      bot1.hand = [
        Card.createCard(Suit.Hearts, Rank.Ace, 0),
        Card.createCard(Suit.Hearts, Rank.King, 0),
        Card.createCard(Suit.Hearts, Rank.Queen, 0),
        Card.createCard(Suit.Hearts, Rank.Queen, 1),
        Card.createCard(Suit.Hearts, Rank.Jack, 0),
        Card.createCard(Suit.Hearts, Rank.Jack, 1),
        Card.createCard(Suit.Hearts, Rank.Three, 0),
        // True 4-card Clubs void
        Card.createCard(Suit.Clubs, Rank.Three, 0),
        Card.createCard(Suit.Clubs, Rank.Four, 0),
        Card.createCard(Suit.Clubs, Rank.Six, 0),
        Card.createCard(Suit.Clubs, Rank.Seven, 0),
        // True 4-card Diamonds void
        Card.createCard(Suit.Diamonds, Rank.Three, 0),
        Card.createCard(Suit.Diamonds, Rank.Four, 0),
        Card.createCard(Suit.Diamonds, Rank.Six, 0),
        Card.createCard(Suit.Diamonds, Rank.Seven, 0),
        // Trumps to pad hand to 33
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
        selected.every(
          (c) => c.suit === Suit.Clubs || c.suit === Suit.Diamonds,
        ),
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

    test("putbackKittyCards throws explicit duplicate card IDs error", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.KittySwap;
      const bot1 = getPlayerById(state, PlayerId.Bot1);
      const dupCard = Card.createCard(Suit.Clubs, Rank.Three, 0);
      bot1.hand = [
        dupCard,
        ...Array.from({ length: 32 }, (_, i) =>
          Card.createCard(Suit.Spades, Rank.Four, i % 2 === 0 ? 0 : 1),
        ),
      ];
      const dupSelection = [
        dupCard,
        dupCard,
        Card.createCard(Suit.Diamonds, Rank.Four, 0),
        Card.createCard(Suit.Diamonds, Rank.Five, 0),
        Card.createCard(Suit.Diamonds, Rank.Six, 0),
        Card.createCard(Suit.Diamonds, Rank.Seven, 0),
        Card.createCard(Suit.Diamonds, Rank.Eight, 0),
        Card.createCard(Suit.Diamonds, Rank.Nine, 0),
      ];
      expect(() =>
        putbackKittyCards(state, dupSelection, PlayerId.Bot1),
      ).toThrow(/Duplicate card IDs selected/);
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
      // 0 disposable cards -> forces selectFromExclusions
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

  describe("Remaining Phase 1 behavioral regression checks", () => {
    test("strategicSelection: highest never penalizes pairs; strategic lowest protects boss A; contribute lowest breaks 5-5; 3-pair tractor keeps 66-77 over KK", () => {
      const trumpInfo: TrumpInfo = {
        trumpRank: Rank.Two,
        trumpSuit: Suit.Hearts,
      };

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

    test("compareTrumpMultiCombos compares longest tractor length before highest rank", () => {
      const trumpInfo: TrumpInfo = {
        trumpRank: Rank.Two,
        trumpSuit: Suit.Hearts,
      };
      const leadingCards = [
        Card.createCard(Suit.Spades, Rank.Three, 0),
        Card.createCard(Suit.Spades, Rank.Three, 1),
        Card.createCard(Suit.Spades, Rank.Four, 0),
        Card.createCard(Suit.Spades, Rank.Four, 1),
        Card.createCard(Suit.Spades, Rank.Eight, 0),
        Card.createCard(Suit.Spades, Rank.Eight, 1),
        Card.createCard(Suit.Spades, Rank.Nine, 0),
        Card.createCard(Suit.Spades, Rank.Nine, 1),
        Card.createCard(Suit.Spades, Rank.Jack, 0),
        Card.createCard(Suit.Spades, Rank.King, 0),
      ];
      const winningTrump = [
        Card.createCard(Suit.Hearts, Rank.Eight, 0),
        Card.createCard(Suit.Hearts, Rank.Eight, 1),
        Card.createCard(Suit.Hearts, Rank.Nine, 0),
        Card.createCard(Suit.Hearts, Rank.Nine, 1),
        Card.createCard(Suit.Hearts, Rank.Jack, 0),
        Card.createCard(Suit.Hearts, Rank.Jack, 1),
        Card.createCard(Suit.Hearts, Rank.Queen, 0),
        Card.createCard(Suit.Hearts, Rank.Queen, 1),
        Card.createCard(Suit.Hearts, Rank.Three, 0),
        Card.createCard(Suit.Hearts, Rank.Four, 0),
      ];
      const longerTractorResponse = [
        Card.createCard(Suit.Hearts, Rank.Four, 0),
        Card.createCard(Suit.Hearts, Rank.Four, 1),
        Card.createCard(Suit.Hearts, Rank.Five, 0),
        Card.createCard(Suit.Hearts, Rank.Five, 1),
        Card.createCard(Suit.Hearts, Rank.Six, 0),
        Card.createCard(Suit.Hearts, Rank.Six, 1),
        Card.createCard(Suit.Hearts, Rank.King, 0),
        Card.createCard(Suit.Hearts, Rank.King, 1),
        Card.createCard(Suit.Hearts, Rank.Ace, 0),
        Card.createCard(Suit.Hearts, Rank.Ace, 1),
      ];
      expect(
        compareTrumpMultiCombos(
          longerTractorResponse,
          winningTrump,
          trumpInfo,
          leadingCards,
        ),
      ).toBe(true);
    });

    test("2nd-seat trump follow does not feed Trump 10 while 4th-seat banks Trump 10 ahead of Trump A", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Hearts };
      const hand = [
        Card.createCard(Suit.Hearts, Rank.Six, 0),
        Card.createCard(Suit.Hearts, Rank.Ten, 0),
        Card.createCard(Suit.Hearts, Rank.King, 0),
        Card.createCard(Suit.Hearts, Rank.Ace, 0),
      ];

      // 2nd seat (Bot1 following Human's Trump 4♥)
      getPlayerById(state, PlayerId.Bot1).hand = hand;
      state.currentPlayerIndex = 1;
      const leadCard = Card.createCard(Suit.Hearts, Rank.Four, 0);
      state.currentTrick = {
        plays: [{ playerId: PlayerId.Human, cards: [leadCard] }],
        winningPlayerId: PlayerId.Human,
        points: 0,
        isFinalTrick: false,
      };
      const ctx2 = createGameContext(state, PlayerId.Bot1);
      const analysis2 = analyzeSuitAvailability(
        [leadCard],
        hand,
        state.trumpInfo,
      );
      const pick2 = handleTrumpLeadValidCombos(
        analysis2,
        ctx2,
        state.trumpInfo,
        state,
        PlayerId.Bot1,
      );
      expect(pick2[0].rank).toBe(Rank.Six);

      // 4th seat (Bot3 on Team B beating opponent Human's winning 5♥)
      getPlayerById(state, PlayerId.Bot3).hand = hand;
      state.currentPlayerIndex = 3;
      state.currentTrick = {
        plays: [
          {
            playerId: PlayerId.Human,
            cards: [Card.createCard(Suit.Hearts, Rank.Five, 0)],
          },
          { playerId: PlayerId.Bot1, cards: [leadCard] },
          {
            playerId: PlayerId.Bot2,
            cards: [Card.createCard(Suit.Hearts, Rank.Three, 0)],
          },
        ],
        winningPlayerId: PlayerId.Human,
        points: 5,
        isFinalTrick: false,
      };
      const ctx4 = createGameContext(state, PlayerId.Bot3);
      const analysis4 = analyzeSuitAvailability(
        [Card.createCard(Suit.Hearts, Rank.Five, 0)],
        hand,
        state.trumpInfo,
      );
      const pick4 = handleTrumpLeadValidCombos(
        analysis4,
        ctx4,
        state.trumpInfo,
        state,
        PlayerId.Bot3,
      );
      expect(pick4[0].rank).toBe(Rank.Ten);
    });

    test("voidDecision does not ruff own teammate with Trump 10/K and ruffs void opponent with Trump A over Trump 3", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Hearts };
      const leadAce = Card.createCard(Suit.Spades, Rank.Ace, 0);

      // All-trump 4th seat with winning teammate (Bot2 leading A♠ in 4th seat for Bot2's partner Human)
      // Set Bot3 (partner Bot1) following Bot1's winning A♠
      const allTrumpHand = [
        Card.createCard(Suit.Hearts, Rank.Three, 0),
        Card.createCard(Suit.Hearts, Rank.Four, 0),
        Card.createCard(Suit.Hearts, Rank.Ten, 0),
        Card.createCard(Suit.Hearts, Rank.Ten, 1),
      ];
      getPlayerById(state, PlayerId.Bot3).hand = allTrumpHand;
      state.currentPlayerIndex = 3;
      state.currentTrick = {
        plays: [
          {
            playerId: PlayerId.Human,
            cards: [Card.createCard(Suit.Spades, Rank.Queen, 0)],
          },
          { playerId: PlayerId.Bot1, cards: [leadAce] },
          {
            playerId: PlayerId.Bot2,
            cards: [Card.createCard(Suit.Spades, Rank.Three, 0)],
          },
        ],
        winningPlayerId: PlayerId.Bot1,
        points: 0,
        isFinalTrick: false,
      };
      const ctxContribute = createGameContext(state, PlayerId.Bot3);
      const voidAnalysis = analyzeSuitAvailability(
        [leadAce],
        allTrumpHand,
        state.trumpInfo,
      );
      const contributePick = handleVoidScenario(
        voidAnalysis,
        allTrumpHand,
        ctxContribute,
        state.trumpInfo,
        state,
        PlayerId.Bot3,
      );
      expect(contributePick[0].rank).toBe(Rank.Three);

      // Opponent winning, next opponent confirmed void in Spades, no >150 trumps -> high-ruff with A♥ over 3♥
      const ruffHand = [
        Card.createCard(Suit.Hearts, Rank.Three, 0),
        Card.createCard(Suit.Hearts, Rank.Ace, 0),
        Card.createCard(Suit.Hearts, Rank.Ace, 1),
      ];
      getPlayerById(state, PlayerId.Bot1).hand = ruffHand;
      state.currentPlayerIndex = 1;
      // Record Bot2 confirmed void in Spades in prior trick
      state.tricks = [
        {
          plays: [
            {
              playerId: PlayerId.Human,
              cards: [Card.createCard(Suit.Spades, Rank.Four, 0)],
            },
            {
              playerId: PlayerId.Bot1,
              cards: [Card.createCard(Suit.Spades, Rank.Six, 0)],
            },
            {
              playerId: PlayerId.Bot2,
              cards: [Card.createCard(Suit.Clubs, Rank.Three, 0)],
            },
            {
              playerId: PlayerId.Bot3,
              cards: [Card.createCard(Suit.Spades, Rank.Seven, 0)],
            },
          ],
          winningPlayerId: PlayerId.Bot3,
          points: 0,
          isFinalTrick: false,
        },
      ];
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
      const ctxRuff = createGameContext(state, PlayerId.Bot1);
      const ruffAnalysis = analyzeSuitAvailability(
        state.currentTrick.plays[0].cards,
        ruffHand,
        state.trumpInfo,
      );
      const ruffPick = handleVoidScenario(
        ruffAnalysis,
        ruffHand,
        ctxRuff,
        state.trumpInfo,
        state,
        PlayerId.Bot1,
      );
      expect(ruffPick[0].rank).toBe(Rank.Ace);
    });

    test("multiComboFollowing: 3rd seat does not ruff winning teammate on 0-point non-final multi-combo", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Hearts };
      const leadingCards = [
        Card.createCard(Suit.Spades, Rank.Ace, 0),
        Card.createCard(Suit.Spades, Rank.Ace, 1),
        Card.createCard(Suit.Spades, Rank.King, 0),
      ];
      const bot2Hand = [
        Card.createCard(Suit.Hearts, Rank.Seven, 0),
        Card.createCard(Suit.Hearts, Rank.Seven, 1),
        Card.createCard(Suit.Hearts, Rank.Eight, 0),
        Card.createCard(Suit.Clubs, Rank.Three, 0),
        Card.createCard(Suit.Clubs, Rank.Four, 0),
        Card.createCard(Suit.Diamonds, Rank.Three, 0),
      ];
      getPlayerById(state, PlayerId.Bot2).hand = bot2Hand;
      state.currentPlayerIndex = 2;
      // Mark Bot3 void in Spades (but NOT trump void)
      state.tricks = [
        {
          plays: [
            {
              playerId: PlayerId.Human,
              cards: [Card.createCard(Suit.Spades, Rank.Three, 0)],
            },
            {
              playerId: PlayerId.Bot1,
              cards: [Card.createCard(Suit.Spades, Rank.Four, 0)],
            },
            {
              playerId: PlayerId.Bot2,
              cards: [Card.createCard(Suit.Spades, Rank.Five, 0)],
            },
            {
              playerId: PlayerId.Bot3,
              cards: [Card.createCard(Suit.Clubs, Rank.Six, 0)],
            },
          ],
          winningPlayerId: PlayerId.Bot2,
          points: 0,
          isFinalTrick: false,
        },
      ];
      state.currentTrick = {
        plays: [
          { playerId: PlayerId.Human, cards: leadingCards },
          {
            playerId: PlayerId.Bot1,
            cards: [
              Card.createCard(Suit.Spades, Rank.Six, 0),
              Card.createCard(Suit.Spades, Rank.Seven, 0),
              Card.createCard(Suit.Spades, Rank.Eight, 0),
            ],
          },
        ],
        winningPlayerId: PlayerId.Human,
        points: 0,
        isFinalTrick: false,
      };
      const context = createGameContext(state, PlayerId.Bot2);
      const res = executeMultiComboFollowingAlgorithm(
        leadingCards,
        bot2Hand,
        state,
        PlayerId.Bot2,
        context,
      );
      expect(res.strategy).toBe("disposal");
      expect(res.cards.every((c) => !isTrump(c, state.trumpInfo))).toBe(true);
    });

    test("trumpDeclaration: SmallJokerPair viable, never overrides teammate Single, guards total === 0, and reduces early weak-3-card declarations", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Dealing;
      state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.None };
      state.roundNumber = 1;
      state.dealingState = {
        cardsPerPlayer: 25,
        currentRound: 0,
        currentDealingPlayerIndex: 0,
        startingDealingPlayerIndex: 0,
        totalRounds: 0,
        completed: false,
        kittyDealt: false,
        paused: false,
      };
      const bot1 = getPlayerById(state, PlayerId.Bot1);
      bot1.hand = [
        Card.createJoker(JokerType.Small, 0),
        Card.createJoker(JokerType.Small, 1),
        Card.createCard(Suit.Spades, Rank.Two, 0),
        Card.createCard(Suit.Hearts, Rank.Two, 0),
        Card.createCard(Suit.Clubs, Rank.Two, 0),
        Card.createCard(Suit.Diamonds, Rank.Two, 0),
        Card.createCard(Suit.Spades, Rank.Ace, 0),
        Card.createCard(Suit.Clubs, Rank.Ace, 0),
      ];
      // Total === 0 should NOT produce NaN
      const decisionNoTotal = getAITrumpDeclarationDecision(
        state,
        PlayerId.Bot1,
        () => 0,
      );
      expect(decisionNoTotal.shouldDeclare).toBe(true);
      expect(decisionNoTotal.declaration?.type).toBe(
        DeclarationType.SmallJokerPair,
      );

      // Never override teammate's Single even with a huge Pair
      state.dealingState = {
        cardsPerPlayer: 25,
        currentRound: 15,
        currentDealingPlayerIndex: 0,
        startingDealingPlayerIndex: 0,
        totalRounds: 25,
        completed: false,
        kittyDealt: false,
        paused: false,
      };
      state.trumpDeclarationState = {
        currentDeclaration: {
          playerId: PlayerId.Bot3, // Bot1's teammate
          suit: Suit.Diamonds,
          rank: Rank.Two,
          type: DeclarationType.Single,
          cards: [Card.createCard(Suit.Diamonds, Rank.Two, 0)],
          timestamp: 1,
        },
        declarationHistory: [],
        declarationWindow: true,
      };
      bot1.hand = [
        Card.createCard(Suit.Spades, Rank.Two, 0),
        Card.createCard(Suit.Spades, Rank.Two, 1),
        Card.createCard(Suit.Spades, Rank.Three, 0),
        Card.createCard(Suit.Spades, Rank.Four, 0),
        Card.createCard(Suit.Spades, Rank.Five, 0),
        Card.createCard(Suit.Spades, Rank.Six, 0),
        Card.createCard(Suit.Spades, Rank.Seven, 0),
        Card.createCard(Suit.Spades, Rank.Eight, 0),
      ];
      const overrideAttempt = getAITrumpDeclarationDecision(
        state,
        PlayerId.Bot1,
        () => 0,
      );
      expect(overrideAttempt.shouldDeclare).toBe(false);

      // Weak 3-card suit early-deal declaration rate should be well below old ~97%
      state.trumpDeclarationState = {
        currentDeclaration: undefined,
        declarationHistory: [],
        declarationWindow: true,
      };
      bot1.hand = [
        Card.createCard(Suit.Hearts, Rank.Two, 0),
        Card.createCard(Suit.Hearts, Rank.Four, 0),
        Card.createCard(Suit.Hearts, Rank.Seven, 0),
        Card.createCard(Suit.Hearts, Rank.Nine, 0),
        Card.createCard(Suit.Clubs, Rank.Three, 0),
        Card.createCard(Suit.Diamonds, Rank.Five, 0),
        Card.createCard(Suit.Spades, Rank.Eight, 0),
      ];
      let declaredEarly = 0;
      const trials = 100;
      for (let t = 0; t < trials; t++) {
        const rng = createSeededRng(9000 + t);
        let declared = false;
        for (let tick = 1; tick <= 8; tick++) {
          state.dealingState = {
            cardsPerPlayer: 25,
            currentRound: 3 + tick,
            currentDealingPlayerIndex: 0,
            startingDealingPlayerIndex: 0,
            totalRounds: 25,
            completed: false,
            kittyDealt: false,
            paused: false,
          };
          if (
            getAITrumpDeclarationDecision(state, PlayerId.Bot1, rng)
              .shouldDeclare
          ) {
            declared = true;
            break;
          }
        }
        if (declared) declaredEarly++;
      }
      expect(declaredEarly).toBeLessThan(40);
    });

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

    test("runDuplicateBenchmark self-play is symmetric with avgPointsPerRound", async () => {
      const summary = await runDuplicateBenchmark(
        2,
        5500,
        defaultRuleBasedPolicy,
        defaultRuleBasedPolicy,
      );
      expect(summary.totalRuleViolations).toBe(0);
      expect(summary.policyAWins).toBe(summary.policyBWins);
      expect(summary.avgPolicyANetPointDelta).toBe(0);
      expect(summary.avgPointsPerRound).toBeGreaterThanOrEqual(0);
      expect(summary.policyAKittyCaptureDelta).toBe(0);
    });
  });
});
