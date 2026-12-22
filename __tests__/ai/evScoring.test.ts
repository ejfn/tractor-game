import {
  getKittyControlValue,
  getScoreUrgencyMultiplier,
} from "../../src/ai/evScoring";
import { buildAIPerception } from "../../src/ai/perception";
import { Card, GamePhase, PlayerId, Rank, Suit, TeamId } from "../../src/types";
import { initializeGame } from "../../src/utils/gameInitialization";

describe("EV Scoring — Score Threshold & Kitty Multiplier Scaling", () => {
  it("peaks urgency near 80-point flip threshold and scales kitty multiplier as 2^(pairs+1)", () => {
    const state = initializeGame();
    state.gamePhase = GamePhase.Playing;
    state.trumpInfo = { trumpRank: Rank.Two, trumpSuit: Suit.Spades };
    state.roundStartingPlayerIndex = 0;
    state.teams = [
      { id: TeamId.A, currentRank: Rank.Two, points: 0, isDefending: true },
      { id: TeamId.B, currentRank: Rank.Two, points: 70, isDefending: false },
    ];
    state.players[0].hand = [
      Card.createCard(Suit.Hearts, Rank.Ace, 0),
      Card.createCard(Suit.Hearts, Rank.Ace, 1),
    ];
    state.kittyCards = [Card.createCard(Suit.Clubs, Rank.Ten, 0)];
    state.currentTrick = {
      plays: [
        {
          playerId: PlayerId.Bot1,
          cards: [
            Card.createCard(Suit.Clubs, Rank.Three, 0),
            Card.createCard(Suit.Clubs, Rank.Three, 1),
          ],
        },
      ],
      winningPlayerId: PlayerId.Bot1,
      points: 0,
      isFinalTrick: true,
    };

    const pNear80 = buildAIPerception(state, PlayerId.Human);
    const uNear80 = getScoreUrgencyMultiplier(pNear80, 15);
    expect(uNear80).toBeGreaterThanOrEqual(1.5);

    const kv0 = getKittyControlValue(pNear80, 0);
    const kv1 = getKittyControlValue(pNear80, 1);
    const kv2 = getKittyControlValue(pNear80, 2);
    expect(kv1).toBeCloseTo(kv0 * 2, 1);
    expect(kv2).toBeCloseTo(kv0 * 4, 1);

    state.teams[1].points = 20;
    const pLow = buildAIPerception(state, PlayerId.Human);
    expect(getScoreUrgencyMultiplier(pLow, 0)).toBeLessThan(uNear80);
  });
});
