<div align="center">

<img src="docs/img/banner.png" alt="Sunday Open: the weekend price for Base's tokenized stocks, with a countdown to the Sunday-night reopen" width="100%" />

# Sunday Open

**The weekend price for Base's tokenized stocks, on chain, with predictions locked before Sunday night.**

[Live site](https://sunday-open.fly.dev) · [How it works](#how-it-works) · [What is real, and what is not](#what-is-real-and-what-is-not) · [Contracts on Base](#contract-addresses-base-mainnet) · Built for Base Stocks Maxxing Season, Programmable Stock Markets track

![Base](https://img.shields.io/badge/chain-Base-0052ff) ![Aave V4](https://img.shields.io/badge/reads-Aave%20V4%20MAG7%20Spoke-b6509e) ![Foundry](https://img.shields.io/badge/contract%20tests-32%20passing-brightgreen) ![x402](https://img.shields.io/badge/x402-tested%20on%20Base%20mainnet-blue)

</div>

**What it is.** Sunday Open shows what Aave V4's Equities Hub on Base can't see all weekend: where the tokenized stocks are really trading while their Chainlink feeds are frozen. It reads every real borrower, recomputes each health factor at the weekend price, predicts which loans would be liquidated when the feed restarts on Sunday night, and locks that forecast on Base before the answer is known.

**The problem.** On Aave V4 on Base, people borrow USDC against Coinbase tokenized stocks (AAPLc, NVDAc, TSLAc and others). Chainlink prices them with feeds that stop updating from **Friday 20:00 ET to Sunday 20:00 ET** and on market holidays. All weekend the tokens keep trading on Base DEXs and the stocks keep trading as perps, but Aave keeps valuing every loan at Friday's price. When the feed restarts, every loan is repriced in one block. The ones under a health factor of 1.0 become liquidatable together, and liquidators sell the seized stock into thin pools: about $2k to $4k of depth per stock, against about $7.5M borrowed.

**The idea: arithmetic on public data, and a guard that can only be more careful.** There is no AI and no token in this product. Every number is arithmetic on chain data or public market data, and the liquidation maths is the Aave V4 Spoke's own, checked against the real contract. On top of that sit four pieces:

1. **The weekend price, on chain.** While a feed is frozen, a publisher writes a reference price per stock to a `WeekendPrice` contract every few minutes: the median of the live signals, the band, the number of sources, and the gap to Friday's frozen Chainlink value (computed by the contract, not supplied).
2. **Locked predictions.** Before the feed restarts, a hash of the forecast goes to a `PredictionLedger` contract. After the restart the JSON is revealed, the contract checks the hash, and it is scored against what really happened. The chain shows the answer was not filled in afterwards.
3. **The guard.** `WeekendGuard` is what a lending app reads instead of Chainlink. It values collateral at the lower of Chainlink and the weekend price for **new borrows and withdrawals only**, and pauses new borrowing past a gap. It never raises a price, and liquidations keep using Chainlink, so it cannot cause one (fuzz-tested: `borrowPrice <= liquidationPrice` over 5,000 runs). Pushing a thin pool down on Saturday can at worst pause new borrowing for a weekend.
4. **The shadow book and the backtest.** Every borrower with the health factor at the weekend price, and the same engine replayed over every weekend since the hub opened.

The same shape fits any lender that has to price an asset whose oracle goes dark: [docs/MORPHO.md](docs/MORPHO.md) explains why a single-oracle market can't use the guard as it stands, what works today, and the smallest change that would make it safe.

**What went wrong first.** The first version of this repository ran almost entirely on made-up data: invented borrowers, hard-coded prices, a "$1.42M depth" figure and a gap number nobody could reproduce. It was rebuilt on real reads (positions from the Spoke, feeds from Chainlink, pools from Uniswap v4 and Aerodrome, perps from Hyperliquid), and the fake backtest and unverifiable labels were deleted. Then the fork test found a real bug: the engine was **4.9% off** on one loan because it did not know the Spoke's $1,000 dust rule (if repaying to target would leave under $1,000 of debt or collateral, the contract liquidates all of it). Most loans here are a few thousand dollars, so the rule applies often. After the fix, repay and seized amounts match the real contract within 0.1% ([`tests/fork_liquidation.ts`](tests/fork_liquidation.ts)).

**Try it.** Live: <https://sunday-open.fly.dev>
1. The page opens on the **countdown** to the Sunday 20:00 ET reopen and a **ticket**: either a prediction locked on Base, or "LIVE ESTIMATE, NOT LOCKED", with the hash the estimate would have if locked now. It never shows a lock that does not exist.
2. Read **The weekend** rail (Friday 20:00 to Sunday 20:00 ET, with the two lock times) and the **tape**: eight small charts of each stock's gap to Friday's frozen price since the freeze. Hover for time, price and source count. NVDAc is dashed because it has a single source.
3. Drag the **"what if the open gaps by"** slider, or press a preset. The borrower strip redraws: every borrower is a dot on the health-factor axis, and the ones that cross the red rule at 1.0 turn red. Click a dot to prepare the repay that would bring that loan back to 1.25 (you review and sign it yourself; the site never holds keys).
4. Open **The record** tab: locked predictions (empty until the contracts are deployed) and the eight past weekends replayed, labelled retroactive.
5. `GET /api/state`, `/api/history`, `/api/ledger` and `/api/backtest` return the same data as JSON.

**Base, concretely.**
- **Aave V4 on Base:** every borrower in the MAG7 Spoke, read at one pinned block, with the health factor checked against the Spoke's own `getUserAccountData` (worst relative error 1.5e-4).
- **Chainlink feeds:** read through the oracle the Spoke uses; the freeze was observed on Saturday 2026-11-21 at 01:00 UTC.
- **Real liquidations:** the Spoke's `LiquidationCall` event (47 so far, decoded from its source signature) is what the forecasts are scored against.
- **Contracts on Base:** `WeekendPrice`, `PredictionLedger` and `WeekendGuard`, small, non-upgradeable and tested with Foundry. **Deployed on Base mainnet on 2026-11-21** (addresses below), and rehearsed end to end on a fork.
- **Builder Codes (ERC-8021):** the publisher's transactions carry the Builder Code suffix, checked byte for byte against the `ox` reference encoder. A code is not registered yet.
- **x402:** two pay-per-request endpoints for trading agents, settled in USDC on Base through the x402 facilitator. Tested end to end on Base Sepolia and on Base mainnet (see below).

**Honest limits.**
- The contracts are deployed and **the publisher went live on 2026-11-21 at 10:37 UTC**: it posts the weekend price every five minutes while the feeds are frozen (first post: [`0x714245be3…`](https://basescan.org/tx/0x714245be3893679ddc5132b2e30dafc9317785889a161ac1d1d531a1929db978)), and commits a forecast at Saturday 12:00 ET and Sunday 18:00 ET. This weekend (Nov 21 to 23) is the first real run, so treat it as a rehearsal on mainnet; until the first commit lands, nothing is locked on chain and the page says so. NVDAc has one live source, so its on-chain price is low-confidence and the guard ignores it.
- **No weekend so far has produced reopen liquidations caused by a weekend gap.** In the eight-weekend backtest, two weekends had real liquidations in the six hours after the reopen. One was matched, but that loan was already below 1.0 at Friday's price, so it does not show the gap was predicted. One ($25, four hours after the reopen) was missed. The mechanism is real, the margin is thin and the book is growing.
- The weekend price is published by Sunday Open. The contract checks sanity (ordered band, forward time, feed actually stale) but cannot verify the signals. That is why the guard only uses it to be more cautious.
- The simulation assumes liquidators take the loan's largest collateral and sell at once. Real behaviour differs.
- Information, not advice. Nothing here tells anyone to buy or sell.

## What is in the product

- **The shadow book.** Every Spoke borrower with debt over $10, found by indexing the Spoke's events from its deploy block and re-reading balances on chain (multipliers change balances without transfers). Health factor at Friday's price and at the weekend price, side by side.
- **The weekend price.** Per stock, the median of the signals available: the best qualifying Uniswap v4 pool, the best qualifying Aerodrome pool (a 30-minute average of recorded readings once history exists, otherwise spot, and marked as such), and the Hyperliquid perp mark times the token multiplier. A pool qualifies only with a fee under 1% and at least $500 absorbable at under 2% shortfall. A signal that can't be read is left out, never filled in. One source means "low confidence", and the guard ignores it. Sources more than 1% apart are flagged.
- **The reopening simulation.** For every loan under 1.0, the Spoke's liquidation rules: repay just enough to reach the target health factor 1.24, the bonus and fee configured per stock, the $1,000 dust rule, and seizure capped at what the borrower holds. Seized stock is compared with measured pool depth: the Uniswap v4 quoter is asked what sales from $250 to $250,000 return, and depth is the USDC received when shortfall against spot (fees included) reaches 2%. Beyond measured depth the impact is reported as a ratio, not guessed.
- **Locked predictions.** The forecast is canonical JSON of integers and strings (sorted keys, no floats), hashed with keccak256. `src/prediction.ts` builds it and scores it against the real `LiquidationCall` events: hits, misses, false alarms and the error on repay and seized amounts.
- **Margin of safety.** The smallest single-stock drop that liquidates anyone, and the debt behind each move, per stock. The first number is often set by a very small loan, so the debt-at-risk columns matter more.
- **The recorder.** Every few minutes it writes the feeds, pools, perps, positions and a full state snapshot to SQLite. The weekend tape and the 30-minute averages are built from it.
- **x402 endpoints, a repay planner and a CLI.** See [Let an agent use it](#let-an-agent-use-it).

<table>
<tr>
<td colspan="2"><img src="docs/img/overview.png" alt="The page: countdown, ticket, weekend rail, per-stock gap tape and the borrower strip" /><br /><sub><b>The page.</b> The clock and the ticket first, then the weekend rail, each stock's gap since the freeze, and every borrower as a dot on the health-factor axis. A local run on 2026-11-21 during the first weekend freeze; all numbers are live reads.</sub></td>
</tr>
<tr>
<td colspan="2"><img src="docs/img/scenario.png" alt="The same page in a hypothetical scenario where every stock opens 10 percent lower: 22 loans cross the red rule" /><br /><sub><b>What if the open gaps by -10%.</b> The dots slide across the red rule at 1.0: 22 loans worth $70,682 would be liquidated. This is a hypothetical scenario, labelled as such on the page, not a prediction.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/img/record.png" alt="The record tab: locked predictions and past weekends replayed" /><br /><sub><b>The record.</b> Locked predictions (none yet, and the page says why) and the eight past weekends replayed against real liquidations, labelled retroactive.</sub></td>
<td width="50%"><img src="docs/img/margin.png" alt="Margin of safety per stock" /><br /><sub><b>Margin of safety.</b> The smallest drop that liquidates anyone and the debt at risk at 5%, 10% and 20%, per stock.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/img/pools.png" alt="Pools and measured depth" /><br /><sub><b>Pools and depth.</b> Every Uniswap v4 and Aerodrome pool with its measured 2% depth and whether it qualifies as a price signal.</sub></td>
<td width="50%"><img src="docs/img/how.png" alt="How it works tab" /><br /><sub><b>How it works.</b> The method in plain language, including what is not modelled.</sub></td>
</tr>
</table>

## How Base is used

| Piece | Base feature | Where |
|---|---|---|
| Borrowers, positions, health factors | Aave V4 MAG7 Spoke (`0x17905Db0…7B8D`) read at one pinned block through Multicall3 | [`src/readers/positions.ts`](src/readers/positions.ts) |
| Frozen price | Chainlink feeds behind the Spoke's oracle | [`src/readers/oracle.ts`](src/readers/oracle.ts) |
| Pool prices and depth | Uniswap v4 (StateView, Quoter) and Aerodrome v2 reserves | [`src/readers/dex.ts`](src/readers/dex.ts) |
| Real liquidations | Spoke `LiquidationCall` events | [`src/readers/liquidations.ts`](src/readers/liquidations.ts) |
| Weekend price | `WeekendPrice` contract: allowlisted publisher, reads the frozen Chainlink answer itself, rejects posts while the feed is fresh | [`contracts/src/WeekendPrice.sol`](contracts/src/WeekendPrice.sol) |
| Locked predictions | `PredictionLedger`: commit while the reference feed is stale, reveal after it updates, hash checked on chain | [`contracts/src/PredictionLedger.sol`](contracts/src/PredictionLedger.sol) |
| Safer borrowing | `WeekendGuard`: lower price for new borrows only, never for liquidation | [`contracts/src/WeekendGuard.sol`](contracts/src/WeekendGuard.sol) |
| Demo of the guard | `DemoMarket`, a tiny supply-and-borrow market used on a fork to show a Saturday borrow refused; **demo only** | [`contracts/src/DemoMarket.sol`](contracts/src/DemoMarket.sol) |
| Attribution | ERC-8021 Builder Code suffix on the publisher's transactions | [`src/repay.ts`](src/repay.ts), [`src/publisher.ts`](src/publisher.ts) |
| Pay per request | x402 over USDC on Base | [`src/x402.ts`](src/x402.ts) |

## Full walkthrough

**Live (no setup):** <https://sunday-open.fly.dev>

1. Open the page. See the countdown, the ticket and the freeze chip at the top.
2. Hover a stock's chart in the tape. See its gap, price and number of sources at that moment.
3. Open **Per stock & depth**. See each source's price, the measured pool depth and, when a scenario is active, seized stock against depth.
4. Press **All -10%** under the strip. See the dots cross the red rule and the headline say how many loans would be liquidated. The banner says it is hypothetical.
5. Click a red dot. See the exact repay that would restore it to 1.25, the calldata, and notes. Nothing is sent; you copy it or sign it in your own wallet.
6. Open **Book** for the table form of the strip, **Margin of safety** for the smallest drops, **The record** for locked predictions and the replayed weekends.

**Locally:**

```bash
npm install                       # viem, express, x402
cp .env.example .env              # add BASE_RPC_URL (an archive-capable RPC for the backtest); keys stay in .env
node --experimental-strip-types src/server.ts      # page at http://localhost:3000, state refreshed every 30 s
node --experimental-strip-types src/recorder.ts    # records every RECORDER_INTERVAL_MS (default 60 s)
```

Set `EMBED_WORKERS=1` to run the recorder and the publisher inside the server process so they share each state read (this is what the Fly deploy does).

**CLI:**

```bash
node --experimental-strip-types src/cli.ts read positions|oracle|dex|perps|tokens   # one reader, printed
node --experimental-strip-types src/cli.ts simulate [--gap -3.5 --ticker NVDAc]     # reopening simulation, optionally a hypothetical gap
node --experimental-strip-types src/cli.ts margin                                    # smallest drop per stock
node --experimental-strip-types src/cli.ts predict --label saturday-noon-et          # canonical JSON and its keccak256
node --experimental-strip-types src/cli.ts score data/prediction_20261130_*.json     # hits, misses, false alarms vs real liquidations
node --experimental-strip-types src/cli.ts liquidations                              # real LiquidationCall events
node --experimental-strip-types src/cli.ts backtest [--run]                          # the eight-weekend replay
```

## Let an agent use it

Everything the page shows is plain JSON over HTTP: `GET /api/state` (the whole book, prices, simulation and margin), `/api/history` (the weekend tape), `/api/ledger` (locked predictions and contract addresses), `/api/backtest`, and `/api/repay?borrower=0x…&target=1.25` (an unsigned repay plan). Read once a minute; the state refreshes in the background.

For trading agents there are two **pay-per-request endpoints over x402** (HTTP 402, USDC on Base), in [`src/x402.ts`](src/x402.ts):

| Endpoint | Price | Returns |
|---|---|---|
| `GET /x402/weekend-price` | $0.001 | The weekend reference price per stock: price, band, source count, gap to Friday, low-confidence flag |
| `GET /x402/forecast` | $0.005 | The current Sunday-open forecast, its keccak256, and any on-chain locks |
| `GET /x402` | free | An index of the above |

```bash
curl -i https://<host>/x402/weekend-price      # 402 with a PAYMENT-REQUIRED header: network, USDC amount, payee
X402_BASE_URL=http://localhost:3100 node --experimental-strip-types scripts/x402_buy.ts   # pays for one request to each, on Base Sepolia
```

They are **off unless `X402_PAY_TO` is set** (it is on, on Base mainnet, on the hosted app), and the buyer script refuses a mainnet network unless `X402_ALLOW_MAINNET=1`. On Base Sepolia, a buyer paid for one request to each endpoint and both settled on chain; the public test facilitator once rejected a settlement (a nonce clash on back-to-back requests) and the retry worked, so an agent client should retry. On Base mainnet (Coinbase's facilitator), one request to each endpoint settled for $0.006 in total: [`0xb6e403b2…`](https://basescan.org/tx/0xb6e403b2f25911ab012bdf2305ba45c346602482aa6b1e6adc743c741c04f4fb) and [`0x9c4f5a33…`](https://basescan.org/tx/0x9c4f5a33e8164ca5df43a506dc219f3026a8c40c0abb56244088b8186bec65dd). The hosted app does the same: a request to `https://sunday-open.fly.dev/x402/weekend-price` settled in [`0x4ebd193c7b…`](https://basescan.org/tx/0x4ebd193c7bb9a9ac4c83627d83c20b13a869749dfe08fcba8fb34b36b508c6b9). Self-payment is refused by the facilitator, so the payer and the payee must be different addresses. Both endpoints return estimates labelled as such. Information, not advice.

## How it works

```mermaid
flowchart LR
  S[Aave V4 MAG7 Spoke<br/>borrowers and balances] --> E[State builder]
  C[Chainlink feeds<br/>Friday's frozen price] --> E
  D[Uniswap v4 and Aerodrome<br/>spot and measured depth] --> E
  H[Hyperliquid perps x multiplier] --> E
  E --> W[Shadow prices and simulation]
  W --> P[Page and JSON API]
  W --> R[(Recorder: SQLite)]
  W --> B[Publisher]
  B -->|post every few minutes| WP[WeekendPrice]
  B -->|commit hash, then reveal| PL[PredictionLedger]
  WP --> G[WeekendGuard]
```

**The weekend price** is a median, so no single thin pool sets it:

```
signals    = [aerodrome pool (30-min average or spot), uniswap v4 pool (same), hyperliquid mark x multiplier]   # only those live and qualifying
weekend    = median(signals)           # one source = low confidence, ignored by the guard
gap        = weekend / friday - 1      # friday = the frozen Chainlink answer
```

**The liquidation maths** is the Spoke's own ([`LiquidationLogic.sol`](https://github.com/aave/aave-v4/blob/main/src/spoke/libraries/LiquidationLogic.sol)):

```
bonus      = interpolates from max (HF <= 0.90) down to max_min (HF -> 1.0), per reserve
repay      = D * (target - HF) / (target - bonus * CF)     # target HF 1.24, CF of the reserve seized
dust       = if the remaining debt or collateral would be < $1,000 and debt remains: liquidate all of it
seized     = repay * bonus, capped at what the borrower holds in that stock
```

**The guard** ([`WeekendGuard.sol`](contracts/src/WeekendGuard.sol)): `liquidationPrice = chainlink`, always. `borrowPrice = chainlink` on weekdays; while frozen, `min(chainlink, weekend)` if the weekend price is fresh (under 30 minutes) with at least two sources. `borrowPaused` is true at a 5% gap or more.

**Design rules**

- Read-only on mainnet for everything except the publisher's three transactions (post, commit, reveal). Nothing is sent without being shown first.
- Missing data stays missing. A source that can't be read is omitted, a stock without a feed price is skipped, and the page lists any source that failed.
- Anything simulated, replayed, retroactive, estimated or on a fork is labelled as such, on the page and here.
- The publisher key is a hot key that only signs `post`, `commit` and `reveal` and holds a few cents of ETH. It can be rotated with `WeekendPrice.transferPublisher`.

```
src/
  server.ts            Page, JSON API, x402 mount; optionally runs the recorder and publisher in-process
  state.ts             One consistent read of everything: feeds, pools, perps, positions, simulation
  readers/             Spoke positions and event index, Chainlink, Uniswap v4 and Aerodrome, Hyperliquid, Coinbase API, liquidations
  engine/              Shadow prices, reopening simulation, margin of safety, 30-minute averages
  math.ts              Health factor, bonus, repay and the Spoke's dust rules
  prediction.ts        Canonical forecast, keccak256, scorer
  publisher.ts         Posts weekend prices, commits and reveals forecasts (a dry run unless PUBLISHER_SEND=1)
  recorder.ts, db.ts   SQLite recorder
  backtest/            Retroactive replay of past weekends
  x402.ts, repay.ts    Pay-per-request endpoints; the repay plan and the Builder Code suffix
  bot/                 An earlier Telegram alert and keeper demo; dropped from the product and unused
contracts/
  src/                 WeekendPrice, PredictionLedger, WeekendGuard, DemoMarket (fork only), plus test-only mocks
  test/, script/       Foundry tests and the deploy script
public/index.html      The page (vanilla JS, no framework)
tests/                 Engine, prediction, repay and builder code, fork liquidation, full rehearsal
scripts/               The x402 buyer
docs/                  SOURCES.md (what is confirmed and how), MORPHO.md, DEPLOY.md, SUBMISSION.md, img/
seed/                  Saved borrower and pool indexes for a fast first boot
```

## What is real, and what is not

**Built and tested**

- The readers and the engine, live against Base mainnet: borrowers, health factors, feeds, pools, depth, perps, and the reopening simulation. Health factors match the Spoke's own to 1.5e-4.
- The engine against the real Spoke on a fork: a -3% move on all stocks made three borrowers liquidatable; liquidating them through the real contract gave repay and seized amounts within 0.1% (`tests/fork_liquidation.ts`).
- The three contracts in Foundry (32 tests, including the guard invariant fuzzed over 5,000 runs), and a full simulated weekend on a mainnet fork: deploy, post prices, commit, a reveal that fails while the feed is frozen, then succeeds after a mock reopen with a matching hash (`tests/rehearsal.ts`).
- The recorder, the weekend tape and the page, deployed on Fly with a persistent volume.
- The retroactive backtest of the eight weekends since the hub opened.
- The Builder Code encoding against the `ox` reference, and the x402 endpoints on Base Sepolia.

**Not built, or not what it might sound like**

- **No locked prediction exists yet** until the first commit at Saturday 12:00 ET (Nov 21). This weekend is a live rehearsal; the Thanksgiving weekend (Nov 28 to 30) is the one planned for the writeup.
- **The contract source is verified on [Sourcify](https://sourcify.dev) (exact match for all three), not on Basescan:** Etherscan's free API tier does not cover Base. The code is in this repository.
- **The backtest is retroactive**, uses single-block spot prices instead of 30-minute averages, and uses today's token multiplier for historical perp marks.
- **The Fly app is a live read.** The weekend tape on it only has history from its first boot.
- **The demo market is a fork demo.** It is not audited and is not for real funds.
- **A Morpho Blue market can't use the guard as it stands**, and the keeper that would pause borrowing through vault caps is not built ([docs/MORPHO.md](docs/MORPHO.md)).
- **x402 on the hosted app** takes real USDC on Base mainnet at $0.001 and $0.005 a request, paid to the publisher address, and returns estimates labelled as such.
- **Holiday behaviour** (Thanksgiving, Nov 26) has not been observed yet.

## Tests and verification

```bash
/opt/homebrew/bin/forge test                          # contracts (32 tests; use Foundry's forge, some machines have another `forge` on PATH)
node --experimental-strip-types tests/math.test.ts    # engine, including the Spoke's dust rules
node --experimental-strip-types tests/prediction.test.ts   # canonical JSON, keccak256, scorer, event decoder, 30-minute averages
node --experimental-strip-types tests/repay.test.ts        # repay plan and the Builder Code suffix against ox
node --experimental-strip-types tests/spoke_equality.test.ts   # needs RPC: our health factor vs the Spoke's, every borrower, one block
node --experimental-strip-types tests/fork_liquidation.ts      # needs anvil and FORK_RPC_URL: predicted vs real liquidations
node --experimental-strip-types tests/rehearsal.ts             # needs anvil and FORK_RPC_URL: a full simulated weekend
```

Anvil cannot run Base's B20 token precompile, so the fork tests stub the stock tokens: the Spoke and Hub maths are real, the movement of the stock token is not tested. [docs/SOURCES.md](docs/SOURCES.md) lists every address, formula and external source, with how each was confirmed and what is still unconfirmed.

## Contract addresses (Base mainnet)

Deployed on 2026-11-21 from the publisher address `0x77b38588679a4bfA6DBC26bC81bD7ffD522A1516` (a hot key that only signs `post`, `commit` and `reveal`):

| Contract | Address | Deploy transaction |
|---|---|---|
| `WeekendPrice` | [`0x067e…3Fc9`](https://basescan.org/address/0x067e14720F9d702ad79c12EA93481390C5783Fc9) | [`0x32e62319…`](https://basescan.org/tx/0x32e623197de0bb9469b46a4f5b937069306b7a42034adc8fd406f9998b58e519) |
| `PredictionLedger` | [`0x6347…41f7`](https://basescan.org/address/0x6347416590C2F1634e2F60616911514fA1f541f7) | [`0x047e6dff…`](https://basescan.org/tx/0x047e6dff5269f69af3d874409ab65fd555563f9fe5622d072655b9a51fd8f111) |
| `WeekendGuard` | [`0x4783…BF83`](https://basescan.org/address/0x47836d9C5650c130b578F1b731E34640069dBF83) | [`0x87d4c933…`](https://basescan.org/tx/0x87d4c933e6412a1d80e5bd9524b03bc74ae97d2a9bedb58ea2693e46aa1a6bc4) |

Settings: staleness 6 hours on `WeekendPrice` and `PredictionLedger` (the ledger's reference feed is the NVDAc feed); the guard needs a weekend price under 30 minutes old with at least 2 sources and pauses borrowing at a 5% gap. I read the constructor values back from the chain after deploying (publisher, staleness, reference feed, guard wiring). `DemoMarket` is not deployed. How to verify a prediction:

1. Find `Committed(weekendId, index, hash, committedAt)` on `PredictionLedger`, emitted before the feed restarted.
2. After the restart, find `Revealed(weekendId, index, hash, json)`.
3. `keccak256(utf8(json))` equals the committed hash (the contract checks it too). Then `cli score` compares it with the Spoke's real liquidations.

## Deploy

One container serves the page, the API, the recorder and the publisher ([`Dockerfile`](Dockerfile), [`fly.toml`](fly.toml)). Steps for Fly.io, the secrets, and the mainnet contract deploy are in [docs/DEPLOY.md](docs/DEPLOY.md).

## What's next

- **Locked predictions on this weekend and on Thanksgiving weekend,** revealed and scored whatever they show.
- **Verified source on Basescan,** if a plan that covers Base is available.
- **The weekend before the weekend:** log what the feed does on Thursday Nov 26 (holiday) and Friday Nov 27 (early close).
- **A guard-aware allocator** for Morpho vaults, and the borrow-side oracle hook described in [docs/MORPHO.md](docs/MORPHO.md).
- **The expansion tokens** proposed in the Nov 19 Aave ARFC: the gap at which their proposed collateral factors would leave bad debt.
- **24/7 feeds,** when Chainlink ships them, which would remove the blind spot at its source.

## Hackathon entry

**Built for Base Stocks Maxxing Season, Programmable Stock Markets track.** The first commit is dated 2026-11-20. Main libraries: viem, Express, the x402 packages, Foundry, SQLite (`node:sqlite`). The code was written with Claude Code (Anthropic) under the author's direction. The application form's conditions say the season ends December 5, 2026, 11:59pm EST; the Official Rules are linked from base.org/stocksmaxxing.

Sunday Open is read-only information. It does not enable trading, holds no user funds, and never asks for a key.
