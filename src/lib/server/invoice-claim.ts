/**
 * src/lib/server/invoice-claim.ts — THE CLAIM CRYPTO (work order step 3).
 *
 * The EIP-712 InvoiceClaim layer that the ledger (step 2) treats as trusted
 * input. BYTE-MATCH DISCIPLINE (spec InvoiceClaim, docs/mvp-spec-v0.4.7.yaml):
 * the canonical encodeType is LAW and the verifying implementation MUST hash
 * EXACTLY this string — the same discipline as the ORDER_TYPEHASH reference in
 * docs/settlement-interface-reference.md:
 *
 *   InvoiceClaim(address issuer,address debtor,uint256 amount,string currency,
 *                uint64 settleChainId,uint64 issuedAt,uint64 dueAt,
 *                uint32 gracePeriodSeconds,uint32 lateFeeBpsPerDay,
 *                string feeBearer,string invoiceId,string memo,string externalRef)
 *
 * Per EIP-712: string members hash to keccak256 of their UTF-8 bytes, and ALL
 * members are ALWAYS encoded (an absent externalRef encodes the empty string)
 * so the digest is total — no dynamic-member omission.
 *
 * DOMAIN (D-INV-1, R-7 — the DECIDED ruling): { name: "Skia InvoiceClaim",
 * version: "1", chainId: settleChainId, verifyingContract: <pinned SwapERC20
 * on settleChainId> } — the claim's signature is anchored to the rail where it
 * resolves. The claimHash the ledger stores IS this digest: every
 * countersignature (ACK/REJECT/DISPUTE) and every CreditNotice references it.
 *
 * PURITY: no I/O, no clock — the caller supplies the verifyingContract and all
 * claim fields (the service layer owns clocks and registry reads).
 */
import {
  encodeAbiParameters,
  hashTypedData,
  keccak256,
  recoverTypedDataAddress,
  toHex,
  verifyTypedData,
  type Hex,
  type TypedData,
  type TypedDataDomain,
} from "viem";
import type { InvoiceClaimFields } from "@/lib/server/invoice-fold";

/** Spec law — the canonical encodeType, byte-exact. */
export const INVOICE_CLAIM_ENCODE_TYPE =
  "InvoiceClaim(address issuer,address debtor,uint256 amount,string currency,uint64 settleChainId,uint64 issuedAt,uint64 dueAt,uint32 gracePeriodSeconds,uint32 lateFeeBpsPerDay,string feeBearer,string invoiceId,string memo,string externalRef)" as const;

/**
 * The typed-data struct types, member order == the canonical encodeType.
 * uint64/uint32 are valid EIP-712 value types; viem's runtime encoder accepts
 * them while its TS surface only lists canonical sizes — the cast carries the
 * byte-match comment, never a behavioral bypass (the property test cross-checks
 * the digest against a hand-rolled encode over THIS exact typestring).
 */
const INVOICE_CLAIM_TYPES = {
  InvoiceClaim: [
    { name: "issuer", type: "address" },
    { name: "debtor", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "currency", type: "string" },
    { name: "settleChainId", type: "uint64" },
    { name: "issuedAt", type: "uint64" },
    { name: "dueAt", type: "uint64" },
    { name: "gracePeriodSeconds", type: "uint32" },
    { name: "lateFeeBpsPerDay", type: "uint32" },
    { name: "feeBearer", type: "string" },
    { name: "invoiceId", type: "string" },
    { name: "memo", type: "string" },
    { name: "externalRef", type: "string" },
  ],
} as unknown as TypedData;

/** D-INV-1: the claim is anchored to the rail where it resolves. */
export function invoiceClaimDomain(args: {
  settleChainId: number;
  verifyingContract: `0x${string}`;
}): TypedDataDomain {
  return {
    name: "Skia InvoiceClaim",
    version: "1",
    chainId: args.settleChainId,
    verifyingContract: args.verifyingContract,
  };
}

/** Sign the claim with ANY key (the desk signs its own receivables on the demo path). */
export async function signInvoiceClaim(args: {
  privateKey: string;
  claim: InvoiceClaimFields;
  verifyingContract: `0x${string}`;
}): Promise<string> {
  const { privateKeyToAccount } = await import("viem/accounts");
  const account = privateKeyToAccount(args.privateKey as `0x${string}`);
  return account.signTypedData({
    domain: invoiceClaimDomain({ settleChainId: args.claim.settleChainId, verifyingContract: args.verifyingContract }),
    types: INVOICE_CLAIM_TYPES,
    primaryType: "InvoiceClaim",
    message: claimMessage(args.claim),
  });
}

/** The typed-data message exactly as encoded (all 13 members, always present). */
function claimMessage(claim: InvoiceClaimFields) {
  return {
    issuer: claim.issuer as `0x${string}`,
    debtor: claim.debtor as `0x${string}`,
    amount: BigInt(claim.amount),
    currency: claim.currency,
    settleChainId: claim.settleChainId,
    issuedAt: claim.issuedAt,
    dueAt: claim.dueAt,
    gracePeriodSeconds: claim.gracePeriodSeconds,
    lateFeeBpsPerDay: claim.lateFeeBpsPerDay,
    feeBearer: claim.feeBearer,
    invoiceId: claim.invoiceId,
    memo: claim.memo,
    externalRef: claim.externalRef,
  };
}

/** The EIP-712 digest — this IS the claimHash the ledger binds everything to. */
export function invoiceClaimDigest(
  claim: InvoiceClaimFields,
  verifyingContract: `0x${string}`,
): `0x${string}` {
  return hashTypedData({
    domain: invoiceClaimDomain({ settleChainId: claim.settleChainId, verifyingContract }),
    types: INVOICE_CLAIM_TYPES,
    primaryType: "InvoiceClaim",
    message: claimMessage(claim),
  });
}

/** Verify an issuer signature over the claim digest; returns the recovered address. */
export async function verifyInvoiceClaimSignature(args: {
  claim: InvoiceClaimFields;
  signature: string;
  verifyingContract: `0x${string}`;
}): Promise<string | null> {
  if (!/^0x[a-fA-F0-9]{130}$/.test(args.signature)) return null;
  try {
    const ok = await verifyTypedData({
      address: args.claim.issuer as `0x${string}`,
      domain: invoiceClaimDomain({ settleChainId: args.claim.settleChainId, verifyingContract: args.verifyingContract }),
      types: INVOICE_CLAIM_TYPES,
      primaryType: "InvoiceClaim",
      message: claimMessage(args.claim),
      signature: args.signature as `0x${string}`,
    });
    return ok ? args.claim.issuer : null;
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------------------
 * CANONICAL ENCODING CROSS-CHECK — the byte-match discipline, mechanized.
 *
 * HashStruct per EIP-712, hand-rolled over INVOICE_CLAIM_ENCODE_TYPE:
 *   typeHash    = keccak256(encodeType utf8)
 *   structHash  = keccak256(abi.encode(typeHash, ...members))
 *     value types in place; dynamic (string) members replaced by
 *     keccak256(utf8 bytes); uint64/uint32 encoded as 32-byte big-endian.
 *   digest      = keccak256(0x1901 ‖ domainSeparator ‖ structHash)
 * The property test proves viem's digest byte-matches this independent path
 * (the spec's "MUST hash EXACTLY this string" enforced by construction).
 * ------------------------------------------------------------------------- */

const EIP712_DOMAIN_TYPEHASH = keccak256(
  toHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
);

export function invoiceClaimDomainSeparator(args: {
  settleChainId: number;
  verifyingContract: `0x${string}`;
}): `0x${string}` {
  const encoded = encodeAbiParameters(
    [
      { type: "bytes32", name: "typeHash" },
      { type: "bytes32", name: "nameHash" },
      { type: "bytes32", name: "versionHash" },
      { type: "uint256", name: "chainId" },
      { type: "address", name: "verifyingContract" },
    ],
    [
      EIP712_DOMAIN_TYPEHASH,
      keccak256(toHex("Skia InvoiceClaim")),
      keccak256(toHex("1")),
      BigInt(args.settleChainId),
      args.verifyingContract,
    ] as const,
  );
  return keccak256(encoded);
}

/** Independent struct hash over the EXACT canonical encodeType. */
export function invoiceClaimStructHash(claim: InvoiceClaimFields): `0x${string}` {
  const typeHash = keccak256(toHex(INVOICE_CLAIM_ENCODE_TYPE));
  const encoded = encodeAbiParameters(
    [
      { type: "bytes32", name: "typeHash" },
      { type: "address", name: "issuer" },
      { type: "address", name: "debtor" },
      { type: "uint256", name: "amount" },
      { type: "bytes32", name: "currencyHash" }, // keccak(currency) — dynamic member
      { type: "uint256", name: "settleChainId" }, // uint64 widened
      { type: "uint256", name: "issuedAt" }, // uint64 widened
      { type: "uint256", name: "dueAt" }, // uint64 widened
      { type: "uint256", name: "gracePeriodSeconds" }, // uint32 widened
      { type: "uint256", name: "lateFeeBpsPerDay" }, // uint32 widened
      { type: "bytes32", name: "feeBearerHash" }, // keccak(feeBearer) — dynamic member
      { type: "bytes32", name: "invoiceIdHash" }, // keccak(invoiceId) — dynamic member
      { type: "bytes32", name: "memoHash" }, // keccak(memo) — dynamic member
      { type: "bytes32", name: "externalRefHash" }, // keccak(externalRef) — dynamic member
    ],
    [
      typeHash,
      claim.issuer as `0x${string}`,
      claim.debtor as `0x${string}`,
      BigInt(claim.amount),
      keccak256(toHex(claim.currency)),
      BigInt(claim.settleChainId),
      BigInt(claim.issuedAt),
      BigInt(claim.dueAt),
      BigInt(claim.gracePeriodSeconds),
      BigInt(claim.lateFeeBpsPerDay),
      keccak256(toHex(claim.feeBearer)),
      keccak256(toHex(claim.invoiceId)),
      keccak256(toHex(claim.memo)),
      keccak256(toHex(claim.externalRef)),
    ] as const,
  );
  return keccak256(encoded);
}

/** keccak256(0x1901 ‖ domainSeparator ‖ structHash) — the hand-rolled digest. */
export function invoiceClaimDigestCanonical(
  claim: InvoiceClaimFields,
  verifyingContract: `0x${string}`,
): `0x${string}` {
  const domain = invoiceClaimDomainSeparator({ settleChainId: claim.settleChainId, verifyingContract });
  const struct = invoiceClaimStructHash(claim);
  return keccak256((`0x1901${domain.slice(2)}${struct.slice(2)}`) as Hex);
}

/* ---------------------------------------------------------------------------
 * COUNTERSIGNATURES (work order step 4) — ACK/REJECT/DISPUTE/VOID/DEFAULT all
 * countersign the SAME claim digest (one-pattern rule, confirmed vote #1: NO
 * second EIP-712 type for the ack). The issuer-verify above is the ISSUE gate;
 * the REST layer needs RECOVERY (who signed?) because the countersignature's
 * signer MUST be the debtor (or the issuer for issuer-side acts) — recovery
 * answers that directly, without guessing the expected address first.
 * ------------------------------------------------------------------------- */

/** Recover the signer of a signature over the claim digest (any party). */
export async function recoverInvoiceClaimSigner(args: {
  claim: InvoiceClaimFields;
  signature: string;
  verifyingContract: `0x${string}`;
}): Promise<string | null> {
  if (!/^0x[a-fA-F0-9]{130}$/.test(args.signature)) return null;
  try {
    return await recoverTypedDataAddress({
      domain: invoiceClaimDomain({ settleChainId: args.claim.settleChainId, verifyingContract: args.verifyingContract }),
      types: INVOICE_CLAIM_TYPES,
      primaryType: "InvoiceClaim",
      message: claimMessage(args.claim),
      signature: args.signature as `0x${string}`,
    });
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------------------
 * CREDITNOTICE — the ONLY second EIP-712 type on the invoice surface
 * (confirmed vote #2; spec CreditNotice schema, docs/mvp-spec-v0.4.7.yaml).
 * Canonical encodeType is LAW (same byte-match discipline as the claim):
 *
 *   CreditNotice(bytes32 claimHash,string creditId,uint256 amount,
 *                uint64 issuedAt,string memo)
 *
 * Same D-INV-1 domain as the referenced claim (name "Skia InvoiceClaim",
 * version "1", chainId = settleChainId, verifyingContract = pinned SwapERC20).
 * The signature MUST recover to the referenced claim's issuer.
 * ------------------------------------------------------------------------- */

export interface CreditNoticeFields {
  claimHash: string; // bytes32 — binds the note to ONE claim
  creditId: string; // unique per invoice
  amount: string; // atomic units of the claim currency (uint256)
  issuedAt: number; // unix seconds (uint64)
  memo: string;
}

/** Spec law — the canonical CreditNotice encodeType, byte-exact. */
export const CREDIT_NOTICE_ENCODE_TYPE =
  "CreditNotice(bytes32 claimHash,string creditId,uint256 amount,uint64 issuedAt,string memo)" as const;

const CREDIT_NOTICE_TYPES = {
  CreditNotice: [
    { name: "claimHash", type: "bytes32" },
    { name: "creditId", type: "string" },
    { name: "amount", type: "uint256" },
    { name: "issuedAt", type: "uint64" },
    { name: "memo", type: "string" },
  ],
} as unknown as TypedData;

function creditNoticeMessage(notice: CreditNoticeFields) {
  return {
    claimHash: notice.claimHash as `0x${string}`,
    creditId: notice.creditId,
    amount: BigInt(notice.amount),
    issuedAt: notice.issuedAt,
    memo: notice.memo,
  };
}

/** The CreditNotice digest in the SAME D-INV-1 domain as the referenced claim. */
export function creditNoticeDigest(
  notice: CreditNoticeFields,
  domain: { settleChainId: number; verifyingContract: `0x${string}` },
): `0x${string}` {
  return hashTypedData({
    domain: invoiceClaimDomain({ settleChainId: domain.settleChainId, verifyingContract: domain.verifyingContract }),
    types: CREDIT_NOTICE_TYPES,
    primaryType: "CreditNotice",
    message: creditNoticeMessage(notice),
  });
}

/** Sign a CreditNotice with ANY key (recovery to issuer is the caller's gate). */
export async function signCreditNotice(args: {
  privateKey: string;
  notice: CreditNoticeFields;
  domain: { settleChainId: number; verifyingContract: `0x${string}` };
}): Promise<string> {
  const { privateKeyToAccount } = await import("viem/accounts");
  const account = privateKeyToAccount(args.privateKey as `0x${string}`);
  return account.signTypedData({
    domain: invoiceClaimDomain({ settleChainId: args.domain.settleChainId, verifyingContract: args.domain.verifyingContract }),
    types: CREDIT_NOTICE_TYPES,
    primaryType: "CreditNotice",
    message: creditNoticeMessage(args.notice),
  });
}

/** Recover the signer of a CreditNotice signature; null on malformed/failed. */
export async function recoverCreditNoticeSigner(args: {
  notice: CreditNoticeFields;
  signature: string;
  domain: { settleChainId: number; verifyingContract: `0x${string}` };
}): Promise<string | null> {
  if (!/^0x[a-fA-F0-9]{130}$/.test(args.signature)) return null;
  try {
    return await recoverTypedDataAddress({
      domain: invoiceClaimDomain({ settleChainId: args.domain.settleChainId, verifyingContract: args.domain.verifyingContract }),
      types: CREDIT_NOTICE_TYPES,
      primaryType: "CreditNotice",
      message: creditNoticeMessage(args.notice),
      signature: args.signature as `0x${string}`,
    });
  } catch {
    return null;
  }
}

/* ------------------------- canonical cross-check (byte-match) ------------- */

const CREDIT_NOTICE_TYPEHASH = keccak256(toHex(CREDIT_NOTICE_ENCODE_TYPE));

/** Independent struct hash over the EXACT canonical CreditNotice encodeType. */
export function creditNoticeStructHash(notice: CreditNoticeFields): `0x${string}` {
  const encoded = encodeAbiParameters(
    [
      { type: "bytes32", name: "typeHash" },
      { type: "bytes32", name: "claimHash" },
      { type: "bytes32", name: "creditIdHash" }, // keccak(creditId) — dynamic member
      { type: "uint256", name: "amount" },
      { type: "uint256", name: "issuedAt" }, // uint64 widened
      { type: "bytes32", name: "memoHash" }, // keccak(memo) — dynamic member
    ],
    [
      CREDIT_NOTICE_TYPEHASH,
      notice.claimHash as `0x${string}`,
      keccak256(toHex(notice.creditId)),
      BigInt(notice.amount),
      BigInt(notice.issuedAt),
      keccak256(toHex(notice.memo)),
    ] as const,
  );
  return keccak256(encoded);
}

/** keccak256(0x1901 ‖ D-INV-1 domainSeparator ‖ structHash) — hand-rolled. */
export function creditNoticeDigestCanonical(
  notice: CreditNoticeFields,
  domain: { settleChainId: number; verifyingContract: `0x${string}` },
): `0x${string}` {
  const sep = invoiceClaimDomainSeparator({ settleChainId: domain.settleChainId, verifyingContract: domain.verifyingContract });
  const struct = creditNoticeStructHash(notice);
  return keccak256((`0x1901${sep.slice(2)}${struct.slice(2)}`) as Hex);
}
