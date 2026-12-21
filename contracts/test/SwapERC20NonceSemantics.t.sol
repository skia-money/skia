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

    function _sign(SwapERC20.Order memory o, uint256 pk) internal returns (bytes memory sig) {
        // The EIP-712 digest is a pure function of (domain, order) — it does
        // NOT depend on block.timestamp, so signing before a vm.warp is safe.
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, swap.hashOrder(o));
        // Wire format is r || s || v: SwapERC20._splitSignature reads r at
        // [0:32], s at [32:64], v at byte 64 (AirSwap convention — matches the
        // relayer's viem/ethers serialized signatures). Packing (v, r, s)
        // makes the contract read v as the LAST BYTE OF s -> INVALID_SIGNATURE_V
        // on every fill (and, for digests whose last s-byte happens to be
        // 27/28, garbage r/s -> INVALID_SIGNATURE/UNAUTHORIZED).
        sig = abi.encodePacked(r, s, v);
    }

    /// Fill a sender-BOUND order (the taker reveals and pays sender.token).
    /// CALLER MUST PRANK THE TAKER FIRST. This helper deliberately contains
    /// NO cheatcodes: a vm.prank issued AFTER vm.expectRevert is treated as
    /// the armed "next call" by forge and mis-fires the expectation
    /// ("call didn't revert at a lower depth than cheatcode call depth").
    /// Armed sites prank BEFORE expectRevert; unarmed sites prank immediately
    /// before calling this helper.
    function _fill(uint256 nonce, address makerWallet, uint256 makerPk) internal {
        SwapERC20.Order memory o = _order(nonce, block.timestamp + 1_000, makerWallet, taker);
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, _sign(o, makerPk));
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
    function test_row1_sameNonceDifferentMakersBothSucceed() public {
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o1 = _order(7, expiry, maker1, taker);
        SwapERC20.Order memory o2 = _order(7, expiry, maker2, taker);
        vm.prank(taker);
        swap.swap(o1.nonce, o1.expiry, 0, o1.signer, o1.sender, o1.affiliate, _sign(o1, MAKER1_PK));
        vm.prank(taker);
        swap.swap(o2.nonce, o2.expiry, 0, o2.signer, o2.sender, o2.affiliate, _sign(o2, MAKER2_PK));
        _assertTrue(swap.nonceUsed(maker1, 7), "maker1's nonce consumed");
        _assertTrue(swap.nonceUsed(maker2, 7), "maker2's nonce consumed");
        _assertEq(tokenA.balanceOf(taker), 2 * AMOUNT, "both orders settled");
    }

    /// Row 2 — single consumption: same maker, same nonce, twice → the second
    /// swap reverts, even re-signed at a fresh deadline.
    function test_row2_sameMakerSameNonceSecondReverts() public {
        vm.prank(taker);
        _fill(7, maker1, MAKER1_PK);
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _order(7, expiry + 10_000, maker1, taker);
        vm.prank(taker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, _sign(o, MAKER1_PK));
    }

    /// Row 2b — the E1 drain fix: the same PERMISSIONLESS maker order cannot
    /// be settled by a second taker. Pre-E1, the taker-keyed bitmap let each
    /// distinct taker re-fill the order while every fill pulled signerAmount
    /// (+ fee) from the maker (§1 [E1 verification]).
    function test_row2b_permissionlessOrderConsumedGlobally() public {
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _order(9, expiry, maker1, address(0));
        bytes memory sig = _sign(o, MAKER1_PK);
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
    function test_row3_cancelBlocksFill() public {
        uint256[] memory ns = new uint256[](1);
        ns[0] = 3;
        vm.prank(maker1);
        swap.cancel(ns);
        vm.prank(taker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        _fill(3, maker1, MAKER1_PK);
    }

    /// Row 4 — consumption is permanent: swap first, cancel afterward →
    /// cancel of a consumed nonce reverts, and the re-presented order still
    /// reverts.
    function test_row4_consumedNonceCancelRevertsOrderStaysConsumed() public {
        vm.prank(taker);
        _fill(2, maker1, MAKER1_PK);
        uint256[] memory ns = new uint256[](1);
        ns[0] = 2;
        vm.prank(maker1);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        swap.cancel(ns);
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _order(2, expiry + 10_000, maker1, taker);
        vm.prank(taker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, _sign(o, MAKER1_PK));
    }

    /// Row 5 [E1 precision] — the bulk watermark: cancelUpTo voids all
    /// unconsumed nonces ≤ watermark in the CALLER's own maker-keyed space;
    /// already-consumed nonces stay consumed; nonces above stay fillable; a
    /// non-maker's cancelUpTo writes only the caller's own space and cannot
    /// void any maker's orders (the maker's order still fills — map keying is
    /// the enforcement).
    function test_row5_cancelUpToWatermarkMakerScoped() public {
        vm.prank(taker);
        _fill(2, maker1, MAKER1_PK); // consume nonce 2 first
        vm.prank(maker1);
        swap.cancelUpTo(5); // voids unconsumed 0..4 for maker1
        // Consumed nonce inside the watermark stays consumed.
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o2 = _order(2, expiry + 10_000, maker1, taker);
        vm.prank(taker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        swap.swap(o2.nonce, o2.expiry, 0, o2.signer, o2.sender, o2.affiliate, _sign(o2, MAKER1_PK));
        // Unconsumed nonce inside the watermark is voided.
        vm.prank(taker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        _fill(3, maker1, MAKER1_PK);
        // Nonce ABOVE the watermark stays fillable.
        vm.prank(taker);
        _fill(6, maker1, MAKER1_PK);
        // A NON-MAKER's cancelUpTo cannot void the maker's orders.
        vm.prank(taker);
        swap.cancelUpTo(1_000); // writes the taker's own space
        vm.prank(taker);
        _fill(7, maker1, MAKER1_PK); // maker's order still fills
        _assertTrue(swap.nonceUsed(maker1, 7), "maker's order settled despite the non-maker cancelUpTo");
    }

    /// Row 6a — expiry does NOT strand an UNUSED nonce: the expired fill
    /// reverts AND the nonce remains usable (the EVM revert rolls the nonce
    /// mutation back; a failed fill is not a consumption).
    function test_row6a_expiredOrderUnusedNonceRemainsUsable() public {
        uint256 expiry = block.timestamp + 100;
        SwapERC20.Order memory o = _order(9, expiry, maker1, taker);
        bytes memory sig = _sign(o, MAKER1_PK); // digest is timestamp-free
        vm.warp(expiry); // expiry > block.timestamp is false at expiry
        vm.prank(taker);
        vm.expectRevert(_revertString("EXPIRY_PASSED"));
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);
        // The failed fill did not strand the nonce: same nonce, fresh deadline.
        SwapERC20.Order memory o2 = _order(9, expiry + 10_000, maker1, taker);
        vm.prank(taker);
        swap.swap(o2.nonce, o2.expiry, 0, o2.signer, o2.sender, o2.affiliate, _sign(o2, MAKER1_PK));
        _assertTrue(swap.nonceUsed(maker1, 9), "nonce consumed by the successful re-fill");
    }

    /// Row 6b — no expiry-replay: a nonce that WAS consumed stays permanently
    /// invalid; expiry does not revive it (re-signing identical fields at the
    /// same nonce with a fresh deadline still reverts).
    function test_row6b_consumedNonceStaysInvalidAfterExpiry() public {
        vm.prank(taker);
        _fill(5, maker1, MAKER1_PK);
        vm.warp(block.timestamp + 100_000); // long past the filled order's expiry
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _order(5, expiry, maker1, taker);
        vm.prank(taker);
        vm.expectRevert(_revertString("NONCE_ALREADY_USED"));
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, _sign(o, MAKER1_PK));
    }

    /// Row 7 — cross-domain replay: the same signature against a different
    /// chainId fails (the EIP-712 domain axis, not the nonce map).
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
    function test_row8_senderSideCancelHasNoLane() public {
        uint256[] memory ns = new uint256[](1);
        ns[0] = 0;
        vm.prank(taker);
        swap.cancel(ns); // the taker's OWN space
        vm.prank(taker);
        _fill(0, maker1, MAKER1_PK); // the maker's order at the same nonce still fills
        _assertTrue(swap.nonceUsed(maker1, 0), "maker's order settled");
        _assertTrue(swap.nonceUsed(taker, 0), "the caller's own-space write persisted");
    }
}
