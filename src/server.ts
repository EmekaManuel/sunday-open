import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fetchOracleFeeds } from './readers/oracle.ts';
import { fetchTokenizedStocks } from './readers/tokens.ts';
import { fetchHyperliquidPerpMarks } from './readers/perps.ts';
import { fetchDexPoolDepths } from './readers/dex.ts';
import { fetchBorrowerPositions } from './readers/positions.ts';
import { computeShadowPrices, runSundayOpenSimulation } from './engine/shadow.ts';
import { runHistoricalBacktest } from './backtest/engine.ts';
import { HISTORICAL_GAP_PRESETS } from './backtest/history.ts';
import { SundayOpenDB } from './db.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const db = new SundayOpenDB();

async function getFullState(customGap?: number) {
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
  for (const [k, v] of Object.entries(shadowPrices)) {
    if (customGap !== undefined && !isNaN(customGap)) {
      weekendPriceMap[k] = fridayPrices[k] * (1 + customGap / 100);
    } else {
      weekendPriceMap[k] = v.shadowPrice;
    }
  }

  const positions = await fetchBorrowerPositions(fridayPrices, weekendPriceMap);
  const simulation = runSundayOpenSimulation(positions, total2PctDepths);
  const backtest = await runHistoricalBacktest();

  return {
    timestamp: Date.now(),
    oracles,
    tokens,
    dex,
    perps,
    shadowPrices,
    positions,
    simulation,
    backtest,
    historicalPresets: HISTORICAL_GAP_PRESETS,
    customGap: customGap ?? 0,
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host}`);

  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // API Endpoints
  if (url.pathname === '/api/state') {
    try {
      const gapParam = url.searchParams.get('gap');
      const gap = gapParam !== null ? parseFloat(gapParam) : undefined;
      const state = await getFullState(gap);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state));
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err?.message || 'Internal error' }));
    }
    return;
  }

  // Static File Serving
  let filePath = path.join(PUBLIC_DIR, url.pathname === '/' ? 'index.html' : url.pathname);

  if (!fs.existsSync(filePath)) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }

  const ext = path.extname(filePath);
  const contentTypes: Record<string, string> = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
  };

  try {
    const data = fs.readFileSync(filePath);
    res.writeHead(200, { 'Content-Type': contentTypes[ext] || 'text/plain' });
    res.end(data);
  } catch (_e) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('404 Not Found');
  }
});

server.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(`  SUNDAY OPEN - The Aave V4 Equities Risk Terminal   `);
  console.log(`  Local URL: http://localhost:${PORT}                 `);
  console.log(`======================================================\n`);
});
