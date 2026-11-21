import assert from 'node:assert/strict';
import { canonicalJson, hashPrediction, scorePrediction, type Prediction } from '../src/prediction.ts';
import { decodeLiquidationCall, LIQUIDATION_CALL_TOPIC } from '../src/readers/liquidations.ts';
import { computeTwaps } from '../src/engine/twap.ts';
import { keccak256, toBytes } from 'viem';

// canonical JSON: key order never changes the bytes
assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] }), canonicalJson({ a: [{ c: 3, d: 2 }], b: 1 }));
assert.equal(canonicalJson({ a: 1, z: undefined }), '{"a":1}');

const pred: Prediction = {
  version: 1, kind: 'estimate', weekendId: 20261130, madeAt: 1, label: 'synthetic test fixture', chainId: 8453, spoke: '0x0', block: '1', reopenAt: 'x',
  prices: {}, secondRound: [], perToken: {}, assumptions: [],
  liquidatable: [
    { borrower: '0xAA', hfE4: '9500', repayUsdcRaw: '100000000', collateralToken: 'NVDAc', collateralTokenAddress: '0x1', seizedRaw: '50000000', seizedUsdCents: '10000' },
    { borrower: '0xbb', hfE4: '9900', repayUsdcRaw: '10000000', collateralToken: 'NVDAc', collateralTokenAddress: '0x1', seizedRaw: '5000000', seizedUsdCents: '1000' },
  ],
};
const h = hashPrediction(pred);
assert.equal(h.hash, keccak256(toBytes(h.canonical)));
assert.equal(h.hash, hashPrediction(JSON.parse(JSON.stringify(pred))).hash);
assert.notEqual(h.hash, hashPrediction({ ...pred, label: 'other' }).hash);

// scorer: aa hit (repay 5% high), bb false alarm, cc miss
const score = scorePrediction(pred, [
  { user: '0xaa', collateralReserveId: 5, debtAmountRestoredRaw: '95238095', collateralAmountRemovedRaw: '50000000', block: 1, txHash: '0x' },
  { user: '0xcc', collateralReserveId: 5, debtAmountRestoredRaw: '1000000', collateralAmountRemovedRaw: '1', block: 2, txHash: '0x' },
]);
assert.equal(score.hits.length, 1);
assert.ok(Math.abs(score.hits[0].repayErrorPct - 5) < 0.01);
assert.deepEqual(score.falseAlarms, ['0xbb']);
assert.deepEqual(score.misses, ['0xcc']);

// event topic is the hash of the signature from ISpoke.sol
assert.equal(
  LIQUIDATION_CALL_TOPIC,
  keccak256(toBytes('LiquidationCall(uint256,uint256,address,address,bool,uint256,uint256,(int256,int256,uint256),uint256,uint256,uint256)'))
);
const w = (n: bigint | number): string => BigInt(n).toString(16).padStart(64, '0');
const dec = decodeLiquidationCall({
  topics: [LIQUIDATION_CALL_TOPIC, '0x' + w(5), '0x' + w(7), '0x' + '0'.repeat(24) + 'ab'.repeat(20)],
  data: '0x' + [w(1), w(0), w(123456), w(9), w(0), w(0), w(0), w(777), w(8), w(8)].join(''),
  blockNumber: '0x10', transactionHash: '0xtx',
});
assert.equal(dec.user, '0x' + 'ab'.repeat(20));
assert.equal(dec.collateralReserveId, 5);
assert.equal(dec.debtAmountRestoredRaw, '123456');
assert.equal(dec.collateralAmountRemovedRaw, '777');

// TWAP: step-weighted, needs coverage
const mk = (t: number, p: number) => ({ timestamp: t, ticker: 'X', dex: 'Aerodrome', pool_id: 'p', spot_price: p });
const now = 10_000;
const tw = computeTwaps([mk(now - 1800, 100), mk(now - 900, 110)], { X: [{ tokenAddress: '0x1', ticker: 'X', dex: 'Aerodrome', poolAddress: 'p', feePips: 3000, spotPrice: 120, depth2PercentUSDC: 1e4, depthMethod: 'quoter', qualifies: true }] }, now);
assert.ok(Math.abs(tw['X|Aerodrome|p'].price - (100 * 900 + 110 * 900) / 1800) < 1e-9);
assert.deepEqual(computeTwaps([mk(now - 100, 100)], {}, now), {}); // too little history: no TWAP

console.log('prediction tests PASS');
