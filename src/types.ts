export interface TokenMetadata {
  address: `0x${string}`;
  ticker: string;
  name: string;
  decimals: number;
  priceFeed: `0x${string}`; // Chainlink feed (8 decimals)
  reserveId: number; // reserve id in the MAG7 Spoke
  collateralFactor: number; // UNVERIFIED placeholder; read from Spoke config
  maxDrawCap: number; // in USD
}

export interface OracleFeedData {
  tokenAddress: `0x${string}`;
  ticker: string;
  price: number; // In USD, e.g. 142.50
  rawAnswer: bigint;
  decimals: number;
  updatedAt: number; // Unix timestamp
  isFrozen: boolean;
}

export interface DexPoolDepth {
  tokenAddress: `0x${string}`;
  ticker: string;
  dex: 'Aerodrome' | 'Uniswap_v4';
  poolAddress: string; // pool contract (Aerodrome) or poolId (Uniswap v4)
  feePips: number | 'dynamic';
  hooks?: `0x${string}`;
  spotPrice: number; // USDC per token from the pool's own state (no TWAP exists on-chain for v4)
  /** USDC received selling the token until execution shortfall vs spot (incl. fees) reaches 2%. Measured, not assumed. */
  depth2PercentUSDC: number;
  depthMethod: 'quoter' | 'constant-product';
  /** True if this pool is used as a price signal: fee < 1% and depth >= MIN_POOL_DEPTH_USD. */
  qualifies: boolean;
  disqualifiedReason?: string;
}

export interface TokenSignalStatus {
  available: boolean;
  reason?: string;
}

export interface ShadowPriceResult {
  tokenAddress: `0x${string}`;
  ticker: string;
  fridayFrozenPrice: number;
  shadowPrice: number;
  gapPercent: number; // (shadowPrice - fridayFrozenPrice) / fridayFrozenPrice * 100
  spreadBandPercent: number;
  sources: {
    aerodromeSpot?: number;
    uniswapV4Spot?: number;
    hyperliquidPerp?: number; // mark x Coinbase multiplier
  };
  disagreementFlag: boolean; // true if sources disagree > 1%
  /** Number of independent signals behind the price (DEX pools and the perp mark). */
  sourceCount: number;
  /** True when fewer than two signals are live: the price must not be relied on. */
  lowConfidence: boolean;
  /** Whether each DEX signal is a 30-minute TWAP of recorded samples or a single spot reading. */
  basis: { aerodrome?: 'twap30m' | 'spot'; uniswapV4?: 'twap30m' | 'spot' };
}

export interface BorrowerCollateral {
  tokenAddress: `0x${string}`;
  ticker: string;
  rawAmount: bigint;
  uiAmount: number;
  priceUSD: number; // price used for valuation: the weekend / scenario price
  fridayPriceUSD: number; // the frozen Chainlink price the Spoke currently uses
  valueUSD: number;
  collateralFactor: number;
  maxLiquidationBonus: number; // fraction, read from the Spoke per reserve (e.g. 0.055)
  liquidationFee: number; // fraction of the bonus routed to the protocol (e.g. 0.10)
  weightedValueUSD: number; // valueUSD * collateralFactor
}

export interface BorrowerPosition {
  borrower: `0x${string}`;
  debtUSDC: number; // raw debt divided by 1e6
  collaterals: BorrowerCollateral[];
  totalCollateralUSD: number;
  totalWeightedCollateralUSD: number;
  onChainHealthFactor: number; // computed at Friday frozen price
  shadowHealthFactor: number; // computed at weekend shadow price
  simulatedHealthFactor?: number; // computed at user dial-in gap price
  isLiquidatableAtOpen: boolean; // true if shadowHealthFactor < 1.0
  spokeHealthFactor?: number; // HF as reported by Spoke.getUserAccountData (ground truth)
}

export interface LiquidationSimulationResult {
  borrower: `0x${string}`;
  initialHF: number;
  postHF: number; // should be target HF 1.24
  repayDebtUSDC: number;
  seizedCollateralTicker: string;
  seizedCollateralToken: `0x${string}`;
  seizedCollateralAmountUI: number;
  seizedCollateralValueUSD: number;
  bonusPercent: number; // e.g. 5.5%
  protocolFeeUSDC: number;
}

export interface SundayOpenAggregateSimulation {
  totalPositionsEvaluated: number;
  liquidatableCount: number;
  /** Each position under 1.0 with its simulated liquidation (first round). */
  liquidations: LiquidationSimulationResult[];
  totalDebtLiquidatableUSDC: number;
  totalRepayRequiredUSDC: number;
  seizedByToken: Record<string, {
    ticker: string;
    tokenAddress: `0x${string}`;
    totalSeizedUI: number;
    totalSeizedUSD: number;
    available2PercentDepthUSDC: number;
    depthAbsorptionRatio: number; // totalSeizedUSD / available2PercentDepthUSDC
    canAbsorb: boolean; // depthAbsorptionRatio <= 1.0
  }>;
  secondRoundLiquidations: LiquidationSimulationResult[];
  timestamp: number;
  assumptions: string[];
}
