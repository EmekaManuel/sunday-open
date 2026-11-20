# Sunday Open: build plan for Claude Code

Fill in the one bracket below, then paste everything under the line into Claude Code in an empty repo. It is written as instructions to Claude Code; the dates and stop points are for both of you.

---

I'm building a product for Base's Stocks Maxxing Season (base.org/stocksmaxxing), Programmable Stock Markets track. Submissions are due **December 5, 2026**; confirm the exact cutoff time in the Official Rules linked from that page and tell me. I'm in Lagos (WAT, UTC+1). Team and skills: [who is building, and what each person writes: Solidity, TypeScript, Python, design].

Work with me as an engineering partner. Disagree when I'm wrong, ask before anything expensive to reverse, and tell me when we're behind and what to cut.

## The product

Aave V4 on Base has an Equities Hub where people borrow USDC against Coinbase tokenized stocks (AAPLc, NVDAc, TSLAc and others). The stocks are priced by Chainlink feeds that stop updating from **Friday 20:00 ET to Sunday 20:00 ET** and on US market holidays. All weekend the tokens keep trading on Base DEXs and the underlying stocks keep trading as perps elsewhere, but Aave keeps valuing every loan at Friday's price. When the feed restarts on Sunday night, every position that went bad over the weekend is repriced in one block, and the ones under a health factor of 1.0 become liquidatable at the same moment, with liquidators selling the seized stock into thin DEX pools.

Sunday Open shows that moment before it happens.

1. **The shadow book.** Every real borrower in the Equities Hub, with their health factor recomputed at the live weekend price instead of Friday's frozen one. Sorted by how close each is to liquidation.
2. **The Sunday-open simulation.** If the feed reopened at the weekend price, which positions get liquidated, how much of each stock liquidators seize, and whether the DEX pools can absorb that selling.
3. **The borrower's warning.** A borrower subscribes their address and gets a Telegram message on Saturday ("your NVDAc loan would be liquidated at Sunday open; repaying 1,400 USDC brings you back to 1.25") with a prepared transaction they sign.
4. **Backtest.** The same engine replayed against every weekend since the hub opened on September 25, 2026: what the shadow book predicted on Saturday, and what actually got liquidated after Sunday 20:00 ET.
5. **Stretch, fork only:** an opt-in keeper that deleverages a position automatically if the weekend price crosses a line the borrower set.

There is no AI in this product, and none should be added. Every number is arithmetic on chain data.

Who it's for, in order: borrowers in the Equities Hub (they lose a 5.5% liquidation bonus and more if they're caught); USDC suppliers to the hub (they carry the bad-debt risk); and the risk teams and protocols that list these tokens.

## What I've gathered, and how to treat it

All of this postdates your training data and comes from news coverage, Aave governance posts and docs. Treat it as leads. Confirm each item against primary sources (Aave docs, the Aave Address Book, Aave governance, Chainlink docs, Base docs) and with read-only calls to Base mainnet before anything depends on it. Record every confirmed address, ABI fragment, parameter and formula in `docs/SOURCES.md` with the URL or call that confirmed it. **Never guess an address or ABI. If you can't confirm something, stop and tell me.**

**Tokens**
- Coinbase tokenized stocks are B20 tokens (an ERC-20 extension). The tokens are precompiles with no bytecode, so there's no per-token contract page on Basescan.
- Identify tokens by address, never by ticker, because metadata is mutable.
- Base's public Tokenized Stocks API (read-only, no key) lists each token's address, symbol, decimals, ISIN, `nav_price`, `nav_price_updated_at` and current `multiplier`. Find its exact URL via docs.base.org/specifications/b20/tokenized-stocks-on-base.
- Dividends raise the multiplier rather than paying cash. The multiplier is WAD-scaled (1e18). Helpers on the token: `uiMultiplier()`, `balanceOfUI()`, `toUIAmount()`, `fromUIAmount()`. Multiplier changes emit `MultiplierUpdated`; scheduled ones go through `updateUIMultiplier` (ERC-8056).

**Price feeds**
- The Chainlink feeds for these tokens report *underlying share price × multiplier* (total-return value). They update on a 0.5% deviation or a 24-hour heartbeat while open, and are frozen Friday 20:00 ET to Sunday 20:00 ET and on holidays. When frozen, `latestRoundData()` still returns the last value; only `updatedAt` stops advancing.
- Feeds also freeze during corporate actions while Coinbase's oracle registry pause flag is set.
- **Read the feed address the Spoke actually uses from the Spoke/oracle contract, not from docs.**
- USDC is priced via Chainlink USDC/USD through a cap adapter at 1.04.

**Aave V4 Equities Hub**
- Aave V4 uses Hubs (liquidity and accounting) and Spokes (positions, health factor, liquidations). The Base deployment has an "Equities Hub" with a "Mag-7 Spoke". Positions are per Spoke.
- Deployed addresses: the Aave Address Book (github.com/bgd-labs/aave-address-book), under V4 / Base. The contracts are in github.com/aave/aave-v4.
- AaveKit GraphQL API: https://api.v4.aave.com/graphql (also a playground). There's a TypeScript client, `@aave/client` 4.x. It fetches positions per user address, so it does not enumerate all borrowers; for that, index the Spoke's supply/borrow events from its deployment block.
- Health factor = Σ(collateral value × collateral factor) / total debt value. In V4 the collateral factor is both the borrow limit and the liquidation threshold.
- Launch parameters per LlamaRisk's ARFC (governance.aave.com/t/arfc-deploy-aave-v4-on-base/25427). **Verify every value on chain; they can change, and an expansion ARFC posted Nov 19 proposes adding NFLXc, ORCLc, PLTRc, AMDc, NOWc and MSTRc.**
  - Collateral factors: AAPLc 78%, AMZNc 73%, GOOGLc 76%, METAc 65%, MSFTc 79%, NVDAc 70%, TSLAc 65%.
  - Max liquidation bonus 5.5%; liquidation bonus factor 90%; health factor for max bonus 0.90.
  - Target health factor 1.24 (a liquidation repays only enough debt to bring the position back to 1.24).
  - Liquidation fee 10%. USDC draw cap 21M.
  - Positions can be liquidated during the weekend, against the frozen price.
- The V4 liquidation maths (variable bonus, target-HF repay amount) must be taken from the contract source, not from these notes.

**Weekend price sources**
- Aerodrome carries most tokenized-stock DEX volume on Base (reported at 76–98%); Uniswap v4 is second. Find the stock/USDC pools by reading the factories, not by trusting third-party lists.
- LlamaRisk measured roughly $0.27M (TSLAc) to $1.08M (NVDAc) sellable into USDC within 2% price impact. That depth is the constraint the liquidation simulation must respect.
- Perps on the underlying names trade on Hyperliquid, among others. If Hyperliquid lists perps for these names, its public info API is a second weekend price signal. Perp prices are per share, so multiply by the token's multiplier before comparing.

## Key dates (all times WAT)

| Event | When |
|---|---|
| Feed freezes | Sat Nov 21 02:00 → Mon Nov 23 02:00 |
| US Thanksgiving: markets closed | Thu Nov 26 (log what the feed does; don't assume) |
| US early close (13:00 ET) | Fri Nov 27 |
| Feed freezes, the live demo weekend | Sat Nov 28 02:00 → Mon Nov 30 02:00 |
| Submission | Dec 5 (confirm the cutoff time) |

Code for the Thanksgiving run must be frozen by **Wed Nov 25**. From then until Monday Nov 30, only bug fixes.

## Build order

Stop at the end of each stage. Show me what works, what you verified and how, and what you couldn't verify.

### Stage 0: Sources and kill check (tonight, Nov 20)
- Confirm the Equities Hub and Mag-7 Spoke addresses, the reserve list, each reserve's token address, oracle address and collateral factor, and the Spoke's liquidation parameters. Write `docs/SOURCES.md`.
- **Kill check, report to me before going further:**
  1. Total USDC currently borrowed in the hub, and the number of distinct borrowers.
  2. Whether Aave, LlamaRisk, Chaos Labs or anyone else already publishes a weekend shadow-price health view for this market. Search the governance forum, Aave Pro, and the risk providers' dashboards.

  If the book is tiny, we lean harder on backtests and the gap slider. If a tool like this already exists, we rethink.
- Pick an RPC with archive access and wide `eth_getLogs` ranges on Base (Alchemy or QuickNode free tier). The public RPC won't be enough for backfills. Never ask me to paste a key into chat; read it from `.env`.

### Stage 1: Readers (Nov 21–22)
TypeScript, viem, SQLite. One module per source, each with a CLI that prints what it read:
- `positions`: index the Spoke's events from deployment to now, build the set of borrowers, and read each position's collateral (per token, in raw and UI units), debt and on-chain health factor. Re-read balances rather than trusting event deltas (multipliers change balances without transfers).
- `oracle`: current answer and `updatedAt` for each reserve's feed, plus round history via `getRoundData`.
- `dex`: spot price and a 30-minute TWAP per stock/USDC pool on Aerodrome and Uniswap v4, plus the USDC you could receive selling into each pool within 2% impact. Compute this from pool state or a quoter call, not an estimate.
- `perps`: Hyperliquid mark price per underlying, if listed.
- `tokens`: the Tokenized Stocks API, for multiplier and NAV.
- A `recorder` that runs all of the above every minute into SQLite.

**Start the recorder before 02:00 WAT Saturday Nov 21, even if it's rough**, so we have a real frozen-weekend dataset to develop against.

**Checkpoint:** a terminal table of every real borrower with collateral, debt, on-chain HF and Friday price, plus a running recorder.

### Stage 2: The engine (Nov 23–24)
- **Shadow price** per token: the median of available weekend signals (Aerodrome TWAP, Uniswap v4 TWAP, perp mark × multiplier), with a spread band. Flag any token where sources disagree by more than 1%, and show which source is which. Never let a single thin pool set the price alone.
- **Shadow HF** per position, using the same formula the Spoke uses.
  - *Required test:* with prices set to the frozen feed values, our HF must equal the Spoke's on-chain HF for every position, to the precision the contract uses. If it doesn't, stop and find out why before building anything on top.
- **Sunday-open simulation.** Assume the feed reopens at the shadow price, or at a gap the user dials in. For every position under 1.0, compute the V4 liquidation exactly as the contract would (repay to target HF, variable bonus, fee), and the stock seized. Aggregate seized stock per token and compare it to the 2% depth from Stage 1.
  - Then run one second-round pass: apply the price impact of that selling and re-check which further positions fall under 1.0.
  - Label the output as an estimate and state its assumptions.
- **Required test on a Base mainnet fork (Anvil):** set a position up, move the oracle, trigger a real liquidation through the Spoke, and check our predicted repay amount and seized collateral against what the contract did.

**Checkpoint:** a CLI that prints "at Sunday open, N positions worth $X would be liquidatable; liquidators would need to sell $Y of NVDAc into $Z of 2% depth."

### Stage 3: Backtest (Nov 24)
For every weekend and holiday freeze since September 25, 2026:
1. Reconstruct the book at the freeze block.
2. Run the shadow book from recorded or reconstructed DEX prices at Saturday noon ET and Sunday 18:00 ET.
3. Compare with the actual liquidation events in the first hours after the feed resumed.

Report hits, misses and false alarms plainly, including if every weekend was quiet. In that case, also report the smallest gap per token that would have caused liquidations, which is a finding in itself.

Also load daily Friday-close-to-Monday-open gaps for each underlying from a free historical source, so the gap slider can replay real past weekends (e.g. "replay NVDA's worst Monday open since 2018").

### Stage 4: The screen (Nov 24–25)
One page, read-only, no wallet needed to look.
- **Top:** a countdown to Sunday 20:00 ET (or "feed live") and one sentence: "If the feed reopened now, 3 loans worth $412,000 would be liquidated."
- **The book:** one row per position with address (shortened, linked to Basescan), collateral by stock, debt, HF at Friday's price, HF at the weekend price, and the move needed to reach 1.0. Positions under 1.0 sit above a single red rule.
- **Per stock:** Friday feed price vs weekend price (each source shown) and the gap; seized stock vs 2% depth.
- **The gap slider,** with real historical gaps as presets, clearly labelled as replays.
- **The backtest page:** each past weekend, predicted vs actual.

Ship it to a public URL. The recorder needs to run through the whole Thanksgiving weekend somewhere that won't sleep (Fly.io, Railway or a small VPS), not on a laptop.

**Checkpoint:** the core demo works end to end on real data. **Code freeze Wed Nov 25.**

### Stage 5: Thanksgiving live run (Nov 26–30)
- Log what the feed does on Thursday Nov 26 and Friday Nov 27.
- Snapshot the shadow book and simulation every 15 minutes from Saturday 02:00 WAT, and keep the Saturday-noon and Sunday-18:00-ET snapshots as the official predictions.
- After 02:00 WAT Monday Nov 30, record every liquidation in the first six hours and publish predicted vs actual on the backtest page, whatever it shows.
- Screen-record the countdown reaching zero for the video.

### Stage 6: The borrower's warning (Dec 1–2)
- Telegram bot: a borrower sends their address, and we alert when the shadow HF crosses 1.10 and again at 1.0. Each alert links to a page with a prepared transaction for the repay (or withdraw-and-repay) amount that brings them back to 1.25, built from the confirmed Spoke ABI.
- The borrower signs in their own wallet; we never hold keys or funds.
- Tag our transactions with a Base Builder Code (base.org builder codes docs) so usage is attributable.
- **Stretch, fork only:** a minimal keeper using V4 position managers (`spoke.setUserPositionManager`) that deleverages when the weekend price crosses the borrower's line. Demonstrated on a fork and labelled "fork demo" everywhere. Don't deploy it to mainnet for this hackathon.

### Stage 7: Cut line (Dec 3)
If anything above is shaky, spend this day fixing it. Only if everything is solid, sketch gap cover for USDC suppliers (protection against the Monday gap, settled on the first fresh feed round) as a fork-only prototype. It sits close to a prediction market or derivative, so it stays out of the mainnet product, and the README says why.

### Stage 8: Submission (Dec 4, submit early on Dec 5)
- **README:** what it does, for whom, a worked example with real numbers from the Thanksgiving weekend, how the shadow price is built, the assumptions, what's live vs fork-only, and how to run it.
- A 60–90 second video script around the countdown, the book and predicted vs actual.
- A short written submission covering the track, the problem, real data used, results and what's next (Morpho, the expansion tokens, 24/7 feeds when Chainlink ships them).

## Ground rules
- Read-only on mainnet. Never send a mainnet transaction or spend funds without showing me the call and its cost and getting my go-ahead. Never ask me to paste a private key.
- Anything simulated, replayed, estimated or fork-only is labelled as such in the UI and the README. Submitting less that is real beats more that is fake.
- Show borrower addresses as they are on chain; attach no names or guesses about identity to them.
- This is information, not advice. The page says so once, plainly, and never tells anyone to buy or sell.
- One flow working end to end beats breadth. If we fall behind, cut in this order: gap cover, the keeper, the Telegram bot, the per-stock depth panel. The shadow book, the simulation and the backtest are the product.

## Voice and look
- **Name:** Sunday Open. It's the moment the product is about, and the phrase traders already use for the Sunday evening restart.
- **Copy:** plain language a borrower would use, with numbers in place of adjectives. "Your loan would be liquidated at Sunday open; repay 1,400 USDC to stay above 1.25", not "proactive risk management".
- **Look:** a risk desk on a Saturday, not a crypto dashboard. The countdown clock is the central object. Use dense, legible tables with tabular figures and one red rule at 1.0. Colour means something (red only for under 1.0) or isn't used. No purple gradients, glass cards or hero illustrations.
- Before building the screen, show me two quick layout options.

Start with Stage 0.
