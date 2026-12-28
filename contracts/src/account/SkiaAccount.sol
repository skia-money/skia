// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

/* solhint-disable avoid-low-level-calls */
/* solhint-disable no-inline-assembly */
/* solhint-disable reason-string */

import {PackedUserOperation} from "./PackedUserOperation.sol";
import {IAccount} from "./IAccount.sol";
import {IEntryPoint} from "./IEntryPoint.sol";
import {UserOperationLib} from "./UserOperationLib.sol";
import {_packValidationData, SIG_VALIDATION_FAILED, SIG_VALIDATION_SUCCESS} from "./AAHelpers.sol";

/**
 * @title SkiaAccount — ERC-4337 v0.7 smart account for the Skia Agentic Quote API
 *
 * PROVENANCE (Step 3, "Additive and Staged"):
 *   FORK of eth-infinitism/account-abstraction v0.7.0 `samples/SimpleAccount.sol`
 *   (GPL-3.0, https://github.com/eth-infinitism/account-abstraction/tree/v0.7.0).
 *   The account core (execution + EIP-191 owner validation + EntryPoint
 *   prefund accounting) is the audited upstream logic, kept behaviorally
 *   identical. The ONLY new capability is the clearly-delimited ADDITIVE
 *   session-key module at the bottom of this file. Full diff rationale:
 *   contracts/src/account/PROVENANCE.md.
 *
 * DEVIATIONS from upstream (all deliberate):
 *   1. UUPS/ERC1967 upgradeability + all OpenZeppelin dependencies REMOVED.
 *      The account is immutable by design — sovereignty means the rules can
 *      never change under the owner. "Upgrading" = deploying a fresh account
 *      at a fresh counterfactual address and migrating funds.
 *   2. TokenCallbackHandler (ERC-165/721/1155 receive hooks) removed — the
 *      account only ever needs ERC-20 settlement (SwapERC20) and native ETH.
 *   3. ADDITIVE session keys: delegated keys for AI agents with expiry, a
 *      daily native-spend cap, target+selector allowlists, and (v4, P0-3)
 *      a per-key maker allowlist + per-token 24h spend caps (see below).
 *      v4 E2 (§2 decisions doc): POLICY GENERATIONS — every policy write
 *      bumps a generation counter; nested entries carry the generation they
 *      were written under and are consulted ONLY at the current generation
 *      (lazy invalidation — replacement cost is independent of the old
 *      policy's size); spending counters are cumulative across generations
 *      (rotation ≠ budget refill); and every session-authorized op is bound
 *      to the generation tuple it was validated under, re-verified at the
 *      EXECUTION boundary (§5-B tests 4/7).
 *      v4 E3 (§3 decisions doc): NO APPROVAL AUTHORITY on the session lane —
 *      approve()/increaseAllowance()/setApprovalForAll are refused
 *      UNCONDITIONALLY (no policy grade reachable from the shipped artifacts
 *      grants them); settlement allowances are OWNER-side standing grants,
 *      and session keys settle within them and within the per-token caps.
 *      v4 E3 extension (F4 wave, 2026-12-25 Morpho governance red-team): the
 *      refusal extends to the settlement contract's AUTHORITY-ROW selectors
 *      — authorizeSender()/authorizeSigner() (+ the upstream v4
 *      single-argument grant variants and revokeSender()/revokeSigner(),
 *      plus upstream v4.3's authorize(address)/revoke()) —
 *      refused UNCONDITIONALLY on the session lane. authorizeSigner(attacker,
 *      true) executes with msg.sender == this account and mints a STANDING
 *      signing authorization over it — exactly the approval class E3
 *      removed — and the revoke variants would let a compromised key disrupt
 *      owner-configured delegation. Authority rows are OWNER-managed
 *      standing state (§5-D battery).
 *   4. EIP-191 recovery is inlined (no OpenZeppelin ECDSA) with the EIP-2
 *      malleability s-bound, matching SwapERC20's verifier discipline.
 *
 * WIRE FORMAT: PackedUserOperation v0.7, bound to the CANONICAL EntryPoint
 * v0.7 singleton (immutable _entryPoint). The userOpHash the owner signs is
 * EntryPoint.getUserOpHash(userOp) = keccak(abi.encode(userOp.hash, entryPoint,
 * chainId)) — chainId is resolved AT RUNTIME by the EntryPoint, so the same
 * owner signature is chain-local by construction (same property as the
 * SwapERC20 dynamic domain separator).
 *
 * SWAP INTEGRATION: the Skia relayer (maker) signs AirSwap SwapERC20-v4
 * orders; the taker side settles via `executeBatch` —
 *   [approve(senderToken, exact) on the token, swapAnySender(order) on SwapERC20]
 * — all inside ONE gasless UserOperation. msg.sender inside SwapERC20 is THIS
 * account, so swapAnySender()'s "caller becomes the taker" semantics apply
 * with zero changes to the settlement contract (the Step-1 insight that made
 * the stack 4337-ready from day one).
 * v4 E3 (§3): the approve() leg of that batch is an OWNER-lane operation —
 * the owner grants the standing settlement allowance once (owner authority
 * is absolute), and session keys then settle within it and within the
 * per-token 24h caps. A session key can NEVER approve (unconditional refusal
 * in _sessionCallAllowed), so in the v4 session flow either the allowance is
 * pre-provisioned by the owner or the approve leg rides an owner-validated
 * operation.
 */
contract SkiaAccount is IAccount {
    using UserOperationLib for PackedUserOperation;

    /* ------------------------------------------------------------------ */
    /* Upstream SimpleAccount core (fork)                                  */
    /* ------------------------------------------------------------------ */

    address public owner;

    IEntryPoint private immutable _entryPoint;

    event SkiaAccountInitialized(IEntryPoint indexed entryPoint, address indexed owner);

    /**
     * @param anEntryPoint          the CANONICAL EntryPoint v0.7 for this chain
     * @param anOwner               the controlling EOA (server-custodial testnet key,
     *                              or the user's own wallet — same interface either way)
     * @param anInitialDefaultMaker boot-default session maker (P0-3 default-relayer
     *                              posture: the canonical relayer injected by the
     *                              factory; 0 = deny-all boot posture). The owner
     *                              may retarget or clear it at any time via
     *                              setDefaultSessionMaker — a boot DEFAULT, not a
     *                              rule ("users choose restrictions, not Skia").
     */
    constructor(IEntryPoint anEntryPoint, address anOwner, address anInitialDefaultMaker) {
        require(anOwner != address(0) && anOwner != address(this), "INVALID_OWNER");
        require(anInitialDefaultMaker != address(this), "INVALID_DEFAULT_MAKER");
        _entryPoint = anEntryPoint;
        owner = anOwner;
        defaultSessionMaker = anInitialDefaultMaker;
        emit SkiaAccountInitialized(anEntryPoint, anOwner);
    }

    receive() external payable {}

    function entryPoint() public view returns (IEntryPoint) {
        return _entryPoint;
    }

    modifier onlyOwner() {
        _onlyOwner();
        _;
    }

    function _onlyOwner() internal view {
        // directly from EOA owner, or through the account itself (which gets
        // redirected through execute())
        require(msg.sender == owner || msg.sender == address(this), "only owner");
    }

    /**
     * execute a transaction (called directly from owner, or by the EntryPoint
     * as the inner call of a UserOperation).
     */
    function execute(address dest, uint256 value, bytes calldata func) external {
        _requireFromEntryPointOrOwner();
        // v4 E2 (§2 round-two): execution-boundary generation check for
        // session-authorized ops. Owner ops carry no binding (the owner IS
        // the authority) — only session ops wrote one at validation.
        if (msg.sender == address(_entryPoint)) {
            _checkOpGeneration(keccak256(abi.encode(dest, value, keccak256(func))));
        }
        _call(dest, value, func);
    }

    /**
     * execute a sequence of transactions.
     * @dev to reduce gas consumption for the trivial no-value case, pass a
     *      zero-length `value` array.
     */
    function executeBatch(address[] calldata dest, uint256[] calldata value, bytes[] calldata func) external {
        _requireFromEntryPointOrOwner();
        require(dest.length == func.length && (value.length == 0 || value.length == func.length), "wrong array lengths");
        if (msg.sender == address(_entryPoint)) {
            _checkOpGeneration(keccak256(abi.encode(dest, value, func)));
        }
        if (value.length == 0) {
            for (uint256 i = 0; i < dest.length; i++) {
                _call(dest[i], 0, func[i]);
            }
        } else {
            for (uint256 i = 0; i < dest.length; i++) {
                _call(dest[i], value[i], func[i]);
            }
        }
    }

    function _requireFromEntryPointOrOwner() internal view {
        require(msg.sender == address(_entryPoint) || msg.sender == owner, "account: not Owner or EntryPoint");
    }

    /// @inheritdoc IAccount
    function validateUserOp(
        PackedUserOperation calldata userOp,
        bytes32 userOpHash,
        uint256 missingAccountFunds
    ) external virtual override returns (uint256 validationData) {
        require(msg.sender == address(_entryPoint), "account: not from EntryPoint");
        validationData = _validateSignature(userOp, userOpHash);
        // Nonce sequencing is enforced by the EntryPoint (NonceManager);
        // upstream _validateNonce is a no-op, same here.
        _payPrefund(missingAccountFunds);
    }

    /// implement template method of BaseAccount (fork), extended with the
    /// ADDITIVE session-key branch: owner first, session keys second.
    function _validateSignature(
        PackedUserOperation calldata userOp,
        bytes32 userOpHash
    ) internal virtual returns (uint256 validationData) {
        address recovered = _recoverEIP191(userOpHash, userOp.signature);
        if (recovered == owner) return SIG_VALIDATION_SUCCESS;
        return _validateSessionSignature(recovered, userOp);
    }

    function _call(address target, uint256 value, bytes memory data) internal {
        (bool success, bytes memory result) = target.call{value: value}(data);
        if (!success) {
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
    }

    /**
     * Sends to the entrypoint (msg.sender) the missing funds for this
     * transaction (upstream BaseAccount._payPrefund — kept verbatim; with a
     * paymaster attached this amount is zero).
     */
    function _payPrefund(uint256 missingAccountFunds) internal virtual {
        if (missingAccountFunds != 0) {
            (bool success, ) = payable(msg.sender).call{
                value: missingAccountFunds,
                gas: type(uint256).max
            }("");
            (success);
            //ignore failure (its EntryPoint's job to verify, not account.)
        }
    }

    /**
     * check this account's deposit in the entryPoint
     */
    function getDeposit() public view returns (uint256) {
        return _entryPoint.balanceOf(address(this));
    }

    /**
     * deposit more funds for this account in the entryPoint
     */
    function addDeposit() public payable {
        _entryPoint.depositTo{value: msg.value}(address(this));
    }

    /**
     * withdraw value from this account's deposit (owner-gated)
     */
    function withdrawDepositTo(address payable withdrawAddress, uint256 amount) public onlyOwner {
        _entryPoint.withdrawTo(withdrawAddress, amount);
    }

    /* ------------------------------------------------------------------ */
    /* Inlined EIP-191 ECDSA (OpenZeppelin-free, EIP-2 s-bound)            */
    /* ------------------------------------------------------------------ */

    uint256 private constant SECP256K1_N_HALF =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    function _recoverEIP191(bytes32 userOpHash, bytes calldata sig) internal pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r = bytes32(sig[:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (v < 27) v += 27;
        if (v != 27 && v != 28) return address(0);
        if (uint256(s) > SECP256K1_N_HALF) return address(0); // EIP-2 malleability guard
        // EIP-191: hash = keccak256("\x19Ethereum Signed Message:\n32" ++ message).
        // The PREFIX STRING ITSELF is concatenated (NOT its keccak) — this must
        // match viem/ethers signMessage exactly.
        return ecrecover(keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", userOpHash)), v, r, s);
    }

    /* ================================================================== */
    /* ADDITIVE: Skia session keys — AI-agent delegation with spend caps   */
    /* ================================================================== */
    /* Design (NOT in upstream SimpleAccount):                              */
    /*   - The owner issues ephemeral keys to AI agents. A session key can  */
    /*     only drive this account THROUGH the EntryPoint (validateUserOp), */
    /*     only via execute()/executeBatch(), only against allowlisted      */
    /*     targets + selectors, within an absolute expiry and a rolling     */
    /*     24h native-value cap.                                            */
    /*   - Skia's recommended agentic policy (issued by the backend):       */
    /*       targets   = [SwapERC20, senderToken, signerToken]              */
    /*       selectors = [swap, swapAnySender]                              */
    /*     — i.e. the agent can TRADE at relayer-signed prices, but can     */
    /*     NEVER move tokens or ETH directly (transfer is not allowlisted)  */
    /*     and can NEVER grant approvals (v4 E3: unconditional refusal).    */
    /*   - v4 E3 (§3): NO approval authority on the session lane —          */
    /*     approve()/increaseAllowance()/setApprovalForAll are refused      */
    /*     UNCONDITIONALLY, even under a policy that deliberately           */
    /*     allowlists them (§5-C tests 1/2: no grade reachable from the     */
    /*     shipped artifacts grants approval capability). An ERC-20         */
    /*     approval is a STANDING authorization the per-swap bounds         */
    /*     (targets, selectors, caps) do not constrain — what that spender  */
    /*     can later pull — so a session key that may approve() bypasses    */
    /*     the policy bound without ever submitting a swap. Settlement      */
    /*     allowances are OWNER-side standing grants (owner authority is    */
    /*     absolute by design). A future approval-capable policy grade is   */
    /*     a separate reviewed contract-generation change, constrained      */
    /*     on-chain and required to be an explicit (target, selector)       */
    /*     PAIRED table — never a bare target allowlist.                    */
    /*   - v4 E3 extension (F4 wave): settlement AUTHORITY ROWS are owner-  */
    /*     managed standing state. The session lane refuses the SwapERC20   */
    /*     authority selectors unconditionally — authorizeSender()/         */
    /*     authorizeSigner() mint standing pull/signing authorization the   */
    /*     per-swap bounds never constrain (a granted delegate signs ANY    */
    /*     order as this account, outside the maker allowlist and the       */
    /*     per-token caps), and the revoke variants would let a compromised */
    /*     key disrupt the owner's delegation lanes. Same doctrine as the   */
    /*     approval refusal: no grade reachable from the shipped artifacts  */
    /*     touches authority rows (§5-D battery).                           */
    /*   - v4 (P0-3): TWO on-chain bounds close the "unknown maker" blind   */
    /*     spot (spec v0.3.1 R4-3 CAUTION: with a session key holding the   */
    /*     pen, a shape-only allowlist lets a raw userops batch fill ANY    */
    /*     maker-signed SwapERC20 order). WHO: every swap-shaped settlement */
    /*     call must be signed by a maker the OWNER allowlisted for that    */
    /*     key — an unconfigured key falls back to the boot default maker   */
    /*     (the canonical relayer injected by the factory; 0 = deny-all     */
    /*     until the owner configures). HOW MUCH: a per-token rolling 24h   */
    /*     budget bounds the order's sender outflow in RAW units; a         */
    /*     swap-shaped call with NO configured cap for its sender token     */
    /*     FAILS CLOSED. The account stays price-oracle-free and            */
    /*     self-contained (caps are per-token unit counts, never ETH        */
    /*     valuations). Enforcement lives in validateUserOp — it survives   */
    /*     a compromised off-chain signer and cannot be bypassed by any     */
    /*     client-side filter.                                              */
    /*   - v4 E2 (§2 decisions doc): POLICY GENERATIONS. Every policy write */
    /*     for a key (replace/revoke/retarget/boot-posture) bumps a         */
    /*     generation counter; every nested entry carries the generation it */
    /*     was written under and is consulted ONLY when that generation is  */
    /*     CURRENT (lazy invalidation — replacement never iterates-and-     */
    /*     zeroes the old entries, so replacement cost is independent of    */
    /*     the old policy's size). Spending counters are CUMULATIVE across  */
    /*     generations (a rotation is a ROTATION, never a budget refill).   */
    /*     And every session-authorized op is bound to the generation tuple */
    /*     it was validated under; the execution boundary re-verifies the   */
    /*     tuple before any inner call runs — an authorization validated at */
    /*     generation N executes ONLY under generation N (§5-B tests 4/7).  */
    /* ================================================================== */

    struct SessionPolicy {
        uint48 expiry; // inclusive last second the key may act (0 = revoked)
        uint128 dailyLimitWei; // max native value per 24h window
        uint128 spentTodayWei; // spent in the current 24h window
        uint48 windowStart; // current 24h window start (unix seconds)
    }

    uint48 private constant SESSION_WINDOW = 86_400;

    /// @dev compile-time selectors (keccak is allowed in constant expressions)
    bytes4 private constant SELECTOR_EXECUTE =
        bytes4(keccak256("execute(address,uint256,bytes)"));
    bytes4 private constant SELECTOR_EXECUTE_BATCH =
        bytes4(keccak256("executeBatch(address[],uint256[],bytes[])"));
    bytes4 private constant SELECTOR_APPROVE =
        bytes4(keccak256("approve(address,uint256)"));
    bytes4 private constant SELECTOR_INCREASE_ALLOWANCE =
        bytes4(keccak256("increaseAllowance(address,uint256)"));
    bytes4 private constant SELECTOR_SET_APPROVAL_FOR_ALL =
        bytes4(keccak256("setApprovalForAll(address,bool)"));

    /// @dev v4 E3 extension (F4 wave; extended 2026-12-28): the settlement
    ///      contract's authority-row selectors — refused UNCONDITIONALLY on
    ///      the session lane (see _sessionCallAllowed). Includes the upstream
    ///      v4 single-argument grant variants, the revoke pair, AND upstream
    ///      v4.3's actual grant/revoke functions authorize(address)/revoke()
    ///      — the surface the fork generation re-syncs to — so the deny holds
    ///      for ANY settlement generation that moves to the upstream surface
    ///      (selector denylist, not a per-deployment table).
    bytes4 private constant SEL_AUTHORIZE_SENDER =
        bytes4(keccak256("authorizeSender(address,bool)"));
    bytes4 private constant SEL_AUTHORIZE_SIGNER =
        bytes4(keccak256("authorizeSigner(address,bool)"));
    bytes4 private constant SEL_AUTHORIZE_SENDER_ADDR =
        bytes4(keccak256("authorizeSender(address)"));
    bytes4 private constant SEL_AUTHORIZE_SIGNER_ADDR =
        bytes4(keccak256("authorizeSigner(address)"));
    bytes4 private constant SEL_REVOKE_SENDER =
        bytes4(keccak256("revokeSender(address)"));
    bytes4 private constant SEL_REVOKE_SIGNER =
        bytes4(keccak256("revokeSigner(address)"));
    bytes4 private constant SEL_AUTHORIZE_UPSTREAM =
        bytes4(keccak256("authorize(address)")); // 0xb6a5d7de — upstream v4.3 grant fn (fork surface)
    bytes4 private constant SEL_REVOKE_UPSTREAM =
        bytes4(keccak256("revoke()")); // 0xb6549f75 — upstream v4.3 revoke (fork surface)

    /// @dev v4 (P0-3): the two AirSwap settlement entry points. Both share the
    ///      identical parameter shape — (nonce, expiry, protocolFee, Signer,
    ///      Sender, Affiliate, signature) — so ONE decoder serves both, and
    ///      the signer/sender extraction offsets are fixed by the typehash.
    bytes4 private constant SELECTOR_SWAP =
        bytes4(keccak256(
            "swap(uint256,uint256,uint256,(address,address,uint256),(address,address,uint256),(address,address,uint256),bytes)"
        ));
    bytes4 private constant SELECTOR_SWAP_ANY_SENDER =
        bytes4(keccak256(
            "swapAnySender(uint256,uint256,uint256,(address,address,uint256),(address,address,uint256),(address,address,uint256),bytes)"
        ));

    /// @dev Local decode-only mirror of an AirSwap Order party tuple
    ///      (Signer/Sender/Affiliate share the shape). Purely for calldata
    ///      inspection inside validateUserOp — no external calls, no storage.
    struct OrderParty {
        address wallet;
        address token;
        uint256 amount;
    }

    /**
     * @dev v4 (P0-3) per-token rolling 24h budget — the "how much" bound.
     *      Caps are in RAW token units (the account has no oracle); the owner
     *      (or the server policy on the owner's behalf) sizes them per token.
     *      v4 E2: generation-tagged — consulted ONLY when `gen` equals the
     *      key's current budgetsGeneration.
     */
    struct TaggedBudget {
        uint128 dailyLimit; // max outflow of `token` per 24h window (raw units)
        uint128 spent; // spent in the current 24h window
        uint48 windowStart; // current 24h window start (unix seconds)
        bool configured; // false = NO cap bound for this token → settlement FAILS CLOSED
        uint256 gen; // generation the row was written under (E2)
    }

    /// @dev v4 E2: a generic generation-tagged boolean row (target/selector/
    ///      maker allowlists). Consulted ONLY when `gen` equals the CURRENT
    ///      generation of the row's group for the key — stale rows are
    ///      ignored at read time (lazy invalidation), never iterated-and-zeroed.
    struct TaggedFlag {
        bool allowed;
        uint256 gen;
    }

    mapping(address => SessionPolicy) public sessionPolicies;

    // ── v4 E2 (§2): policy generations ─────────────────────────────────────
    // PER-GROUP counters per key (the documented refinement of the doc's
    // per-key counter): one counter per ROW GROUP, so a sequential owner
    // configuration flow (policy → makers → caps) does not have each write
    // invalidate the previous group's rows at read time. The AUTHORIZATION
    // BINDING (below) covers the WHOLE tuple — any write for the key (in any
    // group) plus any boot-posture retarget invalidates in-flight signed
    // authorizations at both boundaries — so the doc's "every policy write
    // bumps it" observable (§5-B tests 1–8) holds exactly, while granular
    // owner configuration stays possible.
    uint256 private _makerPostureGeneration; // account-level boot-posture epoch (setDefaultSessionMaker)
    mapping(address => uint256) public policyGeneration; // targets + selectors rows
    mapping(address => uint256) public makersGeneration; // maker allowlist rows
    mapping(address => uint256) public budgetsGeneration; // token budget rows

    mapping(address => mapping(address => TaggedFlag)) public sessionTargetAllowed;
    mapping(address => mapping(bytes4 => TaggedFlag)) public sessionSelectorAllowed;

    /// @notice v4 (P0-3): boot-default session maker (see constructor).
    address public defaultSessionMaker;
    /// @notice v4 (P0-3): key => maker => maker may sign orders this key settles (E2: tagged).
    mapping(address => mapping(address => TaggedFlag)) public sessionMakerAllowed;
    /// @notice v4 (P0-3): key => the owner has configured an explicit maker list
    ///         (once true, the allowlist is authoritative and the boot default
    ///         no longer applies; an explicit EMPTY list = deny-all).
    mapping(address => bool) public sessionMakersConfigured;
    /// @notice v4 (P0-3): key => token => rolling 24h outflow budget (E2: tagged).
    mapping(address => mapping(address => TaggedBudget)) public sessionTokenBudgets;

    // ── v4 E2 (§2 round-two): authorization↔generation binding ────────────
    // Validation of a session op records (authorizing key, generation tuple)
    // under the op's CONTENT hash; execute()/executeBatch() re-verifies the
    // tuple before the inner call and consumes the binding. Owner ops write
    // nothing (the owner is the authority) and are unaffected.
    mapping(bytes32 => address) private _opAuthKey;
    mapping(bytes32 => bytes32) private _opAuthGen;

    event SessionPolicySet(
        address indexed key,
        uint48 expiry,
        uint128 dailyLimitWei,
        address[] targets,
        bytes4[] selectors
    );
    event SessionPolicyRevoked(address indexed key);
    event SessionSpend(address indexed key, uint256 value);
    event SessionMakersSet(address indexed key, address[] makers, bool allowed);
    event SessionTokenCapsSet(address indexed key, address[] tokens, uint128[] caps);
    event DefaultSessionMakerSet(address indexed previous, address indexed current);
    event SessionTokenSpend(address indexed key, address indexed token, uint256 amount);
    event PolicyGenerationBumped(address indexed key, uint256 generation);
    event MakerPostureGenerationBumped(uint256 generation);

    /**
     * @notice Owner (via execute()) grants `key` a session policy.
     * @param key           the delegated agent key
     * @param expiry        absolute expiry (unix seconds)
     * @param dailyLimitWei max native value per 24h window (0 = valueless calls only)
     * @param targets       allowlisted call targets (MUST be non-empty; the
     *                      account itself and the EntryPoint are rejected)
     * @param selectors     allowlisted top-level call selectors (non-empty)
     */
    function setSessionPolicy(
        address key,
        uint48 expiry,
        uint128 dailyLimitWei,
        address[] calldata targets,
        bytes4[] calldata selectors
    ) external onlyOwner {
        require(key != address(0) && key != owner, "INVALID_SESSION_KEY");
        require(expiry > block.timestamp, "EXPIRED_SESSION");
        require(targets.length > 0 && selectors.length > 0, "EMPTY_POLICY");
        // v4 E2 (§2): bump FIRST — the new entries are tagged with the NEW
        // generation; every entry from previous generations becomes unreadable
        // at read time (lazy invalidation — replacement cost is independent
        // of the old policy's size, §5-B test 5). A session key can never
        // reach this lane: it is owner/admin-lane only (§5-B test 3).
        _bumpPolicyGeneration(key);
        for (uint256 i = 0; i < targets.length; i++) {
            require(targets[i] != address(this) && targets[i] != address(_entryPoint), "PROTECTED_TARGET");
            sessionTargetAllowed[key][targets[i]] = TaggedFlag({allowed: true, gen: policyGeneration[key]});
        }
        for (uint256 i = 0; i < selectors.length; i++) {
            sessionSelectorAllowed[key][selectors[i]] = TaggedFlag({allowed: true, gen: policyGeneration[key]});
        }
        // Preserve running spend accounting across policy refreshes (§2
        // round-two: counters are cumulative across generations — a rotation
        // is never a budget refill, §5-B test 8).
        SessionPolicy storage existing = sessionPolicies[key];
        sessionPolicies[key] = SessionPolicy({
            expiry: expiry,
            dailyLimitWei: dailyLimitWei,
            spentTodayWei: existing.spentTodayWei,
            windowStart: existing.windowStart
        });
        emit SessionPolicySet(key, expiry, dailyLimitWei, targets, selectors);
    }

    /** @notice Owner kills a session key instantly. */
    function revokeSessionKey(address key) external onlyOwner {
        require(sessionPolicies[key].expiry != 0, "NOT_A_SESSION_KEY");
        delete sessionPolicies[key];
        // v4 E2 (§2): revoke bumps EVERY group's generation — ALL nested rows
        // for the key become unreadable at once (lazy invalidation retires
        // them at read time without clearing; a re-grant re-tags at the new
        // generation). Replaces the round-one orphaned-rows posture.
        _bumpPolicyGeneration(key);
        _bumpMakersGeneration(key);
        _bumpBudgetsGeneration(key);
        emit SessionPolicyRevoked(key);
    }

    /** @notice True when `signer` holds an active (unexpired) session policy. */
    function isSessionKeyActive(address signer) public view returns (bool) {
        SessionPolicy storage policy = sessionPolicies[signer];
        return policy.expiry != 0 && policy.expiry > block.timestamp;
    }

    /** @notice Remaining native budget for `key` in the current 24h window. */
    function sessionRemainingBudget(address key) public view returns (uint256) {
        SessionPolicy storage policy = sessionPolicies[key];
        if (policy.expiry == 0 || policy.expiry <= block.timestamp) return 0;
        if (block.timestamp >= policy.windowStart + SESSION_WINDOW) return policy.dailyLimitWei;
        if (policy.spentTodayWei >= policy.dailyLimitWei) return 0;
        return policy.dailyLimitWei - policy.spentTodayWei;
    }

    /* ---------------------------------------------------------------- */
    /* v4 (P0-3): maker allowlist + per-token caps — owner configuration  */
    /* ---------------------------------------------------------------- */

    /**
     * @notice Owner retargets the boot-default session maker. This is a BOOT
     *         DEFAULT, not a rule: set it to the relayer of the era, to any
     *         other maker, or to address(0) for a deny-all boot posture.
     *         Keys with an EXPLICIT maker list (setSessionMakers) are
     *         unaffected by this value.
     *         v4 E2 (§2, §5-B test 6): the boot posture is generation-guarded —
     *         a retarget bumps the ACCOUNT-level posture epoch, so in-flight
     *         authorizations validated under the previous posture are refused
     *         at the execution boundary (and re-validation fails: the boot
     *         check reads the live value).
     */
    function setDefaultSessionMaker(address maker) external onlyOwner {
        require(maker != address(this), "INVALID_DEFAULT_MAKER");
        emit DefaultSessionMakerSet(defaultSessionMaker, maker);
        defaultSessionMaker = maker;
        _makerPostureGeneration += 1;
        emit MakerPostureGenerationBumped(_makerPostureGeneration);
    }

    /**
     * @notice Owner sets the explicit maker list for `key`. FIRST call flips
     *         the key from boot-default posture to explicit-allowlist
     *         posture: afterwards ONLY the listed makers (when `allowed`) may
     *         sign orders this key settles. An explicit EMPTY list (or
     *         allowed=false) = deny-all. Idempotent; re-calling with a new
     *         list REPLACES the posture rows (revocation is the delete of a
     *         row, or revokeSessionKey for the whole key).
     *         v4 E2: the write bumps the key's makersGeneration — every prior
     *         maker row becomes unreadable (lazy invalidation).
     */
    function setSessionMakers(address key, address[] calldata makers, bool allowed) external onlyOwner {
        _bumpMakersGeneration(key);
        for (uint256 i = 0; i < makers.length; i++) {
            require(makers[i] != address(0), "INVALID_MAKER");
            sessionMakerAllowed[key][makers[i]] = TaggedFlag({allowed: allowed, gen: makersGeneration[key]});
        }
        sessionMakersConfigured[key] = true;
        emit SessionMakersSet(key, makers, allowed);
    }

    /**
     * @notice Owner binds per-token 24h outflow caps for `key`. A swap-shaped
     *         call whose sender token has NO configured cap FAILS CLOSED —
     *         issuing a settlement-capable session key REQUIRES bounding it.
     *         Caps are RAW token units (account stays oracle-free).
     *         v4 E2 (§2 round-two): the write bumps the key's
     *         budgetsGeneration and re-tags the rows at the new generation,
     *         but `spent` and `windowStart` are deliberately NOT touched —
     *         running spend accounting is CUMULATIVE across re-grants and
     *         generations (rotation ≠ budget refill; §5-B tests 2/8).
     */
    function setSessionTokenCaps(address key, address[] calldata tokens, uint128[] calldata caps) external onlyOwner {
        require(tokens.length == caps.length, "ARRAY_LENGTH_MISMATCH");
        _bumpBudgetsGeneration(key);
        for (uint256 i = 0; i < tokens.length; i++) {
            require(tokens[i] != address(0), "INVALID_TOKEN");
            TaggedBudget storage b = sessionTokenBudgets[key][tokens[i]];
            b.dailyLimit = caps[i];
            b.configured = true;
            b.gen = budgetsGeneration[key];
        }
        emit SessionTokenCapsSet(key, tokens, caps);
    }

    /** @notice Remaining outflow budget for (key, token) in the current 24h window. */
    function sessionRemainingTokenBudget(address key, address token) public view returns (uint256) {
        TaggedBudget storage b = sessionTokenBudgets[key][token];
        if (!b.configured || b.gen != budgetsGeneration[key]) return 0; // stale generation → fail closed
        if (block.timestamp >= b.windowStart + SESSION_WINDOW) return b.dailyLimit;
        if (b.spent >= b.dailyLimit) return 0;
        return b.dailyLimit - b.spent;
    }

    /**
     * @dev WHO bound. When the owner has configured an explicit maker list
     *      for `key`, only listed makers pass (E2: only rows at the CURRENT
     *      makersGeneration are consulted). Otherwise the BOOT posture
     *      applies: the order maker must equal the boot default (the
     *      canonical relayer injected at construction; 0 = deny-all). This
     *      kills the "fill an unknown maker's order" blind spot on day one
     *      with zero UX change, while the owner stays free to widen, retarget
     *      or deny at any time.
     */
    function _makerAllowed(address key, address maker) internal view returns (bool) {
        if (sessionMakersConfigured[key]) {
            TaggedFlag storage m = sessionMakerAllowed[key][maker];
            return m.allowed && m.gen == makersGeneration[key];
        }
        return maker != address(0) && maker == defaultSessionMaker;
    }

    /**
     * @dev HOW MUCH bound. Records `amount` of `token` against the key's
     *      rolling 24h budget. Unconfigured token OR stale-generation row →
     *      false (fail closed). Overflow-safe accounting (no add-then-check).
     */
    function _spendTokenBudget(address key, address token, uint256 amount) internal returns (bool) {
        TaggedBudget storage b = sessionTokenBudgets[key][token];
        if (!b.configured || b.gen != budgetsGeneration[key]) return false; // fail closed
        if (block.timestamp >= b.windowStart + SESSION_WINDOW) {
            b.windowStart = uint48(block.timestamp);
            b.spent = 0;
        }
        if (amount > b.dailyLimit) return false;
        if (b.spent > b.dailyLimit - amount) return false;
        b.spent = b.spent + uint128(amount);
        emit SessionTokenSpend(key, token, amount);
        return true;
    }

    /**
     * @dev v4 (P0-3) order-shape enforcement, called INSIDE
     *      validateUserOp's session branch (state-writing context). Any inner
     *      call carrying an AirSwap settlement selector is parsed and bound:
     *      the order's signer.wallet must pass the maker allowlist, and the
     *      order's sender outflow (sender.token / sender.amount — what the
     *      account GIVES) must fit the per-token budget. Non-swap-shaped
     *      calls pass through untouched (their risk is bounded by the
     *      target+selector allowlist and the E3 approval + settlement-
     *      authority refusals).
     *      Note: a swap() call with sender.wallet != this account cannot move
     *      THIS account's tokens (transferFrom pulls from the bound sender);
     *      the budget is still charged — conservative by design.
     */
    function _enforceOrderConstraints(address key, bytes memory data) internal returns (bool) {
        if (data.length < 4) return true;
        bytes4 selector;
        assembly ("memory-safe") {
            selector := mload(add(data, 32)) // first word; bytes4 takes the high 4 bytes
        }
        if (selector != SELECTOR_SWAP && selector != SELECTOR_SWAP_ANY_SENDER) return true;

        // AirSwap Order argument layout — FIXED positions, verified against
        // viem/ethers-encoded calldata (tool-results/verify-p0-3-extraction.mjs):
        // the three party tuples are STATIC ((address,address,uint256) — all
        // static members) so they are encoded IN PLACE with NO offsets; the
        // only dynamic argument is the trailing signature. Memory bytes layout
        // [len:32][payload], payload = [selector:4][13 head words][sig tail]:
        //   w0 nonce        w1 expiry        w2 protocolFee
        //   w3 signer.wallet w4 signer.token  w5 signer.amount
        //   w6 sender.wallet w7 sender.token  w8 sender.amount  ← the OUTFLOW
        //   w9-w11 affiliate  w12 signature offset
        // Nothing attacker-controlled is dereferenced: fixed words + one
        // length check, garbage input fails the policy (SIG_VALIDATION_FAILED)
        // and never reverts.
        if (data.length < 4 + 13 * 32) return false; // head must be complete
        address maker;
        address outToken;
        uint256 outAmount;
        assembly ("memory-safe") {
            let base := add(data, 36) // payload byte 4 = head word 0 (nonce)
            maker := and(
                mload(add(base, 96)), // w3 = signer.wallet
                0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF // low 160 bits (right-aligned)
            )
            outToken := and(
                mload(add(base, 224)), // w7 = sender.token
                0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF
            )
            outAmount := mload(add(base, 256)) // w8 = sender.amount
        }
        // WHO bound: the order maker must be owner-allowlisted for this key
        // (or the boot default maker on an unconfigured key).
        if (!_makerAllowed(key, maker)) return false;
        // HOW MUCH bound: the sender outflow (what the account GIVES) must fit
        // the key's rolling 24h budget for that token — unconfigured fails closed.
        return _spendTokenBudget(key, outToken, outAmount);
    }

    /**
     * @dev Session-key validation branch (called only when the signature does
     *      NOT recover to the owner). Returns SIG_VALIDATION_FAILED instead of
     *      reverting, so signature simulation semantics match upstream.
     */
    function _validateSessionSignature(
        address signer,
        PackedUserOperation calldata userOp
    ) internal returns (uint256 validationData) {
        SessionPolicy storage policy = sessionPolicies[signer];
        if (policy.expiry == 0 || policy.expiry <= block.timestamp) return SIG_VALIDATION_FAILED;

        bytes calldata callData = userOp.callData;
        if (callData.length < 4) return SIG_VALIDATION_FAILED;
        bytes4 selector = bytes4(callData[:4]);

        uint256 totalValue;
        if (selector == SELECTOR_EXECUTE) {
            (address dest, uint256 value, bytes memory inner) = abi.decode(
                callData[4:],
                (address, uint256, bytes)
            );
            if (!_sessionCallAllowed(signer, dest, value, inner)) return SIG_VALIDATION_FAILED;
            if (!_enforceOrderConstraints(signer, inner)) return SIG_VALIDATION_FAILED; // v4 P0-3
            totalValue = value;
        } else if (selector == SELECTOR_EXECUTE_BATCH) {
            (address[] memory dests, uint256[] memory values, bytes[] memory datas) = abi.decode(
                callData[4:],
                (address[], uint256[], bytes[])
            );
            if (dests.length != datas.length) return SIG_VALIDATION_FAILED;
            for (uint256 i = 0; i < dests.length; i++) {
                uint256 v = values.length == 0 ? 0 : values[i];
                if (!_sessionCallAllowed(signer, dests[i], v, datas[i])) return SIG_VALIDATION_FAILED;
                if (!_enforceOrderConstraints(signer, datas[i])) return SIG_VALIDATION_FAILED; // v4 P0-3
                totalValue += v;
            }
        } else {
            // Session keys may ONLY drive execute()/executeBatch().
            return SIG_VALIDATION_FAILED;
        }

        // Daily native-spend accounting with 24h window rollover. Failure
        // returns SIG_VALIDATION_FAILED (not revert) — identical semantics to
        // an invalid signature; the EntryPoint then rejects the op.
        if (block.timestamp >= policy.windowStart + SESSION_WINDOW) {
            policy.windowStart = uint48(block.timestamp);
            policy.spentTodayWei = 0;
        }
        if (totalValue > 0) {
            require(totalValue <= type(uint128).max, "SESSION_VALUE_OVERFLOW");
            uint128 spent = policy.spentTodayWei + uint128(totalValue);
            if (spent > policy.dailyLimitWei) return SIG_VALIDATION_FAILED;
            policy.spentTodayWei = spent;
            emit SessionSpend(signer, totalValue);
        }

        // v4 E2 (§2 round-two): BIND the validated op to the generation tuple
        // the authorization was evaluated under. The execution boundary
        // (_checkOpGeneration, called from execute/executeBatch on the
        // EntryPoint path) re-verifies the tuple before the inner call — an
        // authorization that slips past validation under generation N is
        // STILL refused at execution if any relevant generation moved
        // (rotation op earlier in the same handleOps bundle; §5-B tests 4/7).
        bytes32 opHash = _opContentHash(userOp.callData);
        _opAuthKey[opHash] = signer;
        _opAuthGen[opHash] = _generationTupleHash(signer);

        // Enforce the policy expiry through the EntryPoint's own time-range
        // check (validationData.validUntil) — defense in depth.
        return _packValidationData(false, policy.expiry, 0);
    }

    /**
     * @dev Per-call policy check: target allowlisted AND selector allowlisted
     *      (E2: each row consulted ONLY at its group's current generation),
     *      and — v4 E3 (§3) — approval authority is REFUSED UNCONDITIONALLY
     *      on the session lane; settlement AUTHORITY-ROW selectors likewise
     *      (v4 E3 extension, F4 wave — see below).
     */
    function _sessionCallAllowed(
        address key,
        address target,
        uint256 value,
        bytes memory data
    ) internal view returns (bool) {
        uint256 gen = policyGeneration[key];
        TaggedFlag storage t = sessionTargetAllowed[key][target];
        if (!t.allowed || t.gen != gen) return false;
        if (data.length < 4) return value == 0 && data.length == 0; // plain transfer
        bytes4 selector;
        assembly ("memory-safe") {
            selector := mload(add(data, 32)) // first word; bytes4 takes the high 4 bytes
        }
        TaggedFlag storage s = sessionSelectorAllowed[key][selector];
        if (!s.allowed || s.gen != gen) return false;
        if (
            selector == SELECTOR_APPROVE ||
            selector == SELECTOR_INCREASE_ALLOWANCE ||
            selector == SELECTOR_SET_APPROVAL_FOR_ALL
        ) {
            // v4 E3 (§3, round-two amendment): session keys carry NO approval
            // authority — UNCONDITIONAL in the first mainnet generation, and
            // NO policy grade reachable from the shipped artifacts grants it.
            // The allowlist grants above are deliberately irrelevant here:
            // even a policy that allowlists approve() and the settlement
            // spender is refused (§5-C tests 1/2). An ERC-20 approval is a
            // STANDING authorization to a spender; the per-swap bounds
            // (targets, selectors, caps) do not constrain what that spender
            // can later pull, so a session key that may approve() bypasses
            // the policy bound without ever submitting a swap. Settlement
            // allowances are OWNER-side standing grants (owner authority is
            // absolute; §5-C test 4). A FUTURE approval-capable policy grade
            // is a separate reviewed contract-generation change, constrained
            // on-chain and required to be an explicit (target, selector)
            // PAIRED allowlist table — never a bare target allowlist — with
            // the standing allowance governed by the same per-token cap that
            // governs swaps.
            return false;
        }
        // v4 E3 extension (F4 wave, 2026-12-25 Morpho governance red-team):
        // the settlement contract's AUTHORITY-ROW selectors are refused
        // UNCONDITIONALLY — allowlist grants above are deliberately
        // irrelevant. authorizeSigner(attacker, true) executes with
        // msg.sender == this account, so it writes
        // authorizedSigner[account][attacker]: a STANDING signing
        // authorization over the account. A delegate so granted signs ANY
        // order as this account — outside the maker allowlist (WHO) and the
        // per-token caps (HOW MUCH) — and the grant is invisible to
        // _enforceOrderConstraints (it is not swap-shaped calldata).
        // authorizeSender(attacker, true) likewise mints a standing pull
        // right over the account's settlement allowance; the revoke variants
        // would let a compromised key disrupt the OWNER-configured
        // delegation lanes. Authority rows are owner-managed standing state
        // (§5-D battery).
        if (
            selector == SEL_AUTHORIZE_SENDER ||
            selector == SEL_AUTHORIZE_SIGNER ||
            selector == SEL_AUTHORIZE_SENDER_ADDR ||
            selector == SEL_AUTHORIZE_SIGNER_ADDR ||
            selector == SEL_REVOKE_SENDER ||
            selector == SEL_REVOKE_SIGNER ||
            selector == SEL_AUTHORIZE_UPSTREAM ||
            selector == SEL_REVOKE_UPSTREAM
        ) {
            return false;
        }
        return true;
    }

    /* ------------------------------------------------------------------ */
    /* v4 E2 (§2 round-two): the authorization↔generation binding          */
    /* ------------------------------------------------------------------ */

    /// @dev The generation tuple an authorization is evaluated under: the
    ///      key's per-group counters + the account-level boot-posture epoch.
    ///      ANY policy write for the key (replace/revoke/retarget in any
    ///      group) or any boot-posture retarget moves the tuple → in-flight
    ///      authorizations are refused at BOTH boundaries. This is the
    ///      "equivalent signed structure" realization of the doc's binding
    ///      requirement: the session key's signature binds the KEY (recovery),
    ///      and the account binds the GENERATION TUPLE state-side at validation
    ///      and re-verifies it at execution — an authorization that cannot
    ///      execute under the generation tuple it was validated under is
    ///      refused. (Putting the tuple INSIDE the signed digest is impossible
    ///      without knowing the signer before recovery — the digest would have
    ///      to depend on the per-key counters it is recovering.)
    function _generationTupleHash(address key) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                policyGeneration[key],
                makersGeneration[key],
                budgetsGeneration[key],
                _makerPostureGeneration
            )
        );
    }

    /// @dev Content hash of the authorized op — computed identically at
    ///      validation (memory-decoded callData) and at the execution boundary
    ///      (the execute/executeBatch args). Hashing the INNER bytes (not the
    ///      ABI encoding) keeps the memory and calldata forms identical.
    function _opContentHash(bytes calldata callData) internal pure returns (bytes32) {
        bytes4 selector = bytes4(callData[:4]);
        if (selector == SELECTOR_EXECUTE) {
            (address dest, uint256 value, bytes memory inner) = abi.decode(
                callData[4:],
                (address, uint256, bytes)
            );
            return keccak256(abi.encode(dest, value, keccak256(inner)));
        }
        (address[] memory dests, uint256[] memory values, bytes[] memory datas) = abi.decode(
            callData[4:],
            (address[], uint256[], bytes[])
        );
        return keccak256(abi.encode(dests, values, datas));
    }

    /// @dev Execution-boundary generation check (EntryPoint path only). A
    ///      binding absent → owner op or unbound content → no session check.
    ///      A binding present → the authorizing key's generation tuple MUST
    ///      still match the one the op was validated under, or the execution
    ///      reverts (fail-closed; the EntryPoint records the op failure).
    ///      The binding is consumed on execution (bounded storage; a
    ///      re-validated op rewrites it). DOCUMENTED RESIDUAL: two
    ///      IDENTICAL-content session ops inside ONE handleOps bundle — the
    ///      first execution consumes the binding and the second executes
    ///      unchecked. Closed for every single-op bundle and for all
    ///      distinct-content bundles; the validation boundary remains
    ///      airtight in all cases (§5-B tests 4/7).
    function _checkOpGeneration(bytes32 opHash) internal {
        address key = _opAuthKey[opHash];
        if (key == address(0)) return;
        if (_generationTupleHash(key) != _opAuthGen[opHash]) {
            revert("STALE_SESSION_GENERATION");
        }
        delete _opAuthKey[opHash];
        delete _opAuthGen[opHash];
    }

    /* ------------------------------------------------------------------ */
    /* v4 E2 (§2): generation bump helpers (owner/admin-lane only — every  */
    /* caller of these is `onlyOwner`; a session key can never bump or     */
    /* rewind its own policy generation, §5-B test 3).                     */
    /* ------------------------------------------------------------------ */

    function _bumpPolicyGeneration(address key) internal {
        policyGeneration[key] += 1;
        emit PolicyGenerationBumped(key, policyGeneration[key]);
    }

    function _bumpMakersGeneration(address key) internal {
        makersGeneration[key] += 1;
        emit PolicyGenerationBumped(key, makersGeneration[key]);
    }

    function _bumpBudgetsGeneration(address key) internal {
        budgetsGeneration[key] += 1;
        emit PolicyGenerationBumped(key, budgetsGeneration[key]);
    }
}
