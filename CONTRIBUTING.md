# Contributing to notarial-crowdfunding

Thank you for contributing to `notarial-crowdfunding`. To keep the smart contract suite auditable, deterministic, and safe for collaborative development, every change targeting `main` must follow the workflow and formatting rules defined below.

All rules in this guide are enforced automatically by GitHub Actions and branch protection on `main`.

---

## Development Workflow

Direct pushes to `main` are disabled. Every contribution must go through a Pull Request:

1. **Sync `main`:**
   ```bash
   git checkout main
   git pull origin main
   ```
2. **Create a dedicated branch** following the branch naming convention below.
3. **Implement and test locally** inside `code-base/`:
   ```bash
   cd code-base
   npm ci
   npm run compile
   npm run typecheck
   npm run test
   ```
4. **Commit using Conventional Commits** (zero emojis).
5. **Open a Pull Request** targeting `main`, fill out the PR template checklist, and ensure all required CI checks pass before merging.

---

## Branch Naming Convention

Branch names must use lowercase characters and match `<type>/<short-kebab-description>`:

| Prefix | Use Case | Example |
| :--- | :--- | :--- |
| `feat/` | New smart contract, feature, or frontend module | `feat/notary-multisig-v2` |
| `fix/` | Bug fix in contracts, scripts, or frontend | `fix/milestone-tie-quorum` |
| `docs/` | Documentation updates (`README`, `docs/`) | `docs/update-threat-model` |
| `test/` | Additional unit, security, or integration tests | `test/erc2222-fuzz-edge-cases` |
| `refactor/` | Code restructuring without behavior change | `refactor/campaign-validation` |
| `security/` | Security hardening or attack harness updates | `security/reentrancy-withdraw` |
| `chore/` | Tooling, dependencies, or repository maintenance | `chore/bump-hardhat-toolbox` |
| `ci/` | GitHub Actions workflows or branch automation | `ci/add-gas-report` |

Regex enforced by CI:

```text
^(feat|fix|docs|test|refactor|chore|ci|security|perf|build)/[a-z0-9._-]+$
```

---

## Commit Message & PR Title Format

Both **every commit message** in a Pull Request and the **Pull Request title** must follow [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<optional-scope>): <short imperative description>
```

Allowed types: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `ci`, `security`, `perf`, `style`, `build`.

Examples:

- `feat(contracts): add NotaryMultisig M-of-N approval contract`
- `fix(market): enforce MarketNotApproved before nonce consumption`
- `test(dividends): add chained transfer conservation invariant`
- `docs(i18n): update English design specification`

Rules enforced by CI:

- Minimum 5 characters in the description.
- **No emojis** in commit messages, PR titles, code comments, or documentation.
- Keep commits atomic and scoped to a single logical change.

---

## Required Checks Before Merging

A Pull Request targeting `main` can only be merged when all of the following required GitHub Actions checks pass:

1. **`contracts-ci`** (`.github/workflows/ci.yml`):
   - Installs dependencies cleanly via `npm ci` in `code-base/`.
   - Compiles all Solidity `0.8.24` contracts (`evmVersion: "shanghai"`, `viaIR: true`).
   - Passes strict TypeScript type checking (`npm run typecheck`).
   - Passes 100% of unit, security, and integration tests (`npm run test`).
2. **`docs-check`** (`.github/workflows/ci.yml`):
   - Verifies balanced Markdown code fences, zero emojis, and valid relative links across `README*.md` and `docs/*.md`.
3. **`contribution-format`** (`.github/workflows/pr-policy.yml`):
   - Validates PR branch name, PR title format, and all commit messages in the PR against Conventional Commits and the zero-emoji policy.

---

## Smart Contract Security Guidelines

Before opening a Pull Request that modifies `code-base/contracts/`, verify that your change preserves the protocol's core invariants:

- Strict **Checks-Effects-Interactions (CEI)** ordering on all ETH and ERC-1155 transfers.
- **`ReentrancyGuard` (`nonReentrant`)** on all state-mutating external withdrawal or settlement functions.
- **Pull-over-Push** disbursements only (no unbounded loops over investor addresses).
- **Internal ledger accounting** independent of `address(this).balance`.
- **EVM target compatibility:** keep `evmVersion: "shanghai"` and pinned `@openzeppelin/contracts@5.1.0` so bytecode remains deployable without Cancun-only opcodes.
- Every new function or edge case must include corresponding tests in `code-base/test/`.
