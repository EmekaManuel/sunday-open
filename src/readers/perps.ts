import { API_ENDPOINTS, MAG7_TOKENS } from '../config.ts';
import type { PerpMarkData } from '../types.ts';

/**
 * Hyperliquid stock perps. Equity perps live on the builder-deployed "xyz" dex (HIP-3), named "xyz:NVDA".
 * The default dex has no equity markets. Tokens with no market are simply absent from the result.
 */
export async function fetchHyperliquidPerpMarks(
  tokenMultipliers: Record<string, number>
): Promise<Record<string, PerpMarkData>> {
  const res = await fetch(API_ENDPOINTS.HYPERLIQUID, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'metaAndAssetCtxs', dex: 'xyz' }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Hyperliquid HTTP ${res.status}`);
  const data = (await res.json()) as [{ universe: { name: string }[] }, { markPx: string; oraclePx?: string }[]];
  if (!Array.isArray(data) || !data[0]?.universe) throw new Error('Hyperliquid: unexpected response shape');

  const byName = new Map<string, { markPx: string; oraclePx?: string }>();
  data[0].universe.forEach((u, i) => byName.set(u.name, data[1][i]));

  const now = Math.floor(Date.now() / 1000);
  const out: Record<string, PerpMarkData> = {};
  for (const ticker of Object.keys(MAG7_TOKENS)) {
    const ctx = byName.get(`xyz:${ticker.replace(/c$/, '')}`);
    const mark = Number(ctx?.markPx);
    const mult = tokenMultipliers[ticker];
    if (!ctx || !(mark > 0) || !(mult > 0)) continue; // no market, or no multiplier: not a usable signal
    out[ticker] = {
      ticker,
      markPriceUSD: mark,
      oraclePriceUSD: Number(ctx.oraclePx) || undefined,
      multiplier: mult,
      effectivePriceUSD: mark * mult,
      updatedAt: now,
    };
  }
  return out;
}
