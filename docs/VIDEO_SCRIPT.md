# Sunday Open: video script

**Length:** 90 seconds (a 30-second cut is at the end). **Voice:** the builder's own, calm and plain; no hype words. **Look:** the site itself, full screen, dark theme, plus three terminal captures and the Basescan pages. No stock footage, no avatars, no slides.
**Rule:** every number on screen is read live from the site or a transaction. Anything marked **[LIVE]** is filled from the real Thanksgiving weekend (Nov 28 to 30). Do not record those lines until the result exists, and do not write a result we did not get.

## The one idea
Every Friday at 8 p.m. Eastern a price feed stops while the stocks behind it keep moving, and nobody shows what that does to the loans. Sunday Open shows it, locks its answer on chain before Sunday night, and proves the answer afterwards.

## Voiceover and shots (about 215 words)

| Time | Picture | Voiceover | On-screen text |
|---|---|---|---|
| 0:00 to 0:09 | Black. The site header chip flips from **CHAINLINK FEED LIVE** to **FROZEN · FRI 20:00 ET**; the rail's amber NOW marker starts to move. *Capture this live on Fri Nov 27 at 20:00 ET (Sat 02:00 Lagos).* No music, one low tone at the flip. | "Every Friday at eight p.m. Eastern, the price feed behind **[7.5] million dollars** of loans on Base stops. The stocks don't." | `FRI 20:00 ET` then `$[7.5]M borrowed against stocks` |
| 0:09 to 0:22 | The weekend tape: eight small charts of each stock's gap to Friday's price drifting. Slow zoom to one chart, hover for the tooltip (price, gap, sources). Music starts, a quiet pulse. | "Aave lends USDC against tokenized stocks, and all weekend it values them at Friday's close. The tokens keep trading on Base. The stocks keep trading as perps. On Sunday night the feed restarts and every loan reprices in one block." | `Friday's frozen price` / `the weekend price` |
| 0:22 to 0:38 | The borrower strip: every borrower as a dot. Click **All -10%**; the dots slide across the red line at 1.0 and the headline updates. Hold on the headline. Then cut to the Pools tab: measured depth per stock. | "Here is every borrower, by health factor at the weekend price. Drop the open ten percent, and **[22] loans** cross one point zero. They get liquidated together, and liquidators sell into pools that hold two to four thousand dollars each." | `SCENARIO: hypothetical` (always on screen) · `[22] loans · $[70,682]` · `2% depth: $2k to $4k per stock` |
| 0:38 to 0:52 | Terminal, full screen: `tests/fork_liquidation.ts` output, the table with errors 0.00%, 0.02%, 0.10%, then `PASS (fork only)`. Cut to **The record** tab: the eight replayed weekends. | "We ran the maths against the real Aave contract on a fork. Repay and seized amounts match within a tenth of a percent. Then we replayed eight past weekends against every real liquidation." | `within 0.1% of the real contract` · `8 weekends replayed · retroactive` |
| 0:52 to 1:10 | The ticket on the site: **LOCKED ON BASE**, the commit hash, a click through to the Basescan commit transaction (timestamp before Sunday 20:00 ET). Then the reveal transaction after the reopen, and the scorer's output. **[LIVE]** | "Then we put it on Base. Every few minutes a publisher writes the weekend price on chain. Before Sunday, our forecast is hashed and locked. After the feed restarts, it is revealed and scored. **[LIVE: one sentence with the real result, see the endings below.]**" | `committed Sat 12:00 ET · tx 0x…` · `revealed after reopen` · `[LIVE result]` |
| 1:10 to 1:21 | Terminal: `forge test --match-contract DemoMarketTest`; highlight `test_saturdayBorrowRefusedWhileAaveStyleSinglePriceWouldAllowIt` passing, with "demo market, fork only" on screen. | "And a guard contract lets any lending app borrow more carefully on weekends. It can lower a price for new borrows. It can never raise one, and it can never cause a liquidation." | `WeekendGuard · borrowPrice ≤ liquidationPrice · 5,000 fuzz runs` |
| 1:21 to 1:30 | The banner image, centered, then the URL. Music resolves. | "Sunday Open. The weekend price, on chain." | `SUNDAY OPEN` · `sunday-open.fly.dev` · `Base Stocks Maxxing · Programmable Stock Markets` |

### Endings for the reveal line (pick the one that is true, in 1:00 to 1:10)

- **A. Liquidations happened and the forecast matched.** "Our locked forecast named **[N] loans**. **[M]** were liquidated in the first six hours, and the repay amounts were within **[x]%**." Show the score table.
- **B. Liquidations happened and the forecast missed some.** "We locked **[N]**. **[M]** happened, **[K]** we missed, and here is why." Show the miss. A visible miss, shown plainly, is stronger than a quiet success.
- **C. A quiet weekend.** "We locked a forecast of zero. Nothing was liquidated. The margin before anyone would have been is **[x]%** for **[stock]**, and the book is growing." Show the margin tab. Say it is a quiet weekend; do not dress it up.

If the contracts are not on mainnet by Wednesday Nov 25, do not shoot scene 6 as written. Shoot the fork rehearsal instead and say "on a fork" in the voiceover and on screen.

## What to capture, and when (all times ET, with Lagos in brackets)

1. **Thu Nov 26.** Record the holiday: the chip should show a stale feed on a weekday. A 10-second clip is useful and the first real data on holiday behaviour.
2. **Fri Nov 27, 19:55 to 20:05 (Sat 01:55 to 02:05).** Screen-record the site: the feed flipping to frozen, the rail marker starting. This is the opening shot.
3. **Sat Nov 28, 12:00 (18:00).** The first lock: capture the publisher log and the Basescan commit page.
4. **Sun Nov 29, 18:00 (Mon 00:00).** The second lock.
5. **Sun Nov 29, 19:58 to 20:10 (Mon 01:58 to 02:10).** The countdown to zero and the feed restarting. Keep recording until the first liquidations, if any.
6. **Mon Nov 30.** Reveal and score. Record the Basescan reveal page and the `cli score` output.
7. Any time: the **-10% slider** (`/?gap=-10&ticker=ALL`), **Pools** (`/?tab=pools`), **The record** (`/?tab=record`), the fork test and the Foundry test in a terminal.

Record at 1920×1080, browser zoom 110%, cursor hidden except for the slider and the Basescan click, system notifications off. The page deep links make each shot one URL.

## Sound
A quiet low pulse from 0:09, no beat. Silence for the first 0:09 apart from one tone at the freeze. A single rising note at the scenario flip (0:30). Resolve on the last line. No whooshes.

## Voice
Record the builder's own voice; a real voice is more convincing than a synthetic one. Read it slower than feels natural, about 150 words a minute. Pause for a full second after "The stocks don't." Numbers are spoken as digits-in-words ("seven and a half million"), not rounded up.

## What not to say
- Do not say "AI". There is none in the product.
- Do not call a scenario a prediction. The scenario banner stays on screen.
- Do not say the weekend gap has caused liquidations unless the weekend you filmed did. In the backtest it has not yet.
- Do not call the demo market a product. It is a fork demo.
- Do not give advice or say a stock will move.

## 30-second cut (for X)
0:00 freeze flip, "Every Friday at eight p.m. Eastern, the price feed behind seven and a half million dollars of loans on Base stops. The stocks don't." → 0:09 slider to -10% with the dots crossing, "Drop the open ten percent and **[22]** loans cross one point zero." → 0:20 the locked ticket and tx, "We lock the forecast on Base before Sunday night, and reveal it after." → 0:27 logo and URL.

## Post copy (X, to go with the video)
1. "Every Friday at 8 p.m. ET the price feed behind **$[7.5]M** of Aave loans on Base stops. The stocks keep trading. Here is what that does to every loan, and a forecast we locked on chain before it happened. 🧵"
2. "What Sunday Open does: reads every borrower, recomputes health at the weekend price, predicts Sunday-open liquidations, writes the hash on Base before the feed restarts."
3. "Checked against the real Aave contract on a fork: within 0.1%. Replayed 8 past weekends against real liquidations. Result so far, honestly: **[the true summary]**."
4. "A guard contract for lending apps that can only make borrowing stricter on weekends. It never raises a price and never causes a liquidation."
5. "Live: sunday-open.fly.dev · Code and results: github.com/EmekaManuel/sunday-open"

Leave out the emoji if you prefer; none is needed.
