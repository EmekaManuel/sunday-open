import { buildMarketState, type MarketState, type Scenario } from './state.ts';
import { computeMarginOfSafety } from './engine/margin.ts';
import { GAP_SCENARIO_PRESETS } from './backtest/history.ts';
import { MAG7_TOKENS } from './config.ts';
import { SundayOpenDB } from './db.ts';
import { runRecorderCycle } from './recorder.ts';

const RED = '\x1b[31m';
const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const GREEN = '\x1b[32m';

const usd = (n: number): string => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd0 = (n: number): string => '$' + Math.round(n).toLocaleString('en-US');
const hf = (n: number): string => {
  const str = Number.isFinite(n) ? n.toFixed(3) : '∞';
  return n < 1 ? `${RED}${BOLD}${str}${RESET}` : str;
};
const short = (a: string): string => `${a.slice(0, 8)}…${a.slice(-6)}`;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function printWarnings(s: MarketState): void {
  for (const w of s.warnings) console.log(`${RED}! ${w}${RESET}`);
}

function printBook(s: MarketState, limit = 25): void {
  console.log(`${BOLD}SHADOW BOOK${RESET} ${DIM}(block ${s.block}; ${s.positionStats.borrowers} borrowers, ${usd0(s.positionStats.totalDebtUSDC)} debt, ${s.positionStats.dustExcluded} dust excluded)${RESET}`);
  if (s.scenario) console.log(`${BOLD}SCENARIO:${RESET} ${s.scenario.ticker} ${s.scenario.gapPct}% (hypothetical)`);
  console.log('BORROWER               |        DEBT | HF @ FRIDAY | HF @ WEEKEND | COLLATERAL');
  let ruleDrawn = false;
  const rows = s.positions.slice(0, limit);
  for (const p of rows) {
    if (!ruleDrawn && p.shadowHealthFactor >= 1) {
      if (rows[0].shadowHealthFactor < 1) console.log(`${RED}${'─'.repeat(100)}${RESET}`);
      ruleDrawn = true;
    }
    const coll = p.collaterals.map((c) => `${c.ticker} ${c.uiAmount.toFixed(2)}`).join(', ');
    console.log(`${short(p.borrower).padEnd(22)} | ${usd0(p.debtUSDC).padStart(11)} | ${hf(p.onChainHealthFactor).padStart(11)} | ${hf(p.shadowHealthFactor).padStart(12)} | ${coll}`);
  }
  if (s.positions.length > limit) console.log(`${DIM}… ${s.positions.length - limit} more (lowest weekend HF first)${RESET}`);
}

function printSimulation(s: MarketState): void {
  const sim = s.simulation;
  console.log(`\n${BOLD}IF THE FEED REOPENED NOW:${RESET} ${sim.liquidatableCount} loan(s) worth ${usd0(sim.totalDebtLiquidatableUSDC)} would be liquidatable; liquidators repay ${usd0(sim.totalRepayRequiredUSDC)}.`);
  const tickers = Object.entries(sim.seizedByToken).filter(([, v]) => v.totalSeizedUSD > 0);
  if (tickers.length) {
    console.log('TOKEN   | SEIZED       | MEASURED 2% DEPTH | SEIZED / DEPTH');
    for (const [t, v] of tickers) {
      const ratio = Number.isFinite(v.depthAbsorptionRatio) ? `${v.depthAbsorptionRatio.toFixed(1)}x` : 'no depth';
      console.log(`${t.padEnd(7)} | ${usd0(v.totalSeizedUSD).padStart(12)} | ${usd0(v.available2PercentDepthUSDC).padStart(17)} | ${v.canAbsorb ? GREEN : RED}${ratio}${RESET}`);
    }
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0] || 'help';
  const sub = args[1];

  if (command === 'read') {
    const s = await buildMarketState({ refreshIndex: sub === 'positions' || sub === undefined, db: new SundayOpenDB() });
    printWarnings(s);
    if (sub === 'positions') return printBook(s, Number(flag(args, '--limit') || 25));
    if (sub === 'oracle') {
      console.log(`Feed: ${s.feed.scheduledFrozen ? 'frozen (weekend window)' : 'live'}; next freeze ${s.feed.nextFreeze}, reopen ${s.feed.nextReopen}`);
      for (const o of Object.values(s.oracles)) console.log(`${o.ticker.padEnd(7)} ${usd(o.price).padStart(11)}  updated ${new Date(o.updatedAt * 1000).toISOString()}  ${o.isFrozen ? 'FROZEN' : 'live'}`);
      return;
    }
    if (sub === 'dex') {
      for (const [t, pools] of Object.entries(s.dexPools)) {
        for (const p of pools) console.log(`${t.padEnd(7)} ${p.dex.padEnd(11)} ${String(p.poolAddress).slice(0, 12)} fee ${String(p.feePips).padEnd(8)} spot ${usd(p.spotPrice).padStart(11)} 2% depth ${usd0(p.depth2PercentUSDC).padStart(8)} ${p.qualifies ? 'USED' : DIM + 'excluded: ' + p.disqualifiedReason + RESET}`);
      }
      return;
    }
    if (sub === 'tokens') {
      for (const t of Object.values(s.tokens)) console.log(`${t.ticker.padEnd(7)} multiplier ${t.multiplier.toFixed(6)}  NAV ${usd(t.navPriceUSD)}  supply ${t.totalSupply}`);
      return;
    }
    if (sub === 'perps') {
      for (const p of Object.values(s.perps)) console.log(`${p.ticker.padEnd(7)} mark ${usd(p.markPriceUSD).padStart(11)} x ${p.multiplier.toFixed(6)} = ${usd(p.effectivePriceUSD)}`);
      return;
    }
    console.log('Usage: read <positions|oracle|dex|tokens|perps>');
    return;
  }

  if (command === 'simulate' || command === 'replay') {
    let scenario: Scenario | undefined;
    if (command === 'replay') {
      const preset = GAP_SCENARIO_PRESETS.find((p) => p.id === sub);
      if (!preset) {
        console.log('Available scenarios (hypothetical shocks applied to the real book):');
        for (const p of GAP_SCENARIO_PRESETS) console.log(`  ${BOLD}${p.id}${RESET}: ${p.label}`);
        return;
      }
      scenario = { gapPct: preset.gapPercent, ticker: preset.targetTicker, label: preset.label };
    } else if (flag(args, '--gap') !== undefined) {
      scenario = { gapPct: Number(flag(args, '--gap')), ticker: flag(args, '--ticker') || 'ALL' };
    }
    const s = await buildMarketState({ scenario, db: new SundayOpenDB() });
    printWarnings(s);
    printBook(s, Number(flag(args, '--limit') || 15));
    printSimulation(s);
    return;
  }

  if (command === 'margin') {
    const s = await buildMarketState({ db: new SundayOpenDB() });
    printWarnings(s);
    console.log(`${BOLD}MARGIN OF SAFETY${RESET} ${DIM}(smallest single-token drop that liquidates anyone, at current prices)${RESET}`);
    console.log('TOKEN   |   MIN GAP | BORROWER               |    HF |        DEBT | DEBT AT RISK -5% / -10% / -20%');
    for (const m of computeMarginOfSafety(s.positions, Object.keys(MAG7_TOKENS))) {
      const gap = m.minLiquidationGapPct === null ? 'no holders' : `${m.minLiquidationGapPct.toFixed(1)}%`;
      const risk = m.debtAtRisk.map((r) => usd0(r.debtUSDC)).join(' / ');
      console.log(`${m.ticker.padEnd(7)} | ${gap.padStart(9)} | ${(m.borrower ? short(m.borrower) : '-').padEnd(22)} | ${m.borrowerHF?.toFixed(3).padStart(5) ?? '    -'} | ${m.borrowerDebtUSDC ? usd0(m.borrowerDebtUSDC).padStart(11) : '          -'} | ${risk}`);
    }
    return;
  }

  if (command === 'backtest') {
    const { existsSync, readFileSync } = await import('node:fs');
    if (args.includes('--run') || !existsSync('data/backtest_results.json')) {
      const { runBacktest } = await import('./backtest/run.ts');
      await runBacktest();
    }
    const d = JSON.parse(readFileSync('data/backtest_results.json', 'utf8'));
    console.log(`${BOLD}BACKTEST${RESET} ${DIM}${d.label}; single-block spot prices, not TWAPs${RESET}`);
    console.log('FREEZE      | BORROWERS |      DEBT | REAL LIQ (6h after reopen) | SAT NOON: pred/hit/miss | SUN 18:00: pred/hit/miss | SMALLEST DROP (SUN) | DEBT AT RISK -5% / -10%');
    for (const w of d.results) {
      const [sat, sun] = w.slots;
      console.log(`${w.freeze.slice(0, 10)}  | ${String(sun.borrowers).padStart(9)} | ${usd0(sun.totalDebtUSDC).padStart(9)} | ${String(w.actualInWindow.length).padStart(26)} | ${`${sat.predicted}/${sat.hits}/${sat.misses}`.padStart(23)} | ${`${sun.predicted}/${sun.hits}/${sun.misses}`.padStart(24)} | ${(sun.smallestGapPct === null ? '-' : sun.smallestGapPct.toFixed(1) + '%').padStart(19)} | ${usd0(sun.debtAtRisk5)} / ${usd0(sun.debtAtRisk10)}`);
    }
    return;
  }

  if (command === 'predict') {
    const label = flag(args, '--label') ?? 'manual';
    const s = await buildMarketState({ db: new SundayOpenDB() });
    printWarnings(s);
    const { buildPrediction, hashPrediction } = await import('./prediction.ts');
    const pred = buildPrediction(s, label);
    const { canonical, hash } = hashPrediction(pred);
    const out = flag(args, '--out') ?? `data/prediction_${pred.weekendId}_${label}.json`;
    (await import('node:fs')).writeFileSync(out, canonical);
    const total = pred.liquidatable.reduce((n, l) => n + Number(l.repayUsdcRaw), 0) / 1e6;
    console.log(`${BOLD}PREDICTION${RESET} weekend ${pred.weekendId} (${label}) ${DIM}estimate, not a guarantee${RESET}`);
    console.log(`  ${pred.liquidatable.length} positions liquidatable at the weekend price, repay ${usd0(total)}; ${pred.secondRound.length} more after sell pressure`);
    for (const [t, v] of Object.entries(pred.perToken)) {
      if (v.seizedUsdCents !== '0') console.log(`  ${t}: seized ${usd0(Number(v.seizedUsdCents) / 100)} vs 2% depth ${usd0(Number(v.depth2PctUsdCents) / 100)}`);
    }
    console.log(`  keccak256 ${hash}\n  canonical JSON written to ${out} (${canonical.length} bytes)`);
    return;
  }

  if (command === 'score') {
    const [file, evFile] = args.slice(1).filter((a, i, all) => !a.startsWith('--') && !(all[i - 1] ?? '').startsWith('--'));
    if (!file) { console.log('usage: score <prediction.json> [liquidations.json]  (omit the second to read LiquidationCall logs since --from-block)'); return; }
    const fs = await import('node:fs');
    const { scorePrediction } = await import('./prediction.ts');
    const pred = JSON.parse(fs.readFileSync(file, 'utf8'));
    let actual;
    if (evFile) actual = JSON.parse(fs.readFileSync(evFile, 'utf8'));
    else {
      const { fetchLiquidations } = await import('./readers/liquidations.ts');
      actual = await fetchLiquidations(Number(flag(args, '--from-block')));
    }
    console.log(JSON.stringify(scorePrediction(pred, actual), null, 2));
    return;
  }

  if (command === 'liquidations') {
    const { fetchLiquidations, reserveTicker } = await import('./readers/liquidations.ts');
    const ev = await fetchLiquidations(flag(args, '--from-block') ? Number(flag(args, '--from-block')) : undefined);
    console.log(`${BOLD}LIQUIDATIONS${RESET} ${ev.length} LiquidationCall events on the MAG7 Spoke`);
    for (const e of ev.slice(-Number(flag(args, '--limit') || 20))) {
      console.log(`${e.block}  ${short(e.user)}  repaid ${usd0(Number(e.debtAmountRestoredRaw) / 1e6).padStart(10)}  seized ${(Number(e.collateralAmountRemovedRaw) / 1e8).toFixed(4)} ${reserveTicker(e.collateralReserveId) ?? '#' + e.collateralReserveId}`);
    }
    return;
  }

  if (command === 'record') {
    await runRecorderCycle(new SundayOpenDB(), flag(args, '--label') ?? null);
    return;
  }

  console.log(`\n${BOLD}Sunday Open CLI${RESET}
  read <positions|oracle|dex|tokens|perps>   live reads
  simulate [--gap -3.5] [--ticker NVDAc]      reopening simulation (optionally a hypothetical gap)
  replay <scenario>                           apply a stress scenario to the real book
  margin                                      smallest drop per token that liquidates anyone
  predict [--label saturday-noon-et]          build the forecast, print its keccak256 hash, write the canonical JSON
  score <prediction.json> [events.json]       hits, misses, false alarms vs real liquidations
  liquidations [--from-block N]               real LiquidationCall events on the Spoke
  backtest [--run]                            retroactive replay of past weekends vs real liquidations
  record [--label saturday-noon-et]           one recorder cycle into SQLite
`);
}

main().catch((e) => {
  console.error(`${RED}Error:${RESET} ${e.message}`);
  process.exit(1);
});
