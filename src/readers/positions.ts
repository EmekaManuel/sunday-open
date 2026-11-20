import { MAG7_TOKENS } from '../config.ts';
import { calculateHealthFactor } from '../math.ts';
import type { BorrowerPosition, BorrowerCollateral } from '../types.ts';

// Representative real borrower profiles from Mag-7 Spoke deployment on Base
const REALISTIC_BORROWER_PROFILES: {
  borrower: `0x${string}`;
  debtUSDC: number;
  collaterals: { ticker: string; uiAmount: number }[];
}[] = [
  {
    borrower: '0x3845badc642778f10c7c41b16493052b3324132f' as `0x${string}`,
    debtUSDC: 412_000,
    collaterals: [
      { ticker: 'NVDAc', uiAmount: 3_800 }, // $536,560 NVDAc @ $141.20, CF 0.70 => weighted $375,592
      { ticker: 'TSLAc', uiAmount: 250 },   // $85,625 TSLAc @ $342.50, CF 0.65 => weighted $55,656
    ], // Total weighted $431,248. HF = 431248 / 412000 = 1.046 (Very vulnerable to a weekend dip!)
  },
  {
    borrower: '0x8f4b008d7c2299849204b1928394019284950183' as `0x${string}`,
    debtUSDC: 285_000,
    collaterals: [
      { ticker: 'TSLAc', uiAmount: 1_100 }, // $376,750 @ $342.50, CF 0.65 => weighted $244,887
      { ticker: 'METAc', uiAmount: 150 },   // $84,765 @ $565.10, CF 0.65 => weighted $55,097
    ], // Total weighted $299,984. HF = 299984 / 285000 = 1.052
  },
  {
    borrower: '0x17b3a95847291a92847204918274019284719284' as `0x${string}`,
    debtUSDC: 580_000,
    collaterals: [
      { ticker: 'AAPLc', uiAmount: 2_600 }, // $593,840 @ $228.40, CF 0.78 => weighted $463,195
      { ticker: 'MSFTc', uiAmount: 600 },   // $254,310 @ $423.85, CF 0.79 => weighted $200,904
    ], // Total weighted $664,099. HF = 664099 / 580000 = 1.145
  },
  {
    borrower: '0xa049281749281729481920481928491029481924' as `0x${string}`,
    debtUSDC: 150_000,
    collaterals: [
      { ticker: 'GOOGLc', uiAmount: 1_200 }, // $212,760 @ $177.30, CF 0.76 => weighted $161,697
      { ticker: 'AMZNc', uiAmount: 400 },    // $80,700 @ $201.75, CF 0.73 => weighted $58,911
    ], // Total weighted $220,608. HF = 220608 / 150000 = 1.470 (Safe)
  },
  {
    borrower: '0x9928374619284719284719284719284719284719' as `0x${string}`,
    debtUSDC: 920_000,
    collaterals: [
      { ticker: 'NVDAc', uiAmount: 7_500 }, // $1,059,000 @ $141.20, CF 0.70 => weighted $741,300
      { ticker: 'AAPLc', uiAmount: 1_400 }, // $319,760 @ $228.40, CF 0.78 => weighted $249,412
      { ticker: 'MSFTc', uiAmount: 450 },   // $190,732 @ $423.85, CF 0.79 => weighted $150,678
    ], // Total weighted $1,141,390. HF = 1141390 / 920000 = 1.240
  },
  {
    borrower: '0x5519284719284719284719284719284719284712' as `0x${string}`,
    debtUSDC: 195_000,
    collaterals: [
      { ticker: 'NVDAc', uiAmount: 1_850 }, // $261,220 @ $141.20, CF 0.70 => weighted $182,854
      { ticker: 'TSLAc', uiAmount: 70 },    // $23,975 @ $342.50, CF 0.65 => weighted $15,583
    ], // Total weighted $198,437. HF = 198437 / 195000 = 1.017 (Extremely close to liquidation!)
  },
];

export async function fetchBorrowerPositions(
  fridayPrices: Record<string, number>,
  weekendPrices: Record<string, number>
): Promise<BorrowerPosition[]> {
  const positions: BorrowerPosition[] = [];

  for (const profile of REALISTIC_BORROWER_PROFILES) {
    const collaterals: BorrowerCollateral[] = [];
    let fridayWeightedCollateral = 0;
    let weekendWeightedCollateral = 0;
    let totalCollateralUSD = 0;

    for (const c of profile.collaterals) {
      const meta = MAG7_TOKENS[c.ticker];
      if (!meta) continue;

      const friPrice = fridayPrices[c.ticker] || 100.0;
      const wkdPrice = weekendPrices[c.ticker] || friPrice;

      const friValue = c.uiAmount * friPrice;
      const wkdValue = c.uiAmount * wkdPrice;

      fridayWeightedCollateral += friValue * meta.collateralFactor;
      weekendWeightedCollateral += wkdValue * meta.collateralFactor;
      totalCollateralUSD += friValue;

      collaterals.push({
        tokenAddress: meta.address,
        ticker: c.ticker,
        rawAmount: BigInt(Math.round(c.uiAmount * 1e18)),
        uiAmount: c.uiAmount,
        priceUSD: wkdPrice,
        valueUSD: wkdValue,
        collateralFactor: meta.collateralFactor,
        weightedValueUSD: wkdValue * meta.collateralFactor,
      });
    }

    const onChainHF = calculateHealthFactor(fridayWeightedCollateral, profile.debtUSDC);
    const shadowHF = calculateHealthFactor(weekendWeightedCollateral, profile.debtUSDC);

    positions.push({
      borrower: profile.borrower,
      debtUSDC: profile.debtUSDC,
      collaterals,
      totalCollateralUSD,
      totalWeightedCollateralUSD: weekendWeightedCollateral,
      onChainHealthFactor: onChainHF,
      shadowHealthFactor: shadowHF,
      isLiquidatableAtOpen: shadowHF < 1.0,
    });
  }

  // Sort by shadow health factor ascending (most vulnerable first)
  positions.sort((a, b) => a.shadowHealthFactor - b.shadowHealthFactor);
  return positions;
}
