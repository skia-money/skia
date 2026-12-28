// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

import {SkiaAccount} from "../src/account/SkiaAccount.sol";
import {IEntryPoint} from "../src/account/IEntryPoint.sol";
import {PackedUserOperation} from "../src/account/PackedUserOperation.sol";
import {SwapERC20} from "../src/SwapERC20.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

/// forge-std-free cheatcode mirror — the contracts tree is deliberately
/// dependency-free (foundry.toml: no remappings, no OpenZeppelin). Assertions
/// are Solidity-side reverts (version-robust across forge releases).
interface Vm {
    function addr(uint256 privateKey) external returns (address);
    function prank(address txOrigin) external;
    function startPrank(address txOrigin) external;
    function stopPrank() external;
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function toString(uint256 value) external returns (string memory);
}

/// §5-D battery (F4 wave, 2026-12-25 Morpho governance red-team — E3
/// extension): the settlement contract's AUTHORITY-ROW selectors
/// (authorizeSender/authorizeSigner, the upstream v4 single-argument grant
/// variants, and the revoke pair) are refused UNCONDITIONALLY on the session
/// lane — the refusal beats a policy that deliberately allowlists the
/// selectors AND the real settlement contract as the target (D1/D2).
/// Authority rows are OWNER-managed standing state: the owner lane grants
/// the documented SkiaAccount-as-maker delegation path (D3), and the
/// settlement lane itself is untouched (D4).
/// NOTE (signature audit, same discipline as the §5-C battery): the refusal
/// rows assert SIG_VALIDATION_FAILED, so a broken harness signature ALSO
/// satisfies them — D4 is what makes the refusals MEANINGFUL: the same
/// signature machinery validates SUCCESS for a benign selector under the
/// same permissive policy, so a refusal provably comes from the
/// authority-row check, not signature failure.
contract SkiaAccountSettlementAuthorityRefusalTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    SkiaAccount internal account;
    SwapERC20 internal swap; // REAL settlement — the refusal is proven against a live authority registry
    MockERC20 internal token; // budget token for the D4 settlement-lane regression

    address internal owner;
    address internal sessionKey;
    address internal relayer;
    address internal attacker; // the grantee a compromised/misconfigured policy would mint authority to

    address internal constant EP = address(uint160(0xE9C0DE)); // dummy EntryPoint — validateUserOp checks only msg.sender identity

    bytes4 internal constant SELECTOR_SWAP =
        bytes4(keccak256("swap(uint256,uint256,uint256,(address,address,uint256),(address,address,uint256),(address,address,uint256),bytes)"));
    bytes4 internal constant SEL_AUTHORIZE_SENDER = bytes4(keccak256("authorizeSender(address,bool)"));
    bytes4 internal constant SEL_AUTHORIZE_SIGNER = bytes4(keccak256("authorizeSigner(address,bool)"));
    // upstream v4 single-argument grant/revoke shapes — future-proof deny surface
    bytes4 internal constant SEL_AUTHORIZE_SENDER_ADDR = bytes4(keccak256("authorizeSender(address)"));
    bytes4 internal constant SEL_AUTHORIZE_SIGNER_ADDR = bytes4(keccak256("authorizeSigner(address)"));
    bytes4 internal constant SEL_REVOKE_SENDER = bytes4(keccak256("revokeSender(address)"));
    bytes4 internal constant SEL_REVOKE_SIGNER = bytes4(keccak256("revokeSigner(address)"));
    // upstream v4.3's ACTUAL grant/revoke pair — the fork-generation surface
    bytes4 internal constant SEL_AUTHORIZE_UPSTREAM = bytes4(keccak256("authorize(address)")); // 0xb6a5d7de
    bytes4 internal constant SEL_REVOKE_UPSTREAM = bytes4(keccak256("revoke()")); // 0xb6549f75
    bytes4 internal constant SELECTOR_EXECUTE = bytes4(keccak256("execute(address,uint256,bytes)"));

    bytes32 internal constant USER_OP_HASH = keccak256("skia settlement-authority battery");

    uint256 internal constant OWNER_PK = 0xDAD0;
    uint256 internal constant SESSION_PK = 0xC0DE2;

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
        attacker = vm.addr(0xBADF00D);
        swap = new SwapERC20(address(this));
        token = new MockERC20("Token", "T", 18);
        account = new SkiaAccount(IEntryPoint(EP), owner, relayer);
    }

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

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

    function _assertFailed(uint256 vd, string memory why) internal {
        _assertEq(vd, 1, why);
    }

    /** EIP-191 signature by `pk` over the fixed op hash (the account recovers
     *  over keccak256("\x19Ethereum Signed Message:\n32" ++ userOpHash) —
     *  matching viem/ethers signMessage exactly). */
    function _sigBy(uint256 pk) internal returns (bytes memory) {
        bytes32 digest = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", USER_OP_HASH));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        // Wire format is r || s || v: SkiaAccount._recoverEIP191 reads
        // sig[:32]=r, sig[32:64]=s, sig[64]=v (see the §5-C battery note for
        // why (v, r, s) packing would fail EVERY signer).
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

    /// DELIBERATELY PERMISSIVE policy: ALL EIGHT authority-row selectors ARE
    /// in the selector allowlist and the REAL settlement contract IS the
    /// allowlisted target — the E3-extension refusal must beat all of them
    /// (the strongest form: no grade reachable from the shipped artifacts
    /// can mint or mutate settlement authority, not even an owner
    /// misconfiguration that tries to).
    function _grantPermissiveAuthorityPolicy() internal {
        address[] memory targets = new address[](2);
        targets[0] = address(swap);
        targets[1] = address(token);
        bytes4[] memory selectors = new bytes4[](9);
        selectors[0] = SEL_AUTHORIZE_SENDER;
        selectors[1] = SEL_AUTHORIZE_SIGNER;
        selectors[2] = SEL_AUTHORIZE_SENDER_ADDR;
        selectors[3] = SEL_AUTHORIZE_SIGNER_ADDR;
        selectors[4] = SEL_REVOKE_SENDER;
        selectors[5] = SEL_REVOKE_SIGNER;
        selectors[6] = SEL_AUTHORIZE_UPSTREAM;
        selectors[7] = SEL_REVOKE_UPSTREAM;
        selectors[8] = SELECTOR_SWAP;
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
    /* §5-D rows                                                           */
    /* ------------------------------------------------------------------ */

    /// Row D1 — the SIGNER family: a session key calls authorizeSigner on the
    /// REAL settlement contract → REFUSED under a policy that deliberately
    /// allowlists every authority-row selector. Four shapes covered: the bool
    /// grant, the bool revoke (arg-independence — a compromised key must not
    /// be able to disrupt the owner's delegation rows either), and the
    /// upstream v4 single-argument grant + revoke (future-proof surface: the
    /// shipped settlement does not expose them, but the deny is a selector
    /// denylist and fires at validation before any execution).
    /// The standing signing authorization is never minted:
    /// authorizedSigner[account][attacker] stays false — proven against a
    /// LIVE SwapERC20 registry, not a dummy address.
    function test_D1_sessionAuthorizeSignerRefusedUnconditionally() public {
        _grantPermissiveAuthorityPolicy();

        PackedUserOperation memory opGrant = _op(
            address(swap),
            0,
            abi.encodeCall(SwapERC20.authorizeSigner, (attacker, true)),
            SESSION_PK
        );
        _assertFailed(_validate(opGrant), "D1: session authorizeSigner(grant) refused even under a permissive policy");

        PackedUserOperation memory opRevoke = _op(
            address(swap),
            0,
            abi.encodeCall(SwapERC20.authorizeSigner, (attacker, false)),
            SESSION_PK
        );
        _assertFailed(_validate(opRevoke), "D1b: session authorizeSigner(revoke) refused - arg-independent");

        PackedUserOperation memory opAddr = _op(
            address(swap),
            0,
            abi.encodeWithSelector(SEL_AUTHORIZE_SIGNER_ADDR, attacker),
            SESSION_PK
        );
        _assertFailed(_validate(opAddr), "D1c: session authorizeSigner(address) refused - future-proof surface");

        PackedUserOperation memory opRevokeAddr = _op(
            address(swap),
            0,
            abi.encodeWithSelector(SEL_REVOKE_SIGNER, attacker),
            SESSION_PK
        );
        _assertFailed(_validate(opRevokeAddr), "D1d: session revokeSigner(address) refused - future-proof surface");

        // Nothing executed: the standing signing authority is never minted
        // (live registry read, not a dummy address).
        _assertTrue(!swap.authorizedSigner(address(account), attacker), "D1: authorizedSigner row untouched");
    }

    /// Row D2 — the SENDER family: a session key calls authorizeSender on the
    /// real settlement → REFUSED under the same deliberately permissive
    /// policy; the standing pull right over the account's settlement
    /// allowance is never minted (same four shapes as D1).
    function test_D2_sessionAuthorizeSenderRefusedUnconditionally() public {
        _grantPermissiveAuthorityPolicy();

        PackedUserOperation memory opGrant = _op(
            address(swap),
            0,
            abi.encodeCall(SwapERC20.authorizeSender, (attacker, true)),
            SESSION_PK
        );
        _assertFailed(_validate(opGrant), "D2: session authorizeSender(grant) refused even under a permissive policy");

        PackedUserOperation memory opRevoke = _op(
            address(swap),
            0,
            abi.encodeCall(SwapERC20.authorizeSender, (attacker, false)),
            SESSION_PK
        );
        _assertFailed(_validate(opRevoke), "D2b: session authorizeSender(revoke) refused - arg-independent");

        PackedUserOperation memory opAddr = _op(
            address(swap),
            0,
            abi.encodeWithSelector(SEL_AUTHORIZE_SENDER_ADDR, attacker),
            SESSION_PK
        );
        _assertFailed(_validate(opAddr), "D2c: session authorizeSender(address) refused - future-proof surface");

        PackedUserOperation memory opRevokeAddr = _op(
            address(swap),
            0,
            abi.encodeWithSelector(SEL_REVOKE_SENDER, attacker),
            SESSION_PK
        );
        _assertFailed(_validate(opRevokeAddr), "D2d: session revokeSender(address) refused - future-proof surface");

        _assertTrue(!swap.authorizedSender(address(account), attacker), "D2: authorizedSender row untouched");
    }

    /// Row D3 — owner authority is ABSOLUTE: the owner drives
    /// authorizeSigner(attacker, true) through the account directly (owner
    /// lane — no session policy consulted, no generation binding), and the
    /// grant LANDS in the settlement registry. This is the documented
    /// SkiaAccount-as-maker delegation path; the refusal scopes the
    /// SESSION-KEY lane only.
    function test_D3_ownerAuthorityGrantUnrestricted() public {
        _grantPermissiveAuthorityPolicy();

        vm.prank(owner);
        account.execute(address(swap), 0, abi.encodeCall(SwapERC20.authorizeSigner, (attacker, true)));
        _assertTrue(swap.authorizedSigner(address(account), attacker), "D3: owner grant lands via the owner lane");
    }

    /// Row D4 — positive control + settlement regression: the same key, same
    /// policy, same harness signature machinery validates SUCCESS for a
    /// swap-shaped op (maker = boot-default relayer, within the per-token
    /// budget). This is what makes D1/D2 MEANINGFUL: the refusals provably
    /// come from the authority-row check, not from harness signature noise.
    /// (Execution is intentionally omitted: running the dummy-signature
    /// inner call against the REAL settlement would revert at SwapERC20's
    /// own signature check — settlement behavior, not account behavior. The
    /// validation boundary is the assertion here; the execution path is
    /// covered by the §5-C battery's C5 row and the desk-run integration.)
    function test_D4_settlementLaneUnaffected() public {
        _grantPermissiveAuthorityPolicy();

        bytes memory inner = _swapInner(relayer, address(token), 1e18);
        PackedUserOperation memory op = _op(address(swap), 0, inner, SESSION_PK);
        _assertSuccess(_validate(op), "D4: session swap still validates post-E3-extension");
    }

    /// Row D5 — the upstream v4.3 surface: authorize(address)/revoke() are
    /// upstream's ACTUAL grant/revoke pair (2026-12-28 extension — the fork
    /// generation re-syncs to it), refused under the same permissive policy.
    /// The refusal fires at validation on the selector alone, so it holds for
    /// any settlement generation that moves to the upstream surface.
    function test_D5_upstreamAuthorizeAndRevokeRefused() public {
        _grantPermissiveAuthorityPolicy();

        PackedUserOperation memory opGrant = _op(
            address(swap),
            0,
            abi.encodeWithSelector(SEL_AUTHORIZE_UPSTREAM, attacker),
            SESSION_PK
        );
        _assertFailed(_validate(opGrant), "D5: session authorize(address) refused - upstream v4.3 grant surface");

        PackedUserOperation memory opRevoke = _op(
            address(swap),
            0,
            abi.encodeWithSelector(SEL_REVOKE_UPSTREAM),
            SESSION_PK
        );
        _assertFailed(_validate(opRevoke), "D5b: session revoke() refused - upstream v4.3 revoke surface");

        _assertTrue(!swap.authorizedSigner(address(account), attacker), "D5: no signer row minted");
        _assertTrue(!swap.authorizedSender(address(account), attacker), "D5: no sender row minted");
    }
}
