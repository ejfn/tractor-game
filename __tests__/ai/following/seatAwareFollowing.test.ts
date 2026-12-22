import { createGameContext } from "../../../src/ai/aiGameContext";
import { getAIMove } from "../../../src/ai/aiLogic";
import { analyzeSuitAvailability } from "../../../src/ai/following/suitAvailabilityAnalysis";
import { handleTrumpLeadValidCombos } from "../../../src/ai/following/validCombosDecision";
import { handleVoidScenario } from "../../../src/ai/following/voidDecision";
import { Card, GamePhase, PlayerId, Rank, Suit } from "../../../src/types";
import { initializeGame } from "../../../src/utils/gameInitialization";
import { getPlayerById } from "../../helpers/gameStates";

describe("Seat-aware following, ruffing, and suit-shortening discards", () => {
  it("4th seat wins cheaply with 6♠ over 5♠ (saving A♠)", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.Playing;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Hearts };
    state.currentPlayerIndex = 3;
    state.currentTrick = {
      plays: [
        {
          playerId: PlayerId.Human,
          cards: [Card.createCard(Suit.Spades, Rank.Five, 0)],
        },
        {
          playerId: PlayerId.Bot1,
          cards: [Card.createCard(Suit.Spades, Rank.Three, 0)],
        },
        {
          playerId: PlayerId.Bot2,
          cards: [Card.createCard(Suit.Spades, Rank.Four, 0)],
        },
      ],
      winningPlayerId: PlayerId.Human,
      points: 5,
    };
    state.players[3].hand = [
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Ace, 0),
      Card.createCard(Suit.Spades, Rank.Three, 1),
    ];

    const move = getAIMove(state, PlayerId.Bot3);
    expect(move).toHaveLength(1);
    expect(move[0].rank).toBe(Rank.Six);
  });

  it("2nd seat avoids feeding beatable K♠/10♠ into 3rd/4th seat", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.Playing;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Hearts };
    state.currentPlayerIndex = 1;
    state.currentTrick = {
      plays: [
        {
          playerId: PlayerId.Human,
          cards: [Card.createCard(Suit.Spades, Rank.Seven, 0)],
        },
      ],
      winningPlayerId: PlayerId.Human,
      points: 0,
    };
    state.players[1].hand = [
      Card.createCard(Suit.Spades, Rank.King, 0),
      Card.createCard(Suit.Spades, Rank.Ten, 0),
      Card.createCard(Suit.Spades, Rank.Three, 0),
    ];

    const move = getAIMove(state, PlayerId.Bot1);
    expect(move).toHaveLength(1);
    expect(move[0].rank).toBe(Rank.Three);
  });

  it("3rd seat protects vulnerable teammate 10♠ lead with unbeatable A♠ (no ruff threat)", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.Playing;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Hearts };
    state.currentPlayerIndex = 2;
    state.currentTrick = {
      plays: [
        {
          playerId: PlayerId.Human,
          cards: [Card.createCard(Suit.Spades, Rank.Ten, 0)],
        },
        {
          playerId: PlayerId.Bot1,
          cards: [Card.createCard(Suit.Spades, Rank.Three, 0)],
        },
      ],
      winningPlayerId: PlayerId.Human,
      points: 10,
    };
    state.players[2].hand = [
      Card.createCard(Suit.Spades, Rank.Ace, 0),
      Card.createCard(Suit.Spades, Rank.Four, 0),
    ];

    const move = getAIMove(state, PlayerId.Bot2);
    expect(move).toHaveLength(1);
    expect(move[0].rank).toBe(Rank.Ace);
  });

  it("3rd seat does NOT ruff own teammate on 0-pt non-final trick when 0-pt off-suit sluff exists", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.Playing;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Hearts };
    state.currentPlayerIndex = 2;
    state.currentTrick = {
      plays: [
        {
          playerId: PlayerId.Human,
          cards: [Card.createCard(Suit.Spades, Rank.Nine, 0)],
        },
        {
          playerId: PlayerId.Bot1,
          cards: [Card.createCard(Suit.Spades, Rank.Three, 0)],
        },
      ],
      winningPlayerId: PlayerId.Human,
      points: 0,
    };
    state.players[2].hand = [
      Card.createCard(Suit.Hearts, Rank.Three, 0),
      Card.createCard(Suit.Clubs, Rank.Four, 0),
      Card.createCard(Suit.Diamonds, Rank.Seven, 0),
    ];

    const move = getAIMove(state, PlayerId.Bot2);
    expect(move).toHaveLength(1);
    expect(move[0].suit).not.toBe(Suit.Hearts);
  });

  it("4th seat ruffs a 5-point tractor and a 0-point final-trick tractor", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.Playing;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Hearts };
    state.currentPlayerIndex = 3;
    state.currentTrick = {
      plays: [
        {
          playerId: PlayerId.Human,
          cards: [
            Card.createCard(Suit.Spades, Rank.Five, 0),
            Card.createCard(Suit.Spades, Rank.Five, 1),
            Card.createCard(Suit.Spades, Rank.Six, 0),
            Card.createCard(Suit.Spades, Rank.Six, 1),
          ],
        },
        {
          playerId: PlayerId.Bot1,
          cards: [
            Card.createCard(Suit.Spades, Rank.Seven, 0),
            Card.createCard(Suit.Spades, Rank.Seven, 1),
            Card.createCard(Suit.Spades, Rank.Eight, 0),
            Card.createCard(Suit.Spades, Rank.Eight, 1),
          ],
        },
        {
          playerId: PlayerId.Bot2,
          cards: [
            Card.createCard(Suit.Spades, Rank.Three, 0),
            Card.createCard(Suit.Spades, Rank.Three, 1),
            Card.createCard(Suit.Spades, Rank.Four, 0),
            Card.createCard(Suit.Spades, Rank.Four, 1),
          ],
        },
      ],
      winningPlayerId: PlayerId.Human,
      points: 5,
    };
    state.players[3].hand = [
      Card.createCard(Suit.Hearts, Rank.Three, 0),
      Card.createCard(Suit.Hearts, Rank.Three, 1),
      Card.createCard(Suit.Hearts, Rank.Four, 0),
      Card.createCard(Suit.Hearts, Rank.Four, 1),
      Card.createCard(Suit.Clubs, Rank.Three, 0),
      Card.createCard(Suit.Clubs, Rank.Four, 0),
      Card.createCard(Suit.Clubs, Rank.Six, 0),
      Card.createCard(Suit.Clubs, Rank.Seven, 0),
    ];

    const move = getAIMove(state, PlayerId.Bot3);
    expect(move).toHaveLength(4);
    expect(move.every((c) => c.suit === Suit.Hearts)).toBe(true);
  });

  it("prefers suit-shortening singleton discard over lower card in a long suit", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.Playing;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Hearts };
    state.currentPlayerIndex = 3;
    state.currentTrick = {
      plays: [
        {
          playerId: PlayerId.Human,
          cards: [Card.createCard(Suit.Spades, Rank.Nine, 0)],
        },
        {
          playerId: PlayerId.Bot1,
          cards: [Card.createCard(Suit.Spades, Rank.Three, 0)],
        },
        {
          playerId: PlayerId.Bot2,
          cards: [Card.createCard(Suit.Spades, Rank.Four, 0)],
        },
      ],
      winningPlayerId: PlayerId.Human,
      points: 0,
    };
    state.players[3].hand = [
      Card.createCard(Suit.Hearts, Rank.Two, 0),
      Card.createCard(Suit.Clubs, Rank.Three, 0),
      Card.createCard(Suit.Clubs, Rank.Four, 0),
      Card.createCard(Suit.Clubs, Rank.Six, 0),
      Card.createCard(Suit.Clubs, Rank.Seven, 0),
      Card.createCard(Suit.Diamonds, Rank.Eight, 0),
    ];

    const move = getAIMove(state, PlayerId.Bot3);
    expect(move).toHaveLength(1);
    expect(move[0].suit).toBe(Suit.Diamonds);
    expect(move[0].rank).toBe(Rank.Eight);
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

    const ruffHand = [
      Card.createCard(Suit.Hearts, Rank.Three, 0),
      Card.createCard(Suit.Hearts, Rank.Ace, 0),
      Card.createCard(Suit.Hearts, Rank.Ace, 1),
    ];
    getPlayerById(state, PlayerId.Bot1).hand = ruffHand;
    state.currentPlayerIndex = 1;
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
});
