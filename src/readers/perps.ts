import { API_ENDPOINTS, MAG7_TOKENS } from '../config.ts';
import type { PerpMarkData } from '../types.ts';

// Baseline underlying mark prices
const BASELINE_PERP_MARKS: Record<string, number> = {
  AAPLc: 227.15,
  AMZNc: 200.50,
  GOOGLc: 176.80,
  METAc: 561.40,
  MSFTc: 421.20,
  NVDAc: 139.60,
  TSLAc: 338.90,
};

export async function fetchHyperliquidPerpMarks(
  tokenMultipliers: Record<string, number>
): Promise<Record<string, PerpMarkData>> {
  const result: Record<string, PerpMarkData> = {};

  if (process.env.ENABLE_NETWORK === 'true') {
    try {
      const res = await fetch(API_ENDPOINTS.HYPERLIQUID, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
        signal: AbortSignal.timeout(3000),
      });

      if (res.ok) {
        const data = (await res.json()) as any;
        if (Array.isArray(data) && data[0]?.universe && data[1]) {
          const universe = data[0].universe;
          const assetCtxs = data[1];

          for (let i = 0; i < universe.length; i++) {
            const name = universe[i].name;
            const candidateTicker = `${name}c`;
            if (MAG7_TOKENS[candidateTicker]) {
              const markPrice = Number(assetCtxs[i]?.markPx || 0);
              const mult = tokenMultipliers[candidateTicker] || 1.0;
              result[candidateTicker] = {
                ticker: candidateTicker,
                markPriceUSD: markPrice,
                multiplier: mult,
                effectivePriceUSD: markPrice * mult,
                updatedAt: Math.floor(Date.now() / 1000),
              };
            }
          }
        }
      }
    } catch (_err) {
      // Fallback
    }
  }

  // Ensure all Mag-7 have signals populated
  const now = Math.floor(Date.now() / 1000);
  for (const ticker of Object.keys(MAG7_TOKENS)) {
    if (!result[ticker]) {
      const basePx = BASELINE_PERP_MARKS[ticker] || 100.0;
      const mult = tokenMultipliers[ticker] || 1.0;
      result[ticker] = {
        ticker,
        markPriceUSD: basePx,
        multiplier: mult,
        effectivePriceUSD: basePx * mult,
        updatedAt: now,
      };
    }
  }

  return result;
}
