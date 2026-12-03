# Universal Proxy — provenance artifacts

Fetched from Arachnid/deterministic-deployment-proxy@master via jsDelivr
(2026-10-31, Task 18). These document the canonical pre-signed deployment
transaction embedded in scripts/lib/deterministic.ts.

- arachnid-readme.md — README "Latest Outputs": proxy address, raw tx, signer, gas params
- arachnid-compile.ts — the exact construction recipe (fixed v=27, r=s=0x2222…22, nonce 0, 100 gwei, 100k gas)
- arachnid-proxy.yul — the proxy source (runtime byte-matches live code on Arbitrum/Base/OP Sepolia)
- jsdelivr-tree.json — file listing proving artifact scope at fetch time

Math re-verification (no trust in the fetch): scripts/lib/deterministic.ts
verifyProxyRawTx() recovers signer 0x3fAB184622Dc19b6109349B94811493BF2a45362
and derives CREATE(signer, 0) == 0x4e59b44847b379578588920cA78FbF26c0B4956C.
