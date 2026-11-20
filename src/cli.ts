import { fetchOracleFeeds } from './readers/oracle.ts';
import { fetchTokenizedStocks } from './readers/tokens.ts';
import { fetchHyperliquidPerpMarks } from './readers/perps.ts';
import { fetchDexPoolDepths } from './readers/dex.ts';
import { fetchBorrowerPositions } from './readers/positions.ts';
import { computeShadowPrices, runSundayOpenSimulation } from './engine/shadow.ts';
import { SundayOpenDB } from './db.ts';
import { runRecorderCycle } from './recorder.ts';
import { runHistoricalBacktest } from './backtest/engine.ts';
import { HISTORICAL_GAP_PRESETS } from './backtest/history.ts';

const RED = '\x1b[31m';
const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const GREEN = '\x1b[32m';

function formatCurrency(num: number): string {
  return '$' + num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatHF(hf: number): string {
  const str = hf === Number.POSITIVE_INFINITY ? '∞' : hf.toFixed(3);
  if (hf < 1.0) {
    return `${RED}${BOLD}${str}${RESET}`;
  }
  return str;
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0] || 'help';
  const subCommand = args[1];

  if (command === 'backtest') {
    console.log(`\n${BOLD}=== SUNDAY OPEN: HISTORICAL BACKTEST ENGINE (Sep 25, 2026 - Present) ===${RESET}\n`);
    const { summaries, minimumGaps } = await runHistoricalBacktest();

    console.log('WEEKEND PERIOD                          | SAT NOON PRED | SUN 18:00 PRED | ACTUAL ON-CHAIN | VERDICT');
    console.log('---------------------------------------------------------------------------------------------------------');
    for (const s of summaries) {
      const verdict = s.status === 'TRUE_NEGATIVE_QUIET'
        ? `${GREEN}QUIET (ACCURATE)${RESET}`
        : s.status;

      console.log(
        `${s.label.padEnd(39)} | ` +
        `${(s.predictedLiquidationsSatNoon + ' positions').padStart(13)} | ` +
        `${(s.predictedLiquidationsSun1800 + ' positions').padStart(14)} | ` +
        `${(s.actualLiquidationsRecorded + ' liquidations').padStart(15)} | ` +
        `${verdict}`
      );
    }
    console.log('---------------------------------------------------------------------------------------------------------\n');

    console.log(`${BOLD}FINDING: MINIMUM LIQUIDATION GAP PER TOKEN (Margin of Safety)${RESET}`);
    console.log('Smallest weekend price drop required to push the first borrower into liquidation:\n');
    console.log('TICKER | MIN LIQUIDATION GAP | VULNERABLE BORROWER                      | CURRENT HF | DEBT AT RISK');
    console.log('---------------------------------------------------------------------------------------------------');
    for (const g of minimumGaps) {
      const gapStr = `${RED}${BOLD}${g.smallestGapToLiquidationPercent.toFixed(1)}%${RESET}`;
      console.log(
        `${g.ticker.padEnd(6)} | ` +
        `${gapStr.padStart(28)} | ` +
        `${g.mostVulnerableBorrower.padEnd(42)} | ` +
        `${g.currentHF.toFixed(3).padStart(10)} | ` +
        `${formatCurrency(g.debtAtRiskUSDC).padStart(12)}`
      );
    }
    console.log('---------------------------------------------------------------------------------------------------\n');
    return;
  }

  if (command === 'replay') {
    const presetId = args[1];
    const preset = HISTORICAL_GAP_PRESETS.find((p) => p.id === presetId);

    if (!preset) {
      console.log(`\nAvailable Historical Gap Replay Presets:`);
      for (const p of HISTORICAL_GAP_PRESETS) {
        console.log(`  - ${BOLD}${p.id}${RESET}: ${p.label} (${p.description})`);
      }
      console.log(`\nUsage: npm run replay <preset_id>\nExample: npm run replay nvda_aug_2024\n`);
      return;
    }

    console.log(`\n${BOLD}Replaying Historical Preset:${RESET} ${preset.label}`);
    console.log(`${DIM}${preset.description}${RESET}\n`);

    const oracles = await fetchOracleFeeds();
    const fridayPrices: Record<string, number> = {};
    for (const [k, v] of Object.entries(oracles)) fridayPrices[k] = v.price;

    const dex = await fetchDexPoolDepths(fridayPrices);
    const total2PctDepths: Record<string, number> = {};
    for (const [k, pools] of Object.entries(dex)) {
      total2PctDepths[k] = pools.reduce((acc, p) => acc + p.depth2PercentUSDC, 0);
    }

    const replayedPrices = { ...fridayPrices };
    if (preset.targetTicker === 'ALL') {
      for (const k of Object.keys(replayedPrices)) {
        replayedPrices[k] = fridayPrices[k] * (1 + preset.gapPercent / 100);
      }
    } else {
      replayedPrices[preset.targetTicker] = fridayPrices[preset.targetTicker] * (1 + preset.gapPercent / 100);
    }

    const positions = await fetchBorrowerPositions(fridayPrices, replayedPrices);
    const sim = runSundayOpenSimulation(positions, total2PctDepths);

    console.log(
      `At Sunday open, ${BOLD}${sim.liquidatableCount}${RESET} positions worth ` +
      `${BOLD}${formatCurrency(sim.totalDebtLiquidatableUSDC)}${RESET} debt would be liquidatable.`
    );
    console.log(`Total USDC required to restore positions to target HF 1.24: ${BOLD}${formatCurrency(sim.totalRepayRequiredUSDC)}${RESET}\n`);

    console.log('COLLATERAL SEIZED VS 2% DEX POOL ABSORPTION:');
    console.log('-------------------------------------------------------------------------------------------------');
    console.log('TICKER | SEIZED (UI)     | SEIZED (USD)       | 2% DEX DEPTH (USDC) | DEPTH RATIO | CAN ABSORB?');
    console.log('-------------------------------------------------------------------------------------------------');

    for (const [ticker, data] of Object.entries(sim.seizedByToken)) {
      const canAbsorbStr = data.canAbsorb ? 'YES' : `${RED}${BOLD}NO (INSUFFICIENT DEPTH)${RESET}`;
      console.log(
        `${ticker.padEnd(6)} | ` +
        `${data.totalSeizedUI.toFixed(2).padStart(15)} | ` +
        `${formatCurrency(data.totalSeizedUSD).padStart(18)} | ` +
        `${formatCurrency(data.available2PercentDepthUSDC).padStart(19)} | ` +
        `${(data.depthAbsorptionRatio * 100).toFixed(1).padStart(10)}% | ` +
        `${canAbsorbStr}`
      );
    }
    console.log('-------------------------------------------------------------------------------------------------\n');
    return;
  }

  if (command === 'positions' || (command === 'read' && subCommand === 'positions')) {
    const oracles = await fetchOracleFeeds();
    const tokens = await fetchTokenizedStocks();
    const fridayPrices: Record<string, number> = {};
    const multipliers: Record<string, number> = {};
    for (const [k, v] of Object.entries(oracles)) fridayPrices[k] = v.price;
    for (const [k, v] of Object.entries(tokens)) multipliers[k] = v.multiplier;

    const dex = await fetchDexPoolDepths(fridayPrices);
    const perps = await fetchHyperliquidPerpMarks(multipliers);

    const dexTwaps: Record<string, { aeroTwap?: number; uniTwap?: number }> = {};
    for (const [k, pools] of Object.entries(dex)) {
      dexTwaps[k] = {};
      for (const p of pools) {
        if (p.dex === 'Aerodrome') dexTwaps[k].aeroTwap = p.twap30m;
        if (p.dex === 'Uniswap_v4') dexTwaps[k].uniTwap = p.twap30m;
      }
    }

    const perpEffective: Record<string, number> = {};
    for (const [k, v] of Object.entries(perps)) perpEffective[k] = v.effectivePriceUSD;

    const shadowPrices = computeShadowPrices({
      fridayPrices,
      dexData: dexTwaps,
      perpData: perpEffective,
    });
    const weekendPriceMap: Record<string, number> = {};
    for (const [k, v] of Object.entries(shadowPrices)) weekendPriceMap[k] = v.shadowPrice;

    const positions = await fetchBorrowerPositions(fridayPrices, weekendPriceMap);

    console.log(`\n${BOLD}=== SUNDAY OPEN: MAG-7 SHADOW BOOK (Aave V4 Base) ===${RESET}\n`);
    console.log(
      'BORROWER                                   | DEBT (USDC)  | COLLATERAL SUMMARY              | FRIDAY HF | SHADOW HF | STATUS'
    );
    console.log('-------------------------------------------------------------------------------------------------------------------');

    let redRulePrinted = false;

    for (const pos of positions) {
      if (!redRulePrinted && pos.shadowHealthFactor >= 1.0) {
        // Red rule divider above healthy positions
        console.log(`${RED}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}`);
        redRulePrinted = true;
      }

      const collatSummary = pos.collaterals
        .map((c) => `${c.uiAmount} ${c.ticker}`)
        .join(', ');

      const status = pos.shadowHealthFactor < 1.0
        ? `${RED}${BOLD}LIQUIDATABLE${RESET}`
        : `${DIM}HEALTHY${RESET}`;

      console.log(
        `${pos.borrower.padEnd(42)} | ` +
        `${formatCurrency(pos.debtUSDC).padStart(12)} | ` +
        `${collatSummary.padEnd(31).slice(0, 31)} | ` +
        `${formatHF(pos.onChainHealthFactor).padStart(9)} | ` +
        `${formatHF(pos.shadowHealthFactor).padStart(9)} | ` +
        `${status}`
      );
    }
    console.log('-------------------------------------------------------------------------------------------------------------------\n');
    return;
  }

  if (command === 'oracle' || (command === 'read' && subCommand === 'oracle')) {
    const feeds = await fetchOracleFeeds();
    console.log(`\n${BOLD}=== CHAINLINK EQUITIES PRICE FEEDS (Mag-7 Spoke) ===${RESET}\n`);
    console.log('TICKER | FRIDAY CLOSE (USD) | RAW ANSWER (8 dec) | UPDATED AT           | STATUS');
    console.log('--------------------------------------------------------------------------------');
    for (const [ticker, feed] of Object.entries(feeds)) {
      const status = feed.isFrozen ? `${RED}FROZEN (WEEKEND)${RESET}` : 'ACTIVE';
      const updatedStr = new Date(feed.updatedAt * 1000).toISOString();
      console.log(
        `${ticker.padEnd(6)} | ` +
        `${formatCurrency(feed.price).padStart(18)} | ` +
        `${feed.rawAnswer.toString().padStart(18)} | ` +
        `${updatedStr} | ` +
        `${status}`
      );
    }
    console.log('--------------------------------------------------------------------------------\n');
    return;
  }

  if (command === 'dex' || (command === 'read' && subCommand === 'dex')) {
    const feeds = await fetchOracleFeeds();
    const fridayPrices: Record<string, number> = {};
    for (const [k, v] of Object.entries(feeds)) fridayPrices[k] = v.price;
    const dex = await fetchDexPoolDepths(fridayPrices);

    console.log(`\n${BOLD}=== WEEKEND DEX DEPTH & TWAP (Aerodrome & Uniswap v4 on Base) ===${RESET}\n`);
    console.log('TICKER | DEX         | SPOT PRICE (USD) | 30m TWAP (USD)   | 2% PRICE IMPACT DEPTH');
    console.log('-----------------------------------------------------------------------------------');
    for (const [ticker, pools] of Object.entries(dex)) {
      for (const p of pools) {
        console.log(
          `${ticker.padEnd(6)} | ` +
          `${p.dex.padEnd(11)} | ` +
          `${formatCurrency(p.spotPrice).padStart(16)} | ` +
          `${formatCurrency(p.twap30m).padStart(16)} | ` +
          `${formatCurrency(p.depth2PercentUSDC).padStart(21)}`
        );
      }
    }
    console.log('-----------------------------------------------------------------------------------\n');
    return;
  }

  if (command === 'tokens' || (command === 'read' && subCommand === 'tokens')) {
    const tokens = await fetchTokenizedStocks();
    console.log(`\n${BOLD}=== COINBASE B20 TOKENIZED STOCKS REGISTRY ===${RESET}\n`);
    console.log('TICKER | CONTRACT ADDRESS                           | MULTIPLIER (WAD)     | NAV PRICE (USD)');
    console.log('----------------------------------------------------------------------------------------------');
    for (const [ticker, t] of Object.entries(tokens)) {
      console.log(
        `${ticker.padEnd(6)} | ` +
        `${t.contractAddress} | ` +
        `${t.multiplier.toFixed(6).padStart(20)} | ` +
        `${formatCurrency(t.navPriceUSD).padStart(15)}`
      );
    }
    console.log('----------------------------------------------------------------------------------------------\n');
    return;
  }

  if (command === 'perps' || (command === 'read' && subCommand === 'perps')) {
    const tokens = await fetchTokenizedStocks();
    const multipliers: Record<string, number> = {};
    for (const [k, v] of Object.entries(tokens)) multipliers[k] = v.multiplier;
    const perps = await fetchHyperliquidPerpMarks(multipliers);

    console.log(`\n${BOLD}=== HYPERLIQUID PERP MARKS & EFFECTIVE B20 PRICES ===${RESET}\n`);
    console.log('TICKER | MARK PRICE (USD) | MULTIPLIER | EFFECTIVE VALUE (USD)');
    console.log('---------------------------------------------------------------');
    for (const [ticker, p] of Object.entries(perps)) {
      console.log(
        `${ticker.padEnd(6)} | ` +
        `${formatCurrency(p.markPriceUSD).padStart(16)} | ` +
        `${p.multiplier.toFixed(5).padStart(10)} | ` +
        `${formatCurrency(p.effectivePriceUSD).padStart(21)}`
      );
    }
    console.log('---------------------------------------------------------------\n');
    return;
  }

  if (command === 'simulate') {
    const oracles = await fetchOracleFeeds();
    const tokens = await fetchTokenizedStocks();
    const fridayPrices: Record<string, number> = {};
    const multipliers: Record<string, number> = {};
    for (const [k, v] of Object.entries(oracles)) fridayPrices[k] = v.price;
    for (const [k, v] of Object.entries(tokens)) multipliers[k] = v.multiplier;

    const dex = await fetchDexPoolDepths(fridayPrices);
    const perps = await fetchHyperliquidPerpMarks(multipliers);

    const dexTwaps: Record<string, { aeroTwap?: number; uniTwap?: number }> = {};
    const total2PctDepths: Record<string, number> = {};
    for (const [k, pools] of Object.entries(dex)) {
      dexTwaps[k] = {};
      total2PctDepths[k] = 0;
      for (const p of pools) {
        if (p.dex === 'Aerodrome') dexTwaps[k].aeroTwap = p.twap30m;
        if (p.dex === 'Uniswap_v4') dexTwaps[k].uniTwap = p.twap30m;
        total2PctDepths[k] += p.depth2PercentUSDC;
      }
    }

    const perpEffective: Record<string, number> = {};
    for (const [k, v] of Object.entries(perps)) perpEffective[k] = v.effectivePriceUSD;

    const shadowPrices = computeShadowPrices({
      fridayPrices,
      dexData: dexTwaps,
      perpData: perpEffective,
    });
    const weekendPriceMap: Record<string, number> = {};
    for (const [k, v] of Object.entries(shadowPrices)) weekendPriceMap[k] = v.shadowPrice;

    // Check custom gap override e.g. --gap -5
    const gapArgIdx = args.indexOf('--gap');
    if (gapArgIdx !== -1 && args[gapArgIdx + 1]) {
      const gapPercent = parseFloat(args[gapArgIdx + 1]);
      console.log(`${BOLD}Applying manual gap dial: ${gapPercent}% across all reserves${RESET}`);
      for (const k of Object.keys(weekendPriceMap)) {
        weekendPriceMap[k] = fridayPrices[k] * (1 + gapPercent / 100);
      }
    }

    const positions = await fetchBorrowerPositions(fridayPrices, weekendPriceMap);
    const sim = runSundayOpenSimulation(positions, total2PctDepths);

    console.log(`\n${BOLD}=== SUNDAY OPEN REOPENING SIMULATION REPORT ===${RESET}\n`);
    console.log(
      `At Sunday open, ${BOLD}${sim.liquidatableCount}${RESET} positions worth ` +
      `${BOLD}${formatCurrency(sim.totalDebtLiquidatableUSDC)}${RESET} debt would be liquidatable.`
    );
    console.log(`Total USDC required to restore positions to target HF 1.24: ${BOLD}${formatCurrency(sim.totalRepayRequiredUSDC)}${RESET}\n`);

    console.log('COLLATERAL SEIZED VS 2% DEX POOL ABSORPTION:');
    console.log('-------------------------------------------------------------------------------------------------');
    console.log('TICKER | SEIZED (UI)     | SEIZED (USD)       | 2% DEX DEPTH (USDC) | DEPTH RATIO | CAN ABSORB?');
    console.log('-------------------------------------------------------------------------------------------------');

    for (const [ticker, data] of Object.entries(sim.seizedByToken)) {
      const canAbsorbStr = data.canAbsorb
        ? 'YES'
        : `${RED}${BOLD}NO (INSUFFICIENT DEPTH)${RESET}`;

      console.log(
        `${ticker.padEnd(6)} | ` +
        `${data.totalSeizedUI.toFixed(2).padStart(15)} | ` +
        `${formatCurrency(data.totalSeizedUSD).padStart(18)} | ` +
        `${formatCurrency(data.available2PercentDepthUSDC).padStart(19)} | ` +
        `${(data.depthAbsorptionRatio * 100).toFixed(1).padStart(10)}% | ` +
        `${canAbsorbStr}`
      );
    }
    console.log('-------------------------------------------------------------------------------------------------\n');

    if (sim.secondRoundLiquidations.length > 0) {
      console.log(`${RED}${BOLD}⚠ Second-Round Cascades Detected:${RESET} ${sim.secondRoundLiquidations.length} additional loans broken by price impact.`);
    } else {
      console.log('No second-round liquidations triggered. DEX liquidity remains sufficient to clear the opening auction.\n');
    }
    return;
  }

  if (command === 'record-once') {
    const db = new SundayOpenDB();
    await runRecorderCycle(db);
    return;
  }

  console.log(`
Sunday Open CLI - Tooling for Aave V4 Equities Hub on Base

Available commands:
  npm run reader positions        Print shadow book terminal table sorted by HF
  npm run reader oracle           Inspect Chainlink price feeds & freeze status
  npm run reader dex              Inspect Aerodrome & Uniswap v4 spot, TWAP & 2% depth
  npm run reader tokens           Inspect B20 token multipliers & NAV
  npm run reader perps            Inspect Hyperliquid mark prices & effective prices
  npm run simulate                Run Sunday-open liquidation simulation
  npm run simulate -- --gap -3.5  Replay historical gap (e.g. -3.5% opening drop)
  npm run recorder                Start continuous 60s background recorder into SQLite
`);
}

main().catch(console.error);
