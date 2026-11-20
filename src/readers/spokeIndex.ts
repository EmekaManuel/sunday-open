import * as fs from 'node:fs';
import * as path from 'node:path';
import { API_ENDPOINTS, CONTRACT_ADDRESSES, SPOKE_DEPLOY_BLOCK } from '../config.ts';
import { JsonRpcClient } from '../rpc.ts';

const INDEX_PATH = process.env.SPOKE_INDEX_PATH || './data/spoke_index.json';
const STEP = 10_000;
const PARALLEL = 8;

interface SpokeIndex {
  spoke: string;
  lastBlock: number;
  addresses: string[]; // every address that appeared as an indexed topic in a Spoke event
}

function load(): SpokeIndex {
  try {
    const idx = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8')) as SpokeIndex;
    if (idx.spoke.toLowerCase() === CONTRACT_ADDRESSES.MAG7_SPOKE.toLowerCase()) return idx;
  } catch (_e) {
    /* no index yet */
  }
  return { spoke: CONTRACT_ADDRESSES.MAG7_SPOKE, lastBlock: SPOKE_DEPLOY_BLOCK - 1, addresses: [] };
}

async function getLogsWithRetry(rpc: JsonRpcClient, from: number, to: number): Promise<any[]> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      return await rpc.getLogs({
        address: CONTRACT_ADDRESSES.MAG7_SPOKE,
        fromBlock: '0x' + from.toString(16),
        toBlock: '0x' + to.toString(16),
      });
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
  throw new Error(`getLogs ${from}-${to} failed: ${(lastErr as Error).message}`);
}

/**
 * Incrementally index every address that has ever interacted with the Spoke.
 * Candidates are filtered later by Spoke.getUserAccountData, so over-inclusion is harmless.
 * Only advances lastBlock over ranges that were fully fetched, so a failure never skips blocks.
 */
export async function updateSpokeIndex(log: (m: string) => void = () => {}): Promise<SpokeIndex> {
  const idx = load();
  const rpc = new JsonRpcClient(API_ENDPOINTS.BASE_LOGS_RPC);
  const head = Number(await rpc.getBlockNumber());
  const ranges: [number, number][] = [];
  for (let b = idx.lastBlock + 1; b <= head; b += STEP) ranges.push([b, Math.min(b + STEP - 1, head)]);
  if (ranges.length === 0) return idx;

  const found = new Set(idx.addresses);
  let doneUpTo = idx.lastBlock;
  for (let i = 0; i < ranges.length; i += PARALLEL) {
    const batch = ranges.slice(i, i + PARALLEL);
    const results = await Promise.all(batch.map(([f, t]) => getLogsWithRetry(rpc, f, t)));
    for (const logs of results) {
      for (const l of logs) {
        for (const t of (l.topics as string[]).slice(1)) {
          // address-typed topic: 12 zero bytes + 20 byte address; skip small ints (reserve ids)
          if (t.slice(2, 26) === '0'.repeat(24) && BigInt(t) > 1_000_000n) found.add('0x' + t.slice(26));
        }
      }
    }
    doneUpTo = batch[batch.length - 1][1];
    log(`indexed to block ${doneUpTo}/${head} (${found.size} addresses)`);
  }

  const next: SpokeIndex = { spoke: CONTRACT_ADDRESSES.MAG7_SPOKE, lastBlock: doneUpTo, addresses: [...found] };
  fs.mkdirSync(path.dirname(INDEX_PATH), { recursive: true });
  fs.writeFileSync(INDEX_PATH, JSON.stringify(next));
  return next;
}

export function loadSpokeIndex(): SpokeIndex {
  return load();
}
