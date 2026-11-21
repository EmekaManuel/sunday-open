import type { TokenMetadata } from './types.ts';

export const BASE_CHAIN_ID = 8453;

export const CONTRACT_ADDRESSES = {
  EQUITIES_HUB: '0xa4d5947Eb727A052bae69C593FfC84247EC9864E' as `0x${string}`,
  MAG7_SPOKE: '0x17905Db0e4A3514467539956c084180616AE7B8D' as `0x${string}`,
  USDC_SPOKE: '0x5F8d0102F5B51Fae6DE9d2F2561bda63Fb5Db674' as `0x${string}`,
  ACCESS_MANAGER: '0x4010C94698EDE9d895814502B6EB122D764a1Cc6' as `0x${string}`,
  TOKEN_REGISTRY: '0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD' as `0x${string}`,
  USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as `0x${string}`,
  SECURITY_COUNCIL: '0x187AAE17d4931310B3fc75743e7F16Bdc9eD77e9' as `0x${string}`,
  EXECUTOR: '0xA9D9923A1ADC1200771aaaA38CFeD6A5b8483d70' as `0x${string}`,
};

export const MAG7_TOKENS: Record<string, TokenMetadata> = {
  AAPLc: {
    ticker: 'AAPLc',
    name: 'Apple Inc. Tokenized Stock',
    address: '0xb200000000000000000000C2e324d24d7eEcd1fb',
    decimals: 8,
    priceFeed: '0x787f13dEa48Db0897CbCDD985de77809D837F988' as `0x${string}`,
    reserveId: 0,
    collateralFactor: 0.78,
    maxDrawCap: 3_500_000,
  },
  AMZNc: {
    ticker: 'AMZNc',
    name: 'Amazon.com Inc. Tokenized Stock',
    address: '0xb200000000000000000000d9192b6B456483C2E8',
    decimals: 8,
    priceFeed: '0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295' as `0x${string}`,
    reserveId: 1,
    collateralFactor: 0.73,
    maxDrawCap: 3_000_000,
  },
  GOOGLc: {
    ticker: 'GOOGLc',
    name: 'Alphabet Inc. Tokenized Stock',
    address: '0xb2000000000000000000002D0BA3164cc74f58B7',
    decimals: 8,
    priceFeed: '0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2' as `0x${string}`,
    reserveId: 2,
    collateralFactor: 0.76,
    maxDrawCap: 3_000_000,
  },
  METAc: {
    ticker: 'METAc',
    name: 'Meta Platforms Inc. Tokenized Stock',
    address: '0xb2000000000000000000008bC8786B856E61707C',
    decimals: 8,
    priceFeed: '0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D' as `0x${string}`,
    reserveId: 3,
    collateralFactor: 0.65,
    maxDrawCap: 3_000_000,
  },
  MSFTc: {
    ticker: 'MSFTc',
    name: 'Microsoft Corp. Tokenized Stock',
    address: '0xB200000000000000000000Ab99cFa739E253872B',
    decimals: 8,
    priceFeed: '0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c' as `0x${string}`,
    reserveId: 4,
    collateralFactor: 0.79,
    maxDrawCap: 3_500_000,
  },
  NVDAc: {
    ticker: 'NVDAc',
    name: 'NVIDIA Corp. Tokenized Stock',
    address: '0xB20000000000000000000078ee7ce2fE4908108C',
    decimals: 8,
    priceFeed: '0x04689a41629776563E6822F76f2e57D148d28513' as `0x${string}`,
    reserveId: 5,
    collateralFactor: 0.70,
    maxDrawCap: 3_500_000,
  },
  TSLAc: {
    ticker: 'TSLAc',
    name: 'Tesla Inc. Tokenized Stock',
    address: '0xb2000000000000000000001e800a7f5189430cD0',
    decimals: 8,
    priceFeed: '0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4' as `0x${string}`,
    reserveId: 6,
    collateralFactor: 0.65,
    maxDrawCap: 3_000_000,
  },
};

export const SPCXC_TOKEN: TokenMetadata = {
  ticker: 'SPCXc',
  name: 'SPCX Tokenized Stock',
  address: '0xb2000000000000000000007b9fcbd005511acbd5',
  decimals: 8,
  priceFeed: '0x6A634B235903C4ad6376892180d6fF8612e3Fa68' as `0x${string}`,
  reserveId: 8,
  collateralFactor: 0.55, // confirm on-chain: positions reader reads the live value
  maxDrawCap: 0,
};
MAG7_TOKENS.SPCXc = SPCXC_TOKEN;

/** Reserve ids in the MAG7 Spoke (verified on-chain: getReserve(i)). */
export const USDC_RESERVE_ID = 7;
export const SPOKE_DEPLOY_BLOCK = 51_478_830; // first block with code (binary search over eth_getCode)

/** Spoke.DUST_LIQUIDATION_THRESHOLD = 1000e26 (aave-v4 LiquidationLogic.sol): leftover collateral or debt below $1,000 is not allowed. */
export const DUST_LIQUIDATION_THRESHOLD_USD = 1000;

export const SPOKE_LIQUIDATION_CONFIG = {
  TARGET_HEALTH_FACTOR: 1.24,
  MAX_LIQUIDATION_BONUS: 0.055, // 5.5%
  LIQUIDATION_BONUS_FACTOR: 0.90, // 90%
  HEALTH_FACTOR_MAX_BONUS: 0.90,
  LIQUIDATION_PROTOCOL_FEE: 0.10, // 10%
  // Parameters below are placeholders until read on-chain (see reader); do not cite as sourced.
  USDC_DRAW_CAP: 21_000_000,
  USDC_ADD_CAP: 32_000_000,
};

export const API_ENDPOINTS = {
  TOKENIZED_STOCKS: process.env.TOKENIZED_STOCKS_API_URL || 'https://api.coinbase.com/v1/tokenized-stocks',
  HYPERLIQUID: process.env.HYPERLIQUID_API_URL || 'https://api.hyperliquid.xyz/info',
  BASE_RPC: process.env.BASE_RPC_URL || 'https://mainnet.base.org',
  // eth_getLogs over wide ranges: the free Alchemy tier caps at 10 blocks, publicnode allows 10k.
  BASE_LOGS_RPC: process.env.BASE_LOGS_RPC_URL || 'https://base-rpc.publicnode.com',
  /** Heavy bulk reads (positions, DEX quotes) prefer this endpoint and fail over to BASE_RPC. */
  BASE_BULK_RPC: process.env.BASE_BULK_RPC_URL || process.env.BASE_LOGS_RPC_URL || 'https://base-rpc.publicnode.com',
};
