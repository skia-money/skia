// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

import {SwapERC20} from "../src/SwapERC20.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

/// forge-std-free cheatcode mirror — the contracts tree is deliberately
/// dependency-free (foundry.toml: no remappings, no OpenZeppelin), so this
/// battery declares the cheatcodes it needs against the canonical hevm
/// address instead of importing forge-std/Test. Assertions are Solidity-side
/// reverts (version-robust across forge releases).
interface Vm {
    function addr(uint256 privateKey) external returns (address);
    function prank(address txOrigin) external;
    function startPrank(address txOrigin) external;
    function stopPrank() external;
    function expectRevert() external;
    function expectRevert(bytes calldata revertData) external;
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function toString(uint256 value) external returns (string memory);
}

/// F4 battery (2026-12-25 Morpho governance pre-rollout review — R1 token
/// hardening): the SafeERC20-style _callBool wrapper in _settle(). The
/// PRE-FIX strict typed interface (`IERC20.transferFrom(...) returns (bool)`
/// under require) reverted at ABI decode on tokens that return ZERO
/// returndata on success (USDT-class) — the deleted "testnet token set is
/// known-standard MockERC20s" comment admitted the assumption. The wrapper
/// (upstream v4's SafeTransferLib posture, no OpenZeppelin) accepts zero-
/// returndata success, still fails closed on explicit `false` and on
/// reverted calls (uniform per-site reason, inner reason masked — Solmate/
/// OZ posture), and keeps a code-existence guard so a codeless token address
/// fails closed exactly as the pre-fix typed call did. Every failed fill is
/// ATOMIC: the nonce burn rolls back with the rest of the state (E1 §1 — a
/// reverted fill never consumes the nonce).
///
/// Rows:
///   row1 — zero-return token settles END-TO-END (signer + fee legs on the
///          zero-return token at 1% protocolFee, sender leg on a standard
///          bool token): all three _settle() call sites in one row.
///   row2 — explicit-`false` token FAILS CLOSED (a naive success-only
///          wrapper would "settle" an order that moved nothing and burn the
///          nonce), nothing moves, nonce survives.
///   row3 — reverting token fails with the UNIFORM per-site reason (the
///          token's own reason is masked), nonce survives.
///   row4 — codeless token address fails closed (pre-fix typed-call parity:
///          the code guard, without which empty returndata from a dead
///          address would read as success), nonce survives.
///
/// HARNESS CALL-ORDERING CONTRACT (inherited from SwapERC20NonceSemantics
/// /SwapERC20SenderAuthorization): _sign() evaluates swap.hashOrder(o) — a
/// REAL external staticcall — so it MUST run before arming vm.prank /
/// vm.expectRevert. Every row: construct → precompute sig → prank →
/// expectRevert (armed rows) → execute.
contract SwapERC20TokenCompatibilityTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    SwapERC20 internal swap;
    MockZeroReturnToken internal zeroReturn; // USDT-class — the F4 subject
    MockFalseReturnToken internal falseReturn;
    MockRevertingToken internal reverting;
    MockERC20 internal tokenB; // standard bool-returning token (taker leg)

    uint256 internal constant MAKER_PK = 0xA11CE;
    uint256 internal constant TAKER_PK = 0xC0FFEE;
    address internal maker;
    address internal taker;

    uint256 internal constant AMOUNT = 100e6; // zero-return token: 6 decimals (venue-realistic)
    uint256 internal constant B_AMOUNT = 100e18;
    uint256 internal constant FEE_BPS = 100; // 1% — exercises the FEE call site

    /// USDT-class token: successful transferFrom moves balances but returns
    /// ZERO returndata (a function without a `returns` clause compiles to an
    /// empty returndata). This is the class the PRE-FIX strict typed
    /// interface could never settle against (ABI decode revert on a
    /// successful transfer).
    contract-level mocks live below;
}
