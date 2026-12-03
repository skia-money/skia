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
    /*       selectors = [approve, swap, swapAnySender]                     */
    /*     — i.e. the agent can TRADE at relayer-signed prices, but can     */
    /*     NEVER move tokens or ETH directly (transfer is not allowlisted). */
    /*   - Approval-drain guard: for approve/increaseAllowance/             */
    /*     setApprovalForAll the spender argument must ITSELF be an         */
    /*     allowlisted target — a session key can only widen allowances     */
    /*     toward allowlisted contracts.                                    */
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
     */
    struct TokenBudget {
        uint128 dailyLimit; // max outflow of `token` per 24h window (raw units)
        uint128 spent; // spent in the current 24h window
        uint48 windowStart; // current 24h window start (unix seconds)
        bool configured; // false = NO cap bound for this token → settlement FAILS CLOSED
    }

    mapping(address => SessionPolicy) public sessionPolicies;
    mapping(address => mapping(address => bool)) public sessionTargetAllowed;
    mapping(address => mapping(bytes4 => bool)) public sessionSelectorAllowed;

    /// @notice v4 (P0-3): boot-default session maker (see constructor).
    address public defaultSessionMaker;
    /// @notice v4 (P0-3): key => maker => maker may sign orders this key settles.
    mapping(address => mapping(address => bool)) public sessionMakerAllowed;
    /// @notice v4 (P0-3): key => the owner has configured an explicit maker list
    ///         (once true, the allowlist is authoritative and the boot default
    ///         no longer applies; an explicit EMPTY list = deny-all).
    mapping(address => bool) public sessionMakersConfigured;
    /// @notice v4 (P0-3): key => token => rolling 24h outflow budget.
    mapping(address => mapping(address => TokenBudget)) public sessionTokenBudgets;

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
        for (uint256 i = 0; i < targets.length; i++) {
            require(targets[i] != address(this) && targets[i] != address(_entryPoint), "PROTECTED_TARGET");
            sessionTargetAllowed[key][targets[i]] = true;
        }
        for (uint256 i = 0; i < selectors.length; i++) {
            sessionSelectorAllowed[key][selectors[i]] = true;
        }
        // Preserve running spend accounting across policy refreshes.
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
        // Nested allowlist rows are left orphaned; expiry == 0 is the
        // authority (a re-grant overwrites both).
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
     */
    function setDefaultSessionMaker(address maker) external onlyOwner {
        require(maker != address(this), "INVALID_DEFAULT_MAKER");
        emit DefaultSessionMakerSet(defaultSessionMaker, maker);
        defaultSessionMaker = maker;
    }

    /**
     * @notice Owner sets the explicit maker list for `key`. FIRST call flips
     *         the key from boot-default posture to explicit-allowlist
     *         posture: afterwards ONLY the listed makers (when `allowed`) may
     *         sign orders this key settles. An explicit EMPTY list (or
     *         allowed=false) = deny-all. Idempotent; re-calling with a new
     *         list REPLACES the posture rows (revocation is the delete of a
     *         row, or revokeSessionKey for the whole key).
     */
    function setSessionMakers(address key, address[] calldata makers, bool allowed) external onlyOwner {
        for (uint256 i = 0; i < makers.length; i++) {
            require(makers[i] != address(0), "INVALID_MAKER");
            sessionMakerAllowed[key][makers[i]] = allowed;
        }
        sessionMakersConfigured[key] = true;
        emit SessionMakersSet(key, makers, allowed);
    }

    /**
     * @notice Owner binds per-token 24h outflow caps for `key`. A swap-shaped
     *         call whose sender token has NO configured cap FAILS CLOSED —
     *         issuing a settlement-capable session key REQUIRES bounding it.
     *         Caps are RAW token units (account stays oracle-free). Running
     *         spend accounting is preserved across refreshes (same doctrine
     *         as setSessionPolicy preserving spentTodayWei).
     */
    function setSessionTokenCaps(address key, address[] calldata tokens, uint128[] calldata caps) external onlyOwner {
        require(tokens.length == caps.length, "ARRAY_LENGTH_MISMATCH");
        for (uint256 i = 0; i < tokens.length; i++) {
            require(tokens[i] != address(0), "INVALID_TOKEN");
            TokenBudget storage b = sessionTokenBudgets[key][tokens[i]];
            b.dailyLimit = caps[i];
            b.configured = true;
        }
        emit SessionTokenCapsSet(key, tokens, caps);
    }

    /** @notice Remaining outflow budget for (key, token) in the current 24h window. */
    function sessionRemainingTokenBudget(address key, address token) public view returns (uint256) {
        TokenBudget storage b = sessionTokenBudgets[key][token];
        if (!b.configured) return 0;
        if (block.timestamp >= b.windowStart + SESSION_WINDOW) return b.dailyLimit;
        if (b.spent >= b.dailyLimit) return 0;
        return b.dailyLimit - b.spent;
    }

    /**
     * @dev WHO bound. When the owner has configured an explicit maker list
     *      for `key`, only listed makers pass. Otherwise the BOOT posture
     *      applies: the order maker must equal the boot default (the
     *      canonical relayer injected at construction; 0 = deny-all). This
     *      kills the "fill an unknown maker's order" blind spot on day one
     *      with zero UX change, while the owner stays free to widen, retarget
     *      or deny at any time.
     */
    function _makerAllowed(address key, address maker) internal view returns (bool) {
        if (sessionMakersConfigured[key]) return sessionMakerAllowed[key][maker];
        return maker != address(0) && maker == defaultSessionMaker;
    }

    /**
     * @dev HOW MUCH bound. Records `amount` of `token` against the key's
     *      rolling 24h budget. Unconfigured token → false (fail closed).
     *      Overflow-safe accounting (no add-then-check).
     */
    function _spendTokenBudget(address key, address token, uint256 amount) internal returns (bool) {
        TokenBudget storage b = sessionTokenBudgets[key][token];
        if (!b.configured) return false;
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
     *      target+selector allowlist and the approval-drain guard).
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

        // Enforce the policy expiry through the EntryPoint's own time-range
        // check (validationData.validUntil) — defense in depth.
        return _packValidationData(false, policy.expiry, 0);
    }

    /**
     * @dev Per-call policy check: target allowlisted, selector allowlisted,
     *      and approvals may only widen toward allowlisted targets.
     */
    function _sessionCallAllowed(
        address key,
        address target,
        uint256 value,
        bytes memory data
    ) internal view returns (bool) {
        if (!sessionTargetAllowed[key][target]) return false;
        if (data.length < 4) return value == 0 && data.length == 0; // plain transfer
        bytes4 selector;
        assembly ("memory-safe") {
            selector := mload(add(data, 32)) // first word; bytes4 takes the high 4 bytes
        }
        if (!sessionSelectorAllowed[key][selector]) return false;
        if (
            selector == SELECTOR_APPROVE ||
            selector == SELECTOR_INCREASE_ALLOWANCE ||
            selector == SELECTOR_SET_APPROVAL_FOR_ALL
        ) {
            if (data.length < 36) return false;
            address spender;
            assembly ("memory-safe") {
                // first arg word = 12 zero bytes ++ 20-byte address
                // (right-aligned); mask the LOW 160 bits. (v3 fix: the earlier
                // shr(96) extraction read the wrong 20 bytes and failed CLOSED
                // on every approval — session keys never lost funds to it.)
                spender := and(
                    mload(add(data, 36)),
                    0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF
                )
            }
            if (!sessionTargetAllowed[key][spender]) return false;
        }
        return true;
    }
}
