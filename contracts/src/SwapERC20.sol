// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Selector + encodeCall anchor only — settlement never makes typed
///      calls against this interface (F4: transfers ride the low-level
///      _callBool wrapper), so USDT-class tokens that return no data settle
///      fine.
interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/**
 * @title SwapERC20 — Skia testnet settlement contract
 *
 * An AirSwap SwapERC20 v4 DOMAIN-COMPATIBLE settlement contract for the Skia
 * testnet milestone. Orders are EIP-712 typed data signed over the domain
 * {name: "SwapERC20", version: "4", chainId, verifyingContract}, with Order
 * struct/typehashes byte-identical to the Skia relayer (src/lib/server/order-crypto.ts):
 *
 *   Order     = nonce, expiry, protocolFee, Signer signer, Sender sender, Affiliate affiliate
 *   Signer    = wallet, token, amount
 *   Sender    = wallet, token, amount
 *   Affiliate = wallet, token, amount
 *
 * Entry points (mirroring Skia reveal semantics):
 *   - swap(): the order binds a specific sender; only that sender (or an
 *     address authorized by the SENDER) may settle it.
 *   - swapAnySender(): the order was signed with sender.wallet == address(0)
 *     (permissionless maker order — any taker may reveal); the CALLER is the
 *     taker (receives signer.token, pays sender.token). The signature is
 *     verified against the order AS SIGNED, with the zero-address sender —
 *     exactly the relayer's `signedSenderWallet` override semantics in
 *     verifyOrderSignature().
 *
 * Both entry points take protocolFee explicitly (it is part of the signed
 * Order, so a caller cannot tamper with it; on-chain check: <= MAX_PROTOCOL_FEE).
 *
 * Fee model (AirSwap v4): protocolFee is carried INSIDE the signed order in
 * basis points and is charged to the SIGNER in the signer token, ON TOP of
 * signerAmount (signer pays signerAmount + feeAmount, where
 * feeAmount = signerAmount * protocolFee / 10000, capped at MAX_PROTOCOL_FEE).
 *
 * SP-08 CONTRACT SEMANTICS (2026-12-21) —
 * docs/workstreams/contract-semantics-decisions.md is the arbiter; the §1
 * decision (Design A) is implemented here under gate E1:
 *   - MAKER-SCOPED NONCES — the nonce bitmap is keyed to the order's SIGNER
 *     (the maker whose wallet the signature commits), NOT the taker/caller.
 *     One fill burns one nonce GLOBALLY for that maker: a second settlement
 *     of the same signed order reverts no matter which address presents it.
 *     (E1 ran verify-first per protocol and the verification CONFIRMED the
 *     shipped fork keyed the bitmap to the taker/caller: the same
 *     permissionless order settled once per distinct taker while EVERY fill
 *     pulled signerAmount (+ fee) from the maker — a multi-fill drain, and
 *     maker-controlled cancellation did not exist. See §1 [E1 verification]
 *     in the decisions doc. The gap means E1 is an initCode change, not a
 *     documentation-only pass.)
 *   - MAKER-CONTROLLED CANCELLATION — cancel(nonces[]) and the cancelUpTo
 *     watermark act on the CALLER's own (maker-keyed) nonce space. Because
 *     fills consult ONLY the maker's space, no sender-side or relayer-side
 *     cancellation lane exists: a non-maker's write cannot void any maker's
 *     orders (map keying IS the enforcement — there is no maker registry a
 *     revert could check against; §5-A rows 5/8 are effect-based, [E1
 *     precision]).
 *   - A REVERTED fill never consumes the nonce (the EVM rolls the nonce
 *     mutation back with the rest of the state); a CONSUMED nonce stays
 *     consumed past its expiry (no expiry-replay). The §5-A battery:
 *     contracts/test/SwapERC20NonceSemantics.t.sol.
 *
 * SPSEC (2026-12-18 private disclosure, Delynith Security — fixed before the
 * first mainnet broadcast; Finding 1 CRITICAL + Finding 3b):
 *   - F1: the swap() sender-authorization check was keyed to the SIGNER
 *     (`authorizedSender[signer.wallet][msg.sender]`) while authorizeSender()
 *     writes `authorizedSender[msg.sender][account]` (sender-keyed, upstream
 *     v4 shape). The two keys never meet, so the mapping was dead code — and
 *     worse, an attacker could SELF-authorize under the signer key
 *     (`authorizeSender(M, true)` sets authorizedSender[M][M]) then present a
 *     self-signed order with signer.wallet = M and sender.wallet = victim:
 *     the check passed and _settle pulled sender.token from the victim's
 *     STANDING APPROVAL to the settlement contract. Fixed by keying the read
 *     to the SENDER (the party whose approval is being exercised):
 *     `authorizedSender[sender.wallet][msg.sender]` — the sender grants a
 *     taker the right to settle orders that pull from the sender's wallet.
 *     Battery: contracts/test/SwapERC20SenderAuthorization.t.sol.
 *   - F3b: swap()/swapAnySender() were payable while the contract has NO
 *     receive()/fallback() and NO native-extraction path — any attached ETH
 *     was permanently stranded. Both entry points are now non-payable
 *     (settlement is ERC-20-only, and the sponsorship policy additionally
 *     rejects value-carrying settlement ops).
 *
 * F4 (2026-12-25 Morpho governance pre-rollout review — R1 token hardening):
 *   _settle()'s three transferFrom sites used a STRICT typed interface —
 *   `IERC20.transferFrom(...) returns (bool)` under require — which reverts
 *   at ABI decode on tokens that return ZERO returndata on success
 *   (USDT-class). The deleted "testnet token set is known-standard
 *   MockERC20s" comment admitted the assumption; the launch venue set is
 *   wider than the testnet mocks, so the assumption had to go BEFORE the
 *   first mainnet broadcast (folding the fix into the pre-broadcast wave
 *   absorbs the initCodeHash change into the same generation cascade,
 *   instead of moving settlement addresses after the venue is live). All
 *   three sites now route through a self-contained `_callBool` wrapper
 *   (upstream v4's SafeTransferLib posture — no OpenZeppelin):
 *     success AND code present AND (returndata empty OR decodes to true).
 *   Behavior matrix:
 *     - bool-returning tokens (standard ERC20 / MockERC20): IDENTICAL
 *       outcomes and revert strings;
 *     - zero-return tokens (USDT-class): previously UNSETTLEABLE (typed
 *       decode revert) — now settle;
 *     - false-returning tokens: still fail closed, uniform per-site reason
 *       (SIGNER/FEE/SENDER_TRANSFER_FAILED);
 *     - reverting tokens: fail closed, own reason masked (Solmate/OZ
 *       posture);
 *     - codeless token addresses: still fail closed (the code guard keeps
 *       the pre-fix typed-call posture — without it, empty returndata from
 *       a dead address would read as success);
 *     - a failed fill reverts ATOMICALLY — the nonce burn rolls back (E1
 *       §1: a reverted fill never consumes the nonce).
 *   Battery: contracts/test/SwapERC20TokenCompatibility.t.sol.
 *
 * Testnet implementation notes: deliberately self-contained (no OpenZeppelin);
 * dynamic domain separator (always follows block.chainid); simplified
 * authorization model (boolean grants, no expiry variants); gas-bounded
 * cancelUpTo; malleability-guarded signatures (EIP-2 s-value bound).
 */
contract SwapERC20 {
    /* ------------------------------------------------------------------ */
    /* Domain                                                              */
    /* ------------------------------------------------------------------ */

    string public constant DOMAIN_NAME = "SwapERC20";
    string public constant DOMAIN_VERSION = "4";

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    /**
     * @notice Computed against the CURRENT block.chainid (differs from the
     *         deployed-at snapshot in the real AirSwap v4 — testnet
     *         simplification that is always correct on the live chain).
     */
    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(
                DOMAIN_TYPEHASH,
                keccak256(bytes(DOMAIN_NAME)),
                keccak256(bytes(DOMAIN_VERSION)),
                block.chainid,
                address(this)
            )
        );
    }

    /* ------------------------------------------------------------------ */
    /* Structs + typehashes (MUST match order-crypto.ts SWAP_ERC20_TYPES)  */
    /* ------------------------------------------------------------------ */

    struct Signer {
        address wallet;
        address token;
        uint256 amount;
    }

    struct Sender {
        address wallet;
        address token;
        uint256 amount;
    }

    struct Affiliate {
        address wallet;
        address token;
        uint256 amount;
    }

    struct Order {
        uint256 nonce;
        uint256 expiry;
        uint256 protocolFee;
        Signer signer;
        Sender sender;
        Affiliate affiliate;
    }

    bytes32 public constant SIGNER_TYPEHASH =
        keccak256("Signer(address wallet,address token,uint256 amount)");
    bytes32 public constant SENDER_TYPEHASH =
        keccak256("Sender(address wallet,address token,uint256 amount)");
    bytes32 public constant AFFILIATE_TYPEHASH =
        keccak256("Affiliate(address wallet,address token,uint256 amount)");
    // EIP-712 encodeType canonical order: the Order struct first, then all
    // REFERENCED STRUCT TYPES SORTED ALPHABETICALLY (Affiliate, Sender, Signer).
    // viem/ethers sort referenced types when building the typed-data string, so
    // the signer-side (order-crypto.ts via viem) effective typehash uses THIS
    // ordering — the contract must match it byte-for-byte or ecrecover fails.
    bytes32 public constant ORDER_TYPEHASH = keccak256(
        "Order(uint256 nonce,uint256 expiry,uint256 protocolFee,Signer signer,Sender sender,Affiliate affiliate)"
        "Affiliate(address wallet,address token,uint256 amount)"
        "Sender(address wallet,address token,uint256 amount)"
        "Signer(address wallet,address token,uint256 amount)"
    );

    /* ------------------------------------------------------------------ */
    /* Constants + state                                                   */
    /* ------------------------------------------------------------------ */

    uint256 public constant FEE_DIVISOR = 10_000;
    uint256 public constant MAX_PROTOCOL_FEE = 1_000; // 10% cap, bps
    uint256 public constant MAX_CANCEL_UPTO = 1_000_000; // bounds the cancelUpTo loop

    address public owner;
    address public feeWallet;

    /// @notice sender wallet => taker => taker may settle orders that bind
    ///         this sender wallet (pulling sender.token from the sender's
    ///         standing approval). SPSEC F1 (2026-12-18 Delynith): the key is
    ///         the SENDER — the party whose approval is exercised — matching
    ///         authorizeSender()'s write below and upstream SwapERC20 v4's
    ///         senderAuthorized[sender][taker] shape. (The pre-fix read was
    ///         keyed to the SIGNER — dead code relative to this write, and
    ///         the root of the self-authorization drain.)
    mapping(address => mapping(address => bool)) public authorizedSender;
    /// @notice signer => delegate => delegate may sign orders on behalf of signer.
    mapping(address => mapping(address => bool)) public authorizedSigner;

    /// @notice MAKER => nonce bucket (256 nonces per bucket) => bits of used
    ///         nonces. v4 E1 (§1 Design A): the nonce space is PER MAKER — the
    ///         party whose wallet the signature commits. Fills burn
    ///         (signer.wallet, nonce); one fill consumes the order GLOBALLY
    ///         for that maker, and any second presentation reverts.
    mapping(address => mapping(uint256 => uint256)) public nonceBitmap;

    bool private _locked;

    /* ------------------------------------------------------------------ */
    /* Events                                                              */
    /* ------------------------------------------------------------------ */

    event Swap(
        uint256 indexed nonce,
        address indexed signerWallet,
        address signerToken,
        uint256 signerAmount,
        uint256 protocolFeeAmount,
        address indexed senderWallet,
        address senderToken,
        uint256 senderAmount,
        address affiliateWallet,
        address sender,
        uint256 blockNumber
    );
    event Cancel(uint256 indexed nonce, address indexed makerWallet);
    event CancelUpTo(uint256 indexed nonce, address indexed makerWallet);
    event SetAuthorizations(address indexed signerWallet, address indexed account, bool authorized);
    event FeeWalletUpdated(address previousFeeWallet, address newFeeWallet);
    event OwnershipTransferred(address previousOwner, address newOwner);

    constructor(address _feeWallet) {
        require(_feeWallet != address(0), "INVALID_FEE_WALLET");
        owner = msg.sender;
        feeWallet = _feeWallet;
        emit OwnershipTransferred(address(0), msg.sender);
        emit FeeWalletUpdated(address(0), _feeWallet);
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "UNAUTHORIZED");
        _;
    }

    modifier nonReentrant() {
        require(!_locked, "REENTRANCY");
        _locked = true;
        _;
        _locked = false;
    }

    /* ------------------------------------------------------------------ */
    /* Order hashing                                                       */
    /* ------------------------------------------------------------------ */

    function hashSigner(Signer memory signer) public pure returns (bytes32) {
        return keccak256(abi.encode(SIGNER_TYPEHASH, signer.wallet, signer.token, signer.amount));
    }

    function hashSender(Sender memory sender) public pure returns (bytes32) {
        return keccak256(abi.encode(SENDER_TYPEHASH, sender.wallet, sender.token, sender.amount));
    }

    function hashAffiliate(Affiliate memory affiliate) public pure returns (bytes32) {
        return keccak256(abi.encode(AFFILIATE_TYPEHASH, affiliate.wallet, affiliate.token, affiliate.amount));
    }

    /// @notice Inner struct hash (the EIP-712 encoded Order without the domain).
    function hashOrderCore(Order memory order) public pure returns (bytes32) {
        return keccak256(
            abi.encode(
                ORDER_TYPEHASH,
                order.nonce,
                order.expiry,
                order.protocolFee,
                hashSigner(order.signer),
                hashSender(order.sender),
                hashAffiliate(order.affiliate)
            )
        );
    }

    /// @notice Full EIP-712 digest the maker signs.
    function hashOrder(Order memory order) public view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), hashOrderCore(order)));
    }

    /* ------------------------------------------------------------------ */
    /* Nonce bitmap                                                        */
    /* ------------------------------------------------------------------ */

    /// @notice True when `maker`'s nonce `nonce` is consumed (filled or
    ///         cancelled). v4 E1 (§1 Design A): keyed to the MAKER.
    function nonceUsed(address maker, uint256 nonce) public view returns (bool) {
        return (nonceBitmap[maker][nonce >> 8] >> (nonce & 0xff)) & 1 == 1;
    }

    /* ------------------------------------------------------------------ */
    /* Settlement                                                          */
    /* ------------------------------------------------------------------ */

    /**
     * @notice Settle a sender-bound order. Caller must be the bound sender
     *         (or a party the SENDER authorized — SPSEC F1: keyed to
     *         sender.wallet, not signer.wallet). sender.wallet MUST NOT be
     *         address(0).
     * @dev Non-payable (SPSEC F3b): settlement is ERC-20-only and the
     *      contract has no native-extraction path — payable here would
     *      permanently strand any attached ETH.
     */
    function swap(
        uint256 nonce,
        uint256 expiry,
        uint256 protocolFee,
        Signer memory signer,
        Sender memory sender,
        Affiliate memory affiliate,
        bytes memory signature
    ) external nonReentrant {
        require(sender.wallet != address(0), "INVALID_SENDER");
        require(
            msg.sender == sender.wallet || authorizedSender[sender.wallet][msg.sender],
            "UNAUTHORIZED"
        );
        _settle(nonce, expiry, protocolFee, signer, sender, affiliate, signature, sender.wallet);
    }

    /**
     * @notice Settle a PERMISSIONLESS order (sender.wallet == address(0) in the
     *         signed order). The caller becomes the taker: they receive
     *         signer.token and pay sender.token. v4 E1: the nonce burns under
     *         the MAKER's bitmap — the first settlement consumes the order
     *         GLOBALLY and a second taker cannot re-fill it. (The pre-E1
     *         per-taker bitmap let distinct takers each settle the same signed
     *         order while every fill pulled signerAmount + fee from the maker
     *         — a multi-fill drain; §1 [E1 verification] in the decisions doc.)
     *         Front-running a permissionless order (one taker revealing before
     *         another) is inherent to first-price any-sender semantics and is
     *         managed by the maker's expiry and cancel lanes, not by nonce
     *         scoping.
     */
    /// @dev Non-payable (SPSEC F3b) — same rationale as swap().
    function swapAnySender(
        uint256 nonce,
        uint256 expiry,
        uint256 protocolFee,
        Signer memory signer,
        Sender memory sender,
        Affiliate memory affiliate,
        bytes memory signature
    ) external nonReentrant {
        require(sender.wallet == address(0), "SENDER_NOT_NULL");
        _settle(nonce, expiry, protocolFee, signer, sender, affiliate, signature, msg.sender);
    }

    /**
     * @dev Core settlement. `sender` is the struct AS SIGNED (used for hashing;
     *      wallet may be address(0) for permissionless orders). `takerWallet`
     *      is the actual counterparty: pays sender.token, receives
     *      signer.token. The nonce burns under the MAKER's space
     *      (signer.wallet) — v4 E1 Design A: one fill burns one nonce
     *      globally for that maker, whichever address settles.
     */
    function _settle(
        uint256 nonce,
        uint256 expiry,
        uint256 protocolFee,
        Signer memory signer,
        Sender memory sender,
        Affiliate memory affiliate,
        bytes memory signature,
        address takerWallet
    ) internal {
        require(expiry > block.timestamp, "EXPIRY_PASSED");
        require(signature.length == 65, "INVALID_SIGNATURE");
        require(signer.wallet != address(0), "INVALID_SIGNER");
        require(signer.token != address(0) && sender.token != address(0), "INVALID_TOKEN");
        require(signer.amount > 0 && sender.amount > 0, "INVALID_AMOUNT");
        require(signer.wallet != takerWallet, "SELF_SWAP");
        require(protocolFee <= MAX_PROTOCOL_FEE, "INVALID_FEE");
        require(!nonceUsed(signer.wallet, nonce), "NONCE_ALREADY_USED");

        // --- EIP-712 signature verification (signatureType 0, EOA ecrecover) ---
        // Scoped block: drops digest/v/r/s/recovered from the stack before the
        // transfer + emit section (avoids stack-too-deep without via-IR).
        {
            Order memory order = Order({
                nonce: nonce,
                expiry: expiry,
                protocolFee: protocolFee,
                signer: signer,
                sender: sender,
                affiliate: affiliate
            });
            bytes32 digest = hashOrder(order);
            (uint8 v, bytes32 r, bytes32 s) = _splitSignature(signature);
            require(v == 27 || v == 28, "INVALID_SIGNATURE_V");
            require(
                uint256(s) <= 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0,
                "INVALID_SIGNATURE_S"
            );
            address recovered = ecrecover(digest, v, r, s);
            require(recovered != address(0), "INVALID_SIGNATURE");
            require(
                recovered == signer.wallet || authorizedSigner[signer.wallet][recovered],
                "UNAUTHORIZED"
            );
        }

        // v4 E1 (§1): consume the nonce under the MAKER's space — one fill
        // burns one nonce globally for that maker, whichever address settles.
        _setNonceUsed(signer.wallet, nonce);

        // --- Effects before interactions: emit the Swap event first ---
        uint256 feeAmount = (signer.amount * protocolFee) / FEE_DIVISOR;
        emit Swap(
            nonce,
            signer.wallet,
            signer.token,
            signer.amount,
            feeAmount,
            sender.wallet,
            sender.token,
            sender.amount,
            affiliate.wallet,
            msg.sender,
            block.number
        );

        // --- Transfers: signer gives signer.token (+ fee on top), taker gives sender.token ---
        // F4: SafeERC20-style wrapper (see header) — zero-return tokens pass,
        // explicit `false` or a reverted call fails with the uniform per-site
        // reason. A failed fill reverts the whole settlement: the nonce burn
        // above rolls back with it (E1 §1 — a reverted fill never consumes).
        _callBool(
            signer.token,
            abi.encodeCall(IERC20.transferFrom, (signer.wallet, takerWallet, signer.amount)),
            "SIGNER_TRANSFER_FAILED"
        );
        if (feeAmount > 0) {
            _callBool(
                signer.token,
                abi.encodeCall(IERC20.transferFrom, (signer.wallet, feeWallet, feeAmount)),
                "FEE_TRANSFER_FAILED"
            );
        }
        _callBool(
            sender.token,
            abi.encodeCall(IERC20.transferFrom, (takerWallet, signer.wallet, sender.amount)),
            "SENDER_TRANSFER_FAILED"
        );
    }

    /* ------------------------------------------------------------------ */
    /* Cancel                                                              */
    /* ------------------------------------------------------------------ */

    /**
     * @notice Cancel one or more named orders by burning their nonces under
     *         the CALLER's own (maker-keyed) nonce space. v4 E1 (§1.3): the
     *         nonce space is per maker, so the caller can only ever act on
     *         their own space — and because fills consult ONLY the maker's
     *         space, no sender-side or relayer-side cancellation lane exists:
     *         a non-maker's writes land in their own (otherwise unused) space
     *         and cannot void any maker's orders (map keying is the
     *         enforcement — there is no maker registry a revert could check
     *         against; §5-A rows 5/8 are effect-based, [E1 precision]).
     *         Cancelling an already-consumed nonce reverts (consumption is
     *         permanent).
     */
    function cancel(uint256[] calldata nonces) external {
        for (uint256 i = 0; i < nonces.length; i++) {
            require(!nonceUsed(msg.sender, nonces[i]), "NONCE_ALREADY_USED");
            _setNonceUsed(msg.sender, nonces[i]);
            emit Cancel(nonces[i], msg.sender);
        }
    }

    /// @notice Cancel all nonces strictly below `upTo` in the CALLER's own
    ///         (maker-keyed) space (gas-bounded). Already-consumed nonces stay
    ///         consumed (`|=` never clears a bit); orders at or above the
    ///         watermark stay fillable. Because the space is maker-keyed, only
    ///         the maker's own call can void their orders.
    function cancelUpTo(uint256 upTo) external {
        require(upTo <= MAX_CANCEL_UPTO, "INVALID_NONCE");
        uint256 fullBuckets = upTo >> 8;
        for (uint256 i = 0; i < fullBuckets; i++) {
            nonceBitmap[msg.sender][i] = type(uint256).max;
        }
        uint256 partialBits = upTo & 0xff;
        if (partialBits > 0) {
            nonceBitmap[msg.sender][fullBuckets] |= (1 << partialBits) - 1;
        }
        emit CancelUpTo(upTo, msg.sender);
    }

    /* ------------------------------------------------------------------ */
    /* Authorizations                                                      */
    /* ------------------------------------------------------------------ */

    /// @notice Grant/revoke `account` (a TAKER) permission to settle orders
    ///         that bind the CALLER as sender — the spender grant. The key is
    ///         the caller's SENDER wallet (SPSEC F1: swap() reads
    ///         authorizedSender[sender.wallet][msg.sender], so the grant and
    ///         the check now meet under the same key). Pulls exercise the
    ///         caller's standing approval of sender.token to this contract.
    function authorizeSender(address account, bool authorized) external {
        authorizedSender[msg.sender][account] = authorized;
        emit SetAuthorizations(msg.sender, account, authorized);
    }

    /// @notice Grant/revoke `delegate` permission to sign orders on behalf of caller.
    function authorizeSigner(address delegate, bool authorized) external {
        authorizedSigner[msg.sender][delegate] = authorized;
        emit SetAuthorizations(msg.sender, delegate, authorized);
    }

    /* ------------------------------------------------------------------ */
    /* Admin                                                               */
    /* ------------------------------------------------------------------ */

    function setFeeWallet(address newFeeWallet) external onlyOwner {
        require(newFeeWallet != address(0), "INVALID_FEE_WALLET");
        emit FeeWalletUpdated(feeWallet, newFeeWallet);
        feeWallet = newFeeWallet;
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "INVALID_OWNER");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    /* ------------------------------------------------------------------ */
    /* Internal helpers                                                    */
    /* ------------------------------------------------------------------ */

    /**
     * @dev F4 (Morpho R1, 2026-12-25): SafeERC20-style low-level token call,
     *      self-contained (the upstream v4 SafeTransferLib posture — no
     *      OpenZeppelin). Success requires the call to succeed AND the token
     *      to have code AND the returndata, when present, to decode to `true`:
     *        - zero returndata (USDT-class)   → passes;
     *        - explicit `true`                → passes;
     *        - explicit `false`               → fails (`reason`);
     *        - reverted call                  → fails (`reason` — the token's
     *          own revert reason is masked, the Solmate/OZ posture);
     *        - malformed returndata           → abi.decode reverts (fail
     *          closed);
     *        - codeless target                → fails (`reason` — keeps the
     *          PRE-FIX typed-call posture, where a codeless address failed at
     *          ABI decode; without the guard, empty returndata from a dead
     *          address would read as success).
     *      Generic over calldata, so any future call site (e.g. an approve
     *      toward USDT-class tokens, whose approve() also returns nothing)
     *      inherits the same compatibility.
     */
    function _callBool(address token, bytes memory data, string memory reason) internal {
        (bool success, bytes memory returndata) = token.call(data);
        require(
            success && token.code.length > 0 && (returndata.length == 0 || abi.decode(returndata, (bool))),
            reason
        );
    }

    function _setNonceUsed(address maker, uint256 nonce) internal {
        nonceBitmap[maker][nonce >> 8] |= 1 << (nonce & 0xff);
    }

    function _splitSignature(bytes memory sig) internal pure returns (uint8 v, bytes32 r, bytes32 s) {
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
    }
}
