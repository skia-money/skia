// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title SkiaFactory — deterministic CREATE2 deployment hub (Step 2, Task 18)
 *
 * Deployed THROUGH the universal keyless proxy (Arachnid's
 * deterministic-deployment-proxy at 0x4e59b44847b379578588920cA78FbF26c0B4956C)
 * under a fixed salt, so this factory lands at the SAME address on every EVM
 * chain. All Skia settlement contracts (SwapERC20, mock tokens) are then
 * deployed through this factory with their own fixed salts — same initCode +
 * same salt + same factory ⇒ the exact same address everywhere. Integrators
 * configure one address per contract, for all chains, forever.
 *
 * WHY the owner is a constructor arg (not msg.sender):
 *   When the factory itself is deployed through the universal proxy, the
 *   proxy executes the CREATE2 — so the factory's constructor sees
 *   msg.sender == the keyless proxy address (0x4e59…56C), which has no key
 *   and can never call anything. The only chain-independent, key-controlled
 *   constant available at construction is the deployer EOA address, passed
 *   explicitly. The same private key derives the same address on every chain,
 *   so `owner` is identical cross-chain by construction.
 *
 * WHY deploy() is permissionless (deliberate):
 *   A CREATE2 address binds keccak256(initCode) — a "front-run" of our
 *   (salt, initCode) pair deploys the IDENTICAL bytecode with the IDENTICAL
 *   constructor arguments (e.g. feeWallet = TREASURY). The attacker gains
 *   nothing and we lose nothing; the address is ours either way. Censorship
 *   resistance beats gate-keeping here — same philosophy as the permissionless
 *   settlement path itself.
 *
 * WHY children are owned by the factory:
 *   Contracts created via CREATE2 see msg.sender == this factory, so e.g.
 *   SwapERC20.owner == SkiaFactory. Owner-gated calls (setFeeWallet,
 *   transferOwnership) are relayed through adminCall() by the factory owner.
 *   This is a governance bridge, not upgradeability: initCode is immutable,
 *   there is no delegatecall, and every child's address remains the pure
 *   CREATE2 function (factory, salt, initCodeHash).
 */
contract SkiaFactory {
    /* ------------------------------------------------------------------ */
    /* State                                                               */
    /* ------------------------------------------------------------------ */

    /// @notice Same EOA on every chain (derived from the same deployer key).
    address public immutable owner;

    /* ------------------------------------------------------------------ */
    /* Events                                                              */
    /* ------------------------------------------------------------------ */

    event Deployed(address indexed target, bytes32 indexed salt);
    event AdminCall(address indexed target, bool ok);

    /* ------------------------------------------------------------------ */
    /* Errors / modifiers                                                  */
    /* ------------------------------------------------------------------ */

    modifier onlyOwner() {
        require(msg.sender == owner, "UNAUTHORIZED");
        _;
    }

    constructor(address _owner) {
        require(_owner != address(0), "INVALID_OWNER");
        owner = _owner;
    }

    /* ------------------------------------------------------------------ */
    /* Deterministic deployment                                            */
    /* ------------------------------------------------------------------ */

    /**
     * @notice Deploy `initCode` under `salt` via CREATE2. Permissionless and
     *         idempotent-hostile: a second call with the same pair reverts
     *         (CREATE2 returns zero when the target already has code).
     * @return target The deployed address — always
     *         keccak256(0xff ++ this ++ salt ++ keccak256(initCode))[12:].
     */
    function deploy(bytes32 salt, bytes memory initCode) external payable returns (address target) {
        assembly {
            target := create2(callvalue(), add(initCode, 0x20), mload(initCode), salt)
        }
        require(target != address(0), "CREATE2_FAILED");
        emit Deployed(target, salt);
    }

    /**
     * @notice Pre-compute the CREATE2 address for (salt, initCodeHash)
     *         without deploying. initCodeHash = keccak256(initCode) where
     *         initCode INCLUDES the ABI-encoded constructor arguments.
     */
    function computeAddress(bytes32 salt, bytes32 initCodeHash) external view returns (address predicted) {
        bytes32 digest = keccak256(abi.encodePacked(hex"ff", address(this), salt, initCodeHash));
        assembly {
            predicted := and(digest, 0xffffffffffffffffffffffffffffffffffffffff)
        }
    }

    /* ------------------------------------------------------------------ */
    /* Governance relay                                                    */
    /* ------------------------------------------------------------------ */

    /**
     * @notice Forward an arbitrary call to a contract this factory owns
     *         (children see msg.sender == this factory). Minimal owner lane:
     *         e.g. adminCall(SwapERC20, abi.encodeCall(SwapERC20.setFeeWallet, (newWallet))).
     *         No delegatecall, no storage — the relay cannot rewrite code.
     */
    function adminCall(address target, bytes calldata data) external payable onlyOwner returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call{value: msg.value}(data);
        require(ok, "ADMIN_CALL_FAILED");
        emit AdminCall(target, ok);
        return ret;
    }
}
