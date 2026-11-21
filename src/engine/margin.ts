import type { BorrowerPosition } from '../types.ts';

export interface MarginOfSafety {
  ticker: string;
  /** Smallest drop in this token's price (percent, negative) that pushes any borrower below HF 1.0. 0 if one already is. */
  minLiquidationGapPct: number | null; // null: no borrower holds this token as collateral
  borrower?: `0x${string}`;
  borrowerHF?: number;
  borrowerDebtUSDC?: number;
  /** Debt that would be liquidatable at a -5%, -10%, -20% move in this token alone. */
  debtAtRisk: { gapPct: number; debtUSDC: number; borrowers: number }[];
}

/**
 * Exact margin of safety per token from the current book.
 * A position's HF after this token falls by g is (W - w_t*g)/D, where W is weighted collateral,
 * D is debt and w_t is the weighted value held in the token: it crosses 1.0 at g = (W - D)/w_t.
 * Positions are valued at the weekend prices in `positions` (collateral.priceUSD).
 */
export function computeMarginOfSafety(positions: BorrowerPosition[], tickers: string[]): MarginOfSafety[] {
  const GAPS = [-5, -10, -20];
  return tickers.map((ticker) => {
    let best: { g: number; p: BorrowerPosition } | null = null;
    const risk = GAPS.map((gapPct) => ({ gapPct, debtUSDC: 0, borrowers: 0 }));
    for (const p of positions) {
      const wt = p.collaterals.filter((c) => c.ticker === ticker).reduce((s, c) => s + c.weightedValueUSD, 0);
      if (wt <= 0) continue;
      const W = p.collaterals.reduce((s, c) => s + c.weightedValueUSD, 0);
      const g = Math.max(0, (W - p.debtUSDC) / wt); // fraction of the token's value that must be lost
      if (!best || g < best.g) best = { g, p };
      for (const r of risk) {
        if (g <= Math.abs(r.gapPct) / 100) {
          r.debtUSDC += p.debtUSDC;
          r.borrowers++;
        }
      }
    }
    if (!best) return { ticker, minLiquidationGapPct: null, debtAtRisk: risk };
    return {
      ticker,
      minLiquidationGapPct: best.g === 0 ? 0 : -best.g * 100,
      borrower: best.p.borrower,
      borrowerHF: best.p.shadowHealthFactor,
      borrowerDebtUSDC: best.p.debtUSDC,
      debtAtRisk: risk,
    };
  });
}
