import { DUST_LIQUIDATION_THRESHOLD_USD, SPOKE_LIQUIDATION_CONFIG } from './config.ts';
import type { BorrowerCollateral, LiquidationSimulationResult } from './types.ts';

/**
 * Calculates the on-chain or shadow Health Factor for an Aave V4 Spoke position.
 * HF = Total Weighted Collateral Value / Total Debt Value
 */
export function calculateHealthFactor(
  weightedCollateralUSD: number,
  debtUSDC: number,
  usdcPriceUSD: number = 1.0
): number {
  const debtUSD = debtUSDC * usdcPriceUSD;
  if (debtUSD <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  return weightedCollateralUSD / debtUSD;
}

/**
 * Calculates dynamic liquidation bonus based on current Health Factor.
 * For HF <= 0.90: bonus is max 5.5% (0.055)
 * For 0.90 < HF < 1.00: bonus scales down linearly to 4.95% (0.055 * 0.90)
 */
export function calculateDynamicBonus(
  healthFactor: number,
  config = SPOKE_LIQUIDATION_CONFIG
): number {
  if (healthFactor <= config.HEALTH_FACTOR_MAX_BONUS) {
    return config.MAX_LIQUIDATION_BONUS;
  }
  if (healthFactor >= 1.0) {
    // If not under 1.0, not liquidatable
    return 0;
  }

  const hfRange = 1.0 - config.HEALTH_FACTOR_MAX_BONUS; // 0.10
  const normalizedDist = (healthFactor - config.HEALTH_FACTOR_MAX_BONUS) / hfRange;
  const factorSpread = 1.0 - config.LIQUIDATION_BONUS_FACTOR; // 0.10
  const bonusMultiplier = 1.0 - normalizedDist * factorSpread;

  return config.MAX_LIQUIDATION_BONUS * bonusMultiplier;
}

/**
 * Calculates the exact debt repay amount required to bring the borrower's
 * Health Factor back to target (1.24) in Aave V4.
 */
export function calculateTargetRepayAmount(
  totalWeightedCollateralUSD: number,
  totalDebtUSDC: number,
  collateralFactor: number,
  bonus: number,
  targetHF = SPOKE_LIQUIDATION_CONFIG.TARGET_HEALTH_FACTOR
): number {
  const denominator = targetHF - (1.0 + bonus) * collateralFactor;

  if (denominator <= 0) {
    // Edge condition: position insolvent beyond target recovery
    return totalDebtUSDC;
  }

  const numerator = targetHF * totalDebtUSDC - totalWeightedCollateralUSD;
  const targetRepay = numerator / denominator;

  if (targetRepay <= 0) return 0;
  return Math.min(targetRepay, totalDebtUSDC);
}

/**
 * Simulates the liquidation of a single position at the given prices.
 */
export function simulatePositionLiquidation(
  borrower: `0x${string}`,
  debtUSDC: number,
  collaterals: BorrowerCollateral[],
  config = SPOKE_LIQUIDATION_CONFIG
): LiquidationSimulationResult | null {
  const totalWeightedCollateralUSD = collaterals.reduce(
    (sum, c) => sum + c.weightedValueUSD,
    0
  );
  const currentHF = calculateHealthFactor(totalWeightedCollateralUSD, debtUSDC);

  if (currentHF >= 1.0) {
    return null; // Position is healthy; no liquidation occurs
  }

  // Find primary collateral asset (largest weighted collateral value)
  const primaryCollateral = [...collaterals].sort(
    (a, b) => b.weightedValueUSD - a.weightedValueUSD
  )[0];

  if (!primaryCollateral || primaryCollateral.priceUSD <= 0) {
    return null;
  }

  // Bonus and protocol fee are per reserve in the Spoke; fall back to the global config only if absent.
  const reserveConfig = {
    ...config,
    MAX_LIQUIDATION_BONUS: primaryCollateral.maxLiquidationBonus ?? config.MAX_LIQUIDATION_BONUS,
    LIQUIDATION_PROTOCOL_FEE: primaryCollateral.liquidationFee ?? config.LIQUIDATION_PROTOCOL_FEE,
  };
  const bonus = calculateDynamicBonus(currentHF, reserveConfig);
  let repayDebtUSDC = calculateTargetRepayAmount(
    totalWeightedCollateralUSD,
    debtUSDC,
    primaryCollateral.collateralFactor,
    bonus,
    config.TARGET_HEALTH_FACTOR
  );

  // Dust rules from aave-v4 LiquidationLogic._calculateLiquidationAmounts (threshold $1,000):
  //  1. if repaying to target would leave less than the threshold of debt, all debt is repaid;
  //  2. seizure cannot exceed what the borrower holds in that reserve (then repay follows from the collateral);
  //  3. if seizure would leave less than the threshold of that collateral while debt remains, all of it is seized.
  const dust = DUST_LIQUIDATION_THRESHOLD_USD;
  if (repayDebtUSDC < debtUSDC && debtUSDC - repayDebtUSDC < dust) repayDebtUSDC = debtUSDC;
  const collateralValue = primaryCollateral.valueUSD;
  const seizeValue = repayDebtUSDC * (1.0 + bonus);
  if (seizeValue > collateralValue || (repayDebtUSDC < debtUSDC && collateralValue - seizeValue < dust)) {
    repayDebtUSDC = Math.min(collateralValue / (1.0 + bonus), debtUSDC);
  }

  const totalCollateralValueToSeizeUSD = repayDebtUSDC * (1.0 + bonus);
  const seizedCollateralAmountUI =
    totalCollateralValueToSeizeUSD / primaryCollateral.priceUSD;

  const protocolFeeUSDC =
    repayDebtUSDC * bonus * reserveConfig.LIQUIDATION_PROTOCOL_FEE;

  // Verify post liquidation HF
  const remainingDebt = debtUSDC - repayDebtUSDC;
  const remainingWeightedCollateral =
    totalWeightedCollateralUSD -
    repayDebtUSDC * (1.0 + bonus) * primaryCollateral.collateralFactor;
  const postHF =
    remainingDebt <= 0
      ? Number.POSITIVE_INFINITY
      : remainingWeightedCollateral / remainingDebt;

  return {
    borrower,
    initialHF: currentHF,
    postHF,
    repayDebtUSDC,
    seizedCollateralTicker: primaryCollateral.ticker,
    seizedCollateralToken: primaryCollateral.tokenAddress,
    seizedCollateralAmountUI,
    seizedCollateralValueUSD: totalCollateralValueToSeizeUSD,
    bonusPercent: bonus * 100,
    protocolFeeUSDC,
  };
}

/**
 * Computes the statistical median of numeric price signals.
 */
export function calculateMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Checks for source disagreement greater than 1% threshold.
 */
export function checkDisagreement(values: number[]): boolean {
  if (values.length < 2) return false;
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min <= 0) return true;
  return (max - min) / min > 0.01; // > 1%
}
