import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // deployments/<network>.json is read at RUNTIME by src/lib/server/chain/
  // network.ts loadRegistry() — process.cwd()-relative. The standalone
  // output does NOT trace it by default, and the standalone server.js
  // process.chdir()s into .next/standalone at startup, so even launching
  // from the repo root resolves deployments/ against .next/standalone —
  // every registry-backed route then dies on a raw fs ENOENT (the wallet
  // routes' bare 500 / raw-ENOENT 503 symptom). Trace the directory into
  // the standalone bundle for every route that can hit the loader;
  // network.ts additionally refuses with a registry-declared
  // DEPLOYMENT_REGISTRY_MISSING (503) if a future route misses this list,
  // so the failure mode is loud and honest, never a bare 500.
  outputFileTracingIncludes: {
    "/api/wallets": ["./deployments/**/*"],
    "/api/wallets/[address]": ["./deployments/**/*"],
    "/api/wallets/[address]/faucet": ["./deployments/**/*"],
    "/api/wallets/smart": ["./deployments/**/*"],
    "/api/wallets/smart/[address]": ["./deployments/**/*"],
    "/api/wallets/smart/[address]/session-keys": ["./deployments/**/*"],
    "/api/commit": ["./deployments/**/*"],
    "/api/reveal": ["./deployments/**/*"],
    "/api/registry": ["./deployments/**/*"],
    "/api/layer-info": ["./deployments/**/*"],
    "/api/mcp": ["./deployments/**/*"],
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
};

export default nextConfig;
