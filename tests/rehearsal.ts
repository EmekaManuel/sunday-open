/**
 * Full rehearsal on an Anvil FORK (nothing touches mainnet): deploy both contracts, run the publisher live
 * against the fork, post weekend prices, commit a forecast, move the feed (mock) to simulate Sunday open,
 * reveal, and verify what the chain recorded. Needs FORK_RPC_URL and the PUBLISHER_* vars from .env.
 */
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createPublicClient, getAddress, http, keccak256, parseAbi, toBytes } from 'viem';
import { base } from 'viem/chains';

const PORT = 8547;
const LOCAL = `http://127.0.0.1:${PORT}`;
const FORK = process.env.FORK_RPC_URL;
if (!FORK) throw new Error('set FORK_RPC_URL');
const ANVIL_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'; // anvil's public dev key, fork only

const anvil = spawn('/opt/homebrew/bin/anvil', ['--fork-url', FORK, '--port', String(PORT), '--silent'], { stdio: 'ignore' });
process.on('exit', () => anvil.kill());
let id = 1;
const rpc = async (method: string, params: unknown[] = []): Promise<any> => {
  const j: any = await (await fetch(LOCAL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }) })).json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
};
for (let i = 0; ; i++) { try { await rpc('eth_blockNumber'); break; } catch { if (i > 60) throw new Error('anvil did not start'); await new Promise((r) => setTimeout(r, 500)); } }

const forkBlock = BigInt(await rpc('eth_blockNumber'));
// deploy
const out = execFileSync('/opt/homebrew/bin/forge', ['script', 'contracts/script/Deploy.s.sol', '--rpc-url', LOCAL, '--broadcast', '--private-key', ANVIL_KEY], { encoding: 'utf8', env: process.env });
const wp = out.match(/WeekendPrice\s+(0x[0-9a-fA-F]{40})/)![1] as `0x${string}`;
const ledger = out.match(/PredictionLedger\s+(0x[0-9a-fA-F]{40})/)![1] as `0x${string}`;
console.log('deployed on fork: WeekendPrice', wp, 'PredictionLedger', ledger);

Object.assign(process.env, { WEEKEND_PRICE_ADDRESS: wp, PREDICTION_LEDGER_ADDRESS: ledger, PUBLISHER_SEND: '1', PUBLISHER_RPC_URL: LOCAL, PUBLISHER_STATE_FILE: 'data/rehearsal_state.json' });
try { (await import('node:fs')).unlinkSync('data/rehearsal_state.json'); } catch {}
await rpc('anvil_setBalance', [process.env.PUBLISHER_ADDRESS, '0x8AC7230489E80000']);

const { Publisher, configFromEnv } = await import('../src/publisher.ts');
const { buildMarketState } = await import('../src/state.ts');
const { SundayOpenDB } = await import('../src/db.ts');
const pub = new Publisher(configFromEnv());
const state = await buildMarketState({ refreshIndex: false, db: new SundayOpenDB() }); // live read; transactions go to the fork

// pretend the weekend's Saturday-noon slot passed 10 minutes ago, and the feeds are frozen
state.feed.nextReopen = new Date(Date.now() + (31 * 60 + 50) * 60_000).toISOString();
state.feed.scheduledFrozen = true;

const posted = await pub.postPrices(state);
const ps: any = { weekends: {}, lastPostAt: 0 };
await pub.maybeCommit(state, ps);
const wid = Object.keys(ps.weekends)[0];
const rec = ps.weekends[wid]['saturday-noon-et'];
if (!rec) throw new Error('no commit recorded');
console.log(`posted ${posted} prices; committed weekend ${wid} hash ${rec.hash}`);

// revealing before the feed restarts must fail on chain
let early = 'did not revert';
try { await (pub as any).sendTx('early reveal', ledger, (await import('viem')).encodeFunctionData({ abi: parseAbi(['function reveal(uint256,uint256,string)']), functionName: 'reveal', args: [BigInt(wid), BigInt(rec.index), rec.json] })); } catch (e) { early = 'reverted as expected'; }
console.log('reveal while feed frozen:', early);

// Sunday open: etch a mock feed over the reference feed so it reports a fresh round
const mock = JSON.parse(readFileSync('contracts/out/MockFeed.sol/MockFeed.json', 'utf8')).deployedBytecode.object;
const nvdaFeed = '0x04689a41629776563E6822F76f2e57D148d28513';
await rpc('anvil_setCode', [nvdaFeed, mock]);
await rpc('anvil_setStorageAt', [nvdaFeed, '0x' + '0'.repeat(64), '0x' + (13_000_000_000n).toString(16).padStart(64, '0')]);
await rpc('evm_increaseTime', [120]); await rpc('evm_mine');
state.oracles.NVDAc.updatedAt = Math.floor(Date.now() / 1000) + 120;
await pub.maybeReveal(state, ps);

// verify on chain
const client = createPublicClient({ chain: base, transport: http(LOCAL) });
const revealed = await client.getContractEvents({ address: ledger, abi: parseAbi(['event Revealed(uint256 indexed weekendId, uint256 indexed index, bytes32 hash, string json)']), fromBlock: forkBlock + 1n });
const ev = revealed.at(-1)!;
const ok = ev.args.json === rec.json && keccak256(toBytes(ev.args.json!)) === rec.hash;
const latest: any = await client.readContract({ address: wp, abi: parseAbi(['function latest(address) view returns ((uint128 medianE8,uint128 lowE8,uint128 highE8,uint128 fridayE8,int32 gapBps,uint8 sources,uint64 timestamp))']), functionName: 'latest', args: [getAddress('0xb20000000000000000000078ee7ce2fe4908108c')] });
console.log('on-chain NVDAc weekend price:', Number(latest.medianE8) / 1e8, 'friday', Number(latest.fridayE8) / 1e8, 'gap bps', latest.gapBps, 'sources', latest.sources);
console.log('revealed JSON hashes to the committed hash:', ok);
anvil.kill();
if (!ok || posted < 1 || early !== 'reverted as expected') { console.log('FAIL'); process.exit(1); }
console.log('REHEARSAL PASS (fork only: nothing was sent to mainnet)');
