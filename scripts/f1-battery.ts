/**
 * scripts/f1-battery.ts — THE F1 REHEARSAL BATTERY (work order step 6, §4
 * Phase-1 battery of docs/ops/invoice-thesis-intake-2026-11-29.md):
 *
 *   "issue -> ack -> pay-in-full via REAL swap(); partial x2 then completion;
 *    dispute -> CreditNote -> resolve; reject path; void path; default
 *    transition (short grace in terms). Every transition receipt-verified —
 *    the standing battery shape: execute, verify deltas, replay-burn."
 *
 * RUNS ON THE SERVICE'S ONE ACTIVE CHAIN (the ACTIVE-CHAIN rule — the battery
 * is chain-parameterized: local-anvil in dev, X Layer testnet when the
 * operator points SKIA_EVM_NETWORK there; every surface call goes through the
 * live HTTP endpoints, so the script is byte-identical across rails).
 *
 * Receipt-grade discipline (the Task 54 battery shape, carried here):
 *   EXECUTE      — every act through the real surfaces (/v1 + the lanes) or a
 *                  direct ledger append for the issuer-ops acts the Phase-1
 *                  surface deliberately has no endpoint for (VOID/DEFAULT —
 *                  real issuer signatures over the claim digest, one-pattern
 *                  rule).
 *   VERIFY DELTAS— on-chain ERC-20 balances before/after each REAL swap() are
 *                  reconciled TO THE WEI against the receipted fee math
 *                  (debtor -(face+fee); creditor+treasury +(face+fee) on the
 *                  dev topology where the roles collapse to one address), and
 *                  the fold deltas (outstanding/paidToDate/creditedToDate/
 *                  disputed/lateFee) are verified after every event.
 *   REPLAY-BURN  — nonceUsed(taker, nonce) == true, then the SAME swap() is
 *                  re-submitted ON-CHAIN and must revert NONCE_ALREADY_USED
 *                  (the bitmap only burns on success — the burn is the proof).
 *
 * R-4 GATE VERIFICATION (step 5, riding the same battery): every ISSUE
 * response carries restrictionCheck + the gate note (the LIVE verdict, never
 * a silent fallback); one issue carries an explicit counterpartyJurisdictions
 * declaration; the ACTIVE-CHAIN refusal is re-probed to prove the gate never
 * answers a wrong-chain claim (400 INVOICE_CHAIN_NOT_ACTIVE, not a 422). The
 * 422 refusal shapes (overlap + no-declaration) are proven deterministically
 * by the `invoice:issuance-gate` battery over the REAL seed's restricted rows.
 *
 *   bun run invoice:f1-battery
 *   (needs: the dev server on :3000 + the active chain's rail deployed +
 *    funded — the script FAILS LOUD on any missing prerequisite)
 */

import { createPublicClient, createWalletClient, erc20Abi, formatEther, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import {
  computeCommitmentHash,
  relayerAddress,
  relayerPrivateKey,
  signOrderWith,
  type OrderCore,
} from "../src/lib/server/order-crypto";
import { getNetwork, BACKED_CHAIN } from "../src/lib/server/chain/network";
import { appendInvoiceEvent, LedgerError } from "../src/lib/server/invoice-ledger";
import { invoiceClaimDigest, signInvoiceClaim } from "../src/lib/server/invoice-claim";
import type { InvoiceClaimFields } from "../src/lib/server/invoice-fold";

/* ------------------------------------------------------------------ config */

const BASE = process.env.F1_BASE_URL ?? "http://127.0.0.1:3000";
const net = getNetwork(); // the ACTIVE chain (SKIA_EVM_NETWORK; local-anvil in dev)
const SWAP = net.swapErc20 as `0x${string}`;
const RPC = net.rpcUrl;
const registry = JSON.parse(readFileSync(new URL("../deployments/local-anvil.json", import.meta.url), "utf8")) as {
  operationalWallets: { treasury: string };
  contracts: Record<string, { address: string }>;
};
const TREASURY = registry.operationalWallets.treasury as `0x${string}`;
const USDC = (registry.contracts.MockUSDC?.address ?? Object.values(net.tokens).find((t) => t.symbol.toUpperCase() === "USDC")?.address) as `0x${string}`;
if (!USDC) throw new Error("F1 preflight: no USDC token on the active rail");
const FEE_BPS = 7n;
const DECIMALS = 6n;
const u = (n: bigint) => `${n}`; // atomic units string

const publicClient = createPublicClient({ transport: http(RPC, { timeout: 20_000 }) });
const relayerAccount = privateKeyToAccount(relayerPrivateKey() as `0x${string}`);
const relayerWallet = createWalletClient({ account: relayerAccount, transport: http(RPC, { timeout: 20_000 }) });

// The custodial TESTNET debtor (disclosed Phase-1 posture; dev storage).
const dbh = new Database(new URL("../db/custom.db", import.meta.url).pathname, { readonly: true });
const debtorRow = dbh
  .query("SELECT address, privateKey FROM Wallet WHERE custody='server-custodial' AND address=?")
  .get(process.env.F1_DEBTOR ?? "0x5DC797e38348f123641C4cD2a72BEb1df33FFb04") as { address: string; privateKey: string } | null;
if (!debtorRow?.privateKey) throw new Error("F1 preflight: custodial debtor wallet not found (create one via the desk console)");
const DEBTOR = debtorRow.address;
const debtorAccount = privateKeyToAccount(debtorRow.privateKey as `0x${string}`);
const debtorWallet = createWalletClient({ account: debtorAccount, transport: http(RPC, { timeout: 20_000 }) });
const ISSUER = relayerAddress(); // the desk IS the creditor in the battery topology

/* ----------------------------------------------------------------- harness */

let passed = 0;
const failures: string[] = [];
const receipts: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    if (detail) receipts.push(`✓ ${name} — ${detail}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
function requireCond(name: string, ok: boolean, detail = ""): void {
  check(name, ok, detail);
  if (!ok) {
    console.error(`\nF1 BATTERY HALT (receipt-grade discipline: a failed transition stops the run): ${name}`);
    printSummaryAndExit();
  }
}

async function rest(method: string, path: string, body?: unknown, bearer?: string, extraHeaders?: Record<string, string>) {
  const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json: (json ?? {}) as Record<string, unknown> };
}

async function erc20Balance(token: `0x${string}`, who: string): Promise<bigint> {
  return (await publicClient.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [who as `0x${string}`] })) as bigint;
}

const now = () => Math.floor(Date.now() / 1000);

function makeClaim(parts: Partial<InvoiceClaimFields> & { invoiceId: string; amount: string }): InvoiceClaimFields {
  const t = now();
  return {
    claimHash: "",
    issuer: ISSUER,
    debtor: DEBTOR,
    currency: "USDC",
    settleChainId: net.chainIdNumeric,
    issuedAt: t,
    dueAt: t + 30 * 86400,
    gracePeriodSeconds: 0,
    lateFeeBpsPerDay: 0,
    feeBearer: "debtor",
    memo: "F1 rehearsal battery",
    externalRef: "f1-battery",
    ...parts,
  };
}

async function issueClaim(claim: InvoiceClaimFields, counterpartyJurisdictions?: string[]) {
  const issuerSignature = await signInvoiceClaim({ privateKey: relayerPrivateKey(), claim, verifyingContract: SWAP });
  return rest("POST", "/v1/invoices", { claim, issuerSignature, ...(counterpartyJurisdictions ? { counterpartyJurisdictions } : {}) }, ISSUER);
}

async function countersign(claim: InvoiceClaimFields, who: "debtor" | "issuer"): Promise<string> {
  return signInvoiceClaim({ privateKey: who === "debtor" ? debtorRow.privateKey : relayerPrivateKey(), claim, verifyingContract: SWAP });
}

async function receivable(invoiceId: string) {
  const r = await rest("GET", `/v1/invoices/${invoiceId}/receivable`, undefined, ISSUER);
  if (r.status !== 200) throw new Error(`receivable read failed (${r.status}): ${JSON.stringify(r.json)}`);
  // The route returns the fold view FLAT (NextResponse.json(receivable)).
  return r.json as Record<string, unknown>;
}

/**
 * The full settle cycle for ONE attempt: intent -> (sign+bind) -> commit ->
 * reveal. `signMode` custodial uses the disclosed demo signing route; `own`
 * signs the battery-provided core (partials) and binds via .../order.
 */
async function settleOne(args: {
  invoiceId: string;
  templateId?: string;
  idempotencyKey?: string;
  signMode: "custodial" | { own: OrderCore };
}) {
  const intent = await rest(
    "POST",
    `/v1/invoices/${args.invoiceId}/payments`,
    { templateId: args.templateId ?? "swap-direct" },
    DEBTOR,
    args.idempotencyKey ? { "Idempotency-Key": args.idempotencyKey } : undefined,
  );
  if (intent.status !== 200 && intent.status !== 201) {
    throw new Error(`intent failed (${intent.status}): ${JSON.stringify(intent.json)}`);
  }
  const attempt = intent.json.attempt as Record<string, unknown>;
  const template = intent.json.orderTemplate as Record<string, unknown>;
  const attemptId = String(attempt.id);

  let order: Record<string, unknown>;
  if (args.signMode === "custodial") {
    const signed = await rest("POST", `/api/invoices/${args.invoiceId}/payments/sign`, { attemptId }, DEBTOR);
    if (signed.status !== 200) throw new Error(`custodial sign failed (${signed.status}): ${JSON.stringify(signed.json)}`);
    order = signed.json.order as Record<string, unknown>;
  } else {
    const core = args.signMode.own;
    const signature = await signOrderWith(debtorRow.privateKey, core, net.chainId);
    order = { ...core, signature, signatureType: 0 };
    const bound = await rest("POST", `/api/invoices/${args.invoiceId}/payments/${attemptId}/order`, order, DEBTOR);
    if (bound.status !== 200) throw new Error(`bind failed (${bound.status}): ${JSON.stringify(bound.json)}`);
  }

  const commitNonce = bytes32Nonce();
  const commitmentHash = computeCommitmentHash({
    signerWallet: String(order.signerWallet),
    signerToken: String(order.signerToken),
    signerAmount: String(order.signerAmount),
    senderWallet: String(order.senderWallet),
    senderToken: String(order.senderToken),
    senderAmount: String(order.senderAmount),
    commitNonce,
    commitmentExpiry: String(order.expiry),
  });
  const commit = await rest(
    "POST",
    "/api/commit",
    {
      commitmentHash,
      commitNonce,
      signerWallet: order.signerWallet,
      signerToken: order.signerToken,
      signerAmount: order.signerAmount,
      senderWallet: order.senderWallet,
      senderToken: order.senderToken,
      senderAmount: order.senderAmount,
      commitmentExpiry: String(order.expiry),
      attemptId,
    },
    DEBTOR,
  );
  if (commit.status !== 200) throw new Error(`commit failed (${commit.status}): ${JSON.stringify(commit.json)}`);
  const commitId = String(commit.json.commitmentId ?? commit.json.commitId ?? (commit.json.commitment as Record<string, unknown> | undefined)?.id ?? "");

  const before = { debtor: await erc20Balance(USDC, DEBTOR), desk: await erc20Balance(USDC, ISSUER) };
  const reveal = await rest("POST", "/api/reveal", { commitId, order, attemptId }, DEBTOR);
  if (reveal.status !== 200) throw new Error(`reveal failed (${reveal.status}): ${JSON.stringify(reveal.json)}`);
  const after = { debtor: await erc20Balance(USDC, DEBTOR), desk: await erc20Balance(USDC, ISSUER) };

  return { intent: intent.json, attempt, template, order: order as Record<string, string>, attemptId, commitId, reveal: reveal.json, balances: { before, after } };
}

/** Direct ledger append with a retry (the dev server shares the SQLite file). */
async function appendWithRetry(input: Parameters<typeof appendInvoiceEvent>[0], label: string) {
  for (let i = 0; i < 5; i++) {
    try {
      return await appendInvoiceEvent(input);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const locked = /locked|busy|P1008|P1002|P2024/i.test(msg);
      if (!locked || i === 4) throw err;
      console.log(`  (retry ${i + 1} on ${label}: ${msg.slice(0, 80)})`);
      await new Promise((r) => setTimeout(r, 400 + i * 300));
    }
  }
  throw new Error("unreachable");
}

/** A bytes32 commit nonce (64 hex chars) — the commitment-hash preimage form. */
function bytes32Nonce(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

function feeOf(signerAmount: string, protocolFeeBps: string): bigint {
  return (BigInt(signerAmount) * BigInt(protocolFeeBps)) / 10000n;
}

function wholeDaysPastDue(dueAt: number, grace: number, atSeconds: number): number {
  const start = dueAt + grace;
  if (atSeconds <= start) return 0;
  return Math.floor((atSeconds - start) / 86400);
}

function lateFee(outstanding: bigint, disputed: bigint, bps: number, days: number): bigint {
  if (days <= 0) return 0n;
  return (outstanding - disputed) * BigInt(bps) * BigInt(days) / 10000n;
}

function printSummaryAndExit(): never {
  console.log(`\n=== F1 battery: ${passed - failures.length}/${passed} PASS, ${failures.length} FAIL ===`);
  if (receipts.length) {
    console.log("\nRECEIPTS:");
    for (const r of receipts) console.log(`  ${r}`);
  }
  if (failures.length > 0) {
    console.log("\nFAILURES:");
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
  process.exit(0);
}

/* ------------------------------------------------------------------- MAIN */

async function main() {
  console.log("== invoice:f1-battery — the Phase-1 rehearsal battery on the ACTIVE rail ==");
  console.log(`   active chain: ${net.key} (chainId ${net.chainIdNumeric}, SwapERC20 ${SWAP.slice(0, 10)}…)`);
  console.log(`   issuer/desk: ${ISSUER}   debtor: ${DEBTOR}\n`);

  /* ---------------- preflight ---------------- */
  const inv = await rest("GET", "/api/invoices");
  const activeChain = (inv.json.activeChain ?? {}) as Record<string, unknown>;
  requireCond(
    "preflight: the dev server agrees on the ACTIVE chain",
    Number(activeChain.chainIdNumeric) === net.chainIdNumeric,
    `server=${String(activeChain.chainIdNumeric)} battery=${net.chainIdNumeric}`,
  );

  const debtorNative = await publicClient.getBalance({ address: debtorAccount.address });
  if (debtorNative < parseEther("0.05")) {
    const h = await relayerWallet.sendTransaction({ to: debtorAccount.address, value: parseEther("0.1") });
    await publicClient.waitForTransactionReceipt({ hash: h, confirmations: 1 });
    console.log(`  preflight: debtor gas topped up (tx ${h.slice(0, 14)}…)`);
  }
  let debtorUsdc = await erc20Balance(USDC, DEBTOR);
  const FAUCET_ABI = [{ name: "faucet", type: "function", stateMutability: "nonpayable", inputs: [], outputs: [] }] as const;
  while (debtorUsdc < 600_000_000n) {
    // faucet() mints 1M units/call — the MockERC20 tap (permissionless).
    const h = await debtorWallet.writeContract({ address: USDC, abi: FAUCET_ABI, functionName: "faucet", args: [] as const, gas: 200_000n });
    await publicClient.waitForTransactionReceipt({ hash: h, confirmations: 1 });
    debtorUsdc = await erc20Balance(USDC, DEBTOR);
    console.log(`  preflight: debtor USDC faucet mint (tx ${h.slice(0, 14)}…, balance ${debtorUsdc})`);
  }
  const deskUsdc = await erc20Balance(USDC, ISSUER);
  requireCond("preflight: desk (creditor/treasury) holds the dust-leg inventory", deskUsdc > 100n, `desk USDC ${deskUsdc}`);

  /* ============ BATTERY A — issue -> ack -> pay-in-full via REAL swap() ============ */
  {
    const claim = makeClaim({ invoiceId: `f1a_${now()}_${Math.random().toString(16).slice(2, 6)}`, amount: u(75_000_000n) });
    const issued = await issueClaim(claim, ["SG", "JP"]); // an explicit (unused-on-unrestricted) declaration
    requireCond("A: issue 201", issued.status === 201, `status ${issued.status}`);
    const issueJson = issued.json;
    check("A: R-4 gate verdict in the response (restrictionCheck)", issueJson.restrictionCheck === "no-attestation", String(issueJson.restrictionCheck));
    check("A: the gate note is LOUD (the R-4 verdict, never a silent fallback)", typeof issueJson._gate === "string" && String(issueJson._gate).length > 20, String(issueJson._gate).slice(0, 80));
    const invoiceId = String(issueJson.invoiceId);
    requireCond("A: invoiceId assigned", invoiceId.length > 0, invoiceId);
    receipts.push(`A issue: invoice ${invoiceId} claimHash ${String(issueJson.claimHash).slice(0, 14)}… restrictionCheck=${issueJson.restrictionCheck}`);

    const debtorSig = await countersign(claim, "debtor");
    const ack = await rest("POST", `/v1/invoices/${invoiceId}/ack`, { decision: "acknowledge", debtorSignature: debtorSig }, DEBTOR);
    requireCond("A: ack -> ACKNOWLEDGED (the credit moment)", ack.status === 200 && ack.json.status === "ACKNOWLEDGED", `status ${String(ack.json.status)}`);

    const settled = await settleOne({ invoiceId, idempotencyKey: "f1a-full", signMode: "custodial" });
    const r = settled.reveal;
    const signerAmount = BigInt(settled.order.signerAmount);
    const fee = feeOf(settled.order.signerAmount, settled.order.protocolFee);
    check("A: REAL swap() receipted (txHash + block)", typeof r.txHash === "string" && Number(r.blockNumber) > 0, `tx ${String(r.txHash).slice(0, 18)}… block ${String(r.blockNumber)}`);
    check("A: creditor-net == face EXACTLY (the dust round-trips)", String((r.settlement as Record<string, unknown>).creditorNetAmount) === claim.amount, String((r.settlement as Record<string, unknown>).creditorNetAmount));
    check("A: fee == floor((face+1) x 7 bps) (the receipted fee path)", BigInt(String((r.settlement as Record<string, unknown>).protocolFeeAmount)) === fee, `${fee}`);
    const mapping = r.mapping as Record<string, unknown>;
    check(
      "A: five-way mapping complete (invoiceId <-> attempt <-> nonce <-> txHash <-> chainId)",
      mapping.invoiceId === invoiceId && mapping.attemptId === settled.attemptId && mapping.nonce === settled.attempt.nonce && typeof mapping.txHash === "string" && Number(mapping.chainId) === net.chainIdNumeric && mapping.status === "RECEIPTED",
      `nonce ${String(mapping.nonce).slice(0, 10)}… chain ${String(mapping.chainId)}`,
    );
    const debtorDelta = settled.balances.after.debtor - settled.balances.before.debtor;
    const deskDelta = settled.balances.after.desk - settled.balances.before.desk;
    check("A: on-chain debtor delta == -(face + fee) TO THE WEI", debtorDelta === -(signerAmount + fee - 1n), `${debtorDelta} (expect ${-(signerAmount + fee - 1n)})`);
    check("A: on-chain desk delta == +(face + fee) (creditor leg + dust return + fee to treasury)", deskDelta === signerAmount - 1n + fee, `${deskDelta} (expect ${signerAmount - 1n + fee})`);
    receipts.push(`A settle: tx ${String(r.txHash)} fee ${fee} debtorΔ ${debtorDelta} deskΔ ${deskDelta}`);

    const view = await receivable(invoiceId);
    check("A: fold SETTLED, outstanding 0, paid == face", view.status === "SETTLED" && view.outstanding === "0" && view.paidToDate === claim.amount, `status ${String(view.status)} outstanding ${String(view.outstanding)}`);
    const events = (view.events ?? []) as Record<string, unknown>[];
    const payment = events.find((e) => e.type === "PAYMENT");
    const payPayload = (payment?.payload ?? {}) as Record<string, unknown>;
    check("A: the PAYMENT event carries the five mapping keys + chainId from day one", !!payment && payPayload.nonce === settled.attempt.nonce && Number(payPayload.chainId) === net.chainIdNumeric && typeof payPayload.txHash === "string", `seq ${String(payment?.seq)}`);

    // REPLAY-BURN: the bitmap only burns on success — read + bite.
    const nonce = BigInt(settled.attempt.nonce);
    const used = await publicClient.readContract({
      address: SWAP,
      abi: [
        { name: "nonceUsed", type: "function", stateMutability: "view", inputs: [{ name: "taker", type: "address" }, { name: "nonce", type: "uint256" }], outputs: [{ name: "", type: "bool" }] },
      ] as const,
      functionName: "nonceUsed",
      args: [relayerAccount.address, nonce],
    });
    check("A: nonce burned under the taker's bitmap (nonceUsed == true)", used === true, `nonce ${String(nonce)}`);
    const args = [
      nonce,
      BigInt(settled.order.expiry),
      BigInt(settled.order.protocolFee),
      { wallet: settled.order.signerWallet as `0x${string}`, token: settled.order.signerToken as `0x${string}`, amount: BigInt(settled.order.signerAmount) },
      { wallet: settled.order.senderWallet as `0x${string}`, token: settled.order.senderToken as `0x${string}`, amount: BigInt(settled.order.senderAmount) },
      { wallet: "0x0000000000000000000000000000000000000000" as `0x${string}`, token: "0x0000000000000000000000000000000000000000" as `0x${string}`, amount: 0n },
      settled.order.signature as `0x${string}`,
    ] as const;
    let replayBurned = false;
    let replayText = "";
    try {
      const h = await relayerWallet.writeContract({
        address: SWAP,
        abi: [
          {
            name: "swap", type: "function", stateMutability: "nonpayable",
            inputs: [
              { name: "nonce", type: "uint256" }, { name: "expiry", type: "uint256" }, { name: "protocolFee", type: "uint256" },
              { name: "signer", type: "tuple", components: [{ name: "wallet", type: "address" }, { name: "token", type: "address" }, { name: "amount", type: "uint256" }] },
              { name: "sender", type: "tuple", components: [{ name: "wallet", type: "address" }, { name: "token", type: "address" }, { name: "amount", type: "uint256" }] },
              { name: "affiliate", type: "tuple", components: [{ name: "wallet", type: "address" }, { name: "token", type: "address" }, { name: "amount", type: "uint256" }] },
              { name: "signature", type: "bytes" },
            ],
          },
        ] as const,
        functionName: "swap",
        args,
        gas: 500_000n,
      });
      // viem 2.57 waitForTransactionReceipt does NOT throw on a reverted
      // receipt — the battery checks the status itself (receipt-grade).
      const receipt = await publicClient.waitForTransactionReceipt({ hash: h, confirmations: 1 });
      if (String(receipt.status) === "0x1" || receipt.status === "success") {
        replayText = `unexpected SUCCESS tx ${h}`; // a replay MUST NOT settle
      } else {
        replayBurned = true;
        replayText = `reverted as required (status ${String(receipt.status)}, tx ${h.slice(0, 18)}…)`;
      }
    } catch (err) {
      replayText = err instanceof Error ? err.message.slice(0, 160) : String(err);
      replayBurned = /NONCE_ALREADY_USED/.test(replayText);
    }
    check("A: REPLAY-BURN — the same swap() reverts NONCE_ALREADY_USED", replayBurned, replayText.slice(0, 100));
    receipts.push(`A replay-burn: same nonce ${String(nonce)} -> NONCE_ALREADY_USED`);
  }

  /* ============ BATTERY B — partial x2 then completion (R-1 1->N) ============ */
  {
    const face = 100_000_000n;
    const claim = makeClaim({ invoiceId: `f1b_${now()}_${Math.random().toString(16).slice(2, 6)}`, amount: u(face) });
    const issued = await issueClaim(claim);
    requireCond("B: issue 201", issued.status === 201, `status ${issued.status}`);
    const invoiceId = String(issued.json.invoiceId);
    const debtorSig = await countersign(claim, "debtor");
    const ack = await rest("POST", `/v1/invoices/${invoiceId}/ack`, { decision: "acknowledge", debtorSignature: debtorSig }, DEBTOR);
    requireCond("B: ack", ack.status === 200, `status ${ack.status}`);

    const partials = [40_000_000n, 30_000_000n, 30_000_000n];
    const usedNonces = new Set<string>();
    const attemptIds: string[] = [];
    let outstanding = face;
    const deltas: { debtor: bigint; desk: bigint; fee: bigint }[] = [];
    for (let i = 0; i < partials.length; i++) {
      const pay = partials[i];
      const intent = await rest("POST", `/v1/invoices/${invoiceId}/payments`, { templateId: "swap-direct" }, DEBTOR, { "Idempotency-Key": `f1b-${i + 1}` });
      requireCond(`B.${i + 1}: intent (${i + 1}/3)`, intent.status === 200 || intent.status === 201, `status ${intent.status}`);
      const attempt = intent.json.attempt as Record<string, unknown>;
      const template = intent.json.orderTemplate as Record<string, unknown>;
      check(`B.${i + 1}: fresh nonce (R-2)`, !usedNonces.has(String(attempt.nonce)), `seq ${String(attempt.attemptSeq)} nonce ${String(attempt.nonce).slice(0, 10)}…`);
      usedNonces.add(String(attempt.nonce));
      const core: OrderCore = {
        nonce: String(attempt.nonce),
        expiry: String(template.expiry),
        signerWallet: String(template.signerWallet),
        signerToken: String(template.signerToken),
        signerAmount: u(pay + 1n), // partial + the round-trip dust leg
        protocolFee: String(template.protocolFee),
        senderWallet: String(template.senderWallet),
        senderToken: String(template.senderToken),
        senderAmount: String(template.senderAmount),
      };
      const signature = await signOrderWith(debtorRow.privateKey, core, BACKED_CHAIN);
      const order = { ...core, signature, signatureType: 0 };
      const bound = await rest("POST", `/api/invoices/${invoiceId}/payments/${String(attempt.id)}/order`, order, DEBTOR);
      requireCond(`B.${i + 1}: bind ORDER_SIGNED`, bound.status === 200, `status ${bound.status} ${JSON.stringify(bound.json).slice(0, 120)}`);
      const commitNonce = bytes32Nonce();
      const commitmentHash = computeCommitmentHash({
        signerWallet: core.signerWallet, signerToken: core.signerToken, signerAmount: core.signerAmount,
        senderWallet: core.senderWallet, senderToken: core.senderToken, senderAmount: core.senderAmount,
        commitNonce, commitmentExpiry: core.expiry,
      });
      const commit = await rest("POST", "/api/commit", {
        commitmentHash, commitNonce,
        signerWallet: core.signerWallet, signerToken: core.signerToken, signerAmount: core.signerAmount,
        senderWallet: core.senderWallet, senderToken: core.senderToken, senderAmount: core.senderAmount,
        commitmentExpiry: core.expiry, attemptId: String(attempt.id),
      }, DEBTOR);
      requireCond(`B.${i + 1}: commit SUBMITTED`, commit.status === 200, `status ${commit.status}`);
      const commitId = String(commit.json.commitmentId ?? commit.json.commitId ?? (commit.json.commitment as Record<string, unknown> | undefined)?.id ?? "");
      const before = { debtor: await erc20Balance(USDC, DEBTOR), desk: await erc20Balance(USDC, ISSUER) };
      const reveal = await rest("POST", "/api/reveal", { commitId, order, attemptId: String(attempt.id) }, DEBTOR);
      requireCond(`B.${i + 1}: reveal RECEIPTED (REAL swap())`, reveal.status === 200, `status ${reveal.status} ${JSON.stringify(reveal.json).slice(0, 160)}`);
      const after = { debtor: await erc20Balance(USDC, DEBTOR), desk: await erc20Balance(USDC, ISSUER) };
      const fee = feeOf(core.signerAmount, core.protocolFee);
      deltas.push({ debtor: after.debtor - before.debtor, desk: after.desk - before.desk, fee });
      check(`B.${i + 1}: debtor delta == -(partial + fee) to the wei`, deltas[i].debtor === -(pay + 1n + fee - 1n), `${deltas[i].debtor}`);
      outstanding -= pay;
      const view = await receivable(invoiceId);
      const expectedStatus = outstanding === 0n ? "SETTLED" : "PARTIALLY_PAID";
      check(
        `B.${i + 1}: fold ${expectedStatus}, outstanding ${outstanding}`,
        view.status === expectedStatus && view.outstanding === u(outstanding) && view.paidToDate === u(face - outstanding),
        `status ${String(view.status)} outstanding ${String(view.outstanding)} paid ${String(view.paidToDate)}`,
      );
      attemptIds.push(String(attempt.id));
      receipts.push(`B.${i + 1}: tx ${String((reveal.json as Record<string, unknown>).txHash)} partial ${pay} fee ${fee} -> ${expectedStatus}`);

      // IDEMPOTENCY on the live lane (after the FIRST partial: the invoice is
      // still live, the attempt is TERMINAL — the terminal-retry rule's exact
      // shape): the same key replays the SAME terminal record, never
      // re-executes; a NEW key takes the next seq + a fresh nonce.
      if (i === 0) {
        const replay = await rest("POST", `/v1/invoices/${invoiceId}/payments`, { templateId: "swap-direct" }, DEBTOR, { "Idempotency-Key": "f1b-1" });
        const replayAttempt = (replay.json.attempt ?? {}) as Record<string, unknown>;
        check(
          "B: same key replays the SAME terminal attempt (a key never resurrects)",
          replay.status === 200 && replayAttempt.id === attemptIds[0] && replay.json.terminal === true && replay.json.replayed === true,
          `attempt ${String(replayAttempt.id).slice(0, 14)} replayed=${String(replay.json.replayed)} terminal=${String(replay.json.terminal)}`,
        );
        const fresh = await rest("POST", `/v1/invoices/${invoiceId}/payments`, { templateId: "swap-direct" }, DEBTOR);
        check("B: a NEW key takes the next attemptSeq + a fresh nonce (terminal-retry law)", fresh.status === 200 && (fresh.json.attempt as Record<string, unknown>).attemptSeq === 2, `seq ${String((fresh.json.attempt as Record<string, unknown>).attemptSeq)}`);
      }
    }

    const list = await rest("GET", `/api/invoices/${invoiceId}`, undefined, ISSUER);
    const attempts = (list.json.attempts ?? []) as Record<string, unknown>[];
    const receipted = attempts.filter((a) => a.status === "RECEIPTED");
    check(
      "B: the attempt list is the complete 1->N mapping (seqs 1..4 contiguous, 4 distinct nonces, 3 receipted with distinct txHashes)",
      attempts.length === 4 &&
        attempts.map((a) => a.attemptSeq).join(",") === "1,2,3,4" &&
        new Set(attempts.map((a) => a.nonce)).size === 4 &&
        receipted.length === 3 &&
        new Set(receipted.map((a) => a.txHash)).size === 3,
      `4 attempts, receipted ${receipted.length}`,
    );
    check(
      "B: every RECEIPTED attempt carries receiptRefs (the Swap event reconstructs the proof); the probe intent stays INTENT_CREATED",
      receipted.every((a) => Array.isArray(a.receiptRefs) && (a.receiptRefs as unknown[]).length >= 6) && attempts.find((a) => a.attemptSeq === 2)?.status === "INTENT_CREATED",
      attempts.map((a) => `${a.attemptSeq}:${a.status}`).join(" "),
    );

    const settledIntent = await rest("POST", `/v1/invoices/${invoiceId}/payments`, { templateId: "swap-direct" }, DEBTOR);
    check("B: SETTLED refuses new intents (terminal)", settledIntent.status === 409 && settledIntent.json.code === "INVOICE_STATE_INVALID", `status ${settledIntent.status} ${String(settledIntent.json.code)}`);
  }

  /* ============ BATTERY C — dispute -> CreditNote -> derived RESOLVE ============ */
  {
    const face = 60_000_000n;
    const t = now();
    const claim = makeClaim({
      invoiceId: `f1c_${t}_${Math.random().toString(16).slice(2, 6)}`, amount: u(face),
      issuedAt: t - 3 * 86400, dueAt: t - 2 * 86400, gracePeriodSeconds: 0, lateFeeBpsPerDay: 500,
    });
    const issued = await issueClaim(claim);
    requireCond("C: issue 201", issued.status === 201, `status ${issued.status}`);
    const invoiceId = String(issued.json.invoiceId);
    const debtorSig = await countersign(claim, "debtor");
    await rest("POST", `/v1/invoices/${invoiceId}/ack`, { decision: "acknowledge", debtorSignature: debtorSig }, DEBTOR);

    let view = await receivable(invoiceId);
    const days = wholeDaysPastDue(claim.dueAt, 0, now());
    const expectFee0 = lateFee(face, 0n, 500, days);
    check("C: overdue flag + locked late-fee formula (undisputed face)", view.overdue === true && view.lateFeeAccrued === u(expectFee0), `overdue ${String(view.overdue)} fee ${String(view.lateFeeAccrued)} (days=${days})`);

    const dispute = await rest("POST", `/v1/invoices/${invoiceId}/dispute`, { disputedAmount: u(25_000_000n), reason: "F1 battery: partial shortage", debtorSignature: debtorSig }, DEBTOR);
    requireCond("C: dispute 25 USDC open", dispute.status === 200 && (dispute.json.receivable as Record<string, unknown>).openDisputedAmount === u(25_000_000n), `status ${dispute.status}`);
    view = await receivable(invoiceId);
    const expectFee1 = lateFee(face, 25_000_000n, 500, days);
    check("C: late fee re-bases to outstanding - disputed (the locked base)", view.lateFeeAccrued === u(expectFee1), `fee ${String(view.lateFeeAccrued)} (expect ${expectFee1})`);

    const creditHash = String(view.claimHash);
    const creditSig = await privateKeyToAccount(relayerPrivateKey() as `0x${string}`).signTypedData({
      domain: { name: "Skia InvoiceClaim", version: "1", chainId: net.chainIdNumeric, verifyingContract: SWAP },
      types: {
        CreditNotice: [
          { name: "claimHash", type: "bytes32" },
          { name: "creditId", type: "string" },
          { name: "amount", type: "uint256" },
          { name: "issuedAt", type: "uint64" },
          { name: "memo", type: "string" },
        ],
      },
      primaryType: "CreditNotice",
      message: { claimHash: creditHash as `0x${string}`, creditId: "f1c-1", amount: 25_000_000n, issuedAt: now(), memo: "F1 battery: covers the shortage" },
    });
    const credit = await rest("POST", `/v1/invoices/${invoiceId}/credit-notes`, {
      creditNotice: { claimHash: creditHash, creditId: "f1c-1", amount: u(25_000_000n), issuedAt: now(), memo: "F1 battery: covers the shortage" },
      issuerSignature: creditSig,
    }, ISSUER);
    requireCond("C: CreditNote covers the dispute -> DERIVED RESOLVE", credit.status === 200 && typeof credit.json.derivedResolveEventId === "string", `resolve ${String(credit.json.derivedResolveEventId)}`);
    view = await receivable(invoiceId);
    check("C: dispute RESOLVED (flag), credited 25, outstanding 35", view.openDisputedAmount === "0" && view.creditedToDate === u(25_000_000n) && view.outstanding === u(35_000_000n) && view.status === "ACKNOWLEDGED", `outstanding ${String(view.outstanding)} disputed ${String(view.openDisputedAmount)}`);
    check("C: late fee base == outstanding after RESOLVE (the fold agrees with the dispute removal)", view.lateFeeAccrued === u(lateFee(35_000_000n, 0n, 500, days)), `fee ${String(view.lateFeeAccrued)}`);
    const events = (view.events ?? []) as Record<string, unknown>[];
    const resolveEvent = events.find((e) => e.type === "RESOLVE");
    check("C: the RESOLVE is ledger-DERIVED (derived:true + sourceEventId — never client-posted)", !!resolveEvent && resolveEvent.derived === true && typeof resolveEvent.sourceEventId === "string", `seq ${String(resolveEvent?.seq)}`);
    receipts.push(`C: dispute 25 -> CreditNote f1c-1 -> RESOLVE ${String(credit.json.derivedResolveEventId).slice(0, 14)}… outstanding 35`);
  }

  /* ============ BATTERY D — reject path + the terminal carve-out ============ */
  {
    const t = now();
    const claim = makeClaim({ invoiceId: `f1d_${t}_${Math.random().toString(16).slice(2, 6)}`, amount: u(10_000_000n), issuedAt: t - 2 * 86400, dueAt: t - 86400, lateFeeBpsPerDay: 500 });
    const issued = await issueClaim(claim);
    requireCond("D: issue 201", issued.status === 201, `status ${issued.status}`);
    const invoiceId = String(issued.json.invoiceId);
    const debtorSig = await countersign(claim, "debtor");
    const before = await receivable(invoiceId);
    check("D: overdue accrues on a live claim", before.overdue === true && BigInt(String(before.lateFeeAccrued)) > 0n, `fee ${String(before.lateFeeAccrued)}`);
    const reject = await rest("POST", `/v1/invoices/${invoiceId}/ack`, { decision: "reject", debtorSignature: debtorSig }, DEBTOR);
    requireCond("D: reject -> REJECTED (terminal)", reject.status === 200 && reject.json.status === "REJECTED", `status ${String(reject.json.status)}`);
    const after = await receivable(invoiceId);
    check("D: REJECTED accrues NO late fee (the carve-out: withdrawn debt is not live)", after.lateFeeAccrued === "0", `fee ${String(after.lateFeeAccrued)}`);
    const intent = await rest("POST", `/v1/invoices/${invoiceId}/payments`, { templateId: "swap-direct" }, DEBTOR);
    check("D: no payment intents on a terminal claim (409)", intent.status === 409 && intent.json.code === "INVOICE_STATE_INVALID", `status ${intent.status}`);
    const ackLate = await rest("POST", `/v1/invoices/${invoiceId}/ack`, { decision: "acknowledge", debtorSignature: debtorSig }, DEBTOR);
    check("D: ack after reject is 409 INVOICE_STATE_INVALID", ackLate.status === 409, `status ${ackLate.status}`);
  }

  /* ============ BATTERY E — void path (issuer withdrawal, one-pattern rule) ============ */
  {
    const t = now();
    const claim = makeClaim({ invoiceId: `f1e_${t}_${Math.random().toString(16).slice(2, 6)}`, amount: u(12_000_000n), issuedAt: t - 2 * 86400, dueAt: t - 86400, lateFeeBpsPerDay: 500 });
    const issued = await issueClaim(claim);
    requireCond("E: issue 201", issued.status === 201, `status ${issued.status}`);
    const invoiceId = String(issued.json.invoiceId);
    const debtorSig = await countersign(claim, "debtor");
    await rest("POST", `/v1/invoices/${invoiceId}/ack`, { decision: "acknowledge", debtorSignature: debtorSig }, DEBTOR);

    // VOID has no Phase-1 product endpoint (the 7-path surface is LOCKED) —
    // the battery performs the issuer's withdrawal as the one-pattern rule
    // prescribes: the issuer's signature over the claim digest + the event.
    const issuerSig = await countersign(claim, "issuer");
    const digest = invoiceClaimDigest(claim, SWAP);
    const appended = await appendWithRetry({
      invoiceId,
      type: "VOID",
      actor: ISSUER,
      role: "ISSUER",
      claimHash: digest,
      signature: issuerSig,
      recordedAt: now(),
    }, "VOID");
    check("E: VOID appended (issuer role, seq 3, signature carried)", appended.status === "VOIDED" && appended.seq === 3 && !!appended.eventId, `seq ${appended.seq} status ${appended.status}`);
    const after = await receivable(invoiceId);
    check("E: fold VOIDED (terminal) + NO late fee (the carve-out)", after.status === "VOIDED" && after.lateFeeAccrued === "0", `status ${String(after.status)} fee ${String(after.lateFeeAccrued)}`);
    const intent = await rest("POST", `/v1/invoices/${invoiceId}/payments`, { templateId: "swap-direct" }, DEBTOR);
    check("E: no intents on VOIDED", intent.status === 409, `status ${intent.status}`);
    receipts.push(`E: VOID event ${appended.eventId} (issuer signature over the claim digest)`);
  }

  /* ============ BATTERY F — default transition (short grace) + carve-outs ============ */
  {
    const t = now();
    const claim = makeClaim({
      invoiceId: `f1f_${t}_${Math.random().toString(16).slice(2, 6)}`, amount: u(20_000_000n),
      issuedAt: t - 3 * 86400, dueAt: t - 2 * 86400, gracePeriodSeconds: 3600, lateFeeBpsPerDay: 1000,
    });
    const issued = await issueClaim(claim);
    requireCond("F: issue 201 (short-grace terms)", issued.status === 201, `status ${issued.status}`);
    const invoiceId = String(issued.json.invoiceId);
    const debtorSig = await countersign(claim, "debtor");
    await rest("POST", `/v1/invoices/${invoiceId}/ack`, { decision: "acknowledge", debtorSignature: debtorSig }, DEBTOR);
    const view = await receivable(invoiceId);
    const days = wholeDaysPastDue(claim.dueAt, 3600, now());
    check("F: overdue + accruing before DEFAULT (grace 1h elapsed)", view.overdue === true && view.lateFeeAccrued === u(lateFee(20_000_000n, 0n, 1000, days)), `days=${days} fee ${String(view.lateFeeAccrued)}`);

    const issuerSig = await countersign(claim, "issuer");
    const recordedAt = now();
    const gap = recordedAt - (claim.dueAt + claim.gracePeriodSeconds);
    const appended = await appendWithRetry({
      invoiceId,
      type: "DEFAULT",
      actor: ISSUER,
      role: "ISSUER",
      claimHash: invoiceClaimDigest(claim, SWAP),
      signature: issuerSig,
      payload: { declaredAfterGraceSeconds: gap },
      recordedAt,
    }, "DEFAULT");
    check("F: DEFAULT appended (issuer-asserted, declaredAfterGraceSeconds == computed gap)", appended.status === "DEFAULTED", `status ${appended.status} gap ${gap}`);
    const after = await receivable(invoiceId);
    // ROUND-13 (H) FEE FREEZE: the clock pins to the DEFAULT event's recordedAt —
    // the fee equals the fee AT DECLARATION and a later read never grows it.
    const frozenDays = wholeDaysPastDue(claim.dueAt, 3600, recordedAt);
    const laterRead = await receivable(invoiceId);
    check("F: DEFAULTED fee FROZEN at the DEFAULT declaration (round-13 G-3 — terminals are absorbing)", after.status === "DEFAULTED" && after.lateFeeAccrued === u(lateFee(20_000_000n, 0n, 1000, frozenDays)), `status ${String(after.status)} fee ${String(after.lateFeeAccrued)} frozenDays=${frozenDays}`);
    check("F: the frozen fee HOLDS at a later read (two dashboards agree)", laterRead.lateFeeAccrued === after.lateFeeAccrued, `${laterRead.lateFeeAccrued} == ${after.lateFeeAccrued}`);
    const intent = await rest("POST", `/v1/invoices/${invoiceId}/payments`, { templateId: "swap-direct" }, DEBTOR);
    check("F: no intents on DEFAULTED", intent.status === 409, `status ${intent.status}`);
    receipts.push(`F: DEFAULT after ${gap}s past grace — asserted signal; the late-fee clock FROZE at the declaration (round-13 G-3, R-5 posture)`);
  }

  /* ============ BATTERY G — DEFAULT-before-grace refuses; gate ordering ============ */
  {
    const t = now();
    const claim = makeClaim({ invoiceId: `f1g_${t}_${Math.random().toString(16).slice(2, 6)}`, amount: u(5_000_000n), dueAt: t + 86400, gracePeriodSeconds: 0 });
    const issued = await issueClaim(claim);
    requireCond("G: issue 201", issued.status === 201, `status ${issued.status}`);
    const invoiceId = String(issued.json.invoiceId);
    const issuerSig = await countersign(claim, "issuer");
    let refused = false;
    try {
      await appendWithRetry({
        invoiceId, type: "DEFAULT", actor: ISSUER, role: "ISSUER",
        claimHash: invoiceClaimDigest(claim, SWAP), signature: issuerSig,
        payload: { declaredAfterGraceSeconds: 0 }, recordedAt: now(),
      }, "DEFAULT-before-grace");
    } catch (err) {
      refused = err instanceof LedgerError && err.code === "INVOICE_STATE_INVALID" && err.httpStatus === 409;
    }
    check("G: DEFAULT before dueAt + grace refuses 409 (pure time check)", refused, "expected INVOICE_STATE_INVALID");

    // Gate ordering: a foreign-chain claim answers the ACTIVE-CHAIN refusal
    // (400) — never a jurisdiction verdict on the wrong chain.
    const foreign = makeClaim({ invoiceId: `f1g2_${t}_${Math.random().toString(16).slice(2, 6)}`, amount: u(5_000_000n), settleChainId: 8453 });
    const foreignIssue = await issueClaim(foreign);
    check("G: ACTIVE-CHAIN pre-check precedes the R-4 gate (foreign chain -> 400 INVOICE_CHAIN_NOT_ACTIVE)", foreignIssue.status === 400 && foreignIssue.json.code === "INVOICE_CHAIN_NOT_ACTIVE", `status ${foreignIssue.status} ${String(foreignIssue.json.code)}`);
  }

  printSummaryAndExit();
}

await main();
