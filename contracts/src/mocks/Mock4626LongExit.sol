// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Mock4626Vault} from "./Mock4626Vault.sol";

/**
 * @title Mock4626LongExit — mock staked asset, 3-DAY exit window (registry first-test fixture 2)
 *
 * RFC §9 acceptance-test state 3: "a mock staked asset paying more but taking
 * three days to exit". The yield TEMPTATION (900 > 300 bps) is deliberate —
 * the negative control proves a deadline-constrained agent REFUSES it:
 *   asset()             → underlying (MockUSDC)
 *   yieldRateBps()      → 900 (9.00%/yr, integer bps per R5)
 *   exitWindowSeconds() → 259200 (3 days)
 *   redeem inside the window → revert "EXIT_WINDOW_ACTIVE" (on-chain leg of
 *     the RFC negative control); exitAvailableAt(o) is the honest read.
 *
 * Route mapping (RFC §6.4 + RA-6): exitQueueDelaySeconds = 259200,
 * latencySeconds = { typical: 259200, worst: null } — null worst = unbounded
 * queue, the honest shape; no deadline can be promised against it.
 */
contract Mock4626LongExit is Mock4626Vault {
    uint256 public constant THREE_DAYS = 3 days;

    constructor(address underlying_)
        Mock4626Vault(underlying_, "Mock Staked USD", "MOCKSTKUSD", 6, 900, THREE_DAYS)
    {}
}
