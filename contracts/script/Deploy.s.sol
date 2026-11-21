// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {WeekendPrice} from "../src/WeekendPrice.sol";
import {PredictionLedger} from "../src/PredictionLedger.sol";
import {WeekendGuard} from "../src/WeekendGuard.sol";

/// Deploys WeekendPrice, PredictionLedger and WeekendGuard (DemoMarket is fork/demo only and is NOT deployed). Token and feed addresses are the ones in src/config.ts
/// (feeds confirmed as the ones the Spoke oracle reads). Run WITHOUT --broadcast to simulate and see gas.
/// forge script contracts/script/Deploy.s.sol --rpc-url $RPC            (dry run)
/// forge script contracts/script/Deploy.s.sol --rpc-url $RPC --broadcast (only after explicit go-ahead)
contract Deploy is Script {
    uint256 constant STALE_AFTER = 6 hours;
    uint256 constant GUARD_MAX_WEEKEND_AGE = 30 minutes; // weekend price must be this fresh to count
    uint256 constant GUARD_PAUSE_GAP_BPS = 500; // pause new borrowing at a 5% gap
    uint8 constant GUARD_MIN_SOURCES = 2;
    address constant NVDA_FEED = 0x04689a41629776563E6822F76f2e57D148d28513; // ledger reference feed

    function run() external {
        address publisher = vm.envAddress("PUBLISHER_ADDRESS");
        address[] memory tokens = new address[](8);
        address[] memory feeds = new address[](8);
        tokens[0] = 0xb200000000000000000000C2e324d24d7eEcd1fb;
        tokens[1] = 0xb200000000000000000000d9192b6B456483C2E8;
        tokens[2] = 0xb2000000000000000000002D0BA3164cc74f58B7;
        tokens[3] = 0xb2000000000000000000008bC8786B856E61707C;
        tokens[4] = 0xB200000000000000000000Ab99cFa739E253872B;
        tokens[5] = 0xb20000000000000000000078ee7ce2fE4908108C;
        tokens[6] = 0xb2000000000000000000001e800a7f5189430cD0;
        tokens[7] = 0xb2000000000000000000007b9fcbd005511aCBd5;
        feeds[0] = 0x787f13dEa48Db0897CbCDD985de77809D837F988;
        feeds[1] = 0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295;
        feeds[2] = 0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2;
        feeds[3] = 0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D;
        feeds[4] = 0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c;
        feeds[5] = 0x04689a41629776563E6822F76f2e57D148d28513;
        feeds[6] = 0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4;
        feeds[7] = 0x6A634B235903C4ad6376892180d6fF8612e3Fa68;
        vm.startBroadcast();
        WeekendPrice wp = new WeekendPrice(publisher, tokens, feeds, STALE_AFTER);
        PredictionLedger ledger = new PredictionLedger(publisher, NVDA_FEED, STALE_AFTER);
        WeekendGuard guard = new WeekendGuard(wp, tokens, feeds, STALE_AFTER, GUARD_MAX_WEEKEND_AGE, GUARD_PAUSE_GAP_BPS, GUARD_MIN_SOURCES);
        vm.stopBroadcast();

        // sanity checks on what was just deployed (these also run in the dry run)
        require(wp.publisher() == publisher, "WeekendPrice publisher");
        require(ledger.publisher() == publisher, "Ledger publisher");
        require(address(guard.weekendPrice()) == address(wp), "Guard weekendPrice");
        require(address(wp.feedOf(tokens[5])) == feeds[5], "NVDAc feed");
        console.log("WeekendPrice   ", address(wp));
        console.log("PredictionLedger", address(ledger));
        console.log("WeekendGuard   ", address(guard));
    }
}
