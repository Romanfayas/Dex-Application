// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface ILimitRouter {
    function WETH() external view returns (address payable);

    function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        returns (uint256[] memory amounts);

    function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        returns (uint256[] memory amounts);
}

interface ILimitWETH {
    function deposit() external payable;
    function withdraw(uint256 amount) external;
}

/// @title LimitOrderBook
/// @notice Non-custodial limit orders. The maker escrows `amountIn` of `tokenIn` and states the minimum
///         `tokenOut` they accept. Anyone (a keeper) can fill the order once the AMM can pay at least that
///         amount. The ENTIRE swap output goes to the maker, so a keeper can never extract value; it only
///         pays gas. The maker can cancel at any time, and anyone can return funds of an expired order.
contract LimitOrderBook is ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Status { None, Open, Filled, Cancelled, Expired }

    struct Order {
        address maker;
        address tokenIn;
        address tokenOut;
        uint128 amountIn;
        uint128 minAmountOut;
        uint64 expiry;
        Status status;
        bool nativeIn;  // maker paid with ETH (wrapped into tokenIn = WETH); refunds are paid in ETH
        bool nativeOut; // maker wants ETH out (tokenOut must be WETH)
    }

    ILimitRouter public immutable router;
    address public immutable weth;
    uint256 public nextId = 1;
    mapping(uint256 => Order) public orders;

    event OrderCreated(
        uint256 indexed id, address indexed maker, address tokenIn, address tokenOut, uint256 amountIn,
        uint256 minAmountOut, uint64 expiry, bool nativeIn, bool nativeOut
    );
    event OrderFilled(uint256 indexed id, address indexed keeper, uint256 amountOut);
    event OrderCancelled(uint256 indexed id);
    event OrderExpired(uint256 indexed id);

    constructor(address _router) {
        router = ILimitRouter(_router);
        weth = ILimitRouter(_router).WETH();
    }

    receive() external payable {
        require(msg.sender == weth, "LOB: ONLY_WETH");
    }

    // ------------------------------------------------------------------ create

    function createOrder(address tokenIn, address tokenOut, uint256 amountIn, uint256 minAmountOut, uint64 expiry, bool nativeOut)
        external
        nonReentrant
        returns (uint256 id)
    {
        id = _create(msg.sender, tokenIn, tokenOut, amountIn, minAmountOut, expiry, false, nativeOut);
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
    }

    function createOrderETH(address tokenOut, uint256 minAmountOut, uint64 expiry, bool nativeOut)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        id = _create(msg.sender, weth, tokenOut, msg.value, minAmountOut, expiry, true, nativeOut);
        ILimitWETH(weth).deposit{value: msg.value}();
    }

    function _create(
        address maker, address tokenIn, address tokenOut, uint256 amountIn, uint256 minAmountOut, uint64 expiry,
        bool nativeIn, bool nativeOut
    ) internal returns (uint256 id) {
        require(tokenIn != tokenOut, "LOB: SAME_TOKEN");
        require(amountIn > 0 && amountIn <= type(uint128).max, "LOB: BAD_AMOUNT_IN");
        require(minAmountOut > 0 && minAmountOut <= type(uint128).max, "LOB: BAD_MIN_OUT");
        require(expiry > block.timestamp, "LOB: BAD_EXPIRY");
        require(!nativeOut || tokenOut == weth, "LOB: NATIVE_OUT_NEEDS_WETH");
        id = nextId++;
        orders[id] = Order(maker, tokenIn, tokenOut, uint128(amountIn), uint128(minAmountOut), expiry, Status.Open, nativeIn, nativeOut);
        emit OrderCreated(id, maker, tokenIn, tokenOut, amountIn, minAmountOut, expiry, nativeIn, nativeOut);
    }

    // ------------------------------------------------------------------ fill / cancel

    /// @notice Fill an order through `path` if the AMM pays at least the maker's minimum. Callable by anyone.
    function execute(uint256 id, address[] calldata path) external nonReentrant returns (uint256 amountOut) {
        Order storage o = orders[id];
        require(o.status == Status.Open, "LOB: NOT_OPEN");
        require(block.timestamp <= o.expiry, "LOB: EXPIRED");
        require(path.length >= 2 && path.length <= 4, "LOB: BAD_PATH_LENGTH");
        require(path[0] == o.tokenIn && path[path.length - 1] == o.tokenOut, "LOB: BAD_PATH");

        o.status = Status.Filled; // effects before interactions
        IERC20(o.tokenIn).forceApprove(address(router), o.amountIn);
        uint256[] memory amounts = o.nativeOut
            ? router.swapExactTokensForETH(o.amountIn, o.minAmountOut, path, o.maker, block.timestamp)
            : router.swapExactTokensForTokens(o.amountIn, o.minAmountOut, path, o.maker, block.timestamp);
        amountOut = amounts[amounts.length - 1];
        emit OrderFilled(id, msg.sender, amountOut);
    }

    function cancel(uint256 id) external nonReentrant {
        Order storage o = orders[id];
        require(o.status == Status.Open, "LOB: NOT_OPEN");
        require(o.maker == msg.sender, "LOB: NOT_MAKER");
        o.status = Status.Cancelled;
        _refund(o);
        emit OrderCancelled(id);
    }

    /// @notice Return the escrow of an expired order to its maker. Callable by anyone (keepers do this).
    function refundExpired(uint256 id) external nonReentrant {
        Order storage o = orders[id];
        require(o.status == Status.Open, "LOB: NOT_OPEN");
        require(block.timestamp > o.expiry, "LOB: NOT_EXPIRED");
        o.status = Status.Expired;
        _refund(o);
        emit OrderExpired(id);
    }

    function _refund(Order storage o) internal {
        if (o.nativeIn) {
            ILimitWETH(weth).withdraw(o.amountIn);
            (bool ok,) = o.maker.call{value: o.amountIn}("");
            require(ok, "LOB: ETH_REFUND_FAILED");
        } else {
            IERC20(o.tokenIn).safeTransfer(o.maker, o.amountIn);
        }
    }
}
