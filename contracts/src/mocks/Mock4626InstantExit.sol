// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Mock4626Vault} from "./Mock4626Vault.sol";

/**
 * @title Mock4626InstantExit — mock yield vault, INSTANT exit (registry first-test fixture 1)
 *
 * RFC §9 acceptance-test state 2: "a mock yield vault with instant exit".
 * Facts the registry reads (contract-sourced, never hand-configured):
 *   asset()             → underlying (MockUSDC)
 *   yieldRateBps()      → 300 (3.00%/yr, integer bps per R5)
 *   exitWindowSeconds() → 0 (instant)
 *   previewRedeem()     → appreciating share price
 *   exitAvailableAt(o)  → depositAt(o) + 0 = always redeemable
 *
 * Deterministic-pipeline note: initCode depends only on (this bytecode,
 * underlying address) — the underlying is the cross-chain-identical MockUSDC,
 * so this contract lands at the SAME CREATE2 address on every chain.
 */
contract Mock4626InstantExit is Mock4626Vault {
    constructor(address underlying_)
        Mock4626Vault(underlying_, "Mock Yield USD", "MOCKYUSD", 6, 300, 0)
    {}
}
