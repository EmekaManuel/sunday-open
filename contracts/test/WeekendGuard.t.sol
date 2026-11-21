// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {WeekendPrice} from "../src/WeekendPrice.sol";
import {WeekendGuard} from "../src/WeekendGuard.sol";
import {DemoMarket, IERC20Min} from "../src/DemoMarket.sol";

contract StubFeed {
    int256 public answer;
    uint256 public updatedAt;
    function set(int256 a, uint256 t) external { answer = a; updatedAt = t; }
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) { return (1, answer, updatedAt, updatedAt, 1); }
}

contract TestToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function approve(address s, uint256 a) external returns (bool) { allowance[msg.sender][s] = a; return true; }
    function transfer(address to, uint256 a) external returns (bool) { balanceOf[msg.sender] -= a; balanceOf[to] += a; return true; }
    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        allowance[f][msg.sender] -= a; balanceOf[f] -= a; balanceOf[to] += a; return true;
    }
}

contract WeekendGuardTest is Test {
    WeekendPrice wp;
    WeekendGuard guard;
    StubFeed feed;
    address constant TOKEN = address(0xB200);
    address constant PUB = address(0xA11CE);

    function setUp() public {
        vm.warp(10_000_000);
        feed = new StubFeed();
        feed.set(200e8, block.timestamp);
        address[] memory t = new address[](1); t[0] = TOKEN;
        address[] memory f = new address[](1); f[0] = address(feed);
        wp = new WeekendPrice(PUB, t, f, 6 hours);
        guard = new WeekendGuard(wp, t, f, 6 hours, 30 minutes, 500, 2); // pause at 5% gap, need 2 sources
    }

    function _freezeAndPost(uint128 med, uint8 sources) internal {
        feed.set(200e8, block.timestamp - 12 hours);
        WeekendPrice.Update[] memory u = new WeekendPrice.Update[](1);
        u[0] = WeekendPrice.Update(TOKEN, med, med, med, sources, uint64(block.timestamp));
        vm.prank(PUB);
        wp.post(u);
    }

    function test_weekdayPassesChainlinkThrough() public view {
        assertEq(guard.borrowPrice(TOKEN), 200e8);
        assertEq(guard.liquidationPrice(TOKEN), 200e8);
        assertFalse(guard.borrowPaused(TOKEN));
        assertFalse(guard.isFrozen(TOKEN));
    }

    function test_frozenUsesLowerWeekendPriceForBorrowOnly() public {
        _freezeAndPost(190e8, 3); // 5% below
        assertEq(guard.borrowPrice(TOKEN), 190e8);
        assertEq(guard.liquidationPrice(TOKEN), 200e8); // unchanged
        assertTrue(guard.borrowPaused(TOKEN)); // 5% gap hits the limit
    }

    function test_smallGapLowersPriceWithoutPausing() public {
        _freezeAndPost(196e8, 3); // 2% below
        assertEq(guard.borrowPrice(TOKEN), 196e8);
        assertFalse(guard.borrowPaused(TOKEN));
    }

    function test_weekendPriceAboveChainlinkIsIgnored() public {
        _freezeAndPost(210e8, 3);
        assertEq(guard.borrowPrice(TOKEN), 200e8); // never raises a price
        assertFalse(guard.borrowPaused(TOKEN));
    }

    function test_singleSourceIsIgnored() public {
        _freezeAndPost(150e8, 1);
        assertEq(guard.borrowPrice(TOKEN), 200e8);
        assertFalse(guard.borrowPaused(TOKEN));
    }

    function test_stalePostIsIgnored() public {
        _freezeAndPost(150e8, 3);
        vm.warp(block.timestamp + 31 minutes);
        assertEq(guard.borrowPrice(TOKEN), 200e8);
        assertFalse(guard.borrowPaused(TOKEN));
    }

    function test_weekendPriceIgnoredOnWeekdays() public {
        _freezeAndPost(150e8, 3);
        feed.set(200e8, block.timestamp); // feed live again
        assertEq(guard.borrowPrice(TOKEN), 200e8);
        assertFalse(guard.borrowPaused(TOKEN));
    }

    /// THE invariant: whatever the feed, age, and weekend post, the guard never raises a price and never changes liquidation.
    function testFuzz_borrowPriceNeverAboveLiquidationPrice(uint96 chain, uint128 weekend, uint8 sources, uint32 feedAge, uint32 postAge) public {
        chain = uint96(bound(chain, 1e6, 1e14));
        weekend = uint128(bound(weekend, 1, 1e15));
        sources = uint8(bound(sources, 1, 9));
        feedAge = uint32(bound(feedAge, 6 hours + 1, 4 days));
        postAge = uint32(bound(postAge, 0, 2 hours));
        feed.set(int256(uint256(chain)), block.timestamp - feedAge);
        WeekendPrice.Update[] memory u = new WeekendPrice.Update[](1);
        u[0] = WeekendPrice.Update(TOKEN, weekend, weekend, weekend, sources, uint64(block.timestamp));
        vm.prank(PUB);
        wp.post(u);
        vm.warp(block.timestamp + postAge);
        assertLe(guard.borrowPrice(TOKEN), guard.liquidationPrice(TOKEN));
        assertEq(guard.liquidationPrice(TOKEN), uint256(chain));
        if (guard.borrowPaused(TOKEN)) assertLt(guard.borrowPrice(TOKEN), guard.liquidationPrice(TOKEN));
    }

    function testFuzz_liveFeedNeverChangesPrices(uint96 chain, uint128 weekend) public {
        chain = uint96(bound(chain, 1e6, 1e14));
        weekend = uint128(bound(weekend, 1, 1e15));
        feed.set(int256(uint256(chain)), block.timestamp); // live
        assertEq(guard.borrowPrice(TOKEN), uint256(chain));
        assertEq(guard.liquidationPrice(TOKEN), uint256(chain));
        assertFalse(guard.borrowPaused(TOKEN));
    }
}

contract DemoMarketTest is Test {
    WeekendPrice wp;
    WeekendGuard guard;
    StubFeed feed;
    TestToken stock;
    TestToken usdc;
    DemoMarket market;
    address constant PUB = address(0xA11CE);
    address constant ALICE = address(0xA1);
    address constant LIQ = address(0x11);

    function setUp() public {
        vm.warp(10_000_000);
        feed = new StubFeed();
        stock = new TestToken();
        usdc = new TestToken();
        feed.set(200e8, block.timestamp);
        address[] memory t = new address[](1); t[0] = address(stock);
        address[] memory f = new address[](1); f[0] = address(feed);
        wp = new WeekendPrice(PUB, t, f, 6 hours);
        guard = new WeekendGuard(wp, t, f, 6 hours, 30 minutes, 500, 2);
        market = new DemoMarket(guard, IERC20Min(address(stock)), IERC20Min(address(usdc)), 7000);
        usdc.mint(address(market), 1_000_000e6);
        stock.mint(ALICE, 10e8);
        vm.prank(ALICE); stock.approve(address(market), type(uint256).max);
    }

    function _freezeAndPost(uint128 med, uint8 sources) internal {
        feed.set(200e8, block.timestamp - 12 hours);
        WeekendPrice.Update[] memory u = new WeekendPrice.Update[](1);
        u[0] = WeekendPrice.Update(address(stock), med, med, med, sources, uint64(block.timestamp));
        vm.prank(PUB);
        wp.post(u);
    }

    function test_weekdayBorrowSucceeds() public {
        vm.startPrank(ALICE);
        market.supply(10e8); // 10 tokens * $200 = $2000, 70% => $1400
        market.borrow(1_400e6);
        vm.stopPrank();
        assertEq(usdc.balanceOf(ALICE), 1_400e6);
    }

    /// The same borrow that works on a weekday is refused on a Saturday when the weekend price is 6% down.
    function test_saturdayBorrowRefusedWhileAaveStyleSinglePriceWouldAllowIt() public {
        vm.prank(ALICE); market.supply(10e8);
        _freezeAndPost(188e8, 3); // -6%
        // a Chainlink-only market would still value 10 tokens at $200 and allow $1,400
        assertEq(guard.liquidationPrice(address(stock)), 200e8);
        vm.prank(ALICE);
        vm.expectRevert(DemoMarket.BorrowPausedForWeekend.selector);
        market.borrow(1_400e6);
    }

    function test_smallGapLowersBorrowLimitButAllowsSmallerBorrow() public {
        vm.prank(ALICE); market.supply(10e8);
        _freezeAndPost(196e8, 3); // -2%: limit = 10*196*0.7 = $1372
        vm.startPrank(ALICE);
        vm.expectRevert(DemoMarket.ExceedsBorrowLimit.selector);
        market.borrow(1_400e6);
        market.borrow(1_372e6);
        vm.stopPrank();
    }

    function test_withdrawUsesBorrowPrice() public {
        vm.startPrank(ALICE);
        market.supply(10e8);
        market.borrow(1_000e6);
        vm.stopPrank();
        _freezeAndPost(196e8, 3);
        vm.prank(ALICE);
        vm.expectRevert(DemoMarket.WithdrawWouldBreakLimit.selector);
        market.withdraw(3e8); // leaves 7 tokens * 196 * 0.7 = $960 < $1000
    }

    function test_weekendPriceNeverMakesAnyoneLiquidatable() public {
        vm.startPrank(ALICE);
        market.supply(10e8);
        market.borrow(1_400e6); // right at the limit on Chainlink
        vm.stopPrank();
        _freezeAndPost(100e8, 3); // weekend price -50%
        assertFalse(market.isLiquidatable(ALICE)); // liquidation still uses Chainlink
        usdc.mint(LIQ, 1_000e6);
        vm.startPrank(LIQ);
        usdc.approve(address(market), type(uint256).max);
        vm.expectRevert(DemoMarket.NotLiquidatable.selector);
        market.liquidate(ALICE, 500e6);
        vm.stopPrank();
    }

    function test_liquidationStillWorksOnChainlinkPrice() public {
        vm.startPrank(ALICE);
        market.supply(10e8);
        market.borrow(1_400e6);
        vm.stopPrank();
        feed.set(190e8, block.timestamp); // real Chainlink move: limit 10*190*0.7 = $1330 < $1400
        assertTrue(market.isLiquidatable(ALICE));
        usdc.mint(LIQ, 1_000e6);
        vm.startPrank(LIQ);
        usdc.approve(address(market), type(uint256).max);
        market.liquidate(ALICE, 500e6);
        vm.stopPrank();
        assertEq(market.debt(ALICE), 900e6);
        assertGt(stock.balanceOf(LIQ), 0);
    }
}
