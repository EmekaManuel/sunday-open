# Sunday Open

The weekend price for Base's tokenized stocks, on chain, with predictions locked before Sunday night. Built for Base Stocks Maxxing Season, Programmable Stock Markets track.

## The problem

On Aave V4 on Base, the Equities Hub lets people borrow USDC against Coinbase tokenized stocks (AAPLc, NVDAc, TSLAc and others). Chainlink prices them with feeds that stop updating from **Friday 20:00 ET to Sunday 20:00 ET** and on market holidays. All weekend the tokens keep trading on Base DEXs and the underlying stocks keep trading as perps, but Aave values every loan at Friday's price. When the feed restarts, every loan is repriced in one block; those under a health factor of 1.0 become liquidatable together, and liquidators sell the seized stock into thin pools.

## What it does

1. **Weekend price, on chain.** While a feed is frozen, a publisher writes a weekend reference price per stock to `WeekendPrice` on Base every few minutes: the median of the live signals (Uniswap v4 and Aerodrome pool prices, and the Hyperliquid perp mark × token multiplier), the low/high band, the number of sources, and the gap to Friday's frozen Chainlink value (computed by the contract itself).
2. **Locked predictions.** Before the feed restarts, a hash of the forecast (which loans would be liquidated, repay and seized amounts, seized stock against measured DEX depth) is committed to `PredictionLedger`. After the restart the JSON is revealed, the contract checks the hash, and it is scored against what really happened.
3. **The guard.** `WeekendGuard` is what a lending app reads instead of Chainlink. On weekdays it passes Chainlink through. During a freeze it values collateral at the lower of Chainlink and the weekend price for new borrows and withdrawals only, and pauses new borrowing past a configured gap. **It never raises a price, and liquidations keep using Chainlink**, so it cannot cause a liquidation (fuzz-tested: `borrowPrice ≤ liquidationPrice`, 5,000 runs). Pushing a thin pool down on Saturday can at worst pause new borrowing for a weekend.
4. **Shadow book and backtest.** Every borrower in the Spoke with health factors recomputed at the weekend price, and the same engine replayed over the 8 weekends since the hub opened.

The website is a window onto these. There is no AI and no token; every number is arithmetic on chain data.

## What is live, what is on a fork, what is retroactive

| | Status |
|---|---|
| Shadow book, weekend price, reopening simulation, depth | **Live** reads of Base mainnet (web page, CLI, recorder) |
| `WeekendPrice`, `PredictionLedger` | Written, tested, rehearsed end to end on a Base fork. **Mainnet deployment pending** (addresses will be added below) |
| `WeekendGuard`, `DemoMarket` | Tested in Foundry; the demo market is a **fork/demo only** |
| Liquidation maths vs the real Spoke | **Checked on a fork**: within 0.1% on repay and seized amounts |
| Backtest of past weekends | **Retroactive**, rebuilt from archive reads; not locked predictions |
| Any scenario/slider output | **Hypothetical** |

## Results so far

Real, from this repository's data (details and caveats in the page's "The record" tab and `docs/SOURCES.md`):

- The book has 273 borrowers and about $7.5M of USDC borrowed (Nov 21, 2026). Measured 2% depth is about $2–4k per stock on Uniswap v4/Aerodrome, so any sizeable liquidation exceeds what pools can absorb without more than 2% impact.
- **Backtest of 8 weekends** (Sep 25 to Nov 15): 2 had real liquidations in the six hours after the reopen. One was matched (a $693 repay 27 seconds after the Oct 25 reopen) but that loan was already below 1.0 at Friday's price, so it does not show the weekend gap was predicted. One ($25, 4 hours after the Nov 8 reopen) was missed. No false alarms. The smallest single-stock drop that would have liquidated anyone fell from −23% on a $0.4M book to between −3.9% and −8.7% on a $5–7M book.
- No weekend so far has produced reopen liquidations *caused by* a weekend gap. The mechanism exists, the margin is thin, and the book is growing. The Thanksgiving weekend (Nov 28–30) is the first with locked predictions: see `docs/SUBMISSION.md` once filled in.

## How the weekend price is built

Median of the signals available per stock: the best qualifying Uniswap v4 pool, the best qualifying Aerodrome v2 pool (30-minute TWAP of recorded readings once history exists, otherwise spot, marked), and the Hyperliquid perp mark × multiplier. A pool qualifies only with fee under 1% and at least $500 absorbable at under 2% shortfall. Missing signals are omitted, never defaulted. One source means "low confidence" and the guard ignores it. Sources more than 1% apart are flagged.

**Trust assumption:** the publisher is Sunday Open. `WeekendPrice` enforces sanity (ordered band, forward time, feed actually stale) and computes the gap itself, but it cannot verify the signals. Consumers should treat it as a reference that can only make lending more cautious, which is how `WeekendGuard` uses it.

## Verify a prediction

1. Find the `Committed(weekendId, index, hash, committedAt)` event on `PredictionLedger`, emitted before the feed restarted.
2. After the restart, find `Revealed(weekendId, index, hash, json)`.
3. `keccak256(utf8(json))` equals the committed hash (the contract checks it too). The JSON is canonical (sorted keys, integers and strings only).
4. Score it: `node --experimental-strip-types src/cli.ts score <prediction.json>` compares against the Spoke's real `LiquidationCall` events.

## Using the guard in other lending apps

`WeekendGuard` is safe to use only where borrowing and liquidation can use different prices. A single-oracle market such as Morpho Blue can't use it directly; [docs/MORPHO.md](docs/MORPHO.md) explains why, what works today (a vault-level cap pause), and the smallest change that would make it safe.

## Contract addresses (Base mainnet)

Not deployed yet. They will be listed here with transaction hashes.

## Run it

```bash
npm install                       # viem
cp .env.example .env              # add BASE_RPC_URL (an archive-capable RPC for the backtest); keys stay in .env
node --experimental-strip-types src/server.ts      # page at http://localhost:3000
node --experimental-strip-types src/recorder.ts    # records every RECORDER_INTERVAL_MS (default 60s)
node --experimental-strip-types src/cli.ts simulate | margin | backtest | liquidations | predict
/opt/homebrew/bin/forge test      # contracts (use Foundry's forge; some machines have another `forge` on PATH)
node --experimental-strip-types tests/math.test.ts      # engine, incl. the Spoke's dust rules
node --experimental-strip-types tests/fork_liquidation.ts   # needs anvil and FORK_RPC_URL
node --experimental-strip-types tests/rehearsal.ts          # full simulated weekend on a fork
```

The publisher (`src/publisher.ts`) is a dry run unless `PUBLISHER_SEND=1`.

## Limits

- Information, not advice. Nothing here tells anyone to buy or sell.
- The simulation assumes liquidators take the loan's largest collateral and sell immediately; real behaviour differs. Impact beyond measured depth is reported as a ratio, not guessed.
- The backtest uses single-block spot prices, not TWAPs, and today's multiplier for historical perp marks.
- Anvil cannot run Base's B20 token precompile, so the fork tests stub the stock tokens: the Spoke and Hub maths are real, token movement is not tested.
