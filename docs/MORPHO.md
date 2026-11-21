# Using the weekend guard with a single-price market (Morpho Blue)

**For:** curators and risk teams running lending markets on tokenized stocks, and anyone who has to decide whether `WeekendGuard` can plug into their market.
**Short answer:** not as it stands in a market with one oracle price, like Morpho Blue. This note says why, what works today, and the smallest change that would make the guard safe to use.

## What the guard does

`WeekendGuard` exposes two prices. `borrowPrice(token)` is Chainlink on weekdays and, during a freeze, the lower of Chainlink and our weekend price (only if that price is fresh and has at least two sources). `liquidationPrice(token)` is always exactly Chainlink. It also exposes `borrowPaused(token)`. The safety property, fuzz-tested over 5,000 runs: `borrowPrice ≤ liquidationPrice`, and `liquidationPrice` is never changed. So the guard can make new borrowing stricter, and it can never create a liquidation. The worst a manipulated weekend price can do is pause new borrowing for the weekend.

## Why a Morpho Blue market can't use it directly

A Morpho Blue market has one oracle, fixed in its market parameters. `price()` returns the price of the collateral in loan-token terms, scaled by 1e36. The same call is used for the health check on `borrow` and `withdrawCollateral`, and for `liquidate`: it decides whether a position can be liquidated and converts the amounts seized and repaid. (Source: Morpho's [oracle docs](https://docs.morpho.org/get-started/resources/contracts/oracles/) and [`Morpho.sol`](https://github.com/morpho-org/morpho-blue/blob/main/src/Morpho.sol).) Whether the oracle address can be swapped for an existing market follows from the market ID being derived from the parameters; I have not found that stated in Morpho's docs, so treat it as my reading.

That leaves two bad choices for an oracle wrapping the guard:

| Oracle returns | Borrowing | Liquidations |
|---|---|---|
| Chainlink only | Unprotected on weekends (today's problem) | Correct |
| `min(Chainlink, weekend price)` | Stricter on weekends | **Also at the weekend price.** A publisher key compromise, or a pushed thin pool that survives the median, can make healthy loans liquidatable. This breaks the guard's core promise. |

## What works today, without any protocol change

**Use the vault layer to pause new borrowing.** Borrowers can only borrow what the market has in available liquidity. A MetaMorpho vault's curator can lower a market's supply cap and its allocator can `reallocate` liquidity out of the market, so the stock-collateral market has little or nothing left to lend. Per the MetaMorpho code and Morpho's docs, lowering a cap takes effect immediately while raising one waits for the timelock, so a pause is cheap and a reopen is deliberate. Existing positions are untouched and liquidations keep using the oracle (Chainlink). ([MetaMorpho](https://github.com/morpho-org/metamorpho), [Public Allocator docs](https://docs.morpho.org/curate/tutorials-v2/public-allocator/).)

A keeper reads `borrowPaused(token)` (or `WeekendPrice.latest(token)` directly), lowers the cap on Friday evening or when the weekend gap passes a threshold, and restores it after the feed reopens. Limits: it works per vault, so it doesn't cover liquidity supplied directly to the market or by other vaults; it needs the allocator role and a trusted keeper; and it pauses all new borrowing against that collateral, not just the risky part. **This keeper is not built.** It is the smallest next step, and I would build it against a fork first.

## The smallest protocol change that makes the guard safe

Give a market a second, optional price used only on the way in:

```solidity
interface IBorrowOracle { function borrowPrice() external view returns (uint256); } // 1e36, same scale as price()
```

- `borrow` and `withdrawCollateral` check health with `min(price(), borrowPrice())` and revert if the market is paused.
- `liquidate` keeps using `price()` only.

The invariant to insist on from any implementation of the second oracle is the guard's own: `borrowPrice() ≤ price()` at all times. That is a one-line check and fuzzable. Morpho Blue is immutable, so this would be a change for a future version or a different lending app, not something to retrofit.

## The risk that stays on the liquidation side

Morpho's oracle docs say a market's oracle should not be able to change instantly by more than a factor of LLTV × LIF, or bad debt can appear. That is exactly what a Sunday-night reopen can do: the feed restarts and every loan reprices in one step. With the liquidation incentive factor LIF = min(1.15, 1/(0.3·LLTV + 0.7)) (my recollection of Morpho Blue's formula; I could not confirm it from the sources I read, so check it against the contract), the one-step drop that starts to leave bad debt is:

| LLTV | LIF | One-step drop that leaves bad debt |
|---|---|---|
| 0.65 | 1.117 | 27.4% |
| 0.70 | 1.099 | 23.1% |
| 0.77 | 1.074 | 17.3% |
| 0.86 | 1.044 | 10.2% |

These are the loan-level thresholds with no other buffer. In the Aave V4 MAG7 Spoke the nearest loan to liquidation sits 1.6% to 8.7% away from 1.0 depending on the weekend, and Sunday Open's backtest shows the margin shrinking as the book grew ([README](../README.md)). A Morpho market with a high LLTV on a stock has less room than that. The guard doesn't change this: it only stops new borrowing from adding to it during the freeze.

## What I'd ask a Morpho curator to decide

1. Is a vault-level cap pause acceptable, given its limits above?
2. Would they run the keeper, or want it as a contract (a guard-aware allocator)?
3. Is a second borrow-side oracle something Morpho would consider for a later version? If so, the interface above is a starting point, and the fuzz test for `borrowPrice ≤ price` is ready to reuse.

Nothing here is investment advice, and none of it has been run against a real Morpho market. The MetaMorpho cap behaviour comes from its code and docs as I read them; the keeper and the second oracle are proposals, not built.
