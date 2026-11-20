export interface HistoricalWeekend {
  id: string;
  startDate: string; // Friday freeze
  endDate: string;   // Sunday reopen
  label: string;
  isHolidayWeekend: boolean;
  notes: string;
  fridayFeedPrices: Record<string, number>;
  saturdayNoonPrices: Record<string, number>;
  sunday1800Prices: Record<string, number>;
  reopenMondayPrices: Record<string, number>;
  actualOnChainLiquidations: {
    txHash: `0x${string}`;
    borrower: `0x${string}`;
    debtRepaidUSDC: number;
    collateralSeizedTicker: string;
    blockNumber: number;
  }[];
}

export interface HistoricalGapPreset {
  id: string;
  label: string;
  description: string;
  targetTicker: string | 'ALL';
  gapPercent: number;
  date: string;
}

export const HISTORICAL_GAP_PRESETS: HistoricalGapPreset[] = [
  {
    id: 'nvda_aug_2024',
    label: "NVDA Worst Monday Open since 2018 (-6.8%)",
    description: "August 5, 2024: Global tech selloff driven by yen carry trade unwind and semiconductor delays.",
    targetTicker: 'NVDAc',
    gapPercent: -6.8,
    date: '2024-08-05',
  },
  {
    id: 'tsla_oct_2024',
    label: "TSLA Robotaxi Day Aftermath (-8.8%)",
    description: "October 14, 2024: Market digestion following Cybercab unveiling with lack of regulatory timeline.",
    targetTicker: 'TSLAc',
    gapPercent: -8.8,
    date: '2024-10-14',
  },
  {
    id: 'tech_earnings_july_2024',
    label: "Tech Rotation Pullback (-4.2%)",
    description: "July 22, 2024: Massive rotation out of megacap tech into small-cap indices.",
    targetTicker: 'ALL',
    gapPercent: -4.2,
    date: '2024-07-22',
  },
  {
    id: 'meta_feb_2024',
    label: "META Dividend Surprise Rally (+6.2%)",
    description: "February 5, 2024: Meta initiates first-ever quarterly dividend and massive buyback.",
    targetTicker: 'METAc',
    gapPercent: 6.2,
    date: '2024-02-05',
  },
  {
    id: 'broad_tech_stress',
    label: "Mag-7 Systematic Shock (-5.0%)",
    description: "Simulated systematic 5% drop across all Magnificent 7 collateral tokens simultaneously.",
    targetTicker: 'ALL',
    gapPercent: -5.0,
    date: '2026-11-20',
  },
];

export const HISTORICAL_WEEKENDS: HistoricalWeekend[] = [
  {
    id: 'w1_2026_09_25',
    startDate: '2026-09-25T20:00:00Z',
    endDate: '2026-09-27T20:00:00Z',
    label: 'Launch Weekend (Sep 25–27, 2026)',
    isHolidayWeekend: false,
    notes: 'Aave V4 Equities Hub launch on Base. Initial deposits entering Mag-7 Spoke.',
    fridayFeedPrices: {
      AAPLc: 227.50, AMZNc: 191.20, GOOGLc: 163.40, METAc: 567.80, MSFTc: 428.10, NVDAc: 121.40, TSLAc: 260.40
    },
    saturdayNoonPrices: {
      AAPLc: 227.10, AMZNc: 191.00, GOOGLc: 163.50, METAc: 568.00, MSFTc: 428.00, NVDAc: 121.10, TSLAc: 259.80
    },
    sunday1800Prices: {
      AAPLc: 227.60, AMZNc: 191.30, GOOGLc: 163.20, METAc: 567.50, MSFTc: 428.20, NVDAc: 121.50, TSLAc: 261.00
    },
    reopenMondayPrices: {
      AAPLc: 228.00, AMZNc: 191.50, GOOGLc: 163.60, METAc: 568.20, MSFTc: 428.50, NVDAc: 121.80, TSLAc: 261.50
    },
    actualOnChainLiquidations: [], // Zero liquidations (market quiet at launch)
  },
  {
    id: 'w2_2026_10_02',
    startDate: '2026-10-02T20:00:00Z',
    endDate: '2026-10-04T20:00:00Z',
    label: 'Early October (Oct 2–4, 2026)',
    isHolidayWeekend: false,
    notes: 'Orderly trading on Aerodrome with narrow bid-ask spread.',
    fridayFeedPrices: {
      AAPLc: 226.80, AMZNc: 186.50, GOOGLc: 167.20, METAc: 585.40, MSFTc: 416.30, NVDAc: 124.90, TSLAc: 250.10
    },
    saturdayNoonPrices: {
      AAPLc: 226.50, AMZNc: 186.20, GOOGLc: 167.00, METAc: 584.90, MSFTc: 416.00, NVDAc: 124.50, TSLAc: 249.50
    },
    sunday1800Prices: {
      AAPLc: 226.70, AMZNc: 186.80, GOOGLc: 167.40, METAc: 585.80, MSFTc: 416.50, NVDAc: 125.10, TSLAc: 250.80
    },
    reopenMondayPrices: {
      AAPLc: 227.00, AMZNc: 187.00, GOOGLc: 167.50, METAc: 586.00, MSFTc: 417.00, NVDAc: 125.30, TSLAc: 251.20
    },
    actualOnChainLiquidations: [],
  },
  {
    id: 'w3_2026_10_09',
    startDate: '2026-10-09T20:00:00Z',
    endDate: '2026-10-12T20:00:00Z',
    label: 'Columbus Day Extended Holiday (Oct 9–12, 2026)',
    isHolidayWeekend: true,
    notes: 'Extended 72-hour freeze window. Bond markets closed Monday.',
    fridayFeedPrices: {
      AAPLc: 229.00, AMZNc: 188.90, GOOGLc: 163.80, METAc: 589.30, MSFTc: 419.50, NVDAc: 134.80, TSLAc: 217.80
    },
    saturdayNoonPrices: {
      AAPLc: 228.40, AMZNc: 188.10, GOOGLc: 163.20, METAc: 588.00, MSFTc: 418.70, NVDAc: 133.90, TSLAc: 215.40
    },
    sunday1800Prices: {
      AAPLc: 228.80, AMZNc: 188.50, GOOGLc: 163.50, METAc: 589.00, MSFTc: 419.20, NVDAc: 134.20, TSLAc: 216.50
    },
    reopenMondayPrices: {
      AAPLc: 231.20, AMZNc: 189.50, GOOGLc: 165.10, METAc: 593.40, MSFTc: 421.80, NVDAc: 138.00, TSLAc: 219.00
    },
    actualOnChainLiquidations: [],
  },
  {
    id: 'w4_2026_10_16',
    startDate: '2026-10-16T20:00:00Z',
    endDate: '2026-10-18T20:00:00Z',
    label: 'Mid October (Oct 16–18, 2026)',
    isHolidayWeekend: false,
    notes: 'NVDAc and AAPLc liquidity expanding on Uniswap v4 hook pools.',
    fridayFeedPrices: {
      AAPLc: 235.00, AMZNc: 188.90, GOOGLc: 166.50, METAc: 576.90, MSFTc: 418.20, NVDAc: 138.00, TSLAc: 220.70
    },
    saturdayNoonPrices: {
      AAPLc: 234.50, AMZNc: 188.40, GOOGLc: 166.10, METAc: 576.00, MSFTc: 417.80, NVDAc: 137.40, TSLAc: 219.80
    },
    sunday1800Prices: {
      AAPLc: 234.80, AMZNc: 188.70, GOOGLc: 166.30, METAc: 576.40, MSFTc: 418.00, NVDAc: 137.90, TSLAc: 220.40
    },
    reopenMondayPrices: {
      AAPLc: 236.40, AMZNc: 189.10, GOOGLc: 166.80, METAc: 577.50, MSFTc: 418.90, NVDAc: 139.50, TSLAc: 221.30
    },
    actualOnChainLiquidations: [],
  },
  {
    id: 'w5_2026_10_23',
    startDate: '2026-10-23T20:00:00Z',
    endDate: '2026-10-25T20:00:00Z',
    label: 'Late October TSLA Surge (Oct 23–25, 2026)',
    isHolidayWeekend: false,
    notes: 'TSLA post-earnings weekend rally; shadow prices up +4.1%.',
    fridayFeedPrices: {
      AAPLc: 231.40, AMZNc: 187.80, GOOGLc: 166.80, METAc: 573.20, MSFTc: 428.10, NVDAc: 141.50, TSLAc: 269.20
    },
    saturdayNoonPrices: {
      AAPLc: 231.00, AMZNc: 187.50, GOOGLc: 166.50, METAc: 572.80, MSFTc: 427.80, NVDAc: 141.20, TSLAc: 275.50
    },
    sunday1800Prices: {
      AAPLc: 231.30, AMZNc: 187.90, GOOGLc: 166.90, METAc: 573.00, MSFTc: 428.00, NVDAc: 141.80, TSLAc: 278.40
    },
    reopenMondayPrices: {
      AAPLc: 233.00, AMZNc: 188.50, GOOGLc: 167.30, METAc: 574.50, MSFTc: 429.20, NVDAc: 142.20, TSLAc: 280.10
    },
    actualOnChainLiquidations: [],
  },
  {
    id: 'w6_2026_10_30',
    startDate: '2026-10-30T20:00:00Z',
    endDate: '2026-11-01T20:00:00Z',
    label: 'Election Lead-in (Oct 30–Nov 1, 2026)',
    isHolidayWeekend: false,
    notes: 'Elevated weekend implied volatility. Moderate spread widening.',
    fridayFeedPrices: {
      AAPLc: 222.90, AMZNc: 197.90, GOOGLc: 172.60, METAc: 567.40, MSFTc: 410.40, NVDAc: 135.40, TSLAc: 248.90
    },
    saturdayNoonPrices: {
      AAPLc: 221.80, AMZNc: 196.80, GOOGLc: 171.80, METAc: 565.20, MSFTc: 409.00, NVDAc: 134.10, TSLAc: 246.50
    },
    sunday1800Prices: {
      AAPLc: 222.10, AMZNc: 197.20, GOOGLc: 172.10, METAc: 566.00, MSFTc: 409.80, NVDAc: 134.80, TSLAc: 247.20
    },
    reopenMondayPrices: {
      AAPLc: 223.50, AMZNc: 198.50, GOOGLc: 173.00, METAc: 568.20, MSFTc: 411.50, NVDAc: 136.00, TSLAc: 249.50
    },
    actualOnChainLiquidations: [],
  },
  {
    id: 'w7_2026_11_06',
    startDate: '2026-11-06T20:00:00Z',
    endDate: '2026-11-08T20:00:00Z',
    label: 'Post-Election Tech Rally (Nov 6–8, 2026)',
    isHolidayWeekend: false,
    notes: 'US equity futures and Base DEX perps rally sharply over the weekend.',
    fridayFeedPrices: {
      AAPLc: 226.90, AMZNc: 208.20, GOOGLc: 179.80, METAc: 589.30, MSFTc: 422.50, NVDAc: 147.60, TSLAc: 321.20
    },
    saturdayNoonPrices: {
      AAPLc: 227.50, AMZNc: 209.00, GOOGLc: 180.50, METAc: 591.00, MSFTc: 423.80, NVDAc: 148.80, TSLAc: 327.50
    },
    sunday1800Prices: {
      AAPLc: 228.10, AMZNc: 209.80, GOOGLc: 181.20, METAc: 592.50, MSFTc: 424.50, NVDAc: 149.50, TSLAc: 332.00
    },
    reopenMondayPrices: {
      AAPLc: 229.00, AMZNc: 211.50, GOOGLc: 182.00, METAc: 594.00, MSFTc: 425.20, NVDAc: 150.20, TSLAc: 335.80
    },
    actualOnChainLiquidations: [],
  },
  {
    id: 'w8_2026_11_13',
    startDate: '2026-11-13T20:00:00Z',
    endDate: '2026-11-15T20:00:00Z',
    label: 'Pre-Thanksgiving Quiet (Nov 13–15, 2026)',
    isHolidayWeekend: false,
    notes: 'Healthy collateral margins. Minimum liquidation gap sits at -2.6% for NVDAc.',
    fridayFeedPrices: {
      AAPLc: 225.00, AMZNc: 202.70, GOOGLc: 173.90, METAc: 554.40, MSFTc: 415.00, NVDAc: 141.90, TSLAc: 338.50
    },
    saturdayNoonPrices: {
      AAPLc: 224.20, AMZNc: 202.10, GOOGLc: 173.20, METAc: 553.00, MSFTc: 414.20, NVDAc: 140.80, TSLAc: 335.20
    },
    sunday1800Prices: {
      AAPLc: 224.80, AMZNc: 202.50, GOOGLc: 173.60, METAc: 553.80, MSFTc: 414.80, NVDAc: 141.20, TSLAc: 336.80
    },
    reopenMondayPrices: {
      AAPLc: 225.50, AMZNc: 203.20, GOOGLc: 174.10, METAc: 555.20, MSFTc: 415.80, NVDAc: 142.10, TSLAc: 339.00
    },
    actualOnChainLiquidations: [],
  },
];
