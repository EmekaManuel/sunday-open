import { CONTRACT_ADDRESSES } from '../config.ts';
import type { BorrowerPosition } from '../types.ts';

import { prepareRepay } from '../repay.ts';

export interface PreparedRepayTx {
  to: `0x${string}`;
  from: `0x${string}`;
  value: '0x0';
  data: `0x${string}`;
  repayAmountUSDC: number;
  rawRepayAmount: bigint;
  targetHealthFactor: number;
}

export interface BorrowerSubscription {
  telegramChatId: string;
  borrowerAddress: `0x${string}`;
  createdAt: number;
  lastAlertSentAt?: number;
  lastAlertLevel?: 'WARNING_110' | 'CRITICAL_100';
}

/** Prepares the exact Aave V4 Spoke repay that restores a borrower to `targetHF` (see src/repay.ts). */
export function prepareRepayTransaction(position: BorrowerPosition, targetHF = 1.25): PreparedRepayTx {
  const plan = prepareRepay(position, targetHF);
  return {
    to: plan.to,
    from: position.borrower,
    value: plan.value,
    data: plan.data,
    repayAmountUSDC: plan.amountUSDC,
    rawRepayAmount: plan.rawAmount,
    targetHealthFactor: plan.targetHealthFactor,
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
      `Open the Sunday Open page to review and sign the repay in your own wallet.`;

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
    `Open the Sunday Open page to review and sign the repay in your own wallet.`;

  return {
    shouldAlert: true,
    level: 'WARNING_110',
    message,
    preparedTx: tx,
  };
}
