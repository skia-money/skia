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
}

/// USDT-class token: successful transferFrom moves balances but returns ZERO
/// returndata (a function without a `returns` clause compiles to an empty
/// returndata). This is the class the PRE-FIX strict typed interface could
/// never settle against (ABI decode revert on a successful transfer).
contract MockZeroReturnToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(uint256 amount) external {
        balanceOf[msg.sender] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    /// No `returns` clause — zero returndata on success (USDT-class wire).
    function transferFrom(address from, address to, uint256 amount) external {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= amount, "INSUFFICIENT_ALLOWANCE");
        if (allowed != type(uint256).max) {
            allowance[from][msg.sender] = allowed - amount;
        }
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }
}

/// Pathological token: transferFrom returns an explicit FALSE without
/// reverting and moves nothing — the class the wrapper must still fail
/// closed on (a naive success-only wrapper would accept the silent no-op and
/// burn the nonce on an order that moved nothing).
contract MockFalseReturnToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(uint256 amount) external {
        balanceOf[msg.sender] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true; // only transferFrom lies
    }

    function transferFrom(address, address, uint256) external returns (bool) {
        return false; // silent failure — never reverts, never moves
    }
}

/// Reverting token: transferFrom reverts with its own reason — proves the
/// wrapper masks it with the uniform per-site settlement reason (the
/// Solmate SafeTransferLib / OZ SafeERC20 posture).
contract MockRevertingToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(uint256 amount) external {
        balanceOf[msg.sender] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transferFrom(address, address, uint256) external pure {
        revert("TOKEN_SAYS_NO");
    }
}

/// F4 battery (2026-12-25 Morpho governance pre-rollout review — R1 token
/// hardening): the SafeERC20-style _callBool wrapper in _settle(). The
/// PRE-FIX strict typed interface (`IERC20.transferFrom(...) returns (bool)`
/// under require) reverted at ABI decode on tokens that return ZERO
/// returndata on success (USDT-class) — the deleted "testnet token set is
/// known-standard MockERC20s" comment admitted the assumption. The wrapper
/// (upstream v4's SafeTransferLib posture, no OpenZeppelin) accepts zero-
/// returndata success, still fails closed on explicit `false` and on
/// reverted calls (uniform per-site reason, inner reason masked — Solmate/
/// OZ posture), and keeps a code-existence guard so a codeless token address
/// fails closed exactly as the pre-fix typed call did. Every failed fill is
/// ATOMIC: the nonce burn rolls back with the rest of the state (E1 §1 — a
/// reverted fill never consumes the nonce).
///
/// Rows:
///   row1 — zero-return token settles END-TO-END (signer + fee legs on the
///          zero-return token at 1% protocolFee, sender leg on a standard
///          bool token): all three _settle() call sites in one row.
///   row2 — explicit-`false` token FAILS CLOSED (a naive success-only
///          wrapper would "settle" an order that moved nothing and burn the
///          nonce), nothing moves, nonce survives.
///   row3 — reverting token fails with the UNIFORM per-site reason (the
///          token's own reason is masked), nonce survives.
///   row4 — codeless token address fails closed (pre-fix typed-call parity:
///          the code guard, without which empty returndata from a dead
///          address would read as success), nonce survives.
///
/// HARNESS CALL-ORDERING CONTRACT (inherited from SwapERC20NonceSemantics
/// /SwapERC20SenderAuthorization): _sign() evaluates swap.hashOrder(o) — a
/// REAL external staticcall — so it MUST run before arming vm.prank /
/// vm.expectRevert. Every row: construct → precompute sig → prank →
/// expectRevert (armed rows) → execute.
/// Succeeds on its FIRST transferFrom call, then lies with an explicit
/// `false` — isolates the FEE leg (the second pull on signer.token when
/// protocolFee > 0) from the signer leg, proving the per-site reason
/// survives the audited primitive.
contract MockLiarAfterFirstToken {
    uint256 public calls;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(uint256 amount) external {
        balanceOf[msg.sender] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        calls += 1;
        if (calls == 1) {
            require(allowance[from][msg.sender] >= amount, "LIAR: allowance");
            if (allowance[from][msg.sender] != type(uint256).max) {
                allowance[from][msg.sender] = allowance[from][msg.sender] - amount;
            }
            balanceOf[from] -= amount;
            balanceOf[to] += amount;
            return true;
        }
        return false; // the fee leg lies
    }
}

contract SwapERC20TokenCompatibilityTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    SwapERC20 internal swap;
    MockZeroReturnToken internal zeroReturn; // USDT-class — the F4 subject
    MockFalseReturnToken internal falseReturn;
    MockRevertingToken internal reverting;
    MockLiarAfterFirstToken internal liar; // succeeds once, then lies (fee-leg trap)
    MockERC20 internal tokenB; // standard bool-returning token (taker leg)

    uint256 internal constant MAKER_PK = 0xA11CE;
    uint256 internal constant TAKER_PK = 0xC0FFEE;
    address internal maker;
    address internal taker;

    uint256 internal constant AMOUNT = 100e6; // zero-return token: 6 decimals (venue-realistic)
    uint256 internal constant B_AMOUNT = 100e18;
    uint256 internal constant FEE_BPS = 100; // 1% — exercises the FEE call site

    function setUp() public {
        swap = new SwapERC20(address(this)); // feeWallet = this battery (fee receipts observable)
        zeroReturn = new MockZeroReturnToken();
        falseReturn = new MockFalseReturnToken();
        reverting = new MockRevertingToken();
        liar = new MockLiarAfterFirstToken();
        tokenB = new MockERC20("Token B", "B", 18);
        maker = vm.addr(MAKER_PK);
        taker = vm.addr(TAKER_PK);
        vm.prank(maker);
        zeroReturn.mint(AMOUNT * 10); // headroom for the signer amount + fee
        vm.prank(maker);
        falseReturn.mint(AMOUNT);
        vm.prank(maker);
        reverting.mint(AMOUNT);
        vm.prank(maker);
        liar.mint(AMOUNT * 10);
        vm.prank(taker);
        tokenB.faucet();
        vm.prank(taker);
        falseReturn.mint(AMOUNT); // row5 needs the taker holding the false token
        // Standing approvals to the settlement contract (the exercised
        // surface): the maker approves every signer token, the taker the
        // sender token.
        vm.prank(maker);
        zeroReturn.approve(address(swap), type(uint256).max);
        vm.prank(maker);
        falseReturn.approve(address(swap), type(uint256).max);
        vm.prank(maker);
        reverting.approve(address(swap), type(uint256).max);
        vm.prank(taker);
        tokenB.approve(address(swap), type(uint256).max);
        vm.prank(taker);
        falseReturn.approve(address(swap), type(uint256).max); // row5
        vm.prank(maker);
        liar.approve(address(swap), type(uint256).max); // row6
    }

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    /// Permissionless order (sender.wallet = 0) — settled via swapAnySender
    /// from the taker, mirroring the desk-run shape.
    function _permissionlessOrder(
        uint256 nonce,
        address signerToken,
        uint256 signerAmount,
        uint256 protocolFee,
        address senderToken,
        uint256 senderAmount
    ) internal view returns (SwapERC20.Order memory o) {
        o = SwapERC20.Order({
            nonce: nonce,
            expiry: block.timestamp + 1_000,
            protocolFee: protocolFee,
            signer: SwapERC20.Signer({wallet: maker, token: signerToken, amount: signerAmount}),
            sender: SwapERC20.Sender({wallet: address(0), token: senderToken, amount: senderAmount}),
            affiliate: SwapERC20.Affiliate({wallet: address(0), token: address(0), amount: 0})
        });
    }

    /// Sign `o` with the maker key and return the wire bytes. MUST be called
    /// BEFORE arming vm.prank/vm.expectRevert (hashOrder is a real staticcall
    /// — see the harness call-ordering contract in the file header).
    function _sign(SwapERC20.Order memory o) internal returns (bytes memory sig) {
        bytes32 digest = swap.hashOrder(o);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(MAKER_PK, digest);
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

    /* ------------------------------------------------------------------ */
    /* F4 rows                                                             */
    /* ------------------------------------------------------------------ */

    /// Row 1 — zero-return (USDT-class) tokens settle END-TO-END: the signer
    /// leg AND the fee leg ride the zero-return token (1% protocolFee), the
    /// sender leg rides a standard bool-returning token — all three _settle()
    /// call sites exercised in one row. PRE-FIX this order was UNSETTLEABLE:
    /// the first typed transferFrom reverted at ABI decode on the empty
    /// returndata of a SUCCESSFUL transfer.
    /// [POSITIVE CONTROL] the F4 happy path.
    function test_row1_zeroReturnTokensSettleEndToEnd() public {
        uint256 feeAmount = (AMOUNT * FEE_BPS) / 10_000; // 1% of AMOUNT
        SwapERC20.Order memory o = _permissionlessOrder(
            41, address(zeroReturn), AMOUNT, FEE_BPS, address(tokenB), B_AMOUNT
        );
        bytes memory sig = _sign(o); // precompute BEFORE arming

        uint256 makerZRBefore = zeroReturn.balanceOf(maker);
        uint256 takerBBefore = tokenB.balanceOf(taker);
        uint256 makerBBefore = tokenB.balanceOf(maker);

        vm.prank(taker);
        swap.swapAnySender(o.nonce, o.expiry, o.protocolFee, o.signer, o.sender, o.affiliate, sig);

        // SIGNER site (zero-return): the taker received the full signer amount.
        _assertEq(zeroReturn.balanceOf(taker), AMOUNT, "row1: taker received signer.token in full (zero-return leg)");
        // FEE site (zero-return): feeWallet received exactly feeAmount on top.
        _assertEq(zeroReturn.balanceOf(address(this)), feeAmount, "row1: feeWallet received the 1% fee (zero-return leg)");
        // SENDER site (bool-return): the taker leg moved exactly.
        _assertEq(tokenB.balanceOf(maker), makerBBefore + B_AMOUNT, "row1: maker received sender.token");
        _assertEq(tokenB.balanceOf(taker), takerBBefore - B_AMOUNT, "row1: taker paid sender.token");
        _assertEq(zeroReturn.balanceOf(maker), makerZRBefore - AMOUNT - feeAmount, "row1: maker paid signer.amount + fee exactly once");
        _assertTrue(swap.nonceUsed(maker, 41), "row1: nonce consumed under the maker key");
    }

    /// Row 2 — explicit `false` (no revert) FAILS CLOSED: the wrapper still
    /// decodes the returndata; a naive success-only wrapper would have
    /// "settled" an order that moved nothing and burned the nonce.
    /// [NEGATIVE CONTROL] SIGNER_TRANSFER_FAILED; atomic rollback.
    function test_row2_falseReturnTokenFailsClosed() public {
        SwapERC20.Order memory o = _permissionlessOrder(
            42, address(falseReturn), AMOUNT, 0, address(tokenB), B_AMOUNT
        );
        bytes memory sig = _sign(o); // precompute BEFORE arming

        uint256 makerFalseBefore = falseReturn.balanceOf(maker);
        uint256 takerBBefore = tokenB.balanceOf(taker);

        vm.prank(taker);
        vm.expectRevert(_revertString("SIGNER_TRANSFER_FAILED"));
        swap.swapAnySender(o.nonce, o.expiry, o.protocolFee, o.signer, o.sender, o.affiliate, sig);

        _assertTrue(!swap.nonceUsed(maker, 42), "row2: failed fill never consumes the nonce (E1)");
        _assertEq(falseReturn.balanceOf(maker), makerFalseBefore, "row2: maker's token untouched");
        _assertEq(tokenB.balanceOf(taker), takerBBefore, "row2: taker's token untouched");
        _assertEq(falseReturn.allowance(maker, address(swap)), type(uint256).max, "row2: allowance untouched (nothing pulled)");
    }

    /// Row 3 — a REVERTING token fails with the uniform per-site reason: the
    /// token's own revert reason ("TOKEN_SAYS_NO") is masked — the Solmate
    /// SafeTransferLib / OZ SafeERC20 posture (uniform, no reason leakage).
    /// [NEGATIVE CONTROL] SIGNER_TRANSFER_FAILED; atomic rollback.
    function test_row3_revertingTokenFailsWithUniformReason() public {
        SwapERC20.Order memory o = _permissionlessOrder(
            43, address(reverting), AMOUNT, 0, address(tokenB), B_AMOUNT
        );
        bytes memory sig = _sign(o); // precompute BEFORE arming

        vm.prank(taker);
        vm.expectRevert(_revertString("SIGNER_TRANSFER_FAILED"));
        swap.swapAnySender(o.nonce, o.expiry, o.protocolFee, o.signer, o.sender, o.affiliate, sig);

        _assertTrue(!swap.nonceUsed(maker, 43), "row3: failed fill never consumes the nonce (E1)");
        _assertEq(reverting.balanceOf(maker), AMOUNT, "row3: maker's token untouched");
    }

    /// Row 4 — a CODELESS token address (non-zero, no code — a misconfigured
    /// venue entry) fails closed via the code-existence guard. PRE-FIX
    /// parity: a typed call to a codeless address failed at ABI decode;
    /// without the guard, the wrapper would read empty returndata from the
    /// dead address as SUCCESS and "settle" an order that moved nothing.
    /// [NEGATIVE CONTROL] SIGNER_TRANSFER_FAILED; atomic rollback.
    function test_row4_codelessTokenFailsClosed() public {
        address codeless = address(uint160(0xDEAD1));
        SwapERC20.Order memory o = _permissionlessOrder(
            44, codeless, AMOUNT, 0, address(tokenB), B_AMOUNT
        );
        bytes memory sig = _sign(o); // precompute BEFORE arming

        vm.prank(taker);
        vm.expectRevert(_revertString("SIGNER_TRANSFER_FAILED"));
        swap.swapAnySender(o.nonce, o.expiry, o.protocolFee, o.signer, o.sender, o.affiliate, sig);

        _assertTrue(!swap.nonceUsed(maker, 44), "row4: failed fill never consumes the nonce (E1)");
    }

    /// Row 5 — explicit `false` on the SENDER leg (the taker's paying leg):
    /// the per-site reason is what the relayer error taxonomy maps
    /// (chain/aa-revert.ts → INSUFFICIENT_BALANCE, non-retryable); the
    /// maker's signer token is untouched because the revert rolls back.
    /// [NEGATIVE CONTROL] SENDER_TRANSFER_FAILED; atomic rollback.
    function test_row5_falseSenderLegFailsClosed() public {
        SwapERC20.Order memory o = _permissionlessOrder(
            45, address(zeroReturn), AMOUNT, 0, address(falseReturn), B_AMOUNT
        );
        bytes memory sig = _sign(o); // precompute BEFORE arming

        uint256 makerZRBefore = zeroReturn.balanceOf(maker);
        uint256 takerFalseBefore = falseReturn.balanceOf(taker);

        vm.prank(taker);
        vm.expectRevert(_revertString("SENDER_TRANSFER_FAILED"));
        swap.swapAnySender(o.nonce, o.expiry, o.protocolFee, o.signer, o.sender, o.affiliate, sig);

        _assertTrue(!swap.nonceUsed(maker, 45), "row5: failed fill never consumes the nonce (E1)");
        _assertEq(zeroReturn.balanceOf(maker), makerZRBefore, "row5: maker's signer token untouched (rolled back)");
        _assertEq(falseReturn.balanceOf(taker), takerFalseBefore, "row5: taker's token untouched");
    }

    /// Row 6 — explicit `false` on the FEE leg: the signer leg succeeds
    /// (call 1), the fee pull lies (call 2) → the uniform per-site reason
    /// FEE_TRANSFER_FAILED (maps to RELAYER_INVENTORY, retryable). The first
    /// leg's mutation rolls back with the revert — balances whole, nonce
    /// unburned.
    /// [NEGATIVE CONTROL] FEE_TRANSFER_FAILED; atomic rollback.
    function test_row6_falseFeeLegFailsClosed() public {
        uint256 feeAmount = (AMOUNT * FEE_BPS) / 10_000;
        SwapERC20.Order memory o = _permissionlessOrder(
            46, address(liar), AMOUNT, FEE_BPS, address(tokenB), B_AMOUNT
        );
        bytes memory sig = _sign(o); // precompute BEFORE arming

        uint256 makerLiarBefore = liar.balanceOf(maker);
        uint256 takerBBefore = tokenB.balanceOf(taker);

        vm.prank(taker);
        vm.expectRevert(_revertString("FEE_TRANSFER_FAILED"));
        swap.swapAnySender(o.nonce, o.expiry, o.protocolFee, o.signer, o.sender, o.affiliate, sig);

        _assertTrue(!swap.nonceUsed(maker, 46), "row6: failed fill never consumes the nonce (E1)");
        _assertEq(liar.balanceOf(maker), makerLiarBefore, "row6: signer-leg mutation rolled back");
        _assertEq(liar.balanceOf(address(this)), 0, "row6: feeWallet received nothing");
        _assertEq(tokenB.balanceOf(taker), takerBBefore, "row6: taker untouched");
    }
}
