// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title MockERC20 — Skia testnet mock stablecoin
 *
 * Minimal, dependency-free ERC20 for testnet use ONLY. Deployed twice by the
 * Skia deploy pipeline: MockUSDC (6 decimals) and MockDAI (18 decimals), so
 * the app's token registry (symbol -> address) maps verbatim on the testnet.
 *
 * `faucet()` mints a fixed amount to any caller — self-serve testnet taps for
 * the relayer float, taker wallets, and E2E flows. NEVER deploy to mainnet:
 * there is no cap, no supply limit, and no access control on minting (by design).
 */
contract MockERC20 {
    string public name;
    string public symbol;
    uint8 public immutable decimals;

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    uint256 public constant FAUCET_AMOUNT = 1_000_000; // in whole token units

    constructor(string memory _name, string memory _symbol, uint8 _decimals) {
        name = _name;
        symbol = _symbol;
        decimals = _decimals;
    }

    /// @notice Self-serve testnet tap: mints FAUCET_AMOUNT whole tokens to the caller.
    function faucet() external {
        _mint(msg.sender, FAUCET_AMOUNT * (10 ** uint256(decimals)));
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= amount, "INSUFFICIENT_ALLOWANCE");
        if (allowed != type(uint256).max) {
            allowance[from][msg.sender] = allowed - amount;
        }
        _transfer(from, to, amount);
        return true;
    }

    function _transfer(address from, address to, uint256 amount) internal {
        require(to != address(0), "INVALID_RECIPIENT");
        uint256 balance = balanceOf[from];
        require(balance >= amount, "INSUFFICIENT_BALANCE");
        unchecked {
            balanceOf[from] = balance - amount;
            balanceOf[to] += amount;
        }
        emit Transfer(from, to, amount);
    }

    function _mint(address to, uint256 amount) internal {
        require(to != address(0), "INVALID_RECIPIENT");
        unchecked {
            totalSupply += amount;
            balanceOf[to] += amount;
        }
        emit Transfer(address(0), to, amount);
    }
}
