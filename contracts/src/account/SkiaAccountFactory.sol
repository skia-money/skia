// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

import {IEntryPoint} from "./IEntryPoint.sol";
import {SkiaAccount} from "./SkiaAccount.sol";

/**
 * @title SkiaAccountFactory — deterministic ERC-4337 account factory
 *
 * PROVENANCE (Step 3, "Additive and Staged"):
 *   FORK of eth-infinitism/account-abstraction v0.7.0
 *   `samples/SimpleAccountFactory.sol` (GPL-3.0) — the audited createAccount/
 *   getAddress pattern. Same lineage as Pimlico's SimpleAccountFactory
 *   (Pimlico forks this exact file).
 *
 * DEVIATIONS from upstream (deliberate, documented):
 *   1. The ERC1967Proxy + UUPS "implementation singleton" pattern is replaced
 *      by DIRECT salted construction (`new SkiaAccount{salt}`) — the Skia
 *      account is immutable (no upgrade path), so the proxy indirection only
 *      adds gas and initCode complexity. This matches v0.6's non-proxy
 *      SimpleAccountFactory shape.
 *   2. No OpenZeppelin Create2: address derivation inlined via
 *      keccak256(abi.encodePacked(creationCode, abi.encode(entryPoint, owner, defaultMaker))).
 *   3. v4 E2 (§2 round-two, decisions doc) — FACTORY ADMINISTRATIVE AUTHORITY
 *      IS BOUNDED TO INITIALIZATION. This contract's ONLY lane into an
 *      account is createAccount(): it wires the account at CONSTRUCTION with
 *      (entryPoint, owner, defaultMaker) and nothing else. There is NO
 *      post-initialization factory lane into accounts — no admin key, no
 *      upgrade path, no policy-mutation authority, no callforwarding. After
 *      initialization, EVERY policy mutation on the account (session keys,
 *      generations, caps, boot posture) is OWNER-authorized only (all
 *      SkiaAccount policy lanes are `onlyOwner`; the factory holds no key
 *      and no role). Any future post-initialization factory exception must
 *      be explicitly enumerated in the account contract, documented in the
 *      decisions record, and reviewed as its own contract-generation change —
 *      an implicit "the factory can also rewrite policies later" lane would
 *      answer the sovereignty question the wrong way: a platform that can
 *      silently rewrite its users' authorization policy is not sovereign
 *      infrastructure. (Note: the SkiaFactory.adminCall lane that exists at
 *      the SETTLEMENT tier scopes to Skia-owned contracts — paymaster policy
 *      rebinding — and has no path into user accounts, which are created by
 *      THIS factory, not by SkiaFactory.)
 *
 * CROSS-CHAIN DETERMINISM (Step-2 property carried into Step 3):
 *   account address = CREATE2(factory, bytes32(salt),
 *       keccak(initCode(SkiaAccount, (entryPoint, defaultMaker, owner))))
 *   The factory itself is deployed at the SAME address on every chain (via the
 *   universal keyless proxy → SkiaFactory, salt "skia.accountfactory.v4"), the
 *   canonical EntryPoint v0.7 lives at the SAME address on every chain, the
 *   canonical relayer (the P0-3 boot-default maker) is the SAME address on
 *   every canonical chain, and neither the initCode nor the salt carries a
 *   chainId — therefore an owner with (owner, salt) = (A, 0) gets the
 *   IDENTICAL account address on every EVM chain. `getAddress` is view-only:
 *   counterfactual addresses are computable before deployment with zero gas.
 */
contract SkiaAccountFactory {
    /// @notice the canonical EntryPoint v0.7 this stack binds to (immutable)
    IEntryPoint public immutable entryPoint;

    /// @notice v4 (P0-3): the boot-default session maker injected into every
    ///         account — the CANONICAL RELAYER (default-relayer posture). The
    ///         account OWNER may retarget or clear it per account via
    ///         SkiaAccount.setDefaultSessionMaker; this factory value is the
    ///         least-privilege boot default, never a rule.
    address public immutable defaultMaker;

    /// @notice SPSEC F3 (2026-12-18 Delynith disclosure): registry of accounts
    ///         CREATED BY THIS FACTORY. The row is written only inside
    ///         createAccount's deploy branch — reachable exclusively through
    ///         the factory itself — so `createdAccount[a] == true` is
    ///         unfakeable proof that `a` is a genuine, immutable SkiaAccount
    ///         built from THIS factory's pinned bytecode. An attacker can
    ///         neither deploy lookalike code at a factory-derived CREATE2
    ///         address (the derivation pins this contract as the CREATE2
    ///         sender) nor write this mapping (only this contract writes it).
    ///         Consumer: SkiaDefaultPolicy gates sponsored account
    ///         self-management on this registry + a session-policy selector
    ///         allowlist, so sponsorship can never pay for arbitrary calls
    ///         into a non-genuine (or lookalike) "account".
    mapping(address => bool) public createdAccount;

    event AccountCreated(address indexed account, address indexed owner, uint256 indexed salt);

    constructor(IEntryPoint _entryPoint, address _defaultMaker) {
        entryPoint = _entryPoint;
        defaultMaker = _defaultMaker;
    }

    /**
     * create an account, and return its address (even if already deployed).
     * During UserOperation execution this is called only when the account is
     * not yet deployed (initCode path); it is idempotent.
     */
    function createAccount(address owner, uint256 salt) public returns (SkiaAccount account) {
        address addr = getAddress(owner, salt);
        uint256 codeSize = addr.code.length;
        if (codeSize > 0) {
            // Airtight-by-derivation: code at getAddress(owner, salt) can only
            // have been created by THIS factory (the CREATE2 sender is pinned
            // by the address derivation), so the registry row was written by
            // the original deploy. Re-asserting it costs an idempotent SSTORE
            // and keeps the invariant true by construction under any future
            // refactor of the early-return path.
            createdAccount[addr] = true;
            return SkiaAccount(payable(addr));
        }
        account = new SkiaAccount{salt: bytes32(salt)}(entryPoint, owner, defaultMaker);
        createdAccount[address(account)] = true; // SPSEC F3 registry write
        emit AccountCreated(address(account), owner, salt);
    }

    /**
     * calculate the counterfactual address of this account as it would be
     * returned by createAccount(owner, salt) — pure function of
     * (this factory, salt, entryPoint, defaultMaker, owner).
     */
    function getAddress(address owner, uint256 salt) public view returns (address) {
        bytes32 codeHash = keccak256(
            abi.encodePacked(type(SkiaAccount).creationCode, abi.encode(entryPoint, owner, defaultMaker))
        );
        return computeCreate2Address(bytes32(salt), codeHash);
    }

    /** CREATE2: keccak256(0xff ++ this ++ salt ++ codeHash)[12:]. */
    function computeCreate2Address(bytes32 salt, bytes32 codeHash) public view returns (address) {
        address sender = address(this);
        bytes32 data = keccak256(abi.encodePacked(bytes1(0xff), sender, salt, codeHash));
        return address(uint160(uint256(data)));
    }
}
