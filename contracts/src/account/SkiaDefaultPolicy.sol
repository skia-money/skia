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
 *   1. SETTLEMENT CALL      target == SwapERC20 (any calldata — swap,
 *                           swapAnySender, cancel, authorizations…)
 *   2. SETTLEMENT APPROVAL  target == any ERC20 AND selector == approve
 *                           AND spender argument == SwapERC20 (the exact
 *                           prerequisite of the settlement rail)
 *   3. SELF-MANAGEMENT      target == userOp.sender AND value == 0
 *                           (session-policy issuance/revocation on the
 *                           account itself; session keys can never reach
 *                           these — their allowlists exclude the account)
 *   4. DEPLOY-ONLY          initCode present and callData empty (lazy
 *                           account creation carries no execution)
 *
 * Everything else is REJECTED ON-CHAIN (paymaster returns SIG_VALIDATION_
 * FAILED → EntryPoint AA34) — defense in depth beneath the off-chain quota:
 * a leaked verifying signer cannot be used to drain sponsored wallets through
 * arbitrary targets. Token lists are deliberately NOT hardcoded: any token
 * may be approved toward the settlement contract; only the settlement address
 * is pinned (constructor arg — itself deterministic via SkiaFactory).
 *
 * Swappability (policy-driven, Copilot constraint): SkiaPaymaster's owner can
 * bind a different ISponsorPolicy at any time via factory.adminCall — without
 * touching the settlement path. Future policies (user-pays, merchant-pays,
 * treasury-subsidized) implement the same interface.
 */
contract SkiaDefaultPolicy is ISponsorPolicy {
    /// @notice the ONLY execution target whose gas Skia sponsors (SwapERC20)
    address public immutable settlement;

    bytes4 private constant SELECTOR_EXECUTE =
        bytes4(keccak256("execute(address,uint256,bytes)"));
    bytes4 private constant SELECTOR_EXECUTE_BATCH =
        bytes4(keccak256("executeBatch(address[],uint256[],bytes[])"));
    bytes4 private constant SELECTOR_APPROVE =
        bytes4(keccak256("approve(address,uint256)"));

    constructor(address settlement_) {
        require(settlement_ != address(0), "INVALID_SETTLEMENT");
        settlement = settlement_;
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
        // 3) 0-value self-management on the account itself
        if (dest == sender && value == 0) return true;
        // 1) settlement call
        if (dest == settlement) return true;
        // 2) settlement approval: approve(spender == settlement) on any token
        if (data.length >= 4) {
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
}
