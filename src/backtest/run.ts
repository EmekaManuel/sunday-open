import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { API_ENDPOINTS, MAG7_TOKENS } from '../config.ts';
import { JsonRpcClient } from '../rpc.ts';
import { fetchSpokeOraclePrices, fetchSpokeSnapshot, fetchBorrowerPositions } from '../readers/positions.ts';
import { fetchDexPools, summariseDex } from '../readers/dex.ts';
import { fetchTokenizedStocks } from '../readers/tokens.ts';
import { fetchLiquidations } from '../readers/liquidations.ts';
import { computeShadowPrices, runSundayOpenSimulation } from '../engine/shadow.ts';
import { computeMarginOfSafety } from '../engine/margin.ts';
import { scorePrediction, type ActualLiquidation, type Prediction } from '../prediction.ts';
import { blockAtTime, etToUtcMs } from './time.ts';

/**
 * RETROACTIVE backtest: for each completed weekend since the hub opened, rebuild the book and the weekend
 * price from archive reads at Saturday 12:00 ET and Sunday 18:00 ET, predict the Sunday-open liquidations, and
 * score against the real LiquidationCall events in the six hours after the feed restarted.
 * Differences from the live product (all labelled in the output):
 *  - prices are single-block spot readings, not 30-minute TWAPs (no recorder history exists before Nov 21);
 *  - the perp mark is the 1-hour candle open from Hyperliquid, times TODAY's Coinbase multiplier;
 *  - pool depth is measured at that block with the same quoter ladder as the live engine.
 */
const WINDOW_SEC = 6 * 3600;
const HUB_OPEN = Date.UTC(2026, 8, 25); // Sep 25, 2026

export interface SlotResult {
  slot: 'saturday-noon-et' | 'sunday-1800-et';
  block: number;
  time: string;
  borrowers: number;
  totalDebtUSDC: number;
  gapPct: Record<string, number>; // weekend price vs frozen Chainlink, per token
  sources: Record<string, number>;
  predicted: number;
  predictedRepayUSDC: number;
  hits: number;
  falseAlarms: number;
  misses: number;
  /** Smallest single-token drop (percent, from the frozen price) that would have liquidated anyone, excluding dust loans under $100. */
  smallestGapPct: number | null;
  debtAtRisk5: number;
  debtAtRisk10: number;
}
export interface WeekendResult {
  freeze: string; reopen: string; reopenBlock: number;
  actualInWindow: { user: string; repayUSDC: number; seizedRaw: string; collateralReserveId: number; block: number }[];
  slots: SlotResult[];
}

/** Debt (USDC) of loans that fall below HF 1.0 if every stock drops by `drop` from the weekend price. */
function atRisk(positions: { debtUSDC: number; totalWeightedCollateralUSD: number }[], drop: number): number {
  return positions.filter((p) => p.debtUSDC >= 100 && p.totalWeightedCollateralUSD * (1 - drop) < p.debtUSDC).reduce((s, p) => s + p.debtUSDC, 0);
}

async function hlCandles(): Promise<Record<string, Map<number, number>>> {
  const out: Record<string, Map<number, number>> = {};
  for (const ticker of Object.keys(MAG7_TOKENS)) {
    const coin = `xyz:${ticker.replace(/c$/, '')}`;
    const res = await fetch(API_ENDPOINTS.HYPERLIQUID, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'candleSnapshot', req: { coin, interval: '1h', startTime: HUB_OPEN - 86_400_000, endTime: Date.now() } }),
    });
    const c = (await res.json()) as { t: number; o: string }[];
    if (Array.isArray(c) && c.length) out[ticker] = new Map(c.map((x) => [x.t, Number(x.o)]));
  }
  return out;
}

async function cachedLiquidations(): Promise<ActualLiquidation[]> {
  const f = 'data/liquidations.json';
  if (existsSync(f)) {
    const c = JSON.parse(readFileSync(f, 'utf8')) as { upTo: number; events: ActualLiquidation[] };
    if (Date.now() - c.upTo < 3600_000) return c.events;
  }
  const events = await fetchLiquidations();
  writeFileSync(f, JSON.stringify({ upTo: Date.now(), events }));
  return events;
}

export async function runBacktest(onProgress: (s: string) => void = console.log): Promise<WeekendResult[]> {
  const rpc = new JsonRpcClient(process.env.BASE_RPC_URL || API_ENDPOINTS.BASE_RPC, [API_ENDPOINTS.BASE_BULK_RPC]);
  const tokens = await fetchTokenizedStocks();
  const multipliers = Object.fromEntries(Object.entries(tokens).map(([k, v]) => [k, v.multiplier]));
  const candles = await hlCandles();
  const liquidations = await cachedLiquidations();
  const results: WeekendResult[] = [];

  for (let fri = new Date(HUB_OPEN); ; fri = new Date(fri.getTime() + 7 * 86_400_000)) {
    const y = fri.getUTCFullYear(), m = fri.getUTCMonth() + 1, d = fri.getUTCDate();
    const addDays = (n: number): [number, number, number] => { const t = new Date(Date.UTC(y, m - 1, d + n)); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; };
    const freezeMs = etToUtcMs(y, m, d, 20);
    const reopenMs = etToUtcMs(...addDays(2), 20);
    if (reopenMs + WINDOW_SEC * 1000 > Date.now()) break; // window not complete yet
    const reopenBlock = await blockAtTime(rpc, Math.floor(reopenMs / 1000));
    const endBlock = await blockAtTime(rpc, Math.floor(reopenMs / 1000) + WINDOW_SEC);
    const actual = liquidations.filter((e) => e.block > reopenBlock && e.block <= endBlock);
    onProgress(`weekend ${new Date(freezeMs).toISOString().slice(0, 10)}: ${actual.length} real liquidations in the 6h after reopen`);

    const slots: SlotResult[] = [];
    const slotTimes: [SlotResult['slot'], number][] = [
      ['saturday-noon-et', etToUtcMs(...addDays(1), 12)],
      ['sunday-1800-et', etToUtcMs(...addDays(2), 18)],
    ];
    for (const [slot, ms] of slotTimes) {
      const block = await blockAtTime(rpc, Math.floor(ms / 1000));
      const tag = '0x' + block.toString(16);
      const friday = await fetchSpokeOraclePrices(rpc, tag, true);
      const snapshot = await fetchSpokeSnapshot({ block, refreshIndex: false });
      const pools = await fetchDexPools({ refreshRegistry: false, blockTag: tag });
      const dex = summariseDex(pools);
      const hour = Math.floor(ms / 3_600_000) * 3_600_000;
      const perp: Record<string, number> = {};
      for (const t of Object.keys(MAG7_TOKENS)) {
        const o = candles[t]?.get(hour);
        if (o && multipliers[t]) perp[t] = o * multipliers[t];
      }
      const shadow = computeShadowPrices({ fridayPrices: friday, dexData: dex.signals, perpData: perp });
      const weekend = Object.fromEntries(Object.entries(shadow).map(([k, v]) => [k, v.shadowPrice]));
      const positions = await fetchBorrowerPositions(friday, weekend, snapshot);
      const sim = runSundayOpenSimulation(positions, dex.depth2Pct);
      const margin = computeMarginOfSafety(positions.filter((p) => p.debtUSDC >= 100), Object.keys(MAG7_TOKENS));
      const pred = {
        liquidatable: sim.liquidations.map((l) => ({ borrower: l.borrower, repayUsdcRaw: String(Math.round(l.repayDebtUSDC * 1e6)), seizedRaw: String(Math.round(l.seizedCollateralAmountUI * 1e8)) })),
      } as unknown as Prediction;
      const score = scorePrediction(pred, actual);
      const gaps = margin.map((x) => x.minLiquidationGapPct).filter((x): x is number => x !== null);
      const res: SlotResult = {
        slot, block, time: new Date(ms).toISOString(),
        borrowers: positions.length,
        totalDebtUSDC: positions.reduce((s, p) => s + p.debtUSDC, 0),
        gapPct: Object.fromEntries(Object.entries(shadow).map(([k, v]) => [k, v.gapPercent])),
        sources: Object.fromEntries(Object.entries(shadow).map(([k, v]) => [k, v.sourceCount])),
        predicted: score.predicted, predictedRepayUSDC: score.predictedRepayUsdc,
        hits: score.hits.length, falseAlarms: score.falseAlarms.length, misses: score.misses.length,
        smallestGapPct: gaps.length ? Math.max(...gaps) : null, // gaps are negative: the one closest to zero is the smallest drop
        debtAtRisk5: atRisk(positions, 0.05),
        debtAtRisk10: atRisk(positions, 0.10),
      };
      slots.push(res);
      onProgress(`  ${slot} block ${block}: ${res.borrowers} borrowers, predicted ${res.predicted}, hits ${res.hits}, false alarms ${res.falseAlarms}, misses ${res.misses}`);
    }
    results.push({
      freeze: new Date(freezeMs).toISOString(), reopen: new Date(reopenMs).toISOString(), reopenBlock,
      actualInWindow: actual.map((a) => ({ user: a.user, repayUSDC: Number(a.debtAmountRestoredRaw) / 1e6, seizedRaw: a.collateralAmountRemovedRaw, collateralReserveId: a.collateralReserveId, block: a.block })),
      slots,
    });
  }
  writeFileSync('data/backtest_results.json', JSON.stringify({ generatedAt: new Date().toISOString(), label: 'RETROACTIVE backtest, not a locked prediction', results }, null, 2));
  return results;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runBacktest().then(() => console.log('wrote data/backtest_results.json')).catch((e) => { console.error(e); process.exit(1); });
}
