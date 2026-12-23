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
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function toString(uint256 value) external returns (string memory);
    function deal(address to, uint256 balance) external;
}

/// SPSEC battery (2026-12-18 private security disclosure — Delynith Security):
/// Finding 1 (CRITICAL, sender-authorization keying) + Finding 3b (payable
/// entry points with no ETH extraction path). Fixed before the first mainnet
/// broadcast; this battery is the regression floor.
///
/// F1 — the PRE-FIX bug, reconstructed: `swap()` read
///   `authorizedSender[signer.wallet][msg.sender]`
/// while `authorizeSender(account, bool)` writes the sender-keyed row
///   `authorizedSender[msg.sender][account]`.
/// The two keys never met, so (a) the delegation lane was dead code, and (b)
/// an attacker M could self-authorize under the SIGNER key (M calls
/// authorizeSender(M, true) → authorizedSender[M][M] = true), then present a
/// SELF-SIGNED order with signer.wallet = M and sender.wallet = victim: the
/// pre-fix check passed (authorizedSender[M][M]) and _settle pulled
/// sender.token from the VICTIM's standing approval to this contract. The
/// post-fix check is keyed to the party whose approval is exercised:
///   `authorizedSender[sender.wallet][msg.sender]`
/// (upstream SwapERC20 v4's senderAuthorized[sender][taker] shape — the
/// vulnerable keying was Skia's own rewrite slip, not an upstream trait).
///
/// F3b — swap()/swapAnySender() were `payable` while the contract has no
/// receive()/fallback() and no native-extraction path: attached ETH was
/// permanently stranded. Both entry points are non-payable now; the ETH rows
/// prove attempts to attach value fail and strand nothing.
///
/// HARNESS CALL-ORDERING CONTRACT (inherited from SwapERC20NonceSemantics.t.sol):
/// _sign() evaluates swap.hashOrder(o) — a REAL external staticcall, so it
/// MUST run before arming vm.prank/vm.expectRevert. Every row: construct →
/// precompute sig → prank → expectRevert (armed rows) → execute.
contract SwapERC20SenderAuthorizationTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    SwapERC20 internal swap;
    MockERC20 internal tokenA; // the maker side's token (signer.token)
    MockERC20 internal tokenB; // the taker side's token (sender.token)

    uint256 internal constant MAKER_PK = 0xA11CE;
    uint256 internal constant ATTACKER_PK = 0xBADA55;
    uint256 internal constant SENDER_PK = 0x53EDA1;
    uint256 internal constant SENDER2_PK = 0x53EDA2;
    uint256 internal constant TAKER_PK = 0xC0FFEE;
    address internal maker;
    address internal attacker;
    address internal senderWallet;
    address internal sender2;
    address internal taker;

    uint256 internal constant AMOUNT = 100e18;
    uint256 internal constant FAUCET = 1_000_000e18; // MockERC20.faucet() = FAUCET_AMOUNT * 10**decimals

    function setUp() public {
        swap = new SwapERC20(address(this));
        tokenA = new MockERC20("Token A", "A", 18);
        tokenB = new MockERC20("Token B", "B", 18);
        maker = vm.addr(MAKER_PK);
        attacker = vm.addr(ATTACKER_PK);
        senderWallet = vm.addr(SENDER_PK);
        sender2 = vm.addr(SENDER2_PK);
        taker = vm.addr(TAKER_PK);
        vm.prank(maker);
        tokenA.faucet();
        vm.prank(senderWallet);
        tokenB.faucet();
        vm.prank(sender2);
        tokenB.faucet();
        vm.prank(taker);
        tokenB.faucet(); // the permissionless taker pays sender.token on swapAnySender
        vm.prank(maker);
        tokenA.approve(address(swap), type(uint256).max);
        // The VICTIM'S STANDING APPROVAL is the exploited surface in F1 —
        // present in the fixture from the start so the attack rows prove the
        // drain is closed against a fully armed victim.
        vm.prank(senderWallet);
        tokenB.approve(address(swap), type(uint256).max);
        vm.prank(sender2);
        tokenB.approve(address(swap), type(uint256).max);
        vm.prank(taker);
        tokenB.approve(address(swap), type(uint256).max);
    }

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    function _order(uint256 nonce, uint256 expiry, address makerWallet, address boundSender)
        internal
        view
        returns (SwapERC20.Order memory o)
    {
        o = SwapERC20.Order({
            nonce: nonce,
            expiry: expiry,
            protocolFee: 0,
            signer: SwapERC20.Signer({wallet: makerWallet, token: address(tokenA), amount: AMOUNT}),
            sender: SwapERC20.Sender({wallet: boundSender, token: address(tokenB), amount: AMOUNT}),
            affiliate: SwapERC20.Affiliate({wallet: address(0), token: address(0), amount: 0})
        });
    }

    /// Sign `o` with `pk` and return the wire bytes. MUST be called BEFORE
    /// arming vm.prank/vm.expectRevert (hashOrder is a real staticcall — see
    /// the harness call-ordering contract in the file header).
    function _sign(SwapERC20.Order memory o, uint256 pk) internal returns (bytes memory sig) {
        bytes32 digest = swap.hashOrder(o);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        sig = abi.encodePacked(r, s, v); // r || s || v (AirSwap wire convention)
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

    /// The F1 attack order: signer = attacker (self-signed), sender = victim.
    function _attackOrder(uint256 nonce, uint256 expiry)
        internal
        view
        returns (SwapERC20.Order memory o)
    {
        o = SwapERC20.Order({
            nonce: nonce,
            expiry: expiry,
            protocolFee: 0,
            signer: SwapERC20.Signer({wallet: attacker, token: address(tokenA), amount: 1}), // tokenA dust the attacker "gives"
            sender: SwapERC20.Sender({wallet: senderWallet, token: address(tokenB), amount: AMOUNT}), // pulled from the victim
            affiliate: SwapERC20.Affiliate({wallet: address(0), token: address(0), amount: 0})
        });
    }

    /* ------------------------------------------------------------------ */
    /* F1 rows                                                             */
    /* ------------------------------------------------------------------ */

    /// Row 1 — THE DISCLOSED ATTACK, reconstructed and closed. The attacker
    /// self-authorizes under the sender-keyed write (authorizedSender[M][M]),
    /// presents a self-signed order with signer.wallet = M / sender.wallet =
    /// victim. PRE-FIX this passed (the read was keyed to signer.wallet) and
    /// drained the victim's standing approval. POST-FIX: UNAUTHORIZED, the
    /// victim's balances are untouched, the victim's approval is untouched,
    /// and the nonce is not consumed.
    /// [NEGATIVE CONTROL] UNAUTHORIZED (the authorization axis, not signature
    /// noise — the signature is genuinely valid: self-signed by the attacker).
    /// [POSITIVE PAIRING] row 2 proves the SAME settlement shape succeeds
    /// when the SENDER authorizes the taker.
    function test_row1_selfAuthorizationDrainIsClosed() public {
        // attacker self-authorizes (the exact disclosed exploit primitive)
        vm.prank(attacker);
        swap.authorizeSender(attacker, true);
        _assertTrue(swap.authorizedSender(attacker, attacker), "attacker row written (sender-keyed)");

        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _attackOrder(7, expiry);
        bytes memory sig = _sign(o, ATTACKER_PK); // precompute BEFORE arming

        uint256 victimBefore = tokenB.balanceOf(senderWallet);
        uint256 attackerABefore = tokenA.balanceOf(attacker);

        vm.prank(attacker);
        vm.expectRevert(_revertString("UNAUTHORIZED"));
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);

        _assertEq(tokenB.balanceOf(senderWallet), victimBefore, "row1: victim's sender-token untouched");
        _assertEq(tokenA.balanceOf(attacker), attackerABefore, "row1: attacker received nothing");
        _assertEq(tokenB.allowance(senderWallet, address(swap)), type(uint256).max, "row1: victim's standing approval intact");
        _assertTrue(!swap.nonceUsed(maker, 7), "row1: nothing consumed under the maker key");
        _assertTrue(!swap.nonceUsed(attacker, 7), "row1: nothing consumed under the attacker key");
    }

    /// Row 2 — the legit delegation lane WORKS after the re-key: the SENDER
    /// grants the taker, and the taker settles the sender-bound order
    /// end-to-end (tokens move exactly; the maker pays once).
    /// [POSITIVE CONTROL] full happy path with a third-party taker.
    function test_row2_senderGrantEnablesSettlement() public {
        vm.prank(senderWallet);
        swap.authorizeSender(taker, true); // sender-keyed grant: authorizedSender[sender][taker]

        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _order(11, expiry, maker, senderWallet);
        bytes memory sig = _sign(o, MAKER_PK); // precompute BEFORE arming

        vm.prank(taker);
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);

        // sender-bound settlement lands AT sender.wallet (the submitter is
        // only the messenger): sender receives signer.token, the maker
        // receives sender.token, both sides pay exactly once.
        _assertEq(tokenA.balanceOf(senderWallet), AMOUNT, "row2: sender received signer.token");
        _assertEq(tokenB.balanceOf(maker), AMOUNT, "row2: maker received sender.token");
        _assertEq(tokenA.balanceOf(maker), FAUCET - AMOUNT, "row2: maker paid exactly once");
        _assertEq(tokenB.balanceOf(senderWallet), FAUCET - AMOUNT, "row2: sender paid exactly once");
        _assertTrue(swap.nonceUsed(maker, 11), "row2: nonce burned under the maker key");
    }

    /// Row 3 — revocation: after authorizeSender(taker, false), the same
    /// taker can no longer settle fresh sender-bound orders.
    /// [NEGATIVE CONTROL] UNAUTHORIZED (the grant axis — signature valid).
    function test_row3_senderRevocationBlocksSettlement() public {
        vm.startPrank(senderWallet);
        swap.authorizeSender(taker, true);
        swap.authorizeSender(taker, false); // revoke
        vm.stopPrank();

        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _order(12, expiry, maker, senderWallet);
        bytes memory sig = _sign(o, MAKER_PK); // precompute BEFORE arming

        vm.prank(taker);
        vm.expectRevert(_revertString("UNAUTHORIZED"));
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);
        _assertTrue(!swap.nonceUsed(maker, 12), "row3: revoked row consumed nothing");
    }

    /// Row 4 — the bound sender itself always settles its own order (the
    /// `msg.sender == sender.wallet` leg is untouched by the re-key).
    /// [POSITIVE CONTROL] the no-grant happy path.
    function test_row4_boundSenderStillSettles() public {
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _order(13, expiry, maker, senderWallet);
        bytes memory sig = _sign(o, MAKER_PK); // precompute BEFORE arming

        vm.prank(senderWallet);
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);

        _assertEq(tokenA.balanceOf(senderWallet), AMOUNT, "row4: sender received signer.token");
        _assertTrue(swap.nonceUsed(maker, 13), "row4: nonce consumed");
    }

    /// Row 5 [F1 precision] — grants do NOT cross keys: the MAKER authorizes
    /// a caller (an authorizedSender row keyed under the maker's wallet), but
    /// that grant says nothing about OTHER senders' wallets — a caller can
    /// only settle orders whose sender.wallet granted them. The pre-fix code
    /// made the maker's grant effective against ANY order the maker signed
    /// regardless of which sender was drained; the post-fix keying ties the
    /// grant to the sender wallet that actually pays.
    /// [NEGATIVE CONTROL] UNAUTHORIZED.
    function test_row5_makerGrantDoesNotAuthorizeOtherSenders() public {
        // The maker grants the taker — this row lives under authorizedSender[maker][taker].
        vm.prank(maker);
        swap.authorizeSender(taker, true);

        // Order binds sender2 as the paying sender (NOT the grantor).
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _order(14, expiry, maker, sender2);
        bytes memory sig = _sign(o, MAKER_PK); // precompute BEFORE arming

        vm.prank(taker);
        vm.expectRevert(_revertString("UNAUTHORIZED"));
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);

        // Control: the SAME taker settles an order bound to the GRANTOR-free
        // path only when the actual sender granted them (row 2 covers the
        // positive leg); here the sender2 order stays unfilled.
        _assertTrue(!swap.nonceUsed(maker, 14), "row5: nothing consumed");
        _assertEq(tokenB.balanceOf(sender2), FAUCET, "row5: sender2 untouched");
    }

    /* ------------------------------------------------------------------ */
    /* F3b rows — no native-value lane                                     */
    /* ------------------------------------------------------------------ */

    /// Row 6 — swap() rejects attached ETH (F3b): the entry point is
    /// non-payable and the contract has no receive()/fallback(), so a
    /// value-carrying settlement attempt fails and strands NOTHING. The same
    /// order then settles normally without value (the failed attempt consumed
    /// no state).
    /// [NEGATIVE + POSITIVE, effect-paired].
    function test_row6_swapRejectsAttachedETH() public {
        vm.deal(taker, 1 ether);
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _order(15, expiry, maker, senderWallet);
        bytes memory sig = _sign(o, MAKER_PK); // precompute BEFORE arming

        // Low-level call: the callee's dispatcher rejects msg.value != 0 for
        // a non-payable selector — asserted via success flag (version-robust;
        // no compiler-emitted caller-side message to depend on).
        bytes memory cd = abi.encodeWithSignature(
            "swap(uint256,uint256,uint256,(address,address,uint256),(address,address,uint256),(address,address,uint256),bytes)",
            o.nonce,
            o.expiry,
            uint256(0),
            o.signer,
            o.sender,
            o.affiliate,
            sig
        );
        vm.prank(taker);
        (bool ok, ) = address(swap).call{value: 1 wei}(cd);
        _assertTrue(!ok, "row6: value-carrying swap must fail");
        _assertEq(address(swap).balance, 0, "row6: no ETH stranded");
        _assertTrue(!swap.nonceUsed(maker, 15), "row6: failed attempt consumed nothing");

        // The same order settles normally WITHOUT value.
        vm.prank(senderWallet);
        swap.swap(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);
        _assertTrue(swap.nonceUsed(maker, 15), "row6: order fills cleanly after the failed value attempt");
    }

    /// Row 7 — swapAnySender() rejects attached ETH (F3b) and the
    /// permissionless lane still settles without value.
    /// [NEGATIVE + POSITIVE, effect-paired].
    function test_row7_swapAnySenderRejectsAttachedETH() public {
        vm.deal(taker, 1 ether);
        uint256 expiry = block.timestamp + 1_000;
        SwapERC20.Order memory o = _order(16, expiry, maker, address(0)); // permissionless
        bytes memory sig = _sign(o, MAKER_PK); // precompute BEFORE arming

        bytes memory cd = abi.encodeWithSignature(
            "swapAnySender(uint256,uint256,uint256,(address,address,uint256),(address,address,uint256),(address,address,uint256),bytes)",
            o.nonce,
            o.expiry,
            uint256(0),
            o.signer,
            o.sender,
            o.affiliate,
            sig
        );
        vm.prank(taker);
        (bool ok, ) = address(swap).call{value: 1 wei}(cd);
        _assertTrue(!ok, "row7: value-carrying swapAnySender must fail");
        _assertEq(address(swap).balance, 0, "row7: no ETH stranded");
        _assertTrue(!swap.nonceUsed(maker, 16), "row7: failed attempt consumed nothing");

        vm.prank(taker);
        swap.swapAnySender(o.nonce, o.expiry, 0, o.signer, o.sender, o.affiliate, sig);
        _assertTrue(swap.nonceUsed(maker, 16), "row7: permissionless order fills without value");
        _assertEq(tokenA.balanceOf(taker), AMOUNT, "row7: taker received signer.token");
        _assertEq(tokenB.balanceOf(maker), AMOUNT, "row7: maker received sender.token");
    }

    /// Row 8 — direct ETH transfers to the contract have no landing pad
    /// (no receive, no fallback): a plain transfer reverts and nothing is
    /// stranded. Completes the F3b "no ETH can enter" proof (rows 6/7 cover
    /// the calldata-carrying paths).
    function test_row8_noNativeLandingPad() public {
        vm.deal(taker, 1 ether);
        uint256 before = address(swap).balance;

        vm.prank(taker);
        (bool ok, ) = address(swap).call{value: 1 wei}("");
        _assertTrue(!ok, "row8: bare call with value must fail (no receive/fallback)");

        vm.prank(taker);
        (bool ok2, ) = address(swap).call("");
        _assertTrue(!ok2, "row8: bare call without calldata must fail (no fallback)");

        _assertEq(address(swap).balance, before, "row8: balance unchanged - nothing stranded");
    }
}
