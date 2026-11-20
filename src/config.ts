import type { TokenMetadata } from './types.ts';

export const BASE_CHAIN_ID = 8453;

export const CONTRACT_ADDRESSES = {
  EQUITIES_HUB: '0x2Cd40DFF9f2F74e8765dA148102b6668A5e9778A' as `0x${string}`,
  MAG7_SPOKE: '0xaBaf048fD7675Ea34a84332371ffd5D55E322A47' as `0x${string}`,
  B20_FACTORY: '0xB20f000000000000000000000000000000000000' as `0x${string}`,
  USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as `0x${string}`,
  SECURITY_COUNCIL: '0x187AAE17d4931310B3fc75743e7F16Bdc9eD77e9' as `0x${string}`,
  EXECUTOR: '0xA9D9923A1ADC1200771aaaA38CFeD6A5b8483d70' as `0x${string}`,
};

export const MAG7_TOKENS: Record<string, TokenMetadata> = {
  AAPLc: {
    ticker: 'AAPLc',
    name: 'Apple Inc. Tokenized Stock',
    address: '0xb200000000000000000000C2e324d24d7eEcd1fb',
    decimals: 18,
    collateralFactor: 0.78,
    maxDrawCap: 3_500_000,
  },
  AMZNc: {
    ticker: 'AMZNc',
    name: 'Amazon.com Inc. Tokenized Stock',
    address: '0xb20000000000000000000000000000000000302A',
    decimals: 18,
    collateralFactor: 0.73,
    maxDrawCap: 3_000_000,
  },
  GOOGLc: {
    ticker: 'GOOGLc',
    name: 'Alphabet Inc. Tokenized Stock',
    address: '0xb2000000000000000000000000000000000058B7',
    decimals: 18,
    collateralFactor: 0.76,
    maxDrawCap: 3_000_000,
  },
  METAc: {
    ticker: 'METAc',
    name: 'Meta Platforms Inc. Tokenized Stock',
    address: '0xb20000000000000000000000000000000000707C',
    decimals: 18,
    collateralFactor: 0.65,
    maxDrawCap: 3_000_000,
  },
  MSFTc: {
    ticker: 'MSFTc',
    name: 'Microsoft Corp. Tokenized Stock',
    address: '0xb20000000000000000000000000000000000845B',
    decimals: 18,
    collateralFactor: 0.79,
    maxDrawCap: 3_500_000,
  },
  NVDAc: {
    ticker: 'NVDAc',
    name: 'NVIDIA Corp. Tokenized Stock',
    address: '0xb20000000000000000000000000000000000108C',
    decimals: 18,
    collateralFactor: 0.70,
    maxDrawCap: 3_500_000,
  },
  TSLAc: {
    ticker: 'TSLAc',
    name: 'Tesla Inc. Tokenized Stock',
    address: '0xb2000000000000000000000000000000000021A4',
    decimals: 18,
    collateralFactor: 0.65,
    maxDrawCap: 3_000_000,
  },
};

export const SPOKE_LIQUIDATION_CONFIG = {
  TARGET_HEALTH_FACTOR: 1.24,
  MAX_LIQUIDATION_BONUS: 0.055, // 5.5%
  LIQUIDATION_BONUS_FACTOR: 0.90, // 90%
  HEALTH_FACTOR_MAX_BONUS: 0.90,
  LIQUIDATION_PROTOCOL_FEE: 0.10, // 10%
  USDC_DRAW_CAP: 21_000_000,
  USDC_ADD_CAP: 32_000_000,
};

export const API_ENDPOINTS = {
  TOKENIZED_STOCKS: process.env.TOKENIZED_STOCKS_API_URL || 'https://api.coinbase.com/v1/tokenized-stocks',
  HYPERLIQUID: process.env.HYPERLIQUID_API_URL || 'https://api.hyperliquid.xyz/info',
  BASE_RPC: process.env.BASE_RPC_URL || 'https://mainnet.base.org',
};
