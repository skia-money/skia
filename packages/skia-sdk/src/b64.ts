/**
 * b64.ts — base64/base64url ↔ UTF-8 helpers, correct on Node and browsers.
 *
 * Extracted so both errors.ts (402 header decode) and payment.ts
 * (X-Payment-Request decode) share ONE encoding implementation — external
 * review flagged that raw `atob` mangles non-ASCII payloads and ignores
 * base64url alphabets.
 */

export function decodeBase64Utf8(input: string): string {
  const normalized = input.trim().replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  if (typeof Buffer !== "undefined") {
    return Buffer.from(padded, "base64").toString("utf8");
  }
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeBase64Utf8(value: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(value, "utf8").toString("base64");
  }
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}
