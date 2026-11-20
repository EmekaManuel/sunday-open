import { API_ENDPOINTS, MAG7_TOKENS } from '../config.ts';

export interface B20TokenInfo {
  ticker: string;
  contractAddress: `0x${string}`;
  decimals: number;
  multiplier: number; // share-to-token ratio from the Coinbase tokenized-stocks API
  navPriceUSD: number;
  navPriceUpdatedAt: number; // unix seconds
  totalSupply: number;
}

/** Live multiplier / NAV per token from Coinbase's tokenized-stocks API. Missing tokens are absent, never defaulted. */
export async function fetchTokenizedStocks(): Promise<Record<string, B20TokenInfo>> {
  const res = await fetch(`${API_ENDPOINTS.TOKENIZED_STOCKS}?page_size=500`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`tokenized-stocks API HTTP ${res.status}`);
  const data = (await res.json()) as { tokens?: any[] };
  const out: Record<string, B20TokenInfo> = {};
  for (const item of data.tokens ?? []) {
    const meta = MAG7_TOKENS[item.symbol];
    if (!meta) continue;
    if (String(item.contract_address).toLowerCase() !== meta.address.toLowerCase()) {
      throw new Error(`API address mismatch for ${item.symbol}: ${item.contract_address} != ${meta.address}`);
    }
    out[item.symbol] = {
      ticker: item.symbol,
      contractAddress: meta.address,
      decimals: Number(item.decimals),
      multiplier: Number(item.multiplier),
      navPriceUSD: Number(item.nav_price),
      navPriceUpdatedAt: Math.floor(Date.parse(item.nav_price_updated_at) / 1000),
      totalSupply: Number(item.total_supply),
    };
  }
  return out;
}
