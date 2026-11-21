/**
 * Fork test (needs Anvil and an RPC that can fork Base: FORK_RPC_URL). It is NOT a mainnet transaction:
 * everything happens on a local fork. Steps:
 *  1. read the real book from the live RPC and predict the liquidations for a uniform drop of X%, then fork Base at that block
 *  2. etch MockFeed over each Chainlink feed and set the answer to price * (1 - X%)
 *  3. confirm the Spoke oracle sees the new price
 *  4. liquidate each predicted borrower through the real Spoke from a funded test liquidator
 *  5. compare the contract's repay and seized amounts with our prediction
 * Run: set -a; . ./.env; set +a; FORK_RPC_URL=... node --experimental-strip-types tests/fork_liquidation.ts
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, maxUint256 } from 'viem';

const PORT = 8546;
const LOCAL = `http://127.0.0.1:${PORT}`;
const FORK = process.env.FORK_RPC_URL;
if (!FORK) throw new Error('set FORK_RPC_URL to a Base RPC that supports forking');

const { CONTRACT_ADDRESSES, MAG7_TOKENS, USDC_RESERVE_ID } = await import('../src/config.ts');
const { buildMarketState, withScenario } = await import('../src/state.ts');
const { buildPrediction } = await import('../src/prediction.ts');
const { decodeLiquidationCall, LIQUIDATION_CALL_TOPIC } = await import('../src/readers/liquidations.ts');

// 1. predict
const base = await buildMarketState({ refreshIndex: false });
let gap = -1;
let state = base;
for (; gap >= -30; gap -= 1) {
  state = await withScenario(base, { gapPct: gap, ticker: 'ALL', label: 'fork test' });
  if (state.simulation.liquidations.length >= 2) break;
}
const pred = buildPrediction(state, 'fork-test');
const forkBlock = state.block; // the block the book was read at: the fork starts exactly there
if (!pred.liquidatable.length) throw new Error('no position becomes liquidatable within -30%: cannot run the test');
console.log(`uniform ${gap}% drop: ${pred.liquidatable.length} predicted liquidations`);

// fork at that block (reading the book on the live RPC first keeps the cold fork from fetching thousands of slots)
const anvil = spawn('/opt/homebrew/bin/anvil', ['--fork-url', FORK, '--fork-block-number', forkBlock, '--port', String(PORT), '--silent'], { stdio: 'ignore' });
process.on('exit', () => anvil.kill());

let id = 1;
async function rpc(method: string, params: unknown[] = []): Promise<any> {
  const r = await fetch(LOCAL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }) });
  const j: any = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}
for (let i = 0; ; i++) {
  try { await rpc('eth_blockNumber'); break; } catch { if (i > 60) throw new Error('anvil did not start'); await new Promise((r) => setTimeout(r, 500)); }
}
console.log('fork block', BigInt(await rpc('eth_blockNumber')));

// 2. move the oracle
const mock = JSON.parse(readFileSync('contracts/out/MockFeed.sol/MockFeed.json', 'utf8')).deployedBytecode.object as string;
for (const [t, meta] of Object.entries(MAG7_TOKENS)) {
  const p = state.oracles[t];
  if (!p) continue;
  const answer = (BigInt(p.rawAnswer) * BigInt(10000 + gap * 100)) / 10000n;
  await rpc('anvil_setCode', [meta.priceFeed, mock]);
  await rpc('anvil_setStorageAt', [meta.priceFeed, '0x' + '0'.repeat(64), '0x' + answer.toString(16).padStart(64, '0')]);
}

// Anvil cannot execute Base's B20 precompile (token transfers hit an invalid opcode), so stub the stock tokens.
// The Spoke and Hub still run their real liquidation maths; the movement of the stock token is not tested.
const mockToken = JSON.parse(readFileSync('contracts/out/MockToken.sol/MockToken.json', 'utf8')).deployedBytecode.object as string;
for (const meta of Object.values(MAG7_TOKENS)) await rpc('anvil_setCode', [meta.address, mockToken]);

// 3. the Spoke oracle must see it
const oracleAbi = parseAbi(['function getReservePrice(uint256 reserveId) view returns (uint256)']);
const spokeAbi = parseAbi(['function ORACLE() view returns (address)']);
const oracleAddr = ('0x' + (await rpc('eth_call', [{ to: CONTRACT_ADDRESSES.MAG7_SPOKE, data: encodeFunctionData({ abi: spokeAbi, functionName: 'ORACLE' }) }, 'latest'])).slice(26)) as `0x${string}`;
for (const [t, meta] of Object.entries(MAG7_TOKENS)) {
  if (!state.oracles[t]) continue;
  const seen = BigInt(await rpc('eth_call', [{ to: oracleAddr, data: encodeFunctionData({ abi: oracleAbi, functionName: 'getReservePrice', args: [BigInt(meta.reserveId)] }) }, 'latest']));
  const want = (BigInt(state.oracles[t].rawAnswer) * BigInt(10000 + gap * 100)) / 10000n;
  if (seen !== want) throw new Error(`Spoke oracle price for ${t} is ${seen}, expected ${want}: the Spoke does not read this feed`);
}
console.log('Spoke oracle reads the moved prices');

// 4. fund and liquidate
const liquidator = '0x000000000000000000000000000000000000bEEF';
await rpc('anvil_setBalance', [liquidator, '0x8AC7230489E80000']);
const erc20 = parseAbi(['function transfer(address,uint256) returns (bool)', 'function approve(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)']);
const send = async (from: string, to: string, data: string) => {
  await rpc('anvil_setBalance', [from, '0x8AC7230489E80000']);
  await rpc('anvil_impersonateAccount', [from]);
  const h = await rpc('eth_sendTransaction', [{ from, to, data, gas: '0x2dc6c0' }]);
  let rc = await rpc('eth_getTransactionReceipt', [h]);
  for (let i = 0; !rc && i < 20; i++) {
    if (i === 2) await rpc('evm_mine');
    await new Promise((r) => setTimeout(r, 250));
    rc = await rpc('eth_getTransactionReceipt', [h]);
  }
  if (!rc) throw new Error(`no receipt for tx ${h}`);
  if (rc.status !== '0x1') throw new Error(`tx to ${to} reverted`);
  return rc;
};
const usdc = CONTRACT_ADDRESSES.USDC;
const need = pred.liquidatable.reduce((n, l) => n + BigInt(l.repayUsdcRaw), 0n) * 2n + 1_000_000n;
// Fund the liquidator by writing USDC's balance slot (FiatToken keeps balances at slot 9). Taking USDC from the Hub
// instead would drain its liquidity and make the Hub reject the repayment.
const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [liquidator as `0x${string}`, 9n]));
await rpc('anvil_setStorageAt', [usdc, slot, '0x' + need.toString(16).padStart(64, '0')]);
const funded = BigInt(await rpc('eth_call', [{ to: usdc, data: encodeFunctionData({ abi: erc20, functionName: 'balanceOf', args: [liquidator] }) }, 'latest']));
if (funded !== need) throw new Error(`USDC balance slot guess is wrong: got ${funded}, wanted ${need}`);
await send(liquidator, usdc, encodeFunctionData({ abi: erc20, functionName: 'approve', args: [CONTRACT_ADDRESSES.MAG7_SPOKE, maxUint256] }));

const spokeLiq = parseAbi(['function liquidationCall(uint256,uint256,address,uint256,bool)']);
const rows: { borrower: string; repayErr: number; seizedErr: number; predRepay: number; actRepay: number; predSeized: number; actSeized: number }[] = [];
for (const l of pred.liquidatable) {
  const reserve = Object.values(MAG7_TOKENS).find((t) => t.ticker === l.collateralToken)!.reserveId;
  let rc;
  try {
    rc = await send(liquidator, CONTRACT_ADDRESSES.MAG7_SPOKE, encodeFunctionData({ abi: spokeLiq, functionName: 'liquidationCall', args: [BigInt(reserve), BigInt(USDC_RESERVE_ID), l.borrower as `0x${string}`, maxUint256, false] }));
  } catch (e) {
    const data = encodeFunctionData({ abi: spokeLiq, functionName: 'liquidationCall', args: [BigInt(reserve), BigInt(USDC_RESERVE_ID), l.borrower as `0x${string}`, maxUint256, false] });
    const why = await rpc('eth_call', [{ from: liquidator, to: CONTRACT_ADDRESSES.MAG7_SPOKE, data }, 'latest']).catch((x) => String(x.message));
    console.log(`  revert data: ${why}`);
    const tr = await rpc('debug_traceCall', [{ from: liquidator, to: CONTRACT_ADDRESSES.MAG7_SPOKE, data }, 'latest', { tracer: 'callTracer' }]).catch((x) => ({ error: String(x.message) }));
    const walk = (n: any, d = 0): void => { console.log(`${'  '.repeat(d + 2)}${n.type} ${n.to} ${String(n.input).slice(0, 10)} ${n.error ? '-> ' + n.error + ' ' + (n.output ?? '') : ''}`); (n.calls ?? []).forEach((c: any) => walk(c, d + 1)); };
    tr.error && !tr.type ? console.log(tr.error) : walk(tr);
    console.log(`  ${l.borrower}: liquidationCall reverted (${(e as Error).message}); predicted repay ${Number(l.repayUsdcRaw) / 1e6}`);
    continue;
  }
  const ev = rc.logs.find((x: any) => x.topics[0] === LIQUIDATION_CALL_TOPIC);
  const a = decodeLiquidationCall({ ...ev, blockNumber: rc.blockNumber, transactionHash: rc.transactionHash });
  const pe = (p: number, q: number) => ((p - q) / q) * 100;
  rows.push({
    borrower: l.borrower,
    predRepay: Number(l.repayUsdcRaw) / 1e6, actRepay: Number(a.debtAmountRestoredRaw) / 1e6,
    predSeized: Number(l.seizedRaw) / 1e8, actSeized: Number(a.collateralAmountRemovedRaw) / 1e8,
    repayErr: pe(Number(l.repayUsdcRaw), Number(a.debtAmountRestoredRaw)),
    seizedErr: pe(Number(l.seizedRaw), Number(a.collateralAmountRemovedRaw)),
  });
}

// 5. report
console.log('\nborrower                                     pred repay   actual repay   err%     pred seized  actual seized   err%');
for (const r of rows) {
  console.log(`${r.borrower}  ${r.predRepay.toFixed(2).padStart(11)}  ${r.actRepay.toFixed(2).padStart(12)}  ${r.repayErr.toFixed(2).padStart(6)}  ${r.predSeized.toFixed(6).padStart(12)}  ${r.actSeized.toFixed(6).padStart(12)}  ${r.seizedErr.toFixed(2).padStart(6)}`);
}
const worst = Math.max(...rows.map((r) => Math.max(Math.abs(r.repayErr), Math.abs(r.seizedErr))), 0);
console.log(`\n${rows.length}/${pred.liquidatable.length} liquidations executed; worst error ${worst.toFixed(3)}%`);
anvil.kill();
if (rows.length !== pred.liquidatable.length || worst > 1) { console.log('FAIL'); process.exit(1); }
console.log('PASS (fork only: nothing was sent to mainnet)');
