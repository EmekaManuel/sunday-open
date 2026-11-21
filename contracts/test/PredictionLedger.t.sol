// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PredictionLedger} from "../src/PredictionLedger.sol";

contract RefFeed {
    uint256 public updatedAt;
    function set(uint256 t) external { updatedAt = t; }
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) { return (1, 1e8, updatedAt, updatedAt, 1); }
}

contract PredictionLedgerTest is Test {
    PredictionLedger ledger;
    RefFeed feed;
    address constant PUB = address(0xA11CE);
    uint256 constant W = 20261130;
    string constant JSON1 = '{"liquidatable":[],"weekendId":20261130}';

    function setUp() public {
        vm.warp(1_000_000);
        feed = new RefFeed();
        feed.set(block.timestamp - 20 hours); // frozen since Friday
        ledger = new PredictionLedger(PUB, address(feed), 6 hours);
    }

    function test_commitThenRevealAfterReopen() public {
        bytes32 h = keccak256(bytes(JSON1));
        vm.prank(PUB);
        assertEq(ledger.commit(W, h), 0);
        vm.warp(block.timestamp + 30 hours);
        feed.set(block.timestamp); // Sunday open: a fresh round
        vm.expectEmit(true, true, false, true);
        emit PredictionLedger.Revealed(W, 0, h, JSON1);
        ledger.reveal(W, 0, JSON1); // anyone can reveal
        assertTrue(ledger.commitmentOf(W, 0).revealed);
    }

    function test_multipleCommitsPerWeekend() public {
        vm.startPrank(PUB);
        assertEq(ledger.commit(W, bytes32(uint256(1))), 0);
        assertEq(ledger.commit(W, bytes32(uint256(2))), 1);
        vm.stopPrank();
        assertEq(ledger.commitmentCount(W), 2);
    }

    function test_onlyPublisherCommits() public {
        vm.expectRevert(PredictionLedger.NotPublisher.selector);
        ledger.commit(W, bytes32(uint256(1)));
    }

    function test_cannotCommitAfterFeedReopened() public {
        feed.set(block.timestamp - 10 minutes);
        vm.prank(PUB);
        vm.expectRevert(abi.encodeWithSelector(PredictionLedger.FeedAlreadyReopened.selector, 10 minutes));
        ledger.commit(W, bytes32(uint256(1)));
    }

    function test_cannotRevealBeforeReopen() public {
        vm.prank(PUB);
        ledger.commit(W, keccak256(bytes(JSON1)));
        vm.expectRevert(PredictionLedger.FeedNotReopened.selector);
        ledger.reveal(W, 0, JSON1);
    }

    function test_wrongJsonRejected() public {
        bytes32 h = keccak256(bytes(JSON1));
        vm.prank(PUB);
        ledger.commit(W, h);
        vm.warp(block.timestamp + 30 hours);
        feed.set(block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(PredictionLedger.HashMismatch.selector, h, keccak256(bytes("{}"))));
        ledger.reveal(W, 0, "{}");
    }

    function test_cannotRevealTwiceOrUnknown() public {
        vm.prank(PUB);
        ledger.commit(W, keccak256(bytes(JSON1)));
        vm.warp(block.timestamp + 30 hours);
        feed.set(block.timestamp);
        ledger.reveal(W, 0, JSON1);
        vm.expectRevert(PredictionLedger.AlreadyRevealed.selector);
        ledger.reveal(W, 0, JSON1);
        vm.expectRevert(PredictionLedger.UnknownCommitment.selector);
        ledger.reveal(W, 5, JSON1);
    }

    /// trailing bytes (an ERC-8021 builder-code suffix) must not break calls
    function test_toleratesTrailingCalldata() public {
        bytes memory data = abi.encodeCall(PredictionLedger.commit, (W, bytes32(uint256(7))));
        vm.prank(PUB);
        (bool ok,) = address(ledger).call(bytes.concat(data, hex"7375726e6461796f70656e0b0080218021802180218021802180218021"));
        assertTrue(ok);
        assertEq(ledger.commitmentCount(W), 1);
    }
}
