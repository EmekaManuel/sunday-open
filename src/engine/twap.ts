import type { DexPoolDepth } from '../types.ts';

export const TWAP_WINDOW_SEC = 1800;
/** A TWAP needs real coverage: at least this many samples spanning at least this much of the window. */
export const TWAP_MIN_SAMPLES = 3;
export const TWAP_MIN_SPAN_SEC = 1200;

export interface PoolSample { timestamp: number; ticker: string; dex: string; pool_id: string; spot_price: number }
export interface Twap { price: number; samples: number; spanSec: number }

/**
 * Time-weighted average of each qualifying pool's spot price over the last 30 minutes, built from our own
 * recorded samples plus the current reading. Uniswap v4 stores no on-chain price history, so the average is
 * only as dense as the recorder cadence; the sample count and span are returned so callers can see that.
 * Each sample's price is held until the next sample (step weighting). Pools without enough coverage get no TWAP.
 */
export function computeTwaps(
  history: PoolSample[],
  current: Record<string, DexPoolDepth[]>,
  nowSec: number,
  windowSec = TWAP_WINDOW_SEC
): Record<string, Twap> {
  const series = new Map<string, { t: number; p: number }[]>();
  const add = (key: string, t: number, p: number): void => {
    if (!(p > 0) || t < nowSec - windowSec) return;
    (series.get(key) ?? series.set(key, []).get(key)!).push({ t, p });
  };
  for (const h of history) add(`${h.ticker}|${h.dex}|${h.pool_id}`, h.timestamp, h.spot_price);
  for (const [ticker, pools] of Object.entries(current)) {
    for (const p of pools) if (p.qualifies) add(`${ticker}|${p.dex}|${p.poolAddress}`, nowSec, p.spotPrice);
  }
  const out: Record<string, Twap> = {};
  for (const [key, pts] of series) {
    pts.sort((a, b) => a.t - b.t);
    // collapse duplicate timestamps (history may already contain the current cycle)
    const s = pts.filter((x, i) => i === pts.length - 1 || x.t !== pts[i + 1].t);
    const span = s[s.length - 1].t - s[0].t;
    if (s.length < TWAP_MIN_SAMPLES || span < TWAP_MIN_SPAN_SEC) continue;
    let acc = 0;
    for (let i = 0; i < s.length - 1; i++) acc += s[i].p * (s[i + 1].t - s[i].t);
    out[key] = { price: acc / span, samples: s.length, spanSec: span };
  }
  return out;
}

export function twapKey(p: DexPoolDepth): string {
  return `${p.ticker}|${p.dex}|${p.poolAddress}`;
}
