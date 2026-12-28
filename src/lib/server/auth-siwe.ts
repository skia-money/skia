/**
 * auth-siwe.ts — WS-G Phase 1, server v1.7.0 cut: real signature-verified auth.
 *
 * Scope (docs/workstreams/identity-identitider-v0.3.0.md §2, adopted):
 *   1. SIWE (EIP-4361) sign-in for the hosted UI — wallet signs a server-built
 *      message; server verifies domain/uri/nonce/issued-at and issues a
 *      session token (cookie).
 *   2. Real ethSigAuth for API agents — bearer becomes a short-lived token
 *      derived from an EIP-191 signature over a server-issued challenge.
 *      Address is RECOVERED, never asserted.
 *   3. Nonce store: single-use, TTL'd, replay-protected.
 *
 * Guarantees kept (posture §5): 401/403 shapes on EXISTING routes stay
 * UNCHANGED — legacy address-as-bearer keeps running verbatim; the strict
 * flip is a separate reviewed commit. Identity ≠ settlement: NOTHING here
 * substitutes for the EIP-712 maker `Order` signature that SwapERC20
 * verifies via ecrecover; these signatures authorize identity only.
 *
 * Storage note: the challenge store is in-memory (restart forgets pending
 * challenges — clients re-request; acceptable for an ephemeral, TTL-bound
 * credential). Durable store is a named follow-up, not silent debt.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getAddress, recoverMessageAddress, type Address } from "viem";

// ─── constants ───────────────────────────────────────────────────────────────

export const AUTH_STATEMENT =
  "Sign in to Skia. This is an identity signature only - it does not authorize any transaction, transfer, or order.";

const CHALLENGE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const AGENT_TOKEN_TTL_S = 60 * 60; // 1 hour
const SESSION_TOKEN_TTL_S = 24 * 60 * 60; // 24 hours
const TOKEN_PREFIX = "skia_";
const TOKEN_VERSION = "v1";
const CHAIN_ID = Number(process.env.SKIA_AUTH_CHAIN_ID ?? "130");

const AGENT_CHALLENGE_PURPOSE =
  "api-authentication (identity only - does not authorize transactions)";

// ─── typed auth errors (carried to routes; registry codes documented there) ──

export type AuthErrorCode =
  | "AUTH_MALFORMED_MESSAGE"
  | "AUTH_DOMAIN_MISMATCH"
  | "AUTH_NONCE_UNKNOWN"
  | "AUTH_MESSAGE_EXPIRED"
  | "AUTH_SIGNATURE_INVALID"
  | "AUTH_SECRET_UNCONFIGURED";

export class AuthError extends Error {
  constructor(
    public code: AuthErrorCode,
    message: string
  ) {
    super(message);
    this.name = "AuthError";
  }
}

// ─── challenge store (single-use, TTL, in-memory) ────────────────────────────

interface ChallengeRecord {
  mode: "siwe" | "agent";
  address: string; // lowercased at issue time
  domain: string;
  uri: string;
  nonce: string;
  issuedAt: string; // ISO 8601
  expiresAtMs: number;
  consumed: boolean;
}

const challenges = new Map<string, ChallengeRecord>();

function sweepExpired(): void {
  const now = Date.now();
  for (const [nonce, rec] of challenges) {
    if (rec.expiresAtMs < now) challenges.delete(nonce);
  }
}

function newNonce(): string {
  return randomBytes(16).toString("hex");
}

function isoNow(): string {
  return new Date().toISOString();
}

/** Issue a challenge for either mode. Returns the SIWE message text or the agent challenge text. */
export function issueChallenge(input: {
  mode: "siwe" | "agent";
  address: string;
  domain: string;
  origin: string;
}): { nonce: string; issuedAt: string; expiresAt: string; message: string } {
  let address: Address;
  try {
    address = getAddress(input.address); // checksum validation — malformed maps to a registry code
  } catch {
    throw new AuthError("AUTH_MALFORMED_MESSAGE", "address failed EIP-55 checksum validation.");
  }
  const nonce = newNonce();
  const issuedAt = isoNow();
  const expiresAtMs = Date.now() + CHALLENGE_TTL_MS;
  const record: ChallengeRecord = {
    mode: input.mode,
    address: address.toLowerCase(),
    domain: input.domain,
    uri: input.origin,
    nonce,
    issuedAt,
    expiresAtMs,
    consumed: false,
  };
  challenges.set(nonce, record);
  sweepExpired();

  const message =
    input.mode === "siwe"
      ? buildSiweMessage({ address, domain: input.domain, uri: input.origin, nonce, issuedAt })
      : buildAgentChallenge({ address, nonce, issuedAt, expiresAt: new Date(expiresAtMs).toISOString() });

  return { nonce, issuedAt, expiresAt: new Date(expiresAtMs).toISOString(), message };
}

function buildSiweMessage(input: {
  address: string;
  domain: string;
  uri: string;
  nonce: string;
  issuedAt: string;
}): string {
  return [
    `${input.domain} wants you to sign in with your Ethereum account:`,
    input.address,
    "",
    AUTH_STATEMENT,
    "",
    `URI: ${input.uri}`,
    "Version: 1",
    `Chain ID: ${CHAIN_ID}`,
    `Nonce: ${input.nonce}`,
    `Issued At: ${input.issuedAt}`,
    `Expiration Time: ${new Date(Date.now() + CHALLENGE_TTL_MS).toISOString()}`,
  ].join("\n");
}

function buildAgentChallenge(input: {
  address: string;
  nonce: string;
  issuedAt: string;
  expiresAt: string;
}): string {
  return [
    "skia-auth-challenge v1",
    `address: ${input.address}`,
    `nonce: ${input.nonce}`,
    `issued-at: ${input.issuedAt}`,
    `expires-at: ${input.expiresAt}`,
    `purpose: ${AGENT_CHALLENGE_PURPOSE}`,
  ].join("\n");
}

// ─── EIP-4361 parsing / validation ───────────────────────────────────────────

interface ParsedSiwe {
  domain: string;
  address: string;
  statement: string;
  uri: string;
  version: string;
  chainId: number;
  nonce: string;
  issuedAt: string;
  expirationTime?: string;
  notBefore?: string;
}

export function parseSiweMessage(raw: string): ParsedSiwe {
  const lines = raw.split("\n");
  const header = lines[0] ?? "";
  const sep = " wants you to sign in with your Ethereum account:";
  if (!header.endsWith(sep)) {
    throw new AuthError("AUTH_MALFORMED_MESSAGE", "Missing EIP-4361 header line.");
  }
  const domain = header.slice(0, header.length - sep.length).trim();
  if (!domain) throw new AuthError("AUTH_MALFORMED_MESSAGE", "Empty domain.");
  if (lines[1] === undefined || !/^0x[a-fA-F0-9]{40}$/.test(lines[1].trim())) {
    throw new AuthError("AUTH_MALFORMED_MESSAGE", "Missing or malformed address line.");
  }

  const fields = new Map<string, string>();
  const statementLines: string[] = [];
  let inFields = false;
  for (const line of lines.slice(2)) {
    if (/^(URI|Version|Chain ID|Nonce|Issued At|Expiration Time|Not Before|Request ID):/.test(line)) {
      inFields = true;
      const idx = line.indexOf(":");
      fields.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
      continue;
    }
    if (!inFields && line.trim() !== "") statementLines.push(line);
  }

  const uri = fields.get("URI");
  const version = fields.get("Version");
  const chainIdRaw = fields.get("Chain ID");
  const nonce = fields.get("Nonce");
  const issuedAt = fields.get("Issued At");
  if (!uri || !version || !chainIdRaw || !nonce || !issuedAt) {
    throw new AuthError("AUTH_MALFORMED_MESSAGE", "Missing required EIP-4361 field(s).");
  }
  const chainId = Number(chainIdRaw);
  if (!Number.isInteger(chainId) || chainId <= 0) {
    throw new AuthError("AUTH_MALFORMED_MESSAGE", "Malformed Chain ID.");
  }

  return {
    domain,
    address: lines[1].trim(),
    statement: statementLines.join("\n"),
    uri,
    version,
    chainId,
    nonce,
    issuedAt,
    expirationTime: fields.get("Expiration Time"),
    notBefore: fields.get("Not Before"),
  };
}

function validateSiweContext(parsed: ParsedSiwe, record: ChallengeRecord, now: number): void {
  if (parsed.domain !== record.domain) {
    throw new AuthError("AUTH_DOMAIN_MISMATCH", `Domain "${parsed.domain}" does not match the issued challenge domain.`);
  }
  if (parsed.uri !== record.uri) {
    throw new AuthError("AUTH_DOMAIN_MISMATCH", `URI "${parsed.uri}" does not match the issued challenge URI.`);
  }
  if (parsed.chainId !== CHAIN_ID) {
    throw new AuthError("AUTH_DOMAIN_MISMATCH", `Chain ID ${parsed.chainId} does not match ${CHAIN_ID}.`);
  }
  if (parsed.statement !== AUTH_STATEMENT) {
    throw new AuthError("AUTH_MALFORMED_MESSAGE", "Statement does not match the server-issued statement.");
  }
  if (parsed.address.toLowerCase() !== record.address) {
    throw new AuthError("AUTH_SIGNATURE_INVALID", "Message address does not match the challenged address.");
  }
  if (parsed.expirationTime && Date.parse(parsed.expirationTime) < now) {
    throw new AuthError("AUTH_MESSAGE_EXPIRED", "Message is past its Expiration Time.");
  }
  if (parsed.notBefore && Date.parse(parsed.notBefore) > now) {
    throw new AuthError("AUTH_MESSAGE_EXPIRED", "Message is not valid before its Not Before time.");
  }
}

// ─── consume + recover ───────────────────────────────────────────────────────

function consumeChallenge(nonce: string, mode: "siwe" | "agent", now: number): ChallengeRecord {
  const record = challenges.get(nonce);
  if (!record || record.mode !== mode) {
    throw new AuthError("AUTH_NONCE_UNKNOWN", "Unknown, expired, or wrong-mode nonce.");
  }
  if (record.consumed) {
    throw new AuthError("AUTH_NONCE_UNKNOWN", "Nonce already used (replay refused).");
  }
  if (record.expiresAtMs < now) {
    challenges.delete(nonce);
    throw new AuthError("AUTH_NONCE_UNKNOWN", "Challenge expired.");
  }
  record.consumed = true;
  challenges.delete(nonce); // single-use: gone after successful consume
  return record;
}

export interface VerifiedIdentity {
  address: Address; // checksummed
  method: "challenge-signed" | "siwe-session";
  nonce: string;
}

/** SIWE path: parse → validate against the issued record → EIP-191 recover → identity. */
export async function verifySiweSignIn(input: { message: string; signature: string }): VerifiedIdentity {
  const parsed = parseSiweMessage(input.message);
  const now = Date.now();
  const record = consumeChallenge(parsed.nonce, "siwe", now);
  validateSiweContext(parsed, record, now);

  let recovered: string;
  try {
    recovered = await recoverMessageAddress({ message: input.message, signature: input.signature as `0x${string}` });
  } catch {
    throw new AuthError("AUTH_SIGNATURE_INVALID", "Signature recovery failed.");
  }
  if (recovered.toLowerCase() !== record.address) {
    throw new AuthError("AUTH_SIGNATURE_INVALID", "Recovered signer does not match the challenged address.");
  }
  return { address: getAddress(recovered), method: "siwe-session", nonce: parsed.nonce };
}

/** Agent path: EIP-191 signature over the exact challenge text → identity. */
export async function verifyAgentChallenge(input: { challenge: string; signature: string }): VerifiedIdentity {
  const nonceMatch = /^nonce: ([0-9a-f]{32})$/m.exec(input.challenge);
  if (!nonceMatch) {
    throw new AuthError("AUTH_MALFORMED_MESSAGE", "Challenge text does not carry a server nonce.");
  }
  const now = Date.now();
  const record = consumeChallenge(nonceMatch[1], "agent", now);

  // Structural pin: the challenge must be byte-identical to what was issued
  // for the SAME nonce — we rebuild the expected text and require equality.
  const addressMatch = /^address: (0x[a-fA-F0-9]{40})$/m.exec(input.challenge);
  const issuedMatch = /^issued-at: (.+)$/m.exec(input.challenge);
  const expiresMatch = /^expires-at: (.+)$/m.exec(input.challenge);
  if (!addressMatch || !issuedMatch || !expiresMatch) {
    throw new AuthError("AUTH_MALFORMED_MESSAGE", "Challenge text is missing required lines.");
  }
  if (Date.parse(expiresMatch[1]) < now) {
    throw new AuthError("AUTH_MESSAGE_EXPIRED", "Challenge is past its expiry.");
  }
  const expected = buildAgentChallenge({
    address: getAddress(addressMatch[1]),
    nonce: nonceMatch[1],
    issuedAt: issuedMatch[1],
    expiresAt: expiresMatch[1],
  });
  if (expected !== input.challenge) {
    throw new AuthError("AUTH_MALFORMED_MESSAGE", "Challenge text does not match the server-issued form.");
  }

  let recovered: string;
  try {
    recovered = await recoverMessageAddress({ message: input.challenge, signature: input.signature as `0x${string}` });
  } catch {
    throw new AuthError("AUTH_SIGNATURE_INVALID", "Signature recovery failed.");
  }
  if (recovered.toLowerCase() !== record.address) {
    throw new AuthError("AUTH_SIGNATURE_INVALID", "Recovered signer does not match the challenged address.");
  }
  return { address: getAddress(recovered), method: "challenge-signed", nonce: nonceMatch[1] };
}

// ─── compact HMAC tokens (no external JWT dependency) ────────────────────────

interface TokenPayload {
  v: 1;
  address: string; // checksummed
  method: "challenge-signed" | "siwe-session";
  iat: number;
  exp: number;
  nonce: string;
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function hmac(payloadB64: string): Buffer {
  const secret = process.env.SKIA_AUTH_SECRET;
  if (!secret || secret.trim() === "") {
    throw new AuthError("AUTH_SECRET_UNCONFIGURED", "SKIA_AUTH_SECRET is not configured.");
  }
  return createHmac("sha256", secret).update(`${TOKEN_VERSION}.${payloadB64}`).digest();
}

export function issueToken(identity: VerifiedIdentity, ttlSeconds: number): { token: string; expiresAt: string } {
  const now = Math.floor(Date.now() / 1000);
  const payload: TokenPayload = {
    v: 1,
    address: identity.address,
    method: identity.method,
    iat: now,
    exp: now + ttlSeconds,
    nonce: identity.nonce,
  };
  const payloadB64 = b64url(Buffer.from(JSON.stringify(payload)));
  const mac = hmac(payloadB64);
  return {
    token: `${TOKEN_PREFIX}${TOKEN_VERSION}.${payloadB64}.${b64url(mac)}`,
    expiresAt: new Date(payload.exp * 1000).toISOString(),
  };
}

export function verifyToken(token: string): TokenPayload | null {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const body = token.slice(TOKEN_PREFIX.length);
  const parts = body.split(".");
  if (parts.length !== 3) return null;
  const [version, payloadB64, macB64] = parts;
  if (version !== TOKEN_VERSION) return null;
  let expected: Buffer;
  try {
    expected = hmac(payloadB64);
  } catch {
    return null; // unconfigured secret → treat as unauthenticated on existing routes
  }
  let provided: Buffer;
  try {
    provided = Buffer.from(macB64, "base64url");
  } catch {
    return null;
  }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString()) as TokenPayload;
    if (payload.v !== 1 || typeof payload.exp !== "number" || payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export const AGENT_TOKEN_TTL_SECONDS = AGENT_TOKEN_TTL_S;
export const SESSION_TOKEN_TTL_SECONDS = SESSION_TOKEN_TTL_S;
export const CHALLENGE_TTL_SECONDS = CHALLENGE_TTL_MS / 1000;
export const SESSION_COOKIE_NAME = "skia_session";
