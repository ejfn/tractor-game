import { buildAIPerception } from "../../../src/ai/perception";
import {
  canRunBeliefSearch,
  computePublicStateSeed,
  createDeterministicRng,
  sampleBeliefWorld,
  verifySampledWorld,
} from "../../../src/ai/search";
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

function createConservedDealState(
  roundStartingPlayerIndex = 0,
  trickCount = 0,
): GameState {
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
    roundStartingPlayerIndex,
    kittyCards,
  });

  const players = base.players.map((p, idx) => ({
    ...p,
    hand: hands[idx],
    team: idx % 2 === 0 ? TeamId.A : TeamId.B,
  }));

  const tricks = [];
  for (let t = 0; t < trickCount; t++) {
    // Pick a suit held by all 4 players when available so test tricks don't fabricate impossible voids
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

describe("Belief Sampler & Conservation Gate", () => {
  test("canRunBeliefSearch rejects synthetic partial states and accepts conserved 108-card deals", () => {
    const partial = createGameState({
      trumpInfo: TRUMP,
      gamePhase: GamePhase.Playing,
      currentPlayerIndex: 1,
    });
    const partialPerception = buildAIPerception(partial, PlayerId.Bot1);
    expect(canRunBeliefSearch(partial, partialPerception)).toBe(false);

    const conservedNonBanker = createConservedDealState(0, 2);
    const nonBankerPerception = buildAIPerception(
      conservedNonBanker,
      PlayerId.Bot1,
    );
    expect(canRunBeliefSearch(conservedNonBanker, nonBankerPerception)).toBe(
      true,
    );

    const conservedBanker = createConservedDealState(1, 2);
    const bankerPerception = buildAIPerception(conservedBanker, PlayerId.Bot1);
    expect(canRunBeliefSearch(conservedBanker, bankerPerception)).toBe(true);
  });

  test("sampleBeliefWorld produces valid 108-card worlds with 8-card hidden kitty for non-banker", () => {
    const state = createConservedDealState(0, 1);
    const perception = buildAIPerception(state, PlayerId.Bot1);
    expect(perception.isRoundStarter).toBe(false);
    expect(perception.visibleKittyCards).toHaveLength(0);

    const rng = createDeterministicRng(
      computePublicStateSeed(state, PlayerId.Bot1, perception),
    );
    const world = sampleBeliefWorld(perception, state, rng);
    expect(world).not.toBeNull();
    if (!world) return;

    expect(world.kittyCards).toHaveLength(8);
    expect(verifySampledWorld(world, perception).valid).toBe(true);
  });

  test("sampleBeliefWorld preserves banker visible kitty and honors suit/trump voids", () => {
    const state = createConservedDealState(1, 3);
    const perception = buildAIPerception(state, PlayerId.Bot1);
    expect(perception.isRoundStarter).toBe(true);
    expect(perception.visibleKittyCards).toHaveLength(8);

    // Inject confirmed voids on Bot2 and Human
    perception.players[PlayerId.Bot2].suitVoids.add(Suit.Hearts);
    perception.players[PlayerId.Human].trumpVoid = true;

    const rng = createDeterministicRng(42);
    const world = sampleBeliefWorld(perception, state, rng);
    expect(world).not.toBeNull();
    if (!world) return;

    const check = verifySampledWorld(world, perception);
    expect(check.valid).toBe(true);
    expect(world.kittyCards.map((c) => c.id).sort()).toEqual(
      state.kittyCards.map((c) => c.id).sort(),
    );
  });

  test("sampleBeliefWorld is deterministic for identical seeds and honors certain pins", () => {
    const state = createConservedDealState(0, 1);
    const perception = buildAIPerception(state, PlayerId.Bot1);
    const unseenHearts = perception.unseenBySuit.get(Suit.Hearts) ?? [];
    expect(unseenHearts.length).toBeGreaterThan(0);
    const pinnedCard = unseenHearts[0];
    perception.players[PlayerId.Bot2].pinnedCards.push({
      card: pinnedCard,
      ownerId: PlayerId.Bot2,
      isCertain: true,
    });

    const w1 = sampleBeliefWorld(perception, state, createDeterministicRng(99));
    const w2 = sampleBeliefWorld(perception, state, createDeterministicRng(99));
    expect(w1).not.toBeNull();
    expect(w2).not.toBeNull();
    if (!w1 || !w2) return;

    expect(w1.hands[PlayerId.Bot2].map((c) => c.id)).toEqual(
      w2.hands[PlayerId.Bot2].map((c) => c.id),
    );
    expect(w1.hands[PlayerId.Bot2].some((c) => c.id === pinnedCard.id)).toBe(
      true,
    );
    expect(verifySampledWorld(w1, perception).valid).toBe(true);
  });
});
