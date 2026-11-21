import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { concatHex, createPublicClient, getAddress, createWalletClient, encodeFunctionData, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';
import { MAG7_TOKENS } from './config.ts';
import { SundayOpenDB } from './db.ts';
import { buildPrediction, hashPrediction } from './prediction.ts';
import { builderCodeSuffix } from './repay.ts';
import { buildMarketState, type MarketState } from './state.ts';

/**
 * Publisher service. Every cycle during a freeze it (1) posts the weekend price to WeekendPrice, (2) at
 * Saturday 12:00 ET and Sunday 18:00 ET commits a hash of the forecast to PredictionLedger, and (3) after the
 * feed restarts reveals the committed JSON. DRY RUN unless PUBLISHER_SEND=1: dry run prints the exact
 * transactions and sends nothing. Mainnet sending additionally needs explicit go-ahead from the owner.
 */
const wpAbi = parseAbi([
  'function post((address token,uint128 medianE8,uint128 lowE8,uint128 highE8,uint8 sources,uint64 timestamp)[] updates)',
]);
const ledgerAbi = parseAbi([
  'function commit(uint256 weekendId, bytes32 hash) returns (uint256)',
  'function reveal(uint256 weekendId, uint256 index, string json)',
  'function commitmentCount(uint256 weekendId) view returns (uint256)',
  'function commitmentOf(uint256 weekendId, uint256 index) view returns ((bytes32 hash, uint64 committedAt, bool revealed))',
]);

const STATE_FILE = process.env.PUBLISHER_STATE_FILE || 'data/publisher_state.json';
const OUT_DIR = 'data/predictions';
const STALE_AFTER = 6 * 3600; // must match the deployed contracts

interface CommitRecord { index: number; hash: string; txHash: string; json: string; committedAt: number; revealedTx?: string }
interface PublisherState { weekends: Record<string, Record<string, CommitRecord>>; lastPostAt: number }

function loadState(): PublisherState {
  return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : { weekends: {}, lastPostAt: 0 };
}
function saveState(s: PublisherState): void {
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

export interface PublisherConfig {
  weekendPrice: `0x${string}`;
  ledger: `0x${string}`;
  send: boolean;
  rpcUrl: string;
  builderCode: string | null;
}

export function configFromEnv(): PublisherConfig {
  const need = (k: string): `0x${string}` => {
    const v = process.env[k];
    if (!v) throw new Error(`${k} is not set (deploy the contracts first, or run in a rehearsal)`);
    return v as `0x${string}`;
  };
  return {
    weekendPrice: need('WEEKEND_PRICE_ADDRESS'),
    ledger: need('PREDICTION_LEDGER_ADDRESS'),
    send: process.env.PUBLISHER_SEND === '1',
    rpcUrl: process.env.PUBLISHER_RPC_URL || process.env.BASE_RPC_URL || 'https://mainnet.base.org',
    builderCode: process.env.BUILDER_CODE || null,
  };
}

/** The two scheduled forecast times for the weekend that ends at `reopenIso` (Sunday 20:00 ET). */
export function commitSchedule(reopenIso: string): Record<'saturday-noon-et' | 'sunday-1800-et', number> {
  const reopen = new Date(reopenIso).getTime();
  return { 'saturday-noon-et': reopen - 32 * 3600_000, 'sunday-1800-et': reopen - 2 * 3600_000 };
}

export class Publisher {
  private cfg: PublisherConfig;
  private wallet;
  private pub;
  private account;

  constructor(cfg: PublisherConfig) {
    this.cfg = cfg;
    const pk = process.env.PUBLISHER_PRIVATE_KEY as `0x${string}` | undefined;
    if (!pk) throw new Error('PUBLISHER_PRIVATE_KEY is not set');
    this.account = privateKeyToAccount(pk);
    this.pub = createPublicClient({ chain: base, transport: http(cfg.rpcUrl) });
    this.wallet = createWalletClient({ account: this.account, chain: base, transport: http(cfg.rpcUrl) });
  }

  get address(): string { return this.account.address; }

  /** Calldata with the builder-code suffix when configured (Solidity ignores trailing calldata). */
  private withBuilder(data: `0x${string}`): `0x${string}` {
    return this.cfg.builderCode ? concatHex([data, `0x${builderCodeSuffix(this.cfg.builderCode)}`]) : data;
  }

  private async sendTx(label: string, to: `0x${string}`, data: `0x${string}`): Promise<string> {
    const full = this.withBuilder(data);
    if (!this.cfg.send) {
      console.log(`  [dry run] ${label}: to ${to}, ${(full.length - 2) / 2} bytes of calldata${this.cfg.builderCode ? ' (with builder code)' : ' (NO builder code configured)'}`);
      return 'dry-run';
    }
    const hash = await this.wallet.sendTransaction({ to, data: full });
    const rc = await this.pub.waitForTransactionReceipt({ hash });
    if (rc.status !== 'success') throw new Error(`${label} reverted in tx ${hash}`);
    console.log(`  sent ${label}: ${hash}`);
    return hash;
  }

  /** Post the weekend price for every token with at least one live signal while its feed is stale. */
  async postPrices(state: MarketState): Promise<number> {
    const now = Math.floor(Date.now() / 1000);
    // never later than the chain's own clock (the contract rejects future timestamps; local clocks drift)
    const headTs = (await this.pub.getBlock()).timestamp;
    const readTs = BigInt(Math.floor(state.timestamp / 1000));
    const ts = readTs < headTs ? readTs : headTs;
    const updates = [];
    for (const [t, sp] of Object.entries(state.shadowPrices)) {
      const o = state.oracles[t];
      if (!o || sp.sourceCount < 1 || now - o.updatedAt <= STALE_AFTER) continue; // contract would revert
      const signals = [sp.sources.aerodromeSpot, sp.sources.uniswapV4Spot, sp.sources.hyperliquidPerp].filter((x): x is number => typeof x === 'number' && x > 0);
      const e8 = (x: number): bigint => BigInt(Math.round(x * 1e8));
      updates.push({ token: getAddress(MAG7_TOKENS[t].address.toLowerCase()), medianE8: e8(sp.shadowPrice), lowE8: e8(Math.min(...signals)), highE8: e8(Math.max(...signals)), sources: sp.sourceCount, timestamp: ts });
    }
    if (!updates.length) return 0;
    await this.sendTx(`post ${updates.length} weekend prices`, this.cfg.weekendPrice, encodeFunctionData({ abi: wpAbi, functionName: 'post', args: [updates] }));
    return updates.length;
  }

  /** Commit the forecast hash if a scheduled time has passed and that forecast was not yet committed. */
  async maybeCommit(state: MarketState, ps: PublisherState): Promise<void> {
    const now = Date.now();
    const sched = commitSchedule(state.feed.nextReopen);
    const pred0 = buildPrediction(state, 'x');
    const wid = String(pred0.weekendId);
    const done = (ps.weekends[wid] ??= {});
    for (const [label, at] of Object.entries(sched)) {
      // only inside the freeze, never after the feed has restarted, and not for a slot we are already past by hours
      if (now < at || done[label] || !state.feed.scheduledFrozen || now > at + 3 * 3600_000) continue;
      const pred = buildPrediction(state, label);
      const { canonical, hash } = hashPrediction(pred);
      mkdirSync(OUT_DIR, { recursive: true });
      writeFileSync(`${OUT_DIR}/${wid}_${label}.json`, canonical);
      console.log(`  forecast ${label}: ${pred.liquidatable.length} liquidatable, keccak256 ${hash}`);
      const tx = await this.sendTx(`commit ${label}`, this.cfg.ledger, encodeFunctionData({ abi: ledgerAbi, functionName: 'commit', args: [BigInt(wid), hash] }));
      const index = this.cfg.send ? await this.indexOfCommit(BigInt(wid), hash) : Object.keys(done).length;
      done[label] = { index, hash, txHash: tx, json: canonical, committedAt: Math.floor(now / 1000) };
      saveState(ps);
    }
  }

  /** The commit just made is the last one for the weekend: index = count - 1 (the publisher is the only committer). */
  private async indexOfCommit(wid: bigint, hash: `0x${string}`): Promise<number> {
    const n = Number(await this.pub.readContract({ address: this.cfg.ledger, abi: ledgerAbi, functionName: 'commitmentCount', args: [wid] }));
    const c = await this.pub.readContract({ address: this.cfg.ledger, abi: ledgerAbi, functionName: 'commitmentOf', args: [wid, BigInt(n - 1)] });
    if (c.hash !== hash) throw new Error('last commitment does not match the hash just committed');
    return n - 1;
  }

  /** After the feed has updated past a commit, reveal its JSON. */
  async maybeReveal(state: MarketState, ps: PublisherState): Promise<void> {
    const ref = state.oracles.NVDAc;
    for (const [wid, commits] of Object.entries(ps.weekends)) {
      for (const [label, c] of Object.entries(commits)) {
        if (c.revealedTx || !ref || ref.updatedAt <= c.committedAt) continue;
        c.revealedTx = await this.sendTx(`reveal ${wid} ${label}`, this.cfg.ledger, encodeFunctionData({ abi: ledgerAbi, functionName: 'reveal', args: [BigInt(wid), BigInt(c.index), c.json] }));
        saveState(ps);
      }
    }
  }

  async cycle(db: SundayOpenDB): Promise<void> {
    await this.runWithState(await buildMarketState({ refreshIndex: true, db }));
  }

  /** One publisher step on an already-built state (the server shares its state with the recorder and publisher). */
  async runWithState(state: MarketState): Promise<void> {
    const ps = loadState();
    console.log(`[${new Date().toISOString()}] publisher cycle (${this.cfg.send ? 'LIVE' : 'dry run'}), frozen=${state.feed.scheduledFrozen}, warnings=${state.warnings.length}`);
    if (state.feed.anyFrozen) {
      await this.postPrices(state);
      await this.maybeCommit(state, ps);
    }
    await this.maybeReveal(state, ps);
    ps.lastPostAt = Date.now();
    saveState(ps);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const pub = new Publisher(configFromEnv());
  const db = new SundayOpenDB();
  const every = Number(process.env.PUBLISHER_INTERVAL_MS || 300_000);
  console.log(`Sunday Open publisher ${pub.address}, every ${every / 1000}s, ${process.env.PUBLISHER_SEND === '1' ? 'LIVE' : 'DRY RUN'}`);
  let running = false;
  const tick = (): void => {
    if (running) return;
    running = true;
    pub.cycle(db).catch((e) => console.error(`[${new Date().toISOString()}] cycle failed: ${e.message}`)).finally(() => (running = false));
  };
  tick();
  setInterval(tick, every);
}
