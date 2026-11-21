import { API_ENDPOINTS, CONTRACT_ADDRESSES, MAG7_TOKENS, SPOKE_DEPLOY_BLOCK } from '../config.ts';
import { JsonRpcClient } from '../rpc.ts';
import type { ActualLiquidation } from '../prediction.ts';

/**
 * LiquidationCall(uint256 indexed collateralReserveId, uint256 indexed debtReserveId, address indexed user,
 *   address liquidator, bool receiveShares, uint256 debtAmountRestored, uint256 drawnSharesLiquidated,
 *   (int256,int256,uint256) premiumDelta, uint256 collateralAmountRemoved, uint256 collateralSharesLiquidated,
 *   uint256 collateralSharesToLiquidator)
 * Signature from aave/aave-v4 src/spoke/interfaces/ISpoke.sol and IHubBase.PremiumDelta. The hash below was
 * computed from it and matches an event topic the MAG7 Spoke has emitted on Base (47 logs at time of writing).
 */
export const LIQUIDATION_CALL_TOPIC = '0x2a1f12d996f530f89d8038aa293f9fde81cac44b6dfd6225e3358d09b78a4a37';

const word = (data: string, i: number): bigint => BigInt('0x' + data.slice(2 + i * 64, 2 + (i + 1) * 64));

export function decodeLiquidationCall(log: { topics: string[]; data: string; blockNumber: string; transactionHash: string }): ActualLiquidation {
  return {
    user: '0x' + log.topics[3].slice(26),
    collateralReserveId: Number(BigInt(log.topics[1])),
    debtAmountRestoredRaw: word(log.data, 2).toString(), // data words: 0 liquidator, 1 receiveShares, 2 debtAmountRestored
    collateralAmountRemovedRaw: word(log.data, 7).toString(), // 3 drawnShares, 4-6 premiumDelta, 7 collateralAmountRemoved
    block: Number(BigInt(log.blockNumber)),
    txHash: log.transactionHash,
  };
}

/** One eth_getLogs range; a failing range is split in half (up to 4 levels) before giving up. */
async function logsInRange(rpc: JsonRpcClient, from: number, to: number, depth = 0): Promise<any[]> {
  try {
    return (await rpc.call('eth_getLogs', [
      { address: CONTRACT_ADDRESSES.MAG7_SPOKE, topics: [LIQUIDATION_CALL_TOPIC], fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16) },
    ])) as any[];
  } catch (e) {
    if (depth >= 4 || to <= from) throw e;
    const mid = Math.floor((from + to) / 2);
    return [...(await logsInRange(rpc, from, mid, depth + 1)), ...(await logsInRange(rpc, mid + 1, to, depth + 1))];
  }
}

/** Every LiquidationCall on the MAG7 Spoke in [fromBlock, toBlock], read in 10k-block ranges. */
export async function fetchLiquidations(fromBlock = SPOKE_DEPLOY_BLOCK, toBlock?: number): Promise<ActualLiquidation[]> {
  const rpc = new JsonRpcClient(API_ENDPOINTS.BASE_LOGS_RPC, [API_ENDPOINTS.BASE_RPC]);
  const head = toBlock ?? Number(BigInt(await rpc.call('eth_blockNumber', [])));
  const out: ActualLiquidation[] = [];
  const RANGE = Number(process.env.LOGS_RANGE || 10_000);
  const starts: number[] = [];
  for (let b = fromBlock; b <= head; b += RANGE) starts.push(b);
  let next = 0;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (next < starts.length) {
        const s = starts[next++];
        for (const l of await logsInRange(rpc, s, Math.min(s + RANGE - 1, head))) out.push(decodeLiquidationCall(l));
      }
    })
  );
  return out.sort((a, b) => a.block - b.block);
}

export function reserveTicker(id: number): string | undefined {
  return Object.values(MAG7_TOKENS).find((t) => t.reserveId === id)?.ticker;
}
