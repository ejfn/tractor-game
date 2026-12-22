import { getAITrumpDeclarationDecision } from "../../../src/ai/trumpDeclaration/trumpDeclarationStrategy";
import {
  Card,
  DeclarationType,
  GamePhase,
  JokerType,
  PlayerId,
  Rank,
  Suit,
} from "../../../src/types";
import { initializeGame } from "../../../src/utils/gameInitialization";
import { createSeededRng } from "../../helpers/duplicateArena";
import { getPlayerById } from "../../helpers/gameStates";

describe("AI Trump Declaration Strategy", () => {
  test("declares BigJokerPair (No-Trump) with strong no-trump hand", () => {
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

  test("deterministically strengthens its own Single declaration into a Pair", () => {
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

  test("SmallJokerPair viable, never overrides teammate Single, guards total === 0, and reduces early weak-3-card declarations", () => {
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
    const decisionNoTotal = getAITrumpDeclarationDecision(
      state,
      PlayerId.Bot1,
      () => 0,
    );
    expect(decisionNoTotal.shouldDeclare).toBe(true);
    expect(decisionNoTotal.declaration?.type).toBe(
      DeclarationType.SmallJokerPair,
    );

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
        playerId: PlayerId.Bot3,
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
          getAITrumpDeclarationDecision(state, PlayerId.Bot1, rng).shouldDeclare
        ) {
          declared = true;
          break;
        }
      }
      if (declared) declaredEarly++;
    }
    expect(declaredEarly).toBeLessThan(40);
  });
});
