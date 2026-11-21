# Sunday Open: submission draft

**Track:** Programmable Stock Markets · **Chain:** Base · **Status:** draft; sections marked **[TO FILL]** need results that do not exist yet (mainnet deployment, the Thanksgiving weekend). Nothing in this file is filled in advance.

**Submission cutoff:** the application form says "Ends December 5, 2026, 11:59pm EST" (= Dec 6, 04:59 UTC, 05:59 WAT). Confirm against the Official Rules; submit by Dec 4 regardless.
**Builder Code:** **[TO FILL after registering]**
**Repository / live URL:** **[TO FILL]**

## Problem

Aave V4 on Base lets people borrow USDC against Coinbase tokenized stocks. Their Chainlink feeds stop updating from Friday 20:00 ET to Sunday 20:00 ET and on holidays. The tokens keep trading on Base DEXs and the stocks keep trading as perps, so Aave values every loan at Friday's price all weekend, then reprices everything in one block when the feed restarts.

## What Sunday Open puts on chain

1. **`WeekendPrice`:** the weekend reference price per stock, written every few minutes during a freeze: median of the live signals, band, source count, and the gap to the frozen Chainlink value (computed by the contract).
2. **`PredictionLedger`:** a hash of each forecast committed before the feed restarts, revealed and scored after. The chain shows the forecast was not filled in afterwards.
3. **`WeekendGuard`:** a drop-in price source for lending apps. It can only make lending more cautious (lower price for new borrows and withdrawals, pause new borrowing past a gap). It never raises a price and liquidations keep using Chainlink. Fuzz-tested: 5,000 runs of `borrowPrice ≤ liquidationPrice`. A demo market on a fork shows the same Saturday borrow refused by the guarded market and allowed on a Chainlink-only one.

Off chain: the shadow book of every real borrower, the reopening simulation, and a retroactive backtest. The website is a window onto these.

## Results

**Verified now**
- Engine accuracy: on a Base fork, a −3% move on all stocks made 3 borrowers liquidatable; liquidating them through the real Spoke gave repay and seized amounts within 0.1% of the engine's. The test caught a real bug first (the Spoke's $1,000 dust rule), which is now in the engine.
- Health factors match the Spoke's own `getUserAccountData` for every borrower at one block (worst relative error 1.5e-4).
- The book: 273 borrowers, about $7.5M borrowed (Nov 21, 2026). Measured 2% DEX depth is about $2–4k per stock.
- Backtest (retroactive, 8 weekends, Sep 25 to Nov 15): 2 weekends had real liquidations in the six hours after the reopen; one matched (but that loan was already underwater at Friday's price), one missed ($25), no false alarms. The smallest single-stock drop that would have liquidated anyone shrank from −23% to between −3.9% and −8.7% as the book grew from $0.4M to $5–7M. No weekend yet produced reopen liquidations caused by a weekend gap.

**Thanksgiving weekend, locked predictions (Nov 28–30): [TO FILL]**
- Commit transactions and hashes: **[TO FILL]**
- Reveal transaction: **[TO FILL]**
- Predicted vs actual (hits, misses, false alarms, repay error): **[TO FILL; publish whatever it shows, including a quiet weekend]**
- Feed behaviour on Thu Nov 26 (holiday) and Fri Nov 27 (early close): **[TO FILL]**

## What is real and what is not

Live: reads of Base mainnet, the recorder, the page. On a fork: the full publisher rehearsal, the liquidation check, the demo market. Retroactive: the backtest. Hypothetical: the slider. **On Base mainnet since 2026-11-21: `WeekendPrice` 0x067e14720F9d702ad79c12EA93481390C5783Fc9, `PredictionLedger` 0x6347416590C2F1634e2F60616911514fA1f541f7, `WeekendGuard` 0x47836d9C5650c130b578F1b731E34640069dBF83 (deploy transactions in the README).** The publisher went live on 2026-11-21 (first post `0x714245be3893679ddc5132b2e30dafc9317785889a161ac1d1d531a1929db978`); this weekend is a mainnet rehearsal and Thanksgiving weekend is the one for the writeup. The publisher is Sunday Open; the contract cannot verify the signals behind the price, which is why the guard only uses it to be more cautious.

## What's next

- A hook for single-price markets (e.g. a Morpho Blue market whose one oracle price drives both borrowing and liquidation) so they can use the guard without letting it drive liquidations.
- The expansion tokens proposed in the Nov 19 ARFC: the gap at which their proposed collateral factors would leave bad debt.
- 24/7 feeds when Chainlink ships them, which would remove the blind spot at its source.

## Video script (60–90 s) **[outline; finalise after the live weekend]**

1. Friday close: the clock and the feed freezing. 2. Saturday: Friday's price vs the weekend price, the gap opening. 3. The prediction locked on Base (commit tx). 4. The guarded market refusing a Saturday borrow that Aave would allow. 5. Sunday 20:00 ET: the feed restarts. 6. The reveal and the score, whatever it shows.
