import {
  applySimMove,
  evaluateSimTerminal,
  solveDeterministicSim,
} from "../../../src/ai/search";
import { SimState } from "../../../src/ai/search/simState";
import {
  Card,
  JokerType,
  PlayerId,
  Rank,
  Suit,
  TeamId,
  TrumpInfo,
} from "../../../src/types";

const card = (suit: Suit, rank: Rank, deck: 0 | 1 = 0): Card =>
  Card.createCard(suit, rank, deck);

const TRUMP: TrumpInfo = {
  trumpRank: Rank.Two,
  trumpSuit: Suit.Spades,
  declarerId: PlayerId.Human,
};

function makeSimState(
  hands: Card[][],
  kittyCards: Card[],
  attackingPoints = 0,
  turnIndex = 1,
): SimState {
  return {
    hands,
    playerIds: [PlayerId.Human, PlayerId.Bot1, PlayerId.Bot2, PlayerId.Bot3],
    teams: [TeamId.A, TeamId.B, TeamId.A, TeamId.B],
    attackingTeamId: TeamId.B,
    defendingTeamId: TeamId.A,
    observerTeamId: TeamId.B,
    kittyCards,
    trumpInfo: TRUMP,
    attackingPoints,
    trickLeaderIndex: turnIndex,
    turnIndex,
    trickPlays: [],
    trickWinnerIndex: turnIndex,
    trickPoints: 0,
    isTerminal: false,
    kittyBonusApplied: false,
    tricksCompleted: 20,
  };
}

describe("Endgame Alpha-Beta Solver & SimState", () => {
  test("applySimMove applies exact 2^(pairs + 1) final-trick kitty multiplier", () => {
    const kitty = [card(Suit.Hearts, Rank.King, 0)]; // 10 pts

    // Single final trick (x2 -> +20)
    let singleState = makeSimState(
      [
        [card(Suit.Diamonds, Rank.Three, 0)],
        [card(Suit.Diamonds, Rank.Ace, 0)],
        [card(Suit.Diamonds, Rank.Four, 0)],
        [card(Suit.Diamonds, Rank.Six, 0)],
      ],
      kitty,
      0,
      1,
    );
    singleState = applySimMove(singleState, [singleState.hands[1][0]]);
    singleState = applySimMove(singleState, [singleState.hands[2][0]]);
    singleState = applySimMove(singleState, [singleState.hands[3][0]]);
    singleState = applySimMove(singleState, [singleState.hands[0][0]]);
    expect(singleState.isTerminal).toBe(true);
    expect(singleState.attackingPoints).toBe(20);

    // Pair final trick (x4 -> +40)
    let pairState = makeSimState(
      [
        [
          card(Suit.Diamonds, Rank.Three, 0),
          card(Suit.Diamonds, Rank.Three, 1),
        ],
        [card(Suit.Diamonds, Rank.Ace, 0), card(Suit.Diamonds, Rank.Ace, 1)],
        [card(Suit.Diamonds, Rank.Four, 0), card(Suit.Diamonds, Rank.Four, 1)],
        [card(Suit.Diamonds, Rank.Six, 0), card(Suit.Diamonds, Rank.Six, 1)],
      ],
      kitty,
      0,
      1,
    );
    pairState = applySimMove(pairState, pairState.hands[1]);
    pairState = applySimMove(pairState, pairState.hands[2]);
    pairState = applySimMove(pairState, pairState.hands[3]);
    pairState = applySimMove(pairState, pairState.hands[0]);
    expect(pairState.isTerminal).toBe(true);
    expect(pairState.attackingPoints).toBe(40);

    // 2-pair tractor final trick (x8 -> +80)
    let tractorState = makeSimState(
      [
        [
          card(Suit.Diamonds, Rank.Three, 0),
          card(Suit.Diamonds, Rank.Three, 1),
          card(Suit.Diamonds, Rank.Four, 0),
          card(Suit.Diamonds, Rank.Four, 1),
        ],
        [
          card(Suit.Diamonds, Rank.Ace, 0),
          card(Suit.Diamonds, Rank.Ace, 1),
          card(Suit.Diamonds, Rank.King, 0),
          card(Suit.Diamonds, Rank.King, 1),
        ],
        [
          card(Suit.Clubs, Rank.Three, 0),
          card(Suit.Clubs, Rank.Four, 0),
          card(Suit.Clubs, Rank.Six, 0),
          card(Suit.Clubs, Rank.Seven, 0),
        ],
        [
          card(Suit.Hearts, Rank.Three, 0),
          card(Suit.Hearts, Rank.Four, 0),
          card(Suit.Hearts, Rank.Six, 0),
          card(Suit.Hearts, Rank.Seven, 0),
        ],
      ],
      kitty,
      0,
      1,
    );
    tractorState = applySimMove(tractorState, tractorState.hands[1]);
    tractorState = applySimMove(tractorState, tractorState.hands[2]);
    tractorState = applySimMove(tractorState, tractorState.hands[3]);
    tractorState = applySimMove(tractorState, tractorState.hands[0]);
    expect(tractorState.isTerminal).toBe(true);
    // 20 pts in K pair + 10 * 8 = 100
    expect(tractorState.attackingPoints).toBe(100);
  });

  test("solveDeterministicSim finds line that preserves Big Joker for final-trick kitty capture", () => {
    const kitty = [
      card(Suit.Hearts, Rank.King, 0),
      card(Suit.Hearts, Rank.Ten, 0),
    ]; // 20 pts -> x2 = 40 pts swing!
    const lowClub = card(Suit.Clubs, Rank.Three, 0);
    const bigJoker = Card.createJoker(JokerType.Big, 0);

    // 2 cards left per player. Bot1 (Atk) leads first.
    // If Bot1 leads BJ now: Bot1 wins trick 1 (0 pts), then must lead 3♣ on final trick;
    // Bot2 wins final trick with K♣ -> 0 kitty bonus (attackingPoints stays 60).
    // If Bot1 leads 3♣ now: Bot2 wins trick 1 with K♣, then leads 6♦ on final trick;
    // Bot1 is void in Diamonds and ruffs with BJ -> +40 kitty bonus (attackingPoints = 100!).
    const state = makeSimState(
      [
        [card(Suit.Clubs, Rank.Five, 0), card(Suit.Diamonds, Rank.Eight, 0)], // Human (Def)
        [bigJoker, lowClub], // Bot1 (Atk)
        [card(Suit.Clubs, Rank.King, 0), card(Suit.Diamonds, Rank.Six, 0)], // Bot2 (Def)
        [card(Suit.Clubs, Rank.Four, 0), card(Suit.Diamonds, Rank.Seven, 0)], // Bot3 (Atk)
      ],
      kitty,
      60,
      1,
    );

    const stats = { nodes: 0, timedOut: false };
    const scores = solveDeterministicSim(
      state,
      [[bigJoker], [lowClub]],
      TeamId.B,
      5000,
      performance.now() + 2000,
      stats,
    );

    expect(stats.timedOut).toBe(false);
    const bjScore = scores.get(bigJoker.commonId) ?? -Infinity;
    const lowScore = scores.get(lowClub.commonId) ?? -Infinity;
    expect(lowScore).toBeGreaterThan(bjScore);
  });

  test("evaluateSimTerminal rewards crossing the 80-point flip threshold", () => {
    const below = makeSimState([[], [], [], []], [], 75, 0);
    below.isTerminal = true;
    const above = makeSimState([[], [], [], []], [], 80, 0);
    above.isTerminal = true;
    expect(evaluateSimTerminal(above, TeamId.B)).toBeGreaterThan(
      evaluateSimTerminal(below, TeamId.B) + 40,
    );
  });
});
