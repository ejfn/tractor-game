import { getAIMoveAsync } from "../../../src/ai/aiLogic";
import { buildAIPerception } from "../../../src/ai/perception";
import {
  DEFAULT_SEARCH_CONFIG,
  resetSearchConfig,
  runPimcSearch,
  searchLeadingMove,
  setSearchConfig,
} from "../../../src/ai/search";
import { createGameContext } from "../../../src/ai/aiGameContext";
import { createDeck, shuffleDeck } from "../../../src/utils/gameInitialization";
import {
  Card,
  GamePhase,
  GameState,
  PlayerId,
  Rank,
  Suit,
  TeamId,
  TrumpInfo,
} from "../../../src/types";
import { createGameState } from "../../helpers/gameStates";
import { createCompletedTrick } from "../../helpers/tricks";

const TRUMP: TrumpInfo = {
  trumpRank: Rank.Two,
  trumpSuit: Suit.Spades,
  declarerId: PlayerId.Human,
};

function createMidGameConservedState(): GameState {
  const deck = shuffleDeck(createDeck());
  const hands: Card[][] = [
    deck.slice(0, 25),
    deck.slice(25, 50),
    deck.slice(50, 75),
    deck.slice(75, 100),
  ];
  const kittyCards = deck.slice(100, 108);

  const base = createGameState({
    trumpInfo: TRUMP,
    gamePhase: GamePhase.Playing,
    currentPlayerIndex: 1,
    roundStartingPlayerIndex: 0,
    kittyCards,
  });

  const players = base.players.map((p, idx) => ({
    ...p,
    hand: hands[idx],
    team: idx % 2 === 0 ? TeamId.A : TeamId.B,
  }));

  const tricks = [];
  for (let t = 0; t < 10; t++) {
    // Play legal same-suit cards when available so completed tricks do not create impossible voids
    const leadHand = players[0].hand;
    let leadCardIdx = 0;
    const otherIdxs: number[] = [];
    for (let i = 0; i < leadHand.length; i++) {
      const candidate = leadHand[i];
      const isCandTrump = candidate.isTrump(TRUMP);
      const idxs: number[] = [];
      let allMatch = true;
      for (let pIdx = 1; pIdx < 4; pIdx++) {
        const matchIdx = players[pIdx].hand.findIndex((c) =>
          isCandTrump
            ? c.isTrump(TRUMP)
            : !c.isTrump(TRUMP) && c.suit === candidate.suit,
        );
        if (matchIdx === -1) {
          allMatch = false;
          break;
        }
        idxs.push(matchIdx);
      }
      if (allMatch) {
        leadCardIdx = i;
        otherIdxs.push(...idxs);
        break;
      }
    }

    const plays: { playerId: PlayerId; cards: Card[] }[] = [];
    const [leadCard] = players[0].hand.splice(leadCardIdx, 1);
    plays.push({ playerId: players[0].id, cards: [leadCard] });
    for (let pIdx = 1; pIdx < 4; pIdx++) {
      const rmIdx = otherIdxs.length === 3 ? otherIdxs[pIdx - 1] : 0;
      const [c] = players[pIdx].hand.splice(rmIdx, 1);
      plays.push({ playerId: players[pIdx].id, cards: [c] });
    }
    tricks.push(
      createCompletedTrick(
        plays[0].playerId,
        plays[0].cards,
        plays.slice(1),
        plays[0].playerId,
      ),
    );
  }

  return {
    ...base,
    players,
    tricks,
    kittyCards,
  };
}

describe("PIMC Search & Unified Async Entry", () => {
  afterEach(() => {
    resetSearchConfig();
  });

  test("runPimcSearch is deterministic and respects minWorldsRequired", () => {
    const state = createMidGameConservedState();
    const perception = buildAIPerception(state, PlayerId.Bot1);
    const hand = state.players[1].hand;
    const candidates = [[hand[0]], [hand[1]], [hand[2]]];

    const res1 = runPimcSearch(
      state,
      PlayerId.Bot1,
      perception,
      candidates,
      { ...DEFAULT_SEARCH_CONFIG, pimcWorlds: 6, timeBudgetMs: 200 },
      12345,
    );
    const res2 = runPimcSearch(
      state,
      PlayerId.Bot1,
      perception,
      candidates,
      { ...DEFAULT_SEARCH_CONFIG, pimcWorlds: 6, timeBudgetMs: 200 },
      12345,
    );
    expect(res1).not.toBeNull();
    expect(res2).not.toBeNull();
    expect(res1?.bestMove.map((c) => c.id)).toEqual(
      res2?.bestMove.map((c) => c.id),
    );

    const tooFew = runPimcSearch(
      state,
      PlayerId.Bot1,
      perception,
      candidates,
      {
        ...DEFAULT_SEARCH_CONFIG,
        pimcWorlds: 2,
        minWorldsRequired: 4,
        timeBudgetMs: 200,
      },
      12345,
    );
    expect(tooFew).toBeNull();
  });

  test("searchLeadingMove returns null when search is disabled", () => {
    const state = createMidGameConservedState();
    const context = createGameContext(state, PlayerId.Bot1);
    const hand = state.players[1].hand;
    setSearchConfig({ enabled: false });

    const pick = searchLeadingMove(state, PlayerId.Bot1, context, [
      { cards: [hand[0]], score: 10 },
      { cards: [hand[1]], score: 9 },
    ]);
    expect(pick).toBeNull();
  });

  test("searchLeadingMove excludes candidates outside ambiguityGapThreshold when top-2 are close", () => {
    const state = createMidGameConservedState();
    const context = createGameContext(state, PlayerId.Bot1);
    const hand = state.players[1].hand;
    const distinctCards: Card[] = [];
    const seenCommonIds = new Set<string>();
    for (const card of hand) {
      if (seenCommonIds.has(card.commonId)) continue;
      seenCommonIds.add(card.commonId);
      distinctCards.push(card);
      if (distinctCards.length === 3) break;
    }
    expect(distinctCards).toHaveLength(3);

    const [topCard, secondCard, farCard] = distinctCards;
    const pick = searchLeadingMove(state, PlayerId.Bot1, context, [
      { cards: [topCard], score: 50 },
      { cards: [secondCard], score: 48 },
      { cards: [farCard], score: 20 },
    ]);

    if (pick !== null) {
      const pickedCommonIds = pick.map((c) => c.commonId);
      expect(pickedCommonIds).not.toContain(farCard.commonId);
      expect(
        pickedCommonIds.includes(topCard.commonId) ||
          pickedCommonIds.includes(secondCard.commonId),
      ).toBe(true);
    }

    // When only a single unique move is within threshold (e.g. duplicate copies of top card), search returns null
    const duplicateTopPick = searchLeadingMove(state, PlayerId.Bot1, context, [
      { cards: [topCard], score: 50 },
      { cards: [topCard], score: 50 },
      { cards: [farCard], score: 20 },
    ]);
    expect(duplicateTopPick).toBeNull();
  });

  test("getAIMoveAsync guards empty hand safely", async () => {
    const state = createGameState({
      trumpInfo: TRUMP,
      gamePhase: GamePhase.Playing,
      currentPlayerIndex: 1,
    });
    const emptyMove = await getAIMoveAsync(state, PlayerId.Bot1);
    expect(emptyMove).toEqual([]);
  });
});
