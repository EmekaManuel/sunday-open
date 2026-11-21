import { JsonRpcClient } from '../rpc.ts';

/** UTC milliseconds for a wall-clock time in America/New_York (handles daylight saving). */
export function etToUtcMs(y: number, mo: number, d: number, h: number): number {
  const guess = Date.UTC(y, mo - 1, d, h);
  for (const off of [4, 5]) {
    const t = guess + off * 3600_000;
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23', day: 'numeric' }).formatToParts(new Date(t));
    const gh = Number(parts.find((p) => p.type === 'hour')!.value);
    const gd = Number(parts.find((p) => p.type === 'day')!.value);
    if (gh === h && gd === d) return t;
  }
  throw new Error(`cannot convert ${y}-${mo}-${d} ${h}:00 ET`);
}

const tsCache = new Map<number, number>();
async function blockTs(rpc: JsonRpcClient, n: number): Promise<number> {
  const hit = tsCache.get(n);
  if (hit !== undefined) return hit;
  const b = await rpc.call('eth_getBlockByNumber', ['0x' + n.toString(16), false]);
  const ts = Number(BigInt(b.timestamp));
  tsCache.set(n, ts);
  return ts;
}

/** Last block whose timestamp is <= tsSec (binary search; ~25 RPC calls). */
export async function blockAtTime(rpc: JsonRpcClient, tsSec: number, lo = 50_000_000): Promise<number> {
  let hi = Number(BigInt(await rpc.call('eth_blockNumber', [])));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if ((await blockTs(rpc, mid)) <= tsSec) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
