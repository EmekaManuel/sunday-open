import { fetchOracleFeeds, weekendWindow } from './readers/oracle.ts';
import { fetchTokenizedStocks } from './readers/tokens.ts';
import { fetchHyperliquidPerpMarks } from './readers/perps.ts';
import { fetchDexPools, summariseDex } from './readers/dex.ts';
import { fetchBorrowerPositions, fetchSpokeSnapshot } from './readers/positions.ts';
import { computeShadowPrices, runSundayOpenSimulation } from './engine/shadow.ts';
import { computeMarginOfSafety, type MarginOfSafety } from './engine/margin.ts';
import { MAG7_TOKENS } from './config.ts';
import { computeTwaps } from './engine/twap.ts';
import type { SundayOpenDB } from './db.ts';
import type {
  BorrowerPosition,
  DexPoolDepth,
  OracleFeedData,
  PerpMarkData,
  ShadowPriceResult,
  SundayOpenAggregateSimulation,
} from './types.ts';
import type { B20TokenInfo } from './readers/tokens.ts';

export interface Scenario {
  /** Percent move applied to the Friday price, e.g. -3.5. Replaces the live shadow price. */
  gapPct: number;
  /** Ticker to move, or 'ALL'. */
  ticker: string | 'ALL';
  label?: string;
}

export interface MarketState {
  timestamp: number;
  block: string;
  feed: { scheduledFrozen: boolean; anyFrozen: boolean; nextFreeze: string; nextReopen: string };
  oracles: Record<string, OracleFeedData>;
  tokens: Record<string, B20TokenInfo>;
  perps: Record<string, PerpMarkData>;
  dexPools: Record<string, DexPoolDepth[]>;
  /** Total measured 2% depth across qualifying pools, per token (USDC). */
  dexDepth2Pct: Record<string, number>;
  shadowPrices: Record<string, ShadowPriceResult>;
  /** Prices actually used for the weekend valuation: live shadow, or the scenario. */
  weekendPrices: Record<string, number>;
  scenario: Scenario | null;
  positions: BorrowerPosition[];
  positionStats: { candidates: number; borrowers: number; dustExcluded: number; totalDebtUSDC: number };
  simulation: SundayOpenAggregateSimulation;
  /** Smallest single-token drop that liquidates anyone, and debt at risk, on the book as priced above. */
  margin: MarginOfSafety[];
  /** Data sources that failed this cycle. Their signals are absent, never replaced by constants. */
  warnings: string[];
}

async function attempt<T>(name: string, warnings: string[], fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    warnings.push(`${name} unavailable: ${(e as Error).message}`);
    return fallback;
  }
}

export function applyScenario(fridayPrices: Record<string, number>, scenario: Scenario): Record<string, number> {
  const out = { ...fridayPrices };
  for (const t of Object.keys(out)) {
    if (scenario.ticker === 'ALL' || scenario.ticker === t) out[t] = fridayPrices[t] * (1 + scenario.gapPct / 100);
  }
  return out;
}

/**
 * One consistent read of everything: Chainlink (the price the Spoke uses), live signals, shadow prices,
 * real Spoke positions, and the reopening simulation. Chainlink and the Spoke are required; perps, the
 * Coinbase API and DEX pools degrade gracefully and are reported in `warnings`.
 */
export async function buildMarketState(opts: { scenario?: Scenario; refreshIndex?: boolean; db?: SundayOpenDB } = {}): Promise<MarketState> {
  const warnings: string[] = [];
  const oracles = await fetchOracleFeeds();
  const fridayPrices = Object.fromEntries(Object.entries(oracles).map(([k, v]) => [k, v.price]));

  const [tokens, dexPools] = await Promise.all([
    attempt('Coinbase tokenized-stocks API', warnings, fetchTokenizedStocks, {} as Record<string, B20TokenInfo>),
    attempt('DEX pools', warnings, () => fetchDexPools({ refreshRegistry: opts.refreshIndex !== false }), {} as Record<string, DexPoolDepth[]>),
  ]);
  const multipliers = Object.fromEntries(Object.entries(tokens).map(([k, v]) => [k, v.multiplier]));
  const perps = Object.keys(multipliers).length
    ? await attempt('Hyperliquid perps', warnings, () => fetchHyperliquidPerpMarks(multipliers), {} as Record<string, PerpMarkData>)
    : {};
  if (!Object.keys(multipliers).length) warnings.push('Hyperliquid perps unavailable: no token multipliers');

  const nowSec = Math.floor(Date.now() / 1000);
  let twaps = {};
  if (opts.db) {
    try { twaps = computeTwaps(opts.db.getDexSamples(nowSec - 1800), dexPools, nowSec); }
    catch (e) { warnings.push(`TWAP unavailable (using spot): ${(e as Error).message}`); }
  }
  const dexSummary = summariseDex(dexPools, twaps);
  const shadowPrices = computeShadowPrices({
    fridayPrices,
    dexData: dexSummary.signals,
    perpData: Object.fromEntries(Object.entries(perps).map(([k, v]) => [k, v.effectivePriceUSD])),
  });

  const scenario = opts.scenario ?? null;
  const weekendPrices = scenario
    ? applyScenario(fridayPrices, scenario)
    : Object.fromEntries(Object.entries(shadowPrices).map(([k, v]) => [k, v.shadowPrice]));

  const snapshot = await fetchSpokeSnapshot({ refreshIndex: opts.refreshIndex });
  if (snapshot.indexWarning) warnings.push(snapshot.indexWarning);
  const positions = await fetchBorrowerPositions(fridayPrices, weekendPrices, snapshot);
  const simulation = runSundayOpenSimulation(positions, dexSummary.depth2Pct);

  const win = weekendWindow();
  return {
    timestamp: Date.now(),
    block: snapshot.block.toString(),
    feed: {
      scheduledFrozen: win.scheduledFrozen,
      anyFrozen: Object.values(oracles).some((o) => o.isFrozen),
      nextFreeze: win.nextFreeze.toISOString(),
      nextReopen: win.nextReopen.toISOString(),
    },
    oracles,
    tokens,
    perps,
    dexPools,
    dexDepth2Pct: dexSummary.depth2Pct,
    shadowPrices,
    weekendPrices,
    scenario,
    positions,
    positionStats: {
      candidates: snapshot.candidates,
      borrowers: positions.length,
      dustExcluded: snapshot.dustExcluded,
      totalDebtUSDC: positions.reduce((s, p) => s + p.debtUSDC, 0),
    },
    simulation,
    margin: computeMarginOfSafety(positions, Object.keys(MAG7_TOKENS)),
    warnings,
  };
}

/** JSON-safe serialisation (BigInt and Infinity are not valid JSON). */
export function serializeState(state: unknown): string {
  return JSON.stringify(state, (_k, v) => {
    if (typeof v === 'bigint') return v.toString();
    if (typeof v === 'number' && !Number.isFinite(v)) return v > 0 ? 'Infinity' : v < 0 ? '-Infinity' : null;
    return v;
  });
}

/**
 * Re-price an existing live state under a hypothetical gap (or back to the live shadow price) without
 * re-reading prices, pools or feeds. Positions come from the cached Spoke snapshot, so slider moves are cheap.
 */
export async function withScenario(base: MarketState, scenario: Scenario | null): Promise<MarketState> {
  const fridayPrices = Object.fromEntries(Object.entries(base.oracles).map(([k, v]) => [k, v.price]));
  const weekendPrices = scenario
    ? applyScenario(fridayPrices, scenario)
    : Object.fromEntries(Object.entries(base.shadowPrices).map(([k, v]) => [k, v.shadowPrice]));
  const snapshot = await fetchSpokeSnapshot({ refreshIndex: false });
  const positions = await fetchBorrowerPositions(fridayPrices, weekendPrices, snapshot);
  const simulation = runSundayOpenSimulation(positions, base.dexDepth2Pct);
  return { ...base, scenario, weekendPrices, positions, simulation, margin: computeMarginOfSafety(positions, Object.keys(MAG7_TOKENS)) };
}
