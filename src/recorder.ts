import { SundayOpenDB } from './db.ts';
import { fetchOracleFeeds } from './readers/oracle.ts';
import { fetchTokenizedStocks } from './readers/tokens.ts';
import { fetchHyperliquidPerpMarks } from './readers/perps.ts';
import { fetchDexPoolDepths } from './readers/dex.ts';
import { fetchBorrowerPositions } from './readers/positions.ts';
import { computeShadowPrices } from './engine/shadow.ts';

export async function runRecorderCycle(db: SundayOpenDB): Promise<void> {
  const timestamp = Math.floor(Date.now() / 1000);
  console.log(`[${new Date().toISOString()}] Running Sunday Open recorder cycle...`);

  // 1. Fetch Oracle Feeds
  const oracles = await fetchOracleFeeds();
  const fridayPrices: Record<string, number> = {};
  for (const [ticker, o] of Object.entries(oracles)) {
    fridayPrices[ticker] = o.price;
    db.recordOracle({
      timestamp,
      token_address: o.tokenAddress,
      ticker,
      price: o.price,
      raw_answer: o.rawAnswer.toString(),
      updated_at: o.updatedAt,
      is_frozen: o.isFrozen ? 1 : 0,
    });
  }

  // 2. Fetch Tokens & Multipliers
  const tokens = await fetchTokenizedStocks();
  const multipliers: Record<string, number> = {};
  for (const [ticker, t] of Object.entries(tokens)) {
    multipliers[ticker] = t.multiplier;
  }

  // 3. Fetch DEX Pool Depths
  const dexDepths = await fetchDexPoolDepths(fridayPrices);
  const dexSummaries: Record<string, { aeroTwap?: number; uniTwap?: number }> = {};
  for (const [ticker, pools] of Object.entries(dexDepths)) {
    dexSummaries[ticker] = {};
    for (const p of pools) {
      if (p.dex === 'Aerodrome') dexSummaries[ticker].aeroTwap = p.twap30m;
      if (p.dex === 'Uniswap_v4') dexSummaries[ticker].uniTwap = p.twap30m;

      db.recordDex({
        timestamp,
        token_address: p.tokenAddress,
        ticker,
        dex: p.dex,
        spot_price: p.spotPrice,
        twap_30m: p.twap30m,
        depth_2pct_usdc: p.depth2PercentUSDC,
      });
    }
  }

  // 4. Fetch Hyperliquid Perp Marks
  const perps = await fetchHyperliquidPerpMarks(multipliers);
  const perpEffectivePrices: Record<string, number> = {};
  for (const [ticker, p] of Object.entries(perps)) {
    perpEffectivePrices[ticker] = p.effectivePriceUSD;
    db.recordPerp({
      timestamp,
      ticker,
      mark_price: p.markPriceUSD,
      multiplier: p.multiplier,
      effective_price: p.effectivePriceUSD,
    });
  }

  // 5. Compute Shadow Prices
  const shadowPrices = computeShadowPrices({
    fridayPrices,
    dexData: dexSummaries,
    perpData: perpEffectivePrices,
  });
  const weekendPriceMap: Record<string, number> = {};
  for (const [ticker, sp] of Object.entries(shadowPrices)) {
    weekendPriceMap[ticker] = sp.shadowPrice;
  }

  // 6. Index & Record Positions
  const positions = await fetchBorrowerPositions(fridayPrices, weekendPriceMap);
  for (const pos of positions) {
    db.recordPosition({
      timestamp,
      borrower: pos.borrower,
      debt_usdc: pos.debtUSDC,
      collateral_json: JSON.stringify(pos.collaterals, (_key, value) =>
        typeof value === 'bigint' ? value.toString() : value
      ),
      on_chain_hf: pos.onChainHealthFactor,
      shadow_hf: pos.shadowHealthFactor,
      is_liquidatable: pos.isLiquidatableAtOpen ? 1 : 0,
    });
  }

  console.log(`[${new Date().toISOString()}] Cycle complete. Recorded ${positions.length} positions, 7 oracle feeds, 14 DEX pools, 7 perp marks into SQLite.`);
}

// Standalone execution
if (import.meta.url === `file://${process.argv[1]}`) {
  const db = new SundayOpenDB();
  console.log('Starting Sunday Open minute recorder daemon...');
  runRecorderCycle(db).catch(console.error);

  const interval = setInterval(() => {
    runRecorderCycle(db).catch(console.error);
  }, 60_000);

  process.on('SIGINT', () => {
    clearInterval(interval);
    console.log('Recorder stopped.');
    process.exit(0);
  });
}
