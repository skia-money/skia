# Skia

**Settlement infrastructure for AI agents.**

Skia is a protocol for agent-to-agent and agent-to-human settlement, combining atomic commit-reveal execution, smart-account permissions, and programmable payment flows.

## Website

🌐 https://skia.money

## Current Status

Skia is deployed on nine public testnets using a deterministic CREATE2 deployment pattern.

The same contract address is used across supported test networks:

`0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42`

## Testnet Deployments

### Ethereum Sepolia
https://sepolia.etherscan.io/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Base Sepolia
https://sepolia.basescan.org/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Arbitrum Sepolia
https://sepolia.arbiscan.io/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Robinhood Testnet
https://explorer.testnet.chain.robinhood.com/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Mantle Sepolia
https://sepolia.mantlescan.xyz/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Ink Sepolia
https://explorer-sepolia.inkonchain.com/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### X Layer Testnet
https://www.okx.com/web3/explorer/xlayer-test/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Monad Testnet
https://testnet.monadvision.com/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Unichain Sepolia
https://sepolia.uniscan.xyz/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

## Repository Structure

```text
contracts/      Smart contracts
deployments/    Deployment artifacts
docs/           Specifications and protocol documentation
examples/       Example integrations
packages/       Shared libraries
prisma/         Database schema
scripts/        Build and deployment tooling
src/            Application source
tests/          Test suites
```

## Architecture

Current development includes:

- Settlement protocol
- Smart-account integration (ERC-4337)
- Session-key authorization
- Paymaster infrastructure
- OpenAPI specifications
- SDK generation
- MCP integration
- Capability registry

## Development

This repository is under active development.

Additional deployment, API, SDK, documentation, and MCP resources will be published as milestones are completed.

## License

MIT
