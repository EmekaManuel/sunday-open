import * as fs from 'node:fs';
import * as path from 'node:path';
import { API_ENDPOINTS, CONTRACT_ADDRESSES, MAG7_TOKENS, SPOKE_DEPLOY_BLOCK } from '../config.ts';
import { JsonRpcClient } from '../rpc.ts';

export const UNIV4_POOL_MANAGER = '0x498581fF718922c3f8e6A244956aF099B2652b2b' as `0x${string}`;
// keccak256("Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)")
const INITIALIZE_TOPIC = '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438';
const REGISTRY_PATH = process.env.V4_POOLS_PATH || './data/dex_pools_v4.json';
const STEP = 10_000;
const PARALLEL = 8;

export interface V4Pool {
  ticker: string;
  poolId: `0x${string}`;
  fee: number; // pips, or 0x800000 (8388608) for dynamic-fee pools
  tickSpacing: number;
  hooks: `0x${string}`;
  initBlock: number;
}

interface Registry {
  lastBlock: number;
  pools: V4Pool[];
}

function load(): Registry {
  try {
    const raw = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
    // an earlier discovery run saved a bare array; it covered everything up to about this block
    if (Array.isArray(raw)) return { lastBlock: 60_113_000, pools: raw };
    return raw as Registry;
  } catch (_e) {
    return { lastBlock: SPOKE_DEPLOY_BLOCK - 1, pools: [] };
  }
}

/**
 * Every Uniswap v4 pool pairing one of our tokens with USDC, from PoolManager Initialize events.
 * Stock tokens (0xb2...) sort above USDC (0x83...), so the token is always currency1 (topic 3).
 * Incremental and safe: lastBlock only advances over fully fetched ranges.
 */
export async function updateV4PoolRegistry(log: (m: string) => void = () => {}): Promise<V4Pool[]> {
  const reg = load();
  const rpc = new JsonRpcClient(API_ENDPOINTS.BASE_LOGS_RPC);
  const head = Number(await rpc.getBlockNumber());
  const byAddr = new Map(
    Object.values(MAG7_TOKENS).map((t) => ['0x' + '0'.repeat(24) + t.address.slice(2).toLowerCase(), t.ticker])
  );
  const tokenTopics = [...byAddr.keys()];
  const usdcTopic = '0x' + '0'.repeat(24) + CONTRACT_ADDRESSES.USDC.slice(2).toLowerCase();

  const ranges: [number, number][] = [];
  for (let b = reg.lastBlock + 1; b <= head; b += STEP) ranges.push([b, Math.min(b + STEP - 1, head)]);
  const known = new Map(reg.pools.map((p) => [p.poolId, p]));
  let doneUpTo = reg.lastBlock;

  for (let i = 0; i < ranges.length; i += PARALLEL) {
    const batch = ranges.slice(i, i + PARALLEL);
    const results = await Promise.all(
      batch.map(async ([f, t]) => {
        for (let a = 0; a < 6; a++) {
          try {
            return await rpc.getLogs({
              address: UNIV4_POOL_MANAGER,
              fromBlock: '0x' + f.toString(16),
              toBlock: '0x' + t.toString(16),
              topics: [INITIALIZE_TOPIC, null, usdcTopic, tokenTopics],
            });
          } catch (_e) {
            await new Promise((r) => setTimeout(r, 1000 * (a + 1)));
          }
        }
        throw new Error(`Initialize logs ${f}-${t} failed`);
      })
    );
    for (const logs of results) {
      for (const l of logs) {
        const d = (l.data as string).slice(2);
        const w = (n: number) => BigInt('0x' + d.slice(n * 64, n * 64 + 64));
        const ts = Number(w(1));
        known.set(l.topics[1], {
          ticker: byAddr.get(l.topics[3].toLowerCase())!,
          poolId: l.topics[1],
          fee: Number(w(0)),
          tickSpacing: ts >= 2 ** 23 ? ts - 2 ** 24 : ts,
          hooks: ('0x' + d.slice(2 * 64 + 24, 3 * 64)) as `0x${string}`,
          initBlock: parseInt(l.blockNumber, 16),
        });
      }
    }
    doneUpTo = batch[batch.length - 1][1];
    log(`v4 registry: scanned to ${doneUpTo}/${head} (${known.size} pools)`);
  }

  const next: Registry = { lastBlock: doneUpTo, pools: [...known.values()] };
  fs.mkdirSync(path.dirname(REGISTRY_PATH), { recursive: true });
  fs.writeFileSync(REGISTRY_PATH, JSON.stringify(next));
  return next.pools;
}

export function loadRegistryPools(): V4Pool[] {
  return load().pools;
}
