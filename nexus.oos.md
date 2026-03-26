# Out of Scope

## Directories
- `packages/indexer-agent/src/db/migrations/` — database migration scripts, not core logic
- `k8s/` — Kubernetes deployment configurations
- `terraform/` — infrastructure as code
- `scripts/` — utility scripts
- `network-configs/` — YAML configuration files

## Categories
- Frontrunning, backrunning, and sandwich attacks
- Known issues previously reported in security audits (see https://github.com/graphprotocol/contracts/tree/main/packages/contracts/audits)
- Natural network activity like curation whose involved mechanisms could result in unprofitable actions for a particular stakeholder
- Attacks that rely on social engineering, including requiring a victim to visit an out-of-scope URL
- Attacks requiring access to victim's machine
- Attacks on third-party service providers (e.g., CloudFlare misconfigurations)
- Best practice critiques
- Indexer port configurations not aligned with best practices
- Attacks that only have the potential to impact token price
- Testnet assets
- Man-in-the-middle attacks
- Incorrect data supplied by third-party oracles (not excluding oracle manipulation/flash loan attacks)
- Basic economic and governance attacks (e.g., 51% attack)
- Lack of liquidity impacts
- Sybil attacks
- Centralization risks
- Impacts requiring attacks the reporter has already exploited, leading to damage
- Impacts caused by attacks requiring access to leaked keys/credentials
- Impacts caused by attacks requiring access to privileged addresses without additional privilege modification
- Impacts relying on external stablecoin depegging where the attacker does not directly cause it
- Mentions of secrets, API keys, or private keys in GitHub without proof they are in-use in production
- Feature requests
- Impacts on test files and configuration files
- Impacts requiring phishing or social engineering against project employees/customers
- Theoretical vulnerabilities without proof or demonstration
- Compiler or runtime version concerns without an exploit

## Files
- All files under `packages/*/src/__tests__/` directories (test infrastructure)
- All files under `packages/*/src/__test__/` directories (test infrastructure)
- All `*.test.ts` and `*.spec.ts` files
- All files under `dist/` directories (build output)
- All files under `node_modules/` directories (third-party dependencies)
- `packages/indexer-common/src/parsers/test-utils.ts` — test utility only
- `packages/indexer-common/src/indexer-management/__tests__/util.ts` — test utility only
