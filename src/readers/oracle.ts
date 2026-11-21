import { MAG7_TOKENS } from '../config.ts';
import { JsonRpcClient } from '../rpc.ts';
import type { OracleFeedData } from '../types.ts';

const LATEST_ROUND_DATA = '0xfeaf968c';
/**
 * A feed that has not updated for this long is treated as frozen even outside the scheduled window (e.g. US holidays).
 * Kept generous: the 24/5 feeds update only sparsely after the cash close, so short gaps are normal.
 */
const STALE_AFTER_SECONDS = Number(process.env.FEED_STALE_AFTER_SECONDS || 12 * 3600);

const ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function etParts(d: Date): { weekday: string; hour: number; minute: number } {
  const p = Object.fromEntries(ET.formatToParts(d).map((x) => [x.type, x.value]));
  return { weekday: p.weekday, hour: Number(p.hour), minute: Number(p.minute) };
}

/** Minutes since Sunday 00:00 ET for the given instant. */
function etWeekMinute(d: Date): number {
  const { weekday, hour, minute } = etParts(d);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekday);
  return day * 1440 + hour * 60 + minute;
}

const FRIDAY_2000 = 5 * 1440 + 20 * 60;
const SUNDAY_2000 = 20 * 60;

/**
 * The scheduled weekend freeze: Friday 20:00 ET -> Sunday 20:00 ET (DST handled by America/New_York).
 * This is the published schedule; actual freezing is confirmed separately from each feed's updatedAt.
 */
export function weekendWindow(now: Date = new Date()): { scheduledFrozen: boolean; nextFreeze: Date; nextReopen: Date } {
  const wm = etWeekMinute(now);
  const scheduledFrozen = wm >= FRIDAY_2000 || wm < SUNDAY_2000;
  const next = (target: number): Date => {
    // ET offsets are whole hours, so scanning on 1-minute boundaries from the next minute is exact
    const d = new Date(Math.floor(now.getTime() / 60000) * 60000 + 60000);
    for (let i = 0; i < 8 * 1440; i++) {
      if (etWeekMinute(d) === target) return d;
      d.setTime(d.getTime() + 60000);
    }
    throw new Error('window search failed');
  };
  return { scheduledFrozen, nextFreeze: next(FRIDAY_2000), nextReopen: next(SUNDAY_2000) };
}

/**
 * Reads every Chainlink feed behind the MAG7 Spoke via latestRoundData().
 * isFrozen is true when inside the scheduled weekend window AND the feed has stopped updating,
 * or when the feed is simply stale beyond STALE_AFTER_SECONDS (holidays).
 */
export async function fetchOracleFeeds(
  rpc = new JsonRpcClient(),
  blockTag: string = 'latest'
): Promise<Record<string, OracleFeedData>> {
  const tokens = Object.values(MAG7_TOKENS);
  const res = await rpc.multicall(
    tokens.map((t) => ({ to: t.priceFeed, data: LATEST_ROUND_DATA as `0x${string}` })),
    400,
    blockTag
  );
  const now = new Date();
  const { scheduledFrozen } = weekendWindow(now);
  const nowSec = Math.floor(now.getTime() / 1000);

  const result: Record<string, OracleFeedData> = {};
  tokens.forEach((t, i) => {
    const r = res[i];
    if (!r || r.length < 2 + 64 * 5) throw new Error(`Chainlink feed unreadable for ${t.ticker} (${t.priceFeed})`);
    const answer = BigInt('0x' + r.slice(2 + 64, 2 + 128));
    const updatedAt = Number(BigInt('0x' + r.slice(2 + 192, 2 + 256)));
    const age = nowSec - updatedAt;
    result[t.ticker] = {
      tokenAddress: t.address,
      ticker: t.ticker,
      price: Number(answer) / 1e8,
      rawAnswer: answer,
      decimals: 8,
      updatedAt,
      isFrozen: age > STALE_AFTER_SECONDS || (scheduledFrozen && age > 3600),
    };
  });
  return result;
}
