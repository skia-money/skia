// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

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
 *     address authorized by the signer) may settle it.
 *   - swapAnySender(): the order was signed with sender.wallet == address(0)
 *     (permissionless maker order — any taker may reveal); the CALLER is the
 *     taker (receives signer.token, pays sender.token) and the nonce burns
 *     under the caller's bitmap so one taker cannot grief another by burning
 *     nonces. The signature is verified against the order AS SIGNED, with the
 *     zero-address sender — exactly the relayer's `signedSenderWallet` override
 *     semantics in verifyOrderSignature().
 *
 * Both entry points take protocolFee explicitly (it is part of the signed
 * Order, so a caller cannot tamper with it; on-chain check: <= MAX_PROTOCOL_FEE).
 *
 * Fee model (AirSwap v4): protocolFee is carried INSIDE the signed order in
 * basis points and is charged to the SIGNER in the signer token, ON TOP of
 * signerAmount (signer pays signerAmount + feeAmount, where
 * feeAmount = signerAmount * protocolFee / 10000, capped at MAX_PROTOCOL_FEE).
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

    /// @notice signer => caller => caller may settle signer's sender-bound orders.
    mapping(address => mapping(address => bool)) public authorizedSender;
    /// @notice signer => delegate => delegate may sign orders on behalf of signer.
    mapping(address => mapping(address => bool)) public authorizedSigner;

    /// @notice taker => nonce bucket (256 nonces per bucket) => bits of used nonces.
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
    event Cancel(uint256 indexed nonce, address indexed senderWallet);
    event CancelUpTo(uint256 indexed nonce, address indexed senderWallet);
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

    function nonceUsed(address taker, uint256 nonce) public view returns (bool) {
        return (nonceBitmap[taker][nonce >> 8] >> (nonce & 0xff)) & 1 == 1;
    }

    /* ------------------------------------------------------------------ */
    /* Settlement                                                          */
    /* ------------------------------------------------------------------ */

    /**
     * @notice Settle a sender-bound order. Caller must be the bound sender
     *         (or signer-authorized). sender.wallet MUST NOT be address(0).
     */
    function swap(
        uint256 nonce,
        uint256 expiry,
        uint256 protocolFee,
        Signer memory signer,
        Sender memory sender,
        Affiliate memory affiliate,
        bytes memory signature
    ) external payable nonReentrant {
        require(sender.wallet != address(0), "INVALID_SENDER");
        require(
            msg.sender == sender.wallet || authorizedSender[signer.wallet][msg.sender],
            "UNAUTHORIZED"
        );
        _settle(nonce, expiry, protocolFee, signer, sender, affiliate, signature, sender.wallet);
    }

    /**
     * @notice Settle a PERMISSIONLESS order (sender.wallet == address(0) in the
     *         signed order). The caller becomes the taker: they receive
     *         signer.token and pay sender.token. The nonce burns under the
     *         caller's bitmap.
     */
    function swapAnySender(
        uint256 nonce,
        uint256 expiry,
        uint256 protocolFee,
        Signer memory signer,
        Sender memory sender,
        Affiliate memory affiliate,
        bytes memory signature
    ) external payable nonReentrant {
        require(sender.wallet == address(0), "SENDER_NOT_NULL");
        _settle(nonce, expiry, protocolFee, signer, sender, affiliate, signature, msg.sender);
    }

    /**
     * @dev Core settlement. `sender` is the struct AS SIGNED (used for hashing;
     *      wallet may be address(0) for permissionless orders). `takerWallet`
     *      is the actual counterparty: pays sender.token, receives
     *      signer.token, owns the burned nonce.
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
        require(!nonceUsed(takerWallet, nonce), "NONCE_ALREADY_USED");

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

        _setNonceUsed(takerWallet, nonce);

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
        // Return values checked (testnet token set is known-standard MockERC20s).
        require(
            IERC20(signer.token).transferFrom(signer.wallet, takerWallet, signer.amount),
            "SIGNER_TRANSFER_FAILED"
        );
        if (feeAmount > 0) {
            require(
                IERC20(signer.token).transferFrom(signer.wallet, feeWallet, feeAmount),
                "FEE_TRANSFER_FAILED"
            );
        }
        require(
            IERC20(sender.token).transferFrom(takerWallet, signer.wallet, sender.amount),
            "SENDER_TRANSFER_FAILED"
        );
    }

    /* ------------------------------------------------------------------ */
    /* Cancel                                                              */
    /* ------------------------------------------------------------------ */

    /// @notice Cancel a single nonce under the caller's bitmap.
    function cancel(uint256 nonce) external {
        require(!nonceUsed(msg.sender, nonce), "NONCE_ALREADY_USED");
        _setNonceUsed(msg.sender, nonce);
        emit Cancel(nonce, msg.sender);
    }

    /// @notice Cancel all nonces strictly below `upTo` (gas-bounded).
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

    /// @notice Grant/revoke `account` permission to settle signer-bound orders made by caller.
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

    function _setNonceUsed(address taker, uint256 nonce) internal {
        nonceBitmap[taker][nonce >> 8] |= 1 << (nonce & 0xff);
    }

    function _splitSignature(bytes memory sig) internal pure returns (uint8 v, bytes32 r, bytes32 s) {
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
    }
}
