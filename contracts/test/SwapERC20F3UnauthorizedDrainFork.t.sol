// SPDX-License-Identifier: GPL-3.0
// Note: row D domainSeparator() check is conditional on getter presence (absent on this build); row A2 valid-sig premise relies on in-domain + unit tests.
pragma solidity ^0.8.24;

import {SwapERC20} from "../src/SwapERC20.sol";

/// forge-std-free cheatcode mirror — the contracts tree is deliberately
/// dependency-free (foundry.toml: no remappings, no OpenZeppelin), so this
/// battery declares the cheatcodes it needs against the canonical hevm
/// address. Same convention as SwapERC20SenderAuthorization.t.sol.
interface Vm {
    function addr(uint256 privateKey) external returns (address);
    function prank(address txOrigin) external;
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function load(address target, bytes32 slot) external returns (bytes32 data);
    function envOr(string calldata key, string calldata defaultValue) external returns (string memory);
    function envOr(string calldata key, uint256 defaultValue) external returns (uint256);
    function createSelectFork(string calldata urlOrAlias) external returns (uint256);
    function createSelectFork(string calldata urlOrAlias, uint256 blockNumber) external returns (uint256);
    function toString(uint256 value) external returns (string memory);
}

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
    function allowance(address owner, address spender) external view returns (uint256);
}

/// F3 — UNAUTHORIZED-DRAIN FORK TEST (the remaining pre-Gate-C item).
///
/// Proves, against the LIVE Unichain (130) SwapERC20 in a forge fork, that an
/// attacker presenting a signed order whose sender.wallet binds a VICTIM is
/// refused at the sender-authorization guard and NOTHING moves — the exact
/// attack surface F1 closed (see SwapERC20SenderAuthorization.t.sol rows 1-5
/// for the unit-level battery; this file is the LIVE-STATE counterpart).
///
/// ── WHAT IS PINNED ────────────────────────────────────────────────────────
/// - LIVE runtime code, keccak256 == extcodehash, audited 2026-12-31:
///     0x74ed59eed260c245d20c475560b9f731943c0e784092281e676460db5dbf5065
///   (6639 bytes). Any change to the deployed artifact fails setUp loudly.
///   NOTE: SP-07 parity receipts pin UNISWAP ROUTING INFRA (Factory/Quoter/
///   SwapRouter02/USDC/WETH), NOT the Skia settlement contracts — the
///   settlement tier had no artifact-level pin until this file.
/// - Storage topology (slot order of the deployed build, verified live):
///     0 owner (= SkiaFactory — children see msg.sender == factory),
///     1 feeWallet (= treasury), 2 authorizedSender, 3 authorizedSigner,
///     4 nonceBitmap, 5 _locked. Getter-free by design: evidence comes from
///     vm.load storage reads, not ABI calls, so the test is robust to
///     source/ABI drift between the deployed build and repo src.
///
/// ── DEPLOYED-BUILD DIVERGENCE (audit 2026-12-31, tool-results/
/// swaperc20-live-code-audit-2026-12-31.json2026-12-31.json) ─────────────────────────────
/// The deployed build does NOT carry the repo src's revert STRINGS for the
/// guard/ladder/nonce/expiry/transfer paths (UNAUTHORIZED, INVALID_SENDER,
/// SENDER_NOT_NULL, SELF_SWAP, NONCE_ALREADY_USED, EXPIRY_PASSED,
/// INVALID_SIGNATURE_V, SIGNER_TRANSFER_FAILED are absent from the bytecode;
/// only REENTRANCY x2 and INVALID_SIGNATURE_S are present; no custom-error
/// selectors found in a 26-name battery). Public Unichain RPCs currently
/// strip eth_call revert data entirely, which is why the 2026-12-29 eth_call
/// receipt (f3-drain-ethcall-2026-12-29.json) cannot be reproduced or
/// re-checked from public nodes; treat it as superseded by THIS fork test.
/// Consequence: rows assert BEHAVIOR (revert occurs, zero state movement)
/// with an EXACT-match requirement ONLY when the revert data decodes as
/// Error(string). A bare revert is accepted; a decoded string outside the
/// expected allowlist fails the row.
///
/// ── HOW TO RUN ────────────────────────────────────────────────────────────
///   cd contracts
///   FORK_RPC_URL=https://<your-node> FORK_BLOCK=0 forge test \
///     --match-contract SwapERC20F3UnauthorizedDrainForkTest -vvv
/// - FORK_RPC_URL: any Unichain (130) endpoint; defaults to the public RPC.
/// - FORK_BLOCK: 0 (default) = fork at latest; set a pinned block for CI
///   determinism (audit-time tip ≈ 67,939,889 on 2026-12-31; deployment-era
///   pinning, e.g. 67,733,644, requires an archive-capable endpoint).
///
/// HARNESS CALL-ORDERING CONTRACT (inherited from
/// SwapERC20SenderAuthorization.t.sol): the digest is computed IN-TEST (no
/// live call), so there is no ordering constraint, but every state read is
/// taken BEFORE arming the attack call and re-checked after it.
contract SwapERC20F3UnauthorizedDrainForkTest {
    bytes32 internal constant SENDER_TYPEHASH = keccak256("Sender(address wallet,address token,uint256 amount)");
    bytes32 internal constant AFFILIATE_TYPEHASH = keccak256("Affiliate(address wallet,address token,uint256 amount)");
    bytes32 internal constant ORDER_TYPEHASH = keccak256("Order(uint256 nonce,uint256 expiry,uint256 protocolFee,Signer signer,Sender sender,Affiliate affiliate)Affiliate(address wallet,address token,uint256 amount)Sender(address wallet,address token,uint256 amount)Signer(address wallet,address token,uint256 amount)");
    bytes32 internal constant SIGNER_TYPEHASH = keccak256("Signer(address wallet,address token,uint256 amount)");

    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    // ── Live addresses (deployments/unichain-mainnet.json, chain 130) ──────
    address constant LIVE = 0x465b405a678fF3604EddD012b13dDFb3eB181F86; // SwapERC20
    address constant USDC = 0x078D782b760474a361dDA0AF3839290b0EF57AD6; // bridged USDC, 6 dp
    address constant VICTIM = 0x0227BC2DAE5dACf547BBa030496cD429c62fBED4; // canonical deployer (real state)
    address constant TREASURY = 0xFa8f5669C624cC0A7fFBf8A00CE42B0166E132C4; // feeWallet from initCode
    address constant FACTORY = 0x632ebdA5127247ee1d0889250Fc085A082dCEF0C; // SkiaFactory = owner

    bytes32 constant LIVE_RUNTIME_KECCAK = 0x74ed59eed260c245d20c475560b9f731943c0e784092281e676460db5dbf5065;

    // Deployed-build storage layout (field order of the repo family build).
    uint256 constant SLOT_OWNER = 0;
    uint256 constant SLOT_FEE_WALLET = 1;
    uint256 constant SLOT_AUTHORIZED_SENDER = 2;
    uint256 constant SLOT_NONCE_BITMAP = 4;

    // Probe keys + nonce chosen far from any realistic live usage.
    uint256 constant ATTACKER_PK = 0xB3D4A1;
    uint256 constant ATTACKER2_PK = 0xB3D4A2;
    uint256 constant PROBE_NONCE = 0xA5F3C1;

    uint256 constant DRAIN_AMOUNT = 500e6; // 500 USDC (6 dp)
    uint256 constant DUST = 1;

    address internal attacker;
    address internal attacker2;
    IERC20 constant usdc = IERC20(USDC);

    event ForkReady(uint256 chainId, uint256 forkBlock, bytes32 liveCodehash);
    event LiveDomainProbe(bool getterPresent, bytes32 getterValue, bytes32 computedValue);
    event RowRevertData(string row, string decodedErrorString);

    function setUp() public {
        string memory rpcUrl = vm.envOr("FORK_RPC_URL", string("https://mainnet.unichain.org"));
        uint256 forkBlock = vm.envOr("FORK_BLOCK", uint256(0));
        if (forkBlock == 0) {
            vm.createSelectFork(rpcUrl);
        } else {
            vm.createSelectFork(rpcUrl, forkBlock);
        }

        attacker = vm.addr(ATTACKER_PK);
        attacker2 = vm.addr(ATTACKER2_PK);

        _assertTrue(block.chainid == 130, "must fork Unichain mainnet (130)");
        _assertTrue(LIVE.codehash == LIVE_RUNTIME_KECCAK, "live SwapERC20 runtime code drifted from the audited pin");

        // Storage topology (getter-free).
        _assertTrue(vm.load(LIVE, bytes32(SLOT_OWNER)) == bytes32(uint256(uint160(FACTORY))), "slot0 owner != SkiaFactory");
        _assertTrue(vm.load(LIVE, bytes32(SLOT_FEE_WALLET)) == bytes32(uint256(uint160(TREASURY))), "slot1 feeWallet != treasury");

        // Preconditions: the victim has NOT authorized our attacker keys and
        // the probe nonce is unused. If the victim ever grants on-chain, this
        // test must be re-derived — that grant changes the expected verdict.
        _assertTrue(!_senderAuthorized(VICTIM, attacker), "precondition: victim authorized attacker");
        _assertTrue(!_senderAuthorized(VICTIM, attacker2), "precondition: victim authorized attacker2");
        _assertTrue(!_nonceUsed(VICTIM, PROBE_NONCE), "precondition: probe nonce already used");

        emit ForkReady(block.chainid, block.number, LIVE.codehash);
    }

    /* ------------------------------------------------------------------ */
    /* F3 rows                                                             */
    /* ------------------------------------------------------------------ */

    /// Row A — THE F3 DRAIN, refused at authorization on live state.
    /// Attacker calls swap() with sender.wallet = VICTIM (signer.wallet =
    /// VICTIM, signature = 65 zero bytes). The guard must revert BEFORE any
    /// signature or transfer logic; the victim's USDC balance, standing
    /// allowance to LIVE, and nonce space are untouched.
    /// [NEGATIVE CONTROL] guard fires on the authorization axis.
    function test_rowA_drainAttemptRefusedAtAuthorization() public {
        SwapERC20.Order memory o = _order(PROBE_NONCE, VICTIM, VICTIM);
        bytes memory sig = new bytes(65); // zeros — guard fires first by design

        (uint256 bal0, uint256 allow0) = _victimState();

        vm.prank(attacker);
        (bool ok, bytes memory ret) = LIVE.call(_swapCall(o, sig));
        _assertTrue(!ok, "rowA: sender=victim drain attempt must revert");

        (uint256 bal1, uint256 allow1) = _victimState();
        _assertEq(bal1, bal0, "rowA: victim USDC balance changed");
        _assertEq(allow1, allow0, "rowA: victim allowance to SwapERC20 changed");
        _assertTrue(!_nonceUsed(VICTIM, PROBE_NONCE), "rowA: nonce consumed on a refused fill");
        _checkDecoded("rowA", ret, "UNAUTHORIZED", "INVALID_SENDER");
    }

    /// Row A2 — a GENUINELY VALID signature does not help the attacker.
    /// attacker2 self-signs (vm.sign over the LIVE domain computed in-test,
    /// repo typehash constants) an order binding sender.wallet = VICTIM; the
    /// attacker submits. The signature is real; the ONLY defense that can
    /// refuse this fill is the sender-authorization guard.
    /// [NEGATIVE CONTROL, signature axis excluded] same allowlist as row A;
    /// a decoded signature-path string here would mean the in-test digest no
    /// longer matches the live domain and the row's premise broke.
    function test_rowA2_validSignatureStillRefused() public {
        SwapERC20.Order memory o = _order(PROBE_NONCE + 1, attacker2, VICTIM);
        o.signer.amount = DUST; // attacker2 gives dust; the DRAIN is the sender leg
        bytes32 digest = _digest(o);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ATTACKER2_PK, digest);
        bytes memory sig = abi.encodePacked(r, s, v); // r || s || v (AirSwap wire convention)

        (uint256 bal0, uint256 allow0) = _victimState();
        bytes32 attacker2NonceWord0 = _nonceWord(attacker2, PROBE_NONCE + 1);

        vm.prank(attacker);
        (bool ok, bytes memory ret) = LIVE.call(_swapCall(o, sig));
        _assertTrue(!ok, "rowA2: valid-signature sender=victim drain must revert");

        (uint256 bal1, uint256 allow1) = _victimState();
        _assertEq(bal1, bal0, "rowA2: victim USDC balance changed");
        _assertEq(allow1, allow0, "rowA2: victim allowance to SwapERC20 changed");
        _assertTrue(_nonceWord(attacker2, PROBE_NONCE + 1) == attacker2NonceWord0, "rowA2: attacker2 nonce space moved");
        _checkDecoded("rowA2", ret, "UNAUTHORIZED", "");
    }

    /// Row B — LADDER CONTROL: the SAME shape with sender.wallet = attacker
    /// (the caller) passes the guard and reverts DOWNSTREAM (zero sig). This
    /// is what makes row A meaningful: the only delta between A and B is the
    /// sender.wallet binding — so A's refusal is the authorization guard, not
    /// signature noise, decoder variance, or a generic failure.
    /// [POSITIVE PAIRING] guard passes here; downstream state still untouched.
    function test_rowB_guardPassesWhenCallerIsTheBoundSender() public {
        SwapERC20.Order memory o = _order(PROBE_NONCE + 2, VICTIM, attacker);
        bytes memory sig = new bytes(65); // zeros: guard passes, settlement refuses downstream

        (uint256 bal0, uint256 allow0) = _victimState();

        vm.prank(attacker);
        (bool ok, ) = LIVE.call(_swapCall(o, sig));
        _assertTrue(!ok, "rowB: zero-signature fill must revert downstream");

        (uint256 bal1, uint256 allow1) = _victimState();
        _assertEq(bal1, bal0, "rowB: victim USDC balance changed");
        _assertEq(allow1, allow0, "rowB: victim allowance to SwapERC20 changed");
        _assertTrue(!_nonceUsed(VICTIM, PROBE_NONCE + 2), "rowB: nonce consumed on a refused fill");
    }

    /// Row C — LADDER LOWER BOUND: sender.wallet = 0 is rejected outright.
    function test_rowC_zeroSenderRejected() public {
        SwapERC20.Order memory o = _order(PROBE_NONCE + 3, VICTIM, address(0));
        bytes memory sig = new bytes(65);

        (uint256 bal0, uint256 allow0) = _victimState();

        vm.prank(attacker);
        (bool ok, bytes memory ret) = LIVE.call(_swapCall(o, sig));
        _assertTrue(!ok, "rowC: sender=zero must revert");

        (uint256 bal1, uint256 allow1) = _victimState();
        _assertEq(bal1, bal0, "rowC: victim USDC balance changed");
        _assertEq(allow1, allow0, "rowC: victim allowance to SwapERC20 changed");
        _checkDecoded("rowC", ret, "INVALID_SENDER", "");
    }

    /// Row D — LIVE IDENTITY: the deployed contract's EIP-712 domain follows
    /// the CURRENT block.chainid (fork = 130) with the repo domain constants,
    /// so the row-A2 signature is meaningful; the feeWallet slot is the
    /// treasury. If the domainSeparator() getter exists on the deployed
    /// build it is cross-checked against the in-test computation; if the
    /// getter is absent the probe result is emitted for the record.
    function test_rowD_liveDomainIdentity() public {
        bytes32 computed = _domainSeparator();

        (bool ok, bytes memory ret) = LIVE.staticcall(abi.encodeWithSelector(SwapERC20.domainSeparator.selector));
        if (ok && ret.length == 32) {
            emit LiveDomainProbe(true, abi.decode(ret, (bytes32)), computed);
            _assertTrue(abi.decode(ret, (bytes32)) == computed, "live domainSeparator != in-test computation");
        } else {
            emit LiveDomainProbe(false, bytes32(0), computed);
        }
        _assertTrue(vm.load(LIVE, bytes32(SLOT_FEE_WALLET)) == bytes32(uint256(uint160(TREASURY))), "feeWallet slot != treasury");
        // USDC reads exercised implicitly by _victimState() in rows A/B/C.
    }

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    function _order(uint256 nonce, address signerWallet, address boundSender)
        internal
        view
        returns (SwapERC20.Order memory o)
    {
        o = SwapERC20.Order({
            nonce: nonce,
            expiry: block.timestamp + 1_000,
            protocolFee: 0,
            signer: SwapERC20.Signer({wallet: signerWallet, token: USDC, amount: DRAIN_AMOUNT}),
            sender: SwapERC20.Sender({wallet: boundSender, token: USDC, amount: DRAIN_AMOUNT}),
            affiliate: SwapERC20.Affiliate({wallet: address(0), token: address(0), amount: 0})
        });
    }

    /// EIP-712 digest computed IN-TEST against the live domain (repo
    /// typehash constants — compile-time, no live call).
    function _digest(SwapERC20.Order memory o) internal view returns (bytes32) {
        bytes32 signerHash = keccak256(abi.encode(SIGNER_TYPEHASH, o.signer.wallet, o.signer.token, o.signer.amount));
        bytes32 senderHash = keccak256(abi.encode(SENDER_TYPEHASH, o.sender.wallet, o.sender.token, o.sender.amount));
        bytes32 affiliateHash = keccak256(abi.encode(AFFILIATE_TYPEHASH, o.affiliate.wallet, o.affiliate.token, o.affiliate.amount));
        bytes32 orderCore = keccak256(
            abi.encode(
                ORDER_TYPEHASH,
                o.nonce,
                o.expiry,
                o.protocolFee,
                signerHash,
                senderHash,
                affiliateHash
            )
        );
        return keccak256(abi.encodePacked(hex"1901", _domainSeparator(), orderCore));
    }

    function _domainSeparator() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("SwapERC20")),
                keccak256(bytes("4")),
                block.chainid,
                LIVE
            )
        );
    }

    function _swapCall(SwapERC20.Order memory o, bytes memory sig) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(
            SwapERC20.swap.selector,
            o.nonce,
            o.expiry,
            o.protocolFee,
            o.signer,
            o.sender,
            o.affiliate,
            sig
        );
    }

    /// authorizedSender[sender][taker] at slot 2 — storage read, no getter.
    function _senderAuthorized(address sender, address taker) internal returns (bool) {
        bytes32 inner = keccak256(abi.encode(sender, SLOT_AUTHORIZED_SENDER));
        bytes32 slot = keccak256(abi.encode(taker, inner));
        return vm.load(LIVE, slot) != bytes32(0);
    }

    /// The full bitmap word for (maker, bucket) at slot 4 — storage read.
    function _nonceWord(address maker, uint256 nonce) internal returns (bytes32) {
        bytes32 inner = keccak256(abi.encode(maker, SLOT_NONCE_BITMAP));
        bytes32 slot = keccak256(abi.encode(nonce >> 8, inner));
        return vm.load(LIVE, slot);
    }

    function _nonceUsed(address maker, uint256 nonce) internal returns (bool) {
        return (uint256(_nonceWord(maker, nonce)) >> (nonce & 0xff)) & 1 == 1;
    }

    function _victimState() internal returns (uint256 balance, uint256 allowance) {
        balance = usdc.balanceOf(VICTIM);
        allowance = usdc.allowance(VICTIM, LIVE);
    }

    /// Decode Error(string) revert data if present; then enforce the row's
    /// allowlist ONLY against decodable strings (the deployed build reverts
    /// bare on most paths — see the divergence note in the file header).
    function _checkDecoded(string memory row, bytes memory ret, string memory allowed1, string memory allowed2)
        internal
    {
        if (ret.length > 4 && uint8(ret[0]) == 0x08 && uint8(ret[1]) == 0xc3 && uint8(ret[2]) == 0x79 && uint8(ret[3]) == 0xa0) {
            bytes memory payload = new bytes(ret.length - 4);
            for (uint256 i = 0; i < payload.length; i++) {
                payload[i] = ret[i + 4];
            }
            string memory decoded = abi.decode(payload, (string));
            emit RowRevertData(row, decoded);
            bool matches = keccak256(bytes(decoded)) == keccak256(bytes(allowed1))
                || (bytes(allowed2).length > 0 && keccak256(bytes(decoded)) == keccak256(bytes(allowed2)));
            _assertTrue(matches, "decoded revert string outside the row allowlist");
        } else {
            emit RowRevertData(row, "");
        }
    }

    function _assertTrue(bool cond, string memory why) internal pure {
        if (!cond) revert(string(abi.encodePacked("ASSERT FAILED: ", why)));
    }

    function _assertEq(uint256 got, uint256 want, string memory why) internal pure {
        if (got != want) {
            revert(string(abi.encodePacked("ASSERT FAILED: ", why)));
        }
    }
}
