import assert from 'node:assert';
import {
  calculateHealthFactor,
  calculateDynamicBonus,
  calculateTargetRepayAmount,
  simulatePositionLiquidation,
  calculateMedian,
  checkDisagreement,
} from '../src/math.ts';
import { SPOKE_LIQUIDATION_CONFIG } from '../src/config.ts';

console.log('--- Testing Sunday Open Mathematical Engine ---');

// 1. Health Factor
{
  const hfHealthy = calculateHealthFactor(1400, 1000);
  assert.strictEqual(hfHealthy, 1.4);

  const hfLiquidatable = calculateHealthFactor(980, 1000);
  assert.strictEqual(hfLiquidatable, 0.98);

  const hfZeroDebt = calculateHealthFactor(1000, 0);
  assert.strictEqual(hfZeroDebt, Number.POSITIVE_INFINITY);
  console.log('✓ Health Factor calculations verified');
}

// 2. Dynamic Liquidation Bonus
{
  const bonusHealthy = calculateDynamicBonus(1.05);
  assert.strictEqual(bonusHealthy, 0);

  const bonusMax = calculateDynamicBonus(0.85);
  assert.strictEqual(bonusMax, 0.055);

  const bonusAtMaxEdge = calculateDynamicBonus(0.90);
  assert.strictEqual(bonusAtMaxEdge, 0.055);

  // At HF = 0.98:
  // normalizedDist = (0.98 - 0.90) / 0.10 = 0.80
  // bonusMultiplier = 1.0 - (0.80 * 0.10) = 0.92
  // expected bonus = 0.055 * 0.92 = 0.0506
  const bonusMid = calculateDynamicBonus(0.98);
  assert(Math.abs(bonusMid - 0.0506) < 1e-6, `Expected ~0.0506, got ${bonusMid}`);

  // At HF = 1.0:
  // bonusMultiplier = 1.0 - 0.10 = 0.90
  // expected = 0.055 * 0.90 = 0.0495
  const bonusAtOne = calculateDynamicBonus(0.999999);
  assert(Math.abs(bonusAtOne - 0.0495) < 1e-4);
  console.log('✓ Dynamic liquidation bonus Dutch auction curve verified');
}

// 3. Target Repay Amount & Seized Collateral
{
  // Position: NVDAc 10 shares @ $140, CF 0.70. Weighted collat = 980. Debt = 1000 USDC.
  const bonus = calculateDynamicBonus(0.98);
  const repay = calculateTargetRepayAmount(980, 1000, 0.70, bonus, 1.24);

  // Check post liquidation HF
  const remainingDebt = 1000 - repay;
  const seizedValue = repay * (1.0 + bonus);
  const remainingWeighted = 980 - seizedValue * 0.70;
  const postHF = remainingWeighted / remainingDebt;

  assert(Math.abs(postHF - 1.24) < 1e-4, `Expected target HF 1.24, got ${postHF}`);
  console.log(`✓ Target-HF Repay amount restores position to exactly 1.24 (Repay: $${repay.toFixed(2)} USDC)`);
}

// 4. simulatePositionLiquidation (synthetic fixtures, not real positions)
{
  const coll = (units: number, price: number) => ({
    tokenAddress: '0xb20000000000000000000000000000000000108C' as `0x${string}`,
    ticker: 'NVDAc', rawAmount: BigInt(units * 1e8), uiAmount: units, priceUSD: price, valueUSD: units * price,
    collateralFactor: 0.70, weightedValueUSD: units * price * 0.70, fridayPriceUSD: price, maxLiquidationBonus: 0.055, liquidationFee: 0.1,
  });
  const ADDR = '0x1234567890123456789012345678901234567890';

  // large enough that no dust rule applies: repay goes exactly to the target HF
  const big = simulatePositionLiquidation(ADDR, 10000, [coll(100, 140)])!; // collateral 14000, weighted 9800, HF 0.98
  assert(big !== null);
  assert.strictEqual(big.seizedCollateralTicker, 'NVDAc');
  assert(Math.abs(big.postHF - 1.24) < 1e-4);
  assert(big.repayDebtUSDC < 10000);

  // dust rule 1: repaying to target would leave under $1,000 of debt -> all debt is repaid
  const small = simulatePositionLiquidation(ADDR, 1000, [coll(10, 140)])!; // HF 0.98, target repay ~ $515 leaves $485
  assert(Math.abs(small.repayDebtUSDC - 1000) < 1e-6, `repay ${small.repayDebtUSDC}`);

  // dust rule 3: the seizure would leave under $1,000 of collateral while debt remains -> seize it all
  const leaveDust = simulatePositionLiquidation(ADDR, 5000, [coll(36, 140)])!; // collateral 5040, weighted 3528, HF 0.7056
  assert(Math.abs(leaveDust.seizedCollateralValueUSD - 5040) < 1e-6, `seized ${leaveDust.seizedCollateralValueUSD}`);
  console.log('✓ Liquidation simulation matches contract mechanics incl. $1,000 dust rules');
}

// 5. Median & Disagreement Check
{
  const medOdd = calculateMedian([100, 102, 101]);
  assert.strictEqual(medOdd, 101);

  const medEven = calculateMedian([100, 104]);
  assert.strictEqual(medEven, 102);

  const agree = checkDisagreement([100, 100.5, 100.8]);
  assert.strictEqual(agree, false);

  const disagree = checkDisagreement([100, 102.5]); // 2.5% > 1%
  assert.strictEqual(disagree, true);
  console.log('✓ Median and source divergence detection verified');
}

console.log('All mathematical engine tests passed successfully!\n');
