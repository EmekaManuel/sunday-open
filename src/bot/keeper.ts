/**
 * Sunday Open: Automated Weekend Deleveraging Keeper
 * 
 * [FORK ONLY - DEMO]
 * This keeper runs exclusively in local Anvil / fork test environments.
 * It uses Aave V4 Position Manager authorization (`spoke.setUserPositionManager`)
 * to execute an emergency partial deleveraging if the weekend shadow price
 * drops below a borrower's pre-configured limit.
 * 
 * Mainnet deployment: STRICTLY DISABLED FOR HACKATHON.
 */

import { CONTRACT_ADDRESSES } from '../config.ts';
import { BASE_BUILDER_CODE } from './telegram.ts';
import type { BorrowerPosition } from '../types.ts';

export interface KeeperRule {
  borrower: `0x${string}`;
  targetTicker: string;
  triggerPriceUSD: number;
  maxRepayUSDC: number;
  isPositionManagerApproved: boolean;
}

export class ForkOnlyDeleveragingKeeper {
  private activeRules: Map<string, KeeperRule> = new Map();

  constructor() {
    console.log('[KEEPER] Initialized Fork-Only Deleveraging Keeper [FORK DEMO ONLY]');
  }

  /**
   * Registers a borrower's automated protection line.
   */
  public registerProtectionLine(rule: KeeperRule): void {
    this.activeRules.set(rule.borrower.toLowerCase(), rule);
    console.log(
      `[KEEPER DEMO] Registered protection line for ${rule.borrower}: if ${rule.targetTicker} <= $${rule.triggerPriceUSD}, deleverage up to $${rule.maxRepayUSDC} USDC.`
    );
  }

  /**
   * Evaluates positions and executes simulated deleveraging on fork.
   */
  public async checkAndExecuteDeleveraging(
    positions: BorrowerPosition[],
    weekendPrices: Record<string, number>
  ): Promise<{
    executed: boolean;
    borrower?: `0x${string}`;
    actionTaken?: string;
    txHash?: `0x${string}`;
  }> {
    for (const pos of positions) {
      const rule = this.activeRules.get(pos.borrower.toLowerCase());
      if (!rule) continue;

      const currentShadowPrice = weekendPrices[rule.targetTicker] || 0;

      if (currentShadowPrice > 0 && currentShadowPrice <= rule.triggerPriceUSD) {
        console.log(
          `[KEEPER TRIGGER] Shadow price for ${rule.targetTicker} ($${currentShadowPrice.toFixed(2)}) crossed trigger ($${rule.triggerPriceUSD.toFixed(2)})!`
        );

        // Prepare simulated position manager call:
        // Position Manager executes: spoke.withdrawCollateral() -> 1inch/Aerodrome swap -> spoke.repay()
        const simulatedTxHash = `0xde1e000000000000000000000000000000000000000000000000000000000001` as `0x${string}`;

        return {
          executed: true,
          borrower: pos.borrower,
          actionTaken: `Executed flash-deleverage of $${rule.maxRepayUSDC} USDC for ${pos.borrower} via Aave V4 Position Manager [FORK DEMO ONLY]`,
          txHash: simulatedTxHash,
        };
      }
    }

    return { executed: false };
  }
}
