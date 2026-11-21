import assert from 'node:assert';
import { prepareRepay, builderCodeSuffix, REPAY_SELECTOR } from '../src/repay.ts';
import type { BorrowerPosition } from '../src/types.ts';

console.log('--- Testing repay plan (voluntary repay to target HF) ---');

// Synthetic position: W = 1,400 weighted collateral, D = 1,200 debt -> HF 1.1667
const pos = {
  borrower: '0x00000000000000000000000000000000000000ab',
  debtUSDC: 1200,
  collaterals: [{ ticker: 'NVDAc', weightedValueUSD: 1400 }],
  shadowHealthFactor: 1400 / 1200,
} as unknown as BorrowerPosition;

// R = D - W/target = 1200 - 1400/1.25 = 80
const plan = prepareRepay(pos, 1.25, null);
assert.strictEqual(plan.amountUSDC, 80);
assert.strictEqual(plan.rawAmount, 80_000_000n);
assert(Math.abs(plan.hfAfter - 1.25) < 1e-9, `hfAfter ${plan.hfAfter}`);
assert.strictEqual(plan.data.slice(0, 10), REPAY_SELECTOR);
assert.strictEqual(BigInt('0x' + plan.data.slice(10, 74)), 7n, 'USDC reserve id');
assert.strictEqual(BigInt('0x' + plan.data.slice(74, 138)), 80_000_000n, 'amount');
assert.strictEqual(BigInt('0x' + plan.data.slice(138, 202)), BigInt(pos.borrower), 'onBehalfOf');
assert.strictEqual(plan.data.length, 2 + 8 + 64 * 3, 'no suffix without a builder code');
console.log('✓ repay amount, selector and arguments');

// Already above target: nothing to repay
const safe = prepareRepay({ ...pos, collaterals: [{ ticker: 'NVDAc', weightedValueUSD: 3000 }] } as unknown as BorrowerPosition, 1.25, null);
assert.strictEqual(safe.amountUSDC, 0);
console.log('✓ no repay when already above target');

// Underwater: repay is capped at the debt
const under = prepareRepay({ ...pos, collaterals: [{ ticker: 'NVDAc', weightedValueUSD: -5 }] } as unknown as BorrowerPosition, 1.25, null);
assert.strictEqual(under.amountUSDC, 1200);
console.log('✓ repay capped at total debt');

// Builder code suffix: codes + length + schema 0 + 16-byte marker; calldata prefix unchanged
const tagged = prepareRepay(pos, 1.25, 'sunday');
assert(tagged.data.startsWith(plan.data));
assert(tagged.data.endsWith(builderCodeSuffix('sunday')));
assert.strictEqual(builderCodeSuffix('sunday'), Buffer.from('sunday').toString('hex') + '06' + '00' + '80218021802180218021802180218021');
console.log('✓ builder code suffix appended after the ABI-encoded call');

console.log('All repay tests passed.');

// The builder-code suffix must equal what the reference implementation (ox, the library Base's docs recommend) produces.
{
  const { Attribution } = await import('ox/erc8021');
  for (const code of ['sundayopen', 'a', 'bc_test-code9']) {
    assert.strictEqual('0x' + builderCodeSuffix(code), Attribution.toDataSuffix({ codes: [code] }).toLowerCase(), `suffix for ${code}`);
  }
  const decoded = Attribution.fromData(('0x1234' + builderCodeSuffix('sundayopen')) as `0x${string}`);
  assert.deepStrictEqual(decoded && decoded.codes, ['sundayopen']);
  console.log('✓ builder-code suffix matches ox ERC-8021 encoding and decodes back');
}
