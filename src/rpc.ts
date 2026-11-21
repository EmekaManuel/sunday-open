import { API_ENDPOINTS } from './config.ts';

export interface RpcCallParams {
  to: `0x${string}`;
  data: `0x${string}`;
}

export class JsonRpcClient {
  private rpcUrl: string;

  constructor(rpcUrl: string = API_ENDPOINTS.BASE_RPC) {
    this.rpcUrl = rpcUrl;
  }

  public async call(method: string, params: any[]): Promise<any> {
    let res: Response | undefined;
    // free-tier RPCs throttle in bursts: retry 429/5xx with backoff before giving up
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        res = await fetch(this.rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
          signal: AbortSignal.timeout(30_000),
        });
        if (res.ok || (res.status !== 429 && res.status < 500)) break;
      } catch (e) {
        res = undefined; // network error or timeout: retry
        if (attempt === 7) throw e;
      }
      await new Promise((r) => setTimeout(r, Math.min(15_000, 400 * 2 ** attempt)));
    }

    if (!res || !res.ok) {
      throw new Error(`RPC HTTP error: ${res?.status} ${res?.statusText}`);
    }

    const json = (await res.json()) as { error?: { message: string; code: number }; result?: any };
    if (json.error) {
      throw new Error(`RPC Error (${json.error.code}): ${json.error.message}`);
    }
    return json.result;
  }

  public async ethCall(callParams: RpcCallParams, blockTag: string = 'latest'): Promise<string> {
    return this.call('eth_call', [callParams, blockTag]);
  }

  public async getBlockNumber(): Promise<bigint> {
    const hex = await this.call('eth_blockNumber', []);
    return BigInt(hex);
  }

  public async getLogs(filter: {
    fromBlock?: string | number;
    toBlock?: string | number;
    address?: `0x${string}` | `0x${string}`[];
    topics?: (string | string[] | null)[];
  }): Promise<any[]> {
    return this.call('eth_getLogs', [filter]);
  }

  /**
   * Individual eth_calls sent as JSON-RPC batches, each with an explicit gas cap.
   * Use for calls that may revert expensively (e.g. DEX quoters), where Multicall3 would let one
   * failing sub-call burn the whole gas budget. A failed call yields null; the rest are unaffected.
   */
  public async batchCall(
    calls: RpcCallParams[],
    opts: { gas?: number; batchSize?: number; concurrency?: number; blockTag?: string } = {}
  ): Promise<(string | null)[]> {
    const { gas = 30_000_000, batchSize = 12, concurrency = 3, blockTag = 'latest' } = opts;
    const out: (string | null)[] = new Array(calls.length).fill(null);
    const groups: number[][] = [];
    for (let i = 0; i < calls.length; i += batchSize) groups.push(calls.slice(i, i + batchSize).map((_, j) => i + j));
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < groups.length) {
        const idxs = groups[next++];
        const body = idxs.map((ci, j) => ({
          jsonrpc: '2.0', id: j, method: 'eth_call',
          params: [{ to: calls[ci].to, data: calls[ci].data, gas: '0x' + gas.toString(16) }, blockTag],
        }));
        let json: any[] | null = null;
        for (let attempt = 0; attempt < 8 && !json; attempt++) {
          try {
            const res = await fetch(this.rpcUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
            if (res.ok) {
              const parsed = await res.json();
              if (Array.isArray(parsed)) json = parsed;
            }
          } catch (_e) {
            /* network error or timeout: retry */
          }
          if (!json) await new Promise((r) => setTimeout(r, Math.min(15_000, 500 * 2 ** attempt)));
        }
        if (!json) throw new Error('batchCall: RPC batch failed after retries');
        for (const r of json) if (typeof r.result === 'string') out[idxs[r.id]] = r.result;
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, groups.length) }, worker));
    return out;
  }

  /**
   * Batch many read-only calls through Multicall3 (allowFailure=true).
   * Returns the raw return data for each call, or null if that sub-call reverted.
   */
  public async multicall(
    calls: RpcCallParams[],
    chunkSize: number = 400,
    blockTag: string = 'latest',
    concurrency: number = 1
  ): Promise<(string | null)[]> {
    const chunks: RpcCallParams[][] = [];
    for (let i = 0; i < calls.length; i += chunkSize) chunks.push(calls.slice(i, i + chunkSize));
    const results: (string | null)[][] = new Array(chunks.length);
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < chunks.length) {
        const idx = next++;
        const raw = await this.ethCall({ to: MULTICALL3, data: encodeAggregate3(chunks[idx]) }, blockTag);
        results[idx] = decodeAggregate3(raw, chunks[idx].length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, worker));
    return results.flat();
  }
}

export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as `0x${string}`;

const word = (n: bigint | number): string => BigInt(n).toString(16).padStart(64, '0');

/** ABI-encode aggregate3((address target, bool allowFailure, bytes callData)[]). */
export function encodeAggregate3(calls: RpcCallParams[]): `0x${string}` {
  const tuples = calls.map((c) => {
    const data = c.data.slice(2);
    const padded = data.padEnd(Math.ceil(data.length / 64) * 64, '0');
    return word(BigInt(c.to)) + word(1) + word(0x60) + word(data.length / 2) + padded;
  });
  // offsets are relative to the start of the elements area (just after the length word)
  let offset = calls.length * 32;
  const offsets: string[] = [];
  for (const t of tuples) {
    offsets.push(word(offset));
    offset += t.length / 2;
  }
  return ('0x82ad56cb' + word(0x20) + word(calls.length) + offsets.join('') + tuples.join('')) as `0x${string}`;
}

/** Decode aggregate3 return: Result[] where Result = (bool success, bytes returnData). */
export function decodeAggregate3(hex: string, expected: number): (string | null)[] {
  const b = hex.slice(2);
  const rd = (pos: number): bigint => BigInt('0x' + b.slice(pos * 2, pos * 2 + 64));
  const arr = Number(rd(0)); // offset to array
  const len = Number(rd(arr));
  if (len !== expected) throw new Error(`multicall length mismatch: ${len} != ${expected}`);
  const base = arr + 32;
  const res: (string | null)[] = [];
  for (let i = 0; i < len; i++) {
    const t = base + Number(rd(base + i * 32));
    const ok = rd(t) === 1n;
    const dOff = t + Number(rd(t + 32));
    const dLen = Number(rd(dOff));
    res.push(ok ? '0x' + b.slice((dOff + 32) * 2, (dOff + 32 + dLen) * 2) : null);
  }
  return res;
}
