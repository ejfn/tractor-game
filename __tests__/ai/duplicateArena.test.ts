import {
  defaultRuleBasedPolicy,
  runDuplicateBenchmark,
} from "../helpers/duplicateArena";

describe("Duplicate Benchmark Arena", () => {
  test("runDuplicateBenchmark self-play is symmetric with avgPointsPerRound", async () => {
    const summary = await runDuplicateBenchmark(
      2,
      5500,
      defaultRuleBasedPolicy,
      defaultRuleBasedPolicy,
    );
    expect(summary.totalRuleViolations).toBe(0);
    expect(summary.policyAWins).toBe(summary.policyBWins);
    expect(summary.avgPolicyANetPointDelta).toBe(0);
    expect(summary.avgPointsPerRound).toBeGreaterThanOrEqual(0);
    expect(summary.policyAKittyCaptureDelta).toBe(0);
  });
});
