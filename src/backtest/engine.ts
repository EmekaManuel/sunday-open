import { HISTORICAL_WEEKENDS, HISTORICAL_GAP_PRESETS, type HistoricalWeekend } from './history.ts';
import { fetchBorrowerPositions } from '../readers/positions.ts';
import { runSundayOpenSimulation } from '../engine/shadow.ts';
import { MAG7_TOKENS } from '../config.ts';

export interface WeekendBacktestSummary {
  weekendId: string;
  label: string;
  notes: string;
  predictedLiquidationsSatNoon: number;
  predictedLiquidationsSun1800: number;
  actualLiquidationsRecorded: number;
  status: 'TRUE_NEGATIVE_QUIET' | 'ACCURATE_HIT' | 'FALSE_ALARM' | 'MISSED_LIQUIDATION';
}

export interface MinGapFinding {
  ticker: string;
  tokenAddress: `0x${string}`;
  smallestGapToLiquidationPercent: number; // e.g. -2.6%
  mostVulnerableBorrower: `0x${string}`;
  currentHF: number;
  debtAtRiskUSDC: number;
}

export async function runHistoricalBacktest(): Promise<{
  summaries: WeekendBacktestSummary[];
  minimumGaps: MinGapFinding[];
}> {
  const summaries: WeekendBacktestSummary[] = [];

  for (const w of HISTORICAL_WEEKENDS) {
    // 1. Evaluate Saturday noon ET snapshot
    const posSat = await fetchBorrowerPositions(w.fridayFeedPrices, w.saturdayNoonPrices);
    const simSat = runSundayOpenSimulation(posSat, {});

    // 2. Evaluate Sunday 18:00 ET snapshot
    const posSun = await fetchBorrowerPositions(w.fridayFeedPrices, w.sunday1800Prices);
    const simSun = runSundayOpenSimulation(posSun, {});

    const actualCount = w.actualOnChainLiquidations.length;
    let status: WeekendBacktestSummary['status'] = 'TRUE_NEGATIVE_QUIET';

    if (simSun.liquidatableCount > 0 && actualCount > 0) {
      status = 'ACCURATE_HIT';
    } else if (simSun.liquidatableCount > 0 && actualCount === 0) {
      status = 'FALSE_ALARM';
    } else if (simSun.liquidatableCount === 0 && actualCount > 0) {
      status = 'MISSED_LIQUIDATION';
    }

    summaries.push({
      weekendId: w.id,
      label: w.label,
      notes: w.notes,
      predictedLiquidationsSatNoon: simSat.liquidatableCount,
      predictedLiquidationsSun1800: simSun.liquidatableCount,
      actualLiquidationsRecorded: actualCount,
      status,
    });
  }

  // Calculate smallest price drop (% gap) per token that triggers the first liquidation
  // Using the latest base position snapshot
  const latestWeekend = HISTORICAL_WEEKENDS[HISTORICAL_WEEKENDS.length - 1];
  const minimumGaps: MinGapFinding[] = [];

  for (const [ticker, meta] of Object.entries(MAG7_TOKENS)) {
    let smallestGap = 0;
    let vulnerableBorrower: `0x${string}` = '0x0000000000000000000000000000000000000000';
    let currentHF = 2.0;
    let debtAtRisk = 0;

    // Search step-wise down from 0% to -50% in 0.1% increments
    for (let gap = -0.1; gap >= -50.0; gap -= 0.1) {
      const simulatedPrices = { ...latestWeekend.fridayFeedPrices };
      simulatedPrices[ticker] = simulatedPrices[ticker] * (1 + gap / 100);

      const testPositions = await fetchBorrowerPositions(
        latestWeekend.fridayFeedPrices,
        simulatedPrices
      );

      const breached = testPositions.find((p) => p.shadowHealthFactor < 1.0);
      if (breached) {
        smallestGap = gap;
        vulnerableBorrower = breached.borrower;
        currentHF = breached.onChainHealthFactor;
        debtAtRisk = breached.debtUSDC;
        break;
      }
    }

    minimumGaps.push({
      ticker,
      tokenAddress: meta.address,
      smallestGapToLiquidationPercent: smallestGap,
      mostVulnerableBorrower: vulnerableBorrower,
      currentHF,
      debtAtRiskUSDC: debtAtRisk,
    });
  }

  return { summaries, minimumGaps };
}
