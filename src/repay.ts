import { BASE_CHAIN_ID, CONTRACT_ADDRESSES, USDC_RESERVE_ID } from './config.ts';
import type { BorrowerPosition } from './types.ts';

/** Spoke.repay(uint256 reserveId, uint256 amount, address onBehalfOf). Selector verified present in the Spoke implementation bytecode. */
export const REPAY_SELECTOR = '0xb1e8f8ef';

export interface RepayPlan {
  to: `0x${string}`; // the MAG7 Spoke proxy
  chainId: number;
  data: `0x${string}`;
  value: '0x0';
  reserveId: number;
  amountUSDC: number;
  rawAmount: bigint; // USDC, 6 decimals, rounded up so the target is met
  targetHealthFactor: number;
  hfBefore: number; // at the prices the plan was built from (weekend / scenario prices)
  hfAfter: number;
  /** Builder code attached as an ERC-8021 data suffix, or null if BUILDER_CODE is not configured. */
  builderCode: string | null;
  notes: string[];
}

const word = (n: bigint | number): string => BigInt(n).toString(16).padStart(64, '0');

/**
 * ERC-8021 "Schema 0" attribution suffix: ASCII codes, one length byte, schema id 0x00, then the 16-byte marker.
 * Solidity ignores extra calldata, so the suffix does not change what the Spoke executes.
 * Layout (schema 0): codes (ASCII) | codes length (1 byte, AFTER the codes) | schema id 0x00 | 16-byte marker 0x8021 x8.
 * Verified against ox's Attribution.toDataSuffix (tests/repay.test.ts) and Base's builder-code docs.
 */
export function builderCodeSuffix(code: string): string {
  const ascii = Buffer.from(code, 'utf8');
  if (ascii.length === 0 || ascii.length > 255) throw new Error('builder code must be 1-255 bytes');
  return ascii.toString('hex') + ascii.length.toString(16).padStart(2, '0') + '00' + '80218021802180218021802180218021';
}

/**
 * The exact repay that brings a borrower to `targetHF`. A voluntary repay of R USDC cuts debt D to D - R with
 * collateral W unchanged, so HF' = W / (D - R) and R = D - W / targetHF. (No liquidation bonus is involved.)
 * W is the weighted collateral at the position's current valuation prices.
 */
export function prepareRepay(position: BorrowerPosition, targetHF = 1.25, builderCode: string | null = process.env.BUILDER_CODE || null): RepayPlan {
  const W = position.collaterals.reduce((s, c) => s + c.weightedValueUSD, 0);
  const D = position.debtUSDC;
  const exact = Math.min(D, Math.max(0, D - W / targetHF));
  const rawAmount = BigInt(Math.ceil(exact * 1e6));
  const amountUSDC = Number(rawAmount) / 1e6;
  const remaining = D - amountUSDC;

  let data = `${REPAY_SELECTOR}${word(USDC_RESERVE_ID)}${word(rawAmount)}${word(BigInt(position.borrower))}`;
  if (builderCode) data += builderCodeSuffix(builderCode);

  return {
    to: CONTRACT_ADDRESSES.MAG7_SPOKE,
    chainId: BASE_CHAIN_ID,
    data: data as `0x${string}`,
    value: '0x0',
    reserveId: USDC_RESERVE_ID,
    amountUSDC,
    rawAmount,
    targetHealthFactor: targetHF,
    hfBefore: D > 0 ? W / D : Number.POSITIVE_INFINITY,
    hfAfter: remaining > 0 ? W / remaining : Number.POSITIVE_INFINITY,
    builderCode,
    notes: [
      'You sign this in your own wallet; Sunday Open never holds keys or funds.',
      'Your wallet must hold the USDC and have approved it for the pull. Check the spender your wallet shows; this has not been verified here.',
      'Amounts use the prices the page is currently showing and move with the market; repay a little more for a margin.',
      ...(builderCode ? [] : ['No builder code is configured (set BUILDER_CODE), so this transaction carries no attribution tag.']),
    ],
  };
}
