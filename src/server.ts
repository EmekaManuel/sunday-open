import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildMarketState, withScenario, serializeState, type MarketState, type Scenario } from './state.ts';
import { prepareRepay } from './repay.ts';
import { SundayOpenDB } from './db.ts';
import { buildPrediction, hashPrediction } from './prediction.ts';
import { commitSchedule, configFromEnv, Publisher } from './publisher.ts';
import { recordState } from './recorder.ts';
import { createX402App, x402ConfigFromEnv } from './x402.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// First boot on an empty volume: start from the committed index snapshots instead of rescanning from the deploy block.
for (const f of ['spoke_index.json', 'dex_pools_v4.json']) {
  const dst = path.join('data', f), src = path.join(__dirname, '..', 'seed', f);
  if (!fs.existsSync(dst) && fs.existsSync(src)) { fs.mkdirSync('data', { recursive: true }); fs.copyFileSync(src, dst); console.log(`seeded data/${f}`); }
}

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const db = new SundayOpenDB();
const REFRESH_MS = Number(process.env.STATE_REFRESH_MS || 30_000);

// One background loop does the RPC work; requests only read the latest good state (and re-price it for scenarios).
let live: MarketState | null = null;
let lastError: string | null = null;
let inflight: Promise<void> | null = null;

// One process does the RPC work for everything: the page, the recorder and the publisher share each state read.
const EMBED = process.env.EMBED_WORKERS === '1';
const RECORD_EVERY_MS = Number(process.env.RECORDER_INTERVAL_MS || 300_000);
const PUBLISH_EVERY_MS = Number(process.env.PUBLISHER_INTERVAL_MS || 300_000);
let lastRecorded = 0;
let lastPublished = 0;
let publisher: Publisher | null = null;
if (EMBED && process.env.PUBLISHER_PRIVATE_KEY && process.env.WEEKEND_PRICE_ADDRESS && process.env.PREDICTION_LEDGER_ADDRESS) {
  publisher = new Publisher(configFromEnv());
  console.log(`publisher ${publisher.address} enabled (${process.env.PUBLISHER_SEND === '1' ? 'LIVE' : 'dry run'})`);
} else if (EMBED) {
  console.log('publisher disabled: set PUBLISHER_PRIVATE_KEY, WEEKEND_PRICE_ADDRESS and PREDICTION_LEDGER_ADDRESS to enable');
}

async function runWorkers(state: MarketState): Promise<void> {
  const now = Date.now();
  if (now - lastRecorded >= RECORD_EVERY_MS) {
    lastRecorded = now;
    try { recordState(db, state); }
    catch (e) { console.error('record failed:', (e as Error).message); }
  }
  if (publisher && now - lastPublished >= PUBLISH_EVERY_MS) {
    lastPublished = now;
    try { await publisher.runWithState(state); } catch (e) { console.error('publisher failed:', (e as Error).message); }
  }
}

function refreshLive(): Promise<void> {
  if (inflight) return inflight; // one refresh at a time; callers share it
  inflight = (async () => {
    try {
      live = await buildMarketState({ refreshIndex: true, db });
      lastError = null;
      if (EMBED) await runWorkers(live);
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

const x402Cfg = x402ConfigFromEnv();
const x402App = x402Cfg ? createX402App(x402Cfg, () => getState()) : null;
console.log(x402Cfg ? `x402 enabled on ${x402Cfg.network}, paying ${x402Cfg.payTo}` : 'x402 disabled (set X402_PAY_TO to enable)');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host}`);

  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Expose-Headers', '*');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // x402 pay-per-request endpoints (Express app mounted under /x402)
  if (url.pathname === '/x402' || url.pathname.startsWith('/x402/')) {
    if (!x402App) { res.writeHead(503, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'x402 is not enabled on this server' })); return; }
    x402App(req as any, res as any);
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

  // Weekend tape: the shadow price and its gap to the frozen Chainlink value, per recorded state, for the current freeze window.
  if (url.pathname === '/api/history') {
    try {
      const state = await getState();
      const end = new Date(state.feed.nextReopen).getTime() / 1000;
      const since = end - 48 * 3600;
      const tickers = Object.keys(state.shadowPrices);
      const cols = tickers.map((t) => `json_extract(state_json,'$.shadowPrices.${t}.shadowPrice') AS p_${t}, json_extract(state_json,'$.shadowPrices.${t}.fridayFrozenPrice') AS f_${t}, json_extract(state_json,'$.shadowPrices.${t}.sourceCount') AS n_${t}`).join(', ');
      const rows = db.query(`SELECT timestamp, ${cols} FROM state_snapshots WHERE timestamp >= ? ORDER BY timestamp`, [since]) as any[];
      const step = Math.max(1, Math.ceil(rows.length / 500));
      const keep = rows.filter((_, i) => i % step === 0 || i === rows.length - 1);
      const body = {
        start: since, end,
        t: keep.map((r) => r.timestamp),
        series: Object.fromEntries(tickers.map((t) => [t, {
          price: keep.map((r) => r[`p_${t}`]),
          friday: keep.map((r) => r[`f_${t}`]),
          sources: keep.map((r) => r[`n_${t}`]),
        }])),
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
