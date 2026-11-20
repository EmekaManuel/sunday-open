import { MAG7_TOKENS, SPOKE_LIQUIDATION_CONFIG } from '../config.ts';
import { calculateMedian, checkDisagreement, simulatePositionLiquidation } from '../math.ts';
import type {
  ShadowPriceResult,
  BorrowerPosition,
  SundayOpenAggregateSimulation,
  LiquidationSimulationResult,
} from '../types.ts';

/**
 * Computes Shadow Prices across all Mag-7 tokens by taking the median of
 * Aerodrome TWAP, Uniswap v4 TWAP, and Hyperliquid Perp Mark * Multiplier.
 */
export function computeShadowPrices(params: {
  fridayPrices: Record<string, number>;
  dexData: Record<string, { aeroTwap?: number; uniTwap?: number }>;
  perpData: Record<string, number>; // effective perp price
}): Record<string, ShadowPriceResult> {
  const result: Record<string, ShadowPriceResult> = {};

  for (const [ticker, meta] of Object.entries(MAG7_TOKENS)) {
    const friPrice = params.fridayPrices[ticker] || 100.0;
    const dex = params.dexData[ticker] || {};
    const perp = params.perpData[ticker];

    const signals: number[] = [];
    if (dex.aeroTwap) signals.push(dex.aeroTwap);
    if (dex.uniTwap) signals.push(dex.uniTwap);
    if (perp) signals.push(perp);

    const shadowPrice = signals.length > 0 ? calculateMedian(signals) : friPrice;
    const disagreementFlag = checkDisagreement(signals);

    const minSignal = signals.length > 0 ? Math.min(...signals) : shadowPrice;
    const maxSignal = signals.length > 0 ? Math.max(...signals) : shadowPrice;
    const spreadBandPercent = minSignal > 0 ? ((maxSignal - minSignal) / minSignal) * 100 : 0;
    const gapPercent = ((shadowPrice - friPrice) / friPrice) * 100;

    result[ticker] = {
      tokenAddress: meta.address,
      ticker,
      fridayFrozenPrice: friPrice,
      shadowPrice,
      gapPercent,
      spreadBandPercent,
      sources: {
        aerodromeTwap: dex.aeroTwap,
        uniswapV4Twap: dex.uniTwap,
        hyperliquidPerp: perp,
      },
      disagreementFlag,
    };
  }

  return result;
}

/**
 * Simulates Sunday Open reopening:
 * 1. Checks every position under 1.0
 * 2. Computes exact V4 liquidation (target HF 1.24, dynamic bonus, fee, stock seized)
 * 3. Aggregates seized stock and compares to available 2% DEX depth
 * 4. Runs second-round pass with applied price impact
 */
export function runSundayOpenSimulation(
  positions: BorrowerPosition[],
  available2PctDepthUSDC: Record<string, number>
): SundayOpenAggregateSimulation {
  const liquidatablePositions: LiquidationSimulationResult[] = [];
  const seizedByToken: SundayOpenAggregateSimulation['seizedByToken'] = {};

  // Initialize seized accumulators
  for (const [ticker, meta] of Object.entries(MAG7_TOKENS)) {
    const depth = available2PctDepthUSDC[ticker] || 500_000;
    seizedByToken[ticker] = {
      ticker,
      tokenAddress: meta.address,
      totalSeizedUI: 0,
      totalSeizedUSD: 0,
      available2PercentDepthUSDC: depth,
      depthAbsorptionRatio: 0,
      canAbsorb: true,
    };
  }

  let totalDebtLiquidatableUSDC = 0;
  let totalRepayRequiredUSDC = 0;

  for (const pos of positions) {
    if (pos.shadowHealthFactor < 1.0) {
      const sim = simulatePositionLiquidation(pos.borrower, pos.debtUSDC, pos.collaterals);
      if (sim) {
        liquidatablePositions.push(sim);
        totalDebtLiquidatableUSDC += pos.debtUSDC;
        totalRepayRequiredUSDC += sim.repayDebtUSDC;

        const accumulator = seizedByToken[sim.seizedCollateralTicker];
        if (accumulator) {
          accumulator.totalSeizedUI += sim.seizedCollateralAmountUI;
          accumulator.totalSeizedUSD += sim.seizedCollateralValueUSD;
        }
      }
    }
  }

  // Check absorption against 2% depth and calculate price impact
  const priceImpactByToken: Record<string, number> = {};
  for (const [ticker, data] of Object.entries(seizedByToken)) {
    if (data.available2PercentDepthUSDC > 0) {
      data.depthAbsorptionRatio = data.totalSeizedUSD / data.available2PercentDepthUSDC;
      data.canAbsorb = data.depthAbsorptionRatio <= 1.0;
      // Linear impact approximation beyond depth
      priceImpactByToken[ticker] = data.depthAbsorptionRatio * 0.02;
    }
  }

  // Second-round pass: apply price impact from liquidation sales
  const secondRoundLiquidations: LiquidationSimulationResult[] = [];
  for (const pos of positions) {
    if (pos.shadowHealthFactor >= 1.0) {
      // Re-evaluate with discounted collateral
      const discountedCollaterals = pos.collaterals.map((c) => {
        const impact = priceImpactByToken[c.ticker] || 0;
        const discountedPrice = c.priceUSD * (1 - impact);
        const discountedValue = c.uiAmount * discountedPrice;
        return {
          ...c,
          priceUSD: discountedPrice,
          valueUSD: discountedValue,
          weightedValueUSD: discountedValue * c.collateralFactor,
        };
      });

      const totalWeighted = discountedCollaterals.reduce((s, c) => s + c.weightedValueUSD, 0);
      const secondRoundHF = totalWeighted / pos.debtUSDC;

      if (secondRoundHF < 1.0) {
        const sim2 = simulatePositionLiquidation(pos.borrower, pos.debtUSDC, discountedCollaterals);
        if (sim2) {
          secondRoundLiquidations.push(sim2);
        }
      }
    }
  }

  return {
    totalPositionsEvaluated: positions.length,
    liquidatableCount: liquidatablePositions.length,
    totalDebtLiquidatableUSDC,
    totalRepayRequiredUSDC,
    seizedByToken,
    secondRoundLiquidations,
    timestamp: Date.now(),
    assumptions: [
      'Chainlink feeds reopen at Sunday 20:00 ET at live Shadow Price',
      'Liquidators repay only debt required to restore HF to target 1.24 (Aave V4 spec)',
      'Liquidators sell seized collateral immediately into available DEX liquidity',
      'Second-round pass models ripple effect if seized collateral exceeds 2% pool depth',
    ],
  };
}
