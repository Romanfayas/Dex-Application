// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IDcaRouter {
    function WETH() external view returns (address payable);

    function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        returns (uint256[] memory amounts);

    function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        returns (uint256[] memory amounts);
}

interface IDcaWETH {
    function deposit() external payable;
    function withdraw(uint256 amount) external;
}

/// @title DcaVault
/// @notice Recurring buys (dollar-cost averaging). The maker escrows `amountPerCycle * cycles` up front and a
///         keeper executes one cycle every `interval` seconds. Each cycle's swap output goes straight to the
///         maker, and every cycle must pay at least `minOutPerCycle` (the maker's price floor), so a keeper can
///         only choose WHEN to run a due cycle, never get a worse price than the maker allowed. The maker can
///         cancel at any time and gets the unexecuted remainder back.
contract DcaVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Status { None, Active, Completed, Cancelled }

    struct Plan {
        address maker;
        address tokenIn;
        address tokenOut;
        uint128 amountPerCycle;
        uint128 minOutPerCycle;
        uint32 interval;
        uint32 cyclesLeft;
        uint64 nextExec;
        Status status;
        bool nativeIn;
        bool nativeOut;
    }

    uint32 public constant MIN_INTERVAL = 60;
    uint32 public constant MAX_INTERVAL = 365 days;
    uint32 public constant MAX_CYCLES = 365;

    IDcaRouter public immutable router;
    address public immutable weth;
    uint256 public nextId = 1;
    mapping(uint256 => Plan) public plans;

    event PlanCreated(
        uint256 indexed id, address indexed maker, address tokenIn, address tokenOut, uint256 amountPerCycle,
        uint32 cycles, uint32 interval, uint256 minOutPerCycle, bool nativeIn, bool nativeOut
    );
    event PlanExecuted(uint256 indexed id, address indexed keeper, uint256 amountIn, uint256 amountOut, uint32 cyclesLeft, uint64 nextExec);
    event PlanCompleted(uint256 indexed id);
    event PlanCancelled(uint256 indexed id, uint256 refund);

    constructor(address _router) {
        router = IDcaRouter(_router);
        weth = IDcaRouter(_router).WETH();
    }

    receive() external payable {
        require(msg.sender == weth, "DCA: ONLY_WETH");
    }

    // ------------------------------------------------------------------ create

    function createPlan(
        address tokenIn, address tokenOut, uint256 amountPerCycle, uint32 cycles, uint32 interval, uint256 minOutPerCycle, bool nativeOut
    ) external nonReentrant returns (uint256 id) {
        id = _create(msg.sender, tokenIn, tokenOut, amountPerCycle, cycles, interval, minOutPerCycle, false, nativeOut);
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountPerCycle * cycles);
    }

    /// @dev msg.value is split evenly over `cycles` (it must be divisible).
    function createPlanETH(address tokenOut, uint32 cycles, uint32 interval, uint256 minOutPerCycle, bool nativeOut)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        require(cycles > 0 && msg.value % cycles == 0, "DCA: VALUE_NOT_DIVISIBLE");
        id = _create(msg.sender, weth, tokenOut, msg.value / cycles, cycles, interval, minOutPerCycle, true, nativeOut);
        IDcaWETH(weth).deposit{value: msg.value}();
    }

    function _create(
        address maker, address tokenIn, address tokenOut, uint256 amountPerCycle, uint32 cycles, uint32 interval,
        uint256 minOutPerCycle, bool nativeIn, bool nativeOut
    ) internal returns (uint256 id) {
        require(tokenIn != tokenOut, "DCA: SAME_TOKEN");
        require(amountPerCycle > 0 && amountPerCycle <= type(uint128).max, "DCA: BAD_AMOUNT");
        require(minOutPerCycle > 0 && minOutPerCycle <= type(uint128).max, "DCA: BAD_MIN_OUT");
        require(cycles > 0 && cycles <= MAX_CYCLES, "DCA: BAD_CYCLES");
        require(interval >= MIN_INTERVAL && interval <= MAX_INTERVAL, "DCA: BAD_INTERVAL");
        require(!nativeOut || tokenOut == weth, "DCA: NATIVE_OUT_NEEDS_WETH");
        id = nextId++;
        plans[id] = Plan(
            maker, tokenIn, tokenOut, uint128(amountPerCycle), uint128(minOutPerCycle), interval, cycles,
            uint64(block.timestamp), Status.Active, nativeIn, nativeOut
        ); // first cycle is due immediately
        emit PlanCreated(id, maker, tokenIn, tokenOut, amountPerCycle, cycles, interval, minOutPerCycle, nativeIn, nativeOut);
    }

    // ------------------------------------------------------------------ execute / cancel

    /// @notice Run one due cycle through `path`. Callable by anyone.
    function execute(uint256 id, address[] calldata path) external nonReentrant returns (uint256 amountOut) {
        Plan storage p = plans[id];
        require(p.status == Status.Active, "DCA: NOT_ACTIVE");
        require(block.timestamp >= p.nextExec, "DCA: NOT_DUE");
        require(path.length >= 2 && path.length <= 4, "DCA: BAD_PATH_LENGTH");
        require(path[0] == p.tokenIn && path[path.length - 1] == p.tokenOut, "DCA: BAD_PATH");

        p.cyclesLeft -= 1; // effects before interactions
        p.nextExec = uint64(block.timestamp) + p.interval;
        uint256 amountIn = p.amountPerCycle;
        IERC20(p.tokenIn).forceApprove(address(router), amountIn);
        uint256[] memory amounts = p.nativeOut
            ? router.swapExactTokensForETH(amountIn, p.minOutPerCycle, path, p.maker, block.timestamp)
            : router.swapExactTokensForTokens(amountIn, p.minOutPerCycle, path, p.maker, block.timestamp);
        amountOut = amounts[amounts.length - 1];
        emit PlanExecuted(id, msg.sender, amountIn, amountOut, p.cyclesLeft, p.nextExec);
        if (p.cyclesLeft == 0) {
            p.status = Status.Completed;
            emit PlanCompleted(id);
        }
    }

    function cancel(uint256 id) external nonReentrant {
        Plan storage p = plans[id];
        require(p.status == Status.Active, "DCA: NOT_ACTIVE");
        require(p.maker == msg.sender, "DCA: NOT_MAKER");
        p.status = Status.Cancelled;
        uint256 refund = uint256(p.amountPerCycle) * p.cyclesLeft;
        if (p.nativeIn) {
            IDcaWETH(weth).withdraw(refund);
            (bool ok,) = p.maker.call{value: refund}("");
            require(ok, "DCA: ETH_REFUND_FAILED");
        } else {
            IERC20(p.tokenIn).safeTransfer(p.maker, refund);
        }
        emit PlanCancelled(id, refund);
    }
}
