import { CONTRACT_ADDRESSES, MAG7_TOKENS, USDC_RESERVE_ID } from '../config.ts';
import { JsonRpcClient } from '../rpc.ts';
import { loadSpokeIndex, updateSpokeIndex } from './spokeIndex.ts';
import type { BorrowerCollateral, BorrowerPosition } from '../types.ts';

/**
 * Real borrower positions read from the Aave V4 MAG7 Spoke on Base.
 *
 * Source of truth: Spoke.getUserAccountData (health factor), getUserSuppliedAssets,
 * getUserReserveStatus (collateral flag), getUserTotalDebt, getDynamicReserveConfig.
 * Nothing here is hardcoded or simulated.
 */

const SPOKE = CONTRACT_ADDRESSES.MAG7_SPOKE;
const ORACLE = '0xaBaf048fD7675Ea34a84332371ffd5D55E322A47' as `0x${string}`; // Spoke.ORACLE()
const WAD = 1e18;
const USDC_DECIMALS = 6;
const SNAPSHOT_TTL_MS = 60_000;
/** Debt below this is dust: it can't matter for liquidations and its HF is noise. */
export const DUST_DEBT_USD = Number(process.env.DUST_DEBT_USD || 10);

// Function selectors (keccak of the signature, verified with `cast sig`).
const SEL = {
  getUserAccountData: '0xbf92857c', // (address)
  getUserSuppliedAssets: '0xf1568a89', // (uint256,address)
  getUserReserveStatus: '0xa2a522f1', // (uint256,address) -> (bool collateral, bool borrowing)
  getUserPosition: '0x869da9db', // (uint256,address) -> (..., dynamicConfigKey)
  getUserTotalDebt: '0x9b7172a6', // (uint256,address)
  getDynamicReserveConfig: '0xec17bb00', // (uint256,uint32) -> (collateralFactor bps, maxBonus bps, fee bps)
  getReservePrice: '0xd45c35ff', // oracle (uint256) -> 8 decimals
};

const w = (n: bigint | number): string => BigInt(n).toString(16).padStart(64, '0');
const addrArg = (a: string): string => '0'.repeat(24) + a.toLowerCase().replace(/^0x/, '');
const words = (hex: string): bigint[] => {
  const h = hex.slice(2);
  const out: bigint[] = [];
  for (let i = 0; i + 64 <= h.length; i += 64) out.push(BigInt('0x' + h.slice(i, i + 64)));
  return out;
};

const TICKERS = Object.values(MAG7_TOKENS).sort((a, b) => a.reserveId - b.reserveId);

export interface SpokeSnapshotUser {
  borrower: `0x${string}`;
  spokeHealthFactor: number; // WAD -> number
  debtUSDC: number;
  reserves: {
    ticker: string;
    rawAmount: bigint;
    isCollateral: boolean;
    collateralFactor: number; // fraction, e.g. 0.70
  }[];
}

export interface SpokeSnapshot {
  block: bigint;
  fetchedAt: number;
  candidates: number;
  dustExcluded: number;
  users: SpokeSnapshotUser[];
}

let cache: SpokeSnapshot | null = null;

/** Price (USD) the Spoke's own oracle returns per reserve right now. */
export async function fetchSpokeOraclePrices(
  rpc = new JsonRpcClient(),
  blockTag: string = 'latest'
): Promise<Record<string, number>> {
  const res = await rpc.multicall(
    TICKERS.map((t) => ({ to: ORACLE, data: (SEL.getReservePrice + w(t.reserveId)) as `0x${string}` })),
    400,
    blockTag
  );
  const out: Record<string, number> = {};
  TICKERS.forEach((t, i) => {
    if (res[i] === null) throw new Error(`oracle price unavailable for ${t.ticker}`);
    out[t.ticker] = Number(BigInt(res[i]!)) / 1e8;
  });
  return out;
}

/** Everything position-related that does not depend on price. Cached briefly. */
export async function fetchSpokeSnapshot(opts: { refreshIndex?: boolean; force?: boolean } = {}): Promise<SpokeSnapshot> {
  if (!opts.force && cache && Date.now() - cache.fetchedAt < SNAPSHOT_TTL_MS) return cache;

  const rpc = new JsonRpcClient();
  const idx = opts.refreshIndex === false ? loadSpokeIndex() : await updateSpokeIndex();
  const block = await rpc.getBlockNumber();
  const blockTag = '0x' + block.toString(16); // pin every read to one block for consistency
  const cands = idx.addresses as `0x${string}`[];

  // Phase 1: account data for every candidate; keep those with debt.
  const acct = await rpc.multicall(
    cands.map((a) => ({ to: SPOKE, data: (SEL.getUserAccountData + addrArg(a)) as `0x${string}` })),
    400,
    blockTag
  );
  const debtors: { addr: `0x${string}`; hf: number }[] = [];
  cands.forEach((a, i) => {
    const r = acct[i];
    if (!r) return;
    const x = words(r); // [riskPremium, avgCF, HF, collValue, debtValue, collCount, borrowCount]
    if (x.length >= 7 && x[4] > 0n) debtors.push({ addr: a, hf: Number(x[2]) / WAD });
  });

  // Phase 2: per-reserve supply, collateral flag, config key, plus USDC debt.
  const perUser = TICKERS.length * 3 + 1;
  const calls = debtors.flatMap(({ addr }) => [
    ...TICKERS.flatMap((t) => [
      { to: SPOKE, data: (SEL.getUserSuppliedAssets + w(t.reserveId) + addrArg(addr)) as `0x${string}` },
      { to: SPOKE, data: (SEL.getUserReserveStatus + w(t.reserveId) + addrArg(addr)) as `0x${string}` },
      { to: SPOKE, data: (SEL.getUserPosition + w(t.reserveId) + addrArg(addr)) as `0x${string}` },
    ]),
    { to: SPOKE, data: (SEL.getUserTotalDebt + w(USDC_RESERVE_ID) + addrArg(addr)) as `0x${string}` },
  ]);
  const res = await rpc.multicall(calls, 500, blockTag);

  // Phase 3: collateral factors for each (reserve, configKey) pair actually in use.
  const keysNeeded = new Map<string, { reserveId: number; key: number }>();
  const raw: { addr: `0x${string}`; hf: number; debt: bigint; rows: { t: (typeof TICKERS)[number]; amt: bigint; coll: boolean; key: number }[] }[] = [];
  debtors.forEach((d, ui) => {
    const base = ui * perUser;
    const rows = TICKERS.map((t, ti) => {
      const supplied = res[base + ti * 3];
      const status = res[base + ti * 3 + 1];
      const pos = res[base + ti * 3 + 2];
      const amt = supplied ? BigInt(supplied) : 0n;
      const coll = status ? words(status)[0] === 1n : false;
      const key = pos ? Number(words(pos)[4] ?? 0n) : 0;
      if (amt > 0n && coll) keysNeeded.set(`${t.reserveId}:${key}`, { reserveId: t.reserveId, key });
      return { t, amt, coll, key };
    });
    const debtRaw = res[base + TICKERS.length * 3];
    raw.push({ addr: d.addr, hf: d.hf, debt: debtRaw ? BigInt(debtRaw) : 0n, rows });
  });

  const keyList = [...keysNeeded.values()];
  const cfRes = await rpc.multicall(
    keyList.map((k) => ({ to: SPOKE, data: (SEL.getDynamicReserveConfig + w(k.reserveId) + w(k.key)) as `0x${string}` })),
    400,
    blockTag
  );
  const cf = new Map<string, number>();
  keyList.forEach((k, i) => {
    if (cfRes[i] === null) throw new Error(`config unavailable for reserve ${k.reserveId} key ${k.key}`);
    cf.set(`${k.reserveId}:${k.key}`, Number(words(cfRes[i]!)[0]) / 10_000);
  });

  let dustExcluded = 0;
  const users: SpokeSnapshotUser[] = [];
  for (const u of raw) {
    const debtUSDC = Number(u.debt) / 10 ** USDC_DECIMALS;
    if (debtUSDC < DUST_DEBT_USD) {
      dustExcluded++;
      continue;
    }
    users.push({
      borrower: u.addr,
      spokeHealthFactor: u.hf,
      debtUSDC,
      reserves: u.rows
        .filter((r) => r.amt > 0n)
        .map((r) => ({
          ticker: r.t.ticker,
          rawAmount: r.amt,
          isCollateral: r.coll,
          collateralFactor: r.coll ? (cf.get(`${r.t.reserveId}:${r.key}`) ?? 0) : 0,
        })),
    });
  }

  cache = { block, fetchedAt: Date.now(), candidates: cands.length, dustExcluded, users };
  return cache;
}

/**
 * Build BorrowerPositions priced at `fridayPrices` (what the Spoke sees while the feed is frozen)
 * and `weekendPrices` (the shadow price). Only supplies flagged as collateral count toward HF,
 * exactly as the Spoke does. Positions are sorted by shadow HF ascending.
 */
export async function fetchBorrowerPositions(
  fridayPrices: Record<string, number>,
  weekendPrices: Record<string, number>,
  snapshot?: SpokeSnapshot
): Promise<BorrowerPosition[]> {
  const snap = snapshot ?? (await fetchSpokeSnapshot());
  const positions: BorrowerPosition[] = [];

  for (const u of snap.users) {
    const collaterals: BorrowerCollateral[] = [];
    let fridayWeighted = 0;
    let shadowWeighted = 0;
    let totalColl = 0;

    for (const r of u.reserves) {
      if (!r.isCollateral) continue;
      const meta = MAG7_TOKENS[r.ticker];
      const ui = Number(r.rawAmount) / 10 ** meta.decimals;
      const fri = fridayPrices[r.ticker];
      const wk = weekendPrices[r.ticker] ?? fri;
      if (fri === undefined) throw new Error(`no Friday price for ${r.ticker}`);
      fridayWeighted += ui * fri * r.collateralFactor;
      shadowWeighted += ui * wk * r.collateralFactor;
      totalColl += ui * fri;
      collaterals.push({
        tokenAddress: meta.address,
        ticker: r.ticker,
        rawAmount: r.rawAmount,
        uiAmount: ui,
        priceUSD: fri,
        valueUSD: ui * fri,
        collateralFactor: r.collateralFactor,
        weightedValueUSD: ui * fri * r.collateralFactor,
      });
    }

    const onChainHF = u.debtUSDC > 0 ? fridayWeighted / u.debtUSDC : Number.POSITIVE_INFINITY;
    const shadowHF = u.debtUSDC > 0 ? shadowWeighted / u.debtUSDC : Number.POSITIVE_INFINITY;
    positions.push({
      borrower: u.borrower,
      debtUSDC: u.debtUSDC,
      collaterals,
      totalCollateralUSD: totalColl,
      totalWeightedCollateralUSD: fridayWeighted,
      onChainHealthFactor: onChainHF,
      shadowHealthFactor: shadowHF,
      isLiquidatableAtOpen: shadowHF < 1.0,
      spokeHealthFactor: u.spokeHealthFactor,
    });
  }

  return positions.sort((a, b) => a.shadowHealthFactor - b.shadowHealthFactor);
}
