// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

import {SkiaAccount} from "../src/account/SkiaAccount.sol";
import {IEntryPoint} from "../src/account/IEntryPoint.sol";
import {PackedUserOperation} from "../src/account/PackedUserOperation.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

/// forge-std-free cheatcode mirror — the contracts tree is deliberately
/// dependency-free (foundry.toml: no remappings, no OpenZeppelin). Assertions
/// are Solidity-side reverts (version-robust across forge releases).
interface Vm {
    function addr(uint256 privateKey) external returns (address);
    function prank(address txOrigin) external;
    function startPrank(address txOrigin) external;
    function stopPrank() external;
    function expectRevert() external;
    function expectRevert(bytes memory revertData) external;
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function toString(uint256 value) external returns (string memory);
}

/// §5-C battery (docs/workstreams/contract-semantics-decisions.md, gate E3) —
/// the acceptance floor for approval authority: a session key can NEVER
/// approve, and the refusal is UNCONDITIONAL — it beats a policy that
/// deliberately allowlists the approve selector AND the spender as a target
/// (tests 1/2). No grade reachable from the shipped artifacts grants approval
/// capability; settlement allowances are OWNER-side standing grants (test 4);
/// and the E3 change leaves the settlement lane untouched (regression row).
contract SkiaAccountApprovalAuthorityTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    SkiaAccount internal account;
    MockERC20 internal token; // real code — the owner-approve execution is observed on-chain

    address internal owner;
    address internal sessionKey;
    address internal relayer;
    address internal attackerSpender; // deliberately allowlisted as a TARGET to prove the refusal beats the allowlist
    address internal swapDest;

    address internal constant EP = address(uint160(0xE9C0DE)); // dummy EntryPoint — validateUserOp checks only msg.sender identity

    bytes4 internal constant SELECTOR_SWAP =
        bytes4(keccak256("swap(uint256,uint256,uint256,(address,address,uint256),(address,address,uint256),(address,address,uint256),bytes)"));
    bytes4 internal constant SELECTOR_APPROVE = bytes4(keccak256("approve(address,uint256)"));
    bytes4 internal constant SELECTOR_EXECUTE = bytes4(keccak256("execute(address,uint256,bytes)"));

    bytes32 internal constant USER_OP_HASH = keccak256("skia approval-authority battery");

    uint256 internal constant OWNER_PK = 0xDAD0;
    uint256 internal constant SESSION_PK = 0xC0DE1;

    /// @dev Local decode-only mirror of an AirSwap Order party tuple.
    struct Party {
        address wallet;
        address token;
        uint256 amount;
    }

    function setUp() public {
        owner = vm.addr(OWNER_PK);
        sessionKey = vm.addr(SESSION_PK);
        relayer = vm.addr(0x2E1A);
        attackerSpender = vm.addr(0xBADF00D);
        swapDest = address(uint160(0x5501));
        token = new MockERC20("Token", "T", 18);
        account = new SkiaAccount(IEntryPoint(EP), owner, relayer);
    }

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    function _revertString(string memory r) internal pure returns (bytes memory) {
        return abi.encodeWithSignature("Error(string)", r);
    }

    function _assertTrue(bool cond, string memory why) internal pure {
        if (!cond) revert(string(abi.encodePacked("ASSERT FAILED: ", why)));
    }

    function _assertEq(uint256 got, uint256 want, string memory why) internal {
        if (got != want) {
            revert(
                string(
                    abi.encodePacked(
                        "ASSERT FAILED: ",
                        why,
                        " (got ",
                        vm.toString(got),
                        ", want ",
                        vm.toString(want),
                        ")"
                    )
                )
            );
        }
    }

    /** SIG_VALIDATION_SUCCESS is 0; SIG_VALIDATION_FAILED is exactly 1. A
     *  successful SESSION validation returns the packed (validUntil << 160)
     *  value — the sig-failed bit (lowest) is clear. */
    function _assertSuccess(uint256 vd, string memory why) internal pure {
        _assertTrue(vd != 1 && (vd & 1) == 0, why);
    }

    function _assertFailed(uint256 vd, string memory why) internal pure {
        _assertEq(vd, 1, why);
    }

    /** EIP-191 signature by `pk` over the fixed op hash (the account recovers
     *  over keccak256("\x19Ethereum Signed Message:\n32" ++ userOpHash) —
     *  matching viem/ethers signMessage exactly). */
    function _sigBy(uint256 pk) internal returns (bytes memory) {
        bytes32 digest = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", USER_OP_HASH));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        // Wire format is r || s || v: SkiaAccount._recoverEIP191 reads
        // sig[:32]=r, sig[32:64]=s, sig[64]=v (eth-infinitism SimpleAccount
        // convention, matching viem/ethers serialized signatures). Packing
        // (v, r, s) makes v read as the LAST BYTE OF s -> recovery fails ->
        // SIG_VALIDATION_FAILED for EVERY signer (owner AND session lanes
        // alike — C4/C5 returned validationData = 1 for that reason alone).
        return abi.encodePacked(r, s, v);
    }

    function _op(address dest, uint256 value, bytes memory inner, uint256 signerPk)
        internal
        returns (PackedUserOperation memory op)
    {
        op.sender = address(account);
        op.nonce = 0;
        op.callData = abi.encodePacked(SELECTOR_EXECUTE, abi.encode(dest, value, inner));
        op.signature = _sigBy(signerPk);
    }

    function _validate(PackedUserOperation memory op) internal returns (uint256 vd) {
        vm.prank(EP);
        vd = account.validateUserOp(op, USER_OP_HASH, 0);
    }

    /// DELIBERATELY PERMISSIVE policy: approve IS in the selector allowlist
    /// and the attacker spender IS in the target allowlist — the E3 refusal
    /// must beat both (this is the strongest form of §5-C tests 1/2: no grade
    /// reachable from the shipped artifacts can grant approval capability,
    /// not even an owner misconfiguration that tries to).
    function _grantPermissivePolicy() internal {
        address[] memory targets = new address[](3);
        targets[0] = address(token);
        targets[1] = attackerSpender;
        targets[2] = swapDest;
        bytes4[] memory selectors = new bytes4[](2);
        selectors[0] = SELECTOR_APPROVE;
        selectors[1] = SELECTOR_SWAP;
        vm.startPrank(owner);
        account.setSessionPolicy(sessionKey, uint48(block.timestamp + 10_000), 0, targets, selectors);
        address[] memory tokens = new address[](1);
        tokens[0] = address(token);
        uint128[] memory caps = new uint128[](1);
        caps[0] = 100e18;
        account.setSessionTokenCaps(sessionKey, tokens, caps);
        vm.stopPrank();
    }

    /// Swap-shaped inner calldata the account parses at fixed offsets.
    function _swapInner(address makerWallet, address outToken, uint256 outAmount)
        internal
        view
        returns (bytes memory)
    {
        Party memory signerP = Party({wallet: makerWallet, token: outToken, amount: 100e18});
        Party memory senderP = Party({wallet: address(account), token: outToken, amount: outAmount});
        Party memory affiliateP = Party({wallet: address(0), token: address(0), amount: 0});
        return abi.encodeWithSelector(
            SELECTOR_SWAP,
            uint256(0),
            block.timestamp + 1_000,
            uint256(0),
            signerP,
            senderP,
            affiliateP,
            new bytes(65)
        );
    }

    /* ------------------------------------------------------------------ */
    /* §5-C rows                                                           */
    /* ------------------------------------------------------------------ */

    /// Row 1 + 2 [round-two, unconditional] — a session key calls
    /// approve(arbitrary spender) → REFUSED, even though this test's policy
    /// deliberately allowlists the approve selector AND the spender as a
    /// target. The standing-allowance bypass is closed at the validation
    /// boundary: the refused op consumes nothing (no budget charge, no
    /// binding write) and the EntryPoint never executes it — the allowance
    /// stays zero.
    /// NOTE (signature audit): this row asserts SIG_VALIDATION_FAILED, so a
    /// broken harness signature ALSO satisfies it — the packing fix in
    /// _sigBy is what makes this pass MEANINGFUL (refusal provably comes
    /// from the unconditional approval check, not from signature failure).
    function test_C1_C2_sessionApproveRefusedUnconditionally() public {
        _grantPermissivePolicy();

        // Row 1: arbitrary (non-settlement) spender.
        PackedUserOperation memory op1 = _op(
            address(token),
            0,
            abi.encodeCall(MockERC20.approve, (attackerSpender, uint256(1e18))),
            SESSION_PK
        );
        _assertFailed(_validate(op1), "C1: session approve(arbitrary spender) refused even under a permissive policy");

        // Row 2 (future-grade shape, folded): approve(settlement-adjacent
        // target) — the spender IS an allowlisted target and the selector IS
        // allowlisted, and the refusal STILL wins: no grade reachable from
        // the shipped artifacts grants approval capability.
        PackedUserOperation memory op2 = _op(
            address(token),
            0,
            abi.encodeCall(MockERC20.approve, (address(token), uint256(1e18))),
            SESSION_PK
        );
        _assertFailed(_validate(op2), "C2: session approve(allowlisted spender) refused - unconditional");

        // Nothing executed: the standing allowance is untouched (zero).
        _assertEq(token.allowance(address(account), attackerSpender), 0, "C1/C2: refused op never executed - allowance untouched");
        _assertEq(token.allowance(address(account), address(token)), 0, "C1/C2: refused op never executed - allowance untouched (2)");
    }

    /// Row 4 — owner approvals remain unrestricted (authority boundary):
    /// the owner drives approve() through the account directly (owner lane —
    /// no session policy consulted, no generation binding), and an
    /// owner-signed userOp validates with SIG_VALIDATION_SUCCESS. The
    /// decision scopes the SESSION-KEY lane only; owner authority is absolute
    /// by design.
    function test_C4_ownerApprovalsUnrestricted() public {
        _grantPermissivePolicy();

        // Direct owner execute — the approve runs on-chain.
        vm.prank(owner);
        account.execute(
            address(token),
            0,
            abi.encodeCall(MockERC20.approve, (attackerSpender, uint256(5e18)))
        );
        _assertEq(token.allowance(address(account), attackerSpender), 5e18, "C4: owner approval executed and recorded");

        // Owner-signed userOp: the owner path returns SIG_VALIDATION_SUCCESS
        // without consulting the session policy at all.
        PackedUserOperation memory ownerOp = _op(
            address(token),
            0,
            abi.encodeCall(MockERC20.approve, (swapDest, uint256(7e18))),
            OWNER_PK
        );
        vm.prank(EP);
        uint256 vd = account.validateUserOp(ownerOp, USER_OP_HASH, 0);
        _assertEq(vd, 0, "C4: owner-signed op validates (owner authority absolute)");
    }

    /// Regression — the settlement lane is UNAFFECTED by E3: a session swap
    /// op (maker = boot-default relayer, within the per-token budget) still
    /// validates and executes under the same permissive policy. The E3
    /// refusal scopes ONLY the approval selectors.
    function test_C5_settlementLaneUnaffected() public {
        _grantPermissivePolicy();
        bytes memory inner = _swapInner(relayer, address(token), 1e18);
        PackedUserOperation memory op = _op(swapDest, 0, inner, SESSION_PK);
        _assertSuccess(_validate(op), "C5: session swap still validates post-E3");

        // Fresh binding → execution passes (codeless dest — the absence of
        // revert IS the assertion; forge fails on any revert).
        vm.prank(EP);
        account.execute(swapDest, 0, inner);
    }
}
