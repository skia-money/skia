/**
 * Sovereign Wallet — client-side formatting & misc helpers (Task 2-b).
 */

/** Format a decimal-string amount for display (e.g. "1000.123456" -> "1,000.123"). */
export function fmtAmount(value: string | number | null | undefined, maxFrac = 6): string {
  const n = typeof value === "number" ? value : Number.parseFloat(value ?? "");
  if (!Number.isFinite(n)) return "0";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: maxFrac }).format(n);
}

/** Format a decimal-string USD value (e.g. "1250.5" -> "$1,250.50"). */
export function fmtUsd(value: string | number | null | undefined): string {
  const n = typeof value === "number" ? value : Number.parseFloat(value ?? "");
  if (!Number.isFinite(n)) return "$0.00";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

/** Convert x402 base-units (e.g. "100" @ 6 decimals) into a decimal amount ("0.0001"). */
export function fromBaseUnits(amount: string | number, decimals: number): string {
  const n = typeof amount === "number" ? amount : Number.parseFloat(amount);
  if (!Number.isFinite(n)) return "0";
  const s = (n / Math.pow(10, decimals)).toFixed(Math.max(0, decimals));
  return s.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") || "0";
}

/** 0x1234…abcd style truncation for wallet addresses. */
export function truncateAddr(addr: string): string {
  if (!addr) return "";
  return addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}

/** Generic middle truncation for long ids/hashes. */
export function truncateMid(value: string, head = 10, tail = 6): string {
  if (!value) return "";
  return value.length > head + tail + 3 ? `${value.slice(0, head)}…${value.slice(-tail)}` : value;
}

/** Relative time ("just now", "42s ago", "3m ago", …). */
export function relTime(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Cryptographically random hex string of `chars` length (used for AirSwap order nonces). */
export function randomHex(chars: number): string {
  const bytes = new Uint8Array(Math.ceil(chars / 2));
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").slice(0, chars);
}

/** Decode a base64 payload (e.g. the x402 `X-Payment-Request` header) into JSON. */
export function decodeBase64Json<T>(b64: string): T | null {
  try {
    return JSON.parse(atob(b64.replace(/\s/g, ""))) as T;
  } catch {
    return null;
  }
}
