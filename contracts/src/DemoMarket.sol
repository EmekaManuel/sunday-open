// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {WeekendGuard} from "./WeekendGuard.sol";

interface IERC20Min {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title DemoMarket
/// @notice DEMO ONLY. A deliberately tiny market: supply one stock token, borrow USDC, no interest, one collateral.
/// It exists to show a lending app using WeekendGuard: new borrows and withdrawals use `borrowPrice` and respect
/// `borrowPaused`; liquidations use `liquidationPrice` (Chainlink). It is run on a fork and labelled as a demo.
/// Not audited, not for real funds.
contract DemoMarket {
    WeekendGuard public immutable guard;
    IERC20Min public immutable collateral; // 8 decimals (B20 stock token)
    IERC20Min public immutable debtAsset; // 6 decimals (USDC)
    uint256 public immutable collateralFactorBps; // e.g. 7000 = 70%
    uint256 public constant LIQUIDATION_BONUS_BPS = 500; // 5%

    mapping(address => uint256) public supplied; // collateral units (8 dec)
    mapping(address => uint256) public debt; // USDC units (6 dec)

    error BorrowPausedForWeekend();
    error ExceedsBorrowLimit();
    error WithdrawWouldBreakLimit();
    error NotLiquidatable();
    error TransferFailed();

    event Supplied(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event Borrowed(address indexed user, uint256 amount);
    event Repaid(address indexed user, uint256 amount);
    event Liquidated(address indexed user, address indexed liquidator, uint256 repaid, uint256 seized);

    constructor(WeekendGuard guard_, IERC20Min collateral_, IERC20Min debtAsset_, uint256 cfBps) {
        guard = guard_;
        collateral = collateral_;
        debtAsset = debtAsset_;
        collateralFactorBps = cfBps;
    }

    /// value of `amount` collateral units in USDC units at an 8-decimal price (8 dec token -> 6 dec USDC)
    function _value(uint256 amount, uint256 priceE8) internal pure returns (uint256) {
        return amount * priceE8 / 1e10;
    }

    function maxBorrow(address user) public view returns (uint256) {
        uint256 limit = _value(supplied[user], guard.borrowPrice(address(collateral))) * collateralFactorBps / 10_000;
        return limit > debt[user] ? limit - debt[user] : 0;
    }

    function supply(uint256 amount) external {
        supplied[msg.sender] += amount;
        if (!collateral.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
        emit Supplied(msg.sender, amount);
    }

    function borrow(uint256 amount) external {
        if (guard.borrowPaused(address(collateral))) revert BorrowPausedForWeekend();
        debt[msg.sender] += amount;
        uint256 limit = _value(supplied[msg.sender], guard.borrowPrice(address(collateral))) * collateralFactorBps / 10_000;
        if (debt[msg.sender] > limit) revert ExceedsBorrowLimit();
        if (!debtAsset.transfer(msg.sender, amount)) revert TransferFailed();
        emit Borrowed(msg.sender, amount);
    }

    function repay(uint256 amount) external {
        uint256 d = debt[msg.sender];
        if (amount > d) amount = d;
        debt[msg.sender] = d - amount;
        if (!debtAsset.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
        emit Repaid(msg.sender, amount);
    }

    function withdraw(uint256 amount) external {
        supplied[msg.sender] -= amount;
        uint256 limit = _value(supplied[msg.sender], guard.borrowPrice(address(collateral))) * collateralFactorBps / 10_000;
        if (debt[msg.sender] > limit) revert WithdrawWouldBreakLimit();
        if (!collateral.transfer(msg.sender, amount)) revert TransferFailed();
        emit Withdrawn(msg.sender, amount);
    }

    /// Liquidation health uses ONLY the Chainlink price, so the guard can never cause one.
    function isLiquidatable(address user) public view returns (bool) {
        uint256 limit = _value(supplied[user], guard.liquidationPrice(address(collateral))) * collateralFactorBps / 10_000;
        return debt[user] > limit;
    }

    function liquidate(address user, uint256 repayAmount) external {
        if (!isLiquidatable(user)) revert NotLiquidatable();
        uint256 d = debt[user];
        if (repayAmount > d) repayAmount = d;
        uint256 price = guard.liquidationPrice(address(collateral));
        uint256 seize = repayAmount * (10_000 + LIQUIDATION_BONUS_BPS) / 10_000 * 1e10 / price;
        if (seize > supplied[user]) seize = supplied[user];
        debt[user] = d - repayAmount;
        supplied[user] -= seize;
        if (!debtAsset.transferFrom(msg.sender, address(this), repayAmount)) revert TransferFailed();
        if (!collateral.transfer(msg.sender, seize)) revert TransferFailed();
        emit Liquidated(user, msg.sender, repayAmount, seize);
    }
}
