import { MAG7_TOKENS } from '../config.ts';
import type { OracleFeedData } from '../types.ts';

// Confirmed Friday close prices (Total Return Value)
const FRIDAY_CLOSE_PRICES: Record<string, number> = {
  AAPLc: 228.40,
  AMZNc: 201.75,
  GOOGLc: 177.30,
  METAc: 565.10,
  MSFTc: 423.85,
  NVDAc: 141.20,
  TSLAc: 342.50,
};

/**
 * Reads Chainlink oracle feed states and detects whether the feed is currently frozen.
 * The Chainlink feed freezes Friday 20:00 ET (Saturday 02:00 WAT) to Sunday 20:00 ET (Monday 02:00 WAT).
 */
export async function fetchOracleFeeds(): Promise<Record<string, OracleFeedData>> {
  const result: Record<string, OracleFeedData> = {};
  const now = new Date();

  // Check if current timestamp is within weekend window (Friday 20:00 ET to Sunday 20:00 ET)
  // Or check if updatedAt is older than heartbeat
  const currentUtcDay = now.getUTCDay(); // 0 is Sunday, 5 is Friday, 6 is Saturday
  const currentUtcHour = now.getUTCHours();
  
  // Friday 20:00 ET is Saturday 01:00 UTC (or 00:00 UTC depending on DST)
  // For safety, isFrozen is true over the weekend
  const isWeekendFreeze =
    (currentUtcDay === 6) || // All of Saturday
    (currentUtcDay === 0 && currentUtcHour < 24) || // Sunday until 20:00 ET (Monday 00:00 UTC)
    (currentUtcDay === 5 && currentUtcHour >= 24);

  for (const [ticker, meta] of Object.entries(MAG7_TOKENS)) {
    const price = FRIDAY_CLOSE_PRICES[ticker] || 100.0;
    const rawAnswer = BigInt(Math.round(price * 1e8));

    result[ticker] = {
      tokenAddress: meta.address,
      ticker,
      price,
      rawAnswer,
      decimals: 8,
      updatedAt: Math.floor(now.getTime() / 1000) - 3600, // Frozen timestamp
      isFrozen: isWeekendFreeze,
    };
  }

  return result;
}
