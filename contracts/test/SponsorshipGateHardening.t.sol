// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

import {SkiaAccount} from "../src/account/SkiaAccount.sol";
import {SkiaAccountFactory} from "../src/account/SkiaAccountFactory.sol";
import {SkiaDefaultPolicy} from "../src/account/SkiaDefaultPolicy.sol";
import {SkiaPaymaster} from "../src/account/SkiaPaymaster.sol";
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
    function expectRevert(bytes calldata revertData) external;
    function warp(uint256 timestamp) external;
    function deal(address to, uint256 balance) external;
    function toString(uint256 value) external returns (string memory);
}

/// SPSEC battery (2026-12-18 private security disclosure — Delynith Security):
/// Finding 2 (HIGH, paymaster stake lifecycle unrecoverable) + Finding 3
/// (HIGH, sponsorship gate: unconditional 0-value self-management lane,
/// value-blind settlement/approval lanes, OOB-panic batch fallback). Fixed
/// before the first mainnet broadcast; this battery is the regression floor.
///
/// F2 — the trimmed IEntryPoint subset omitted `unlockStake()` /
/// `withdrawStake(address payable)` (both upstream v0.7 IStakeManager
/// signatures) and SkiaPaymaster had no passthrough: a staked paymaster
/// could never exit the EntryPoint. The rows exercise the FULL lifecycle
/// addStake → unlockStake → withdrawStake through the real interface and
/// prove the EP-side calls are msg.sender-scoped to the PAYMASTER (the
/// passthrough), then pin the onlyOwner gate on both new functions.
///
/// F3 — SkiaDefaultPolicy lane 3 was an UNCONDITIONAL pass for any 0-value
/// call to userOp.sender itself. Exploits closed here, row by row:
///   - sponsored self-approve: execute(self, 0, approve(drainer, max))
///     armed a drainer against tokens held by the ACCOUNT itself (the pay-
///     master paid for the arming);
///   - fake-account gas pump: an attacker-deployed lookalike "account"
///     (which validates any signature) got arbitrary self-execution
///     sponsored;
///   - settlement/approval lanes ignored attached value;
///   - executeBatch with a mismatched non-empty values[] panicked OOB
///     (values[i]) instead of refusing the op.
/// The narrowing: lane 3 = VERIFIED factory-created SkiaAccount (the
/// unfakeable createdAccount registry — only the factory writes it, and the
/// CREATE2 derivation pins the factory as the only possible deployer at a
/// factory-derived address) × the FIVE owner-lane session-policy selectors.
contract SponsorshipGateHardeningTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    /* ------------------------------------------------------------------ */
    /* Fixture                                                             */
    /* ------------------------------------------------------------------ */

    SkiaDefaultPolicy internal policy;
    SkiaAccountFactory internal accountFactory;
    address internal settlement; // codeless — the policy never executes settlement
    address internal tokenAddr; // codeless — approve-lane rows only inspect calldata
    address internal verifiedAccount; // created via the factory (registry row present)
    SkiaAccount internal foreignAccount; // deployed DIRECTLY (no registry row)
    address internal ownerA;
    address internal sessionKey;

    address internal constant EP = address(uint160(0xE9C0DE)); // dummy EP for SkiaAccount/factory ctors
    address internal constant RELAYER = address(uint160(0x2E1A));
    address internal constant DRAINER = address(uint160(0xD02A1));

    bytes4 internal constant SELECTOR_EXECUTE = bytes4(keccak256("execute(address,uint256,bytes)"));
    bytes4 internal constant SELECTOR_EXECUTE_BATCH = bytes4(keccak256("executeBatch(address[],uint256[],bytes[])"));
    bytes4 internal constant SELECTOR_APPROVE = bytes4(keccak256("approve(address,uint256)"));
    bytes4 internal constant SEL_SET_SESSION_POLICY =
        bytes4(keccak256("setSessionPolicy(address,uint48,uint128,address[],bytes4[])"));
    bytes4 internal constant SEL_REVOKE_SESSION_KEY = bytes4(keccak256("revokeSessionKey(address)"));
    bytes4 internal constant SEL_SET_DEFAULT_SESSION_MAKER = bytes4(keccak256("setDefaultSessionMaker(address)"));
    bytes4 internal constant SEL_SET_SESSION_MAKERS = bytes4(keccak256("setSessionMakers(address,address[],bool)"));
    bytes4 internal constant SEL_SET_SESSION_TOKEN_CAPS =
        bytes4(keccak256("setSessionTokenCaps(address,address[],uint128[])"));

    function setUp() public {
        ownerA = vm.addr(0xDAD0);
        sessionKey = address(uint160(0x5E55107));
        settlement = address(uint160(0x5501));
        tokenAddr = address(uint160(0xA17CE0));
        accountFactory = new SkiaAccountFactory(IEntryPoint(EP), RELAYER);
        verifiedAccount = address(accountFactory.createAccount(ownerA, 0)); // writes the registry row
        foreignAccount = new SkiaAccount(IEntryPoint(EP), ownerA, RELAYER); // NOT factory-created
        policy = new SkiaDefaultPolicy(settlement, address(accountFactory));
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

    /// execute(dest, value, inner) calldata.
    function _executeCall(address dest, uint256 value, bytes memory inner)
        internal
        pure
        returns (bytes memory)
    {
        return abi.encodePacked(SELECTOR_EXECUTE, abi.encode(dest, value, inner));
    }

    /// executeBatch(dests, values, datas) calldata.
    function _batchCall(address[] memory dests, uint256[] memory values, bytes[] memory datas)
        internal
        pure
        returns (bytes memory)
    {
        return abi.encodePacked(SELECTOR_EXECUTE_BATCH, abi.encode(dests, values, datas));
    }

    /// A userOp whose sender is `from`, carrying `callData` (no initCode).
    function _op(address from, bytes memory callData)
        internal
        pure
        returns (PackedUserOperation memory op)
    {
        op.sender = from;
        op.nonce = 0;
        op.callData = callData;
        op.initCode = "";
        op.signature = new bytes(65); // never inspected by the policy
    }

    /// Plausible (owner-shaped) calldata for each of the five session-policy
    /// owner-lane functions — the policy gates on the SELECTOR, but the rows
    /// carry faithful arguments so a future shape-aware gate cannot be
    /// fooled by this battery.
    function _innerSetSessionPolicy() internal view returns (bytes memory) {
        address[] memory targets = new address[](1);
        targets[0] = settlement;
        bytes4[] memory selectors = new bytes4[](1);
        selectors[0] = SELECTOR_APPROVE;
        return abi.encodeWithSelector(
            SEL_SET_SESSION_POLICY, sessionKey, uint48(block.timestamp + 10_000), uint128(0), targets, selectors
        );
    }

    function _innerRevokeSessionKey() internal view returns (bytes memory) {
        return abi.encodeWithSelector(SEL_REVOKE_SESSION_KEY, sessionKey);
    }

    function _innerSetDefaultSessionMaker() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(SEL_SET_DEFAULT_SESSION_MAKER, RELAYER);
    }

    function _innerSetSessionMakers() internal view returns (bytes memory) {
        address[] memory makers = new address[](1);
        makers[0] = RELAYER;
        return abi.encodeWithSelector(SEL_SET_SESSION_MAKERS, sessionKey, makers, true);
    }

    function _innerSetSessionTokenCaps() internal view returns (bytes memory) {
        address[] memory tokens = new address[](1);
        tokens[0] = tokenAddr;
        uint128[] memory caps = new uint128[](1);
        caps[0] = 100e18;
        return abi.encodeWithSelector(SEL_SET_SESSION_TOKEN_CAPS, sessionKey, tokens, caps);
    }

    function _innerApprove(address spender, uint256 amount) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(SELECTOR_APPROVE, spender, amount);
    }

    /// The auto-generated public-mapping getter for a struct returns a TUPLE
    /// (not a struct) — destructured here once for all stake assertions.
    function _stakeOf(MockEntryPoint ep, address who)
        internal
        view
        returns (uint256 stake, uint48 withdrawTime, bool unlocked)
    {
        (stake, , withdrawTime, unlocked) = ep.stakes(who);
    }

    /* ------------------------------------------------------------------ */
    /* F3 rows — the sponsorship gate                                      */
    /* ------------------------------------------------------------------ */

    /// Row 1 — THE DISCLOSED EXPLOIT: a sponsored self-approve. PRE-FIX the
    /// unconditional lane-3 pass made execute(self, 0, approve(drainer, max))
    /// sponsorable — the account's own holdings could be armed against it ON
    /// SKIA'S GAS. POST-FIX: refused (approve is not on the lane-3 selector
    /// allowlist). [NEGATIVE CONTROL] the refusal reason is the allowlist,
    /// proven by row 3 (legit session-policy selectors on the SAME account
    /// pass).
    function test_row1_sponsoredSelfApproveRefused() public view {
        bytes memory inner = _innerApprove(DRAINER, type(uint256).max);
        bytes memory cd = _executeCall(verifiedAccount, 0, inner);
        PackedUserOperation memory op = _op(verifiedAccount, cd);
        _assertTrue(!policy.isSponsorable(op), "row1: self-approve must NOT be sponsorable");
    }

    /// Row 2 — arbitrary self-execution is refused on a verified account
    /// (the allowlist is exhaustive, not a default-permit).
    function test_row2_sponsoredSelfArbitraryCallRefused() public view {
        // transfer-shaped self-call
        bytes memory transfer = abi.encodeWithSelector(
            bytes4(keccak256("transfer(address,uint256)")), DRAINER, uint256(1)
        );
        PackedUserOperation memory opA =
            _op(verifiedAccount, _executeCall(verifiedAccount, 0, transfer));
        _assertTrue(!policy.isSponsorable(opA), "row2: self-transfer refused");

        // an unknown/garbage self-call
        bytes memory weird = abi.encodePacked(bytes4(0xDEADBEEF), "whatever");
        PackedUserOperation memory opB =
            _op(verifiedAccount, _executeCall(verifiedAccount, 0, weird));
        _assertTrue(!policy.isSponsorable(opB), "row2: unknown self-selector refused");

        // a self-call with an empty payload
        PackedUserOperation memory opC = _op(verifiedAccount, _executeCall(verifiedAccount, 0, ""));
        _assertTrue(!policy.isSponsorable(opC), "row2: empty self-call refused");
    }

    /// Row 3 — the five owner-lane session-policy selectors ARE sponsored on
    /// a verified factory-created account (the legit lane survives the
    /// narrowing; the account's own onlyOwner gates remain beneath).
    /// [POSITIVE CONTROL] for rows 1/2/4.
    function test_row3_sessionPolicySelectorsSponsoredOnVerifiedAccount() public view {
        PackedUserOperation memory opA =
            _op(verifiedAccount, _executeCall(verifiedAccount, 0, _innerSetSessionPolicy()));
        _assertTrue(policy.isSponsorable(opA), "row3: setSessionPolicy sponsored");

        PackedUserOperation memory opB =
            _op(verifiedAccount, _executeCall(verifiedAccount, 0, _innerRevokeSessionKey()));
        _assertTrue(policy.isSponsorable(opB), "row3: revokeSessionKey sponsored");

        PackedUserOperation memory opC =
            _op(verifiedAccount, _executeCall(verifiedAccount, 0, _innerSetDefaultSessionMaker()));
        _assertTrue(policy.isSponsorable(opC), "row3: setDefaultSessionMaker sponsored");

        PackedUserOperation memory opD =
            _op(verifiedAccount, _executeCall(verifiedAccount, 0, _innerSetSessionMakers()));
        _assertTrue(policy.isSponsorable(opD), "row3: setSessionMakers sponsored");

        PackedUserOperation memory opE =
            _op(verifiedAccount, _executeCall(verifiedAccount, 0, _innerSetSessionTokenCaps()));
        _assertTrue(policy.isSponsorable(opE), "row3: setSessionTokenCaps sponsored");
    }

    /// Row 4 — THE FAKE-ACCOUNT PUMP, closed: the SAME legit session-policy
    /// op from a NON-factory account is refused. An attacker lookalike
    /// "account" (or any directly-deployed contract) gets NO sponsored
    /// self-management — the createdAccount registry is written only by the
    /// factory, and no foreign contract can fake a row.
    function test_row4_sessionPolicySelectorsRefusedOnForeignAccount() public view {
        _assertTrue(
            !accountFactory.createdAccount(address(foreignAccount)),
            "row4 fixture: foreign account has no registry row"
        );
        PackedUserOperation memory op =
            _op(address(foreignAccount), _executeCall(address(foreignAccount), 0, _innerSetSessionPolicy()));
        _assertTrue(!policy.isSponsorable(op), "row4: non-factory account refused even for legit selectors");

        PackedUserOperation memory opB =
            _op(address(foreignAccount), _executeCall(address(foreignAccount), 0, _innerRevokeSessionKey()));
        _assertTrue(!policy.isSponsorable(opB), "row4: foreign account revoke refused");
    }

    /// Row 5 — settlement lane value guard: valueless settlement calls are
    /// sponsored (any calldata), value-carrying ones are NOT.
    function test_row5_settlementLaneValueGuard() public view {
        PackedUserOperation memory opA = _op(
            verifiedAccount,
            _executeCall(settlement, 0, abi.encodePacked(bytes4(keccak256("cancel(uint256[])")), abi.encode(new uint256[](0))))
        );
        _assertTrue(policy.isSponsorable(opA), "row5: valueless settlement sponsored (any calldata)");

        PackedUserOperation memory opB = _op(verifiedAccount, _executeCall(settlement, 1 wei, ""));
        _assertTrue(!policy.isSponsorable(opB), "row5: value-carrying settlement refused");

        PackedUserOperation memory opC = _op(verifiedAccount, _executeCall(settlement, 1 ether, ""));
        _assertTrue(!policy.isSponsorable(opC), "row5: ETH-value settlement refused");
    }

    /// Row 6 — approval lane guards: approve(spender == settlement) at value
    /// 0 is sponsored; any other spender is refused; value-carrying approvals
    /// are refused.
    function test_row6_approveLaneGuards() public view {
        PackedUserOperation memory opA =
            _op(verifiedAccount, _executeCall(tokenAddr, 0, _innerApprove(settlement, type(uint256).max)));
        _assertTrue(policy.isSponsorable(opA), "row6: approve(settlement) sponsored");

        PackedUserOperation memory opB =
            _op(verifiedAccount, _executeCall(tokenAddr, 0, _innerApprove(DRAINER, type(uint256).max)));
        _assertTrue(!policy.isSponsorable(opB), "row6: approve(drainer) refused");

        PackedUserOperation memory opC =
            _op(verifiedAccount, _executeCall(tokenAddr, 1 wei, _innerApprove(settlement, type(uint256).max)));
        _assertTrue(!policy.isSponsorable(opC), "row6: value-carrying approve refused");
    }

    /// Row 7 — executeBatch guards: uniform-0 batches of allowed calls pass;
    /// a mismatched non-empty values[] is REFUSED (pre-fix: OOB panic
    /// 0x32 on values[i]); a batch carrying ANY disallowed row is refused;
    /// arity mismatch between dests/datas is refused.
    function test_row7_batchGuards() public view {
        // all-allowed, values[] empty
        address[] memory dests = new address[](2);
        dests[0] = settlement;
        dests[1] = tokenAddr;
        bytes[] memory datas = new bytes[](2);
        datas[0] = abi.encodePacked(bytes4(keccak256("cancel(uint256[])")), abi.encode(new uint256[](0)));
        datas[1] = _innerApprove(settlement, 100);
        PackedUserOperation memory opA = _op(verifiedAccount, _batchCall(dests, new uint256[](0), datas));
        _assertTrue(policy.isSponsorable(opA), "row7: uniform-0 batch of allowed calls sponsored");

        // SPSEC F3: values[] non-empty but arity-mismatched — the pre-fix
        // fallback `values.length == 0 ? 0 : values[i]` panicked OOB here;
        // the guard refuses the op cleanly instead.
        uint256[] memory shortValues = new uint256[](1);
        shortValues[0] = 0;
        PackedUserOperation memory opB = _op(verifiedAccount, _batchCall(dests, shortValues, datas));
        _assertTrue(!policy.isSponsorable(opB), "row7: mismatched non-empty values[] refused (was OOB panic)");

        // values[] arity-matched but carrying value → refused
        uint256[] memory oneEach = new uint256[](2);
        oneEach[0] = 1 wei;
        oneEach[1] = 1 wei;
        PackedUserOperation memory opC = _op(verifiedAccount, _batchCall(dests, oneEach, datas));
        _assertTrue(!policy.isSponsorable(opC), "row7: value-carrying batch refused");

        // one disallowed row poisons the whole batch
        address[] memory dests2 = new address[](2);
        dests2[0] = settlement;
        dests2[1] = verifiedAccount;
        bytes[] memory datas2 = new bytes[](2);
        datas2[0] = datas[0];
        datas2[1] = _innerApprove(DRAINER, type(uint256).max); // self-approve smuggled into a batch
        PackedUserOperation memory opD = _op(verifiedAccount, _batchCall(dests2, new uint256[](0), datas2));
        _assertTrue(!policy.isSponsorable(opD), "row7: batch with a smuggled self-approve refused");

        // dests/datas arity mismatch
        bytes[] memory oneData = new bytes[](1);
        oneData[0] = datas[0];
        PackedUserOperation memory opE = _op(verifiedAccount, _batchCall(dests, new uint256[](0), oneData));
        _assertTrue(!policy.isSponsorable(opE), "row7: dests/datas arity mismatch refused");
    }

    /// Row 8 — deploy-only lane unchanged (regression control): empty
    /// callData + initCode is sponsored; empty callData without initCode is
    /// not; sub-selector-length callData is not.
    function test_row8_deployOnlyLaneUnchanged() public view {
        PackedUserOperation memory opA = _op(verifiedAccount, "");
        opA.initCode = abi.encodePacked(address(accountFactory), bytes32(uint256(1)));
        _assertTrue(policy.isSponsorable(opA), "row8: deploy-only op sponsored");

        PackedUserOperation memory opB = _op(verifiedAccount, "");
        _assertTrue(!policy.isSponsorable(opB), "row8: empty op (no initCode, no callData) refused");

        PackedUserOperation memory opC = _op(verifiedAccount, hex"12");
        _assertTrue(!policy.isSponsorable(opC), "row8: truncated callData refused");
    }

    /// Row 9 — the fail-closed posture: a policy pinned to address(0) factory
    /// disables lane 3 ENTIRELY (even a genuinely factory-created account is
    /// refused), while lanes 1/2 are unaffected. Deployments that do not bind
    /// a factory must never inherit a permit-all self-management lane.
    function test_row9_zeroFactoryPinDisablesLane3() public {
        SkiaDefaultPolicy isolated = new SkiaDefaultPolicy(settlement, address(0));

        PackedUserOperation memory opA =
            _op(verifiedAccount, _executeCall(verifiedAccount, 0, _innerSetSessionPolicy()));
        _assertTrue(!isolated.isSponsorable(opA), "row9: lane 3 disabled under the zero pin");

        PackedUserOperation memory opB = _op(verifiedAccount, _executeCall(settlement, 0, ""));
        _assertTrue(isolated.isSponsorable(opB), "row9: settlement lane unaffected");

        PackedUserOperation memory opC =
            _op(verifiedAccount, _executeCall(tokenAddr, 0, _innerApprove(settlement, 1)));
        _assertTrue(isolated.isSponsorable(opC), "row9: approval lane unaffected");
    }

    /* ------------------------------------------------------------------ */
    /* F2 rows — the paymaster stake lifecycle                             */
    /* ------------------------------------------------------------------ */

    /// Row 10 — the FULL stake lifecycle through the completed interface:
    /// addStake → unlockStake → withdrawStake, with the EP-side msg.sender
    /// audit proving the unlock ran AS THE PAYMASTER (the passthrough exists
    /// precisely because the EntryPoint scopes stake calls to msg.sender —
    /// pre-F2 there was NO route at all from the paymaster to unlockStake).
    function test_row10_paymasterStakeLifecycleEndToEnd() public {
        MockEntryPoint ep = new MockEntryPoint();
        SkiaPaymaster pm = new SkiaPaymaster(IEntryPoint(address(ep)), address(uint160(0x516E)), address(policy));
        Receiver dest = new Receiver();

        vm.deal(address(this), 10 ether);
        pm.addStake{value: 1 ether}(86_400); // owner lane (this contract is the pm owner)
        (uint256 staked, , bool unlocked0) = _stakeOf(ep, address(pm));
        _assertEq(staked, 1 ether, "row10: stake held by the EP under the paymaster");
        _assertTrue(!unlocked0, "row10: stake starts locked");

        pm.unlockStake();
        (, , bool unlocked1) = _stakeOf(ep, address(pm));
        _assertTrue(unlocked1, "row10: stake unlocked");
        _assertTrue(ep.lastUnlockCaller() == address(pm), "row10: unlock ran AS the paymaster (msg.sender-scoped EP)");

        (, uint48 withdrawTime, ) = _stakeOf(ep, address(pm));
        vm.warp(withdrawTime + 1);

        pm.withdrawStake(payable(address(dest)));
        (uint256 remaining, , ) = _stakeOf(ep, address(pm));
        _assertEq(remaining, 0, "row10: stake drained to zero");
        _assertEq(dest.received(), 1 ether, "row10: stake value landed at the withdrawal destination");
    }

    /// Row 11 — both new stake-exit functions are owner-lane only.
    /// [NEGATIVE CONTROL] "paymaster: only owner".
    function test_row11_stakeExitGatedOwnerOnly() public {
        MockEntryPoint ep = new MockEntryPoint();
        SkiaPaymaster pm = new SkiaPaymaster(IEntryPoint(address(ep)), address(uint160(0x516E)), address(policy));
        vm.deal(address(this), 10 ether);
        pm.addStake{value: 1 ether}(86_400);
        pm.unlockStake();

        address stranger = vm.addr(0x572A);
        vm.startPrank(stranger);
        vm.expectRevert(_revertString("paymaster: only owner"));
        pm.unlockStake();
        vm.expectRevert(_revertString("paymaster: only owner"));
        pm.withdrawStake(payable(stranger));
        vm.stopPrank();

        (uint256 staked, , ) = _stakeOf(ep, address(pm));
        _assertEq(staked, 1 ether, "row11: stake not moved by a stranger");
    }

    /// Row 12 — the gas deposit lane (deposit → withdrawTo) is unaffected by
    /// the F2 additions (regression control over the existing withdraw path).
    function test_row12_gasDepositLaneUnchanged() public {
        MockEntryPoint ep = new MockEntryPoint();
        SkiaPaymaster pm = new SkiaPaymaster(IEntryPoint(address(ep)), address(uint160(0x516E)), address(policy));
        Receiver dest = new Receiver();

        vm.deal(address(this), 10 ether);
        pm.deposit{value: 2 ether}();
        _assertEq(ep.balanceOf(address(pm)), 2 ether, "row12: gas deposit held by the EP");
        pm.withdrawTo(payable(address(dest)), 1 ether);
        _assertEq(dest.received(), 1 ether, "row12: deposit withdrawal lands");
        _assertEq(ep.balanceOf(address(pm)), 1 ether, "row12: remaining deposit intact");
    }

    receive() external payable {}
}

/* ---------------------------------------------------------------------- */
/* Test doubles — file-level (Solidity forbids nested contract defs)      */
/* ---------------------------------------------------------------------- */

/// Mock EntryPoint — implements the FULL IEntryPoint interface with
/// upstream IStakeManager-shaped stake accounting, so the paymaster
/// lifecycle (F2) runs end-to-end in-process. Selector-compatible with the
/// real interface (no inheritance needed — the paymaster casts address →
/// IEntryPoint and dispatches by selector).
contract MockEntryPoint {
    struct Stake {
        uint256 stake;
        uint32 unstakeDelaySec;
        uint48 withdrawTime;
        bool unlocked;
    }

    mapping(address => uint256) public balances;
    mapping(address => Stake) public stakes;
    mapping(address => address) public lastStakeWithdrawer;
    address public lastUnlockCaller; // msg.sender audit for the F2 passthrough proof

    event StakeUnlocked(address indexed account, uint256 withdrawTime);

    function depositTo(address account) external payable {
        balances[account] += msg.value;
    }

    function balanceOf(address account) external view returns (uint256) {
        return balances[account];
    }

    function addStake(uint32 unstakeDelaySec) external payable {
        Stake storage s = stakes[msg.sender];
        s.stake += msg.value;
        s.unstakeDelaySec = unstakeDelaySec;
        s.unlocked = false;
    }

    function unlockStake() external {
        Stake storage s = stakes[msg.sender];
        require(s.stake > 0, "not staked");
        require(!s.unlocked, "already unlocked");
        s.unlocked = true;
        s.withdrawTime = uint48(block.timestamp) + s.unstakeDelaySec;
        lastUnlockCaller = msg.sender;
        emit StakeUnlocked(msg.sender, s.withdrawTime);
    }

    function withdrawStake(address payable withdrawAddress) external {
        Stake storage s = stakes[msg.sender];
        require(s.unlocked, "must call unlockStake");
        require(block.timestamp >= s.withdrawTime, "withdrawTime not reached");
        uint256 amount = s.stake;
        s.stake = 0;
        lastStakeWithdrawer[msg.sender] = withdrawAddress;
        (bool ok, ) = withdrawAddress.call{value: amount}("");
        require(ok, "withdraw failed");
    }

    function withdrawTo(address payable withdrawAddress, uint256 amount) external {
        require(balances[msg.sender] >= amount, "insufficient deposit");
        balances[msg.sender] -= amount;
        (bool ok, ) = withdrawAddress.call{value: amount}("");
        require(ok, "withdraw failed");
    }

    function getNonce(address, uint192) external view returns (uint256) {
        return 0;
    }

    function getUserOpHash(PackedUserOperation calldata) external view returns (bytes32) {
        return keccak256("mock ep");
    }

    function handleOps(PackedUserOperation[] calldata, address payable) external pure {
        revert("mock: handleOps unused");
    }

    receive() external payable {}
}

/// Dedicated ETH receiver for stake-withdrawal assertions.
contract Receiver {
    uint256 public received;
    receive() external payable {
        received += msg.value;
    }
}
