import { ShieldCheck } from "lucide-react";

export function Footer() {
  return (
    <footer className="mt-auto border-t border-border/60 py-4">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-center gap-x-2 gap-y-1 px-4 text-center text-xs text-muted-foreground">
        <ShieldCheck aria-hidden className="size-3.5 shrink-0 text-emerald-400" />
        <span>Testnet — no real funds</span>
        <span aria-hidden>•</span>
        <span>
          Auth <span className="font-mono">ethSigAuth</span> bearer (testnet) · SIWE → v1.7.0
        </span>
        <span aria-hidden>•</span>
        <span className="font-mono">Skia Agentic Quote API v1.6.3 (Edge) / v1.1.x (Sovereign)</span>
      </div>
    </footer>
  );
}
