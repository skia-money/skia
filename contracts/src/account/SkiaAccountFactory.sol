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
            return SkiaAccount(payable(addr));
        }
        account = new SkiaAccount{salt: bytes32(salt)}(entryPoint, owner, defaultMaker);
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
