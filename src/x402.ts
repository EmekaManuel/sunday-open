import express from 'express';
import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { createFacilitatorConfig } from '@coinbase/x402';
import { existsSync, readFileSync } from 'node:fs';
import { buildPrediction, hashPrediction } from './prediction.ts';
import { commitSchedule } from './publisher.ts';
import type { MarketState } from './state.ts';

/**
 * Pay-per-request API for trading agents (x402: HTTP 402 + USDC on Base). Two paid endpoints:
 *   GET /x402/weekend-price   latest weekend reference price per stock          ($0.001)
 *   GET /x402/forecast        the current Sunday-open forecast and its hash     ($0.005)
 * and a free index at GET /x402. Information only, not advice. The weekend price is an estimate from public
 * signals published by Sunday Open; it is not Chainlink's price and nothing here moves funds.
 *
 * Enabled only when X402_PAY_TO is set. X402_NETWORK defaults to Base Sepolia (testnet) with the public
 * x402.org facilitator; set X402_NETWORK=eip155:8453 and X402_FACILITATOR_URL for Base mainnet.
 */
export interface X402Config { payTo: string; network: `${string}:${string}`; facilitatorUrl: string; weekendPricePrice: string; forecastPrice: string }

export function x402ConfigFromEnv(): X402Config | null {
  const payTo = process.env.X402_PAY_TO;
  if (!payTo) return null;
  return {
    payTo,
    network: (process.env.X402_NETWORK || 'eip155:84532') as `${string}:${string}`,
    facilitatorUrl: process.env.X402_FACILITATOR_URL || 'https://x402.org/facilitator',
    weekendPricePrice: process.env.X402_PRICE_WEEKEND_PRICE || '$0.001',
    forecastPrice: process.env.X402_PRICE_FORECAST || '$0.005',
  };
}

export function weekendPricePayload(state: MarketState): unknown {
  const tokens = Object.entries(state.shadowPrices).map(([ticker, sp]) => {
    const signals = [sp.sources.aerodromeSpot, sp.sources.uniswapV4Spot, sp.sources.hyperliquidPerp].filter((x): x is number => typeof x === 'number' && x > 0);
    return {
      ticker,
      token: sp.tokenAddress,
      fridayFrozenUsd: sp.fridayFrozenPrice,
      weekendUsd: sp.shadowPrice,
      gapPct: sp.gapPercent,
      bandUsd: signals.length ? { low: Math.min(...signals), high: Math.max(...signals) } : null,
      sources: sp.sourceCount,
      lowConfidence: sp.lowConfidence,
      sourcesDisagreeOver1Pct: sp.disagreementFlag,
    };
  });
  return {
    kind: 'estimate',
    note: 'Weekend reference price from public signals (Uniswap v4 and Aerodrome pools, Hyperliquid perp mark x token multiplier). Not Chainlink. Information, not advice.',
    asOf: new Date(state.timestamp).toISOString(),
    block: state.block,
    feedFrozen: state.feed.anyFrozen,
    feedReopensAt: state.feed.nextReopen,
    tokens,
  };
}

export function forecastPayload(state: MarketState): unknown {
  const pred = buildPrediction(state, 'x402-live-estimate');
  const { hash } = hashPrediction(pred);
  const f = process.env.PUBLISHER_STATE_FILE || 'data/publisher_state.json';
  let locked: unknown[] = [];
  if (existsSync(f)) {
    const ps = JSON.parse(readFileSync(f, 'utf8')) as { weekends: Record<string, Record<string, { hash: string; txHash: string; committedAt: number }>> };
    locked = Object.entries(ps.weekends[String(pred.weekendId)] ?? {}).map(([label, c]) => ({ label, hash: c.hash, txHash: c.txHash, committedAt: c.committedAt }));
  }
  return {
    kind: 'estimate',
    note: 'Live forecast of which Aave V4 MAG7 Spoke loans become liquidatable if the Chainlink feeds reopened at the weekend price. Not a guarantee. Information, not advice.',
    asOf: new Date(state.timestamp).toISOString(),
    estimateHash: hash,
    lockedOnChain: locked,
    lockTimesMs: commitSchedule(state.feed.nextReopen),
    forecast: pred,
  };
}

export function createX402App(cfg: X402Config, getState: () => Promise<MarketState>): express.Express {
  const app = express();
  // Base mainnet needs Coinbase's (CDP) facilitator, authenticated with a CDP API key. The public x402.org one is testnet only.
  const cdpId = process.env.CDP_API_KEY_ID || process.env.COINBASE_API_KEY;
  const cdpSecret = process.env.CDP_API_KEY_SECRET || process.env.COINBASE_SECRET;
  const mainnet = cfg.network === 'eip155:8453';
  if (mainnet && (!cdpId || !cdpSecret)) throw new Error('x402 on Base mainnet needs CDP_API_KEY_ID and CDP_API_KEY_SECRET (or COINBASE_API_KEY and COINBASE_SECRET)');
  const facilitator = new HTTPFacilitatorClient(mainnet ? createFacilitatorConfig(cdpId!, cdpSecret!) : { url: cfg.facilitatorUrl });
  const server = new x402ResourceServer(facilitator).register(cfg.network, new ExactEvmScheme());
  const accepts = (price: string) => [{ scheme: 'exact' as const, price, network: cfg.network, payTo: cfg.payTo }];

  app.use(
    paymentMiddleware(
      {
        'GET /x402/weekend-price': { accepts: accepts(cfg.weekendPricePrice), description: 'Weekend reference price for each tokenized stock on Aave V4 MAG7 (estimate)', mimeType: 'application/json' },
        'GET /x402/forecast': { accepts: accepts(cfg.forecastPrice), description: 'Current Sunday-open liquidation forecast for the Aave V4 MAG7 Spoke (estimate)', mimeType: 'application/json' },
      },
      server
    )
  );

  app.get('/x402', (_req, res) => {
    res.json({
      name: 'Sunday Open',
      network: cfg.network,
      payTo: cfg.payTo,
      endpoints: [
        { path: '/x402/weekend-price', price: cfg.weekendPricePrice, returns: 'weekend reference price per stock, band, source count, gap to Friday' },
        { path: '/x402/forecast', price: cfg.forecastPrice, returns: 'current Sunday-open forecast, its keccak256, and any on-chain locks' },
      ],
      note: 'Estimates built from public data; information, not advice.',
    });
  });
  app.get('/x402/weekend-price', async (_req, res) => {
    try { res.json(weekendPricePayload(await getState())); } catch (e) { res.status(503).json({ error: (e as Error).message }); }
  });
  app.get('/x402/forecast', async (_req, res) => {
    try { res.json(forecastPayload(await getState())); } catch (e) { res.status(503).json({ error: (e as Error).message }); }
  });
  return app;
}
