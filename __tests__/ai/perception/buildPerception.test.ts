import { createMemoryContext } from "../../../src/ai/aiCardMemory";
import {
  createGameContext,
  getRemainingUnseenCards,
} from "../../../src/ai/aiGameContext";
import { buildLLMUserPrompt } from "../../../src/ai/llm/llmGamePrompt";
import {
  buildAIPerception,
  evaluateTeammateWinSafety,
  getSuitRuffThreat,
  isComboUnbeatableFromPerception,
  isFutureBoss,
} from "../../../src/ai/perception";
import { isTrump } from "../../../src/game/cardValue";
import { isComboUnbeatable } from "../../../src/game/multiComboValidation";
import { classifyComboType } from "../../../src/game/publicCardTracking";
import {
  Card,
  ComboType,
  DeclarationType,
  GamePhase,
  JokerType,
  PlayerId,
  Rank,
  Suit,
  TeamId,
} from "../../../src/types";
import { initializeGame } from "../../../src/utils/gameInitialization";
import { getPlayerById } from "../../helpers/gameStates";
import { createCompletedTrick } from "../../helpers/tricks";

describe("AIPerception & Public-Info Card Counting", () => {
  describe("2-deck unseen card counting & No-Trump group generation", () => {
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

  describe("Public-information isolation & inference", () => {
    it("computes single-pass public-information-only perception identical under hidden-hand & non-banker kitty swaps", () => {
      const stateA = initializeGame();
      stateA.gamePhase = GamePhase.Playing;
      stateA.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
      stateA.roundStartingPlayerIndex = 0; // Human is banker
      stateA.currentPlayerIndex = 1; // Bot1 observes (NOT banker)
      stateA.players[1].hand = [
        Card.createCard(Suit.Hearts, Rank.Ace, 0),
        Card.createCard(Suit.Hearts, Rank.King, 0),
        Card.createCard(Suit.Clubs, Rank.Five, 0),
      ];
      stateA.players[0].hand = [Card.createCard(Suit.Hearts, Rank.Ace, 1)];
      stateA.players[2].hand = [Card.createCard(Suit.Hearts, Rank.Ten, 0)];
      stateA.players[3].hand = [Card.createCard(Suit.Diamonds, Rank.King, 0)];
      stateA.kittyCards = [Card.createCard(Suit.Hearts, Rank.Ten, 1)];

      const stateB = initializeGame();
      stateB.gamePhase = GamePhase.Playing;
      stateB.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
      stateB.roundStartingPlayerIndex = 0;
      stateB.currentPlayerIndex = 1;
      stateB.players[1].hand = [...stateA.players[1].hand];
      stateB.players[0].hand = [Card.createCard(Suit.Diamonds, Rank.Three, 0)];
      stateB.players[2].hand = [Card.createCard(Suit.Clubs, Rank.Three, 0)];
      stateB.players[3].hand = [Card.createCard(Suit.Clubs, Rank.Four, 0)];
      stateB.kittyCards = [Card.createCard(Suit.Diamonds, Rank.Four, 0)];

      const pA = buildAIPerception(stateA, PlayerId.Bot1);
      const pB = buildAIPerception(stateB, PlayerId.Bot1);

      expect(pA.visibleKittyCards).toHaveLength(0);
      expect(pB.visibleKittyCards).toHaveLength(0);
      expect(pA.unseenPointsBySuit.get(Suit.Hearts)).toBe(
        pB.unseenPointsBySuit.get(Suit.Hearts),
      );
      expect(pA.unseenBySuit.get(Suit.Hearts)?.length).toBe(
        pB.unseenBySuit.get(Suit.Hearts)?.length,
      );
      expect(pA.futureBossCardIds).toEqual(pB.futureBossCardIds);

      // Banker (Human) DOES see kitty cards during Playing (and sees reduced unseen points)
      const bankerPerception = buildAIPerception(stateA, PlayerId.Human);
      expect(bankerPerception.visibleKittyCards).toHaveLength(1);
      expect(bankerPerception.unseenPointsBySuit.get(Suit.Hearts)).toBe(
        50 - 10,
      );

      // During KittySwap, banker must NOT double-count kittyCards (still holds dealt cards)
      const swapState = initializeGame();
      swapState.gamePhase = GamePhase.KittySwap;
      swapState.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
      swapState.roundStartingPlayerIndex = 0;
      swapState.players[0].hand = [Card.createCard(Suit.Hearts, Rank.Ten, 1)];
      swapState.kittyCards = [Card.createCard(Suit.Hearts, Rank.Ten, 1)];
      const swapPerception = buildAIPerception(swapState, PlayerId.Human);
      expect(swapPerception.visibleKittyCards).toHaveLength(0);
      expect(swapPerception.unseenPointsBySuit.get(Suit.Hearts)).toBe(40);
    });

    it("deduces count-based voids for both suited (36-trump) and No-Trump (12-trump) rounds", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.None };
      state.roundStartingPlayerIndex = 0;
      state.players[0].hand = [
        Card.createJoker(JokerType.Big, 0),
        Card.createJoker(JokerType.Big, 1),
        Card.createJoker(JokerType.Small, 0),
        Card.createJoker(JokerType.Small, 1),
      ];
      state.tricks = [
        createCompletedTrick(
          PlayerId.Human,
          [Card.createCard(Suit.Spades, Rank.Two, 0)],
          [
            {
              playerId: PlayerId.Bot1,
              cards: [Card.createCard(Suit.Spades, Rank.Two, 1)],
            },
            {
              playerId: PlayerId.Bot2,
              cards: [Card.createCard(Suit.Hearts, Rank.Two, 0)],
            },
            {
              playerId: PlayerId.Bot3,
              cards: [Card.createCard(Suit.Hearts, Rank.Two, 1)],
            },
          ],
          PlayerId.Human,
        ),
        createCompletedTrick(
          PlayerId.Human,
          [Card.createCard(Suit.Clubs, Rank.Two, 0)],
          [
            {
              playerId: PlayerId.Bot1,
              cards: [Card.createCard(Suit.Clubs, Rank.Two, 1)],
            },
            {
              playerId: PlayerId.Bot2,
              cards: [Card.createCard(Suit.Diamonds, Rank.Two, 0)],
            },
            {
              playerId: PlayerId.Bot3,
              cards: [Card.createCard(Suit.Diamonds, Rank.Two, 1)],
            },
          ],
          PlayerId.Human,
        ),
      ];

      const perception = buildAIPerception(state, PlayerId.Human);
      expect(perception.isNoTrump).toBe(true);
      expect(perception.unseenTrumps).toHaveLength(0);
      expect(perception.allOpponentsTrumpVoid).toBe(true);
      expect(perception.players[PlayerId.Bot1].trumpVoid).toBe(true);
      expect(perception.players[PlayerId.Bot2].trumpVoid).toBe(true);
      expect(perception.players[PlayerId.Bot3].trumpVoid).toBe(true);
    });

    it("tracks pair-voids, tractor-voids, non-lead trump pairs, and routes trump-rank cards to Suit.None in suitDistribution", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
      state.tricks = [
        createCompletedTrick(
          PlayerId.Human,
          [
            Card.createCard(Suit.Hearts, Rank.Ace, 0),
            Card.createCard(Suit.Hearts, Rank.Ace, 1),
          ],
          [
            {
              playerId: PlayerId.Bot1,
              cards: [
                Card.createCard(Suit.Hearts, Rank.Three, 0),
                Card.createCard(Suit.Hearts, Rank.Four, 0),
              ],
            },
            {
              playerId: PlayerId.Bot2,
              cards: [
                Card.createCard(Suit.Hearts, Rank.King, 0),
                Card.createCard(Suit.Hearts, Rank.King, 1),
              ],
            },
            {
              playerId: PlayerId.Bot3,
              cards: [
                Card.createCard(Suit.Diamonds, Rank.Two, 0),
                Card.createCard(Suit.Diamonds, Rank.Two, 1),
              ],
            },
          ],
          PlayerId.Bot3,
        ),
        createCompletedTrick(
          PlayerId.Human,
          [
            Card.createCard(Suit.Diamonds, Rank.Five, 0),
            Card.createCard(Suit.Diamonds, Rank.Five, 1),
            Card.createCard(Suit.Diamonds, Rank.Six, 0),
            Card.createCard(Suit.Diamonds, Rank.Six, 1),
          ],
          [
            {
              playerId: PlayerId.Bot1,
              cards: [
                Card.createCard(Suit.Diamonds, Rank.Seven, 0),
                Card.createCard(Suit.Diamonds, Rank.Seven, 1),
                Card.createCard(Suit.Diamonds, Rank.Eight, 0),
                Card.createCard(Suit.Diamonds, Rank.Nine, 0),
              ],
            },
            {
              playerId: PlayerId.Bot2,
              cards: [
                Card.createCard(Suit.Diamonds, Rank.Jack, 0),
                Card.createCard(Suit.Diamonds, Rank.Queen, 0),
                Card.createCard(Suit.Diamonds, Rank.King, 0),
                Card.createCard(Suit.Diamonds, Rank.Ace, 0),
              ],
            },
            {
              playerId: PlayerId.Bot3,
              cards: [
                Card.createCard(Suit.Diamonds, Rank.Three, 0),
                Card.createCard(Suit.Diamonds, Rank.Four, 0),
                Card.createCard(Suit.Diamonds, Rank.Ten, 0),
                Card.createCard(Suit.Diamonds, Rank.Jack, 1),
              ],
            },
          ],
          PlayerId.Human,
        ),
      ];

      const memory = createMemoryContext(state);
      expect(memory.leadTrumpPairsPlayed).toBe(0);
      expect(memory.trumpPairsPlayed).toBe(1);
      expect(memory.suitDistribution[Suit.None]).toBe(2);
      expect(memory.suitDistribution[Suit.Diamonds]).toBe(16);
      expect(
        memory.playerMemories[PlayerId.Bot1].pairVoidSuits?.has(Suit.Hearts),
      ).toBe(true);
      expect(
        memory.playerMemories[PlayerId.Bot2].pairVoidSuits?.has(Suit.Hearts),
      ).toBe(false);
      expect(
        memory.playerMemories[PlayerId.Bot1].tractorVoidSuits?.has(
          Suit.Diamonds,
        ),
      ).toBe(true);
      expect(
        memory.playerMemories[PlayerId.Bot1].pairVoidSuits?.has(Suit.Diamonds),
      ).toBe(true);
    });

    it("pins declarationHistory cards until played and marks banker burial uncertainty", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Hearts };
      state.roundStartingPlayerIndex = 0;
      const bot1Declared = Card.createCard(Suit.Hearts, Rank.Two, 0);
      const bankerDeclared = Card.createCard(Suit.Spades, Rank.Two, 0);
      state.trumpDeclarationState = {
        declarationWindow: false,
        declarationHistory: [
          {
            playerId: PlayerId.Human,
            rank: Rank.Two,
            suit: Suit.Spades,
            type: DeclarationType.Single,
            cards: [bankerDeclared],
            timestamp: 1,
          },
          {
            playerId: PlayerId.Bot1,
            rank: Rank.Two,
            suit: Suit.Hearts,
            type: DeclarationType.Single,
            cards: [bot1Declared],
            timestamp: 2,
          },
        ],
      };

      const p1 = buildAIPerception(state, PlayerId.Bot2);
      expect(p1.players[PlayerId.Bot1].pinnedCards).toHaveLength(1);
      expect(p1.players[PlayerId.Bot1].pinnedCards[0].isCertain).toBe(true);
      expect(p1.players[PlayerId.Bot1].knownMinTrumps).toBe(1);
      expect(p1.players[PlayerId.Human].pinnedCards).toHaveLength(1);
      expect(p1.players[PlayerId.Human].pinnedCards[0].isCertain).toBe(false);

      state.tricks = [
        createCompletedTrick(
          PlayerId.Bot1,
          [bot1Declared],
          [
            {
              playerId: PlayerId.Bot2,
              cards: [Card.createCard(Suit.Hearts, Rank.Three, 0)],
            },
            {
              playerId: PlayerId.Bot3,
              cards: [Card.createCard(Suit.Hearts, Rank.Four, 0)],
            },
            {
              playerId: PlayerId.Human,
              cards: [Card.createCard(Suit.Hearts, Rank.Five, 0)],
            },
          ],
          PlayerId.Bot1,
        ),
      ];
      const p2 = buildAIPerception(state, PlayerId.Bot2);
      expect(p2.players[PlayerId.Bot1].pinnedCards).toHaveLength(0);
      expect(p2.players[PlayerId.Bot1].knownMinTrumps).toBe(0);
    });

    it("detects promoted future bosses, trump unbeatability, and ComboType.MultiCombo cleanly", () => {
      const trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = trumpInfo;
      state.tricks = [
        createCompletedTrick(
          PlayerId.Human,
          [Card.createCard(Suit.Hearts, Rank.Ace, 0)],
          [
            {
              playerId: PlayerId.Bot1,
              cards: [Card.createCard(Suit.Hearts, Rank.Three, 0)],
            },
            {
              playerId: PlayerId.Bot2,
              cards: [Card.createCard(Suit.Hearts, Rank.Ace, 1)],
            },
            {
              playerId: PlayerId.Bot3,
              cards: [Card.createCard(Suit.Hearts, Rank.Four, 0)],
            },
          ],
          PlayerId.Human,
        ),
      ];
      const kingH = Card.createCard(Suit.Hearts, Rank.King, 0);
      const bigJoker = Card.createJoker(JokerType.Big, 0);
      const smallJoker = Card.createJoker(JokerType.Small, 0);
      state.players[0].hand = [kingH, bigJoker, smallJoker];

      const perception = buildAIPerception(state, PlayerId.Human);
      expect(isFutureBoss(kingH, perception)).toBe(true);
      expect(
        isComboUnbeatableFromPerception(
          { type: ComboType.Single, cards: [bigJoker], value: 0 },
          Suit.None,
          perception,
        ),
      ).toBe(true);
      expect(
        isComboUnbeatable(
          { type: ComboType.Single, cards: [bigJoker], value: 0 },
          Suit.None,
          perception.playedCards,
          state.players[0].hand,
          trumpInfo,
          [],
        ),
      ).toBe(true);

      expect(
        classifyComboType(
          [
            Card.createCard(Suit.Hearts, Rank.Ace, 0),
            Card.createCard(Suit.Hearts, Rank.Ace, 1),
            Card.createCard(Suit.Hearts, Rank.King, 0),
          ],
          trumpInfo,
        ),
      ).toBe(ComboType.MultiCombo);
      expect(
        classifyComboType(
          [
            Card.createCard(Suit.Hearts, Rank.Ace, 0),
            Card.createCard(Suit.Clubs, Rank.King, 0),
          ],
          trumpInfo,
        ),
      ).toBe(ComboType.Invalid);
    });

    it("recognizes trump-void opponents as unable to ruff and Big Joker as immune in teammate safety", () => {
      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
      state.teams = [
        { id: TeamId.A, currentRank: Rank.Two, points: 0, isDefending: true },
        { id: TeamId.B, currentRank: Rank.Two, points: 0, isDefending: false },
      ];
      state.tricks = [
        createCompletedTrick(
          PlayerId.Human,
          [Card.createCard(Suit.Hearts, Rank.Three, 0)],
          [
            {
              playerId: PlayerId.Bot1,
              cards: [Card.createCard(Suit.Hearts, Rank.Four, 0)],
            },
            {
              playerId: PlayerId.Bot2,
              cards: [Card.createCard(Suit.Hearts, Rank.Six, 0)],
            },
            {
              playerId: PlayerId.Bot3,
              cards: [Card.createCard(Suit.Clubs, Rank.Three, 0)],
            },
          ],
          PlayerId.Bot2,
        ),
        createCompletedTrick(
          PlayerId.Human,
          [Card.createCard(Suit.Spades, Rank.Three, 0)],
          [
            {
              playerId: PlayerId.Bot1,
              cards: [Card.createCard(Suit.Spades, Rank.Four, 0)],
            },
            {
              playerId: PlayerId.Bot2,
              cards: [Card.createCard(Suit.Spades, Rank.Six, 0)],
            },
            {
              playerId: PlayerId.Bot3,
              cards: [Card.createCard(Suit.Diamonds, Rank.Three, 0)],
            },
          ],
          PlayerId.Bot2,
        ),
      ];
      state.currentPlayerIndex = 2;
      state.currentTrick = {
        plays: [
          {
            playerId: PlayerId.Human,
            cards: [Card.createCard(Suit.Hearts, Rank.Ace, 0)],
          },
          {
            playerId: PlayerId.Bot1,
            cards: [Card.createCard(Suit.Hearts, Rank.Seven, 0)],
          },
        ],
        winningPlayerId: PlayerId.Human,
        points: 0,
      };
      state.players[2].hand = [Card.createCard(Suit.Hearts, Rank.Ten, 0)];

      const ctx = createGameContext(state, PlayerId.Bot2);
      const perception = ctx.perception;
      expect(perception).toBeDefined();
      if (!perception) return;

      const ruffThreat = getSuitRuffThreat(Suit.Hearts, perception);
      expect(ruffThreat.voidRuffOpponents).toEqual([]);
      expect(ruffThreat.remainingOpponentCanRuff).toBe(false);

      const safety = evaluateTeammateWinSafety(perception);
      expect(safety.isSafe).toBe(true);

      const prompt = buildLLMUserPrompt(
        state,
        PlayerId.Bot2,
        state.players[2].hand,
        ctx,
      );
      expect(prompt.user).toContain("10♥");
    });
  });
});
