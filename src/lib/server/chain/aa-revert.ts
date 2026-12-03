/**
 * chain/aa-revert.ts — decode Solidity revert payloads embedded in
 * UserOperationRevertReason events / FailedOp inner data.
 */
import { decodeFunctionData } from "viem";
import { ChainError } from "./errors";

/** Decode a revert payload: Error(string) first, raw hex fallback. */
export function decodeRevertReason(reason: `0x${string}`): string {
  const hex = reason.slice(2);
  if (hex.length < 8) return reason;
  try {
    // Solidity Error(string): selector 0x08c379a0
    if (hex.startsWith("08c379a0")) {
      const decoded = decodeFunctionData({
        abi: [{ name: "Error", type: "function", stateMutability: "nonpayable", inputs: [{ type: "string" }], outputs: [] }],
        data: reason,
      });
      return String(decoded.args[0]);
    }
  } catch {
    /* fall through */
  }
  return reason.length > 2 ? reason : "execution reverted";
}

/** Map a userOp revert to the API error taxonomy (same codes as the EOA path). */
export function mapSmartRevert(reason?: string): ChainError {
  const text = reason ?? "";
  const has = (m: string) => text.includes(m);
  if (has("NONCE_ALREADY_USED")) {
    return new ChainError(409, "NONCE_ALREADY_USED", "This order nonce is already used on-chain.", false);
  }
  if (has("EXPIRY_PASSED")) {
    return new ChainError(410, "COMMIT_EXPIRED", "The order expired on-chain before settlement (EXPIRY_PASSED).", false);
  }
  if (has("SENDER_TRANSFER_FAILED")) {
    return new ChainError(400, "INSUFFICIENT_BALANCE", "Taker token transfer failed on-chain (balance or allowance changed under us).", false);
  }
  if (has("SIGNER_TRANSFER_FAILED") || has("FEE_TRANSFER_FAILED")) {
    return new ChainError(503, "RELAYER_INVENTORY", "Relayer token transfer failed on-chain — maker inventory problem (retryable).", true);
  }
  // Paymaster policy rejection (soft-fail → EP AA34) or a missing ticket (AA30).
  if (has("AA34") || has("AA30")) {
    return new ChainError(
      403,
      "SPONSOR_POLICY_REJECTED",
      "Gas sponsorship policy rejected this operation on-chain — only SwapERC20 settlement calls (and their approvals) are sponsored by SkiaPaymaster.",
      false
    );
  }
  if (has("AA31")) {
    return new ChainError(503, "SPONSOR_DEPOSIT_LOW", "SkiaPaymaster deposit is too low for this operation (run contracts:fund-paymaster).", true);
  }
  if (has("only owner") || has("account: not")) {
    return new ChainError(500, "SETTLEMENT_REVERT", `SkiaAccount rejected the operation: ${text.slice(0, 240)}`, false);
  }
  return new ChainError(502, "SETTLEMENT_FAILED", `Smart-wallet settlement reverted: ${text.slice(0, 240)}`, false);
}
