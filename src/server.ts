import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildMarketState, withScenario, serializeState, type MarketState, type Scenario } from './state.ts';
import { prepareRepay } from './repay.ts';
import { SundayOpenDB } from './db.ts';
import { buildPrediction, hashPrediction } from './prediction.ts';
import { commitSchedule } from './publisher.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const db = new SundayOpenDB();
const REFRESH_MS = Number(process.env.STATE_REFRESH_MS || 30_000);

// One background loop does the RPC work; requests only read the latest good state (and re-price it for scenarios).
let live: MarketState | null = null;
let lastError: string | null = null;
let inflight: Promise<void> | null = null;

function refreshLive(): Promise<void> {
  if (inflight) return inflight; // one refresh at a time; callers share it
  inflight = (async () => {
    try {
      live = await buildMarketState({ refreshIndex: true, db });
      lastError = null;
    } catch (e) {
      lastError = (e as Error).message;
      console.error(`[${new Date().toISOString()}] state refresh failed: ${lastError}`);
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

async function getState(scenario?: Scenario): Promise<MarketState> {
  if (!live) {
    await refreshLive(); // first request while warming up
    if (!live) throw new Error(`state unavailable: ${lastError ?? 'unknown error'}`);
  }
  return scenario ? withScenario(live, scenario) : live;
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
      const gap = gapParam !== null ? parseFloat(gapParam) : NaN;
      const scenario: Scenario | undefined = Number.isFinite(gap)
        ? { gapPct: gap, ticker: url.searchParams.get('ticker') || 'ALL' }
        : undefined;
      const state = await getState(scenario);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(serializeState(state));
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err?.message || 'Internal error' }));
    }
    return;
  }

  // Prepared (unsigned) repay transaction for one borrower, at the prices currently shown.
  if (url.pathname === '/api/repay') {
    try {
      const borrower = (url.searchParams.get('borrower') || '').toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(borrower)) throw new Error('borrower must be a 0x address');
      const target = Number(url.searchParams.get('target') || 1.25);
      if (!(target > 1 && target < 5)) throw new Error('target must be between 1 and 5');
      const gap = Number(url.searchParams.get('gap'));
      const scenario: Scenario | undefined =
        url.searchParams.get('gap') !== null && Number.isFinite(gap) ? { gapPct: gap, ticker: url.searchParams.get('ticker') || 'ALL' } : undefined;
      const state = await getState(scenario);
      const position = state.positions.find((p) => p.borrower.toLowerCase() === borrower);
      if (!position) throw new Error('no open borrow position found for that address');
      const plan = prepareRepay(position, target);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(serializeState({ plan, scenario: state.scenario, stateTimestamp: state.timestamp }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err?.message || 'bad request' }));
    }
    return;
  }

  // On-chain record: deployed contract addresses (from env, never guessed), commits the publisher has made,
  // and the current live estimate with the hash it would have if locked now (NOT locked, NOT on chain).
  if (url.pathname === '/api/ledger') {
    try {
      const commits: unknown[] = [];
      const f = process.env.PUBLISHER_STATE_FILE || 'data/publisher_state.json';
      if (fs.existsSync(f)) {
        const ps = JSON.parse(fs.readFileSync(f, 'utf8')) as { weekends: Record<string, Record<string, { index: number; hash: string; txHash: string; committedAt: number; revealedTx?: string }>> };
        for (const [wid, byLabel] of Object.entries(ps.weekends)) {
          for (const [label, c] of Object.entries(byLabel)) commits.push({ weekendId: Number(wid), label, index: c.index, hash: c.hash, txHash: c.txHash, committedAt: c.committedAt, revealedTx: c.revealedTx ?? null });
        }
      }
      const state = await getState();
      const pred = buildPrediction(state, 'live-estimate');
      const body = {
        contracts: {
          weekendPrice: process.env.WEEKEND_PRICE_ADDRESS || null,
          ledger: process.env.PREDICTION_LEDGER_ADDRESS || null,
          guard: process.env.WEEKEND_GUARD_ADDRESS || null,
        },
        sending: process.env.PUBLISHER_SEND === '1',
        commits,
        live: { weekendId: pred.weekendId, hash: hashPrediction(pred).hash, liquidatable: pred.liquidatable.length, lockTimes: commitSchedule(state.feed.nextReopen) },
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err?.message || 'Internal error' }));
    }
    return;
  }

  // Retroactive backtest results (labelled as such in the file and the page).
  if (url.pathname === '/api/backtest') {
    const f = 'data/backtest_results.json';
    if (!fs.existsSync(f)) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'backtest has not been run' })); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(fs.readFileSync(f));
    return;
  }

  // Static File Serving (never outside public/)
  let filePath = path.normalize(path.join(PUBLIC_DIR, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) filePath = path.join(PUBLIC_DIR, 'index.html');

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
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

void refreshLive();
setInterval(() => void refreshLive(), REFRESH_MS);

server.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(`  SUNDAY OPEN - The Aave V4 Equities Risk Terminal   `);
  console.log(`  Local URL: http://localhost:${PORT}                 `);
  console.log(`======================================================\n`);
});
