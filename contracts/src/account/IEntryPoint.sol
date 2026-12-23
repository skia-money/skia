// SPDX-License-Identifier: GPL-3.0
pragma solidity >=0.7.5;

import "./PackedUserOperation.sol";

/**
 * IEntryPoint — TRIMMED SUBSET of eth-infinitism/account-abstraction v0.7.0
 * `contracts/interfaces/IEntryPoint.sol` + `IStakeManager.sol` +
 * `INonceManager.sol` (GPL-3.0).
 *
 * Only the functions the Skia stack CALLS are declared. Function signatures
 * (names, param types, mutability) are byte-identical to upstream v0.7 so this
 * interface compiles against the CANONICAL EntryPoint v0.7 singleton deployed
 * at 0x0000000071727De22E5E9d8BAf0edAc6f37da032 on Arbitrum Sepolia (and the
 * same canonical address on every major chain). We never deploy an EntryPoint:
 * the audited singleton IS the deployment. Provenance:
 * contracts/src/account/PROVENANCE.md.
 */
interface IEntryPoint {
    /* ------------------------------------------------------------------ */
    /* Execution (used by the Skia self-bundler relayer)                   */
    /* ------------------------------------------------------------------ */

    /**
     * Execute a batch of UserOperations.
     * @param ops         the operations to execute
     * @param beneficiary the address to receive the fees
     */
    function handleOps(PackedUserOperation[] calldata ops, address payable beneficiary) external;

    /* ------------------------------------------------------------------ */
    /* Nonce manager                                                       */
    /* ------------------------------------------------------------------ */

    /**
     * Return the next nonce for this (sender, key) pair.
     * @param sender the account address
     * @param key    the high-192 bits of the nonce space
     */
    function getNonce(address sender, uint192 key) external view returns (uint256 nonce);

    /* ------------------------------------------------------------------ */
    /* UserOp hashing                                                      */
    /* ------------------------------------------------------------------ */

    /**
     * Hash a UserOperation to a "userOpHash", bound to this EntryPoint and the
     * current chainId — the message the account owner signs.
     */
    function getUserOpHash(PackedUserOperation calldata userOp) external view returns (bytes32);

    /* ------------------------------------------------------------------ */
    /* Stake manager (deposit accounting + paymaster staking)              */
    /* ------------------------------------------------------------------ */

    /**
     * Return the deposit (in wei) of the given account/paymaster held by the
     * EntryPoint, to be used for gas payment or refunds.
     */
    function balanceOf(address account) external view returns (uint256);

    /** Add to the deposit of the given account (payable). */
    function depositTo(address account) external payable;

    /**
     * Add a stake for the calling contract (required for paymasters and
     * unstaked entities). Payable, delay in seconds.
     */
    function addStake(uint32 unstakeDelaySec) external payable;

    /**
     * Unlock the stake of the calling contract: starts the unstake-delay
     * countdown (withdrawable after `unstakeDelaySec` seconds have elapsed
     * since this call). Upstream v0.7 IStakeManager signature (SPSEC F2,
     * 2026-12-18 Delynith disclosure — the trimmed subset previously omitted
     * both stake-exit functions, making the paymaster's stake unrecoverable).
     */
    function unlockStake() external;

    /**
     * Withdraw the (unlocked, delay-elapsed) stake of the calling contract to
     * `withdrawAddress`. Upstream v0.7 IStakeManager signature.
     */
    function withdrawStake(address payable withdrawAddress) external;

    /**
     * Withdraw from the (deposited) value of the calling contract.
     * The deposit is refundable immediately (not subject to unstake delay).
     */
    function withdrawTo(address payable withdrawAddress, uint256 amount) external;
}
