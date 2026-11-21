// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IChainlinkFeed} from "./IChainlinkFeed.sol";

/// @title PredictionLedger
/// @notice Commit-reveal log for Sunday Open's forecasts. The hash is written while the reference feed is
/// still frozen; after the feed restarts, anyone can reveal the JSON, and the contract checks it hashes to
/// the commitment. A forecast cannot be filled in after the fact.
/// @dev Only `publisher` commits (to stop spam). Reveal is open to anyone because it is hash-checked.
/// The forecast is an estimate; scoring against real liquidations is done off chain from the revealed JSON
/// and the Spoke's LiquidationCall events. Non-upgradeable; no admin.
contract PredictionLedger {
    struct Commitment {
        bytes32 hash;
        uint64 committedAt;
        bool revealed;
    }

    IChainlinkFeed public immutable referenceFeed;
    uint256 public immutable staleAfter;
    address public immutable publisher;

    /// weekendId => ordered commitments (a weekend can have several, e.g. Saturday noon and Sunday evening)
    mapping(uint256 weekendId => Commitment[]) private _commitments;

    event Committed(uint256 indexed weekendId, uint256 indexed index, bytes32 hash, uint64 committedAt);
    event Revealed(uint256 indexed weekendId, uint256 indexed index, bytes32 hash, string json);

    error NotPublisher();
    error FeedAlreadyReopened(uint256 age);
    error FeedNotReopened();
    error UnknownCommitment();
    error AlreadyRevealed();
    error HashMismatch(bytes32 expected, bytes32 actual);

    constructor(address publisher_, address referenceFeed_, uint256 staleAfter_) {
        publisher = publisher_;
        referenceFeed = IChainlinkFeed(referenceFeed_);
        staleAfter = staleAfter_;
    }

    /// @notice Lock a forecast hash. Only while the reference feed is stale (weekend not over).
    function commit(uint256 weekendId, bytes32 hash) external returns (uint256 index) {
        if (msg.sender != publisher) revert NotPublisher();
        (,,, uint256 updatedAt,) = referenceFeed.latestRoundData();
        uint256 age = block.timestamp - updatedAt;
        if (age <= staleAfter) revert FeedAlreadyReopened(age);
        index = _commitments[weekendId].length;
        _commitments[weekendId].push(Commitment(hash, uint64(block.timestamp), false));
        emit Committed(weekendId, index, hash, uint64(block.timestamp));
    }

    /// @notice Publish the forecast once the feed has updated after the commit. Anyone may call.
    function reveal(uint256 weekendId, uint256 index, string calldata json) external {
        if (index >= _commitments[weekendId].length) revert UnknownCommitment();
        Commitment storage c = _commitments[weekendId][index];
        if (c.revealed) revert AlreadyRevealed();
        (,,, uint256 updatedAt,) = referenceFeed.latestRoundData();
        if (updatedAt <= c.committedAt) revert FeedNotReopened();
        bytes32 actual = keccak256(bytes(json));
        if (actual != c.hash) revert HashMismatch(c.hash, actual);
        c.revealed = true;
        emit Revealed(weekendId, index, actual, json);
    }

    function commitmentCount(uint256 weekendId) external view returns (uint256) {
        return _commitments[weekendId].length;
    }

    function commitmentOf(uint256 weekendId, uint256 index) external view returns (Commitment memory) {
        return _commitments[weekendId][index];
    }
}
