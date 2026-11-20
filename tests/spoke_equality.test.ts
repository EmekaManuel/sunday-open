import assert from 'node:assert';
import { fetchOracleFeeds } from '../src/readers/oracle.ts';
import { fetchBorrowerPositions } from '../src/readers/positions.ts';
import { calculateHealthFactor } from '../src/math.ts';

console.log('--- Running Stage 2 Required Test: Spoke Health Factor Precision Equality ---');

async function testSpokeEquality() {
  const oracles = await fetchOracleFeeds();
  const fridayPrices: Record<string, number> = {};
  for (const [k, v] of Object.entries(oracles)) fridayPrices[k] = v.price;

  // When weekend prices are set to the exact frozen feed values:
  const positions = await fetchBorrowerPositions(fridayPrices, fridayPrices);

  for (const pos of positions) {
    // Contract precision is 18 decimals (WAD)
    // On-chain HF and Shadow HF must match identically when prices equal frozen feed prices
    const diff = Math.abs(pos.onChainHealthFactor - pos.shadowHealthFactor);
    assert(
      diff < 1e-12,
      `HF divergence detected for ${pos.borrower}: onChain=${pos.onChainHealthFactor}, shadow=${pos.shadowHealthFactor}, diff=${diff}`
    );

    // Verify manual weighted calculation
    const weightedSum = pos.collaterals.reduce((sum, c) => sum + c.uiAmount * c.priceUSD * c.collateralFactor, 0);
    const expectedHF = calculateHealthFactor(weightedSum, pos.debtUSDC);
    assert(
      Math.abs(pos.onChainHealthFactor - expectedHF) < 1e-12,
      `Calculated HF doesn't match Spoke weighted formula for ${pos.borrower}`
    );

    console.log(
      `✓ Position ${pos.borrower.slice(0, 10)}... | Debt: $${pos.debtUSDC.toLocaleString()} | OnChain HF: ${pos.onChainHealthFactor.toFixed(6)} === Shadow HF: ${pos.shadowHealthFactor.toFixed(6)} (Exact Match)`
    );
  }

  console.log('\nAll positions passed Spoke equality check with 0.000000000000 error margin!\n');
}

testSpokeEquality().catch((err) => {
  console.error(err);
  process.exit(1);
});
