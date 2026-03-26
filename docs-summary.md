# Graph Indexer Documentation Summary

## Table of Contents

1. [Operation Modes](#operation-modes)
2. [Allocation Management](#allocation-management)
3. [Provision Management (Graph Horizon)](#provision-management-graph-horizon)
4. [Auto-Graft](#auto-graft)
5. [Subgraph Freshness Checker](#subgraph-freshness-checker)
6. [Feature Support Matrix](#feature-support-matrix)
7. [Network Configurations](#network-configurations)
8. [Testnet Setup](#testnet-setup)
9. [Error Codes](#error-codes)

---

## Operation Modes

The indexer agent manages allocations via a **reconciliation loop** that continuously monitors the network and adjusts allocations based on indexing rules. The operation mode (`--allocation-management` / `INDEXER_AGENT_ALLOCATION_MANAGEMENT`) controls this loop:

| Mode | Reconciliation Loop | Behavior |
|------|---------------------|----------|
| **AUTO** (default) | Runs | Agent decides, auto-approves, executes |
| **OVERSIGHT** | Runs | Agent decides, queues for approval |
| **MANUAL** | Skipped | User manages allocations via CLI |

### Reconciliation Loop

Runs on two intervals: a small `pollingInterval` for frequently changing data (indexing rules, network deployments, active allocations) and a large `pollingInterval * 5` for stable data (epoch number, max allocation duration).

**Phase 1 - Deployment Evaluation:** Fetches all deployments from the network subgraph, matches each against indexing rules, outputs `toAllocate: true/false`. Decision basis options: `always`, `never`, `offchain`, `rules`.

**Phase 2 - Allocation Reconciliation:** Compares desired state against actual allocations and queues actions: ALLOCATE (should allocate + no active allocation), UNALLOCATE (shouldn't allocate + has active allocation), REALLOCATE (should allocate + allocation expiring when `currentEpoch >= createdAtEpoch + allocationLifetime`).

### Safety Mechanisms

- Won't allocate to deployments with "failed" health status (if `safety=true`)
- Won't reallocate if previous allocation closed with zero POI
- Skips reconciliation if pending approved actions exist
- Network subgraph never auto-allocated unless explicitly enabled via `--allocate-on-network-subgraph`

---

## Allocation Management

Three methods for managing allocations:

### 1. Indexing Rules

Rules tell the agent which deployments to allocate to and how much stake. Only active in AUTO/OVERSIGHT modes.

```bash
graph indexer rules set <deployment-id> <key> <value>
graph indexer rules set global <key> <value>
graph indexer rules get all
graph indexer rules delete <deployment-id>

# Shorthand
graph indexer rules start <deployment-id>    # decisionBasis = always
graph indexer rules stop <deployment-id>     # decisionBasis = never
graph indexer rules maybe <deployment-id>    # decisionBasis = rules
graph indexer rules prepare <deployment-id>  # decisionBasis = offchain
```

**Key parameters:**
- `decisionBasis`: `always` | `never` | `offchain` | `rules`
- Threshold params (when `rules`): `minStake`, `minSignal`, `minAverageQueryFees`, `maxSignal`, `maxAllocationPercentage`
- Allocation params: `allocationAmount`, `allocationLifetime`, `parallelAllocations`
- Safety params: `safety`, `requireSupported`, `autoRenewal`

Deployment-specific rules override global defaults.

### 2. Action Queue

Staged approach: actions are queued, reviewed, approved, then executed by a background worker (~30s polling).

```bash
graph indexer actions queue allocate <deployment-id> <amount>
graph indexer actions queue unallocate <deployment-id> <allocation-id>
graph indexer actions queue reallocate <deployment-id> <allocation-id> <amount>
graph indexer actions queue present-poi <deployment-id> <allocation-id>    # Horizon only
graph indexer actions queue resize <deployment-id> <allocation-id> <amount> # Horizon only

graph indexer actions approve <action-id>
graph indexer actions approve queued  # Approve all
graph indexer actions cancel <action-id>
graph indexer actions execute approved  # Force immediate execution
```

**Action statuses:** `queued` -> `approved` -> `pending` -> `success`/`failed`/`canceled`

**GraphQL API** exposed on default port 18000 for programmatic access (queueActions, approveActions, cancelActions, deleteActions, updateAction, executeApprovedActions mutations).

**Mode integration:** AUTO queues as `approved`, OVERSIGHT queues as `queued`, MANUAL doesn't queue anything.

### 3. Direct Commands

Execute immediately on-chain, bypassing the action queue. Work in all modes.

```bash
graph indexer allocations get --network <network>
graph indexer allocations create <deployment-id> <amount> --network <network>
graph indexer allocations close <allocation-id> --network <network>
graph indexer allocations reallocate <allocation-id> <amount> --network <network>
graph indexer allocations present-poi <allocation-id> --network <network>  # Horizon only
graph indexer allocations resize <allocation-id> <amount> --network <network>  # Horizon only
graph indexer allocations collect <allocation-id> --network <network>  # TAP receipt collection
```

### Automatic Rule Updates

When allocation actions execute (via queue or direct), rules auto-update to keep the agent in sync: `allocate`/`reallocate`/`resize` set `decisionBasis: ALWAYS`, `unallocate` sets `decisionBasis: OFFCHAIN`.

---

## Provision Management (Graph Horizon)

### Key Terms

- **Indexer stake**: All tokens staked by the indexer
- **Idle stake**: Stake not assigned to a provision or legacy allocations
- **Provisioned stake**: Stake assigned to a provision
- **Delegated stake**: Stake delegated to a specific (indexer, provision); pre-Horizon delegation auto-credited to SubgraphService provision
- **Available stake**: Provisioned tokens + delegated stake available for use

### Provision Creation

`indexer-agent` creates the initial provision at startup if `idle stake > 100k GRT`. Requires `INDEXER_AGENT_MAX_PROVISION_INITIAL_SIZE` or config `indexerOptions.maxProvisionInitialSize`.

### Provision Operations

Three basic operations: `provision()/addToProvision()` (add idle stake), `thaw()` (thaw available stake), `deprovision()` (remove thawed stake back to idle). Still requires `stake()` and `unstake()` for protocol entry/exit.

**Via Graph Explorer:** Staking auto-provisions to SubgraphService; unstaking/withdrawing auto-thaws and deprovisions.

**Via CLI:**
```bash
graph indexer provision get
graph indexer provision add <amount>
graph indexer provision thaw <amount>
graph indexer provision list-thaw
graph indexer provision remove
```

Multiple thaw requests can run simultaneously. `remove` puts stake back into idle pool.

---

## Auto-Graft

Automatically handles subgraph graft dependencies when deploying grafted subgraphs.

### Prerequisites

- Must be explicitly enabled (since v0.24.3): `--enable-auto-graft` or `INDEXER_AGENT_ENABLE_AUTO_GRAFT=true`
- IPFS endpoint required: `--ipfs-endpoint` or `INDEXER_AGENT_IPFS_ENDPOINT` (default: `https://ipfs.network.thegraph.com`)

### How It Works

1. Detects graft configuration in subgraph manifest
2. Recursively resolves all dependencies from IPFS
3. Orders dependencies deepest-first
4. Deploys missing dependencies
5. Syncs each to its required block height
6. Continues indexing past graft point to ensure availability

### Graft Manifest Example

```yaml
graft:
  base: QmXyZ...  # IPFS hash of base subgraph
  block: 15000000  # Block number to graft from
```

### Key Log Messages

- `"Auto graft deploy subgraph dependencies"` - Process started
- `"graft dep chain found"` - Dependencies identified
- `"Dependency subgraph not found, creating, deploying..."` - New dependency being deployed
- `"Begin syncing subgraph deployment to block"` - Syncing in progress
- `"Graft dependency has reached target block height..."` - Dependency ready

### Troubleshooting

- **IPFS connection errors**: Verify endpoint, test connectivity, check firewall
- **Block sync timeout**: Increase timeout, check Graph Node performance, verify chain sync
- **Circular dependencies**: Ensure dependency chain is linear

---

## Subgraph Freshness Checker

Validates subgraph freshness by comparing latest indexed block with most recent blockchain block. Issues warnings and retries queries when subgraph is significantly behind.

### Configuration

```yaml
subgraphs:
  maxBlockDistance: 5000       # Max acceptable block distance before "stale"
  freshnessSleepMilliseconds: 10000  # Retry wait time (ms) when stale
```

**Defaults (based on Arbitrum-One):** `maxBlockDistance: 1000`, `freshnessSleepMilliseconds: 10000`

**Warning:** Using default Ethereum settings on Arbitrum networks risks queries being forever considered non-fresh due to Arbitrum's faster block times. Adjust per network.

**Disabling:** Set a very high `maxBlockDistance` value.

---

## Feature Support Matrix

Defined by [GIP-0008](https://snapshot.org/#/council.graphprotocol.eth/proposal/0xbdd884654a393620a7e8665b4289201b7542c3ee62becfad133e951b0c408444). Council ratification required for updates. Accepted `graph-node` version range: `>=0.38.0 <=0.39.1`.

### Core Features

| Feature | Experimental | Query Arbitration | Indexing Arbitration | Indexing Rewards |
|---------|-------------|-------------------|----------------------|------------------|
| Full-text Search | No | No | Yes | Yes |
| Non-Fatal Errors | Yes | Yes | Yes | Yes |
| Grafting | Yes | Yes | Yes | Yes |

### Supported Networks (with full rewards/arbitration)

mainnet, gnosis, arbitrum-one, celo, avalanche, fantom, polygon, optimism, base, scroll, linea, bsc, zora, moonbeam, rootstock, sepolia, chapel, unichain

### Data Source Features

| Feature | Experimental | Indexing Rewards |
|---------|-------------|------------------|
| ipfs.cat in mappings | Yes | No |
| ENS | Yes | Yes |
| File data sources (Arweave/IPFS) | Yes | Yes |
| Substreams (mainnet/optimism) | Yes | Yes |

**Notes:**
- One matrix covers both Ethereum mainnet and Arbitrum One
- Features not in the matrix are assumed fully supported
- Query fees apply to all queries regardless of features
- [GGP-0057](https://snapshot.box/#/s:council.graphprotocol.eth/proposal/0x4eff14202f6204c0927860a9adff865fce33c32b6cbe7054227457631ee261b9) delegated chain integration/deprecation authority to The Graph Foundation (with TAB approval)

---

## Network Configurations

### Arbitrum One (Mainnet)

**Network params:** Epoch ~24h (6646 blocks), max allocation lifetime ~28 days (28 epochs)

**Key contracts:**
| Name | Address |
|------|---------|
| GRT | `0x9623063377AD1B27544C965cCd7342f7EA7e88C7` |
| Staking | `0x00669A4CF01450B64E8A2A20E9b1FCB71E61eF03` |
| Data Edge | `0x633bb9790d7c4c59991cebd377c0ed6501a35ebe` |
| Block Oracle Owner | `0x5f49491e965895ded343af13389ee45ef60ed793` |
| TAP Escrow | `0x8f477709eF277d4A880801D01A140a9CF88bA0d3` |

**Key agent config:**
- `INDEXER_AGENT_ETHEREUM`: Arbitrum mainnet node/provider
- `INDEXER_AGENT_GATEWAY_ENDPOINT`: `https://gateway-arbitrum.network.thegraph.com/`
- `INDEXER_AGENT_NETWORK_SUBGRAPH_DEPLOYMENT`: `QmU5tKrP7YNpm69iUdC3YuQWfJmdye1AHJLLc5pRC4dQBv`
- `INDEXER_AGENT_EPOCH_SUBGRAPH_DEPLOYMENT`: `QmW26TG5s9myd1gzio9fkgVHEEjZ7u5ktWDpkNePzbusNo`
- `INDEXER_AGENT_TAP_SUBGRAPH_DEPLOYMENT`: `QmUhiH6Z5xo6o3GNzsSvqpGKLmCt6w5WzKQ1yHk6C8AA8S`

**Indexer Service rs / TAP Agent key values:**
- `blockchain.receipts_verifier_address`: `0x33f9E93266ce0E108fc85DdE2f71dab555A0F05a`
- `blockchain.receipts_verifier_address_v2`: `0x8f69F5C07477Ac46FBc491B1E6D91E2bb0111A9e`
- `blockchain.subgraph_service`: `0xb2Bb92d0DE618878E438b55D5846cfecD9301105`
- `tap.sender_aggregator_endpoints`: `0xDDE4cfFd3D9052A9cb618fC05a1Cd02be1f2F467 = https://tap-aggregator.network.thegraph.com`
- `horizon.enabled`: `true`

### Arbitrum Sepolia (Testnet)

**Network params:** Epoch ~1.84h (554 blocks), max allocation lifetime ~14.7h (8 epochs)

**Key contracts:**
| Name | Address |
|------|---------|
| GRT | `0xf8c05dCF59E8B28BFD5eed176C562bEbcfc7Ac04` |
| Staking | `0x865365C425f3A593Ffe698D9c4E6707D14d51e08` |
| Data Edge | `0x9b9402939133F27c6eba81a321dfBFa1feE6714E` |
| Block Oracle Owner | `0x76BC183A6d9AC1e4C5ccb27b7D46DDf0d2cc9868` |
| TAP Escrow | `0x1e4dC4f9F95E102635D8F7ED71c5CdbFa20e2d02` |

**Key agent config:**
- `INDEXER_AGENT_ETHEREUM`: Arbitrum Sepolia node/provider
- `INDEXER_AGENT_GATEWAY_ENDPOINT`: `https://gateway.testnet.thegraph.com/`
- `INDEXER_AGENT_NETWORK_SUBGRAPH_DEPLOYMENT`: `QmU1cnG7azpYU3BMBZaHR36kVo5YB3fMjJwxKtwa6L5GFK`
- `INDEXER_AGENT_EPOCH_SUBGRAPH_DEPLOYMENT`: `Qmd1e53TmQDbCKWpr5VoUz2HzTc2fAjuyhMuguXZ1qFaTB`
- `INDEXER_AGENT_TAP_SUBGRAPH_DEPLOYMENT`: `QmUiLdbsk6c51UMdcNBxsP3KadJpkmp6a3k2NCprR4ZFeM`

**Indexer Service rs / TAP Agent key values:**
- `blockchain.receipts_verifier_address`: `0xfC24cE7a4428A6B89B52645243662A02BA734ECF`
- `blockchain.receipts_verifier_address_v2`: `0x382863e7B662027117449bd2c49285582bbBd21B`
- `blockchain.subgraph_service`: `0xc24A3dAC5d06d771f657A48B20cE1a671B78f26b`
- `tap.sender_aggregator_endpoints`: `0xC3dDf37906724732FfD748057FEBe23379b0710D = https://tap-aggregator.testnet.thegraph.com`
- `horizon.enabled`: `true`

**Note:** Testnet contracts are on Arbitrum Sepolia but many subgraphs are Mainnet subgraphs. Agent/Service connect to Arbitrum Sepolia; Graph Node must connect to at least one Mainnet Ethereum node.

**Env var convention for nested TOML config:** `indexer.indexer_address` -> `INDEXER_SERVICE_INDEXER__INDEXER_ADDRESS` (double `_`).

Full contract addresses: [horizon core](https://github.com/graphprotocol/contracts/blob/main/packages/horizon/addresses.json), [subgraph service](https://github.com/graphprotocol/contracts/blob/main/packages/subgraph-service/addresses.json).

---

## Testnet Setup

Testnet is on Arbitrum Sepolia. Explorer: https://testnet.thegraph.com/explorer/network

### Getting Started

1. Join [The Graph Discord](https://thegraph.com/discord/)
2. Get `@testnetindexer` role in `#roles` channel
3. Use `#arbi-sepolia-faucet` for testnet GRT
4. Minimum stake: 100k testnet GRT

### Staking

**Via Graph Explorer:** Navigate to testnet explorer -> Profile -> Indexing tab -> Stake button.

**Via Contracts CLI:**
```bash
git clone https://github.com/graphprotocol/contracts && cd contracts
npm install && npm run compile

# Approve GRT
./cli/cli.ts -m <mnemonic> -p <arbitrum-sepolia-node> \
  contracts graphToken approve --account 0x35e3Cb6B317690d662160d5d02A5b364578F62c9 --amount <grt>

# Stake
./cli/cli.ts -m <mnemonic> -p <arbitrum-sepolia-node> \
  contracts staking stake --amount <grt>
```

### Setting an Operator

**Via Graph Explorer:** Settings -> Operators -> Add operator wallet address.

**Via CLI:**
```bash
./cli/cli.ts -m <mnemonic> -p <arbitrum-sepolia-node> \
  contracts staking setOperator --operator <operator-address> --allowed true
```

---

## Error Codes

### Critical Errors

| Code | Summary | Key Details |
|------|---------|-------------|
| **IE001** | Unable to run DB migrations | Check agent logs for specific cause |
| **IE004** | Failed to sync with network | Ethereum node/provider issues, network subgraph endpoint unhealthy, graph node unreachable, or DB connection failure |
| **IE005** | Failed to reconcile indexer and network | Can't start/stop deployments, create/close allocations, or claim rebates. Check graph node connectivity, ETH balance, free stake |
| **IE013** | Insufficient free stake (sub-error of IE005) | All stake locked in allocations. Reduce allocation amounts, wait for closures |
| **IE020** | Failed to ensure deployment is indexing (sub-error of IE005) | Graph node connection issues or unsupported network |
| **IE032** | Failed to process paid query | Network subgraph sync issues, graph node query failures, or payment/attestation problems |
| **IE034** | Not authorized as operator | Register operator address for the indexer in explorer |

### Allocation Errors

| Code | Summary |
|------|---------|
| **IE060** | Already allocated to subgraph (can be ignored) |
| **IE061** | Invalid allocation amount (must be >= 0) |
| **IE062** | Contracts paused or operator not authorized |
| **IE063** | No active allocation found for unallocate |
| **IE064** | Can't close allocation in same epoch it was created |
| **IE065** | Allocation already closed |
| **IE066** | Duplicate allocation ID |
| **IE067** | POI not available - deployment too far behind chain head. Can force-close with zero POI: `graph indexer actions queue unallocate <deployment-id> <allocation-id> 0 true` |
| **IE068** | User POI doesn't match graph-node reference |

### Transaction Errors

| Code | Summary |
|------|---------|
| **IE050** | Gas limit hit |
| **IE051** | Reverted for unknown reason |
| **IE052** | Max configured gas price reached |
| **IE057** | Contract assertion failure |
| **IE058** | Nonce already used |

### Other Notable Errors

| Code | Summary |
|------|---------|
| **IE009** | Failed to query deployments worth indexing (network subgraph endpoint issues) |
| **IE035** | Unhandled async error (often ethers.js internal - may be ignorable if Ethereum-related) |
| **IE036** | Unhandled error (report to GitHub) |
| **IE041-IE043** | Database issues with Vector transfers |
| **IE069** | Failed to query Epoch Block Oracle Subgraph |
| **IE070** | Failed to query block hash from graph node |
| **IE071** | Epoch subgraph required for networks without direct RPC. Provide `--epoch-subgraph-endpoint`, ensure graph-node >= v0.28.0 |

Full error reference includes IE001-IE071 with many codes still documented as TODO.
