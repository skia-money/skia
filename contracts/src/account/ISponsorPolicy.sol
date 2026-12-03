// SPDX-License-Identifier: GPL-3.0
pragma solidity >=0.7.5;

import {PackedUserOperation} from "./PackedUserOperation.sol";

/**
 * ISponsorPolicy — the ON-CHAIN gas-sponsorship policy hook (Step 3 hardening).
 *
 * Design requirement (Qwen/Copilot review of Step 3): the paymaster must be
 * POLICY-DRIVEN, not hardcoded. What gas may be sponsored is a swappable
 * contract, bound to SkiaPaymaster by its owner (the SkiaFactory admin lane).
 * Future sponsorship policies — sponsor-pays, user-pays, merchant-pays,
 * treasury-subsidized — are new contracts implementing THIS interface; none of
 * them require settlement-path (SwapERC20 / reveal) changes.
 *
 * The default shipped policy is SkiaDefaultPolicy: only operations whose
 * execution targets the Skia settlement contract (SwapERC20) — plus the ERC20
 * approvals granted TO it and 0-value account self-management — are
 * sponsorable. This is the drain-prevention backstop: even if the OFF-CHAIN
 * verifying signer (quota lane) were compromised, the ON-CHAIN policy rejects
 * anything that is not a settlement operation.
 */
interface ISponsorPolicy {
    /// @notice True when the paymaster may sponsor this operation's gas.
    /// @dev MUST be view (validation runs under EP simulation rules).
    function isSponsorable(PackedUserOperation calldata userOp) external view returns (bool);
}
