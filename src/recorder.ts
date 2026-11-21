import { SundayOpenDB } from './db.ts';
import { buildMarketState, serializeState, type MarketState } from './state.ts';

/**
 * One recorder cycle: read everything once, write the per-source tables and a full state snapshot.
 * `label` marks official predictions (e.g. "saturday-noon-et", "sunday-1800-et").
 */
export async function runRecorderCycle(db: SundayOpenDB, label: string | null = null): Promise<void> {
  await recordState(db, await buildMarketState({ refreshIndex: true, db }), label);
}

/** Write an already-built state into the per-source tables and the state snapshot table. */
export function recordState(db: SundayOpenDB, state: MarketState, label: string | null = null): void {
  const timestamp = Math.floor(state.timestamp / 1000);

  for (const [ticker, o] of Object.entries(state.oracles)) {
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
  for (const pools of Object.values(state.dexPools)) {
    for (const p of pools) {
      db.recordDex({
        timestamp,
        token_address: p.tokenAddress,
        ticker: p.ticker,
        dex: p.dex,
        pool_id: p.poolAddress,
        spot_price: p.spotPrice,
        depth_2pct_usdc: p.depth2PercentUSDC,
        qualifies: p.qualifies ? 1 : 0,
      });
    }
  }
  for (const [ticker, p] of Object.entries(state.perps)) {
    db.recordPerp({ timestamp, ticker, mark_price: p.markPriceUSD, multiplier: p.multiplier, effective_price: p.effectivePriceUSD });
  }
  for (const pos of state.positions) {
    db.recordPosition({
      timestamp,
      borrower: pos.borrower,
      debt_usdc: pos.debtUSDC,
      collateral_json: serializeState(pos.collaterals),
      on_chain_hf: pos.onChainHealthFactor,
      shadow_hf: pos.shadowHealthFactor,
      is_liquidatable: pos.isLiquidatableAtOpen ? 1 : 0,
    });
  }
  db.recordState(timestamp, label, serializeState(state));

  const nPools = Object.values(state.dexPools).reduce((n, l) => n + l.length, 0);
  console.log(
    `[${new Date().toISOString()}] recorded ${state.positions.length} positions, ${Object.keys(state.oracles).length} feeds, ` +
      `${nPools} DEX pools, ${Object.keys(state.perps).length} perp marks; ` +
      `${state.simulation.liquidatableCount} liquidatable at shadow` +
      (state.warnings.length ? `; WARNINGS: ${state.warnings.join(' | ')}` : '')
  );
}

// Standalone execution
if (import.meta.url === `file://${process.argv[1]}`) {
  const db = new SundayOpenDB();
  const everyMs = Number(process.env.RECORDER_INTERVAL_MS || 60_000);
  console.log(`Starting Sunday Open recorder (every ${everyMs / 1000}s)...`);
  let running = false;
  const tick = (): void => {
    if (running) return; // never overlap cycles
    running = true;
    runRecorderCycle(db)
      .catch((e) => console.error(`[${new Date().toISOString()}] cycle failed:`, e.message))
      .finally(() => (running = false));
  };
  tick();
  const interval = setInterval(tick, everyMs);
  process.on('SIGINT', () => {
    clearInterval(interval);
    console.log('Recorder stopped.');
    process.exit(0);
  });
}
