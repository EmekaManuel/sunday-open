// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {WeekendPrice} from "../src/WeekendPrice.sol";
import {MockFeed} from "../src/MockFeed.sol";

contract FeedStub {
    int256 public answer;
    uint256 public updatedAt;
    function set(int256 a, uint256 t) external { answer = a; updatedAt = t; }
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) { return (1, answer, updatedAt, updatedAt, 1); }
}

contract WeekendPriceTest is Test {
    WeekendPrice wp;
    FeedStub feed;
    address constant TOKEN = address(0xB200);
    address constant PUB = address(0xA11CE);
    uint256 constant STALE = 6 hours;

    function setUp() public {
        vm.warp(1_000_000);
        feed = new FeedStub();
        feed.set(200e8, block.timestamp - 12 hours); // frozen 12h ago at $200
        address[] memory t = new address[](1); t[0] = TOKEN;
        address[] memory f = new address[](1); f[0] = address(feed);
        wp = new WeekendPrice(PUB, t, f, STALE);
    }

    function _u(uint128 med, uint128 lo, uint128 hi, uint8 n, uint64 ts) internal pure returns (WeekendPrice.Update[] memory u) {
        u = new WeekendPrice.Update[](1);
        u[0] = WeekendPrice.Update(TOKEN, med, lo, hi, n, ts);
    }

    function test_postStoresPriceAndComputesGapFromFeed() public {
        vm.prank(PUB);
        wp.post(_u(190e8, 189e8, 191e8, 3, uint64(block.timestamp)));
        WeekendPrice.Price memory p = wp.latest(TOKEN);
        assertEq(p.medianE8, 190e8);
        assertEq(p.fridayE8, 200e8); // read from the feed, not supplied
        assertEq(p.gapBps, -500);
        assertEq(p.sources, 3);
        assertTrue(wp.isFresh(TOKEN, 60));
    }

    function test_onlyPublisher() public {
        vm.expectRevert(WeekendPrice.NotPublisher.selector);
        wp.post(_u(190e8, 189e8, 191e8, 3, uint64(block.timestamp)));
    }

    function test_rejectsWhileFeedIsFresh() public {
        feed.set(200e8, block.timestamp - 1 hours);
        vm.prank(PUB);
        vm.expectRevert(abi.encodeWithSelector(WeekendPrice.FeedNotStale.selector, TOKEN, 1 hours));
        wp.post(_u(190e8, 189e8, 191e8, 3, uint64(block.timestamp)));
    }

    function test_rejectsBackwardsOrFutureTimestamp() public {
        vm.startPrank(PUB);
        wp.post(_u(190e8, 189e8, 191e8, 3, uint64(block.timestamp)));
        vm.expectRevert(WeekendPrice.BadTimestamp.selector);
        wp.post(_u(190e8, 189e8, 191e8, 3, uint64(block.timestamp))); // same time
        vm.expectRevert(WeekendPrice.BadTimestamp.selector);
        wp.post(_u(190e8, 189e8, 191e8, 3, uint64(block.timestamp + 1))); // future
        vm.stopPrank();
    }

    function test_rejectsBadBandAndNoSources() public {
        vm.startPrank(PUB);
        vm.expectRevert(WeekendPrice.BadBand.selector);
        wp.post(_u(190e8, 192e8, 191e8, 3, uint64(block.timestamp)));
        vm.expectRevert(WeekendPrice.NoSources.selector);
        wp.post(_u(190e8, 189e8, 191e8, 0, uint64(block.timestamp)));
        vm.stopPrank();
    }

    function test_unknownToken() public {
        WeekendPrice.Update[] memory u = new WeekendPrice.Update[](1);
        u[0] = WeekendPrice.Update(address(0xDEAD), 1e8, 1e8, 1e8, 1, uint64(block.timestamp));
        vm.prank(PUB);
        vm.expectRevert(abi.encodeWithSelector(WeekendPrice.UnknownToken.selector, address(0xDEAD)));
        wp.post(u);
    }

    function test_isFreshExpires() public {
        vm.prank(PUB);
        wp.post(_u(190e8, 189e8, 191e8, 3, uint64(block.timestamp)));
        vm.warp(block.timestamp + 301);
        assertFalse(wp.isFresh(TOKEN, 300));
        assertFalse(wp.isFresh(address(0xBEEF), 300));
    }

    function test_publisherHandover() public {
        vm.prank(PUB);
        wp.transferPublisher(address(0xB0B));
        vm.prank(PUB);
        vm.expectRevert(WeekendPrice.NotPublisher.selector);
        wp.post(_u(190e8, 189e8, 191e8, 3, uint64(block.timestamp)));
    }

    function testFuzz_gapMatchesFormula(uint128 med) public {
        med = uint128(bound(med, 1e6, 1e14));
        vm.prank(PUB);
        wp.post(_u(med, med, med, 1, uint64(block.timestamp)));
        int256 expect = (int256(uint256(med)) - 200e8) * 10_000 / 200e8;
        int256 clamped = expect > type(int32).max ? int256(type(int32).max) : expect;
        assertEq(int256(wp.latest(TOKEN).gapBps), clamped);
    }
}
