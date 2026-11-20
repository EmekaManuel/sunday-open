export interface TokenMetadata {
  address: `0x${string}`;
  ticker: string;
  name: string;
  decimals: number;
  collateralFactor: number; // e.g. 0.70 for NVDAc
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
  poolAddress: `0x${string}`;
  spotPrice: number;
  twap30m: number;
  depth2PercentUSDC: number; // USDC received within 2% price impact
}

export interface PerpMarkData {
  ticker: string;
  markPriceUSD: number; // underlying stock price (e.g. NVDA)
  multiplier: number; // WAD multiplier e.g. 1.002
  effectivePriceUSD: number; // markPriceUSD * multiplier
  updatedAt: number;
}

export interface ShadowPriceResult {
  tokenAddress: `0x${string}`;
  ticker: string;
  fridayFrozenPrice: number;
  shadowPrice: number;
  gapPercent: number; // (shadowPrice - fridayFrozenPrice) / fridayFrozenPrice * 100
  spreadBandPercent: number;
  sources: {
    aerodromeTwap?: number;
    uniswapV4Twap?: number;
    hyperliquidPerp?: number;
  };
  disagreementFlag: boolean; // true if sources disagree > 1%
}

export interface BorrowerCollateral {
  tokenAddress: `0x${string}`;
  ticker: string;
  rawAmount: bigint;
  uiAmount: number;
  priceUSD: number;
  valueUSD: number;
  collateralFactor: number;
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
