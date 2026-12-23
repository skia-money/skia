// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

/* solhint-disable no-inline-assembly */

import {PackedUserOperation} from "./PackedUserOperation.sol";
import {IPaymaster} from "./IPaymaster.sol";
import {IEntryPoint} from "./IEntryPoint.sol";
import {ISponsorPolicy} from "./ISponsorPolicy.sol";
import {UserOperationLib} from "./UserOperationLib.sol";
import {_packValidationData} from "./AAHelpers.sol";

/**
 * @title SkiaPaymaster — gas sponsorship owned by Skia (verifying paymaster)
 *
 * PROVENANCE (Step 3, "Additive and Staged"):
 *   FORK of eth-infinitism/account-abstraction v0.7.0
 *   `samples/VerifyingPaymaster.sol` + `core/BasePaymaster.sol` (GPL-3.0),
 *   flattened into one self-contained contract (no OpenZeppelin, no solhint-
 *   relevant inherited machinery). The sponsorship decision is a SKIA-owned
 *   off-chain service (the backend signs sponsorship tickets) — deliberately
 *   NOT a vendor-hosted paymaster: policy (quotas, rate limits, who gets gas)
 *   never leaves Skia's control, and there is no third party who can
 *   de-platform a sovereign agent. Provenance:
 *   contracts/src/account/PROVENANCE.md.
 *
 * MECHANICS (upstream VerifyingPaymaster, v0.7 wire format):
 *   paymasterAndData layout:
 *     [0:20]    this paymaster
 *     [20:36]   paymasterVerificationGasLimit (uint128)
 *     [36:52]   postOpGasLimit (uint128)
 *     [52:60]   validUntil (uint48, 0 = infinite)
 *     [60:68]   validAfter (uint48)
 *     [68:]     signature (65 bytes) by `verifyingSigner` over
 *               EIP-191(getHash(userOp, validUntil, validAfter))
 *   The hash covers the FULL UserOperation (sender, nonce, initCode/callData
 *   hashes, gas fields, chainid, this contract) — nothing but the signature
 *   itself can be swapped after signing.
 *
 * ADDITIVE (Skia, not upstream):
 *   1. Per-account lifetime sponsorship telemetry — postOp records the real
 *      gas cost charged against the Skia deposit per account
 *      (totalSponsoredWei + GasSponsored event). Transparency for the
 *      non-profit model: every wei of sponsorship is publicly accountable.
 *   2. Sponsorship context carries the sender so postOp can attribute cost
 *      without parsing the UserOperation.
 *   3. ON-CHAIN SPONSORSHIP POLICY (v2, Qwen/Copilot review): a swappable
 *      ISponsorPolicy contract is consulted in validatePaymasterUserOp —
 *      the default SkiaDefaultPolicy only sponsors settlement operations
 *      (target == SwapERC20 + its approvals + 0-value self-management).
 *      Policy-driven, not hardcoded: the owner swaps policies via the
 *      factory admin lane without touching the settlement path. This is the
 *      on-chain backstop beneath the off-chain quota — even a compromised
 *      verifying signer can only sponsor trades, never drains.
 *   QUOTA ENFORCEMENT REMAINS OFF-CHAIN (the verifying signer only signs
 *   within a wallet's daily sponsor quota) — the two layers compose:
 *   off-chain = WHO and HOW MUCH, on-chain = WHAT KIND of execution.
 *
 * STAKE: paymasters must hold an EntryPoint stake (anti-DoS). Funded by the
 * SPONSOR operational key (the designated paymaster funder since Task 17):
 *   SkiaPaymaster.addStake{value}(delay) and SkiaPaymaster.deposit{value}().
 * Full lifecycle is owner-recoverable (SPSEC F2): addStake → unlockStake →
 * withdrawStake, plus deposit → withdrawTo for the gas balance.
 */
contract SkiaPaymaster is IPaymaster {
    using UserOperationLib for PackedUserOperation;

    /// @notice canonical EntryPoint v0.7 singleton (immutable)
    IEntryPoint public immutable entryPoint;

    /// @notice the ONLY key whose sponsorship tickets are honored on-chain
    address public immutable verifyingSigner;

    /// @notice ON-CHAIN sponsorship policy (WHAT may be sponsored). Swappable
    ///         by the owner via the factory admin lane — policy-driven.
    address public sponsorPolicy;

    /// @notice admin (withdraw paths) — SkiaFactory when deployed through it
    address public immutable owner;

    /// @notice lifetime gas cost sponsored per account (wei), for transparency
    mapping(address => uint256) public totalSponsoredWei;

    uint256 private constant VALID_TIMESTAMP_OFFSET = UserOperationLib.PAYMASTER_DATA_OFFSET; // 52
    uint256 private constant SIGNATURE_OFFSET = VALID_TIMESTAMP_OFFSET + 64; // 116

    event GasSponsored(address indexed account, uint256 actualGasCost, uint8 mode);
    event SponsorWithdrawn(address indexed to, uint256 amount);
    event SponsorPolicyUpdated(address indexed previousPolicy, address indexed newPolicy);

    modifier onlyEntryPoint() {
        require(msg.sender == address(entryPoint), "paymaster: not from EntryPoint");
        _;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "paymaster: only owner");
        _;
    }

    constructor(IEntryPoint _entryPoint, address _verifyingSigner, address _sponsorPolicy) {
        require(_verifyingSigner != address(0), "INVALID_SIGNER");
        entryPoint = _entryPoint;
        verifyingSigner = _verifyingSigner;
        sponsorPolicy = _sponsorPolicy;
        owner = msg.sender; // SkiaFactory when deployed through SkiaFactory
    }

    receive() external payable {}

    /* ------------------------------------------------------------------ */
    /* Upstream VerifyingPaymaster logic (fork)                            */
    /* ------------------------------------------------------------------ */

    /**
     * return the hash the off-chain sponsor service signs (and validatePaymasterUserOp
     * re-derives on-chain). Covers every UserOperation field except the
     * paymasterAndData itself (which carries the signature), plus
     * (chainid, this) — chain-local by construction, and validUntil/validAfter.
     */
    function getHash(PackedUserOperation calldata userOp, uint48 validUntil, uint48 validAfter)
        public
        view
        returns (bytes32)
    {
        //can't use userOp.hash(), since it contains also the paymasterAndData itself.
        address sender = userOp.getSender();
        return
            keccak256(
                abi.encode(
                    sender,
                    userOp.nonce,
                    keccak256(userOp.initCode),
                    keccak256(userOp.callData),
                    userOp.accountGasLimits,
                    uint256(bytes32(userOp.paymasterAndData[UserOperationLib.PAYMASTER_VALIDATION_GAS_OFFSET : UserOperationLib.PAYMASTER_DATA_OFFSET])),
                    userOp.preVerificationGas,
                    userOp.gasFees,
                    block.chainid,
                    address(this),
                    validUntil,
                    validAfter
                )
            );
    }

    /// @inheritdoc IPaymaster
    function validatePaymasterUserOp(PackedUserOperation calldata userOp, bytes32 /*userOpHash*/, uint256 /*requiredPreFund*/)
        external
        view
        onlyEntryPoint
        returns (bytes memory context, uint256 validationData)
    {
        (uint48 validUntil, uint48 validAfter, bytes calldata signature) = parsePaymasterAndData(
            userOp.paymasterAndData
        );
        require(
            signature.length == 64 || signature.length == 65,
            "SkiaPaymaster: invalid signature length in paymasterAndData"
        );
        bytes32 hash = getHashSignedMessage(userOp, validUntil, validAfter);

        //don't revert on signature failure: return SIG_VALIDATION_FAILED
        if (verifyingSigner != _recoverEIP191(hash, signature)) {
            return ("", _packValidationData(true, validUntil, validAfter));
        }

        //ON-CHAIN POLICY GATE (ADDITIVE v2): the policy decides WHAT KIND of
        //execution may be sponsored, regardless of who signed the ticket.
        //Soft-fail (SIG_VALIDATION_FAILED → EP AA34), never revert — same
        //semantics as a signature failure; the EntryPoint rejects the op.
        if (sponsorPolicy != address(0)) {
            if (!ISponsorPolicy(sponsorPolicy).isSponsorable(userOp)) {
                return ("", _packValidationData(true, validUntil, validAfter));
            }
        }

        //no need for other on-chain validation: the whole UserOp (including
        //the caller's quota) was checked by the off-chain sponsor service
        //before this signature existed. Context = sender, for postOp
        //attribution (ADDITIVE).
        return (abi.encode(userOp.getSender()), _packValidationData(false, validUntil, validAfter));
    }

    /// @inheritdoc IPaymaster
    function postOp(
        PostOpMode mode,
        bytes calldata context,
        uint256 actualGasCost,
        uint256 /*actualUserOpFeePerGas*/
    ) external onlyEntryPoint {
        // ADDITIVE: attribute the real sponsorship cost to the account.
        if (context.length == 32) {
            address account = abi.decode(context, (address));
            totalSponsoredWei[account] += actualGasCost;
            emit GasSponsored(account, actualGasCost, uint8(mode));
        }
    }

    function parsePaymasterAndData(bytes calldata paymasterAndData)
        public
        pure
        returns (uint48 validUntil, uint48 validAfter, bytes calldata signature)
    {
        (validUntil, validAfter) = abi.decode(paymasterAndData[VALID_TIMESTAMP_OFFSET:], (uint48, uint48));
        signature = paymasterAndData[SIGNATURE_OFFSET:];
    }

    /// @dev EIP-191 wrapper around getHash, re-derived on-chain (no OpenZeppelin).
    function getHashSignedMessage(PackedUserOperation calldata userOp, uint48 validUntil, uint48 validAfter)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", getHash(userOp, validUntil, validAfter)));
    }

    function _recoverEIP191(bytes32 hash, bytes calldata sig) internal pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r = bytes32(sig[:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (v < 27) v += 27;
        if (v != 27 && v != 28) return address(0);
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) {
            return address(0); // EIP-2 malleability guard
        }
        return ecrecover(hash, v, r, s);
    }

    /* ------------------------------------------------------------------ */
    /* Deposit / stake management (fork of BasePaymaster, factory-owned)   */
    /* ------------------------------------------------------------------ */

    /** @notice Deposit ETH into this paymaster's EntryPoint gas account. */
    function deposit() public payable {
        entryPoint.depositTo{value: msg.value}(address(this));
    }

    /** @notice Current EntryPoint gas deposit of this paymaster. */
    function getDeposit() external view returns (uint256) {
        return entryPoint.balanceOf(address(this));
    }

    /** @notice Stake the paymaster (required by the EntryPoint; anti-DoS). */
    function addStake(uint32 unstakeDelaySec) public payable onlyOwner {
        entryPoint.addStake{value: msg.value}(unstakeDelaySec);
    }

    /**
     * @notice Unlock the paymaster's stake — starts the unstake-delay
     *         countdown. SPSEC F2 (2026-12-18 Delynith disclosure): the
     *         EntryPoint stake is msg.sender-scoped, so the paymaster itself
     *         must call unlockStake(); without this passthrough (and the
     *         IEntryPoint declarations behind it) the staked ETH was locked
     *         in the EntryPoint forever. Owner lane, upstream BasePaymaster
     *         shape.
     */
    function unlockStake() external onlyOwner {
        entryPoint.unlockStake();
    }

    /**
     * @notice Withdraw the paymaster's (unlocked, delay-elapsed) stake to
     *         `withdrawAddress`. Owner lane; requires unlockStake() followed
     *         by the unstake-delay period (enforced by the EntryPoint).
     */
    function withdrawStake(address payable withdrawAddress) external onlyOwner {
        entryPoint.withdrawStake(withdrawAddress);
    }

    /**
     * @notice Bind a new on-chain sponsorship policy (policy-driven design —
     *         WHAT may be sponsored is a swappable contract, never hardcoded
     *         into the paymaster or the settlement path). Owner = factory
     *         admin lane. Pass address(0) to disable the on-chain gate.
     */
    function setSponsorPolicy(address newPolicy) external onlyOwner {
        emit SponsorPolicyUpdated(sponsorPolicy, newPolicy);
        sponsorPolicy = newPolicy;
    }

    /** @notice Withdraw gas deposit to `withdrawAddress` (admin). */
    function withdrawTo(address payable withdrawAddress, uint256 amount) external onlyOwner {
        entryPoint.withdrawTo(withdrawAddress, amount);
        emit SponsorWithdrawn(withdrawAddress, amount);
    }

    /** @notice Pull native ETH accidentally held by this contract (admin). */
    function withdrawNative(address payable withdrawAddress, uint256 amount) external onlyOwner {
        (bool success, ) = withdrawAddress.call{value: amount}("");
        require(success, "WITHDRAW_FAILED");
    }
}
