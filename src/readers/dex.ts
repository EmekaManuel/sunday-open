import { twapKey, type Twap } from '../engine/twap.ts';
import { API_ENDPOINTS, CONTRACT_ADDRESSES, MAG7_TOKENS } from '../config.ts';
import { JsonRpcClient } from '../rpc.ts';
import { updateV4PoolRegistry, type V4Pool } from './dexPools.ts';
import type { DexPoolDepth } from '../types.ts';

const STATE_VIEW = '0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71' as `0x${string}`;
const V4_QUOTER = '0x0d5e0F971ED27FBfF6c2837bf31316121532048D' as `0x${string}`;
const AERO_V2_FACTORY = '0x420DD381b31aEf6683db6B902084cB0FFECe40Da' as `0x${string}`;
const DYNAMIC_FEE_FLAG = 0x800000;

/** A pool is a price signal only if its fee is under 1% and it can absorb at least this much at <=2% shortfall. */
export const MIN_POOL_DEPTH_USD = Number(process.env.MIN_POOL_DEPTH_USD || 500);
const MAX_SHORTFALL = 0.02;
/** Sell sizes (USD at spot) probed per pool; depth is interpolated between the last size under 2% and the first over it. */
const LADDER_USD = [250, 500, 1000, 2000, 3000, 5000, 7500, 10_000, 20_000, 50_000, 100_000, 250_000];

const SEL = {
  getSlot0: '0xc815641c', // StateView (bytes32) -> (sqrtPriceX96, tick, protocolFee, lpFee)
  getLiquidity: '0xfa6793d5', // StateView (bytes32)
  quoteExactInputSingle: '0xaa9d21cb', // V4Quoter ((PoolKey,bool,uint128,bytes)) -> (amountOut, gasEstimate)
  getPool: '0x79bc57d5', // Aerodrome v2 factory (address,address,bool)
  getReserves: '0x0902f1ac',
  token0: '0x0dfe1681',
  getFee: '0xcc56b2c5', // Aerodrome v2 factory (address,bool)
};

const w = (n: bigint | number): string => BigInt(n).toString(16).padStart(64, '0');
const a32 = (a: string): string => '0'.repeat(24) + a.toLowerCase().replace(/^0x/, '');
const words = (hex: string): bigint[] => {
  const h = hex.slice(2);
  const o: bigint[] = [];
  for (let i = 0; i + 64 <= h.length; i += 64) o.push(BigInt('0x' + h.slice(i, i + 64)));
  return o;
};
const signed24 = (n: number): bigint => BigInt.asUintN(256, BigInt(n));

/** Interpolate the sale size at which shortfall crosses MAX_SHORTFALL. Returns USDC proceeds at that size. */
function depthFromLadder(points: { usd: number; shortfall: number | null }[]): number {
  let lastGood: { usd: number; shortfall: number } | null = null;
  for (const p of points) {
    if (p.shortfall === null) break; // quote reverted: size exceeds the pool's reach
    if (p.shortfall <= MAX_SHORTFALL) {
      lastGood = { usd: p.usd, shortfall: p.shortfall };
      continue;
    }
    if (!lastGood) return 0;
    const t = (MAX_SHORTFALL - lastGood.shortfall) / (p.shortfall - lastGood.shortfall);
    return (lastGood.usd + t * (p.usd - lastGood.usd)) * (1 - MAX_SHORTFALL);
  }
  return lastGood ? lastGood.usd * (1 - lastGood.shortfall) : 0; // lower bound: never crossed 2%
}

function qualify(feePips: number | 'dynamic', depth: number): { qualifies: boolean; reason?: string } {
  if (feePips !== 'dynamic' && feePips >= 10_000) return { qualifies: false, reason: `fee ${(feePips / 1e4).toFixed(2)}% too high to be arbitraged tightly` };
  if (depth < MIN_POOL_DEPTH_USD) return { qualifies: false, reason: `2% depth $${depth.toFixed(0)} below $${MIN_POOL_DEPTH_USD}` };
  return { qualifies: true };
}

async function readUniswapV4(rpc: InstanceType<typeof JsonRpcClient>, pools: V4Pool[], blockTag = 'latest'): Promise<DexPoolDepth[]> {
  const live = pools;
  const st = await rpc.multicall(
    live.flatMap((p) => [
      { to: STATE_VIEW, data: (SEL.getSlot0 + p.poolId.slice(2)) as `0x${string}` },
      { to: STATE_VIEW, data: (SEL.getLiquidity + p.poolId.slice(2)) as `0x${string}` },
    ]),
    400,
    blockTag
  );

  const active: { pool: V4Pool; spot: number; sqrtP: number }[] = [];
  live.forEach((pool, i) => {
    const slot0 = st[i * 2];
    const liq = st[i * 2 + 1];
    if (!slot0 || !liq || BigInt(liq) === 0n) return; // uninitialised or no in-range liquidity
    const sqrtP = Number(words(slot0)[0]) / 2 ** 96;
    if (!(sqrtP > 0)) return;
    const dec = MAG7_TOKENS[pool.ticker].decimals;
    // currency0 = USDC (6dp), currency1 = token; P = token_raw / usdc_raw
    active.push({ pool, sqrtP, spot: 10 ** (dec - 6) / (sqrtP * sqrtP) });
  });

  const quoteCalls = active.flatMap(({ pool, spot }) =>
    LADDER_USD.map((usd) => {
      const dec = MAG7_TOKENS[pool.ticker].decimals;
      const amount = BigInt(Math.floor((usd / spot) * 10 ** dec));
      const data =
        SEL.quoteExactInputSingle +
        w(0x20) + // offset to the params tuple
        a32(CONTRACT_ADDRESSES.USDC) + // PoolKey.currency0
        a32(MAG7_TOKENS[pool.ticker].address) + // currency1
        w(pool.fee) +
        w(signed24(pool.tickSpacing)) +
        a32(pool.hooks) +
        w(0) + // zeroForOne = false: sell currency1 (the stock) for USDC
        w(amount) +
        w(0x100) + // offset to hookData
        w(0); // hookData length
      return { to: V4_QUOTER, data: data as `0x${string}` };
    })
  );
  const q = quoteCalls.length ? await rpc.batchCall(quoteCalls, { gas: 30_000_000, batchSize: LADDER_USD.length, concurrency: 4, blockTag }) : [];

  return active.map(({ pool, spot }, pi) => {
    const dec = MAG7_TOKENS[pool.ticker].decimals;
    const points = LADDER_USD.map((usd, li) => {
      const r = q[pi * LADDER_USD.length + li];
      if (!r) return { usd, shortfall: null };
      const out = Number(words(r)[0]) / 1e6;
      const amount = Math.floor((usd / spot) * 10 ** dec) / 10 ** dec;
      return { usd, shortfall: 1 - out / (amount * spot) };
    });
    const depth = depthFromLadder(points);
    const feePips = pool.fee === DYNAMIC_FEE_FLAG ? 'dynamic' : pool.fee;
    const qual = qualify(feePips, depth);
    return {
      tokenAddress: MAG7_TOKENS[pool.ticker].address,
      ticker: pool.ticker,
      dex: 'Uniswap_v4' as const,
      poolAddress: pool.poolId,
      feePips,
      hooks: pool.hooks,
      spotPrice: spot,
      depth2PercentUSDC: depth,
      depthMethod: 'quoter' as const,
      qualifies: qual.qualifies,
      disqualifiedReason: qual.reason,
    };
  });
}

async function readAerodromeV2(rpc: InstanceType<typeof JsonRpcClient>, blockTag = 'latest'): Promise<DexPoolDepth[]> {
  const tokens = Object.values(MAG7_TOKENS);
  const pools = await rpc.multicall(
    tokens.map((t) => ({
      to: AERO_V2_FACTORY,
      data: (SEL.getPool + a32(t.address) + a32(CONTRACT_ADDRESSES.USDC) + w(0)) as `0x${string}`, // volatile
    })),
    400,
    blockTag
  );
  const found = tokens
    .map((t, i) => ({ t, pool: pools[i] ? ('0x' + pools[i]!.slice(26)) as `0x${string}` : null }))
    .filter((x) => x.pool && BigInt(x.pool) !== 0n) as { t: (typeof tokens)[number]; pool: `0x${string}` }[];
  if (!found.length) return [];

  const r = await rpc.multicall(
    found.flatMap(({ pool }) => [
      { to: pool, data: SEL.getReserves as `0x${string}` },
      { to: pool, data: SEL.token0 as `0x${string}` },
      { to: AERO_V2_FACTORY, data: (SEL.getFee + a32(pool) + w(0)) as `0x${string}` },
    ]),
    400,
    blockTag
  );
  const out: DexPoolDepth[] = [];
  found.forEach(({ t, pool }, i) => {
    const res = r[i * 3], tok0 = r[i * 3 + 1], feeR = r[i * 3 + 2];
    if (!res || !tok0 || !feeR) return;
    const [r0, r1] = words(res);
    const usdcIsToken0 = BigInt(tok0) === BigInt(CONTRACT_ADDRESSES.USDC);
    const usdcRes = Number(usdcIsToken0 ? r0 : r1) / 1e6;
    const tokRes = Number(usdcIsToken0 ? r1 : r0) / 10 ** t.decimals;
    if (!(usdcRes > 0) || !(tokRes > 0)) return;
    const fee = Number(BigInt(feeR)) / 10_000; // Aerodrome fee is in bps/100 (30 -> 0.3%)
    // constant-product: avg-price shortfall s for input dx (after fee): dx(1-f) = x((1-f)/(1-s) - 1)
    const dxEff = (tokRes * ((1 - fee) / (1 - MAX_SHORTFALL) - 1)) ;
    const dx = dxEff > 0 ? dxEff / (1 - fee) : 0;
    const dy = (usdcRes * dx * (1 - fee)) / (tokRes + dx * (1 - fee));
    const feePips = Math.round(fee * 1e6);
    const qual = qualify(feePips, dy);
    out.push({
      tokenAddress: t.address,
      ticker: t.ticker,
      dex: 'Aerodrome',
      poolAddress: pool,
      feePips,
      spotPrice: usdcRes / tokRes,
      depth2PercentUSDC: dy,
      depthMethod: 'constant-product',
      qualifies: qual.qualifies,
      disqualifiedReason: qual.reason,
    });
  });
  return out;
}

/**
 * Every Aerodrome v2 and Uniswap v4 pool with liquidity for each token, with measured spot and 2% depth.
 * Pools that fail the quality rules are included but flagged `qualifies: false` with the reason.
 */
export async function fetchDexPools(opts: { refreshRegistry?: boolean; blockTag?: string } = {}): Promise<Record<string, DexPoolDepth[]>> {
  const rpc = new JsonRpcClient(API_ENDPOINTS.BASE_BULK_RPC, [API_ENDPOINTS.BASE_RPC]);
  const registry = opts.refreshRegistry === false ? [] : await updateV4PoolRegistry();
  const pools = registry.length ? registry : (await import('./dexPools.ts')).loadRegistryPools();
  const [v4, aero] = await Promise.all([readUniswapV4(rpc, pools, opts.blockTag), readAerodromeV2(rpc, opts.blockTag)]);
  const result: Record<string, DexPoolDepth[]> = {};
  for (const t of Object.keys(MAG7_TOKENS)) result[t] = [];
  for (const p of [...v4, ...aero]) result[p.ticker].push(p);
  for (const t of Object.keys(result)) result[t].sort((a, b) => b.depth2PercentUSDC - a.depth2PercentUSDC);
  return result;
}

/**
 * One signal per DEX per token: the qualifying pool with the greatest measured depth. The signal is that pool's
 * 30-minute TWAP when `twaps` has one, otherwise its spot (basis says which). Also returns total qualifying
 * depth (what a liquidator could actually sell into).
 */
export function summariseDex(
  pools: Record<string, DexPoolDepth[]>,
  twaps: Record<string, Twap> = {}
): {
  signals: Record<string, { aeroSpot?: number; uniSpot?: number; aeroBasis?: 'twap30m' | 'spot'; uniBasis?: 'twap30m' | 'spot' }>;
  depth2Pct: Record<string, number>;
} {
  const signals: Record<string, { aeroSpot?: number; uniSpot?: number; aeroBasis?: 'twap30m' | 'spot'; uniBasis?: 'twap30m' | 'spot' }> = {};
  const depth2Pct: Record<string, number> = {};
  for (const [ticker, list] of Object.entries(pools)) {
    const q = list.filter((p) => p.qualifies);
    const best = (dex: DexPoolDepth['dex']) => q.filter((p) => p.dex === dex).sort((a, b) => b.depth2PercentUSDC - a.depth2PercentUSDC)[0];
    const pick = (p?: DexPoolDepth): { price?: number; basis?: 'twap30m' | 'spot' } => {
      if (!p) return {};
      const t = twaps[twapKey(p)];
      return t ? { price: t.price, basis: 'twap30m' } : { price: p.spotPrice, basis: 'spot' };
    };
    const a = pick(best('Aerodrome'));
    const u = pick(best('Uniswap_v4'));
    signals[ticker] = { aeroSpot: a.price, uniSpot: u.price, aeroBasis: a.basis, uniBasis: u.basis };
    depth2Pct[ticker] = q.reduce((s, p) => s + p.depth2PercentUSDC, 0);
  }
  return { signals, depth2Pct };
}
