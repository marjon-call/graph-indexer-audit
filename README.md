# The Graph Indexer — Security Review

TypeScript monorepo for The Graph Protocol indexer infrastructure: agent, CLI, and common libraries.

## Repository Structure

- `packages/indexer-common/` — Shared library (DB models, GraphQL management API, allocation logic, TAP collector, transactions)
- `packages/indexer-agent/` — Autonomous agent (reconciliation loop, allocation management, query fee collection)
- `packages/indexer-cli/` — CLI for managing indexer operations

## Build

```bash
yarn install --ignore-scripts && yarn compile
```

Or use the nexus makefile:

```bash
make -f nexus.makefile
```

## Security Review Files

- `nexus.scope.md` — All in-scope source files (139 files, ~31,820 SLOC)
- `poc.md` — PoC instructions, attack surface map, bounty rules
- `packages/indexer-common/src/__tests__/PoC.test.ts` — PoC test template
- `docs-summary.md` — Consolidated documentation from docs/

## Version

v0.25.7 | Node >= 18.0.0 | Yarn 1.22.22
