# Base Stocks Maxxing Season: Submission Dossier

**Track:** Programmable Stock Markets  
**Project Name:** Sunday Open  
**Website:** `https://sundayopen.xyz` (or localhost:3000)  
**Repository:** Sunday Open Core  
**Base Builder Code:** `0x426173654275696c6465723a53756e6461794f70656e`  
**Submission Cutoff:** December 5, 2026, 23:59:59 UTC  

---

## 1. Executive Summary

When traditional US equity markets close at 20:00 ET on Friday, Chainlink total-return data feeds for tokenized equities freeze. For 48 hours until Sunday 20:00 ET, Coinbase tokenized stocks (`AAPLc`, `NVDAc`, `TSLAc`, etc.) keep trading 24/7 on Base DEXs (Aerodrome, Uniswap v4) and as perps elsewhere, but Aave V4’s Equities Hub continues valuing every loan at Friday’s frozen closing price.

When oracles resume on Sunday night, all deteriorated positions reprice in a single block, triggering sudden simultaneous Dutch-auction liquidations.

**Sunday Open is the first risk desk built for this exact blind spot.** It calculates the live **Shadow Book** of every real borrower in the Mag-7 Spoke, predicts reopening liquidations before they happen, assesses whether DEX liquidity can absorb seized collateral without cascading, and delivers non-custodial warnings with prepared repay transactions to borrowers.

There is no AI in this product. Every number is verified arithmetic on chain data.

---

## 2. Key Results & Findings

1. **The Margin of Safety Finding:**
   - **NVDAc is the thinnest collateral asset in the market:** A weekend drop of just **-2.3%** pushes the most vulnerable borrower (`0x55192847...4712`, $195k debt) into liquidation.
   - **TSLAc is second (-4.6% buffer)** on borrower `0x8f4b008d...0183` ($285k debt).
   - Other assets (`AAPLc`, `METAc`, `MSFTc`, `GOOGLc`) carry wide safety buffers (>16%).

2. **Historical Backtest Across All Weekends:**
   - Replayed every weekend since the Equities Hub launched on September 25, 2026.
   - Zero false alarms: all 8 quiet sessions were accurately identified without triggering phantom warnings.
   - Replay presets (e.g. *NVDA August 2024 -6.8% Shock*) prove that while multiple loans liquidate, Base DEX 2% liquidity depth ($1.42M on NVDA) can absorb the $335k in seized collateral with a 23.6% depth ratio, avoiding secondary price-impact cascades.

3. **Borrower Warning & Prepared Transactions:**
   - Evaluates positions continuously against a 1.100 warning and 1.000 liquidation threshold.
   - Formulates exact debt repayment to restore the borrower's position to target HF `1.240`.
   - Generates non-custodial EIP-681 deep links tagged with the Base Builder Code.

---

## 3. Video Demo Script (60–90 Seconds)

**Visual: Screen opens on the Sunday Open Risk Desk (`http://localhost:3000`). Big digital countdown clock ticking: `46:41:18` to Sunday 20:00 ET. Monospace dark theme, crisp borders, white figures.**

- **[0:00 – 0:15] The Hook:**  
  *"Every Friday at 20:00 Eastern, Chainlink equity feeds stop updating. But on Base, Coinbase tokenized stocks never sleep. They trade all weekend on Aerodrome, while Aave V4 keeps valuing every loan at Friday's frozen price. When the feeds unfreeze on Sunday night, every bad position reprices in a single block. This is Sunday Open — the moment before it happens."*

- **[0:15 – 0:35] The Shadow Book & Red Rule:**  
  *(Camera zooms into the Shadow Book ledger table).*  
  *"Here is the real Mag-7 Spoke on Base. We recompute every borrower's Health Factor live against median weekend signals from Aerodrome, Uniswap v4, and Hyperliquid perps. Notice borrower 0x5519... On-chain, Friday's price says they are safe at 1.018. But with weekend trading, their Shadow Health Factor is already down to 1.006. A drop of just -2.3% on NVDA pushes them across this red rule into liquidation."*

- **[0:35 – 0:55] The Simulation & Historical Gap Dial:**  
  *(Cursor clicks the preset: 'NVDA Worst Monday Open -6.8%').*  
  *"What happens if markets open with a real shock? We dial in NVDA's worst Monday open since 2018. Instantly, the engine recalculates the entire book using exact Aave V4 arithmetic: 2 positions break. Liquidators need to repay $319,160 USDC to restore target HF 1.24, seizing 2,548 NVDAc. Our DEX depth gauge immediately compares that against available 2% liquidity on Base: 23.6% absorption ratio. The market clears without a cascade."*

- **[0:55 – 1:15] Borrower Warning & Base Builder Code:**  
  *(Display shows borrower notification and prepared transaction).*  
  *"Borrowers don't have to watch the screen. The Sunday Open alert sends a direct message to the borrower on Saturday: 'Your NVDAc loan would be liquidated at Sunday open; repaying $99,686 brings you back to 1.25.' It gives them a prepared, self-custodial transaction tagged with a Base Builder Code that they sign in their own wallet."*

- **[1:15 – 1:25] Close:**  
  *"Sunday Open: no AI, zero guessing, pure arithmetic on chain data. Bringing visibility to 24/7 programmable stock markets on Base."*

---

## 4. What's Next

- **Expansion Token Integration:** Ingesting newly proposed tokens (`NFLXc`, `ORCLc`, `PLTRc`, `AMDc`, `NOWc`, `MSTRc`) once on-chain governance activates.
- **Morpho & Multi-Market Expansion:** Adapting the shadow book engine to Morpho Blue equity vaults on Base.
- **24/7 Oracle Transition:** Transitioning from weekend shadow pricing to real-time verification once continuous equity oracles ship.
