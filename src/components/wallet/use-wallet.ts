"use client";

/**
 * Sovereign Wallet — client data layer (Task 2-b).
 * Zustand store + typed fetch helpers. Imports the shared contract from
 * src/lib/wallet-types.ts (never redefines it).
 */

import { create } from "zustand";
import { toast } from "sonner";

import type {
  ChainId,
  Leaderboard,
  TierStatus,
  TradeRecord,
  WalletSummary,
} from "@/lib/wallet-types";

export const WALLET_STORAGE_KEY = "sovereign-wallet-address";

/** Error with the API's {code,message} shape preserved. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

function walletAddress(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(WALLET_STORAGE_KEY);
}

/** Same as `api` but returns the raw Response — needed for the x402 402-header dance. */
export async function apiRaw(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  const addr = walletAddress();
  if (addr) headers.set("Authorization", `Bearer ${addr}`);
  if (init?.body != null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(path, { ...init, headers, cache: "no-store" });
}

/** Typed fetch helper: bearer auth + JSON error normalization into ApiError. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiRaw(path, init);
  if (!res.ok) throw await responseToError(res);
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Parse an error response body ({code,message}) into a thrown ApiError. */
export async function responseToError(res: Response): Promise<ApiError> {
  let code = "http_error";
  let message = `Request failed (HTTP ${res.status})`;
  try {
    const body = (await res.json()) as { code?: unknown; message?: unknown };
    if (typeof body?.message === "string") message = body.message;
    if (typeof body?.code === "string") code = body.code;
  } catch {
    // non-JSON error body — keep defaults
  }
  return new ApiError(message, code, res.status);
}

/** Tolerantly pull an array out of a response that may be bare or wrapped ({items|orders|…}). */
export function asArray<T>(value: unknown, wrapKeys: string[]): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object") {
    for (const key of wrapKeys) {
      const inner = (value as Record<string, unknown>)[key];
      if (Array.isArray(inner)) return inner as T[];
    }
  }
  return [];
}

export function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Unexpected error";
}

/** Extract a WalletSummary from a response that may be bare or wrapped ({wallet}). */
function extractWallet(value: unknown): WalletSummary | null {
  if (value && typeof value === "object" && "address" in value) return value as WalletSummary;
  if (value && typeof value === "object" && "wallet" in value) {
    const inner = (value as { wallet?: unknown }).wallet;
    if (inner && typeof inner === "object" && "address" in inner) return inner as WalletSummary;
  }
  return null;
}

interface WalletState {
  wallet: WalletSummary | null;
  /** initial hydration from localStorage + GET /api/wallets/[address] */
  initLoading: boolean;
  creating: boolean;
  creatingSmart: boolean;
  trades: TradeRecord[];
  tradesLoading: boolean;
  tier: TierStatus | null;
  tierLoading: boolean;
  leaderboard: Leaderboard | null;
  leaderboardLoading: boolean;
  swapChain: ChainId;
  setSwapChain: (chain: ChainId) => void;
  init: () => Promise<void>;
  createWallet: () => Promise<void>;
  createSmartWallet: () => Promise<void>;
  refresh: () => Promise<void>;
  loadTrades: () => Promise<void>;
  loadTier: () => Promise<void>;
  loadLeaderboard: () => Promise<void>;
}

export const useWalletStore = create<WalletState>()((set, get) => ({
  wallet: null,
  initLoading: true,
  creating: false,
  creatingSmart: false,
  trades: [],
  tradesLoading: false,
  tier: null,
  tierLoading: false,
  leaderboard: null,
  leaderboardLoading: false,
  // Default to the chain-backed chain (Arbitrum -> active settlement network):
  // the golden path settles for real via SwapERC20 on-chain.
  swapChain: "arbitrum",

  setSwapChain: (chain) => set({ swapChain: chain }),

  /** On mount: restore a persisted wallet address, else show onboarding. */
  init: async () => {
    set({ initLoading: true });
    const addr = walletAddress();
    if (!addr) {
      set({ initLoading: false, wallet: null });
      return;
    }
    try {
      const wallet = await api<WalletSummary>(`/api/wallets/${addr}`);
      set({ wallet, initLoading: false });
      void get().loadTrades();
      void get().loadTier();
      void get().loadLeaderboard();
    } catch (error) {
      console.error("init wallet failed:", error);
      if (error instanceof ApiError && (error.status === 404 || error.status === 400)) {
        // Wallet no longer exists server-side — clear and show onboarding.
        window.localStorage.removeItem(WALLET_STORAGE_KEY);
      } else {
        toast.error(toErrorMessage(error));
      }
      set({ wallet: null, initLoading: false });
    }
  },

  /** POST /api/wallets {label:"Demo Wallet"} → persist address → load dashboard data. */
  createWallet: async () => {
    if (get().creating) return;
    set({ creating: true });
    try {
      const raw = await api<unknown>("/api/wallets", {
        method: "POST",
        body: JSON.stringify({ label: "Demo Wallet" }),
      });
      const wallet = extractWallet(raw);
      if (!wallet || typeof wallet.address !== "string") {
        throw new ApiError("Malformed wallet response from server", "bad_response", 500);
      }
      window.localStorage.setItem(WALLET_STORAGE_KEY, wallet.address);
      set({ wallet });
      toast.success("Testnet wallet created", {
        description:
          wallet.custody === "server-custodial"
            ? "Custodial testnet key generated server-side — Arbitrum funds are live on-chain."
            : wallet.address,
      });
      void get().loadTrades();
      void get().loadTier();
      void get().loadLeaderboard();
    } catch (error) {
      console.error("createWallet failed:", error);
      toast.error(toErrorMessage(error));
    } finally {
      set({ creating: false });
    }
  },

  /**
   * POST /api/wallets/smart — Step 3 smart wallet: counterfactual SkiaAccount
   * (ERC-4337), gasless settlement via SkiaPaymaster. Same dashboard after.
   */
  createSmartWallet: async () => {
    if (get().creatingSmart) return;
    set({ creatingSmart: true });
    try {
      const raw = await api<unknown>("/api/wallets/smart", {
        method: "POST",
        body: JSON.stringify({ label: "Smart Wallet" }),
      });
      const wallet = extractWallet(raw);
      if (!wallet || typeof wallet.address !== "string") {
        throw new ApiError("Malformed smart-wallet response from server", "bad_response", 500);
      }
      window.localStorage.setItem(WALLET_STORAGE_KEY, wallet.address);
      set({ wallet });
      toast.success("Smart wallet created (ERC-4337)", {
        description:
          "Counterfactual SkiaAccount ready — settles gasless via SkiaPaymaster. The account deploys itself with the first operation.",
      });
      void get().loadTrades();
      void get().loadTier();
      void get().loadLeaderboard();
    } catch (error) {
      console.error("createSmartWallet failed:", error);
      toast.error(toErrorMessage(error));
    } finally {
      set({ creatingSmart: false });
    }
  },

  /** Re-GET the wallet summary (after swap / faucet). */
  refresh: async () => {
    const addr = walletAddress();
    if (!addr) return;
    try {
      const wallet = await api<WalletSummary>(`/api/wallets/${addr}`);
      set({ wallet });
    } catch (error) {
      console.error("refresh wallet failed:", error);
      toast.error(toErrorMessage(error));
    }
  },

  loadTrades: async () => {
    const addr = walletAddress();
    if (!addr) return;
    set({ tradesLoading: true });
    try {
      const raw = await api<unknown>(`/api/wallets/${addr}/orders`);
      const trades = asArray<TradeRecord>(raw, ["orders", "trades", "items"])
        .slice()
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
      set({ trades });
    } catch (error) {
      console.error("loadTrades failed:", error);
      toast.error(toErrorMessage(error));
    } finally {
      set({ tradesLoading: false });
    }
  },

  loadTier: async () => {
    const addr = walletAddress();
    if (!addr) return;
    set({ tierLoading: true });
    try {
      const tier = await api<TierStatus>(`/api/tier/${addr}`);
      set({ tier });
    } catch (error) {
      console.error("loadTier failed:", error);
      toast.error(toErrorMessage(error));
    } finally {
      set({ tierLoading: false });
    }
  },

  loadLeaderboard: async () => {
    const addr = walletAddress();
    if (!addr) return;
    set({ leaderboardLoading: true });
    try {
      const raw = await api<unknown>("/api/leaderboard");
      let board: Leaderboard | null = null;
      if (raw && typeof raw === "object" && Array.isArray((raw as { topAgents?: unknown }).topAgents)) {
        board = raw as Leaderboard;
      } else if (Array.isArray(raw)) {
        board = { period: "24h", topAgents: raw as Leaderboard["topAgents"] };
      }
      set({ leaderboard: board });
    } catch (error) {
      console.error("loadLeaderboard failed:", error);
      toast.error(toErrorMessage(error));
    } finally {
      set({ leaderboardLoading: false });
    }
  },
}));
