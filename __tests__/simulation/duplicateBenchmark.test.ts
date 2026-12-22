import {
  defaultRuleBasedPolicy,
  runDuplicateBenchmark,
} from "../helpers/duplicateArena";
import { gameLogger, LogLevel } from "../../src/utils/gameLogger";

describe("Duplicate-Deal 2v2 AI Benchmark", () => {
  const dealCount = parseInt(process.env.BENCHMARK_DEALS || "6", 10);
  const baseSeed = parseInt(process.env.BENCHMARK_SEED || "4200", 10);

  beforeAll(() => {
    gameLogger.setLogLevel(LogLevel.ERROR);
  });

  test("runs paired duplicate deals symmetrically with zero rule violations", async () => {
    const summary = await runDuplicateBenchmark(
      dealCount,
      baseSeed,
      defaultRuleBasedPolicy,
      defaultRuleBasedPolicy,
    );

    // Temporarily raise log level to INFO so the benchmark summary actually prints
    gameLogger.setLogLevel(LogLevel.INFO);
    gameLogger.info(
      "duplicate_benchmark_summary",
      {
        deals: summary.deals,
        legs: summary.deals * 2,
        policyAWinRate: summary.policyAWinRate,
        avgPointsPerRound: summary.avgPointsPerRound,
        avgPolicyANetPointDelta: summary.avgPolicyANetPointDelta,
        stdErrorPointDelta: summary.stdErrorPointDelta,
        attackingRoundWinRate: summary.attackingRoundWinRate,
        defendingRoundWinRate: summary.defendingRoundWinRate,
        policyAKittyCaptureDelta: summary.policyAKittyCaptureDelta,
        policyAKittyBonusDelta: summary.policyAKittyBonusDelta,
        kittyCaptureRate: summary.kittyCaptureRate,
        avgKittyBonusWhenCaptured: summary.avgKittyBonusWhenCaptured,
        totalRuleViolations: summary.totalRuleViolations,
      },
      `[Duplicate Benchmark] deals=${summary.deals} (${summary.deals * 2} legs) | ` +
        `A_win=${(summary.policyAWinRate * 100).toFixed(1)}% | ` +
        `avg_pts=${summary.avgPointsPerRound.toFixed(1)} | ` +
        `net_pts_delta=${summary.avgPolicyANetPointDelta.toFixed(1)}±${summary.stdErrorPointDelta.toFixed(1)} | ` +
        `atk_wr=${(summary.attackingRoundWinRate * 100).toFixed(1)}% def_wr=${(summary.defendingRoundWinRate * 100).toFixed(1)}% | ` +
        `kitty_cap=${(summary.kittyCaptureRate * 100).toFixed(1)}% (avg +${summary.avgKittyBonusWhenCaptured.toFixed(1)}, Δcap=${(summary.policyAKittyCaptureDelta * 100).toFixed(1)}%, Δbonus=${summary.policyAKittyBonusDelta.toFixed(1)}) | ` +
        `violations=${summary.totalRuleViolations}`,
    );
    gameLogger.setLogLevel(LogLevel.ERROR);

    if (summary.allViolations.length > 0) {
      gameLogger.error("duplicate_benchmark_violations", {
        violations: summary.allViolations,
      });
    }

    expect(summary.totalRuleViolations).toBe(0);
    // Self-play on identical duplicate deals must conserve total legs and be exactly symmetric
    expect(summary.policyAWins + summary.policyBWins + summary.ties).toBe(
      dealCount * 2,
    );
    expect(summary.policyAWins).toBe(summary.policyBWins);
    expect(summary.avgPolicyANetPointDelta).toBe(0);
    expect(summary.avgPointsPerRound).toBeGreaterThanOrEqual(0);
  }, 60000);
});
