// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice TEST ONLY. Anvil cannot run Base's B20 precompile, so on a fork this stateless stub is etched over a
/// stock token's address: transfers succeed and move nothing. It lets the real Spoke and Hub run their own
/// liquidation maths; token movement itself is NOT tested. Never deployed.
contract MockToken {
    function decimals() external pure returns (uint8) { return 8; }
    function balanceOf(address) external pure returns (uint256) { return type(uint256).max; }
    function allowance(address, address) external pure returns (uint256) { return type(uint256).max; }
    function transfer(address, uint256) external pure returns (bool) { return true; }
    function transferFrom(address, address, uint256) external pure returns (bool) { return true; }
    function approve(address, uint256) external pure returns (bool) { return true; }
}
