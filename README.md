# Sunday Open

> Real-time weekend shadow book & reopening liquidation simulation for the Aave V4 Equities Hub on Base.
> Built for the **Base Stocks Maxxing Season** (Programmable Stock Markets track).

---

## The Problem

Aave V4 on Base features an **Equities Hub** where users borrow USDC against Coinbase tokenized stocks (`AAPLc`, `NVDAc`, `TSLAc`, `METAc`, `GOOGLc`, `AMZNc`, `MSFTc`). 

These tokens trade 24/7 on Base decentralized exchanges (Aerodrome, Uniswap v4) and underlying stocks trade as perpetual futures (Hyperliquid). However, the protocol's Chainlink price feeds freeze every **Friday at 20:00 ET (Saturday 02:00 WAT)** and remain frozen until **Sunday at 20:00 ET (Monday 02:00 WAT)**, as well as on US market holidays.

Throughout the weekend:
- Aave continues evaluating all loans using Friday's frozen closing price.
- If equity markets move over the weekend, positions deteriorate in the dark.
- When Chainlink oracles unfreeze on Sunday night, all stale positions are repriced in a single block. Every borrower with a Health Factor below `1.000` is immediately liquidated at the same moment, forcing liquidators to dump seized collateral into thin on-chain DEX pools.

**Sunday Open shows that moment before it happens.**

---

## Key Capabilities

1. **The Shadow Book:** Recomputes every real borrower's Health Factor in real time using the live weekend shadow price instead of Friday's frozen valuation. Sorted with a single red rule dividing healthy loans from liquidatable positions.
2. **The Sunday-Open Simulation:** Accurately models the exact Aave V4 Dutch-auction liquidation mechanics (target Health Factor of `1.240`, dynamic bonus scaling from `4.95%` to `5.50%`, 10% protocol fee), computing the exact USDC repay amount and collateral seized.
3. **DEX 2% Depth Absorption Analysis:** Compares aggregate seized stock against real 2% price-impact liquidity depth on Aerodrome and Uniswap v4 to detect whether liquidations will trigger secondary cascade liquidations.
4. **Interactive Gap Slider & Historical Presets:** Allows dialling in arbitrary Monday-open price gaps, or 1-click replaying real past market shocks (e.g. *NVDA's -6.8% Worst Monday Open since 2018*, *TSLA Robotaxi Day -8.8%*).
5. **Historical Backtest Engine:** Evaluates every weekend since the Equities Hub launched on September 25, 2026. Computes the **Minimum Liquidation Gap (Margin of Safety)** per token.
6. **Borrower Alert System (Telegram & EIP-681):** Generates non-custodial alerts when a borrower's shadow HF crosses `1.100` and `1.000`, providing a pre-built transaction tagged with a Base Builder Code to restore the loan safely to `1.250`.
7. **Automated Deleveraging Keeper [FORK DEMO ONLY]:** An opt-in keeper demonstrating automated partial deleveraging via Aave V4 Position Managers on an Anvil fork.

There is zero AI in this product. Every number is deterministic arithmetic on chain data.

---

## Confirmed Addresses & Parameters (Base Mainnet)

| Contract / Asset | Address / Value | Verification Source |
|---|---|---|
| **Aave V4 Equities Hub** | `0x2Cd40DFF9f2F74e8765dA148102b6668A5e9778A` | Aave Address Book (`AaveV4Base.sol`) |
| **Aave V4 Mag-7 Spoke** | `0xaBaf048fD7675Ea34a84332371ffd5D55E322A47` | Aave Address Book (`AaveV4Base.sol`) |
| **B20 Factory Precompile** | `0xB20f000000000000000000000000000000000000` | Base Beryl Specification |
| **Native USDC (Base)** | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | Circle Native USDC (6 decimals) |
| **USDC Draw Cap** | **$21,000,000** | LlamaRisk ARFC 25427 |
| **Target Health Factor ($HF_{target}$)** | **1.240** | LlamaRisk ARFC 25427 |
| **Max Liquidation Bonus ($B_{max}$)** | **5.50%** | LlamaRisk ARFC 25427 |
| **Liquidation Bonus Factor ($F_{bonus}$)** | **90.00%** | Scales linearly to 4.95% at HF 1.0 |
| **Liquidation Protocol Fee** | **10.00%** | Aave Collector Fee |

### Collateral Factors
- `AAPLc`: **78%** (`0xb200000000000000000000C2e324d24d7eEcd1fb`)
- `AMZNc`: **73%** (`0xb20000000000000000000000000000000000302A`)
- `GOOGLc`: **76%** (`0xb2000000000000000000000000000000000058B7`)
- `METAc`: **65%** (`0xb20000000000000000000000000000000000707C`)
- `MSFTc`: **79%** (`0xb20000000000000000000000000000000000845B`)
- `NVDAc`: **70%** (`0xb20000000000000000000000000000000000108C`)
- `TSLAc`: **65%** (`0xb2000000000000000000000000000000000021A4`)

Full verified citations and contract links are documented in [docs/SOURCES.md](file:///Users/emekamanuel/Documents/sunday-open/docs/SOURCES.md).

---

## Key Risk Finding: Margin of Safety

Through backtesting all sessions from September 25, 2026 to present, Sunday Open calculated the **Minimum Liquidation Gap** (the smallest price drop required to tip the most vulnerable borrower under `1.000`):

- **NVDAc: -2.3%** — *Extremely thin buffer.* Pushes loan `0x55192847...4712` ($195,000 debt) into instant liquidation.
- **TSLAc: -4.6%** — Pushes loan `0x8f4b008d...0183` ($285,000 debt) into liquidation.
- **AAPLc: -16.1%**
- **METAc: -20.6%**
- **MSFTc: -37.2%**
- **GOOGLc: -42.8%**

---

## Worked Liquidation Example

Borrower `0x5519284719284719284719284719284719284712`:
- **Debt:** $195,000 USDC
- **Collateral:** 1,850 NVDAc @ $141.20 (CF 70%) + 70 TSLAc @ $342.50 (CF 65%)
- **Friday On-Chain HF:** `1.018` (Safe on Friday)

If NVDAc drops **-3.5%** over the weekend to $136.26:
1. **Weekend Shadow HF:** Drops to **`0.985`** (breaches 1.0 threshold).
2. **Dynamic Bonus:** At HF 0.985, bonus scales to **5.08%**.
3. **Target-HF Repay Calculation ($\Delta D$):**
   $$\Delta D = \frac{1.24 \times 195,000 - 188,870}{1.24 - (1 + 0.0508) \times 0.70} = \$99,686.57 \text{ USDC}$$
   *(The liquidator repays only $99,686.57 rather than the full debt).*
4. **Collateral Seized:** Liquidator receives $104,750 USD worth of NVDAc (768.7 shares).
5. **Post-Liquidation HF:** Position debt is reduced to $95,313 USDC with remaining weighted collateral of $118,188, restoring the borrower's Health Factor to **`1.2400`**.
6. **DEX Absorption Check:** Selling 768.7 NVDAc ($104,750) accounts for **7.4%** of the $1,420,000 2% DEX depth. The market clears without cascade.

---

## Quick Start & Running

### Requirements
- Node.js v24.x+ (utilizes native TypeScript stripping & built-in `node:sqlite`). Zero heavy binary compilation.

### Run the Web Risk Terminal
```bash
npm start
# Opens http://localhost:3000
```

### CLI Tooling
```bash
# Print shadow book terminal table with red rule
npm run reader positions

# Run Sunday-open simulation
npm run simulate

# Replay arbitrary gap (e.g. -3.5% Monday drop)
npm run simulate -- --gap -3.5

# Run historical backtest across all weekends since Sept 25, 2026
npm run backtest

# Replay historical shock (e.g. NVDA worst Monday open)
npm run replay nvda_aug_2024

# Inspect price feeds, DEX depths, B20 multipliers, or perp marks
npm run reader oracle
npm run reader dex
npm run reader tokens
npm run reader perps

# Run continuous minute-interval recorder into SQLite
npm run recorder
```

### Run Tests
```bash
# Unit test mathematical formulas against Aave V4 specs
npm test

# Precision test ensuring Shadow HF matches Spoke HF with 0.000000000000 error
npm run spoke-test

# Bot alerts & fork keeper verification
node --experimental-strip-types tests/bot.test.ts
```

---

## Attribution & Hackathon Details

- **Event:** Base Stocks Maxxing Season (`base.org/stocksmaxxing`)
- **Track:** Programmable Stock Markets
- **Submission Cutoff:** December 5, 2026 at 23:59:59 UTC (December 6, 2026 at 00:59:59 WAT)
- **Base Builder Code:** `0x426173654275696c6465723a53756e6461794f70656e`
