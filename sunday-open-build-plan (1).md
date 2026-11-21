# Sunday Open: build plan for Claude Code

Fill in the one bracket below, then paste everything under the line into Claude Code in an empty repo. It is written as instructions to Claude Code; the dates and stop points are for both of you.

*Revised Nov 21: the product is now the weekend price on chain, predictions locked on chain, and a guard contract other lending apps plug in. The website is a window onto those, not the product. Telegram bot and gap cover dropped; x402 endpoint is the stretch.*

---

I'm building a product for Base's Stocks Maxxing Season (base.org/stocksmaxxing), Programmable Stock Markets track. Submissions are due **December 5, 2026**; confirm the exact cutoff time in the Official Rules linked from that page and tell me. I'm in Lagos (WAT, UTC+1). Team and skills: [who is building, and what each person writes: Solidity, TypeScript, Python, design].

Work with me as an engineering partner. Disagree when I'm wrong, ask before anything expensive to reverse, and tell me when we're behind and what to cut.

## The problem

Aave V4 on Base has an Equities Hub where people borrow USDC against Coinbase tokenized stocks (AAPLc, NVDAc, TSLAc and others). The stocks are priced by Chainlink feeds that stop updating from **Friday 20:00 ET to Sunday 20:00 ET** and on US market holidays. All weekend the tokens keep trading on Base DEXs and the underlying stocks keep trading as perps elsewhere, but Aave keeps valuing every loan at Friday's price. When the feed restarts on Sunday night, every position that went bad over the weekend is repriced in one block. The ones under a health factor of 1.0 become liquidatable at the same moment, and liquidators sell the seized stock into thin DEX pools.

## The product

Sunday Open gives Base the weekend price that its tokenized stocks don't have, puts it on chain, and proves its forecasts before Sunday night. It has four parts. The website is only a window onto them.

1. **The weekend price, on chain.** During the freeze, a publisher writes a weekend reference price for each stock to a contract on Base every few minutes. Each update carries:
   - the median of the available weekend signals and the spread between them
   - the number of sources used
   - Friday's frozen feed value and the gap between the two

   Any contract can read it.
2. **Locked predictions.** Before the feed restarts, Sunday Open writes a hash of its forecast to Base: which Aave positions would be liquidated at Sunday open, and how much of each stock liquidators would have to sell against the DEX depth available. After the restart it reveals the forecast and scores it against what actually happened. Nobody has to trust us; the chain shows we didn't fill in the answers afterwards.
3. **The guard.** A small contract a lending app uses instead of reading Chainlink directly. On weekdays it passes the Chainlink price through. During the freeze, if the weekend price is below Friday's, it values collateral at the lower price for new borrows and withdrawals, and pauses new borrowing once the gap passes a set limit. **It can only make lending more cautious: it never raises a price, and liquidations keep using the Chainlink price.** That is the answer to "what if someone pushes a thin pool down on Saturday": the worst they can do is pause borrowing for a weekend, at a cost to themselves.
   A small demo lending market uses the guard, so the demo can show a Saturday borrow against NVDAc being refused while Aave would have allowed it.
4. **The shadow book and backtest.** Every real borrower in the Equities Hub, with their health factor recomputed at the weekend price. The same engine is replayed against every weekend since the hub opened on September 25, 2026, comparing predicted with actual liquidations.

**Stretch:** a pay-per-request x402 endpoint (USDC micropayments on Base) serving the weekend price and the liquidation forecast to trading agents.

There is no AI in this product, and none should be added. Every number is arithmetic on chain data. There is no token, and none should be suggested.

Who it's for, in order:
- lending apps and risk teams that list these tokens (they plug in the guard and read the feed)
- borrowers in the Equities Hub
- USDC suppliers to the hub, who carry the bad-debt risk

## What I've gathered, and how to treat it

All of this postdates your training data and comes from news coverage, Aave governance posts and docs. Treat it as leads. Confirm each item against primary sources (Aave docs, the Aave Address Book, Aave governance, Chainlink docs, Base docs) and with read-only calls to Base mainnet before anything depends on it. Record every confirmed address, ABI fragment, parameter and formula in `docs/SOURCES.md` with the URL or call that confirmed it. **Never guess an address or ABI. If you can't confirm something, stop and tell me.**

**Tokens**
- Coinbase tokenized stocks are B20 tokens (an ERC-20 extension). They are precompiles with no bytecode, so there's no per-token contract page on Basescan.
- Identify tokens by address, never by ticker, because metadata is mutable.
- Base's public Tokenized Stocks API (read-only, no key) lists each token's address, symbol, decimals, ISIN, `nav_price`, `nav_price_updated_at` and current `multiplier`. Find its exact URL via docs.base.org/specifications/b20/tokenized-stocks-on-base.
- Dividends raise the multiplier rather than paying cash. The multiplier is WAD-scaled (1e18).
  - Helpers on the token: `uiMultiplier()`, `balanceOfUI()`, `toUIAmount()`, `fromUIAmount()`.
  - Multiplier changes emit `MultiplierUpdated`; scheduled ones go through `updateUIMultiplier` (ERC-8056).

**Price feeds**
- The Chainlink feeds for these tokens report *underlying share price × multiplier* (total-return value).
- While open, they update on a 0.5% deviation or a 24-hour heartbeat.
- They are frozen Friday 20:00 ET to Sunday 20:00 ET and on holidays. When frozen, `latestRoundData()` still returns the last value; only `updatedAt` stops advancing.
- Feeds also freeze during corporate actions while Coinbase's oracle registry pause flag is set.
- **Read the feed address the Spoke actually uses from the Spoke/oracle contract, not from docs.**
- USDC is priced via Chainlink USDC/USD through a cap adapter at 1.04.

**Aave V4 Equities Hub**
- Aave V4 uses Hubs (liquidity and accounting) and Spokes (positions, health factor, liquidations). The Base deployment has an "Equities Hub" with a "Mag-7 Spoke". Positions are per Spoke.
- Deployed addresses: the Aave Address Book (github.com/bgd-labs/aave-address-book), under V4 / Base. Contract source: github.com/aave/aave-v4.
- AaveKit GraphQL API: https://api.v4.aave.com/graphql (also a playground). TypeScript client: `@aave/client` 4.x. It fetches positions per user address, so it doesn't enumerate borrowers; for that, index the Spoke's supply and borrow events from its deployment block.
- Health factor = Σ(collateral value × collateral factor) / total debt value. In V4 the collateral factor is both the borrow limit and the liquidation threshold.
- Launch parameters per LlamaRisk's ARFC (governance.aave.com/t/arfc-deploy-aave-v4-on-base/25427). **Verify every value on chain.** An expansion ARFC posted Nov 19 (governance.aave.com/t/arfc-expand-coinbase-tokenized-equities-on-base/26441) proposes adding NFLXc, ORCLc, PLTRc, AMDc, NOWc and MSTRc, so handle the reserve list dynamically.
  - Collateral factors: AAPLc 78%, AMZNc 73%, GOOGLc 76%, METAc 65%, MSFTc 79%, NVDAc 70%, TSLAc 65%.
  - Max liquidation bonus 5.5%; liquidation bonus factor 90%; health factor for max bonus 0.90.
  - Target health factor 1.24: a liquidation repays only enough debt to bring the position back to 1.24.
  - Liquidation fee 10%. USDC draw cap 21M.
  - Positions can be liquidated during the weekend, against the frozen price.
- Take the V4 liquidation maths (variable bonus, target-HF repay amount) from the contract source, not from these notes.

**Weekend price sources**
- Aerodrome carries most tokenized-stock DEX volume on Base (reported at 76–98%); Uniswap v4 is second. Find the stock/USDC pools by reading the factories, not by trusting third-party lists.
- LlamaRisk measured roughly $0.27M (TSLAc) to $1.08M (NVDAc) sellable into USDC within 2% price impact. The liquidation simulation must respect that depth.
- Perps on the underlying names trade on Hyperliquid, among others. If Hyperliquid lists them, its public info API is a second weekend signal. Perp prices are per share: multiply by the token's multiplier before comparing.

**Base tooling**
- **Builder Codes** (see the Base docs) attribute onchain activity to an app. Every transaction we send (publisher updates, prediction commits and reveals, demo market actions) carries our Builder Code. Confirm the exact mechanism from the docs.
- **x402**, for the stretch: Coinbase's HTTP-402 pay-per-request standard using USDC on Base. Confirm the current SDK from Coinbase's docs.

## Key dates (all times WAT)

| Event | When |
|---|---|
| Feed freezes | Sat Nov 21 02:00 → Mon Nov 23 02:00 |
| US Thanksgiving: markets closed | Thu Nov 26 (log what the feed does; don't assume) |
| US early close (13:00 ET) | Fri Nov 27 |
| Feed freezes; the live demo weekend | Sat Nov 28 02:00 → Mon Nov 30 02:00 |
| Submission | Dec 5 (confirm the cutoff time) |

The publisher and the prediction contract must be on mainnet, tested, by **Wed Nov 25**, so the Thanksgiving weekend is the first one with locked predictions. From then until Monday Nov 30, only bug fixes.

## Build order

Stop at the end of each stage. Show me what works, what you verified and how, and what you couldn't verify.

### Stage 0: Sources and kill check (Nov 20–21)
- Confirm the Equities Hub and Mag-7 Spoke addresses, the reserve list, each reserve's token address, oracle address and collateral factor, and the Spoke's liquidation parameters. Write `docs/SOURCES.md`.
- **Kill check; report to me before going further:**
  1. Total USDC currently borrowed in the hub, and the number of distinct borrowers.
  2. Whether Aave, LlamaRisk, Chaos Labs or anyone else already publishes a weekend price or weekend health view for this market. Check the governance forum, Aave Pro and the risk providers' dashboards.
- **RPC.** I'll give you endpoints in `.env`: Coinbase Developer Platform or Alchemy free for live reads, and an archive endpoint with wide `eth_getLogs` ranges (Blockmachine or a paid Alchemy tier) for backfills. Test each endpoint's real `eth_getLogs` range limit and write it down. Never ask me to paste a key into chat.
- Get our Builder Code and record how to attach it.

### Stage 1: Readers and recorder (Nov 21–22)
TypeScript, viem, SQLite. One module per source, each with a CLI that prints what it read:
- `positions`: index the Spoke's events from deployment to now, build the set of borrowers, and read each position's collateral (per token, raw and UI units), debt and on-chain health factor. Re-read balances rather than trusting event deltas, because multipliers change balances without transfers.
- `oracle`: current answer and `updatedAt` for each reserve's feed, plus round history via `getRoundData`.
- `dex`: spot price and a 30-minute TWAP per stock/USDC pool on Aerodrome and Uniswap v4, plus the USDC receivable selling into each pool within 2% impact. Compute it from pool state or a quoter call, not an estimate.
- `perps`: Hyperliquid mark price per underlying, if listed.
- `tokens`: the Tokenized Stocks API, for multiplier and NAV.
- `recorder`: runs all of the above every minute into SQLite.

**If the recorder isn't running before 02:00 WAT Saturday Nov 21, start it as soon as possible**, even rough, so we have a real frozen weekend to build against.

**Checkpoint:** a terminal table of every real borrower with collateral, debt, on-chain HF and Friday price, plus a running recorder.

### Stage 2: The engine (Nov 23)
- **Weekend price** per token: the median of available signals (Aerodrome TWAP, Uniswap v4 TWAP, perp mark × multiplier), with a spread band. Flag any token where sources disagree by more than 1%. Never let a single thin pool set the price alone. If fewer than two sources are live, mark the price as low-confidence.
- **Shadow HF** per position, using the same formula as the Spoke.
  - *Required test:* with prices set to the frozen feed values, our HF must equal the Spoke's on-chain HF for every position, to the contract's precision. If it doesn't, stop and find out why before building on top.
- **Sunday-open simulation.** Assume the feed reopens at the weekend price, or at a gap the user dials in.
  - For every position under 1.0, compute the V4 liquidation exactly as the contract would (repay to target HF, variable bonus, fee) and the stock seized.
  - Aggregate seized stock per token and compare it with the 2% depth.
  - Run one second-round pass: apply the price impact of that selling and re-check which further positions fall under 1.0.
  - Label the output as an estimate and state its assumptions.
- **Prediction format.** Define the forecast as canonical JSON: weekend ID, the time it was made, the prices used, the positions predicted liquidatable with expected repay and seized amounts, and the per-token seized-vs-depth figures. Hash it with keccak256 over the canonical bytes. Write a scorer that, given the JSON and the actual liquidation events after reopen, produces hits, misses, false alarms and the error on seized amounts.
- **Required test on a Base mainnet fork (Anvil):** set a position up, move the oracle, trigger a real liquidation through the Spoke, and check our predicted repay and seized amounts against what the contract did.

**Checkpoint:** a CLI that prints "at Sunday open, N positions worth $X would be liquidatable; liquidators would need to sell $Y of NVDAc into $Z of 2% depth," and writes the prediction JSON with its hash.

### Stage 3: The two weekend contracts (Nov 24)
Foundry. Small, non-upgradeable, no admin powers beyond what's listed, fully tested.
- **`WeekendPrice`.** An allowlisted publisher posts, per token: median price, low/high band, number of sources, Friday feed value, gap in bps, timestamp. Anyone reads `latest(token)` and `isFresh(token, maxAge)`. It only accepts posts while the token's Chainlink feed is stale beyond a threshold, and rejects timestamps that go backwards. State the trust assumption plainly: the publisher is us, and the README says so.
- **`PredictionLedger`.** `commit(weekendId, hash)` before the feed reopens (reject commits once the feed has a fresh round for that weekend); `reveal(weekendId, json)` afterwards, which checks the hash and emits the result. Events carry everything needed to verify the commit independently.
- A **publisher service** that posts `WeekendPrice` updates every 5 minutes during a freeze (or sooner on a 0.25% move), commits predictions at Saturday 12:00 ET and Sunday 18:00 ET, and reveals and scores after reopen. Every transaction carries our Builder Code.
- Deploy to a fork first and run a full simulated weekend. Then **show me the mainnet deployment transactions and their cost, and deploy only after my go-ahead.**

**Checkpoint:** both contracts verified on Basescan, and one rehearsal weekend run end to end on a fork.

### Stage 4: The screen (Nov 25)
The screen tells the story of the weekend. It is not a table tour. Read-only; no wallet needed to look.
- **First view:**
  - the clock to Sunday 20:00 ET (or "feed live")
  - the current locked prediction, shown as a ticket: "Prediction #9 · locked Sat 12:00 ET · tx 0x…", with its headline ("3 loans worth $412,000 liquidatable at Sunday open")
  - each stock's Friday price against its weekend price, with the gap
- **One click down, as evidence:**
  - the shadow book (one row per position, sorted by distance to liquidation, a single red rule at 1.0)
  - seized stock against 2% depth per token
  - a gap slider with real historical gaps as presets, labelled as replays
- **The record:** every past weekend's prediction, its on-chain commit, and its score.

Deploy to a public URL. The recorder and publisher run somewhere that won't sleep (NodeOps credits, Fly.io or a small VPS), not on a laptop. **Code freeze Wed Nov 25.**

### Stage 5: Thanksgiving live run (Nov 26–30)
- Log what the feed does on Thursday Nov 26 and Friday Nov 27.
- The publisher posts weekend prices through the freeze and commits predictions on schedule.
- After 02:00 WAT Monday Nov 30, record liquidations in the first six hours, reveal, score, and publish the result whatever it shows.
- Screen-record the clock reaching zero and the reveal, for the video. Draft short build-in-public posts (Friday close, Saturday prediction locked, Sunday-night result) for me to post on X and Farcaster.

### Stage 6: Backtest (Dec 1)
For every weekend and holiday freeze since September 25, 2026:
1. Reconstruct the book at the freeze block.
2. Run the engine on recorded or reconstructed DEX prices at Saturday 12:00 ET and Sunday 18:00 ET.
3. Score the result against actual liquidations after reopen.

These are retroactive and must be labelled differently from the locked live predictions. Report results plainly, including if every weekend was quiet. In that case, report the smallest gap per token that would have caused liquidations, and for the expansion tokens, the gap at which their proposed collateral factors would leave bad debt.

Also load daily Friday-close-to-Monday-open gaps for each underlying from a free historical source, for the slider presets.

### Stage 7: The guard and the demo market (Dec 1–3)
- **`WeekendGuard`.**
  - Exposes `liquidationPrice(token)`: always the Chainlink value, unchanged.
  - Exposes `borrowPrice(token)`: the Chainlink value on weekdays. During a freeze, it's the lower of Chainlink and `WeekendPrice` (only if `WeekendPrice` is fresh and has at least two sources).
  - Exposes `borrowPaused(token)`: true when the gap passes a configured limit.
  - **Invariant, fuzz-tested:** `borrowPrice ≤ liquidationPrice`, always. The guard can never cause a liquidation or raise a price.
- **Demo lending market.** Minimal: supply a stock token, borrow USDC. It uses `borrowPrice` and `borrowPaused` for borrows and withdrawals, and `liquidationPrice` for liquidations.
  - Foundry tests cover a weekend where a borrow is refused and a weekday where it goes through.
  - Run it on a fork, labelled as such. Deploy to mainnet with tiny amounts only if I approve.
- **Write-up for integrators:** why a single-price market (e.g. a Morpho Blue market, whose one oracle price drives both borrowing and liquidation) can't use the guard safely as-is, and what hook it would need. That's the honest "next step".
- **Draft a reply for the Aave governance thread on the expansion ARFC,** with the backtest findings and the gap analysis for the new tokens. Plain, data-first, no promotion. I review and post it myself.

**Checkpoint:** the demo shows the same Saturday borrow refused by the guarded market and allowed on Aave.

### Stage 8: Stretch, only if everything above is solid (Dec 3)
An x402 endpoint serving the latest weekend price and the current forecast for a fraction of a cent per request, with payments in USDC on Base. Show me one real paid request end to end. If it's not working by the end of Dec 3, drop it.

### Stage 9: Submission (Dec 4; submit early on Dec 5)
- **README:**
  - what it does, for whom, and a worked example with real numbers from the Thanksgiving weekend
  - contract addresses, and how anyone can verify a prediction commit
  - how the weekend price is built, the publisher trust assumption, and why the guard can't be used to liquidate anyone
  - what's live, what's on a fork, what's retroactive
  - how to run it
- **A 60–90 second video script** that tells one weekend: Friday close, the gap opening on Saturday, the prediction locked on chain, the guarded market refusing a borrow, Sunday night, the reveal and score.
- **A short written submission:** track, problem, what's on chain, results, and what's next (the Morpho hook, the expansion tokens, 24/7 feeds when Chainlink ships them).

## Ground rules
- Never send a mainnet transaction, deploy a contract or spend funds without showing me the call and its cost and getting my go-ahead. Never ask me to paste a private key; use a keystore or my wallet.
- Contracts stay small, non-upgradeable and tested with Foundry, including fuzz tests of the guard invariant.
- Anything simulated, replayed, retroactive, estimated or on a fork is labelled as such in the UI and the README. Submitting less that is real beats more that is fake.
- Show borrower addresses as they are on chain; attach no names or guesses about identity.
- This is information, not advice. The page says so once, plainly, and never tells anyone to buy or sell.
- Don't propose a token.
- If we fall behind, cut in this order: the x402 endpoint, the demo market on mainnet (keep the fork version), the gap slider, the second-round liquidation pass. The weekend price on chain, the locked predictions, the shadow book and the backtest are the product.

## Voice and look
- **Name:** Sunday Open. It's the moment the product is about, and the phrase traders already use for the Sunday evening restart.
- **Copy:** plain language with numbers in place of adjectives, e.g. "NVDAc is 6% below Friday's price; new borrowing paused until Sunday open." Avoid phrases like "proactive risk management".
- **Look:** a risk desk on a Saturday, not a crypto dashboard. The clock and the locked prediction ticket are the central objects.
  - Dense, legible tables with tabular figures, one level down.
  - Colour means something (red only for under 1.0) or isn't used.
  - No purple gradients, glass cards or hero illustrations.
- Before building the screen, show me two quick layout options.

Start with Stage 0.
