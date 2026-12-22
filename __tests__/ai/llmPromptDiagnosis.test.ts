import { createGameContext } from "../../src/ai/aiGameContext";
import { buildLLMUserPrompt } from "../../src/ai/llm/llmGamePrompt";
import {
  buildFollowingOptions,
  buildKittySwapOptions,
  buildLeadingOptions,
} from "../../src/ai/llm/llmPositionDiagnosis";
import {
  STATIC_LLM_GAME_RULES,
  STATIC_LLM_KITTY_SWAP_RULES,
} from "../../src/ai/llm/llmPromptTemplates";
import {
  Card,
  GamePhase,
  JokerType,
  PlayerId,
  Rank,
  Suit,
  TrumpInfo,
} from "../../src/types";
import { createGameState, givePlayerCards } from "../helpers/gameStates";
import { createCompletedTrick, createTrick } from "../helpers/tricks";

const card = (suit: Suit, rank: Rank, deck: 0 | 1 = 0): Card =>
  Card.createCard(suit, rank, deck);

describe("LLM Prompt & Position Diagnosis", () => {
  const TRUMP_TWO_SPADES: TrumpInfo = {
    trumpRank: Rank.Two,
    trumpSuit: Suit.Spades,
    declarerId: PlayerId.Human,
  };

  describe("Static system rules", () => {
    test("fixes No-Trump ruffing description, tie rule, and Leading Strategy Order", () => {
      expect(STATIC_LLM_GAME_RULES).not.toContain(
        "off-suit bosses cannot be ruffed",
      );
      expect(STATIC_LLM_GAME_RULES).toContain("12 cards total");
      expect(STATIC_LLM_GAME_RULES).toContain(
        "Ties: equal-rank cards or combos never beat an earlier play",
      );
      expect(STATIC_LLM_GAME_RULES).toContain("## 6. Leading — Strategy Order");
      expect(STATIC_LLM_KITTY_SWAP_RULES).toContain("Kitty Swap Strategy");
    });
  });

  describe("buildFollowingOptions", () => {
    test("void in off-suit uses ruff/sluff header (never 'from this group only') and offers ruff", () => {
      const hand = [
        card(Suit.Spades, Rank.Nine, 0),
        card(Suit.Clubs, Rank.Four, 0),
      ];
      const state = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
          currentTrick: createTrick(
            PlayerId.Human,
            [card(Suit.Hearts, Rank.Ace, 0)],
            [],
            10,
            PlayerId.Human,
          ),
        }),
        1,
        hand,
      );
      const context = createGameContext(state, PlayerId.Bot1);
      const options = buildFollowingOptions(
        state,
        PlayerId.Bot1,
        hand,
        context,
        {},
      );

      expect(options).not.toContain("from this group only");
      expect(options).toContain("ruff with");
      expect(options).toContain("sluff");
    });

    test("void in off-suit includes protective over-ruff when teammate win is unsafe, and omits when safe", () => {
      const hand = [
        card(Suit.Spades, Rank.King, 0),
        card(Suit.Clubs, Rank.Four, 0),
      ];

      // Human (partner of Bot2) leads a low 5♥; Bot1 plays 6♥ (winning opponent) -> wait:
      // Let Bot1 (opponent) lead 10♥, Human (Bot2's partner) ruffs with 3♠, Bot3 still to act.
      // Human's 3♠ can be over-ruffed by Bot3, so teammateWinSafe is false!
      const unsafeTrick = createTrick(
        PlayerId.Bot1,
        [card(Suit.Hearts, Rank.Ten, 0)],
        [
          {
            playerId: PlayerId.Human,
            cards: [card(Suit.Spades, Rank.Three, 0)],
          },
        ],
        10,
        PlayerId.Human,
      );
      const unsafeState = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 2,
          currentTrick: unsafeTrick,
        }),
        2,
        hand,
      );
      const unsafeContext = createGameContext(unsafeState, PlayerId.Bot2);
      const unsafeOptions = buildFollowingOptions(
        unsafeState,
        PlayerId.Bot2,
        hand,
        unsafeContext,
        { [PlayerId.Bot3]: [Suit.Hearts] },
      );

      expect(unsafeOptions).toContain("protective ruff with");

      // Now Human wins with Big Joker (safe), Bot3 still to act: omit protective ruff
      const safeTrick = createTrick(
        PlayerId.Bot1,
        [card(Suit.Hearts, Rank.Ten, 0)],
        [
          {
            playerId: PlayerId.Human,
            cards: [Card.createJoker(JokerType.Big, 0)],
          },
        ],
        10,
        PlayerId.Human,
      );
      const safeState = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 2,
          currentTrick: safeTrick,
        }),
        2,
        hand,
      );
      const safeContext = createGameContext(safeState, PlayerId.Bot2);
      const safeOptions = buildFollowingOptions(
        safeState,
        PlayerId.Bot2,
        hand,
        safeContext,
        { [PlayerId.Bot3]: [Suit.Hearts] },
      );

      expect(safeOptions).not.toContain("protective ruff");
      expect(safeOptions).not.toContain("- ruff with");
    });

    test("void in trump lead uses discard header and omits nonsensical ruff note", () => {
      const hand = [
        card(Suit.Clubs, Rank.Four, 0),
        card(Suit.Diamonds, Rank.Six, 0),
      ];
      const state = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
          currentTrick: createTrick(
            PlayerId.Human,
            [Card.createJoker(JokerType.Big, 0)],
            [],
            0,
            PlayerId.Human,
          ),
        }),
        1,
        hand,
      );
      const context = createGameContext(state, PlayerId.Bot1);
      const options = buildFollowingOptions(
        state,
        PlayerId.Bot1,
        hand,
        context,
        {},
      );

      expect(options).toContain("discard 1 off-suit card(s)");
      expect(options).not.toContain("ruffing only spends trump");
    });

    test("insufficient suit cards state fill count and surface forced point cards", () => {
      const hand = [
        card(Suit.Hearts, Rank.Ten, 0),
        card(Suit.Clubs, Rank.Four, 0),
        card(Suit.Diamonds, Rank.Five, 0),
      ];
      const state = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
          currentTrick: createTrick(
            PlayerId.Human,
            [card(Suit.Hearts, Rank.Ace, 0), card(Suit.Hearts, Rank.Ace, 1)],
            [],
            0,
            PlayerId.Human,
          ),
        }),
        1,
        hand,
      );
      const context = createGameContext(state, PlayerId.Bot1);
      const options = buildFollowingOptions(
        state,
        PlayerId.Bot1,
        hand,
        context,
        {},
      );

      expect(options).toContain("fill the remaining 1 from any suit");
      expect(options).toContain("10 forced pts");
      expect(options).toContain("gives the defenders 10 pts");
    });

    test("separates scarce trumps (SJ/trump-rank) from low losing trumps under led BJ", () => {
      const hand = [
        Card.createJoker(JokerType.Small, 0),
        card(Suit.Hearts, Rank.Two, 0),
        card(Suit.Spades, Rank.Four, 0),
      ];
      const state = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
          currentTrick: createTrick(
            PlayerId.Human,
            [Card.createJoker(JokerType.Big, 0)],
            [],
            0,
            PlayerId.Human,
          ),
        }),
        1,
        hand,
      );
      const context = createGameContext(state, PlayerId.Bot1);
      const options = buildFollowingOptions(
        state,
        PlayerId.Bot1,
        hand,
        context,
        {},
      );

      expect(options).toContain("4♠ → loses; concedes nothing of yours");
      expect(options).toContain("SJ → loses; spends scarce high trump");
      expect(options).toContain("2♥ → loses; spends scarce high trump");
    });

    test("tags point-bearing future boss (K when both As played)", () => {
      const prevTrick = createCompletedTrick(
        PlayerId.Human,
        [card(Suit.Spades, Rank.Three, 0)],
        [
          { playerId: PlayerId.Bot1, cards: [card(Suit.Clubs, Rank.Ace, 0)] },
          { playerId: PlayerId.Bot2, cards: [card(Suit.Clubs, Rank.Ace, 1)] },
          { playerId: PlayerId.Bot3, cards: [card(Suit.Clubs, Rank.Three, 0)] },
        ],
        PlayerId.Human,
      );
      const hand = [
        card(Suit.Clubs, Rank.King, 0),
        card(Suit.Clubs, Rank.Four, 0),
      ];
      const state = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
          tricks: [prevTrick],
          currentTrick: createTrick(
            PlayerId.Human,
            [card(Suit.Spades, Rank.Four, 0)],
            [],
            0,
            PlayerId.Human,
          ),
        }),
        1,
        hand,
      );
      const context = createGameContext(state, PlayerId.Bot1);
      const options = buildFollowingOptions(
        state,
        PlayerId.Bot1,
        hand,
        context,
        {},
      );

      expect(options).toContain("K♣");
      expect(options).toContain("future suit boss");
    });

    test("computeTeammateWinSafe recognizes SJ when both BJ are played and off-suit boss when void opp is also trump-void", () => {
      const bothBjTrick = createCompletedTrick(
        PlayerId.Human,
        [Card.createJoker(JokerType.Big, 0)],
        [
          {
            playerId: PlayerId.Bot1,
            cards: [Card.createJoker(JokerType.Big, 1)],
          },
          {
            playerId: PlayerId.Bot2,
            cards: [card(Suit.Spades, Rank.Three, 0)],
          },
          { playerId: PlayerId.Bot3, cards: [card(Suit.Spades, Rank.Four, 0)] },
        ],
        PlayerId.Human,
      );

      // Bot2 follows on Human's SJ with Bot3 still to act; both BJ already played -> safe!
      const hand = [
        card(Suit.Spades, Rank.King, 0),
        card(Suit.Spades, Rank.Five, 0),
      ];
      const sjState = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 2,
          tricks: [bothBjTrick],
          currentTrick: createTrick(
            PlayerId.Human,
            [Card.createJoker(JokerType.Small, 0)],
            [
              {
                playerId: PlayerId.Bot1,
                cards: [card(Suit.Spades, Rank.Six, 0)],
              },
            ],
            0,
            PlayerId.Human,
          ),
        }),
        2,
        hand,
      );
      const sjContext = createGameContext(sjState, PlayerId.Bot2);
      const sjOptions = buildFollowingOptions(
        sjState,
        PlayerId.Bot2,
        hand,
        sjContext,
        {},
      );
      expect(sjOptions).toContain("banks 5 pts");

      // Off-suit A♥ led by Human; Bot3 is void in Hearts AND void in Trump Group -> safe!
      const voidTrumpTrick = createCompletedTrick(
        PlayerId.Human,
        [card(Suit.Hearts, Rank.Three, 0)],
        [
          { playerId: PlayerId.Bot1, cards: [card(Suit.Hearts, Rank.Four, 0)] },
          { playerId: PlayerId.Bot2, cards: [card(Suit.Hearts, Rank.Five, 0)] },
          { playerId: PlayerId.Bot3, cards: [card(Suit.Clubs, Rank.Six, 0)] },
        ],
        PlayerId.Human,
      );
      const voidTrumpTrick2 = createCompletedTrick(
        PlayerId.Human,
        [card(Suit.Spades, Rank.Ace, 0)],
        [
          {
            playerId: PlayerId.Bot1,
            cards: [card(Suit.Spades, Rank.Seven, 0)],
          },
          {
            playerId: PlayerId.Bot2,
            cards: [card(Suit.Spades, Rank.Eight, 0)],
          },
          {
            playerId: PlayerId.Bot3,
            cards: [card(Suit.Diamonds, Rank.Nine, 0)],
          },
        ],
        PlayerId.Human,
      );
      const offBossHand = [
        card(Suit.Hearts, Rank.Ten, 0),
        card(Suit.Hearts, Rank.Six, 0),
      ];
      const offBossState = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 2,
          tricks: [voidTrumpTrick, voidTrumpTrick2],
          currentTrick: createTrick(
            PlayerId.Human,
            [card(Suit.Hearts, Rank.Ace, 0)],
            [
              {
                playerId: PlayerId.Bot1,
                cards: [card(Suit.Hearts, Rank.Seven, 0)],
              },
            ],
            0,
            PlayerId.Human,
          ),
        }),
        2,
        offBossHand,
      );
      const offBossContext = createGameContext(offBossState, PlayerId.Bot2);
      const offBossOptions = buildFollowingOptions(
        offBossState,
        PlayerId.Bot2,
        offBossHand,
        offBossContext,
        { [PlayerId.Bot3]: [Suit.Hearts, "Trump Group"] },
      );
      expect(offBossOptions).toContain("banks 10 pts");
    });

    test("displays explicit no-winner tie banner when equal-rank cannot beat earlier lead", () => {
      const heartsTrump: TrumpInfo = {
        trumpRank: Rank.Two,
        trumpSuit: Suit.Hearts,
        declarerId: PlayerId.Human,
      };
      const hand = [
        card(Suit.Spades, Rank.King, 0),
        card(Suit.Spades, Rank.Six, 0),
      ];
      const state = givePlayerCards(
        createGameState({
          trumpInfo: heartsTrump,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
          currentTrick: createTrick(
            PlayerId.Human,
            [card(Suit.Spades, Rank.King, 1)],
            [],
            10,
            PlayerId.Human,
          ),
        }),
        1,
        hand,
      );
      const context = createGameContext(state, PlayerId.Bot1);
      const options = buildFollowingOptions(
        state,
        PlayerId.Bot1,
        hand,
        context,
        {},
      );

      expect(options).toContain(
        "None of your legal Spades plays can beat human (equal rank loses to earlier play):",
      );
    });

    test("warns against risky 3rd-seat point feeding when teammate win is unsafe", () => {
      const hand = [
        card(Suit.Diamonds, Rank.King, 0),
        card(Suit.Diamonds, Rank.Six, 0),
      ];
      // Bot1 leads K♦ (10 pts), Human follows 3♦, Bot3 (3rd seat, Bot1's teammate)
      // still has Bot2 (4th seat) behind them while A♦ is unseen.
      const trick = createTrick(
        PlayerId.Bot1,
        [card(Suit.Diamonds, Rank.King, 1)],
        [
          {
            playerId: PlayerId.Human,
            cards: [card(Suit.Diamonds, Rank.Three, 0)],
          },
        ],
        10,
        PlayerId.Bot1,
      );
      const state = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 3,
          currentTrick: trick,
        }),
        3,
        hand,
      );
      const context = createGameContext(state, PlayerId.Bot3);
      const options = buildFollowingOptions(
        state,
        PlayerId.Bot3,
        hand,
        context,
        {},
      );

      expect(options).toContain(
        "6♦ → plays 0 pts (safe — risks no extra points if bot2 takes the trick)",
      );
      expect(options).toContain(
        "K♦ → follows under teammate; RISKY: puts 10 more pts at risk (20 pts total on table) — bot2 still acts and can capture it",
      );
    });
  });

  describe("buildLeadingOptions", () => {
    test("warns on confirmed opponent off-suit void unless opponent is also trump-void", () => {
      const hand = [
        card(Suit.Hearts, Rank.Ace, 0),
        card(Suit.Clubs, Rank.Three, 0),
      ];
      const state = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
        }),
        1,
        hand,
      );
      const context = createGameContext(state, PlayerId.Bot1);

      const withRuffRisk = buildLeadingOptions(
        state,
        PlayerId.Bot1,
        hand,
        TRUMP_TWO_SPADES,
        context,
        { [PlayerId.Human]: [Suit.Hearts] },
      );
      expect(withRuffRisk).toContain(
        "caution: human confirmed void in Hearts — may ruff",
      );

      const withoutTrump = buildLeadingOptions(
        state,
        PlayerId.Bot1,
        hand,
        TRUMP_TWO_SPADES,
        context,
        { [PlayerId.Human]: [Suit.Hearts, "Trump Group"] },
      );
      expect(withoutTrump).not.toContain("may ruff");
    });

    test("splits beatable point trumps from non-point trumps and labels trump tractors accurately", () => {
      const hand = [
        card(Suit.Spades, Rank.King, 0),
        card(Suit.Spades, Rank.Five, 0),
        card(Suit.Spades, Rank.Four, 0),
        card(Suit.Spades, Rank.Four, 1),
        card(Suit.Spades, Rank.Three, 0),
        card(Suit.Spades, Rank.Three, 1),
      ];
      const state = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
        }),
        1,
        hand,
      );
      const context = createGameContext(state, PlayerId.Bot1);
      const options = buildLeadingOptions(
        state,
        PlayerId.Bot1,
        hand,
        TRUMP_TWO_SPADES,
        context,
        {},
      );

      expect(options).toContain(
        "K♠ (trump, 10 pts) → NOT a boss; a higher trump is still out — RISKY to lead (feeds 10 pts if an opponent takes it)",
      );
      expect(options).toContain(
        "5♠ (trump, 5 pts) → NOT a boss; a higher trump is still out — RISKY to lead (feeds 5 pts if an opponent takes it)",
      );
      expect(options.indexOf("trump singles")).toBeLessThan(
        options.indexOf("K♠ (trump, 10 pts)"),
      );
      expect(options).not.toContain("K♠, 5♠");
      const tractorLine = options
        .split("\n")
        .find((line) => line.includes("(trump tractor)"));
      expect(tractorLine).toBeDefined();
      expect(tractorLine).toContain("spends a trump tractor");
      expect(tractorLine).not.toContain("spends a trump pair");
    });

    test("orders safe off-suit 0-pt exits ahead of beaten point leads and tags them NOT a boss", () => {
      const hand = [
        card(Suit.Diamonds, Rank.King, 0),
        card(Suit.Diamonds, Rank.Six, 0),
      ];
      const state = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
        }),
        1,
        hand,
      );
      const context = createGameContext(state, PlayerId.Bot1);
      const options = buildLeadingOptions(
        state,
        PlayerId.Bot1,
        hand,
        TRUMP_TWO_SPADES,
        context,
        {},
      );

      expect(options).toContain("low singles (6♦)");
      expect(options).toContain("K♦ (Diamonds, 10 pts) → NOT a boss;");
      expect(options).toContain(
        "RISKY to lead (feeds 10 pts if an opponent takes it)",
      );
      expect(options.indexOf("low singles (6♦)")).toBeLessThan(
        options.indexOf("K♦ (Diamonds, 10 pts)"),
      );
    });
  });

  describe("buildLLMUserPrompt", () => {
    test("omits empty Recent Tricks / Confirmed Voids on Trick 1 and includes race/progress/declarer", () => {
      const hand = [
        card(Suit.Hearts, Rank.Ace, 0),
        card(Suit.Clubs, Rank.Four, 0),
      ];
      const leadState = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
        }),
        1,
        hand,
      );

      const leadPrompt = buildLLMUserPrompt(leadState, PlayerId.Bot1, hand);
      expect(leadPrompt.user).not.toContain("## Recent Tricks");
      expect(leadPrompt.user).not.toContain("## Confirmed Voids");
      expect(leadPrompt.user).not.toContain("Teammate initiative:");
      expect(leadPrompt.user).toContain("Score pressure:");
      expect(leadPrompt.user).toContain("Round progress: 0 tricks played");
      expect(leadPrompt.user).toContain("(declared by human)");
      expect(leadPrompt.user).toContain("## Lead Options");

      const followState = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
          currentTrick: createTrick(
            PlayerId.Human,
            [card(Suit.Diamonds, Rank.Ace, 0)],
            [],
            0,
            PlayerId.Human,
          ),
        }),
        1,
        hand,
      );
      const followPrompt = buildLLMUserPrompt(followState, PlayerId.Bot1, hand);
      expect(followPrompt.user).not.toContain(
        "Select exactly 1 card(s) from the led group",
      );
    });

    test("distinguishes penultimate trick from FINAL TRICK based on handSize and ledCardCount", () => {
      const twoCards = [
        card(Suit.Diamonds, Rank.King, 0),
        card(Suit.Spades, Rank.Ace, 0),
      ];

      // 2 cards left, following a 1-card lead -> Penultimate trick
      const penultimateState = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
          currentTrick: createTrick(
            PlayerId.Human,
            [card(Suit.Diamonds, Rank.Eight, 0)],
            [],
            0,
            PlayerId.Human,
          ),
        }),
        1,
        twoCards,
      );
      const penultimatePrompt = buildLLMUserPrompt(
        penultimateState,
        PlayerId.Bot1,
        twoCards,
      );
      expect(penultimatePrompt.user).toContain("Penultimate trick");
      expect(penultimatePrompt.user).not.toContain("FINAL TRICK");

      // 2 cards left, following a 2-card pair -> FINAL TRICK
      const finalPairState = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
          currentTrick: createTrick(
            PlayerId.Human,
            [card(Suit.Spades, Rank.Ten, 0), card(Suit.Spades, Rank.Ten, 1)],
            [],
            20,
            PlayerId.Human,
          ),
        }),
        1,
        twoCards,
      );
      const finalPairPrompt = buildLLMUserPrompt(
        finalPairState,
        PlayerId.Bot1,
        twoCards,
      );
      expect(finalPairPrompt.user).toContain("FINAL TRICK");

      // 1 card left, leading -> FINAL TRICK
      const oneCard = [card(Suit.Spades, Rank.Ace, 0)];
      const lastCardState = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
        }),
        1,
        oneCard,
      );
      const lastCardPrompt = buildLLMUserPrompt(
        lastCardState,
        PlayerId.Bot1,
        oneCard,
      );
      expect(lastCardPrompt.user).toContain("FINAL TRICK");
    });

    test("shows buried kitty cards only to banker during Playing phase", () => {
      const hand = [card(Suit.Clubs, Rank.Four, 0)];
      const kitty = [
        card(Suit.Hearts, Rank.King, 0),
        card(Suit.Diamonds, Rank.Five, 0),
      ];
      const base = createGameState({
        trumpInfo: TRUMP_TWO_SPADES,
        gamePhase: GamePhase.Playing,
        roundStartingPlayerIndex: 1,
        currentPlayerIndex: 1,
        kittyCards: kitty,
      });
      const state = givePlayerCards(base, 1, hand);

      const bankerPrompt = buildLLMUserPrompt(state, PlayerId.Bot1, hand);
      expect(bankerPrompt.user).toContain("Your buried kitty (banker only)");
      expect(bankerPrompt.user).toContain("(15 pts)");

      const nonBankerPrompt = buildLLMUserPrompt(state, PlayerId.Bot2, hand);
      expect(nonBankerPrompt.user).not.toContain("Your buried kitty");
      expect(nonBankerPrompt.user).not.toContain("K♥");
    });
  });

  describe("void multi-card discardPool and pair/tractor-breaking annotations", () => {
    test("void multi-card follow includes trumps in discardPool when off-suit cards are fewer than required", () => {
      const hand = [
        card(Suit.Clubs, Rank.Four, 0),
        card(Suit.Spades, Rank.Nine, 0),
        card(Suit.Spades, Rank.Ten, 0),
      ];
      const state = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
          currentTrick: createTrick(
            PlayerId.Human,
            [card(Suit.Hearts, Rank.Ace, 0), card(Suit.Hearts, Rank.Ace, 1)],
            [],
            0,
            PlayerId.Human,
          ),
        }),
        1,
        hand,
      );
      const context = createGameContext(state, PlayerId.Bot1);
      const options = buildFollowingOptions(
        state,
        PlayerId.Bot1,
        hand,
        context,
        {},
      );

      expect(options).toContain(
        "off-suit + trump (insufficient off-suit cards)",
      );
      expect(options).toContain("9♠");
    });

    test("annotates pair-breaking losing follow singles and tractor breaks in kitty options", () => {
      const followHand = [
        card(Suit.Hearts, Rank.Four, 0),
        card(Suit.Hearts, Rank.Seven, 0),
        card(Suit.Hearts, Rank.Seven, 1),
      ];
      const followState = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.Playing,
          currentPlayerIndex: 1,
          currentTrick: createTrick(
            PlayerId.Human,
            [card(Suit.Hearts, Rank.Ace, 0)],
            [],
            0,
            PlayerId.Human,
          ),
        }),
        1,
        followHand,
      );
      const followCtx = createGameContext(followState, PlayerId.Bot1);
      const followOptions = buildFollowingOptions(
        followState,
        PlayerId.Bot1,
        followHand,
        followCtx,
        {},
      );
      expect(followOptions).toContain("7♥ →");
      expect(followOptions).toContain("; breaks pair");

      const kittyHand: Card[] = [
        card(Suit.Clubs, Rank.Three, 0),
        card(Suit.Clubs, Rank.Three, 1),
        card(Suit.Clubs, Rank.Four, 0),
        card(Suit.Clubs, Rank.Four, 1),
        card(Suit.Diamonds, Rank.Six, 0),
        card(Suit.Diamonds, Rank.Seven, 0),
        card(Suit.Diamonds, Rank.Eight, 0),
        card(Suit.Diamonds, Rank.Nine, 0),
        card(Suit.Diamonds, Rank.Jack, 0),
        card(Suit.Diamonds, Rank.Queen, 0),
      ];
      const kittyState = givePlayerCards(
        createGameState({
          trumpInfo: TRUMP_TWO_SPADES,
          gamePhase: GamePhase.KittySwap,
          currentPlayerIndex: 1,
        }),
        1,
        kittyHand,
      );
      const kittyOptions = buildKittySwapOptions(
        kittyState,
        PlayerId.Bot1,
        kittyHand,
        [
          card(Suit.Clubs, Rank.Three, 0),
          card(Suit.Diamonds, Rank.Six, 0),
          card(Suit.Diamonds, Rank.Seven, 0),
          card(Suit.Diamonds, Rank.Eight, 0),
          card(Suit.Diamonds, Rank.Nine, 0),
          card(Suit.Diamonds, Rank.Jack, 0),
          card(Suit.Diamonds, Rank.Queen, 0),
          card(Suit.Clubs, Rank.Four, 0),
        ],
      );
      expect(kittyOptions).toContain("breaks 1 tractor(s)");
    });
  });
});
