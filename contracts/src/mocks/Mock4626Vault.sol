// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title Mock4626Vault — abstract ERC-4626 fixture for the Capital State Registry
 *        first-test plan (RFC docs/phase2/capital-state-registry-rfc-v0.1.md §9).
 *
 * PURPOSE (deliverable 3, "two ERC-4626 mocks so Yield is CONTRACT-SOURCED"):
 * the registry's Yield field must be READ from the contract (asset(),
 * previewRedeem, yieldRateBps, exitWindowSeconds) — never hand-configured — so
 * the acceptance test validates the data-sourcing PATH, not just schema shape.
 *
 * Two concrete subclasses ship:
 *   - Mock4626InstantExit  — mock yield vault, instant exit, 300 bps/yr
 *   - Mock4626LongExit     — mock staked asset, 900 bps/yr, 3-day exit window
 *
 * MODEL
 *   - Self-contained (no OpenZeppelin), consistent with the repo's fixture style.
 *   - Appreciating share price: linear per-second accrual on totalPrincipal at
 *     `yieldRateBps` per year (integer math; no floats), anchored at deploy.
 *   - The yield pool is the underlying balance seeded at deploy time (the test
 *     faucet-to-vault transfer); `totalAssets()` is the HONEST inventory while
 *     `totalValuation()` is the principal+accrual basis the preview math uses.
 *   - Exit window: `deposit()` restarts the per-owner lock
 *     (`exitAvailableAt = depositAt + exitWindowSeconds`). Redeem/withdraw
 *     revert EXIT_WINDOW_ACTIVE inside the window — the on-chain leg of the
 *     RFC negative control ("1-hour-deadline agent must REFUSE the 3-day-exit
 *     asset"). Deviation note: EIP-4626 soft-guides preview* to not revert;
 *     here the revert IS the fact under test, and `exitAvailableAt` is the
 *     non-reverting read the registry maps instead.
 *
 * TESTNET ONLY. No access control on the underlying faucet economics (by
 * design, inherited from MockERC20's posture). NEVER deploy to mainnet.
 */
/// @notice Minimal underlying surface (MockERC20 and any standard ERC-20).
interface IERC20Like {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

abstract contract Mock4626Vault {
    /* ------------------------------------------------------------------ */
    /* ERC-20 (share token)                                                */
    /* ------------------------------------------------------------------ */

    string public name;
    string public symbol;
    uint8 public immutable decimals;

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    /* ------------------------------------------------------------------ */
    /* ERC-4626 surface + registry facts                                   */
    /* ------------------------------------------------------------------ */

    /// @notice Underlying token (contract-sourced backing fact).
    address public immutable asset;

    /// @notice CONTRACT-SOURCED yield fact: annual rate in integer bps (R5 — no floats).
    uint256 public immutable yieldRateBps;

    /// @notice CONTRACT-SOURCED exit fact: seconds a fresh deposit is locked. 0 = instant.
    uint256 public immutable exitWindowSeconds;

    uint256 public immutable startedAt; // accrual anchor (deploy time)

    event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares);
    event Withdrawal(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares);

    uint256 internal constant PRICE_SCALE = 1e18;
    uint256 internal constant YEAR = 365 days;

    /// @notice Underlying recorded at deposit time (the accrual basis).
    uint256 public totalPrincipal;
    /// @notice Per-owner position open time — the exit-clock restart.
    mapping(address => uint256) public depositAt;

    constructor(
        address underlying_,
        string memory name_,
        string memory symbol_,
        uint8 decimals_,
        uint256 yieldRateBps_,
        uint256 exitWindowSeconds_
    ) {
        require(underlying_ != address(0), "INVALID_ASSET");
        require(yieldRateBps_ <= 10_000, "INVALID_RATE");
        asset = underlying_;
        name = name_;
        symbol = symbol_;
        decimals = decimals_;
        yieldRateBps = yieldRateBps_;
        exitWindowSeconds = exitWindowSeconds_;
        startedAt = block.timestamp;
    }

    /* ------------------------------------------------------------------ */
    /* Valuation + conversion (integer, floor in favor of the vault)       */
    /* ------------------------------------------------------------------ */

    /// @notice Accrued yield since deploy on the recorded principal.
    function accruedYield() public view returns (uint256) {
        return (totalPrincipal * yieldRateBps * (block.timestamp - startedAt)) / (10_000 * YEAR);
    }

    /// @notice Principal + accrual — the basis share-price math runs on.
    function totalValuation() public view returns (uint256) {
        return totalPrincipal + accruedYield();
    }

    /// @notice HONEST inventory: actual underlying held (includes the seeded yield pool).
    function totalAssets() public view returns (uint256) {
        return IERC20Like(asset).balanceOf(address(this));
    }

    function assetsPerShare() public view returns (uint256) {
        if (totalSupply == 0) return PRICE_SCALE;
        return (totalValuation() * PRICE_SCALE) / totalSupply;
    }

    /// @notice Deposit-side conversion, rounded UP in favor of the vault.
    function convertToShares(uint256 assets_) public view returns (uint256) {
        uint256 price = assetsPerShare();
        return ((assets_ * PRICE_SCALE) + price - 1) / price;
    }

    /// @notice Redeem-side conversion, rounded DOWN in favor of the vault.
    function convertToAssets(uint256 shares_) public view returns (uint256) {
        return (shares_ * assetsPerShare()) / PRICE_SCALE;
    }

    /* ------------------------------------------------------------------ */
    /* ERC-4626 standard views                                             */
    /* ------------------------------------------------------------------ */

    function maxDeposit(address) external pure returns (uint256) {
        return type(uint256).max;
    }

    function maxMint(address) external pure returns (uint256) {
        return type(uint256).max;
    }

    function maxWithdraw(address owner) external view returns (uint256) {
        return _redeemable(owner) ? convertToAssets(balanceOf[owner]) : 0;
    }

    function maxRedeem(address owner) external view returns (uint256) {
        return _redeemable(owner) ? balanceOf[owner] : 0;
    }

    function previewDeposit(uint256 assets_) external view returns (uint256) {
        return convertToShares(assets_);
    }

    /// public (not external): called internally by mint().
    function previewMint(uint256 shares_) public view returns (uint256) {
        uint256 price = assetsPerShare();
        return ((shares_ * price) + PRICE_SCALE - 1) / PRICE_SCALE;
    }

    function previewRedeem(uint256 shares_) external view returns (uint256) {
        // Inside the exit window the preview reverts: the revert IS the fact
        // under test (see header). Non-reverting read = exitAvailableAt(owner).
        require(_redeemable(msg.sender), "EXIT_WINDOW_ACTIVE");
        return convertToAssets(shares_);
    }

    /// public (not external): called internally by withdraw().
    function previewWithdraw(uint256 assets_) public view returns (uint256) {
        require(_redeemable(msg.sender), "EXIT_WINDOW_ACTIVE");
        uint256 price = assetsPerShare();
        return ((assets_ * PRICE_SCALE) + price - 1) / price;
    }

    /// @notice CONTRACT-SOURCED exit fact: when THIS owner may redeem next.
    function exitAvailableAt(address owner) public view returns (uint256) {
        return depositAt[owner] + exitWindowSeconds;
    }

    function _redeemable(address owner) internal view returns (bool) {
        return block.timestamp >= exitAvailableAt(owner);
    }

    /* ------------------------------------------------------------------ */
    /* Mutations                                                           */
    /* ------------------------------------------------------------------ */

    function deposit(uint256 assets_, address receiver) external returns (uint256 shares_) {
        require(assets_ > 0, "INVALID_AMOUNT");
        shares_ = convertToShares(assets_);
        require(
            IERC20Like(asset).transferFrom(msg.sender, address(this), assets_),
            "TRANSFER_FROM_FAILED"
        );
        totalPrincipal += assets_;
        depositAt[receiver] = block.timestamp; // exit-clock restart on every deposit
        _mint(receiver, shares_);
        emit Deposit(msg.sender, receiver, assets_, shares_);
    }

    function mint(uint256 shares_, address receiver) external returns (uint256 assets_) {
        require(shares_ > 0, "INVALID_AMOUNT");
        assets_ = previewMint(shares_);
        require(
            IERC20Like(asset).transferFrom(msg.sender, address(this), assets_),
            "TRANSFER_FROM_FAILED"
        );
        totalPrincipal += assets_;
        depositAt[receiver] = block.timestamp;
        _mint(receiver, shares_);
        emit Deposit(msg.sender, receiver, assets_, shares_);
    }

    function redeem(uint256 shares_, address receiver, address owner) external returns (uint256 assets_) {
        require(shares_ > 0, "INVALID_AMOUNT");
        require(msg.sender == owner || allowance[owner][msg.sender] >= shares_, "UNAUTHORIZED");
        require(_redeemable(owner), "EXIT_WINDOW_ACTIVE");
        if (msg.sender != owner && allowance[owner][msg.sender] != type(uint256).max) {
            allowance[owner][msg.sender] -= shares_;
        }
        assets_ = convertToAssets(shares_);
        _reducePrincipalForShares(shares_);
        _burn(owner, shares_);
        require(IERC20Like(asset).transfer(receiver, assets_), "TRANSFER_FAILED");
        emit Withdrawal(msg.sender, receiver, owner, assets_, shares_);
    }

    function withdraw(uint256 assets_, address receiver, address owner) external returns (uint256 shares_) {
        require(assets_ > 0, "INVALID_AMOUNT");
        shares_ = previewWithdraw(assets_);
        require(msg.sender == owner || allowance[owner][msg.sender] >= shares_, "UNAUTHORIZED");
        require(_redeemable(owner), "EXIT_WINDOW_ACTIVE");
        if (msg.sender != owner && allowance[owner][msg.sender] != type(uint256).max) {
            allowance[owner][msg.sender] -= shares_;
        }
        uint256 paid = convertToAssets(shares_);
        require(paid >= assets_, "ROUNDING_SHORTFALL");
        _reducePrincipalForShares(shares_);
        _burn(owner, shares_);
        require(IERC20Like(asset).transfer(receiver, paid), "TRANSFER_FAILED");
        emit Withdrawal(msg.sender, receiver, owner, paid, shares_);
    }

    /// @notice Keep the accrual basis honest: remove the PRINCIPAL component of
    ///         the redeemed shares (the yield component was never principal).
    function _reducePrincipalForShares(uint256 shares_) internal {
        uint256 principalPerShare = (totalPrincipal * PRICE_SCALE) / totalSupply;
        uint256 principalPart = (shares_ * principalPerShare) / PRICE_SCALE;
        totalPrincipal -= principalPart > totalPrincipal ? totalPrincipal : principalPart;
    }

    function _mint(address to, uint256 amount) internal {
        require(to != address(0), "INVALID_RECIPIENT");
        unchecked {
            totalSupply += amount;
            balanceOf[to] += amount;
        }
        emit Transfer(address(0), to, amount);
    }

    function _burn(address from, uint256 amount) internal {
        require(balanceOf[from] >= amount, "INSUFFICIENT_BALANCE");
        unchecked {
            totalSupply -= amount;
            balanceOf[from] -= amount;
        }
        // ERC-20 BURN form: `from` is the balance loser, to = address(0).
        // Transfer(address(0), from, amount) is the MINT form — emitting it
        // here makes every redeem/withdraw look like a fresh mint to the
        // redeemer in event-space (indexers/reconciliation disagree with
        // balances). Restored from the pre-PR-#30 tree.
        emit Transfer(from, address(0), amount);
    }

    /* ------------------------------------------------------------------ */
    /* Share-token ERC-20 surface                                          */
    /* ------------------------------------------------------------------ */

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "INSUFFICIENT_BALANCE");
        unchecked {
            balanceOf[msg.sender] -= amount;
            balanceOf[to] += amount;
        }
        // ERC-20 sender form: Transfer(msg.sender, to, amount). The mint form
        // (Transfer(address(0), to, ...)) is wrong here, and a successful
        // transfer MUST return true — the signature declares `returns (bool)`
        // and bool-checking callers revert on a false. Restored from the
        // pre-PR-#30 tree.
        emit Transfer(msg.sender, to, amount);
        return true;
    }
}