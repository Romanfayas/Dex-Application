// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title LpFarm
/// @notice MasterChef-style yield farm. Users stake LP tokens (or the reward token itself in a single-asset
///         pool) and earn `rewardToken` at a fixed rate split between pools by allocation points.
///         The farm cannot mint: it pays rewards out of the balance it was funded with, and it never pays
///         rewards out of staked reward-token principal. If it runs dry, users simply receive what is available.
contract LpFarm is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct PoolInfo {
        IERC20 lpToken;
        uint256 allocPoint;
        uint256 lastRewardTime;
        uint256 accRewardPerShare; // scaled by 1e12
        uint256 totalStaked;
    }

    struct UserInfo {
        uint256 amount;
        uint256 rewardDebt;
    }

    uint256 private constant PRECISION = 1e12;

    IERC20 public immutable rewardToken;
    uint256 public rewardPerSecond;
    uint256 public totalAllocPoint;
    PoolInfo[] public poolInfo;
    mapping(address => uint256) private lpIndexPlusOne;
    mapping(uint256 => mapping(address => UserInfo)) public userInfo;

    event PoolAdded(uint256 indexed pid, address indexed lpToken, uint256 allocPoint);
    event PoolAllocChanged(uint256 indexed pid, uint256 allocPoint);
    event RewardRateChanged(uint256 rewardPerSecond);
    event Deposit(address indexed user, uint256 indexed pid, uint256 amount);
    event Withdraw(address indexed user, uint256 indexed pid, uint256 amount);
    event Harvest(address indexed user, uint256 indexed pid, uint256 amount);
    event EmergencyWithdraw(address indexed user, uint256 indexed pid, uint256 amount);

    constructor(address _rewardToken, uint256 _rewardPerSecond, address initialOwner) Ownable(initialOwner) {
        rewardToken = IERC20(_rewardToken);
        rewardPerSecond = _rewardPerSecond;
    }

    function poolLength() external view returns (uint256) {
        return poolInfo.length;
    }

    // ------------------------------------------------------------------ admin

    function addPool(address lpToken, uint256 allocPoint) external onlyOwner {
        require(lpIndexPlusOne[lpToken] == 0, "FARM: POOL_EXISTS");
        massUpdatePools();
        totalAllocPoint += allocPoint;
        poolInfo.push(PoolInfo(IERC20(lpToken), allocPoint, block.timestamp, 0, 0));
        lpIndexPlusOne[lpToken] = poolInfo.length;
        emit PoolAdded(poolInfo.length - 1, lpToken, allocPoint);
    }

    function setAllocPoint(uint256 pid, uint256 allocPoint) external onlyOwner {
        massUpdatePools();
        totalAllocPoint = totalAllocPoint - poolInfo[pid].allocPoint + allocPoint;
        poolInfo[pid].allocPoint = allocPoint;
        emit PoolAllocChanged(pid, allocPoint);
    }

    function setRewardPerSecond(uint256 _rewardPerSecond) external onlyOwner {
        massUpdatePools();
        rewardPerSecond = _rewardPerSecond;
        emit RewardRateChanged(_rewardPerSecond);
    }

    // ------------------------------------------------------------------ rewards math

    function massUpdatePools() public {
        for (uint256 i = 0; i < poolInfo.length; i++) updatePool(i);
    }

    function updatePool(uint256 pid) public {
        PoolInfo storage pool = poolInfo[pid];
        if (block.timestamp <= pool.lastRewardTime) return;
        if (pool.totalStaked == 0 || totalAllocPoint == 0) {
            pool.lastRewardTime = block.timestamp;
            return;
        }
        uint256 reward = ((block.timestamp - pool.lastRewardTime) * rewardPerSecond * pool.allocPoint) / totalAllocPoint;
        pool.accRewardPerShare += (reward * PRECISION) / pool.totalStaked;
        pool.lastRewardTime = block.timestamp;
    }

    function pendingReward(uint256 pid, address account) public view returns (uint256) {
        PoolInfo storage pool = poolInfo[pid];
        UserInfo storage user = userInfo[pid][account];
        uint256 acc = pool.accRewardPerShare;
        if (block.timestamp > pool.lastRewardTime && pool.totalStaked != 0 && totalAllocPoint != 0) {
            uint256 reward = ((block.timestamp - pool.lastRewardTime) * rewardPerSecond * pool.allocPoint) / totalAllocPoint;
            acc += (reward * PRECISION) / pool.totalStaked;
        }
        return (user.amount * acc) / PRECISION - user.rewardDebt;
    }

    // ------------------------------------------------------------------ user actions

    function deposit(uint256 pid, uint256 amount) external nonReentrant {
        PoolInfo storage pool = poolInfo[pid];
        UserInfo storage user = userInfo[pid][msg.sender];
        updatePool(pid);
        if (user.amount > 0) _payPending(pid, user, pool);
        if (amount > 0) {
            pool.lpToken.safeTransferFrom(msg.sender, address(this), amount);
            user.amount += amount;
            pool.totalStaked += amount;
        }
        user.rewardDebt = (user.amount * pool.accRewardPerShare) / PRECISION;
        emit Deposit(msg.sender, pid, amount);
    }

    function withdraw(uint256 pid, uint256 amount) external nonReentrant {
        PoolInfo storage pool = poolInfo[pid];
        UserInfo storage user = userInfo[pid][msg.sender];
        require(user.amount >= amount, "FARM: INSUFFICIENT_STAKE");
        updatePool(pid);
        _payPending(pid, user, pool);
        if (amount > 0) {
            user.amount -= amount;
            pool.totalStaked -= amount;
            pool.lpToken.safeTransfer(msg.sender, amount);
        }
        user.rewardDebt = (user.amount * pool.accRewardPerShare) / PRECISION;
        emit Withdraw(msg.sender, pid, amount);
    }

    function harvest(uint256 pid) external nonReentrant {
        PoolInfo storage pool = poolInfo[pid];
        UserInfo storage user = userInfo[pid][msg.sender];
        updatePool(pid);
        _payPending(pid, user, pool);
        user.rewardDebt = (user.amount * pool.accRewardPerShare) / PRECISION;
    }

    /// @notice Leave without rewards (escape hatch if reward accounting ever misbehaves).
    function emergencyWithdraw(uint256 pid) external nonReentrant {
        PoolInfo storage pool = poolInfo[pid];
        UserInfo storage user = userInfo[pid][msg.sender];
        uint256 amount = user.amount;
        user.amount = 0;
        user.rewardDebt = 0;
        pool.totalStaked -= amount;
        pool.lpToken.safeTransfer(msg.sender, amount);
        emit EmergencyWithdraw(msg.sender, pid, amount);
    }

    // ------------------------------------------------------------------ internals

    function _payPending(uint256 pid, UserInfo storage user, PoolInfo storage pool) internal {
        uint256 pending = (user.amount * pool.accRewardPerShare) / PRECISION - user.rewardDebt;
        if (pending == 0) return;
        uint256 paid = _safeRewardTransfer(msg.sender, pending);
        emit Harvest(msg.sender, pid, paid);
    }

    /// @dev Reward balance that is NOT somebody's staked principal (matters for the single-asset reward pool).
    function availableRewards() public view returns (uint256) {
        uint256 locked;
        for (uint256 i = 0; i < poolInfo.length; i++) {
            if (address(poolInfo[i].lpToken) == address(rewardToken)) locked += poolInfo[i].totalStaked;
        }
        uint256 bal = rewardToken.balanceOf(address(this));
        return bal > locked ? bal - locked : 0;
    }

    function _safeRewardTransfer(address to, uint256 amount) internal returns (uint256 paid) {
        uint256 avail = availableRewards();
        paid = amount > avail ? avail : amount;
        if (paid > 0) rewardToken.safeTransfer(to, paid);
    }
}
