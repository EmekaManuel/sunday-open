import { keccak256, toBytes } from 'viem';
import { BASE_CHAIN_ID, CONTRACT_ADDRESSES, MAG7_TOKENS } from './config.ts';
import type { MarketState } from './state.ts';
import type { LiquidationSimulationResult } from './types.ts';

/**
 * A locked forecast. Everything is an integer or a string so the canonical bytes do not depend on
 * floating-point formatting: prices are 1e8 fixed point, USD figures are whole cents, amounts are raw
 * token units (8 decimals), health factors are 1e4 fixed point.
 * This is an ESTIMATE made from public data at `madeAt`; it is not a guarantee of what will happen.
 */
export interface Prediction {
  version: 1;
  kind: 'estimate';
  weekendId: number; // UTC date of the scheduled feed reopen as YYYYMMDD
  madeAt: number; // unix seconds of the state read
  label: string;
  chainId: number;
  spoke: string;
  block: string; // block the book was read at
  reopenAt: string; // ISO time the feeds are scheduled to restart
  prices: Record<string, { fridayE8: string; weekendE8: string; sources: number; lowConfidence: boolean }>;
  liquidatable: PredictedLiquidation[];
  secondRound: PredictedLiquidation[];
  perToken: Record<string, { seizedUsdCents: string; depth2PctUsdCents: string; ratioBps: string }>;
  assumptions: string[];
}

export interface PredictedLiquidation {
  borrower: string;
  hfE4: string; // shadow health factor
  repayUsdcRaw: string; // USDC, 6 decimals
  collateralToken: string; // ticker
  collateralTokenAddress: string;
  seizedRaw: string; // raw token units, 8 decimals
  seizedUsdCents: string;
}

const cents = (usd: number): string => String(Math.round(usd * 100));
const e8 = (x: number): string => String(Math.round(x * 1e8));

export function weekendIdFromReopen(reopenIso: string): number {
  const d = new Date(reopenIso);
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

export function buildPrediction(state: MarketState, label: string): Prediction {
  const liq = (l: LiquidationSimulationResult, hf: number): PredictedLiquidation => ({
    borrower: l.borrower.toLowerCase(),
    hfE4: String(Math.round(hf * 1e4)),
    repayUsdcRaw: String(Math.round(l.repayDebtUSDC * 1e6)),
    collateralToken: l.seizedCollateralTicker,
    collateralTokenAddress: l.seizedCollateralToken.toLowerCase(),
    seizedRaw: String(Math.round(l.seizedCollateralAmountUI * 1e8)),
    seizedUsdCents: cents(l.seizedCollateralValueUSD),
  });
  const hfOf = new Map(state.positions.map((p) => [p.borrower.toLowerCase(), p.shadowHealthFactor]));
  const sim = state.simulation;
  const first = sim.liquidations.map((l) => liq(l, hfOf.get(l.borrower.toLowerCase()) ?? l.initialHF));
  const second = sim.secondRoundLiquidations.map((l) => liq(l, l.initialHF));

  const prices: Prediction['prices'] = {};
  for (const [t, sp] of Object.entries(state.shadowPrices)) {
    prices[t] = { fridayE8: e8(sp.fridayFrozenPrice), weekendE8: e8(state.weekendPrices[t] ?? sp.shadowPrice), sources: sp.sourceCount, lowConfidence: sp.lowConfidence };
  }
  const perToken: Prediction['perToken'] = {};
  for (const [t, v] of Object.entries(sim.seizedByToken)) {
    perToken[t] = {
      seizedUsdCents: cents(v.totalSeizedUSD),
      depth2PctUsdCents: cents(v.available2PercentDepthUSDC),
      ratioBps: Number.isFinite(v.depthAbsorptionRatio) ? String(Math.round(v.depthAbsorptionRatio * 1e4)) : 'inf',
    };
  }
  const bySize = (a: PredictedLiquidation, b: PredictedLiquidation): number => (a.borrower < b.borrower ? -1 : 1);
  return {
    version: 1,
    kind: 'estimate',
    weekendId: weekendIdFromReopen(state.feed.nextReopen),
    madeAt: Math.floor(state.timestamp / 1000),
    label,
    chainId: BASE_CHAIN_ID,
    spoke: CONTRACT_ADDRESSES.MAG7_SPOKE.toLowerCase(),
    block: state.block,
    reopenAt: state.feed.nextReopen,
    prices,
    liquidatable: first.sort(bySize),
    secondRound: second.sort(bySize),
    perToken,
    assumptions: sim.assumptions,
  };
}

/** Deterministic JSON: object keys sorted, no whitespace. Arrays keep their order. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}

/** keccak256 over the UTF-8 bytes of the canonical JSON: the value written on chain at commit time. */
export function hashPrediction(p: Prediction): { canonical: string; hash: `0x${string}` } {
  const canonical = canonicalJson(p);
  return { canonical, hash: keccak256(toBytes(canonical)) };
}

/** One real `LiquidationCall` from the Spoke (see src/readers/liquidations.ts). */
export interface ActualLiquidation {
  user: string;
  collateralReserveId: number;
  debtAmountRestoredRaw: string; // USDC, 6 decimals
  collateralAmountRemovedRaw: string; // token units, 8 decimals
  block: number;
  txHash: string;
}

export interface Score {
  predicted: number;
  actual: number;
  hits: { borrower: string; repayErrorPct: number; seizedErrorPct: number }[];
  misses: string[]; // liquidated but not predicted
  falseAlarms: string[]; // predicted but not liquidated
  /** Sum of actual repay over hits and misses vs the prediction, in USDC. */
  actualRepayUsdc: number;
  predictedRepayUsdc: number;
}

const pctErr = (pred: number, act: number): number => (act === 0 ? (pred === 0 ? 0 : 100) : ((pred - act) / act) * 100);

/**
 * Score a prediction against the real liquidations after reopen. A borrower liquidated several times is
 * summed. Predictions are matched by borrower address only; amounts are compared for matched borrowers.
 */
export function scorePrediction(pred: Prediction, actual: ActualLiquidation[]): Score {
  const byUser = new Map<string, { repay: number; seized: number }>();
  for (const a of actual) {
    const k = a.user.toLowerCase();
    const cur = byUser.get(k) ?? { repay: 0, seized: 0 };
    cur.repay += Number(a.debtAmountRestoredRaw);
    cur.seized += Number(a.collateralAmountRemovedRaw);
    byUser.set(k, cur);
  }
  const predictedSet = new Map(pred.liquidatable.map((l) => [l.borrower.toLowerCase(), l]));
  const hits: Score['hits'] = [];
  const falseAlarms: string[] = [];
  for (const [b, l] of predictedSet) {
    const a = byUser.get(b);
    if (a) hits.push({ borrower: b, repayErrorPct: pctErr(Number(l.repayUsdcRaw), a.repay), seizedErrorPct: pctErr(Number(l.seizedRaw), a.seized) });
    else falseAlarms.push(b);
  }
  const misses = [...byUser.keys()].filter((b) => !predictedSet.has(b));
  return {
    predicted: predictedSet.size,
    actual: byUser.size,
    hits,
    misses,
    falseAlarms,
    actualRepayUsdc: [...byUser.values()].reduce((s, v) => s + v.repay, 0) / 1e6,
    predictedRepayUsdc: pred.liquidatable.reduce((s, l) => s + Number(l.repayUsdcRaw), 0) / 1e6,
  };
}
