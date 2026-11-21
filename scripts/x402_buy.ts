/**
 * Pays for one request to each Sunday Open x402 endpoint, as a buyer.
 * Default target is a local server on Base Sepolia (testnet USDC, no real money).
 * Refuses a mainnet network unless X402_ALLOW_MAINNET=1 (mainnet spends real USDC: needs the owner's go-ahead).
 *   X402_BASE_URL=http://localhost:3100 node --experimental-strip-types scripts/x402_buy.ts
 * Uses X402_BUYER_PRIVATE_KEY from .env; never prints it.
 */
import { createPublicClient, http, parseAbi, formatUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia, base } from 'viem/chains';
import { wrapFetchWithPaymentFromConfig } from '@x402/fetch';
import { ExactEvmScheme } from '@x402/evm/exact/client';

const baseUrl = process.env.X402_BASE_URL || 'http://localhost:3100';
const network = (process.env.X402_NETWORK || 'eip155:84532') as `${string}:${string}`;
const pk = process.env.X402_BUYER_PRIVATE_KEY as `0x${string}` | undefined;
if (!pk) throw new Error('X402_BUYER_PRIVATE_KEY is not set');
const mainnet = network === 'eip155:8453';
if (mainnet && process.env.X402_ALLOW_MAINNET !== '1') throw new Error('mainnet payment refused: set X402_ALLOW_MAINNET=1 only with the owner\'s go-ahead');

const account = privateKeyToAccount(pk);
const chain = mainnet ? base : baseSepolia;
const usdc = (mainnet ? '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' : '0x036CbD53842c5426634e7929541eC2318f3dCF7e') as `0x${string}`;
const client = createPublicClient({ chain, transport: http(mainnet ? process.env.BASE_RPC_URL : 'https://sepolia.base.org') });
const bal = (await client.readContract({ address: usdc, abi: parseAbi(['function balanceOf(address) view returns (uint256)']), functionName: 'balanceOf', args: [account.address] })) as bigint;
console.log(`buyer ${account.address} on ${network}: ${formatUnits(bal, 6)} USDC`);
if (bal < 6000n) {
  console.log('Not enough USDC for both requests ($0.006). Fund the buyer address with testnet USDC at https://faucet.circle.com (Base Sepolia), then rerun.');
  process.exit(2);
}

const fetchPaid = wrapFetchWithPaymentFromConfig(fetch, { schemes: [{ network, client: new ExactEvmScheme(account) }] });
let first = true;
for (const path of (process.env.X402_PATHS || '/x402/weekend-price,/x402/forecast').split(',')) {
  if (!first) await new Promise((r) => setTimeout(r, 6000)); // the public testnet facilitator can race its own settlement nonces
  first = false;
  const res = await fetchPaid(baseUrl + path);
  const settle = res.headers.get('PAYMENT-RESPONSE') || res.headers.get('X-PAYMENT-RESPONSE');
  console.log(`\nGET ${path} -> HTTP ${res.status}`);
  if (settle) console.log('settlement:', Buffer.from(settle, 'base64').toString('utf8').slice(0, 400));
  const body: any = await res.json().catch(() => null);
  if (body && body.tokens) console.log(`  ${body.tokens.length} tokens as of ${body.asOf}; NVDAc weekend ${body.tokens.find((t: any) => t.ticker === 'NVDAc')?.weekendUsd}`);
  else if (body && body.forecast) console.log(`  forecast: ${body.forecast.liquidatable.length} liquidatable, estimate hash ${body.estimateHash}`);
  else console.log('  body:', JSON.stringify(body).slice(0, 300));
}
const after = (await client.readContract({ address: usdc, abi: parseAbi(['function balanceOf(address) view returns (uint256)']), functionName: 'balanceOf', args: [account.address] })) as bigint;
console.log(`\nbuyer USDC after: ${formatUnits(after, 6)} (spent ${formatUnits(bal - after, 6)})`);
