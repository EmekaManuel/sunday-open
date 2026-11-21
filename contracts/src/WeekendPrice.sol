// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IChainlinkFeed} from "./IChainlinkFeed.sol";

/// @title WeekendPrice
/// @notice A reference price for tokenized stocks while their Chainlink feed is frozen (weekends, holidays).
/// @dev TRUST: one publisher address (Sunday Open's service) posts the price. The contract does not verify
/// the signals behind it; it only enforces sanity (band order, forward time, feed actually stale) and computes
/// the gap against the live Chainlink answer itself. Nothing here moves funds or touches Aave. Consumers
/// should treat the value as an informational reference and, as the WeekendGuard does, only ever use it
/// to be more cautious. Non-upgradeable. The publisher can hand its role to another address; there is no other admin.
contract WeekendPrice {
    struct Price {
        uint128 medianE8; // median of the available weekend signals, 8 decimals like Chainlink
        uint128 lowE8; // lowest signal
        uint128 highE8; // highest signal
        uint128 fridayE8; // the frozen Chainlink answer at post time (read here, not supplied)
        int32 gapBps; // (median - friday) / friday in basis points, computed here
        uint8 sources; // number of signals behind the median
        uint64 timestamp; // time of the signal reading, supplied by the publisher
    }

    struct Update {
        address token;
        uint128 medianE8;
        uint128 lowE8;
        uint128 highE8;
        uint8 sources;
        uint64 timestamp;
    }

    /// @notice Seconds a Chainlink feed must have gone without an update before a weekend price is accepted.
    uint256 public immutable staleAfter;
    address public publisher;

    mapping(address token => IChainlinkFeed) public feedOf;
    mapping(address token => Price) private _latest;

    event WeekendPricePosted(
        address indexed token, uint128 medianE8, uint128 lowE8, uint128 highE8, uint128 fridayE8, int32 gapBps, uint8 sources, uint64 timestamp
    );
    event PublisherChanged(address indexed previousPublisher, address indexed newPublisher);

    error NotPublisher();
    error UnknownToken(address token);
    error FeedNotStale(address token, uint256 age);
    error BadBand();
    error BadTimestamp();
    error NoSources();
    error LengthMismatch();
    error BadFeedAnswer(address token);

    constructor(address publisher_, address[] memory tokens, address[] memory feeds, uint256 staleAfter_) {
        if (tokens.length != feeds.length) revert LengthMismatch();
        publisher = publisher_;
        staleAfter = staleAfter_;
        for (uint256 i; i < tokens.length; ++i) feedOf[tokens[i]] = IChainlinkFeed(feeds[i]);
        emit PublisherChanged(address(0), publisher_);
    }

    function post(Update[] calldata updates) external {
        if (msg.sender != publisher) revert NotPublisher();
        for (uint256 i; i < updates.length; ++i) _post(updates[i]);
    }

    function _post(Update calldata u) internal {
        IChainlinkFeed feed = feedOf[u.token];
        if (address(feed) == address(0)) revert UnknownToken(u.token);

        (, int256 answer,, uint256 updatedAt,) = feed.latestRoundData();
        if (answer <= 0) revert BadFeedAnswer(u.token);
        uint256 age = block.timestamp - updatedAt;
        if (age <= staleAfter) revert FeedNotStale(u.token, age);

        if (u.sources == 0) revert NoSources();
        if (u.lowE8 == 0 || u.lowE8 > u.medianE8 || u.medianE8 > u.highE8) revert BadBand();
        if (u.timestamp > block.timestamp || u.timestamp <= _latest[u.token].timestamp) revert BadTimestamp();

        uint128 friday = uint128(uint256(answer));
        int256 gap = (int256(uint256(u.medianE8)) - int256(uint256(friday))) * 10_000 / int256(uint256(friday));
        // a gap beyond int32 range cannot be a real price; clamp rather than revert so a bad post is still visible
        if (gap > type(int32).max) gap = type(int32).max;
        if (gap < type(int32).min) gap = type(int32).min;

        _latest[u.token] = Price(u.medianE8, u.lowE8, u.highE8, friday, int32(gap), u.sources, u.timestamp);
        emit WeekendPricePosted(u.token, u.medianE8, u.lowE8, u.highE8, friday, int32(gap), u.sources, u.timestamp);
    }

    function latest(address token) external view returns (Price memory) {
        return _latest[token];
    }

    /// @notice True if a price exists and was read no more than `maxAge` seconds ago.
    function isFresh(address token, uint256 maxAge) external view returns (bool) {
        uint64 ts = _latest[token].timestamp;
        return ts != 0 && block.timestamp - ts <= maxAge;
    }

    function transferPublisher(address newPublisher) external {
        if (msg.sender != publisher) revert NotPublisher();
        emit PublisherChanged(publisher, newPublisher);
        publisher = newPublisher;
    }
}
