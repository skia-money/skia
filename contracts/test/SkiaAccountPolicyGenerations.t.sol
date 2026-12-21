// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

import {SkiaAccount} from "../src/account/SkiaAccount.sol";
import {IEntryPoint} from "../src/account/IEntryPoint.sol";
import {PackedUserOperation} from "../src/account/PackedUserOperation.sol";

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

/// §5-B battery (docs/workstreams/contract-semantics-decisions.md, gate E2) —
/// the acceptance floor for SkiaAccount policy generations: replace/revoke
/// can no longer silently fail (stale entries die at read time via
/// generation checks), spending counters persist across rotations
/// (rotation ≠ budget refill), the factory lane is bounded, and every
/// session-authorized op is bound to the generation tuple it was validated
/// under — refused at the EXECUTION boundary after any bump, even with a
/// perfectly valid signature (rows 4/7/7b).
contract SkiaAccountPolicyGenerationsTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    SkiaAccount internal account;

    address internal owner;
    address internal sessionKey;
    address internal relayer; // boot-default maker (constructor arg)
    address internal otherMaker;
    address internal swapDest; // codeless settlement target (validation never executes it)
    address internal otherTarget;
    address internal constant TOKEN_OUT = address(uint160(0xA17CE0)); // plain address — the account never calls it during validation

    address internal constant EP = address(uint160(0xE9C0DE)); // dummy EntryPoint — validateUserOp checks only msg.sender identity

    bytes4 internal constant SELECTOR_SWAP =
        bytes4(keccak256("swap(uint256,uint256,uint256,(address,address,uint256),(address,address,uint256),(address,address,uint256),bytes)"));
    bytes4 internal constant SELECTOR_OTHER = bytes4(keccak256("transfer(address,uint256)"));
    bytes4 internal constant SELECTOR_EXECUTE = bytes4(keccak256("execute(address,uint256,bytes)"));

    bytes32 internal constant USER_OP_HASH = keccak256("skia policy-generations battery");

    uint256 internal constant OWNER_PK = 0xDAD0;
    uint256 internal constant SESSION_PK = 0xC0DE1;

    /// @dev Local decode-only mirror of an AirSwap Order party tuple (static
    ///      members — encoded IN PLACE, matching the account's fixed-offset
    ///      parser: w3 signer.wallet, w7 sender.token, w8 sender.amount).
    struct Party {
        address wallet;
        address token;
        uint256 amount;
    }

    function setUp() public {
        owner = vm.addr(OWNER_PK);
        sessionKey = vm.addr(SESSION_PK);
        relayer = vm.addr(0x2E1A);
        otherMaker = vm.addr(0x3A1E);
        swapDest = address(uint160(0x5501));
        otherTarget = address(uint160(0x5502));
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

    /** SIG_VALIDATION_SUCCESS is 0; a successful session validation returns
     *  the packed (validUntil << 160) value — the sig-failed bit (lowest) is
     *  CLEAR. SIG_VALIDATION_FAILED is exactly 1. */
    function _assertSuccess(uint256 vd, string memory why) internal pure {
        _assertTrue(vd != 1 && (vd & 1) == 0, why);
    }

    function _assertFailed(uint256 vd, string memory why) internal pure {
        _assertEq(vd, 1, why);
    }

    /** EIP-191 session signature over the op hash — the account recovers over
     *  keccak256("\x19Ethereum Signed Message:\n32" ++ userOpHash), so the
     *  test signs THAT digest (matching viem/ethers signMessage exactly). */
    function _sessionSig() internal returns (bytes memory) {
        bytes32 digest = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", USER_OP_HASH));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SESSION_PK, digest);
        // Wire format is r || s || v: SkiaAccount._recoverEIP191 reads
        // sig[:32]=r, sig[32:64]=s, sig[64]=v (eth-infinitism SimpleAccount
        // convention, matching viem/ethers serialized signatures). Packing
        // (v, r, s) makes v read as the LAST BYTE OF s -> recovery fails ->
        // SIG_VALIDATION_FAILED on every positive-path row's pre-condition
        // (rows 3/5 passed only because they exercise owner lanes, not
        // userOp signatures).
        return abi.encodePacked(r, s, v);
    }

    /** A session-driven execute() op: callData = execute(dest, value, inner),
     *  signed by the session key. */
    function _op(address dest, uint256 value, bytes memory inner)
        internal
        returns (PackedUserOperation memory op)
    {
        op.sender = address(account);
        op.nonce = 0;
        op.callData = abi.encodePacked(SELECTOR_EXECUTE, abi.encode(dest, value, inner));
        op.signature = _sessionSig();
    }

    function _validate(PackedUserOperation memory op) internal returns (uint256 vd) {
        vm.prank(EP);
        vd = account.validateUserOp(op, USER_OP_HASH, 0);
    }

    /** Owner grants the standard policy: target swapDest + swap selector,
     *  plus a per-token budget of 100e18 raw units on TOKEN_OUT. */
    function _grantPolicy(address key, uint128 nativeLimit) internal {
        address[] memory targets = new address[](1);
        targets[0] = swapDest;
        bytes4[] memory selectors = new bytes4[](1);
        selectors[0] = SELECTOR_SWAP;
        vm.startPrank(owner);
        account.setSessionPolicy(key, uint48(block.timestamp + 10_000), nativeLimit, targets, selectors);
        address[] memory tokens = new address[](1);
        tokens[0] = TOKEN_OUT;
        uint128[] memory caps = new uint128[](1);
        caps[0] = 100e18;
        account.setSessionTokenCaps(key, tokens, caps);
        vm.stopPrank();
    }

    function _setTokenCap(address key, uint128 cap) internal {
        address[] memory tokens = new address[](1);
        tokens[0] = TOKEN_OUT;
        uint128[] memory caps = new uint128[](1);
        caps[0] = cap;
        vm.prank(owner);
        account.setSessionTokenCaps(key, tokens, caps);
    }

    /** Swap-shaped inner calldata the account's fixed-offset parser reads:
     *  maker = signer.wallet (w3), outflow = sender.token/w7 + sender.amount/w8. */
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
            uint256(0), // nonce
            block.timestamp + 1_000, // expiry
            uint256(0), // protocolFee
            signerP,
            senderP,
            affiliateP,
            new bytes(65) // signature tail (not inspected by the account's parser)
        );
    }

    /* ------------------------------------------------------------------ */
    /* §5-B rows                                                           */
    /* ------------------------------------------------------------------ */

    /// Row 1 — replace policy for keyHash → a target present only in the OLD
    /// policy is REFUSED immediately after replacement (stale entry ignored
    /// via the generation check; no mixed-generation reads).
    function test_row1_staleTargetRefusedAfterReplace() public {
        address[] memory targets = new address[](2);
        targets[0] = swapDest;
        targets[1] = otherTarget;
        bytes4[] memory selectors = new bytes4[](1);
        selectors[0] = SELECTOR_OTHER;
        vm.startPrank(owner);
        account.setSessionPolicy(sessionKey, uint48(block.timestamp + 10_000), 0, targets, selectors);
        vm.stopPrank();

        bytes memory inner = abi.encodeWithSelector(SELECTOR_OTHER, otherTarget, uint256(1));
        PackedUserOperation memory op = _op(otherTarget, 0, inner);
        _assertSuccess(_validate(op), "row1: op valid under generation N");

        // Owner REPLACES the policy without otherTarget — the generation bumps.
        address[] memory t2 = new address[](1);
        t2[0] = swapDest;
        bytes4[] memory s2 = new bytes4[](1);
        s2[0] = SELECTOR_OTHER;
        vm.startPrank(owner);
        account.setSessionPolicy(sessionKey, uint48(block.timestamp + 10_000), 0, t2, s2);
        vm.stopPrank();

        // The same op now REFUSES — the stale target row is ignored.
        _assertFailed(_validate(op), "row1: stale target row refused after replacement");

        // The re-granted target still validates at the NEW generation.
        PackedUserOperation memory op2 = _op(swapDest, 0, inner);
        _assertSuccess(_validate(op2), "row1: re-granted target works at the new generation");
    }

    /// Row 1b [E2 precision] — revokeSessionKey bumps EVERY group at once:
    /// the policy dies immediately, the maker/budget rows go stale, and the
    /// whole key is inert (replaces the round-one orphaned-rows posture).
    function test_row1b_revokeInvalidatesAllGroups() public {
        _grantPolicy(sessionKey, 0);
        PackedUserOperation memory op = _op(swapDest, 0, _swapInner(relayer, TOKEN_OUT, 1));
        _assertSuccess(_validate(op), "row1b: op valid pre-revoke");

        vm.prank(owner);
        account.revokeSessionKey(sessionKey);

        _assertFailed(_validate(op), "row1b: policy dead -> immediate SIG_VALIDATION_FAILED");
        _assertTrue(!account.isSessionKeyActive(sessionKey), "row1b: key inactive");
        _assertEq(account.sessionRemainingTokenBudget(sessionKey, TOKEN_OUT), 0, "row1b: budget rows stale -> 0");
    }

    /// Row 2 — re-grant the same token with a SMALLER cap → the smaller cap
    /// binds; NO stale larger-cap read survives (and the running spend is
    /// preserved — the §2 round-two cumulative-counter rule).
    function test_row2_smallerCapBindsNoStaleLargerCap() public {
        _grantPolicy(sessionKey, 0); // budget cap 100e18
        PackedUserOperation memory op60 = _op(swapDest, 0, _swapInner(relayer, TOKEN_OUT, 60e18));
        _assertSuccess(_validate(op60), "row2: 60 fits under cap 100 (spent 60)");

        _setTokenCap(sessionKey, 80e18); // re-grant smaller — generation bumps, spent preserved

        // The stale larger cap does NOT survive: remaining = 80 − 60 = 20 (not 100 − 60 = 40).
        _assertEq(account.sessionRemainingTokenBudget(sessionKey, TOKEN_OUT), 20e18, "row2: smaller cap binds, spent preserved");

        PackedUserOperation memory op30 = _op(swapDest, 0, _swapInner(relayer, TOKEN_OUT, 30e18));
        _assertFailed(_validate(op30), "row2: op beyond the smaller cap refused");

        PackedUserOperation memory op20 = _op(swapDest, 0, _swapInner(relayer, TOKEN_OUT, 20e18));
        _assertSuccess(_validate(op20), "row2: op within the smaller cap accepted");
    }

    /// Row 3 — a session key attempting to bump/rewind its own policy
    /// generation → reverts (owner lane only; every policy lane is onlyOwner).
    function test_row3_sessionKeyCannotBumpGeneration() public {
        _grantPolicy(sessionKey, 0);
        address[] memory targets = new address[](1);
        targets[0] = swapDest;
        bytes4[] memory selectors = new bytes4[](1);
        selectors[0] = SELECTOR_SWAP;
        address[] memory tokens = new address[](1);
        tokens[0] = TOKEN_OUT;
        uint128[] memory caps = new uint128[](1);
        caps[0] = 1e18;

        vm.startPrank(sessionKey);
        vm.expectRevert(_revertString("only owner"));
        account.setSessionPolicy(sessionKey, uint48(block.timestamp + 10_000), 0, targets, selectors);
        vm.expectRevert(_revertString("only owner"));
        account.revokeSessionKey(sessionKey);
        vm.expectRevert(_revertString("only owner"));
        account.setSessionTokenCaps(sessionKey, tokens, caps);
        vm.stopPrank();

        // The generation counters are untouched by the failed attempts.
        _assertEq(account.policyGeneration(sessionKey), 1, "row3: policy generation unchanged");
        _assertEq(account.budgetsGeneration(sessionKey), 1, "row3: budgets generation unchanged");
    }

    /// Row 4 — an op validated at generation N that reaches EXECUTION after a
    /// bump to N+1 → refused at the execution boundary (the generation is not
    /// cached across the entrypoint call; the binding is re-verified).
    function test_row4_validatedAtNRefusedAtExecutionAfterBump() public {
        _grantPolicy(sessionKey, 0);
        bytes memory inner = _swapInner(relayer, TOKEN_OUT, 1);
        PackedUserOperation memory op = _op(swapDest, 0, inner);
        _assertSuccess(_validate(op), "row4: validated at generation N (binding written)");

        _setTokenCap(sessionKey, 100e18); // any write for the key moves the tuple

        vm.prank(EP);
        vm.expectRevert(_revertString("STALE_SESSION_GENERATION"));
        account.execute(swapDest, 0, inner); // validated at N, executed at N+1 → REFUSED
    }

    /// Row 5 — replacing a LARGE allowlist: gas cost is independent of the
    /// old policy's size (lazy invalidation — replacement never
    /// iterates-and-zeroes; the clear-on-replace alternative would add ~64
    /// extra SSTOREs ≈ 1.3M gas to g1 relative to g2).
    function test_row5_largeAllowlistReplaceGasIndependent() public {
        address[] memory big = new address[](64);
        for (uint256 i = 0; i < 64; i++) {
            big[i] = address(uint160(0x10000 + i));
        }
        bytes4[] memory sels = new bytes4[](1);
        sels[0] = SELECTOR_OTHER;
        vm.startPrank(owner);
        account.setSessionPolicy(sessionKey, uint48(block.timestamp + 10_000), 0, big, sels);
        vm.stopPrank();

        address[] memory small = new address[](2);
        small[0] = swapDest;
        small[1] = address(uint160(0x10064));
        uint256 g0 = gasleft();
        vm.startPrank(owner);
        account.setSessionPolicy(sessionKey, uint48(block.timestamp + 10_000), 0, small, sels);
        vm.stopPrank();
        uint256 g1 = g0 - gasleft(); // replaces the 64-entry policy

        uint256 g0b = gasleft();
        vm.startPrank(owner);
        account.setSessionPolicy(sessionKey, uint48(block.timestamp + 10_000), 0, small, sels);
        vm.stopPrank();
        uint256 g2 = g0b - gasleft(); // replaces the 2-entry policy

        _assertTrue(g1 <= g2 + 200_000, "row5: replacement cost independent of old-policy size (no iterate-and-zero)");
    }

    /// Row 6 — owner retargets the boot posture → the change takes effect via
    /// the posture generation bump: an in-flight authorization validated
    /// under the OLD posture is refused at the execution boundary, and
    /// re-validation fails on the live boot check (no mixed-generation
    /// reads). Retargeting back re-allows at the NEW posture generation.
    function test_row6_bootPostureRetargetBumpsAndRefusesInFlight() public {
        _grantPolicy(sessionKey, 0);
        bytes memory inner = _swapInner(relayer, TOKEN_OUT, 1);
        PackedUserOperation memory op = _op(swapDest, 0, inner);
        _assertSuccess(_validate(op), "row6: validated under boot posture N (maker == boot default)");

        vm.prank(owner);
        account.setDefaultSessionMaker(address(0)); // deny-all boot posture; posture epoch bumps

        vm.prank(EP);
        vm.expectRevert(_revertString("STALE_SESSION_GENERATION"));
        account.execute(swapDest, 0, inner); // in-flight authorization refused

        _assertFailed(_validate(op), "row6: boot retarget refuses re-validation (no mixed-generation reads)");

        vm.prank(owner);
        account.setDefaultSessionMaker(relayer); // re-allow at the new posture generation
        _assertSuccess(_validate(op), "row6: fresh validation binds the new posture generation");
    }

    /// Row 7 — the authorization↔generation binding: an authorization SIGNED
    /// while the generation was N that reaches execution after a bump to N+1
    /// → REFUSED at the execution boundary (the signature itself is
    /// cryptographically valid — row 7b proves that — the refusal is the
    /// binding).
    function test_row7_bindingRefusedAtExecutionEvenWithValidSignature() public {
        _grantPolicy(sessionKey, 0);
        bytes memory inner = _swapInner(relayer, TOKEN_OUT, 1);
        PackedUserOperation memory op = _op(swapDest, 0, inner);
        _assertSuccess(_validate(op), "row7: validated at generation N (binding written)");

        _setTokenCap(sessionKey, 100e18); // bump to N+1

        vm.prank(EP);
        vm.expectRevert(_revertString("STALE_SESSION_GENERATION"));
        account.execute(swapDest, 0, inner);
    }

    /// Row 7b [E2 mechanism precision] — the binding is STATE-side, not
    /// digest-side: the same signature remains cryptographically valid after
    /// the bump, a FRESH validation binds the new generation tuple, and
    /// execution then succeeds. This is what makes the row-7 refusal the
    /// generation check rather than a signature failure.
    function test_row7b_signatureStillValidPostBumpFreshBindingExecutes() public {
        _grantPolicy(sessionKey, 0);
        bytes memory inner = _swapInner(relayer, TOKEN_OUT, 1);

        vm.prank(owner);
        account.setDefaultSessionMaker(otherMaker); // bump the posture epoch FIRST

        // Fresh validation under the NEW posture (maker = the new boot default).
        PackedUserOperation memory op = _op(swapDest, 0, _swapInner(otherMaker, TOKEN_OUT, 1));
        _assertSuccess(_validate(op), "row7b: signature valid at the new generation");

        // Execution under the fresh binding succeeds (codeless dest — the
        // absence of revert IS the assertion; forge fails on any revert).
        vm.prank(EP);
        account.execute(swapDest, 0, _swapInner(otherMaker, TOKEN_OUT, 1));
    }

    /// Row 8 — counter persistence: a per-token counter is NOT reset by a
    /// generation bump — rotation ≠ budget refill. A POLICY rotation (the
    /// classic finding-3.2a replace) leaves the budget row's generation and
    /// spent counter intact; the same 60-unit op that fit before no longer
    /// fits. (The counter resets only via the explicit 24h window rollover —
    /// time-based, not generation-based; there is deliberately NO
    /// counter-clearing owner action in v4.)
    function test_row8_rotationNeverRefillsCounter() public {
        _grantPolicy(sessionKey, 0); // budget 100e18
        PackedUserOperation memory op60 = _op(swapDest, 0, _swapInner(relayer, TOKEN_OUT, 60e18));
        _assertSuccess(_validate(op60), "row8: 60 consumed (spent 60)");

        address[] memory targets = new address[](1);
        targets[0] = swapDest;
        bytes4[] memory selectors = new bytes4[](1);
        selectors[0] = SELECTOR_SWAP;
        vm.prank(owner);
        account.setSessionPolicy(sessionKey, uint48(block.timestamp + 10_000), 0, targets, selectors); // policy rotation

        _assertEq(account.sessionRemainingTokenBudget(sessionKey, TOKEN_OUT), 40e18, "row8: rotation is not a budget refill");

        _assertFailed(_validate(op60), "row8: counter persisted across the rotation (60 + 60 > 100)");
    }
}
