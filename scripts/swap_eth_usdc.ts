/**
 * Swaps a small amount of ETH for USDC on Base mainnet (Uniswap v3, WETH/USDC 0.05% pool) so the publisher address
 * can pay for the x402 mainnet test. DRY RUN unless SWAP_SEND=1. Hard limits: at most 0.001 ETH in, output must be at
 * least 99% of the live quote, recipient is the publisher address. Uses PUBLISHER_PRIVATE_KEY from .env; never prints it.
 *   node --experimental-strip-types scripts/swap_eth_usdc.ts            # quote + simulation only
 *   SWAP_SEND=1 node --experimental-strip-types scripts/swap_eth_usdc.ts   # sends the transaction
 */
import { createPublicClient, createWalletClient, formatEther, formatUnits, http, parseAbi, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';

const ROUTER = '0x2626664c2603336E57B271c5C0b26F421741e481'; // Uniswap SwapRouter02 on Base
const QUOTER = '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a'; // QuoterV2
const WETH = '0x4200000000000000000000000000000000000006';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const FEE = 500;
const MAX_IN = parseEther('0.001');

const amountIn = parseEther(process.env.SWAP_ETH || '0.0003');
if (amountIn > MAX_IN) throw new Error('SWAP_ETH exceeds the 0.001 ETH hard limit');
const pk = process.env.PUBLISHER_PRIVATE_KEY as `0x${string}` | undefined;
if (!pk) throw new Error('PUBLISHER_PRIVATE_KEY is not set');
const account = privateKeyToAccount(pk);
const transport = http(process.env.BASE_RPC_URL);
const pub = createPublicClient({ chain: base, transport });
const wallet = createWalletClient({ account, chain: base, transport });

const [quote] = (await pub.readContract({
  address: QUOTER,
  abi: parseAbi(['function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160,uint32,uint256)']),
  functionName: 'quoteExactInputSingle',
  args: [{ tokenIn: WETH, tokenOut: USDC, amountIn, fee: FEE, sqrtPriceLimitX96: 0n }],
  // QuoterV2 is not a view function; simulate it
}).catch(async () => {
  const r = await pub.simulateContract({
    address: QUOTER,
    abi: parseAbi(['function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160,uint32,uint256)']),
    functionName: 'quoteExactInputSingle',
    args: [{ tokenIn: WETH, tokenOut: USDC, amountIn, fee: FEE, sqrtPriceLimitX96: 0n }],
  });
  return r.result as readonly [bigint, bigint, number, bigint];
})) as readonly [bigint, ...unknown[]];
const minOut = (quote * 99n) / 100n;
console.log(`swap ${formatEther(amountIn)} ETH -> USDC on Uniswap v3 (0.05% pool): quote ${formatUnits(quote, 6)} USDC, minimum accepted ${formatUnits(minOut, 6)} USDC`);

const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256 amountOut)']);
const args = [{ tokenIn: WETH, tokenOut: USDC, fee: FEE, recipient: account.address, amountIn, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n }] as const;
const bal = await pub.getBalance({ address: account.address });
console.log(`publisher ${account.address}: ${formatEther(bal)} ETH`);

// simulate with enough balance so the dry run works before funding
const sim = await pub.simulateContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args, value: amountIn, account: account.address, stateOverride: [{ address: account.address, balance: parseEther('1') }] });
const gas = await pub.estimateContractGas({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args, value: amountIn, account: account.address, stateOverride: [{ address: account.address, balance: parseEther('1') }] });
console.log(`simulation ok: ${formatUnits(sim.result as bigint, 6)} USDC out, gas about ${gas}`);

if (process.env.SWAP_SEND !== '1') { console.log('DRY RUN: nothing sent. Set SWAP_SEND=1 to send.'); process.exit(0); }
if (bal < amountIn + parseEther('0.0001')) throw new Error('publisher balance too low for the swap plus gas');
const hash = await wallet.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args, value: amountIn });
const rc = await pub.waitForTransactionReceipt({ hash });
console.log(`sent ${hash}: ${rc.status}`);
const usdc = await pub.readContract({ address: USDC, abi: parseAbi(['function balanceOf(address) view returns (uint256)']), functionName: 'balanceOf', args: [account.address] });
console.log(`publisher USDC: ${formatUnits(usdc, 6)}`);
