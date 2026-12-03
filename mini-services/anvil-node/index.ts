/**
 * anvil-node — local dev EVM chain (chainId 31337) backing SKIA_EVM_NETWORK=local-anvil.
 * The actual process is anvil (foundry), launched by `bun run dev` in this folder.
 * Dev keys: Anvil prefunded #0 is the local deployer; the SKIA_RELAYER_KEY /
 * SKIA_SPONSOR_KEY roles are funded from #0 after deployment (see
 * tool-results/seed-dev-chain.mjs).
 */
export {};
