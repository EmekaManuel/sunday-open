import assert from 'node:assert';
import { JsonRpcClient } from '../src/rpc.ts';
import { fetchBorrowerPositions, fetchSpokeOraclePrices, fetchSpokeSnapshot } from '../src/readers/positions.ts';

/**
 * Ground-truth test: our locally computed health factor (per-reserve supply x Spoke-oracle price x
 * collateral factor / debt) must reproduce Spoke.getUserAccountData's own health factor on the
 * live chain. Run against mainnet; requires BASE_RPC_URL (and network).
 */
console.log('--- Spoke health factor equality vs on-chain getUserAccountData ---');

const TOLERANCE = Number(process.env.HF_TOLERANCE || 1e-3);
// Everything is pinned to one block: prices move ~0.5% in minutes, so mixing blocks fakes a mismatch.
const snap = await fetchSpokeSnapshot({ force: true });
const prices = await fetchSpokeOraclePrices(new JsonRpcClient(), '0x' + snap.block.toString(16));
const positions = await fetchBorrowerPositions(prices, prices, snap);

let worst = 0;
let worstAddr = '';
const bad: string[] = [];
for (const p of positions) {
  const spoke = p.spokeHealthFactor!;
  const err = Math.abs(p.onChainHealthFactor - spoke) / spoke;
  if (err > worst) { worst = err; worstAddr = p.borrower; }
  if (err > TOLERANCE) bad.push(`${p.borrower} local=${p.onChainHealthFactor.toFixed(4)} spoke=${spoke.toFixed(4)}`);
}
console.log(`block ${snap.block}: ${positions.length} borrowers (${snap.dustExcluded} dust excluded, ${snap.candidates} candidates)`);
console.log(`worst relative HF error: ${worst.toExponential(2)} (${worstAddr})`);
assert(positions.length > 0, 'no borrowers found');
assert.strictEqual(bad.length, 0, `${bad.length} positions diverge from the Spoke:\n${bad.slice(0, 10).join('\n')}`);
console.log('PASS: local HF matches the Spoke for every borrower');
