import { CONTRACT_ADDRESSES, MAG7_TOKENS } from '../config.ts';
import { calculateTargetRepayAmount, calculateDynamicBonus } from '../math.ts';
import type { BorrowerPosition } from '../types.ts';

// Base Builder Code suffix for attributable hackathon onchain usage
// Standard Base Builder Code format: appended to transaction calldata
export const BASE_BUILDER_CODE = '0x426173654275696c6465723a53756e6461794f70656e'; // "BaseBuilder:SundayOpen"

export interface PreparedRepayTx {
  to: `0x${string}`;
  from: `0x${string}`;
  value: '0x0';
  data: `0x${string}`;
  repayAmountUSDC: number;
  rawRepayAmount: bigint;
  targetHealthFactor: number;
  deeplink: string;
}

export interface BorrowerSubscription {
  telegramChatId: string;
  borrowerAddress: `0x${string}`;
  createdAt: number;
  lastAlertSentAt?: number;
  lastAlertLevel?: 'WARNING_110' | 'CRITICAL_100';
}

/**
 * Prepares the exact Aave V4 Spoke repay transaction for a borrower
 * to restore their Health Factor safely to 1.25.
 */
export function prepareRepayTransaction(
  position: BorrowerPosition,
  targetHF = 1.25
): PreparedRepayTx {
  const primaryCollateral = [...position.collaterals].sort(
    (a, b) => b.weightedValueUSD - a.weightedValueUSD
  )[0];

  const bonus = calculateDynamicBonus(position.shadowHealthFactor);
  const repayAmountUSDC = calculateTargetRepayAmount(
    position.totalWeightedCollateralUSD,
    position.debtUSDC,
    primaryCollateral?.collateralFactor ?? 0.70,
    bonus,
    targetHF
  );

  // USDC has 6 decimals on Base
  const rawRepayAmount = BigInt(Math.round(repayAmountUSDC * 1e6));

  // Aave V4 Spoke repay signature: repay(address asset, uint256 amount, address onBehalfOf)
  // Selector: 0x563dd613
  const selector = '0x563dd613';
  const assetPadded = CONTRACT_ADDRESSES.USDC.slice(2).padStart(64, '0');
  const amountPadded = rawRepayAmount.toString(16).padStart(64, '0');
  const onBehalfOfPadded = position.borrower.slice(2).padStart(64, '0');

  // Calldata + Base Builder Code tag
  const calldata = `${selector}${assetPadded}${amountPadded}${onBehalfOfPadded}${BASE_BUILDER_CODE.slice(2)}` as `0x${string}`;

  // EIP-681 Web3 Deeplink for self-custodial signing
  const deeplink = `ethereum:${CONTRACT_ADDRESSES.MAG7_SPOKE}@8453/repay?address=${CONTRACT_ADDRESSES.USDC}&uint256=${rawRepayAmount.toString()}`;

  return {
    to: CONTRACT_ADDRESSES.MAG7_SPOKE,
    from: position.borrower,
    value: '0x0',
    data: calldata,
    repayAmountUSDC,
    rawRepayAmount,
    targetHealthFactor: targetHF,
    deeplink,
  };
}

/**
 * Evaluates whether a borrower requires an alert and formats the exact notification.
 */
export function evaluateBorrowerAlert(position: BorrowerPosition): {
  shouldAlert: boolean;
  level?: 'WARNING_110' | 'CRITICAL_100';
  message?: string;
  preparedTx?: PreparedRepayTx;
} {
  const hf = position.shadowHealthFactor;

  if (hf > 1.10) {
    return { shouldAlert: false };
  }

  const primaryCollat = [...position.collaterals].sort(
    (a, b) => b.weightedValueUSD - a.weightedValueUSD
  )[0];
  const primaryTicker = primaryCollat ? primaryCollat.ticker : 'stock';

  const tx = prepareRepayTransaction(position, 1.25);
  const repayStr = Math.round(tx.repayAmountUSDC).toLocaleString('en-US');

  if (hf < 1.0) {
    const message =
      `🚨 [CRITICAL ALERT] Sunday Open\n\n` +
      `Your ${primaryTicker} loan would be LIQUIDATED at Sunday open.\n` +
      `Current Shadow HF: ${hf.toFixed(3)} (below 1.000)\n\n` +
      `Repaying ${repayStr} USDC brings you back to a safe 1.25 HF.\n\n` +
      `Prepared Transaction:\n` +
      `Spoke: ${CONTRACT_ADDRESSES.MAG7_SPOKE}\n` +
      `Repay Amount: ${repayStr} USDC\n` +
      `Sign safely in your wallet: ${tx.deeplink}`;

    return {
      shouldAlert: true,
      level: 'CRITICAL_100',
      message,
      preparedTx: tx,
    };
  }

  // Warning zone: 1.00 <= hf <= 1.10
  const message =
    `⚠️ [WARNING] Sunday Open\n\n` +
    `Weekend trading has pushed your ${primaryTicker} loan close to liquidation.\n` +
    `Current Shadow HF: ${hf.toFixed(3)} (threshold is 1.000)\n\n` +
    `Repaying ${repayStr} USDC restores your health factor to 1.25 before feeds reopen.\n\n` +
    `Prepared Transaction:\n` +
    `Sign safely in your wallet: ${tx.deeplink}`;

  return {
    shouldAlert: true,
    level: 'WARNING_110',
    message,
    preparedTx: tx,
  };
}
