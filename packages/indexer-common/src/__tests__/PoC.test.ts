/**
 * PoC Test Template — The Graph Indexer
 *
 * This file is a scaffold for writing Proof of Concept exploits against the
 * indexer-common TypeScript code. It mirrors the patterns used by the existing
 * test suite so that all imports, DB setup, and management client wiring work
 * out of the box.
 *
 * ----- QUICK START -----
 *
 * 1. Ensure the project is built:
 *      cd <repo>/indexer && yarn && yarn compile
 *
 * 2. Start a test Postgres container (or use the helper script):
 *      docker run -d --name indexer-poc-db \
 *        -e POSTGRES_DB=indexer_poc \
 *        -e POSTGRES_USER=testuser \
 *        -e POSTGRES_PASSWORD=testpass \
 *        -p 5432:5432 postgres:13
 *
 * 3. Run just this file:
 *      cd packages/indexer-common
 *      POSTGRES_TEST_HOST=localhost \
 *      POSTGRES_TEST_DATABASE=indexer_poc \
 *      POSTGRES_TEST_USERNAME=testuser \
 *      POSTGRES_TEST_PASSWORD=testpass \
 *      LOG_LEVEL=error \
 *      yarn jest --runInBand --verbose src/__tests__/PoC.test.ts
 *
 * ----- ATTACK SURFACES -----
 *
 * High-value targets in this codebase (mapped to bounty impacts):
 *
 *  [Critical / High — Incorrect payouts of query fees or indexing rewards]
 *    - TAP receipt aggregation & collection  (allocations/tap-collector.ts)
 *    - Graph Tally collector                 (allocations/graph-tally-collector.ts)
 *    - Escrow account balance tracking       (allocations/escrow-accounts.ts)
 *    - Query fee voucher redemption          (query-fees/)
 *
 *  [High — Private keys stolen from Indexer software stack]
 *    - Mnemonic handling in Network.create() (network.ts)
 *    - Operator wallet derivation            (operator.ts, network.ts)
 *    - Key management in allocations         (allocations/keys.ts)
 *
 *  [High — Network disruption / 50%+ nodes down]
 *    - Reconciliation loop logic             (indexer-management/allocations.ts)
 *    - Action queue execution                (indexer-management/actions.ts)
 *    - Transaction manager gas logic         (transactions.ts)
 *
 *  [High — Participant impersonation]
 *    - GraphQL management API resolvers      (indexer-management/resolvers/)
 *    - Action approval without auth          (resolvers/actions.ts)
 *    - Operator authorization checks         (operator.ts)
 *
 *  [Medium — Halt/delay Indexer query processing or payments]
 *    - Network monitor polling               (indexer-management/monitor.ts)
 *    - Subgraph freshness checker            (subgraph-client/)
 *    - Sequential timer edge cases           (sequential-timer.ts)
 *
 *  [Medium — Griefing attacks]
 *    - Indexing rule manipulation             (rules.ts, resolvers/indexing-rules.ts)
 *    - Cost model injection                  (resolvers/cost-models.ts)
 *    - POI dispute flooding                  (resolvers/poi-disputes.ts)
 *
 *  [Low — POI divergence / inaccurate query data]
 *    - POI resolution logic                  (indexer-management/allocations.ts)
 *    - Auto-graft dependency resolution      (graph-node.ts)
 *
 * ----- TWO ACCESS PATTERNS -----
 *
 * 1. GraphQL Management API (`client`):
 *    - Mirrors what indexer-cli and the agent use
 *    - Some mutations (e.g., queueActions) validate against the live network
 *      subgraph, so they require INDEXER_TEST_API_KEY to be set
 *    - Indexing rules, cost models, and read queries work without an API key
 *
 * 2. Direct Sequelize Models (`managementModels`, `queryFeeModels`):
 *    - Bypasses GraphQL validation — write directly to the database
 *    - Use this for PoCs that test logic downstream of action creation
 *    - Available models:
 *        managementModels.Action          — allocation actions queue
 *        managementModels.IndexingRule    — indexing rules
 *        managementModels.CostModel       — cost models
 *        managementModels.POIDispute      — POI disputes
 *        queryFeeModels.allocationReceipts
 *        queryFeeModels.vouchers
 *        queryFeeModels.allocationSummaries
 *        queryFeeModels.transferReceipts
 *        queryFeeModels.transfers
 *        queryFeeModels.scalarTapReceipts
 *        queryFeeModels.tapHorizonReceipts
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { Sequelize } from 'sequelize'
import gql from 'graphql-tag'
import {
  connectDatabase,
  createLogger,
  createMetrics,
  Logger,
  Metrics,
  parseGRT,
} from '@graphprotocol/common-ts'

// ─── Core types & enums ───────────────────────────────────────────────────────
import {
  ActionInput,
  ActionStatus,
  ActionType,
  ActionParams,
  OrderDirection,
  AllocationManagementMode,
  TransactionType,
} from '@graphprotocol/indexer-common'

// ─── Database models ──────────────────────────────────────────────────────────
import {
  defineIndexerManagementModels,
  IndexerManagementModels,
  defineQueryFeeModels,
  QueryFeeModels,
} from '@graphprotocol/indexer-common'

// ─── Management client & server ───────────────────────────────────────────────
import {
  IndexerManagementClient,
  createIndexerManagementClient,
  IndexerManagementDefaults,
} from '@graphprotocol/indexer-common'

// ─── Network & specification ──────────────────────────────────────────────────
import {
  Network,
  MultiNetworks,
  specification,
  loadTestYamlConfig,
  GraphNode,
} from '@graphprotocol/indexer-common'

// ─── Allocation types ─────────────────────────────────────────────────────────
import { Allocation, AllocationStatus } from '@graphprotocol/indexer-common'

// ─── Operator ─────────────────────────────────────────────────────────────────
import { Operator } from '@graphprotocol/indexer-common'

// ─── Make global Jest variables available (injected by jest.config.js) ────────
declare const __DATABASE__: any
declare const __LOG_LEVEL__: never

// ─── GraphQL fragments used by the management API ─────────────────────────────
// Copy these into your PoC and modify as needed.

const ACTION_FIELDS = `
  id
  type
  allocationID
  deploymentID
  amount
  poi
  force
  source
  reason
  priority
  transaction
  failureReason
  status
  protocolNetwork
  isLegacy
`

const QUEUE_ACTIONS = gql`
  mutation queueActions($actions: [ActionInput!]!) {
    queueActions(actions: $actions) {
      ${ACTION_FIELDS}
    }
  }
`

const APPROVE_ACTIONS = gql`
  mutation approveActions($actionIDs: [Int!]!) {
    approveActions(actionIDs: $actionIDs) {
      ${ACTION_FIELDS}
    }
  }
`

const CANCEL_ACTIONS = gql`
  mutation cancelActions($actionIDs: [Int!]!) {
    cancelActions(actionIDs: $actionIDs) {
      ${ACTION_FIELDS}
    }
  }
`

const GET_ACTIONS = gql`
  query actions(
    $filter: ActionFilter!
    $orderBy: ActionParams
    $orderDirection: OrderDirection
  ) {
    actions(filter: $filter, orderBy: $orderBy, orderDirection: $orderDirection) {
      ${ACTION_FIELDS}
    }
  }
`

const DELETE_ACTIONS = gql`
  mutation deleteActions($actionIDs: [Int!]!) {
    deleteActions(actionIDs: $actionIDs)
  }
`

const SET_INDEXING_RULE = gql`
  mutation setIndexingRule($rule: IndexingRuleInput!) {
    setIndexingRule(rule: $rule) {
      identifier
      identifierType
      allocationAmount
      allocationLifetime
      autoRenewal
      parallelAllocations
      maxAllocationPercentage
      minSignal
      maxSignal
      minStake
      minAverageQueryFees
      custom
      decisionBasis
      requireSupported
      safety
      protocolNetwork
    }
  }
`

const GET_INDEXING_RULES = gql`
  query indexingRules($merged: Boolean!, $protocolNetwork: String!) {
    indexingRules(merged: $merged, protocolNetwork: $protocolNetwork) {
      identifier
      identifierType
      allocationAmount
      allocationLifetime
      autoRenewal
      parallelAllocations
      maxAllocationPercentage
      minSignal
      maxSignal
      minStake
      minAverageQueryFees
      custom
      decisionBasis
      requireSupported
      safety
      protocolNetwork
    }
  }
`

const SET_COST_MODEL = gql`
  mutation setCostModel($costModel: CostModelInput!) {
    setCostModel(costModel: $costModel) {
      deployment
      model
      variables
    }
  }
`

// ─── Test data ────────────────────────────────────────────────────────────────
// Common subgraph deployment IDs for use in PoCs
const DEPLOYMENT_1 = 'Qmew9PZUJCoDzXqqU6vGyTENTKHrrN4dy5h94kertfudqy'
const DEPLOYMENT_2 = 'QmWq1pmnhEvx25qxpYYj9Yp6E1xMKMVoUjXVQBxUJmreSe'
const DEPLOYMENT_3 = 'QmRhH2nhNibDVPZmYqq3TUZZARZ77vgjYCvPNiGBCogtgM'

const FAKE_ALLOCATION_ID = '0x8f63930129e585c69482b56390a09b6b176f4a4c'
const FAKE_POI = '0x0000000000000000000000000000000000000000000000000000000000000000'

// Sample action inputs — modify these for your exploit
const sampleAllocateAction: ActionInput = {
  status: ActionStatus.QUEUED,
  type: ActionType.ALLOCATE,
  deploymentID: DEPLOYMENT_1,
  amount: '10000',
  force: false,
  source: 'indexerAgent',
  reason: 'indexingRule',
  priority: 0,
  protocolNetwork: 'arbitrum-sepolia',
  isLegacy: false,
} as ActionInput

const sampleUnallocateAction: ActionInput = {
  status: ActionStatus.QUEUED,
  type: ActionType.UNALLOCATE,
  allocationID: FAKE_ALLOCATION_ID,
  deploymentID: DEPLOYMENT_1,
  poi: FAKE_POI,
  force: false,
  source: 'indexerAgent',
  reason: 'indexingRule',
  priority: 0,
  protocolNetwork: 'arbitrum-sepolia',
  isLegacy: false,
} as ActionInput

const sampleReallocateAction: ActionInput = {
  status: ActionStatus.QUEUED,
  type: ActionType.REALLOCATE,
  deploymentID: DEPLOYMENT_1,
  allocationID: FAKE_ALLOCATION_ID,
  amount: '20000',
  poi: FAKE_POI,
  force: false,
  source: 'indexerAgent',
  reason: 'indexingRule',
  priority: 0,
  protocolNetwork: 'arbitrum-sepolia',
  isLegacy: false,
} as ActionInput

// ─── Shared test state ────────────────────────────────────────────────────────
let sequelize: Sequelize
let managementModels: IndexerManagementModels
let queryFeeModels: QueryFeeModels
let logger: Logger
let metrics: Metrics
let client: IndexerManagementClient

// ─── Setup & teardown ─────────────────────────────────────────────────────────

const setup = async () => {
  // Connect to test database
  sequelize = await connectDatabase(__DATABASE__)
  queryFeeModels = defineQueryFeeModels(sequelize)
  managementModels = defineIndexerManagementModels(sequelize)
  sequelize = await sequelize.sync({ force: true })

  // Create logger & metrics
  metrics = createMetrics()
  metrics.registry.clear()
  logger = createLogger({
    name: 'PoC',
    async: false,
    level: __LOG_LEVEL__ ?? 'error',
  })

  // Load test network specification from network-configs/config.yaml
  const yamlObj = loadTestYamlConfig()
  const networkSpecification = specification.NetworkSpecification.parse(yamlObj)

  // Create Graph Node stub (points to test endpoints — won't make real calls
  // unless your PoC explicitly needs them)
  const graphNode = new GraphNode(
    logger,
    'http://test-admin-endpoint.xyz',
    'https://test-query-endpoint.xyz',
    'http://127.0.0.1:8030/graphql',
    'https://test-ipfs-endpoint.xyz',
    false,
  )

  // Default indexing rule config
  const defaults: IndexerManagementDefaults = {
    globalIndexingRule: {
      allocationAmount: parseGRT('100'),
      parallelAllocations: 1,
      requireSupported: true,
      safety: true,
      protocolNetwork: 'arbitrum-sepolia',
    },
  }

  // Create network (connects to Arbitrum Sepolia via the test config)
  const network = await Network.create(
    logger,
    networkSpecification,
    queryFeeModels,
    graphNode,
    metrics,
  )

  const multiNetworks = new MultiNetworks(
    [network],
    (n: Network) => n.specification.networkIdentifier,
  )

  // Create the management client — this gives you the full GraphQL API
  client = await createIndexerManagementClient({
    models: managementModels,
    graphNode,
    logger,
    defaults,
    multiNetworks,
  })
}

const teardown = async () => {
  await sequelize.drop({})
}

const resetDB = async () => {
  await sequelize.sync({ force: true })
}

// ═══════════════════════════════════════════════════════════════════════════════
// PoC TEST SUITE
// ═══════════════════════════════════════════════════════════════════════════════
//
// Write your exploit below. The `client` object exposes the full indexer
// management GraphQL API (same API that indexer-cli and the agent use).
//
// You also have direct access to Sequelize models for DB-level attacks:
//   - managementModels.Action
//   - managementModels.IndexingRule
//   - managementModels.CostModel
//   - managementModels.POIDispute
//   - queryFeeModels.allocationReceipts
//   - queryFeeModels.vouchers
//   - queryFeeModels.allocationSummaries
//
// For network-level attacks, use the Network class directly or instantiate
// an Operator with the management client.
//
// ═══════════════════════════════════════════════════════════════════════════════

describe('PoC', () => {
  jest.setTimeout(60_000)
  beforeAll(setup)
  beforeEach(resetDB)
  afterAll(teardown)

  test('PoC — describe your exploit here', async () => {
    // -----------------------------------------------------------------------
    // YOUR EXPLOIT CODE GOES HERE
    //
    // Example: Queue an action via the GraphQL management API
    //
    //   const result = await client
    //     .mutation(QUEUE_ACTIONS, { actions: [sampleAllocateAction] })
    //     .toPromise()
    //   console.log(result.data)
    //
    // Example: Direct DB manipulation
    //
    //   await managementModels.Action.create({ ... })
    //   const actions = await managementModels.Action.findAll()
    //
    // Example: Test indexing rule logic
    //
    //   const result = await client
    //     .mutation(SET_INDEXING_RULE, { rule: { ... } })
    //     .toPromise()
    //
    // -----------------------------------------------------------------------

    expect(true).toBe(true) // Replace with your assertions
  })

  // ── END OF PoC SECTION ────────────────────────────────────────────────
})
