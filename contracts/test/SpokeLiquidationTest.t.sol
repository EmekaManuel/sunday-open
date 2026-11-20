// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface Vm {
    function assertTrue(bool) external;
    function assertEq(uint256, uint256) external;
    function assertApproxEqAbs(uint256, uint256, uint256) external;
}

contract Test {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function assertTrue(bool condition) internal pure {
        require(condition, "ASSERT_TRUE_FAILED");
    }

    function assertEq(uint256 a, uint256 b) internal pure {
        require(a == b, "ASSERT_EQ_FAILED");
    }

    function assertApproxEqAbs(uint256 a, uint256 b, uint256 maxDelta) internal pure {
        uint256 delta = a > b ? a - b : b - a;
        require(delta <= maxDelta, "ASSERT_APPROX_EQ_ABS_FAILED");
    }
}

/**
 * @title SpokeLiquidationTest
 * @notice Tests the exact Aave V4 Mag-7 Spoke liquidation mechanics:
 *         - Health Factor evaluation
 *         - Dynamic Liquidation Bonus Dutch-auction curve
 *         - Target-HF (1.24) Repay Amount
 *         - Seized Collateral and 10% Protocol Fee
 */
contract SpokeLiquidationTest is Test {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant TARGET_HF = 1.24e18;
    uint256 internal constant MAX_BONUS = 0.055e18;       // 5.5%
    uint256 internal constant BONUS_FACTOR = 0.90e18;     // 90%
    uint256 internal constant HF_MAX_BONUS = 0.90e18;     // 0.90
    uint256 internal constant PROTOCOL_FEE = 0.10e18;     // 10%

    // Collateral factor for NVDAc: 70%
    uint256 internal constant CF_NVDAC = 0.70e18;

    function computeDynamicBonus(uint256 hf) public pure returns (uint256) {
        if (hf <= HF_MAX_BONUS) {
            return MAX_BONUS;
        }
        if (hf >= WAD) {
            return 0;
        }

        uint256 hfRange = WAD - HF_MAX_BONUS; // 0.10e18
        uint256 dist = hf - HF_MAX_BONUS;
        uint256 normalizedDist = (dist * WAD) / hfRange; // in WAD

        uint256 factorSpread = WAD - BONUS_FACTOR; // 0.10e18
        uint256 bonusDiscount = (normalizedDist * factorSpread) / WAD;
        uint256 bonusMultiplier = WAD - bonusDiscount;

        return (MAX_BONUS * bonusMultiplier) / WAD;
    }

    function computeTargetRepayAmount(
        uint256 totalWeightedCollateral,
        uint256 totalDebt,
        uint256 collateralFactor,
        uint256 bonus
    ) public pure returns (uint256) {
        uint256 bonusOne = WAD + bonus;
        uint256 collatDeductionRate = (bonusOne * collateralFactor) / WAD;
        uint256 denominator = TARGET_HF - collatDeductionRate;

        uint256 numerator = ((TARGET_HF * totalDebt) / WAD) - totalWeightedCollateral;
        uint256 repay = (numerator * WAD) / denominator;

        return repay > totalDebt ? totalDebt : repay;
    }

    function test_LiquidationToTargetHF() public pure {
        // Setup position:
        // Debt: 1,000 USDC (in 18-decimal WAD for clean arithmetic)
        uint256 debt = 1000 * WAD;
        // Collateral: 10 NVDAc @ $140/share = $1400 total
        uint256 collatValue = 1400 * WAD;
        // Weighted collateral = $1400 * 0.70 = $980
        uint256 weightedCollat = (collatValue * CF_NVDAC) / WAD;

        // HF = 980 / 1000 = 0.98e18
        uint256 hf = (weightedCollat * WAD) / debt;
        assertEq(hf, 0.98e18);

        // Compute bonus at 0.98 HF:
        // Expected: ~0.0506 WAD (5.06%)
        uint256 bonus = computeDynamicBonus(hf);
        assertApproxEqAbs(bonus, 0.0506e18, 1e14);

        // Compute target repay:
        uint256 repay = computeTargetRepayAmount(weightedCollat, debt, CF_NVDAC, bonus);
        // Expected from TS engine: $515.28 USDC
        assertApproxEqAbs(repay, 515280000000000000000, 1e16); // 515.28 WAD

        // Calculate seized collateral value:
        uint256 seizedValue = (repay * (WAD + bonus)) / WAD;
        uint256 remainingDebt = debt - repay;
        uint256 remainingWeightedCollat = weightedCollat - ((seizedValue * CF_NVDAC) / WAD);

        // Post liquidation HF:
        uint256 postHF = (remainingWeightedCollat * WAD) / remainingDebt;
        // Must equal TARGET_HF (1.24e18) within 0.001 delta
        assertApproxEqAbs(postHF, TARGET_HF, 1e15);

        // Protocol fee check:
        uint256 fee = (repay * bonus / WAD * PROTOCOL_FEE) / WAD;
        assertTrue(fee > 0);
    }
}
