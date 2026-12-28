/**
 * siwe-auth-property-test.ts — WS-G Phase 1 (server v1.7.0 cut) verification.
 *
 * Offline (no network): signs with viem accounts, exercises the auth-siwe
 * module end-to-end — challenge issue → EIP-191 recover → token issue/verify
 * → tamper + replay refusals. Run: bun scripts/siwe-auth-property-test.ts
 *
 * Exit 0 = all properties hold. Any refusal-path mismatch exits 1.
 */

import { privateKeyToAccount } from "viem/accounts";
import {
  AGENT_TOKEN_TTL_SECONDS,
  AuthError,
  SESSION_COOKIE_NAME,
  SESSION_TOKEN_TTL_SECONDS,
  issueChallenge,
  issueToken,
  parseSiweMessage,
  verifyAgentChallenge,
  verifySiweSignIn,
  verifyToken,
} from "../src/lib/server/auth-siwe";

process.env.SKIA_AUTH_SECRET = process.env.SKIA_AUTH_SECRET ?? "test-secret-do-not-use-in-prod";

const account = privateKeyToAccount("0x0000000000000000000000000000000000000000000000000000000000000001");
const OTHER = privateKeyToAccount("0x0000000000000000000000000000000000000000000000000000000000000002");
const DOMAIN = "api.skia.money";
const ORIGIN = "https://api.skia.money";

let pass = 0;
let fail = 0;

function ok(name: string, cond: boolean, extra?: string) {
  if (cond) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

async function expectAuthError(name: string, fn: () => unknown, code: AuthError["code"]) {
  try {
    await fn();
    ok(name, false, `expected AuthError(${code}), no throw`);
  } catch (err) {
    ok(name, err instanceof AuthError && err.code === code, err instanceof AuthError ? `got ${err.code}` : String(err));
  }
}

console.log(`=== WS-G Phase 1 auth-siwe property test — signer ${account.address} ===\n`);

// ─── agent flow ──────────────────────────────────────────────────────────────
const agentIssued = issueChallenge({ mode: "agent", address: account.address, domain: DOMAIN, origin: ORIGIN });
ok("agent challenge: nonce is 32 hex", /^[0-9a-f]{32}$/.test(agentIssued.nonce));
ok("agent challenge: carries purpose line", agentIssued.message.includes("purpose: api-authentication"));

const agentSig = await account.signMessage({ message: agentIssued.message });
const agentIdentity = await verifyAgentChallenge({ challenge: agentIssued.message, signature: agentSig });
ok("agent verify: recovered == signer", agentIdentity.address.toLowerCase() === account.address.toLowerCase());
ok("agent verify: method challenge-signed", agentIdentity.method === "challenge-signed");

const agentToken = issueToken(agentIdentity, AGENT_TOKEN_TTL_SECONDS);
ok("agent token: prefixed skia_v1.", agentToken.token.startsWith("skia_v1."));
const agentPayload = verifyToken(agentToken.token);
ok("agent token round-trip", agentPayload?.address.toLowerCase() === account.address.toLowerCase());
ok("agent token: method carried", agentPayload?.method === "challenge-signed");

// ─── siwe flow ───────────────────────────────────────────────────────────────
const siweIssued = issueChallenge({ mode: "siwe", address: account.address, domain: DOMAIN, origin: ORIGIN });
const parsed = parseSiweMessage(siweIssued.message);
ok("siwe parse: domain bound", parsed.domain === DOMAIN);
ok("siwe parse: statement is identity-only", parsed.statement.includes("does not authorize any transaction"));
ok("siwe parse: chain id", parsed.chainId === 130);

const siweSig = await account.signMessage({ message: siweIssued.message });
const siweIdentity = await verifySiweSignIn({ message: siweIssued.message, signature: siweSig });
ok("siwe verify: recovered == signer", siweIdentity.address.toLowerCase() === account.address.toLowerCase());
ok("siwe verify: method siwe-session", siweIdentity.method === "siwe-session");
const sessionToken = issueToken(siweIdentity, SESSION_TOKEN_TTL_SECONDS);
ok("session token round-trip", verifyToken(sessionToken.token)?.method === "siwe-session");

// ─── refusal paths ───────────────────────────────────────────────────────────
await expectAuthError("replay: consumed agent nonce refused", async () => {
  await verifyAgentChallenge({ challenge: agentIssued.message, signature: agentSig });
}, "AUTH_NONCE_UNKNOWN");

await expectAuthError("wrong signer refused", async () => {
  const issued = issueChallenge({ mode: "agent", address: account.address, domain: DOMAIN, origin: ORIGIN });
  const forged = await OTHER.signMessage({ message: issued.message });
  await verifyAgentChallenge({ challenge: issued.message, signature: forged });
}, "AUTH_SIGNATURE_INVALID");

await expectAuthError("tampered domain refused", async () => {
  const issued = issueChallenge({ mode: "siwe", address: account.address, domain: DOMAIN, origin: ORIGIN });
  const tampered = issued.message.replace(`${DOMAIN} wants`, `evil.example wants`);
  const sig = await account.signMessage({ message: tampered });
  await verifySiweSignIn({ message: tampered, signature: sig });
}, "AUTH_DOMAIN_MISMATCH");

await expectAuthError("tampered statement refused", async () => {
  const issued = issueChallenge({ mode: "siwe", address: account.address, domain: DOMAIN, origin: ORIGIN });
  const tampered = issued.message.replace("does not authorize", "DOES authorize");
  const sig = await account.signMessage({ message: tampered });
  await verifySiweSignIn({ message: tampered, signature: sig });
}, "AUTH_MALFORMED_MESSAGE");

await expectAuthError("nonce swap across modes refused", async () => {
  const agentIssued2 = issueChallenge({ mode: "agent", address: account.address, domain: DOMAIN, origin: ORIGIN });
  const siweIssued2 = issueChallenge({ mode: "siwe", address: account.address, domain: DOMAIN, origin: ORIGIN });
  const patched = siweIssued2.message.replace(siweIssued2.nonce, agentIssued2.nonce);
  const sig = await account.signMessage({ message: patched });
  await verifySiweSignIn({ message: patched, signature: sig });
}, "AUTH_NONCE_UNKNOWN");

await expectAuthError("garbage message refused", async () => {
  parseSiweMessage("hello world");
}, "AUTH_MALFORMED_MESSAGE");

// token tampering
const badMac = agentToken.token.slice(0, -4) + (agentToken.token.endsWith("0000") ? "1111" : "0000");
ok("token: tampered MAC rejected", verifyToken(badMac) === null);
ok("token: unknown garbage rejected", verifyToken("skia_v1.abc.def") === null);
ok("token: non-skia token rejected", verifyToken("Bearer-garbage") === null);

// unknown nonce / expired
await expectAuthError("unknown nonce refused", async () => {
  await verifyAgentChallenge({ challenge: agentIssued.message.replace(agentIssued.nonce, "f".repeat(32)), signature: agentSig });
}, "AUTH_NONCE_UNKNOWN");

console.log(`\n=== ${pass} pass, ${fail} fail ===`);
if (fail > 0) process.exit(1);
console.log(`cookie name (hosted UI): ${SESSION_COOKIE_NAME}`);
console.log("ALL PROPERTIES HOLD");
