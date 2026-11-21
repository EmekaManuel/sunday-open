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
 * qualifying Aerodrome / Uniswap v4 pool prices (30-minute TWAP where recorded history allows, else spot) and Hyperliquid perp mark x multiplier.
 * Sources that are unavailable are omitted (never defaulted); with no signal the shadow price equals the Friday price.
 */
export function computeShadowPrices(params: {
  fridayPrices: Record<string, number>;
  dexData: Record<string, { aeroSpot?: number; uniSpot?: number; aeroBasis?: 'twap30m' | 'spot'; uniBasis?: 'twap30m' | 'spot' }>;
  perpData: Record<string, number>; // effective perp price
}): Record<string, ShadowPriceResult> {
  const result: Record<string, ShadowPriceResult> = {};

  for (const [ticker, meta] of Object.entries(MAG7_TOKENS)) {
    const friPrice = params.fridayPrices[ticker];
    if (friPrice === undefined) continue; // no Chainlink price: nothing to compare against
    const dex = params.dexData[ticker] || {};
    const perp = params.perpData[ticker];

    const signals: number[] = [];
    if (dex.aeroSpot) signals.push(dex.aeroSpot);
    if (dex.uniSpot) signals.push(dex.uniSpot);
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
        aerodromeSpot: dex.aeroSpot,
        uniswapV4Spot: dex.uniSpot,
        hyperliquidPerp: perp,
      },
      disagreementFlag,
      sourceCount: signals.length,
      lowConfidence: signals.length < 2,
      basis: { aerodrome: dex.aeroBasis, uniswapV4: dex.uniBasis },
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
    const depth = available2PctDepthUSDC[ticker] ?? 0; // no measured depth means zero, never a default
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

  // Compare seized collateral to the measured 2% depth. Beyond the measured range the real price impact
  // is unknown, so the ratio is reported as is (Infinity when no depth exists) and impact is only
  // modelled inside the measured range: linear up to 2% at ratio 1, capped there.
  const priceImpactByToken: Record<string, number> = {};
  for (const [ticker, data] of Object.entries(seizedByToken)) {
    if (data.available2PercentDepthUSDC > 0) {
      data.depthAbsorptionRatio = data.totalSeizedUSD / data.available2PercentDepthUSDC;
      data.canAbsorb = data.depthAbsorptionRatio <= 1.0;
      priceImpactByToken[ticker] = Math.min(data.depthAbsorptionRatio, 1) * 0.02;
    } else if (data.totalSeizedUSD > 0) {
      data.depthAbsorptionRatio = Number.POSITIVE_INFINITY;
      data.canAbsorb = false;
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
    liquidations: liquidatablePositions,
    totalDebtLiquidatableUSDC,
    totalRepayRequiredUSDC,
    seizedByToken,
    secondRoundLiquidations,
    timestamp: Date.now(),
    assumptions: [
      'Chainlink feeds reopen at Sunday 20:00 ET at live Shadow Price',
      'Liquidators repay only debt required to restore HF to target 1.24 (Aave V4 spec)',
      'Liquidators sell seized collateral immediately into available DEX liquidity',
      'Second-round pass applies price impact only within the measured 2% depth (capped at 2%); impact beyond measured depth is not modelled, and is reported as the seized/depth ratio',
      'Depth is measured from Uniswap v4 quoter / Aerodrome reserves at snapshot time and changes continuously',
    ],
  };
}
