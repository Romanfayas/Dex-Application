// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Plain fixed-supply ERC-20 created by the launchpad: 18 decimals, no owner, no mint, no pause, no fees.
///         What you see is all there is; the whole supply is minted once, in the constructor.
contract LaunchToken is ERC20 {
    constructor(string memory name_, string memory symbol_, uint256 supply, address to) ERC20(name_, symbol_) {
        _mint(to, supply);
    }
}

interface ILaunchRouter {
    function factory() external view returns (address);
    function WETH() external view returns (address);
    function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)
        external
        payable
        returns (uint256 amountToken, uint256 amountETH, uint256 liquidity);
}

interface ILaunchFactory {
    function getPair(address a, address b) external view returns (address);
}

/// @title TokenLaunchpad
/// @notice One-transaction fair launch. The creator sends ETH; the launchpad deploys a fixed-supply token, pairs
///         `liquidityBps` of the supply with the ETH in a new pool, hands the rest of the supply to the creator
///         and LOCKS the liquidity tokens for at least MIN_LOCK. Because the pool's LP tokens cannot be withdrawn
///         until the lock expires, the creator cannot pull the liquidity out from under buyers ("rug pull").
contract TokenLaunchpad is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant MIN_SUPPLY = 1_000 ether;          // 1,000 tokens (18 decimals)
    uint256 public constant MAX_SUPPLY = 1_000_000_000_000 ether; // 1 trillion
    uint16 public constant MIN_LIQUIDITY_BPS = 5_000;          // at least half of the supply goes into the pool
    uint16 public constant MAX_LIQUIDITY_BPS = 10_000;
    uint32 public constant MIN_LOCK = 1 days;
    uint32 public constant MAX_LOCK = 3650 days;
    uint256 public constant MIN_ETH = 0.001 ether;

    ILaunchRouter public immutable router;
    ILaunchFactory public immutable factory;
    address public immutable weth;

    struct Lock { address owner; address pair; uint256 amount; uint64 unlockTime; bool withdrawn; }
    uint256 public nextLockId;
    mapping(uint256 => Lock) public locks;

    event TokenLaunched(
        uint256 indexed lockId, address indexed creator, address indexed token, address pair,
        string name, string symbol, uint256 supply, uint256 tokensToLiquidity, uint256 ethLiquidity, uint256 lpLocked, uint64 unlockTime
    );
    event LockExtended(uint256 indexed lockId, uint64 unlockTime);
    event LiquidityUnlocked(uint256 indexed lockId, address indexed owner, uint256 amount);

    constructor(address _router) {
        router = ILaunchRouter(_router);
        factory = ILaunchFactory(ILaunchRouter(_router).factory());
        weth = ILaunchRouter(_router).WETH();
    }

    function launch(string calldata name, string calldata symbol, uint256 supply, uint16 liquidityBps, uint32 lockSeconds)
        external
        payable
        nonReentrant
        returns (address token, address pair, uint256 lockId)
    {
        require(bytes(name).length > 0 && bytes(name).length <= 40, "LAUNCH: NAME");
        require(bytes(symbol).length > 0 && bytes(symbol).length <= 11, "LAUNCH: SYMBOL");
        require(supply >= MIN_SUPPLY && supply <= MAX_SUPPLY, "LAUNCH: SUPPLY");
        require(liquidityBps >= MIN_LIQUIDITY_BPS && liquidityBps <= MAX_LIQUIDITY_BPS, "LAUNCH: LIQUIDITY_BPS");
        require(lockSeconds >= MIN_LOCK && lockSeconds <= MAX_LOCK, "LAUNCH: LOCK");
        require(msg.value >= MIN_ETH, "LAUNCH: ETH");

        LaunchToken t = new LaunchToken(name, symbol, supply, address(this));
        token = address(t);
        uint256 toPool = (supply * liquidityBps) / 10_000;
        IERC20(token).forceApprove(address(router), toPool);
        // The token is brand new, so its pool cannot exist yet and nobody can have skewed its price.
        (uint256 amountToken, uint256 amountEth, uint256 lp) =
            router.addLiquidityETH{value: msg.value}(token, toPool, toPool, msg.value, address(this), block.timestamp);
        pair = factory.getPair(token, weth);

        // everything that is not in the pool belongs to the creator
        uint256 rest = IERC20(token).balanceOf(address(this));
        if (rest > 0) IERC20(token).safeTransfer(msg.sender, rest);

        lockId = nextLockId++;
        uint64 unlockAt = uint64(block.timestamp) + lockSeconds;
        locks[lockId] = Lock({owner: msg.sender, pair: pair, amount: lp, unlockTime: unlockAt, withdrawn: false});
        emit TokenLaunched(lockId, msg.sender, token, pair, name, symbol, supply, amountToken, amountEth, lp, unlockAt);
    }

    /// @notice Lock owners may lengthen (never shorten) a lock.
    function extendLock(uint256 lockId, uint64 newUnlockTime) external {
        Lock storage l = locks[lockId];
        require(l.owner == msg.sender, "LAUNCH: NOT_OWNER");
        require(!l.withdrawn, "LAUNCH: WITHDRAWN");
        require(newUnlockTime > l.unlockTime, "LAUNCH: NOT_LONGER");
        require(newUnlockTime <= block.timestamp + MAX_LOCK, "LAUNCH: TOO_LONG");
        l.unlockTime = newUnlockTime;
        emit LockExtended(lockId, newUnlockTime);
    }

    /// @notice After the lock expires the owner can take the liquidity tokens.
    function unlock(uint256 lockId) external nonReentrant {
        Lock storage l = locks[lockId];
        require(l.owner == msg.sender, "LAUNCH: NOT_OWNER");
        require(!l.withdrawn, "LAUNCH: WITHDRAWN");
        require(block.timestamp >= l.unlockTime, "LAUNCH: LOCKED");
        l.withdrawn = true;
        IERC20(l.pair).safeTransfer(msg.sender, l.amount);
        emit LiquidityUnlocked(lockId, msg.sender, l.amount);
    }
}
