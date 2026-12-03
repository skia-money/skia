// SPDX-License-Identifier: GPL-3.0
pragma solidity >=0.7.5;

/**
 * PackedUserOperation — ERC-4337 v0.7 wire format.
 *
 * VERBATIM COPY of eth-infinitism/account-abstraction v0.7.0
 * `contracts/interfaces/PackedUserOperation.sol` (GPL-3.0).
 * The struct layout MUST stay byte-identical to the canonical EntryPoint
 * v0.7 singleton (0x0000000071727De22E5E9d8BAf0edAc6f37da032) that the Skia
 * stack binds to. Provenance: contracts/src/account/PROVENANCE.md.
 */
struct PackedUserOperation {
    address sender;
    uint256 nonce;
    bytes initCode;
    bytes callData;
    bytes32 accountGasLimits;
    uint256 preVerificationGas;
    bytes32 gasFees;
    bytes paymasterAndData;
    bytes signature;
}
