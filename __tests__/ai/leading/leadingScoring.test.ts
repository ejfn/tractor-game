import { createGameContext } from "../../../src/ai/aiGameContext";
import { detectCandidateLeads } from "../../../src/ai/leading/candidateLeadDetection";
import { collectLeadingContext } from "../../../src/ai/leading/leadingContext";
import {
  scoreNonTrumpLead,
  scoreTrumpLead,
} from "../../../src/ai/leading/leadingScoring";
import { selectLeadingPlay } from "../../../src/ai/leading/leadingStrategy";
import { canRunBeliefSearch } from "../../../src/ai/search";
import {
  Card,
  ComboType,
  GamePhase,
  GameState,
  JokerType,
  PlayerId,
  Rank,
  Suit,
  TeamId,
} from "../../../src/types";
import {
  createDeck,
  initializeGame,
} from "../../../src/utils/gameInitialization";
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

  describe("post-kitty-swap trump pairs vs non-trump Ace", () => {
    function createPostKittyTrick1State(options: {
      handPrefix: Card[];
      avoidSuitsForFiller?: Suit[];
      trumpSuit?: Suit;
      trumpRank?: Rank;
    }): GameState {
      const trumpSuit = options.trumpSuit ?? Suit.Spades;
      const trumpRank = options.trumpRank ?? Rank.Two;
      const avoidSuits = new Set(options.avoidSuitsForFiller ?? []);
      const trumpInfo = { trumpRank, trumpSuit, declarerId: PlayerId.Human };

      const deck = createDeck();
      const usedIds = new Set(options.handPrefix.map((c) => c.id));
      expect(usedIds.size).toBe(options.handPrefix.length);

      const usedCommonIds = new Set(options.handPrefix.map((c) => c.commonId));
      const bankerHand: Card[] = [...options.handPrefix];

      for (const card of deck) {
        if (bankerHand.length >= 25) break;
        if (usedIds.has(card.id)) continue;
        if (card.isTrump(trumpInfo)) continue;
        if (card.rank === Rank.Ace || card.points > 0) continue;
        if (avoidSuits.has(card.suit)) continue;
        if (usedCommonIds.has(card.commonId)) continue;
        bankerHand.push(card);
        usedIds.add(card.id);
        usedCommonIds.add(card.commonId);
      }
      expect(bankerHand).toHaveLength(25);

      const remaining = deck.filter((c) => !usedIds.has(c.id));
      expect(remaining).toHaveLength(83);

      const state = initializeGame();
      state.gamePhase = GamePhase.Playing;
      state.trumpInfo = trumpInfo;
      state.roundStartingPlayerIndex = 0;
      state.currentPlayerIndex = 0;
      state.currentTrick = null;
      state.tricks = [];
      state.teams = [
        { id: TeamId.A, currentRank: trumpRank, points: 0, isDefending: true },
        { id: TeamId.B, currentRank: trumpRank, points: 0, isDefending: false },
      ];
      state.players[0].hand = bankerHand;
      state.players[1].hand = remaining.slice(0, 25);
      state.players[2].hand = remaining.slice(25, 50);
      state.players[3].hand = remaining.slice(50, 75);
      state.kittyCards = remaining.slice(75, 83);

      return state;
    }

    function expectBeliefSearchReady(
      state: GameState,
      ctx: ReturnType<typeof createGameContext>,
    ): void {
      expect(ctx.perception).toBeDefined();
      if (!ctx.perception) {
        throw new Error("Expected perception to be populated");
      }
      expect(canRunBeliefSearch(state, ctx.perception)).toBe(true);
    }

    it("leads singleton non-trump Ace over multiple beatable trump pairs and tractor", () => {
      const state = createPostKittyTrick1State({
        handPrefix: [
          Card.createCard(Suit.Spades, Rank.Three, 0),
          Card.createCard(Suit.Spades, Rank.Three, 1),
          Card.createCard(Suit.Spades, Rank.Four, 0),
          Card.createCard(Suit.Spades, Rank.Four, 1),
          Card.createCard(Suit.Spades, Rank.Seven, 0),
          Card.createCard(Suit.Spades, Rank.Seven, 1),
          Card.createCard(Suit.Spades, Rank.Nine, 0),
          Card.createCard(Suit.Spades, Rank.Nine, 1),
          Card.createCard(Suit.Spades, Rank.Jack, 0),
          Card.createCard(Suit.Spades, Rank.Queen, 0),
          Card.createCard(Suit.Hearts, Rank.Ace, 0),
        ],
        avoidSuitsForFiller: [Suit.Hearts],
      });

      const ctx = createGameContext(state, PlayerId.Human);
      expectBeliefSearchReady(state, ctx);
      const leadCtx = collectLeadingContext(state, PlayerId.Human, ctx);
      const candidates = detectCandidateLeads(
        state.players[0].hand,
        state,
        PlayerId.Human,
        state.trumpInfo,
        ctx.perception,
      );

      const aceH = candidates.find(
        (c) =>
          !c.metadata.isTrump &&
          c.type === ComboType.Single &&
          c.metadata.suit === Suit.Hearts &&
          c.cards[0].rank === Rank.Ace,
      );
      expect(aceH?.metadata.isUnbeatable).toBe(true);
      if (!aceH) return;
      const aceScore = scoreNonTrumpLead(aceH, state.trumpInfo, leadCtx).score;

      const beatableTrumpPairsAndTractors = candidates.filter(
        (c) =>
          c.metadata.isTrump &&
          c.metadata.totalPairs > 0 &&
          !c.metadata.isUnbeatable,
      );
      expect(beatableTrumpPairsAndTractors.length).toBeGreaterThanOrEqual(4);
      for (const combo of beatableTrumpPairsAndTractors) {
        const trumpScore = scoreTrumpLead(
          combo,
          state.trumpInfo,
          leadCtx,
        ).score;
        expect(aceScore - trumpScore).toBeGreaterThan(18);
      }

      const play = selectLeadingPlay(state, PlayerId.Human, ctx);
      expect(play).toHaveLength(1);
      expect(play[0].suit).toBe(Suit.Hearts);
      expect(play[0].rank).toBe(Rank.Ace);
    });

    it("leads non-trump Ace with non-singleton Ace and with two single non-trump Aces", () => {
      const nonSingletonState = createPostKittyTrick1State({
        handPrefix: [
          Card.createCard(Suit.Spades, Rank.Three, 0),
          Card.createCard(Suit.Spades, Rank.Three, 1),
          Card.createCard(Suit.Spades, Rank.Four, 0),
          Card.createCard(Suit.Spades, Rank.Four, 1),
          Card.createCard(Suit.Spades, Rank.Seven, 0),
          Card.createCard(Suit.Spades, Rank.Seven, 1),
          Card.createCard(Suit.Spades, Rank.Nine, 0),
          Card.createCard(Suit.Spades, Rank.Nine, 1),
          Card.createCard(Suit.Spades, Rank.Jack, 0),
          Card.createCard(Suit.Spades, Rank.Queen, 0),
          Card.createCard(Suit.Hearts, Rank.Ace, 0),
          Card.createCard(Suit.Hearts, Rank.Four, 0),
        ],
        avoidSuitsForFiller: [Suit.Hearts],
      });
      const nonSingletonCtx = createGameContext(
        nonSingletonState,
        PlayerId.Human,
      );
      expectBeliefSearchReady(nonSingletonState, nonSingletonCtx);
      const nonSingletonPlay = selectLeadingPlay(
        nonSingletonState,
        PlayerId.Human,
        nonSingletonCtx,
      );
      expect(nonSingletonPlay).toHaveLength(1);
      expect(nonSingletonPlay[0].suit).toBe(Suit.Hearts);
      expect(nonSingletonPlay[0].rank).toBe(Rank.Ace);

      const twoAcesState = createPostKittyTrick1State({
        handPrefix: [
          Card.createCard(Suit.Spades, Rank.Three, 0),
          Card.createCard(Suit.Spades, Rank.Three, 1),
          Card.createCard(Suit.Spades, Rank.Four, 0),
          Card.createCard(Suit.Spades, Rank.Four, 1),
          Card.createCard(Suit.Spades, Rank.Seven, 0),
          Card.createCard(Suit.Spades, Rank.Seven, 1),
          Card.createCard(Suit.Spades, Rank.Nine, 0),
          Card.createCard(Suit.Spades, Rank.Nine, 1),
          Card.createCard(Suit.Spades, Rank.Jack, 0),
          Card.createCard(Suit.Spades, Rank.Queen, 0),
          Card.createCard(Suit.Hearts, Rank.Ace, 0),
          Card.createCard(Suit.Hearts, Rank.Four, 0),
          Card.createCard(Suit.Diamonds, Rank.Ace, 0),
          Card.createCard(Suit.Diamonds, Rank.Four, 0),
        ],
      });
      const twoAcesCtx = createGameContext(twoAcesState, PlayerId.Human);
      expectBeliefSearchReady(twoAcesState, twoAcesCtx);
      const twoAcesPlay = selectLeadingPlay(
        twoAcesState,
        PlayerId.Human,
        twoAcesCtx,
      );
      expect(twoAcesPlay).toHaveLength(1);
      expect(twoAcesPlay[0].rank).toBe(Rank.Ace);
      expect([Suit.Hearts, Suit.Diamonds]).toContain(twoAcesPlay[0].suit);
    });

    it("leads guaranteed-winner trump pair (BJ BJ or unbeatable SJ SJ) over single non-trump Ace in strong trump hand", () => {
      const bjState = createPostKittyTrick1State({
        handPrefix: [
          Card.createJoker(JokerType.Big, 0),
          Card.createJoker(JokerType.Big, 1),
          Card.createCard(Suit.Spades, Rank.Nine, 0),
          Card.createCard(Suit.Spades, Rank.Nine, 1),
          Card.createCard(Suit.Spades, Rank.Seven, 0),
          Card.createCard(Suit.Spades, Rank.Seven, 1),
          Card.createCard(Suit.Spades, Rank.Eight, 0),
          Card.createCard(Suit.Spades, Rank.Six, 0),
          Card.createCard(Suit.Spades, Rank.Four, 0),
          Card.createCard(Suit.Spades, Rank.Three, 0),
          Card.createCard(Suit.Hearts, Rank.Ace, 0),
        ],
        avoidSuitsForFiller: [Suit.Hearts],
      });
      const bjCtx = createGameContext(bjState, PlayerId.Human);
      expectBeliefSearchReady(bjState, bjCtx);
      const bjLeadCtx = collectLeadingContext(bjState, PlayerId.Human, bjCtx);
      const bjCandidates = detectCandidateLeads(
        bjState.players[0].hand,
        bjState,
        PlayerId.Human,
        bjState.trumpInfo,
        bjCtx.perception,
      );
      const bjPair = bjCandidates.find(
        (c) =>
          c.metadata.isTrump &&
          c.type === ComboType.Pair &&
          c.cards.every((card) => card.joker === JokerType.Big),
      );
      const bjAceH = bjCandidates.find(
        (c) =>
          !c.metadata.isTrump &&
          c.type === ComboType.Single &&
          c.metadata.suit === Suit.Hearts &&
          c.cards[0].rank === Rank.Ace,
      );
      expect(bjPair?.metadata.isUnbeatable).toBe(true);
      expect(bjAceH).toBeDefined();
      if (!bjPair || !bjAceH) return;
      expect(
        scoreTrumpLead(bjPair, bjState.trumpInfo, bjLeadCtx).score,
      ).toBeGreaterThan(
        scoreNonTrumpLead(bjAceH, bjState.trumpInfo, bjLeadCtx).score,
      );
      const bjPlay = selectLeadingPlay(bjState, PlayerId.Human, bjCtx);
      expect(bjPlay).toHaveLength(2);
      expect(bjPlay.every((c) => c.joker === JokerType.Big)).toBe(true);

      const sjState = createPostKittyTrick1State({
        handPrefix: [
          Card.createJoker(JokerType.Big, 0),
          Card.createJoker(JokerType.Small, 0),
          Card.createJoker(JokerType.Small, 1),
          Card.createCard(Suit.Spades, Rank.Nine, 0),
          Card.createCard(Suit.Spades, Rank.Nine, 1),
          Card.createCard(Suit.Spades, Rank.Seven, 0),
          Card.createCard(Suit.Spades, Rank.Seven, 1),
          Card.createCard(Suit.Spades, Rank.Eight, 0),
          Card.createCard(Suit.Spades, Rank.Six, 0),
          Card.createCard(Suit.Spades, Rank.Four, 0),
          Card.createCard(Suit.Spades, Rank.Three, 0),
          Card.createCard(Suit.Hearts, Rank.Ace, 0),
        ],
        avoidSuitsForFiller: [Suit.Hearts],
      });
      const sjCtx = createGameContext(sjState, PlayerId.Human);
      expectBeliefSearchReady(sjState, sjCtx);
      const sjLeadCtx = collectLeadingContext(sjState, PlayerId.Human, sjCtx);
      const sjCandidates = detectCandidateLeads(
        sjState.players[0].hand,
        sjState,
        PlayerId.Human,
        sjState.trumpInfo,
        sjCtx.perception,
      );
      const sjPair = sjCandidates.find(
        (c) =>
          c.metadata.isTrump &&
          c.type === ComboType.Pair &&
          c.cards.every((card) => card.joker === JokerType.Small),
      );
      const sjAceH = sjCandidates.find(
        (c) =>
          !c.metadata.isTrump &&
          c.type === ComboType.Single &&
          c.metadata.suit === Suit.Hearts &&
          c.cards[0].rank === Rank.Ace,
      );
      expect(sjPair?.metadata.isUnbeatable).toBe(true);
      expect(sjAceH).toBeDefined();
      if (!sjPair || !sjAceH) return;
      expect(
        scoreTrumpLead(sjPair, sjState.trumpInfo, sjLeadCtx).score,
      ).toBeGreaterThan(
        scoreNonTrumpLead(sjAceH, sjState.trumpInfo, sjLeadCtx).score,
      );
      const sjPlay = selectLeadingPlay(sjState, PlayerId.Human, sjCtx);
      expect(sjPlay).toHaveLength(2);
      expect(sjPlay.every((c) => c.joker === JokerType.Small)).toBe(true);
    });

    it("leads single non-trump Ace instead of BJ BJ in a weak trump hand", () => {
      const state = createPostKittyTrick1State({
        handPrefix: [
          Card.createJoker(JokerType.Big, 0),
          Card.createJoker(JokerType.Big, 1),
          Card.createCard(Suit.Spades, Rank.Four, 0),
          Card.createCard(Suit.Hearts, Rank.Ace, 0),
          Card.createCard(Suit.Hearts, Rank.Six, 0),
          Card.createCard(Suit.Hearts, Rank.Seven, 0),
          Card.createCard(Suit.Hearts, Rank.Eight, 0),
          Card.createCard(Suit.Hearts, Rank.Nine, 0),
          Card.createCard(Suit.Hearts, Rank.Jack, 0),
        ],
        avoidSuitsForFiller: [Suit.Hearts],
      });
      const ctx = createGameContext(state, PlayerId.Human);
      expectBeliefSearchReady(state, ctx);
      const play = selectLeadingPlay(state, PlayerId.Human, ctx);
      expect(play).toHaveLength(1);
      expect(play[0].suit).toBe(Suit.Hearts);
      expect(play[0].rank).toBe(Rank.Ace);
    });

    it("still prefers pulling with a beatable trump pair when there are no safe non-trump Aces", () => {
      const state = createPostKittyTrick1State({
        handPrefix: [
          Card.createCard(Suit.Spades, Rank.Three, 0),
          Card.createCard(Suit.Spades, Rank.Three, 1),
          Card.createCard(Suit.Spades, Rank.Four, 0),
          Card.createCard(Suit.Spades, Rank.Four, 1),
          Card.createCard(Suit.Spades, Rank.Seven, 0),
          Card.createCard(Suit.Spades, Rank.Seven, 1),
          Card.createCard(Suit.Spades, Rank.Nine, 0),
          Card.createCard(Suit.Spades, Rank.Nine, 1),
          Card.createCard(Suit.Spades, Rank.Jack, 0),
          Card.createCard(Suit.Spades, Rank.Queen, 0),
        ],
      });
      const ctx = createGameContext(state, PlayerId.Human);
      expectBeliefSearchReady(state, ctx);
      const play = selectLeadingPlay(state, PlayerId.Human, ctx);
      expect(play.length).toBeGreaterThanOrEqual(2);
      expect(play.every((c) => c.isTrump(state.trumpInfo))).toBe(true);

      const ruffState = initializeGame();
      ruffState.gamePhase = GamePhase.Playing;
      ruffState.trumpInfo = {
        trumpRank: Rank.Two,
        trumpSuit: Suit.Spades,
        declarerId: PlayerId.Human,
      };
      ruffState.roundStartingPlayerIndex = 0;
      ruffState.currentPlayerIndex = 0;
      ruffState.tricks = [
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
      ruffState.players[0].hand = [
        Card.createCard(Suit.Spades, Rank.Three, 0),
        Card.createCard(Suit.Spades, Rank.Three, 1),
        Card.createCard(Suit.Spades, Rank.Four, 0),
        Card.createCard(Suit.Spades, Rank.Four, 1),
        Card.createCard(Suit.Spades, Rank.Seven, 0),
        Card.createCard(Suit.Spades, Rank.Seven, 1),
        Card.createCard(Suit.Spades, Rank.Nine, 0),
        Card.createCard(Suit.Spades, Rank.Nine, 1),
        Card.createCard(Suit.Spades, Rank.Jack, 0),
        Card.createCard(Suit.Spades, Rank.Queen, 0),
        Card.createCard(Suit.Hearts, Rank.Ace, 0),
      ];
      const ruffCtx = createGameContext(ruffState, PlayerId.Human);
      const ruffLeadCtx = collectLeadingContext(
        ruffState,
        PlayerId.Human,
        ruffCtx,
      );
      expect(ruffLeadCtx.opponents.ruffThreatSuits.has(Suit.Hearts)).toBe(true);
      const ruffCandidates = detectCandidateLeads(
        ruffState.players[0].hand,
        ruffState,
        PlayerId.Human,
        ruffState.trumpInfo,
        ruffCtx.perception,
      );
      const ruffAceH = ruffCandidates.find(
        (c) =>
          !c.metadata.isTrump &&
          c.type === ComboType.Single &&
          c.metadata.suit === Suit.Hearts &&
          c.cards[0].rank === Rank.Ace,
      );
      const beatableTrumpPair = ruffCandidates.find(
        (c) =>
          c.metadata.isTrump &&
          c.type === ComboType.Pair &&
          c.cards[0].rank === Rank.Seven,
      );
      expect(ruffAceH).toBeDefined();
      expect(beatableTrumpPair?.metadata.isUnbeatable).toBe(false);
      if (!ruffAceH || !beatableTrumpPair) return;
      expect(
        scoreTrumpLead(beatableTrumpPair, ruffState.trumpInfo, ruffLeadCtx)
          .score,
      ).toBeGreaterThan(
        scoreNonTrumpLead(ruffAceH, ruffState.trumpInfo, ruffLeadCtx).score,
      );
    });

    it("scores singleton unbeatable off-suit Ace above non-singleton Ace, and Ace pair above singleton Ace", () => {
      const singletonState = createPostKittyTrick1State({
        handPrefix: [
          Card.createCard(Suit.Hearts, Rank.Ace, 0),
          Card.createCard(Suit.Diamonds, Rank.Ace, 0),
          Card.createCard(Suit.Diamonds, Rank.Four, 0),
          Card.createCard(Suit.Clubs, Rank.Ace, 0),
          Card.createCard(Suit.Clubs, Rank.Ace, 1),
          Card.createCard(Suit.Spades, Rank.Three, 0),
          Card.createCard(Suit.Spades, Rank.Four, 0),
          Card.createCard(Suit.Spades, Rank.Six, 0),
          Card.createCard(Suit.Spades, Rank.Seven, 0),
          Card.createCard(Suit.Spades, Rank.Eight, 0),
        ],
        avoidSuitsForFiller: [Suit.Hearts],
      });
      const ctx = createGameContext(singletonState, PlayerId.Human);
      const leadCtx = collectLeadingContext(
        singletonState,
        PlayerId.Human,
        ctx,
      );
      const candidates = detectCandidateLeads(
        singletonState.players[0].hand,
        singletonState,
        PlayerId.Human,
        singletonState.trumpInfo,
        ctx.perception,
      );

      const singletonAceH = candidates.find(
        (c) =>
          c.type === ComboType.Single &&
          c.metadata.suit === Suit.Hearts &&
          c.cards[0].rank === Rank.Ace,
      );
      const nonSingletonAceD = candidates.find(
        (c) =>
          c.type === ComboType.Single &&
          c.metadata.suit === Suit.Diamonds &&
          c.cards[0].rank === Rank.Ace,
      );
      const acePairC = candidates.find(
        (c) =>
          c.type === ComboType.Pair &&
          c.metadata.suit === Suit.Clubs &&
          c.cards[0].rank === Rank.Ace,
      );
      expect(singletonAceH).toBeDefined();
      expect(nonSingletonAceD).toBeDefined();
      expect(acePairC).toBeDefined();
      if (!singletonAceH || !nonSingletonAceD || !acePairC) return;

      const singletonScore = scoreNonTrumpLead(
        singletonAceH,
        singletonState.trumpInfo,
        leadCtx,
      ).score;
      const nonSingletonScore = scoreNonTrumpLead(
        nonSingletonAceD,
        singletonState.trumpInfo,
        leadCtx,
      ).score;
      const pairScore = scoreNonTrumpLead(
        acePairC,
        singletonState.trumpInfo,
        leadCtx,
      ).score;

      expect(singletonScore).toBeGreaterThan(nonSingletonScore);
      expect(pairScore).toBeGreaterThan(singletonScore);
    });
  });
});
