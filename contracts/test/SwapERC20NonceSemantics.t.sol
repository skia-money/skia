// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

import {SwapERC20} from "../src/SwapERC20.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

/// forge-std-free cheatcode mirror — the contracts tree is deliberately
/// dependency-free (foundry.toml: no remappings, no OpenZeppelin), so this
/// battery declares the cheatcodes it needs against the canonical hevm
/// address instead of importing forge-std/Test. Assertions are Solidity-side
/// reverts (version-robust across forge releases).
interface Vm {
    function addr(uint256 privateKey) external returns (address);
    function prank(address txOrigin) external;
    function startPrank(address txOrigin) external;
    function stopPrank() external;
    function expectRevert() external;
    function expectRevert(bytes calldata revertData) external;
    function warp(uint256 timestamp) external;
    function chainId(uint256 newChainId) external;
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function toString(uint256 value) external returns (string memory);
}

/// §5-A battery (docs/workstreams/contract-semantics-decisions.md, gate E1) —
/// the acceptance floor for Design A: maker-scoped, individually consumable,
/// maker-controlled cancellation. Every row of §5-A is one test; a regression
/// here re-opens the order-flow replay blocker the decision exists to close.
/// E1 ran verify-first per protocol; the verification CONFIRMED the shipped
/// taker-keyed bitmap diverges from Design A (§1 [E1 verification] — the same
/// permissionless order settled once per distinct taker while every fill
/// pulled signerAmount + fee from the maker), so this battery pins the
/// RE-KEYED semantics that now ship in initCode.
///
/// HARNESS CALL-ORDERING CONTRACT (read before editing this battery):
/// _sign() evaluates swap.hashOrder(o) -- a REAL external staticcall.
/// Foundry binds vm.prank and vm.expectRevert to the NEXT external call,
/// INCLUDING staticcalls, so an inline _sign(o, pk) placed in swap()'s
/// argument expression (or anywhere after arming) mis-fires both cheats:
///   - the hashOrder staticcall CONSUMES vm.prank(taker): swap.swap then
///     runs with msg.sender = this test contract -> UNAUTHORIZED from the
///     SENDER check (the second require in swap(), which fires before any
///     signature parsing — rows 1/2/4/5/6b/8 outright, row6a's second leg);
///     this is NOT the maker-recovery UNAUTHORIZED inside _settle; and
///   - the hashOrder staticcall BINDS vm.expectRevert: hashOrder returns
///     normally -> "next call did not revert as expected" (row3; trace:
///     VM::expectRevert(...) then SwapERC20::hashOrder(...) [staticcall]
///     -> returns normally).
/// Canonical row sequence (every row, no exceptions):
///   1. construct the Order;
///   2. precompute `bytes memory sig = _sign(o, pk)` — BEFORE any arming;
///   3. vm.prank(...)         — identity for the settlement call;
///   4. vm.expectRevert(...)  — armed rows only, after the prank;
///   5. execute — argument evaluation must make NO external calls.
///
/// Control pairing (adversarial-review requirement): every negative row
/// names its specific revert reason and is paired with a positive leg or
/// effect assertion; additionally EVERY row carries the _sign wire-bytes
/// positive control, so a negative row can only pass by failing for its
/// stated SEMANTIC reason, never for a harness byte-layout reason.
contract SwapERC20NonceSemanticsTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    SwapERC20 internal swap;
    MockERC20 internal tokenA; // the maker side's token (signer.token)
    MockERC20 internal tokenB; // the taker side's token (sender.token)

    uint256 internal constant MAKER1_PK = 0xA11CE;
    uint256 internal constant MAKER2_PK = 0xB0B00;
    uint256 internal constant TAKER_PK = 0xC0FFEE;
    address internal maker1;
    address internal maker2;
    address internal taker;

    uint256 internal constant AMOUNT = 100e18;
    uint256 internal constant FAUCET = 1_000_000e18; // MockERC20.faucet() = FAUCET_AMOUNT * 10**decimals

    function setUp() public {
        swap = new SwapERC20(address(this));
        tokenA = new MockERC20("Token A", "A", 18);
        tokenB = new MockERC20("Token B", "B", 18);
        // Fixture integrity by construction: wallets are DERIVED from the
        // PKs, so a pk<->wallet divergence is impossible. End-to-end proof
        // that MAKER1_PK's wire bytes recover to maker1 lives in row2b leg 1
        // (unarmed; authorizedSigner is empty so recovery must equal
        // signer.wallet); row1 covers MAKER2_PK.
        maker1 = vm.addr(MAKER1_PK);
        maker2 = vm.addr(MAKER2_PK);
        taker = vm.addr(TAKER_PK);
        vm.prank(maker1);
        tokenA.faucet();
        vm.prank(maker2);
        tokenA.faucet();
        vm.prank(taker);
        tokenB.faucet();
        vm.prank(maker1);
        tokenA.approve(address(swap), type(uint256).max);
        vm.prank(maker2);
        tokenA.approve(address(swap), type(uint256).max);
        vm.prank(taker);
        tokenB.approve(address(swap), type(uint256).max);
    }

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    function _order(uint256 nonce, uint256 expiry, address makerWallet, address senderWallet)
        internal
        view
        returns (SwapERC20.Order memory o)
    {
        o = SwapERC20.Order({
            nonce: nonce,
            expiry: expiry,
            protocolFee: 0,
            signer: SwapERC20.Signer({wallet: makerWallet, token: address(tokenA), amount: AMOUNT}),
            sender: SwapERC20.Sender({wallet: senderWallet, token: address(tokenB), amount: AMOUNT}),
            affiliate: SwapERC20.Affiliate({wallet: address(0), token: address(0), amount: 0})
        });
    }

    /// Sign `o` with `pk` and return the wire bytes.
    /// MUST be called BEFORE arming vm.prank/vm.expectRevert — see the
    /// harness call-ordering contract in the file header: the digest comes
    /// from a REAL staticcall to swap.hashOrder, which would otherwise
    /// consume the prank or bind the revert expectation.
    function _sign(SwapERC20.Order memory o, uint256 pk) internal returns (bytes memory sig) {
        // The EIP-712 digest is a pure function of (domain, order) — it does
        // NOT depend on block.timestamp, so signing before or after a vm.warp
        // is equally safe (row6a signs after its warp on purpose).
        bytes32 digest = swap.hashOrder(o);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        // Wire format is r || s || v: SwapERC20._splitSignature reads r at
        // [0:32], s at [32:64], v at byte 64 (AirSwap convention — matches the
        // relayer's viem/ethers serialized signatures). Packing (v, r, s)
        // makes the contract read v as the LAST BYTE OF s -> INVALID_SIGNATURE_V
        // on every fill (and, for digests whose last s-byte happens to be
        // 27/28, garbage r/s -> INVALID_SIGNATURE/UNAUTHORIZED).
        sig = abi.encodePacked(r, s, v);
        // HARNESS POSITIVE CONTROL (runs on every row, positive or negative):
        // re-split the packed bytes exactly as SwapERC20._splitSignature does
        // and recover. If this trips, the wire layout regressed (the
        // (v, r, s) bug class) and rows would fail for the WRONG reason —
        // fail fast here instead, so a green negative row always means the
        // contract rejected it for the row's stated semantic reason.
        (uint8 wv, bytes32 wr, bytes32 ws) = _splitWire(sig);
        _assertTrue(
            ecrecover(digest, wv, wr, ws) == vm.addr(pk),
            "packed sig does not recover to the signing key (wire-format regression)"
        );
    }

    /// Deliberate mirror of SwapERC20._splitSignature (r = [0:32], s =
    /// [32:64], v = byte 64) so the _sign positive control exercises the
    /// exact split the contract performs on the wire bytes.
    function _splitWire(bytes memory sig) internal pure returns (uint8 v, bytes32 r, bytes32 s) {
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
    }

    /// Fill a sender-BOUND order with a PRECOMPUTED signature. CALLER MUST
    /// PRANK THE TAKER FIRST (armed rows: prank, then expectRevert, then
    /// call). Argument evaluation here makes NO external calls (o and sig are
    /// memory values), so an armed prank/expectRevert binds to the settlement
    /// call itself. NEVER sign inside this call — precompute via _sign first
    /// (harness call-ordering contract in the file header).
    function _fill(SwapERC20.Order memory o, bytes memory sig) internal {
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);
    }

    /// The exact revert data of `require(false, r)` — matched by
    /// expectRevert(bytes) full-data comparison across forge versions.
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

    /* ------------------------------------------------------------------ */
    /* §5-A rows                                                           */
    /* ------------------------------------------------------------------ */

    /// Row 1 — maker scoping: same nonce, different makers, both orders valid
    /// → both swaps succeed; each maker's space tracks its own consumption.
    /// [POSITIVE CONTROL] the full happy path: valid wire bytes recover to
    /// each maker, the sender check passes, per-maker nonces burn, tokens move.
    function test_row1_sameNonceDifferentMakersBothSucceed() public {
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o1 = _order(7, expiry, maker1, taker);
        SwapERC20.Order memory o2 = _order(7, expiry, maker2, taker);
        bytes memory sig1 = _sign(o1, MAKER1_PK); // precompute BEFORE arming
        bytes memory sig2 = _sign(o2, MAKER2_PK); // precompute BEFORE arming
        vm.prank(taker);
        _fill(o1, sig1);
        vm.prank(taker);
        _fill(o2, sig2);
        _assertTrue(swap.nonceUsed(maker1, 7), "maker1's nonce consumed");
        _assertTrue(swap.nonceUsed(maker2, 7), "maker2's nonce consumed");
        _assertEq(tokenA.balanceOf(taker), 2 * AMOUNT, "both orders settled");
    }

    /// Row 2 — single consumption: same maker, same nonce, twice → the second
    /// swap reverts, even re-signed at a fresh deadline.
    /// [NEGATIVE CONTROL] must revert for the SPECIFIC reason
    /// NONCE_ALREADY_USED (the nonce axis), not signature noise.
    function test_row2_sameMakerSameNonceSecondReverts() public {
        SwapERC20.Order memory o = _order(7, block.timestamp + 1_000, maker1, taker);
        bytes memory sig = _sign(o, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        _fill(o, sig);
        // Re-sign the SAME nonce at a fresh deadline; consumption is global.
        SwapERC20.Order memory o2 = _order(7, block.timestamp + 1_000 + 10_000, maker1, taker);
        bytes memory sig2 = _sign(o2, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        _fill(o2, sig2);
    }

    /// Row 2b — the E1 drain fix: the same PERMISSIONLESS maker order cannot
    /// be settled by a second taker. Pre-E1, the taker-keyed bitmap let each
    /// distinct taker re-fill the order while every fill pulled signerAmount
    /// (+ fee) from the maker (§1 [E1 verification]).
    /// [POSITIVE + NEGATIVE] leg 1 SETTLES the permissionless order — it is
    /// also the end-to-end proof that the wire bytes recover to maker1
    /// (authorizedSigner is empty, so recovery must equal signer.wallet).
    /// Leg 2 reverts at the nonce check BEFORE signature parsing, so leg 2's
    /// green-ness must NOT be read as signature validation (leg 1 carries
    /// that proof).
    function test_row2b_permissionlessOrderConsumedGlobally() public {
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _order(9, expiry, maker1, address(0));
        bytes memory sig = _sign(o, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        swap.swapAnySender(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);
        address secondTaker = vm.addr(0xDEAD);
        vm.prank(secondTaker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        swap.swapAnySender(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);
        // The maker paid EXACTLY once — the multi-fill drain is closed.
        _assertEq(tokenA.balanceOf(maker1), FAUCET - AMOUNT, "maker pays signerAmount exactly once");
    }

    /// Row 3 — named cancellation: cancel(nonces[i]) then swap with that
    /// nonce → reverts.
    /// [NEGATIVE CONTROL] NONCE_ALREADY_USED — cancellation, not signature.
    function test_row3_cancelBlocksFill() public {
        uint256[] memory ns = new uint256[](1);
        ns[0] = 3;
        vm.prank(maker1);
        swap.cancel(ns);
        SwapERC20.Order memory o = _order(3, block.timestamp + 1_000, maker1, taker);
        bytes memory sig = _sign(o, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        _fill(o, sig);
    }

    /// Row 4 — consumption is permanent: swap first, cancel afterward →
    /// cancel of a consumed nonce reverts, and the re-presented order still
    /// reverts.
    /// [NEGATIVE CONTROLS x2] both armed legs revert NONCE_ALREADY_USED.
    function test_row4_consumedNonceCancelRevertsOrderStaysConsumed() public {
        SwapERC20.Order memory o = _order(2, block.timestamp + 1_000, maker1, taker);
        bytes memory sig = _sign(o, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        _fill(o, sig);
        uint256[] memory ns = new uint256[](1);
        ns[0] = 2;
        vm.prank(maker1);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        swap.cancel(ns);
        SwapERC20.Order memory o2 = _order(2, block.timestamp + 1_000 + 10_000, maker1, taker);
        bytes memory sig2 = _sign(o2, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        _fill(o2, sig2);
    }

    /// Row 5 [E1 precision] — the bulk watermark: cancelUpTo voids all
    /// unconsumed nonces ≤ watermark in the CALLER's own maker-keyed space;
    /// already-consumed nonces stay consumed; nonces above stay fillable; a
    /// non-maker's cancelUpTo writes only the caller's own space and cannot
    /// void any maker's orders (the maker's order still fills — map keying is
    /// the enforcement).
    /// [MIXED] two NEGATIVE legs (NONCE_ALREADY_USED x2) and two POSITIVE
    /// legs (nonces above the watermark fill) with effect assertions.
    function test_row5_cancelUpToWatermarkMakerScoped() public {
        // consume nonce 2 first
        SwapERC20.Order memory oA = _order(2, block.timestamp + 1_000, maker1, taker);
        bytes memory sigA = _sign(oA, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        _fill(oA, sigA);
        vm.prank(maker1);
        swap.cancelUpTo(5); // voids unconsumed 0..4 for maker1
        // Consumed nonce inside the watermark stays consumed.
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o2 = _order(2, expiry + 10_000, maker1, taker);
        bytes memory sig2 = _sign(o2, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        _fill(o2, sig2);
        // Unconsumed nonce inside the watermark is voided.
        SwapERC20.Order memory o3 = _order(3, block.timestamp + 1_000, maker1, taker);
        bytes memory sig3 = _sign(o3, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        _fill(o3, sig3);
        // Nonce ABOVE the watermark stays fillable.
        SwapERC20.Order memory o6 = _order(6, block.timestamp + 1_000, maker1, taker);
        bytes memory sig6 = _sign(o6, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        _fill(o6, sig6);
        // A NON-MAKER's cancelUpTo cannot void the maker's orders.
        vm.prank(taker);
        swap.cancelUpTo(1_000); // writes the taker's own space
        SwapERC20.Order memory o7 = _order(7, block.timestamp + 1_000, maker1, taker);
        bytes memory sig7 = _sign(o7, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        _fill(o7, sig7); // maker's order still fills
        _assertTrue(swap.nonceUsed(maker1, 7), "maker's order settled despite the non-maker cancelUpTo");
    }

    /// Row 6a — expiry does NOT strand an UNUSED nonce: the expired fill
    /// reverts AND the nonce remains usable (the EVM revert rolls the nonce
    /// mutation back; a failed fill is not a consumption).
    /// [NEGATIVE + POSITIVE] EXPIRY_PASSED (specific reason) then the same
    /// nonce re-fills successfully at a fresh deadline.
    function test_row6a_expiredOrderUnusedNonceRemainsUsable() public {
        uint256 expiry = block.timestamp + 100;
        SwapERC20.Order memory o = _order(9, expiry, maker1, taker);
        bytes memory sig = _sign(o, MAKER1_PK); // digest is timestamp-free
        vm.warp(expiry); // expiry > block.timestamp is false at expiry
        vm.prank(taker);
        vm.expectRevert(_revertString("EXPIRY_PASSED"));
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);
        // The failed fill did not strand the nonce: same nonce, fresh deadline.
        // Signing after the warp is deliberate and safe: hashOrder is
        // timestamp-free, so the digest (and this sig) are warp-invariant.
        SwapERC20.Order memory o2 = _order(9, expiry + 10_000, maker1, taker);
        bytes memory sig2 = _sign(o2, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        _fill(o2, sig2);
        _assertTrue(swap.nonceUsed(maker1, 9), "nonce consumed by the successful re-fill");
    }

    /// Row 6b — no expiry-replay: a nonce that WAS consumed stays permanently
    /// invalid; expiry does not revive it (re-signing identical fields at the
    /// same nonce with a fresh deadline still reverts).
    /// [NEGATIVE CONTROL] NONCE_ALREADY_USED — the nonce axis, NOT the time
    /// axis (the fresh deadline rules EXPIRY_PASSED out, so this row cannot
    /// pass for a wrong time-axis reason).
    function test_row6b_consumedNonceStaysInvalidAfterExpiry() public {
        SwapERC20.Order memory o = _order(5, block.timestamp + 1_000, maker1, taker);
        bytes memory sig = _sign(o, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        _fill(o, sig);
        vm.warp(block.timestamp + 100_000); // long past the filled order's expiry
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o2 = _order(5, expiry, maker1, taker);
        bytes memory sig2 = _sign(o2, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        _fill(o2, sig2);
    }

    /// Row 7 — cross-domain replay: the same signature against a different
    /// chainId fails (the EIP-712 domain axis, not the nonce map).
    /// [NEGATIVE CONTROL] UNAUTHORIZED — the sig was VALID under the signing
    /// chainId (proven by the _sign positive control before the chainId
    /// flip); the dynamic domain separator recomputes under chainId 137 and
    /// recovery misses the maker. Fails for the domain reason by design.
    function test_row7_crossDomainReplayRefused() public {
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _order(11, expiry, maker1, taker);
        bytes memory sig = _sign(o, MAKER1_PK); // signed under the test's chainId
        vm.chainId(137);
        vm.prank(taker);
        vm.expectRevert(_revertString("UNAUTHORIZED"));
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);
    }

    /// Row 8 [E1 precision] — no sender-side cancellation lane: a sender's
    /// cancellation attempt writes only the CALLER's own nonce space and
    /// cannot affect any maker's orders — the maker's order still fills.
    /// [NEGATIVE + POSITIVE, effect-paired] the taker's own-space write
    /// persists AND the maker's order at the same nonce fills.
    function test_row8_senderSideCancelHasNoLane() public {
        uint256[] memory ns = new uint256[](1);
        ns[0] = 0;
        vm.prank(taker);
        swap.cancel(ns); // the taker's OWN space
        SwapERC20.Order memory o = _order(0, block.timestamp + 1_000, maker1, taker);
        bytes memory sig = _sign(o, MAKER1_PK); // precompute BEFORE arming
        vm.prank(taker);
        _fill(o, sig); // the maker's order at the same nonce still fills
        _assertTrue(swap.nonceUsed(maker1, 0), "maker's order settled");
        _assertTrue(swap.nonceUsed(taker, 0), "the caller's own-space write persisted");
    }
}
