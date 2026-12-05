export function Footer() {
  return (
    <footer className="mt-auto border-t border-border/60 py-4">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 text-xs text-muted-foreground lg:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span>Testnet: no real funds</span>
          <span aria-hidden>·</span>
          <span>
            Auth <span className="font-mono">ethSigAuth</span> bearer (testnet) · SIWE → v1.7.0
          </span>
          <span aria-hidden>·</span>
          <span className="font-mono">Skia Agentic Quote API v1.6.3 (Edge) / v1.1.x (Sovereign)</span>
        </div>
        <nav aria-label="Site links" className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <a
            href="https://docs.skia.money"
            className="transition-colors hover:text-ice"
          >
            Docs
          </a>
          <a
            href="https://github.com/skia-money/skia"
            className="transition-colors hover:text-ice"
          >
            GitHub
          </a>
          <span className="font-mono">info[]skia.money</span>
        </nav>
      </div>
    </footer>
  );
}
