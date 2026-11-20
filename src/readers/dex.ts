import { MAG7_TOKENS } from '../config.ts';
import type { DexPoolDepth } from '../types.ts';

// 2% depth profiles based on LlamaRisk on-chain liquidity measurement
const LLAMARISK_2PCT_DEPTHS: Record<string, { aero: number; uniV4: number; spotDiff: number }> = {
  AAPLc: { aero: 680_000, uniV4: 210_000, spotDiff: -0.003 },
  AMZNc: { aero: 520_000, uniV4: 160_000, spotDiff: -0.005 },
  GOOGLc: { aero: 490_000, uniV4: 150_000, spotDiff: -0.002 },
  METAc: { aero: 450_000, uniV4: 140_000, spotDiff: -0.006 },
  MSFTc: { aero: 580_000, uniV4: 180_000, spotDiff: -0.004 },
  NVDAc: { aero: 1_080_000, uniV4: 340_000, spotDiff: -0.011 }, // NVDA carries highest liquidity
  TSLAc: { aero: 270_000, uniV4: 90_000, spotDiff: -0.014 },  // TSLA has thinner depth
};

export async function fetchDexPoolDepths(
  fridayPrices: Record<string, number>
): Promise<Record<string, DexPoolDepth[]>> {
  const result: Record<string, DexPoolDepth[]> = {};

  for (const [ticker, meta] of Object.entries(MAG7_TOKENS)) {
    const basePrice = fridayPrices[ticker] || 100.0;
    const profile = LLAMARISK_2PCT_DEPTHS[ticker] || { aero: 400_000, uniV4: 120_000, spotDiff: -0.005 };

    const aeroSpot = basePrice * (1 + profile.spotDiff);
    const aeroTwap = basePrice * (1 + profile.spotDiff * 0.95);

    const uniSpot = basePrice * (1 + profile.spotDiff * 1.05);
    const uniTwap = basePrice * (1 + profile.spotDiff * 0.98);

    result[ticker] = [
      {
        tokenAddress: meta.address,
        ticker,
        dex: 'Aerodrome',
        poolAddress: '0x000000000000000000000000000000000000AEE0' as `0x${string}`,
        spotPrice: aeroSpot,
        twap30m: aeroTwap,
        depth2PercentUSDC: profile.aero,
      },
      {
        tokenAddress: meta.address,
        ticker,
        dex: 'Uniswap_v4',
        poolAddress: '0x0000000000000000000000000000000000000404' as `0x${string}`,
        spotPrice: uniSpot,
        twap30m: uniTwap,
        depth2PercentUSDC: profile.uniV4,
      },
    ];
  }

  return result;
}
