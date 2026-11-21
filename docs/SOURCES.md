# Sources: what is confirmed, and how

Everything here was confirmed against a primary source or a read-only call to Base mainnet (chain 8453). Anything not confirmed is in the last section. The previous version of this file contained addresses and parameters that could not be reproduced; they were removed.

## Addresses

| Item | Address | How it was confirmed |
|---|---|---|
| Equities Hub | `0xa4d5947Eb727A052bae69C593FfC84247EC9864E` | From the Aave V4 Base deployment list supplied by the team; the MAG7 Spoke calls it (seen in call traces). |
| MAG7 Spoke | `0x17905Db0e4A3514467539956c084180616AE7B8D` | Same list; `getUserAccountData`, `getReserve`, `liquidationCall` all answer. Code first appears at block 51,478,830 (binary search over `eth_getCode`). |
| Spoke oracle | `0xaBaf048fD7675Ea34a84332371ffd5D55E322A47` | `Spoke.ORACLE()`. (An earlier version of this file listed this address as the Spoke; it is the oracle.) |
| USDC Spoke | `0x5F8d0102F5B51Fae6DE9d2F2561bda63Fb5Db674` | Deployment list. Not used by the code. |
| Access Manager | `0x4010C94698EDE9d895814502B6EB122D764a1Cc6` | Deployment list. Not used by the code. |
| Token registry (Coinbase) | `0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD` | Deployment list. Not used by the code. |
| Security Council | `0x187AAE17d4931310B3fc75743e7F16Bdc9eD77e9` | Deployment list. |
| USDC (Base) | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | Circle's native USDC; 6 decimals; used as the Spoke's debt reserve (id 7). |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` | Canonical deployment; calls succeed. |
| Uniswap v4 PoolManager | `0x498581fF718922c3f8e6A244956aF099B2652b2b` | `Initialize` events read from it. |
| Uniswap v4 StateView / V4Quoter | `0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71` / `0x0d5e0F971ED27FBfF6c2837bf31316121532048D` | `getSlot0`, `getLiquidity`, `quoteExactInputSingle` return data matching pool state. |
| Aerodrome v2 factory | `0x420DD381b31aEf6683db6B902084cB0FFECe40Da` | `getPool`, `getFee` return data; pool reserves read directly. |

### Tokens (B20, 8 decimals) and the Chainlink feed the Spoke oracle reads

| Ticker | Reserve id | Token | Feed |
|---|---|---|---|
| AAPLc | 0 | `0xb200000000000000000000C2e324d24d7eEcd1fb` | `0x787f13dEa48Db0897CbCDD985de77809D837F988` |
| AMZNc | 1 | `0xb200000000000000000000d9192b6B456483C2E8` | `0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295` |
| GOOGLc | 2 | `0xb2000000000000000000002D0BA3164cc74f58B7` | `0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2` |
| METAc | 3 | `0xb2000000000000000000008bC8786B856E61707C` | `0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D` |
| MSFTc | 4 | `0xB200000000000000000000Ab99cFa739E253872B` | `0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c` |
| NVDAc | 5 | `0xB20000000000000000000078ee7ce2fE4908108C` | `0x04689a41629776563E6822F76f2e57D148d28513` |
| TSLAc | 6 | `0xb2000000000000000000001e800a7f5189430cD0` | `0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4` |
| USDC | 7 | `0x833589…2913` | n/a |
| SPCXc | 8 | `0xb2000000000000000000007b9fcbd005511acbd5` | `0x6A634B235903C4ad6376892180d6fF8612e3Fa68` |

Confirmed by: `Spoke.getReserve(i)` for ids 0–8; and, on an Anvil fork, replacing these feed contracts with a mock changed the price the Spoke oracle returns (`getReservePrice`), so these are the feeds the Spoke reads. Token addresses are identified by address, never by ticker.

## Behaviour observed on chain

- **Feed freeze.** The recorder saw every feed live before Sat 2026-11-21 01:00 UTC and stopped advancing `updatedAt` from then on (Friday 20:00 ET). The reopen is scheduled Sunday 20:00 ET (01:00 UTC Monday in standard time, 00:00 UTC in daylight time; the backtest's weekend of Oct 24 reopened at 00:00 UTC and Nov 7 at 01:00 UTC, both consistent). Holiday behaviour (Thanksgiving, Nov 26) has not been observed yet.
- **Spoke health factor.** The local formula (supplied amount × oracle price × collateral factor, summed over supplies flagged as collateral, over USDC debt) matches `getUserAccountData` for every borrower at a pinned block: worst relative error 1.5e-4 (`tests/spoke_equality.test.ts`).
- **Scaling.** `getUserAccountData` reports collateral scaled by 1e26 and debt by 1e53.
- **Liquidations.** `LiquidationCall` was emitted 47 times from deployment to Nov 20, 2026. The event signature below hashes to the topic that appears on the Spoke 47 times.

## Liquidation maths (from contract source)

Source: `aave/aave-v4`, `src/spoke/libraries/LiquidationLogic.sol` and `src/spoke/interfaces/ISpoke.sol`.

```
event LiquidationCall(uint256 indexed collateralReserveId, uint256 indexed debtReserveId, address indexed user,
  address liquidator, bool receiveShares, uint256 debtAmountRestored, uint256 drawnSharesLiquidated,
  (int256,int256,uint256) premiumDelta, uint256 collateralAmountRemoved,
  uint256 collateralSharesLiquidated, uint256 collateralSharesToLiquidator)
topic0 = 0x2a1f12d996f530f89d8038aa293f9fde81cac44b6dfd6225e3358d09b78a4a37
function liquidationCall(uint256 collateralReserveId, uint256 debtReserveId, address user, uint256 debtToCover, bool receiveShares)
```

- Bonus: `min = (max − 1)·bonusFactor + 1`; at HF ≤ `healthFactorForMaxBonus` the bonus is `max`; between that and 1.0 it interpolates linearly from `max` down to `min`.
- Debt to target: `D·(target − HF) / (target − bonus·CF)`, with the collateral factor of the reserve being seized.
- Dust: `DUST_LIQUIDATION_THRESHOLD = 1000e26` ($1,000). If repaying to target would leave less than $1,000 of debt, all debt is repaid; if seizure would leave less than $1,000 of that collateral while debt remains, all of that collateral is seized and the repay follows from it; seizure never exceeds what the borrower holds.
- Parameters in use: target HF 1.24; max bonus, bonus factor, and protocol fee per reserve read from the Spoke; health factor for max bonus 0.90.
- **Check.** On a Base fork, a −3% move on all stocks made 3 borrowers liquidatable; liquidating them through the real Spoke gave repay and seized amounts within 0.1% of the engine's (`tests/fork_liquidation.ts`). Before the dust rule was added the engine was 4.9% off on one of them.

## External data

- **Chainlink feeds:** `latestRoundData()`; `answer` has 8 decimals.
- **Coinbase tokenized stocks API:** `https://api.coinbase.com/v1/tokenized-stocks?page_size=500`; used for each token's multiplier. Address mismatches throw; nothing is defaulted.
- **Hyperliquid:** `POST https://api.hyperliquid.xyz/info`; equity perps are on the builder dex `xyz` (names like `xyz:NVDA`): `metaAndAssetCtxs` with `dex: "xyz"` for marks, `candleSnapshot` (1h) for history back to 2026-09-22. Effective perp price = mark × token multiplier.
- **Uniswap v4:** pools found from `Initialize` events filtered to USDC/stock pairs (USDC is `currency0`); depth from `quoteExactInputSingle` over a $250–$250,000 sell ladder; Aerodrome v2 depth from constant-product reserves.

## Our contracts (Base mainnet, deployed 2026-11-21)

| Contract | Address | Deploy tx |
|---|---|---|
| `WeekendPrice` | `0x067e14720F9d702ad79c12EA93481390C5783Fc9` | `0x32e623197de0bb9469b46a4f5b937069306b7a42034adc8fd406f9998b58e519` |
| `PredictionLedger` | `0x6347416590C2F1634e2F60616911514fA1f541f7` | `0x047e6dff5269f69af3d874409ab65fd555563f9fe5622d072655b9a51fd8f111` |
| `WeekendGuard` | `0x47836d9C5650c130b578F1b731E34640069dBF83` | `0x87d4c933e6412a1d80e5bd9524b03bc74ae97d2a9bedb58ea2693e46aa1a6bc4` |

Deployer and publisher: `0x77b38588679a4bfA6DBC26bC81bD7ffD522A1516`. Confirmed on chain after deploy: both contracts' `publisher()` equals that address, `staleAfter` is 21600, the ledger's reference feed is the NVDAc feed, the guard's `weekendPrice` is the `WeekendPrice` address and `pauseGapBps` is 500. `DemoMarket` is fork-only and not deployed. Verified on Sourcify with an exact match for all three (jobs `a8425e2e-…`, `8835f9b7-…`, `7b1c9727-…`); Etherscan's free API does not cover Base, so Basescan shows no source. The publisher went live on 2026-11-21 10:37 UTC; its first post is `0x714245be3893679ddc5132b2e30dafc9317785889a161ac1d1d531a1929db978` (8 tokens, 796,250 gas).

x402 settlement transactions on Base mainnet (one request to each paid endpoint, Coinbase facilitator): `0xb6e403b2f25911ab012bdf2305ba45c346602482aa6b1e6adc743c741c04f4fb` and `0x9c4f5a33e8164ca5df43a506dc219f3026a8c40c0abb56244088b8186bec65dd`. The facilitator rejects a payment where payer and payee are the same address.

## Not confirmed

- **Submission cutoff time.** The Stocks Maxxing application form's conditions say: "Ends December 5, 2026, 11:59pm EST". That is Dec 6, 04:59 UTC (05:59 WAT). An earlier version of this repository said 23:59:59 UTC, which was wrong and had no source. Re-read the Official Rules (base.org/stocksmaxxing/rules) to confirm the time zone before relying on it, and submit well before it. The same conditions say projects that enable trading for U.S. users are out of scope: Sunday Open is read-only information and does not enable trading.
- **Builder Code.** No code registered yet (codes come from the Base Dashboard, Project Settings). Onchain minting of codes is reported paused in Base's docs; attribution by code still works. The ERC-8021 suffix encoding in `src/repay.ts` is now **verified**: it equals the output of `ox`'s `Attribution.toDataSuffix` (the library Base's docs recommend) for several codes, and decodes back with `Attribution.fromData` (`tests/repay.test.ts`). Layout: ASCII code | code length byte (after the code) | schema id `00` | 16-byte marker `0x80218021…`. Contracts ignore the trailing bytes, which `tests/prediction`/Foundry confirm for our ledger.
- **Collateral factors, caps, max draw.** The Spoke's live values are read on chain by the code; the table of ARFC launch values that used to be here has been removed because it was not what the code uses. The USDC draw cap (21M) and add cap are not read by any code path.
- **The expansion ARFC tokens** (NFLXc, ORCLc, PLTRc, AMDc, NOWc, MSTRc) are not in the Spoke yet; SPCXc (reserve 8) is.
- **Dividend multiplier changes.** The backtest uses today's multiplier for historical perp marks; changes in the period are not reconstructed.
