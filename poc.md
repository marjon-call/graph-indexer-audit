# PoC Guide — The Graph Indexer

## PoC Template

The PoC test template is at:

```
packages/indexer-common/src/__tests__/PoC.test.ts
```

## Running the PoC

1. Start a test Postgres container:

```bash
docker run -d --name indexer-poc-db \
  -e POSTGRES_DB=indexer_poc \
  -e POSTGRES_USER=testuser \
  -e POSTGRES_PASSWORD=testpass \
  -p 5432:5432 postgres:13
```

2. Wait for Postgres to be ready:

```bash
until docker exec indexer-poc-db pg_isready > /dev/null 2>&1; do sleep 1; done
```

3. Run the PoC:

```bash
cd packages/indexer-common
POSTGRES_TEST_HOST=localhost \
POSTGRES_TEST_DATABASE=indexer_poc \
POSTGRES_TEST_USERNAME=testuser \
POSTGRES_TEST_PASSWORD=testpass \
LOG_LEVEL=error \
yarn jest --runInBand --verbose src/__tests__/PoC.test.ts
```

4. Clean up:

```bash
docker stop indexer-poc-db && docker rm indexer-poc-db
```

## Architecture Overview

This is a TypeScript monorepo (Lerna + Yarn workspaces) with 3 packages:

- **indexer-common** — Shared library: DB models, GraphQL management API, allocation logic, TAP collector, transaction manager, network monitor
- **indexer-agent** — Autonomous agent: reconciliation loop, allocation management, query fee collection, POI submission
- **indexer-cli** — CLI interface: rules, allocations, actions, cost models, provisions

The agent interacts with Arbitrum One smart contracts (Staking, RewardsManager, SubgraphService, PaymentsEscrow, GraphTallyCollector) via ethers.js.

## Two Access Patterns for PoCs

### 1. GraphQL Management API (`client`)

The `IndexerManagementClient` exposes the same GraphQL API used by the CLI and agent. Pre-built mutations are included in the template: `QUEUE_ACTIONS`, `APPROVE_ACTIONS`, `CANCEL_ACTIONS`, `GET_ACTIONS`, `DELETE_ACTIONS`, `SET_INDEXING_RULE`, `GET_INDEXING_RULES`, `SET_COST_MODEL`.

**Note:** Some mutations (e.g., `queueActions`) validate against the live network subgraph and require `INDEXER_TEST_API_KEY` to be set.

### 2. Direct Sequelize Models

Bypasses GraphQL validation. Write directly to the database for PoCs that test downstream logic. Available models:

- `managementModels.Action` — allocation action queue
- `managementModels.IndexingRule` — indexing rules
- `managementModels.CostModel` — cost models
- `managementModels.POIDispute` — POI disputes
- `queryFeeModels.allocationReceipts` — allocation receipts
- `queryFeeModels.vouchers` — vouchers
- `queryFeeModels.allocationSummaries` — allocation summaries
- `queryFeeModels.scalarTapReceipts` — TAP receipts
- `queryFeeModels.tapHorizonReceipts` — Horizon TAP receipts

## High-Value Attack Surfaces

### Critical / High (up to $2.5M)

| Impact | Source Files |
|--------|-------------|
| Incorrect query fee / reward payouts | `allocations/tap-collector.ts`, `allocations/graph-tally-collector.ts`, `allocations/escrow-accounts.ts`, `query-fees/` |
| Private key theft | `network.ts` (mnemonic handling), `operator.ts`, `allocations/keys.ts` |
| Network disruption (50%+ nodes) | `indexer-management/allocations.ts` (reconciliation), `indexer-management/actions.ts`, `transactions.ts` |
| Participant impersonation | `indexer-management/resolvers/` (GraphQL API), `operator.ts` |
| >$1M fund loss via economic attack | `transactions.ts`, `allocations/escrow-accounts.ts`, `network.ts` |

### Medium (up to $20k)

| Impact | Source Files |
|--------|-------------|
| Halt/delay query processing | `indexer-management/monitor.ts`, `subgraph-client.ts`, `subgraphs.ts` |
| Griefing attacks | `rules.ts`, `resolvers/indexing-rules.ts`, `resolvers/cost-models.ts`, `resolvers/poi-disputes.ts` |
| Liveness impact | `sequential-timer.ts`, `agent.ts` |

### Low (up to $5k)

| Impact | Source Files |
|--------|-------------|
| POI divergence | `indexer-management/allocations.ts`, `graph-node.ts` |
| Inaccurate query data | `subgraph-client.ts`, `subgraphs.ts` |
| Service degradation | `async-cache.ts`, `multi-networks.ts` |

## Bug Bounty Rules

- **Bounty program:** The Graph on Immunefi (max $2,500,000)
- **PoC required** for all submissions
- **KYC required**
- Rewards paid in GRT on Arbitrum
- "User" includes Indexers, Delegators, Curators, Data Consumers, and Gateway Operators
- Single vulnerability per report; same vuln across different assets must be in one report
- Reports must include root cause analysis, not just a reproducible PoC
- All `ActionInput` objects require `isLegacy: false` field (Horizon-era requirement)
- Protocol network identifiers use CAIP2 format internally (e.g., `eip155:421614` for Arbitrum Sepolia)

## Out of Scope

- Frontrunning / sandwich attacks
- Known issues from prior audits
- Social engineering
- Third-party service misconfigurations
- Testnet assets
- MITM attacks
- Token price impacts
