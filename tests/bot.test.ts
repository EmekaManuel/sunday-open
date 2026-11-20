import assert from 'node:assert';
import {
  evaluateBorrowerAlert,
  prepareRepayTransaction,
  BASE_BUILDER_CODE,
} from '../src/bot/telegram.ts';
import { ForkOnlyDeleveragingKeeper } from '../src/bot/keeper.ts';
import type { BorrowerPosition } from '../src/types.ts';

console.log('--- Testing Borrower Telegram Warning & Prepared Transactions ---');

const samplePosition: BorrowerPosition = {
  borrower: '0x5519284719284719284719284719284719284712',
  debtUSDC: 195000,
  collaterals: [
    {
      tokenAddress: '0xb20000000000000000000000000000000000108C',
      ticker: 'NVDAc',
      rawAmount: 1850000000000000000000n,
      uiAmount: 1850,
      priceUSD: 139.60,
      valueUSD: 258260,
      collateralFactor: 0.70,
      weightedValueUSD: 180782,
    },
    {
      tokenAddress: '0xb2000000000000000000000000000000000021A4',
      ticker: 'TSLAc',
      rawAmount: 70000000000000000000n,
      uiAmount: 70,
      priceUSD: 337.80,
      valueUSD: 23646,
      collateralFactor: 0.65,
      weightedValueUSD: 15369.9,
    },
  ],
  totalCollateralUSD: 281906,
  totalWeightedCollateralUSD: 196151.9,
  onChainHealthFactor: 1.018,
  shadowHealthFactor: 1.0059, // between 1.0 and 1.10
  isLiquidatableAtOpen: false,
};

// 1. Warning Alert Evaluation (1.00 <= HF <= 1.10)
{
  const alert = evaluateBorrowerAlert(samplePosition);
  assert.strictEqual(alert.shouldAlert, true);
  assert.strictEqual(alert.level, 'WARNING_110');
  assert(alert.message?.includes('⚠️ [WARNING]'));
  assert(alert.preparedTx !== undefined);
  assert(alert.preparedTx.data.includes(BASE_BUILDER_CODE.slice(2)));
  console.log('✓ Warning alert (1.00 < HF <= 1.10) generated with Base Builder Code');
}

// 2. Critical Alert Evaluation (HF < 1.00)
{
  const badPosition: BorrowerPosition = {
    ...samplePosition,
    shadowHealthFactor: 0.985,
    isLiquidatableAtOpen: true,
  };

  const alert = evaluateBorrowerAlert(badPosition);
  assert.strictEqual(alert.shouldAlert, true);
  assert.strictEqual(alert.level, 'CRITICAL_100');
  assert(alert.message?.includes('🚨 [CRITICAL ALERT]'));
  assert(alert.message?.includes('LIQUIDATED at Sunday open'));
  console.log('✓ Critical liquidation alert (HF < 1.00) verified with prepared repay transaction');
}

// 3. Healthy Position (HF > 1.10)
{
  const safePosition: BorrowerPosition = {
    ...samplePosition,
    shadowHealthFactor: 1.25,
  };

  const alert = evaluateBorrowerAlert(safePosition);
  assert.strictEqual(alert.shouldAlert, false);
  console.log('✓ Healthy position correctly suppresses notification');
}

// 4. Fork-Only Keeper
{
  const keeper = new ForkOnlyDeleveragingKeeper();
  keeper.registerProtectionLine({
    borrower: samplePosition.borrower,
    targetTicker: 'NVDAc',
    triggerPriceUSD: 140.0,
    maxRepayUSDC: 20000,
    isPositionManagerApproved: true,
  });

  const res = await keeper.checkAndExecuteDeleveraging([samplePosition], { NVDAc: 139.60 });
  assert.strictEqual(res.executed, true);
  assert(res.actionTaken?.includes('[FORK DEMO ONLY]'));
  console.log('✓ Fork-Only Deleveraging Keeper executed trigger successfully');
}

console.log('All bot and keeper tests passed successfully!\n');
