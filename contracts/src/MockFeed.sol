// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice TEST ONLY. Its runtime code is etched over a Chainlink feed on an Anvil fork so the answer can be
/// moved (slot 0) before triggering a real Spoke liquidation. Never deployed to mainnet.
contract MockFeed {
    int256 public answer; // slot 0

    function decimals() external pure returns (uint8) { return 8; }
    function description() external pure returns (string memory) { return "MOCK"; }
    function version() external pure returns (uint256) { return 1; }
    function latestAnswer() external view returns (int256) { return answer; }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, answer, block.timestamp, block.timestamp, 1);
    }

    function getRoundData(uint80) external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, answer, block.timestamp, block.timestamp, 1);
    }
}
