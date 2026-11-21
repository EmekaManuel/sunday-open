import { API_ENDPOINTS } from './config.ts';

export interface RpcCallParams {
  to: `0x${string}`;
  data: `0x${string}`;
}

export class JsonRpcClient {
  private urls: string[];
  private idx = 0;

  /** The first URL is preferred; the others are used (in order) when it keeps failing. */
  constructor(rpcUrl: string | string[] = API_ENDPOINTS.BASE_RPC, fallbacks: string[] = [API_ENDPOINTS.BASE_BULK_RPC]) {
    this.urls = [...(Array.isArray(rpcUrl) ? rpcUrl : [rpcUrl]), ...fallbacks].filter((u, i, a) => u && a.indexOf(u) === i);
    if (!this.urls.length) throw new Error('JsonRpcClient needs at least one RPC URL');
  }

  private get rpcUrl(): string {
    return this.urls[this.idx % this.urls.length];
  }

  /** Move to the next endpoint after the current one exhausted its retries. Returns false if there is none. */
  private rotate(failedUrl: string): boolean {
    if (this.urls.length < 2) return false;
    if (this.rpcUrl === failedUrl) this.idx++; // another caller may already have rotated
    return true;
  }

  public async call(method: string, params: any[]): Promise<any> {
    let lastErr: unknown;
    for (let round = 0; round < this.urls.length; round++) {
      const url = this.rpcUrl;
      let res: Response | undefined;
      // free-tier RPCs throttle in bursts: retry 429/5xx/network errors with backoff before failing over
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
            signal: AbortSignal.timeout(Number(process.env.RPC_TIMEOUT_MS || 30_000)),
          });
          if (res.ok || (res.status !== 429 && res.status < 500)) break;
          lastErr = new Error(`RPC HTTP error: ${res.status} ${res.statusText}`);
        } catch (e) {
          res = undefined;
          lastErr = e;
        }
        await new Promise((r) => setTimeout(r, Math.min(8_000, 400 * 2 ** attempt)));
      }
      if (res && res.ok) {
        const json = (await res.json()) as { error?: { message: string; code: number }; result?: any };
        if (json.error) throw new Error(`RPC Error (${json.error.code}): ${json.error.message}`);
        return json.result;
      }
      if (res && res.status !== 429 && res.status < 500) throw new Error(`RPC HTTP error: ${res.status} ${res.statusText}`);
      if (!this.rotate(url)) break;
    }
    throw lastErr instanceof Error ? lastErr : new Error('RPC request failed');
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
    // An item that errors for any reason other than an EVM revert (throttling, timeouts, node errors) is
    // retried, never reported as a revert: a revert is a real answer ("too large"), a throttle is not.
    const isRevert = (e: any): boolean => e?.code === 3 || /revert/i.test(String(e?.message ?? ''));
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < groups.length) {
        let pending = groups[next++];
        for (let attempt = 0; attempt < 8 && pending.length; attempt++) {
          const url = this.rpcUrl;
          const body = pending.map((ci, j) => ({
            jsonrpc: '2.0', id: j, method: 'eth_call',
            params: [{ to: calls[ci].to, data: calls[ci].data, gas: '0x' + gas.toString(16) }, blockTag],
          }));
          const retry: number[] = [];
          let json: any[] | null = null;
          try {
            const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(Number(process.env.RPC_TIMEOUT_MS || 30_000)) });
            if (res.ok) {
              const parsed = await res.json();
              if (Array.isArray(parsed)) json = parsed;
            }
          } catch (_e) {
            /* network error or timeout: retry the whole group */
          }
          if (json) {
            const seen = new Set<number>();
            for (const r of json) {
              seen.add(r.id);
              if (typeof r.result === 'string') out[pending[r.id]] = r.result;
              else if (r.error && isRevert(r.error)) out[pending[r.id]] = null; // genuine revert
              else { retry.push(pending[r.id]); if (process.env.RPC_DEBUG) console.error('batchCall non-revert error:', JSON.stringify(r.error)); } // transient error
            }
            pending.forEach((ci, j) => { if (!seen.has(j)) retry.push(ci); }); // missing from the response
          } else {
            retry.push(...pending);
          }
          pending = retry;
          if (pending.length && attempt >= 2) this.rotate(url); // keeps failing here: try the other endpoint
          if (pending.length) await new Promise((r) => setTimeout(r, Math.min(15_000, 500 * 2 ** attempt)));
        }
        if (pending.length) throw new Error(`batchCall: ${pending.length} call(s) failed with non-revert errors after retries`);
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
