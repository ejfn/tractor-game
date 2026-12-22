import { createGameContext } from "../../../src/ai/aiGameContext";
import { detectCandidateLeads } from "../../../src/ai/leading/candidateLeadDetection";
import { collectLeadingContext } from "../../../src/ai/leading/leadingContext";
import {
  scoreNonTrumpLead,
  scoreTrumpLead,
} from "../../../src/ai/leading/leadingScoring";
import {
  Card,
  ComboType,
  GamePhase,
  PlayerId,
  Rank,
  Suit,
} from "../../../src/types";
import { initializeGame } from "../../../src/utils/gameInitialization";
import { createCompletedTrick } from "../../helpers/tricks";

describe("EV-based leading scoring and candidate detection", () => {
  it("allows strong/long trump hands to pull trump directly (no rigid >15 gate)", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.Playing;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
    state.currentPlayerIndex = 0;
    state.currentTrick = null;
    state.players[0].hand = [
      Card.createCard(Suit.Spades, Rank.Nine, 0),
      Card.createCard(Suit.Spades, Rank.Nine, 1),
      Card.createCard(Suit.Spades, Rank.Eight, 0),
      Card.createCard(Suit.Spades, Rank.Seven, 0),
      Card.createCard(Suit.Spades, Rank.Six, 0),
      Card.createCard(Suit.Spades, Rank.Four, 0),
      Card.createCard(Suit.Spades, Rank.Three, 0),
      Card.createCard(Suit.Spades, Rank.Queen, 0),
      Card.createCard(Suit.Hearts, Rank.Ace, 0),
      Card.createCard(Suit.Clubs, Rank.Four, 0),
      Card.createCard(Suit.Clubs, Rank.Three, 0),
    ];

    const ctx = createGameContext(state, PlayerId.Human);
    const leadCtx = collectLeadingContext(state, PlayerId.Human, ctx);
    const candidates = detectCandidateLeads(
      state.players[0].hand,
      state,
      PlayerId.Human,
      state.trumpInfo,
      ctx.perception,
    );
    const trumpPair = candidates.find(
      (c) =>
        c.metadata.isTrump &&
        c.type === ComboType.Pair &&
        c.cards[0].rank === Rank.Nine,
    );
    expect(trumpPair).toBeDefined();
    if (!trumpPair) return;
    const trumpScore = scoreTrumpLead(trumpPair, state.trumpInfo, leadCtx);
    expect(trumpScore.score).toBeGreaterThan(0);

    const voidState = initializeGame();
    voidState.gamePhase = GamePhase.Playing;
    voidState.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
    voidState.players[0].hand = [...state.players[0].hand];
    voidState.tricks = [
      createCompletedTrick(
        PlayerId.Human,
        [Card.createCard(Suit.Spades, Rank.Five, 0)],
        [
          {
            playerId: PlayerId.Bot1,
            cards: [Card.createCard(Suit.Diamonds, Rank.Three, 0)],
          },
          {
            playerId: PlayerId.Bot2,
            cards: [Card.createCard(Suit.Diamonds, Rank.Four, 0)],
          },
          {
            playerId: PlayerId.Bot3,
            cards: [Card.createCard(Suit.Diamonds, Rank.Six, 0)],
          },
        ],
        PlayerId.Human,
      ),
    ];
    const voidCtx = createGameContext(voidState, PlayerId.Human);
    const voidLeadCtx = collectLeadingContext(
      voidState,
      PlayerId.Human,
      voidCtx,
    );
    const voidTrumpScore = scoreTrumpLead(
      trumpPair,
      voidState.trumpInfo,
      voidLeadCtx,
    );
    expect(voidTrumpScore.score).toBeLessThan(trumpScore.score - 25);
  });

  it("penalizes single-opponent ruff threats even on >=2-pair multi-combos/tractors, and skips when trump-void", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.Playing;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
    state.tricks = [
      createCompletedTrick(
        PlayerId.Human,
        [Card.createCard(Suit.Hearts, Rank.Three, 0)],
        [
          {
            playerId: PlayerId.Bot1,
            cards: [Card.createCard(Suit.Clubs, Rank.Three, 0)],
          },
          {
            playerId: PlayerId.Bot2,
            cards: [Card.createCard(Suit.Hearts, Rank.Four, 0)],
          },
          {
            playerId: PlayerId.Bot3,
            cards: [Card.createCard(Suit.Hearts, Rank.Six, 0)],
          },
        ],
        PlayerId.Bot3,
      ),
    ];
    const tractorCandidate = {
      type: ComboType.Tractor,
      cards: [
        Card.createCard(Suit.Hearts, Rank.Queen, 0),
        Card.createCard(Suit.Hearts, Rank.Queen, 1),
        Card.createCard(Suit.Hearts, Rank.Jack, 0),
        Card.createCard(Suit.Hearts, Rank.Jack, 1),
      ],
      metadata: {
        suit: Suit.Hearts,
        length: 4,
        points: 0,
        isUnbeatable: false,
        totalPairs: 2,
        isTrump: false,
      },
    };
    state.players[0].hand = [...tractorCandidate.cards];

    const ctxRuff = createGameContext(state, PlayerId.Human);
    const leadCtxRuff = collectLeadingContext(state, PlayerId.Human, ctxRuff);
    expect(leadCtxRuff.opponents.ruffThreatSuits.has(Suit.Hearts)).toBe(true);
    const scoreWithRuff = scoreNonTrumpLead(
      tractorCandidate,
      state.trumpInfo,
      leadCtxRuff,
    );

    state.tricks.push(
      createCompletedTrick(
        PlayerId.Human,
        [Card.createCard(Suit.Spades, Rank.Three, 0)],
        [
          {
            playerId: PlayerId.Bot1,
            cards: [Card.createCard(Suit.Diamonds, Rank.Three, 0)],
          },
          {
            playerId: PlayerId.Bot2,
            cards: [Card.createCard(Suit.Spades, Rank.Four, 0)],
          },
          {
            playerId: PlayerId.Bot3,
            cards: [Card.createCard(Suit.Spades, Rank.Six, 0)],
          },
        ],
        PlayerId.Bot3,
      ),
    );
    const ctxNoRuff = createGameContext(state, PlayerId.Human);
    const leadCtxNoRuff = collectLeadingContext(
      state,
      PlayerId.Human,
      ctxNoRuff,
    );
    expect(leadCtxNoRuff.opponents.ruffThreatSuits.has(Suit.Hearts)).toBe(
      false,
    );
    const scoreNoRuff = scoreNonTrumpLead(
      tractorCandidate,
      state.trumpInfo,
      leadCtxNoRuff,
    );
    expect(scoreNoRuff.score).toBeGreaterThan(scoreWithRuff.score + 30);
  });

  it("penalizes single 5s vs 3/4, scores promoted unbeatable K equal to A, and emits trimmed multi-combos", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.Playing;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
    state.players[0].hand = [
      Card.createCard(Suit.Hearts, Rank.Five, 0),
      Card.createCard(Suit.Hearts, Rank.Three, 0),
      Card.createCard(Suit.Hearts, Rank.Four, 0),
      Card.createCard(Suit.Clubs, Rank.Ace, 0),
      Card.createCard(Suit.Clubs, Rank.Ace, 1),
      Card.createCard(Suit.Clubs, Rank.King, 0),
      Card.createCard(Suit.Clubs, Rank.Jack, 0),
      Card.createCard(Suit.Clubs, Rank.Jack, 1),
    ];
    state.tricks = [
      createCompletedTrick(
        PlayerId.Human,
        [Card.createCard(Suit.Clubs, Rank.King, 1)],
        [
          {
            playerId: PlayerId.Bot1,
            cards: [Card.createCard(Suit.Diamonds, Rank.Three, 0)],
          },
          {
            playerId: PlayerId.Bot2,
            cards: [Card.createCard(Suit.Clubs, Rank.Queen, 0)],
          },
          {
            playerId: PlayerId.Bot3,
            cards: [Card.createCard(Suit.Clubs, Rank.Queen, 1)],
          },
        ],
        PlayerId.Human,
      ),
      createCompletedTrick(
        PlayerId.Human,
        [Card.createCard(Suit.Hearts, Rank.Ace, 0)],
        [
          {
            playerId: PlayerId.Bot1,
            cards: [Card.createCard(Suit.Hearts, Rank.Six, 0)],
          },
          {
            playerId: PlayerId.Bot2,
            cards: [Card.createCard(Suit.Hearts, Rank.Ace, 1)],
          },
          {
            playerId: PlayerId.Bot3,
            cards: [Card.createCard(Suit.Hearts, Rank.Seven, 0)],
          },
        ],
        PlayerId.Human,
      ),
    ];

    const ctx = createGameContext(state, PlayerId.Human);
    const leadCtx = collectLeadingContext(state, PlayerId.Human, ctx);

    const fiveScore = scoreNonTrumpLead(
      {
        type: ComboType.Single,
        cards: [Card.createCard(Suit.Hearts, Rank.Five, 0)],
        metadata: {
          suit: Suit.Hearts,
          length: 1,
          points: 5,
          isUnbeatable: false,
          totalPairs: 0,
          isTrump: false,
        },
      },
      state.trumpInfo,
      leadCtx,
    );
    const threeScore = scoreNonTrumpLead(
      {
        type: ComboType.Single,
        cards: [Card.createCard(Suit.Hearts, Rank.Three, 0)],
        metadata: {
          suit: Suit.Hearts,
          length: 1,
          points: 0,
          isUnbeatable: false,
          totalPairs: 0,
          isTrump: false,
        },
      },
      state.trumpInfo,
      leadCtx,
    );
    expect(threeScore.score).toBeGreaterThan(fiveScore.score);

    const unbeatableAScore = scoreNonTrumpLead(
      {
        type: ComboType.Single,
        cards: [Card.createCard(Suit.Diamonds, Rank.Ace, 0)],
        metadata: {
          suit: Suit.Diamonds,
          length: 1,
          points: 0,
          isUnbeatable: true,
          totalPairs: 0,
          isTrump: false,
        },
      },
      state.trumpInfo,
      leadCtx,
    );
    const unbeatableQScore = scoreNonTrumpLead(
      {
        type: ComboType.Single,
        cards: [Card.createCard(Suit.Diamonds, Rank.Queen, 0)],
        metadata: {
          suit: Suit.Diamonds,
          length: 1,
          points: 0,
          isUnbeatable: true,
          totalPairs: 0,
          isTrump: false,
        },
      },
      state.trumpInfo,
      leadCtx,
    );
    expect(
      Math.abs(unbeatableAScore.score - unbeatableQScore.score),
    ).toBeLessThan(10);

    const candidates = detectCandidateLeads(
      state.players[0].hand,
      state,
      PlayerId.Human,
      state.trumpInfo,
      ctx.perception,
    );
    const clubMultiCombos = candidates.filter(
      (c) => c.type === ComboType.MultiCombo && c.metadata.suit === Suit.Clubs,
    );
    expect(clubMultiCombos.some((c) => c.metadata.points === 0)).toBe(true);
    const clubAcePair = candidates.find(
      (c) =>
        c.type === ComboType.Pair &&
        c.metadata.suit === Suit.Clubs &&
        c.cards[0].rank === Rank.Ace,
    );
    expect(clubAcePair?.metadata.isUnbeatable).toBe(true);
  });
});
