// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IChainlinkFeed} from "./IChainlinkFeed.sol";
import {WeekendPrice} from "./WeekendPrice.sol";

/// @title WeekendGuard
/// @notice What a lending app reads instead of Chainlink directly. On weekdays it passes the Chainlink price
/// through. While a feed is frozen it can only make lending MORE cautious.
/// @dev Safety properties (fuzz-tested):
///   1. borrowPrice(token) <= liquidationPrice(token), always.
///   2. liquidationPrice(token) is exactly the Chainlink answer. The guard never changes a liquidation price,
///      so it can never cause a liquidation.
///   3. The weekend price is used only when it is fresh and has at least `minSources` sources.
/// Someone pushing a thin pool down on Saturday can at worst pause new borrowing for the rest of the weekend.
/// Non-upgradeable, no admin.
contract WeekendGuard {
    WeekendPrice public immutable weekendPrice;
    /// Feed is treated as frozen when its last update is older than this.
    uint256 public immutable frozenAfter;
    /// Weekend price must have been read no longer ago than this.
    uint256 public immutable maxWeekendAge;
    /// Borrowing is paused when the weekend price is this many bps (or more) below the Chainlink price.
    uint256 public immutable pauseGapBps;
    uint8 public immutable minSources;

    mapping(address token => IChainlinkFeed) public feedOf;

    error UnknownToken(address token);
    error BadFeedAnswer(address token);
    error LengthMismatch();

    constructor(
        WeekendPrice weekendPrice_,
        address[] memory tokens,
        address[] memory feeds,
        uint256 frozenAfter_,
        uint256 maxWeekendAge_,
        uint256 pauseGapBps_,
        uint8 minSources_
    ) {
        if (tokens.length != feeds.length) revert LengthMismatch();
        weekendPrice = weekendPrice_;
        frozenAfter = frozenAfter_;
        maxWeekendAge = maxWeekendAge_;
        pauseGapBps = pauseGapBps_;
        minSources = minSources_;
        for (uint256 i; i < tokens.length; ++i) feedOf[tokens[i]] = IChainlinkFeed(feeds[i]);
    }

    /// @notice Price to use when liquidating: always the Chainlink answer, 8 decimals.
    function liquidationPrice(address token) public view returns (uint256) {
        (uint256 answer,) = _chainlink(token);
        return answer;
    }

    /// @notice Price to use for new borrows and withdrawals: Chainlink, or the lower weekend price during a freeze.
    function borrowPrice(address token) external view returns (uint256) {
        (uint256 chainlink, bool frozen) = _chainlink(token);
        if (!frozen) return chainlink;
        (bool usable, uint256 weekend) = _weekend(token);
        if (usable && weekend < chainlink) return weekend;
        return chainlink;
    }

    /// @notice True while frozen if the weekend price is at least `pauseGapBps` below Chainlink.
    function borrowPaused(address token) external view returns (bool) {
        (uint256 chainlink, bool frozen) = _chainlink(token);
        if (!frozen) return false;
        (bool usable, uint256 weekend) = _weekend(token);
        if (!usable || weekend >= chainlink) return false;
        return (chainlink - weekend) * 10_000 >= pauseGapBps * chainlink;
    }

    function isFrozen(address token) external view returns (bool) {
        (, bool frozen) = _chainlink(token);
        return frozen;
    }

    function _chainlink(address token) internal view returns (uint256 answer, bool frozen) {
        IChainlinkFeed feed = feedOf[token];
        if (address(feed) == address(0)) revert UnknownToken(token);
        (, int256 a,, uint256 updatedAt,) = feed.latestRoundData();
        if (a <= 0) revert BadFeedAnswer(token);
        answer = uint256(a);
        frozen = block.timestamp > updatedAt && block.timestamp - updatedAt > frozenAfter;
    }

    function _weekend(address token) internal view returns (bool usable, uint256 medianE8) {
        if (!weekendPrice.isFresh(token, maxWeekendAge)) return (false, 0);
        WeekendPrice.Price memory p = weekendPrice.latest(token);
        if (p.sources < minSources || p.medianE8 == 0) return (false, 0);
        return (true, p.medianE8);
    }
}
