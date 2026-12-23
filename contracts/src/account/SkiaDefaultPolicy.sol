// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PackedUserOperation} from "./PackedUserOperation.sol";
import {ISponsorPolicy} from "./ISponsorPolicy.sol";

/**
 * @title SkiaDefaultPolicy — "settlement-only" gas sponsorship policy
 *
 * The default ISponsorPolicy bound to SkiaPaymaster. Philosophy: Skia
 * sponsors TRADING, not arbitrary execution. A userOp is sponsorable iff
 * EVERY inner call is one of:
 *
 *   1. SETTLEMENT CALL      target == SwapERC20 AND value == 0 (any calldata —
 *                           swap, swapAnySender, cancel, authorizations…)
 *   2. SETTLEMENT APPROVAL  value == 0 AND target == any ERC20 AND
 *                           selector == approve AND spender argument ==
 *                           SwapERC20 (the exact prerequisite of the
 *                           settlement rail)
 *   3. SESSION POLICY MGMT  target == userOp.sender AND value == 0 AND
 *                           sender is a VERIFIED factory-created SkiaAccount
 *                           (factory createdAccount registry) AND the inner
 *                           selector is one of the FIVE owner-lane
 *                           session-policy functions (setSessionPolicy /
 *                           revokeSessionKey / setDefaultSessionMaker /
 *                           setSessionMakers / setSessionTokenCaps)
 *   4. DEPLOY-ONLY          initCode present and callData empty (lazy
 *                           account creation carries no execution)
 *
 * SPSEC F3 (2026-12-18 private disclosure, Delynith Security — fixed before
 * the first mainnet broadcast). Lane 3 was previously an UNCONDITIONAL pass
 * for any 0-value call to the account itself: a sponsored self-approve()
 * could grant a drainer rights over tokens held by the account itself, and
 * a fake "account" (an attacker contract that validates any signature)
 * could be used as a free-gas pump for arbitrary self-execution. Lane 3 is
 * now narrowed on two axes: WHO (the sender must be a genuine
 * factory-created SkiaAccount, proven by the unfakeable createdAccount
 * registry — the only writer is the factory itself, and the CREATE2
 * derivation pins the factory as the only possible deployer at a
 * factory-derived address) and WHAT (only the five owner-lane session-policy
 * selectors — the account's own onlyOwner gates remain beneath this lane).
 * TIMING: lazy-deploy is safe — under EntryPoint v0.7 handleOps, the
 * initCode factory call (which writes the registry row) runs BEFORE paymaster
 * validation consults the policy.
 *
 * SPSEC F3 hardening carried with it: the settlement and approval lanes now
 * require value == 0 (settlement is ERC-20-only; a value-carrying op would
 * either revert post-F3b or strand ETH), and executeBatch now rejects a
 * values[] array that is neither empty nor arity-matched (the pre-fix
 * `values.length == 0 ? 0 : values[i]` fallback panicked OOB on a
 * mismatched non-empty values array instead of cleanly refusing the op).
 *
 * Everything else is REJECTED ON-CHAIN (paymaster returns SIG_VALIDATION_
 * FAILED → EntryPoint AA34) — defense in depth beneath the off-chain quota:
 * a leaked verifying signer cannot be used to drain sponsored wallets through
 * arbitrary targets. Token lists are deliberately NOT hardcoded: any token
 * may be approved toward the settlement contract; only the settlement address
 * and the account factory are pinned (constructor args — themselves
 * deterministic via SkiaFactory).
 *
 * Swappability (policy-driven, Copilot constraint): SkiaPaymaster's owner can
 * bind a different ISponsorPolicy at any time via factory.adminCall — without
 * touching the settlement path. Future policies (user-pays, merchant-pays,
 * treasury-subsidized) implement the same interface.
 */
/// @dev Minimal local interface over SkiaAccountFactory.createdAccount —
///      keeps this policy self-contained (the contracts tree deliberately
///      has no import graph beyond the account stack).
interface ISkiaAccountFactoryRegistry {
    function createdAccount(address account) external view returns (bool);
}

contract SkiaDefaultPolicy is ISponsorPolicy {
    /// @notice the ONLY execution target whose gas Skia sponsors (SwapERC20)
    address public immutable settlement;

    /// @notice SPSEC F3: the ONLY account factory whose created accounts may
    ///         run sponsored self-management (lane 3). address(0) disables
    ///         lane 3 entirely (fail-closed posture for deployments that do
    ///         not bind a factory).
    address public immutable accountFactory;

    bytes4 private constant SELECTOR_EXECUTE =
        bytes4(keccak256("execute(address,uint256,bytes)"));
    bytes4 private constant SELECTOR_EXECUTE_BATCH =
        bytes4(keccak256("executeBatch(address[],uint256[],bytes[])"));
    bytes4 private constant SELECTOR_APPROVE =
        bytes4(keccak256("approve(address,uint256)"));

    // Lane-3 allowlist (SPSEC F3): the FIVE owner-lane session-policy write
    // functions on SkiaAccount — each is onlyOwner-gated on the account
    // itself, so this allowlist sponsors exactly the account's own
    // session-key administration and nothing else (no approve, no execute,
    // no arbitrary self-call).
    bytes4 private constant SEL_SET_SESSION_POLICY =
        bytes4(keccak256("setSessionPolicy(address,uint48,uint128,address[],bytes4[])"));
    bytes4 private constant SEL_REVOKE_SESSION_KEY =
        bytes4(keccak256("revokeSessionKey(address)"));
    bytes4 private constant SEL_SET_DEFAULT_SESSION_MAKER =
        bytes4(keccak256("setDefaultSessionMaker(address)"));
    bytes4 private constant SEL_SET_SESSION_MAKERS =
        bytes4(keccak256("setSessionMakers(address,address[],bool)"));
    bytes4 private constant SEL_SET_SESSION_TOKEN_CAPS =
        bytes4(keccak256("setSessionTokenCaps(address,address[],uint128[])"));

    /**
     * @param settlement_     the SwapERC20 settlement contract (lane 1/2 pin)
     * @param accountFactory_ the SkiaAccountFactory (lane 3 registry pin);
     *                        pass address(0) to disable sponsored
     *                        self-management entirely.
     */
    constructor(address settlement_, address accountFactory_) {
        require(settlement_ != address(0), "INVALID_SETTLEMENT");
        settlement = settlement_;
        accountFactory = accountFactory_;
    }

    /// @inheritdoc ISponsorPolicy
    function isSponsorable(PackedUserOperation calldata userOp) external view override returns (bool) {
        return _isSponsorable(userOp);
    }

    function _isSponsorable(PackedUserOperation calldata userOp) internal view returns (bool) {
        // 4) deploy-only op: account creation carries no execution calldata
        if (userOp.callData.length == 0) {
            return userOp.initCode.length > 0;
        }
        if (userOp.callData.length < 4) return false;
        bytes4 selector = bytes4(userOp.callData[:4]);

        if (selector == SELECTOR_EXECUTE) {
            (address dest, uint256 value, bytes memory inner) = abi.decode(
                userOp.callData[4:],
                (address, uint256, bytes)
            );
            return _callAllowed(userOp.sender, dest, value, inner);
        }
        if (selector == SELECTOR_EXECUTE_BATCH) {
            (address[] memory dests, uint256[] memory values, bytes[] memory datas) = abi.decode(
                userOp.callData[4:],
                (address[], uint256[], bytes[])
            );
            if (dests.length != datas.length) return false;
            // SPSEC F3: mirror SkiaAccount.executeBatch's own arity rule —
            // values[] must be EMPTY (uniform 0-value) or arity-matched. The
            // pre-fix `values.length == 0 ? 0 : values[i]` fallback indexed
            // OOB (panic 0x32) on a mismatched non-empty values[] instead of
            // refusing the op cleanly.
            if (values.length != 0 && values.length != dests.length) return false;
            for (uint256 i = 0; i < dests.length; i++) {
                uint256 v = values.length == 0 ? 0 : values[i];
                if (!_callAllowed(userOp.sender, dests[i], v, datas[i])) return false;
            }
            return true;
        }
        // Nothing else: unknown top-level selectors are not sponsored.
        return false;
    }

    function _callAllowed(address sender, address dest, uint256 value, bytes memory data)
        internal
        view
        returns (bool)
    {
        // 1) settlement call — valueless (SPSEC F3: settlement is ERC-20-only;
        //    value would strand post-F3b or buy nothing pre-fix)
        if (dest == settlement && value == 0) return true;
        // 3) session-policy self-management — SPSEC F3: WAS an unconditional
        //    pass for any 0-value self-call (sponsored self-approve drain /
        //    fake-account gas pump). Now gated on WHO (verified factory-
        //    created SkiaAccount) and WHAT (the five owner-lane session-
        //    policy selectors only).
        if (dest == sender && value == 0 && _isVerifiedAccount(sender) && _isSessionPolicySelector(data))
        {
            return true;
        }
        // 2) settlement approval: approve(spender == settlement) on any token
        //    — valueless (SPSEC F3)
        if (value == 0 && data.length >= 4) {
            bytes4 innerSelector;
            assembly ("memory-safe") {
                innerSelector := mload(add(data, 32)) // first word; bytes4 = high 4 bytes
            }
            if (innerSelector == SELECTOR_APPROVE && data.length >= 36) {
                address spender;
                assembly ("memory-safe") {
                    // first arg word = 12 zero bytes ++ 20-byte address
                    // (right-aligned); mask the LOW 160 bits.
                    spender := and(
                        mload(add(data, 36)),
                        0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF
                    )
                }
                return spender == settlement;
            }
        }
        return false;
    }

    /// @notice SPSEC F3 lane-3 WHO gate: `sender` must be a genuine,
    ///         factory-created SkiaAccount. The createdAccount mapping is
    ///         written only by the factory's own createAccount — reachable
    ///         exclusively through the factory — so the row is unfakeable.
    ///         address(0) factory pin disables lane 3 (fail-closed).
    function _isVerifiedAccount(address sender) internal view returns (bool) {
        return accountFactory != address(0) && ISkiaAccountFactoryRegistry(accountFactory).createdAccount(sender);
    }

    /// @notice SPSEC F3 lane-3 WHAT gate: only the five owner-lane
    ///         session-policy write selectors may be sponsored as
    ///         self-management.
    function _isSessionPolicySelector(bytes memory data) internal pure returns (bool) {
        if (data.length < 4) return false;
        bytes4 selector;
        assembly ("memory-safe") {
            selector := mload(add(data, 32)) // first word; bytes4 = high 4 bytes
        }
        return selector == SEL_SET_SESSION_POLICY ||
            selector == SEL_REVOKE_SESSION_KEY ||
            selector == SEL_SET_DEFAULT_SESSION_MAKER ||
            selector == SEL_SET_SESSION_MAKERS ||
            selector == SEL_SET_SESSION_TOKEN_CAPS;
    }
}
