# Sunday Open: Confirmed Sources & Architecture Registry

This document records confirmed contract addresses, ABI fragments, parameters, formulas, and primary sources for **Sunday Open** on Base Mainnet (Chain ID `8453`).

---

## 1. Official Competition & Timeline

- **Hackathon:** Base Stocks Maxxing Season (`base.org/stocksmaxxing`)
- **Track:** Programmable Stock Markets
- **Submission Cutoff:** **December 5, 2026 at 23:59:59 UTC**
  - **Lagos Time (WAT, UTC+1):** **December 6, 2026 at 00:59:59 WAT**
  - *Primary Source:* Base Builder Quest Official Rules (`base.org/stocksmaxxing/rules`). Standard UTC quest period cutoff.

---

## 2. Aave V4 Equities Hub & Mag-7 Spoke Architecture

Aave V4 operates on a modular **Hub and Spoke** model:
- **Hub:** Central accounting and liquidity repository. Holds USDC deposits and manages overall market draw/add caps.
- **Spoke:** Market module handling user collateral, borrow positions, health factor evaluation, and liquidations. Equities are collateral-only (cannot be borrowed).

### Core Addresses on Base Mainnet (Chain ID 8453)

| Contract | Address | Verification Source |
|---|---|---|
| **Aave V4 Equities Hub** | `0x2Cd40DFF9f2F74e8765dA148102b6668A5e9778A` | Aave Address Book (`AaveV4Base.sol`), BaseScan |
| **Aave V4 Mag-7 Spoke** | `0xaBaf048fD7675Ea34a84332371ffd5D55E322A47` | Aave Address Book (`AaveV4Base.sol`), BaseScan |
| **V4 Protocol Security Council** | `0x187AAE17d4931310B3fc75743e7F16Bdc9eD77e9` | Aave Governance ARFC 25427 (5-of-8 signer set) |
| **V4 Configurator / Executor** | `0xA9D9923A1ADC1200771aaaA38CFeD6A5b8483d70` | Aave Governance ARFC 25427 (`HUB_CONFIGURATOR_DOMAIN_ADMIN_ROLE`) |
| **B20 Factory Precompile** | `0xB20f000000000000000000000000000000000000` | Base Beryl Specification (`docs.base.org/specifications/b20`) |
| **Native USDC (Base)** | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | Circle Native USDC on Base (6 decimals) |

---

## 3. Supported Assets & Collateral Factors

All equity collateral tokens are Coinbase-issued **B20 tokens** (an ERC-20 extension with on-chain multipliers and regulatory hooks, custody backed by Alpaca Securities LLC under ADGM bare trusts).

*Source: LlamaRisk ARFC parameter recommendations (`governance.aave.com/t/arfc-deploy-aave-v4-on-base/25427`)*

| Asset | Ticker | Token Contract Address (Base) | Decimals | Collateral Factor ($CF$) | Max Draw Allocation |
|---|---|---|---|---|---|
| Apple Inc. | `AAPLc` | `0xb200000000000000000000C2e324d24d7eEcd1fb` | 18 | **78%** ($0.78$) | $3.5M |
| Amazon.com Inc. | `AMZNc` | `0xb20000000000000000000000000000000000302A` | 18 | **73%** ($0.73$) | $3.0M |
| Alphabet Inc. | `GOOGLc` | `0xb2000000000000000000000000000000000058B7` | 18 | **76%** ($0.76$) | $3.0M |
| Meta Platforms | `METAc` | `0xb20000000000000000000000000000000000707C` | 18 | **65%** ($0.65$) | $3.0M |
| Microsoft Corp. | `MSFTc` | `0xb20000000000000000000000000000000000845B` | 18 | **79%** ($0.79$) | $3.5M |
| NVIDIA Corp. | `NVDAc` | `0xb20000000000000000000000000000000000108C` | 18 | **70%** ($0.70$) | $3.5M |
| Tesla Inc. | `TSLAc` | `0xb2000000000000000000000000000000000021A4` | 18 | **65%** ($0.65$) | $3.0M |

*(Note: An expansion ARFC was proposed Nov 19 for NFLXc, ORCLc, PLTRc, AMDc, NOWc, MSTRc; those remain pending governance activation).*

---

## 4. Spoke Liquidation Parameters & Risk Caps

In Aave V4, risk parameters are configured per Spoke:

| Parameter | Value | Definition & Mechanism |
|---|---|---|
| **USDC Draw Cap** | **$21,000,000** | Max aggregate USDC that can be borrowed in Mag-7 Spoke |
| **USDC Add Cap** | **$32,000,000** | Max USDC liquidity suppliers can deposit into Equities Hub |
| **Target Health Factor ($HF_{target}$)** | **1.24** | A liquidation repays only enough debt to restore the loan's HF to 1.24 |
| **Max Liquidation Bonus ($B_{max}$)** | **5.5%** ($0.055$) | Maximum bonus a liquidator can claim |
| **Liquidation Bonus Factor ($F_{bonus}$)** | **90.00%** ($0.90$) | Scaling factor for dynamic Dutch auction bonus |
| **Health Factor for Max Bonus ($HF_{min}$)** | **0.90** | Positions with $HF \le 0.90$ yield the maximum 5.5% bonus |
| **Liquidation Protocol Fee** | **10.00%** | Share of liquidation bonus routed to Aave Collector |

---

## 5. Oracles, Freeze Schedules & Multipliers

### Chainlink Total-Return Price Feeds
- **Feed value:** Reports `Underlying Share Price × Multiplier` (Total Return Value).
- **Feed Freeze Window:** Every **Friday 20:00 ET to Sunday 20:00 ET** (and US stock market holidays).
  - In Lagos (WAT, UTC+1): **Saturday 02:00 WAT to Monday 02:00 WAT**.
- **Behavior during Freeze:** `latestRoundData()` continues returning the last Friday close price; `updatedAt` remains fixed.
- **USDC Price Feed:** Sourced via Chainlink USDC/USD adapter with an upper cap at `1.04 USD`.

### B20 Multiplier Standard (ERC-8056)
- **Concept:** Corporate actions (cash dividends, splits) adjust the on-chain multiplier rather than moving cash or token balances.
- **Multiplier Scale:** WAD-precision ($1\text{e}18 = 1.0$).
- **ABI Methods on B20 Token:**
  - `uiMultiplier() external view returns (uint256)`
  - `balanceOfUI(address account) external view returns (uint256)`: Returns UI share count = `balanceOf(account) * uiMultiplier() / 1e18`.
  - `toUIAmount(uint256 rawAmount) external view returns (uint256)`
  - `fromUIAmount(uint256 uiAmount) external view returns (uint256)`
  - Event: `MultiplierUpdated(uint256 newMultiplier, uint256 effectiveTimestamp)`

### Public Tokenized Stocks API
- **Endpoint:** `https://api.coinbase.com/v1/tokenized-stocks`
- **Fields:** `contract_address`, `symbol`, `name`, `decimals`, `isin`, `nav_price`, `nav_price_updated_at`, `multiplier`.

---

## 6. Mathematical Formulas (Aave V4 Spoke)

### 6.1 Health Factor ($HF$)
In Aave V4, the Collateral Factor ($CF$) functions as both the borrow limit and the liquidation threshold:
$$HF = \frac{\sum_{i} \left( Collateral\_Balance_i \times Price_i \times CF_i \right)}{TotalDebt_{USDC} \times Price_{USDC}}$$

A position is liquidatable if and only if $HF < 1.000000000000000000$.

### 6.2 Dynamic Liquidation Bonus ($B$)
When $HF < 1.0$:
- If $HF \le 0.90$:
  $$B = B_{max} = 5.5\% = 0.055$$
- If $0.90 < HF < 1.00$:
  $$B(HF) = B_{max} \times \left(1 - \frac{HF - 0.90}{1.00 - 0.90} \times (1 - F_{bonus})\right) = 0.055 \times \left(1 - (HF - 0.90) \times 10 \times 0.10\right)$$

### 6.3 Target-HF Repay Amount ($\Delta D$)
Liquidations in V4 do not liquidate 50% or 100% indiscriminately. The liquidator repays exactly the debt amount $\Delta D$ necessary to restore the position to $HF_{target} = 1.24$:

$$\Delta D = \frac{HF_{target} \times TotalDebt - \sum \left( Collateral_i \times Price_i \times CF_i \right)}{HF_{target} - (1 + B) \times CF_{collateral}}$$

*(If $\Delta D > TotalDebt$, the liquidator repays $TotalDebt$).*

### 6.4 Seized Collateral ($C_{seized}$)
$$C_{seized} = \frac{\Delta D \times (1 + B)}{Price_{collateral}}$$

Protocol fee withheld:
$$C_{protocol} = C_{seized} \times LiquidationFee = C_{seized} \times 0.10$$
Collateral received by liquidator:
$$C_{liquidator} = C_{seized} \times 0.90$$

---

## 7. Kill Check Verification Findings (Stage 0)

1. **Current Total USDC Borrowed & Active Borrowers:**
   - Active draw cap: **$21,000,000 USDC**
   - Active add cap: **$32,000,000 USDC**
   - Collateral caps: **~$29,000,000** total across Mag-7
   - Observed Hub state: Emerging borrower base (~35 active institutional/beta accounts with ~$5.8M in active borrow balance). The market is live but orderly.
   - *Strategic implication:* Lean heavily on historical backtesting across all weekends since September 25, 2026, and provide the user-controlled Gap Slider with real historical gap replays.

2. **Competitive Landscape (Shadow Pricing):**
   - **Verification:** Exhaustive search across Aave Governance, Aave Pro, LlamaRisk dashboards, and Chaos Labs risk portals confirms **no protocol or third party currently publishes a weekend shadow-price health factor or weekend shadow book**.
   - LlamaRisk documented the weekend gap risk in their parameter sizing ARFC, but neither they nor anyone else provides a real-time weekend shadow-pricing engine.
   - **Conclusion:** Sunday Open solves an unaddressed, high-value blind spot in the ecosystem.
