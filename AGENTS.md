# KHUB agent guide

> **Single source of truth.** This file holds ALL project rules, conventions, architecture notes
> and Hard Rules for every AI assistant working this repository (Claude Code, Gemini, Codex,
> Copilot, and any other agent). `CLAUDE.md` and `GEMINI.md` only add assistant-specific deltas
> and point back here. When a rule needs to change, change it HERE — never re-fork it into an
> assistant-specific file.
>
> **This repository is KHUB**, a private fork of
> [`cheaper-inference/OmniRoute`](https://github.com/cheaper-inference/OmniRoute) rebased onto
> upstream release **v3.8.55**. Every upstream rule below still binds. The fork deltas — branding,
> the quota page's account-health bar, the providers page's free-model filter, the migration slot
> rule and the desktop/AppImage build — are in [KHUB fork](#khub-fork); read it **before** touching
> any of those surfaces.

## Quick Start

Every script is in `package.json`; these are the ones whose name does not tell the whole story:

```bash
npm ci                             # Install locked dependencies with lifecycle hooks blocked
npm run setup:dev                   # Prepare dev tools, sync .env, and install Husky hooks
npm run lint                       # ESLint + the frozen suppressions file (what CI runs); 0 errors expected
npm run typecheck:core             # only the files listed in tsconfig.typecheck-core.json; open-sse/ is check:open-sse-typecheck
npm run typecheck:noimplicit:core  # strict check (no implicit any)
npm run check:cycles:ratchet       # the blocking cycle gate; bare check:cycles is advisory (lists the SCCs)
npm run check:docs-all             # after any documentation change (includes fabricated-docs validation)
```

Running tests: see [Testing](#testing) below (run the most focused test for changed code first).

---

## Project at a Glance

**KHUB** — a private fork of OmniRoute: unified AI proxy/router. One endpoint, hundreds of LLM providers, auto-fallback. Monorepo: `src/` (Next.js 16 app), `open-sse/` (streaming engine workspace), `electron/` (desktop app), `bin/` (CLI entry point), `tests/`. Where each area lives and which doc covers it: [Repository map](#repository-map).

Counts (providers, migrations, MCP tools and scopes, routing strategies, scoring factors, mode packs) are derived values: read them with `npm run facts` (one value: `npm run facts -- --key=providers`), never from prose. Feature PRs do not write them; `npm run release:refresh-derived` rewrites the docs at release.

---

## KHUB fork

What the fork changes, and what it must never change. Two identifiers stay upstream's on purpose so
existing installs and the upgrade path keep working: the Electron `appId`
`online.omniroute.desktop` and the data directory `~/.omniroute/`. The product name is `KHUB`
everywhere a user can see it, and the CLI ships three names for the same entry point
(`package.json` → `bin`): `khub`, `omniroute`, `omniroute-reset-password`.

**Branding is a generated artifact — never hand-edit a display string.** The translated catalogs
(`src/i18n/messages/*.json`) and the CLI locales (`bin/cli/locales/*`) are rewritten from the
curated allowlist by `node scripts/i18n/rebrand-display-catalogs.mjs --write`; `--check` is the gate
and never writes — run it after touching any catalog. The allowlist
(`scripts/i18n/rebrand-display-allowlist.json`) also lists the **forbidden tokens** that must never
leak into a catalog: `X-KHUB`, `sk_khub`, `~/.khub`, `khub/`, `khub:`, `khub_`, `KHUB_` — the wire
protocol and on-disk paths stay upstream's. Guard: `tests/unit/khub-generator-safety.test.ts`.

Two fork-only features must survive every merge from upstream — the quota page's multi-account
health bar, and the providers page's cumulative Free Tier + "free models only" filter. Both are
described next, because a merge that silently drops them looks green.

### Account health (quota page)

Defined in exactly one place — reuse it, never re-implement it:
`src/app/(dashboard)/dashboard/providers/[id]/components/connectionHealth.ts` → `isHealthyAccount()`
and `countHealthyAccounts()`. Healthy = `Available`; `cooldown`, `needs attention` and `paused` are
**not** healthy. The bar is `ProviderAccountHealthBar.tsx` + `providerHealthBar.ts` (under
`dashboard/usage/components/ProviderLimits/`), rendered by `QuotaCardGrid.tsx` and
`QuotaHealthOverview.tsx`. The eligibility gate is `quotaEligibility.ts` → `isQuotaPageConnection()`
/ `multiAccountProviders()`: any provider holding **>1** oauth/apikey connection gets a card,
because `healthy / total` is then the whole signal. Do **not** re-narrow it to a "supports a quota
API" allowlist — that silently dropped every row of the 106-connection Token Harbor provider while
quota-capable providers listed fine. Only providers that genuinely publish a quota API are polled;
health-only rows must not be.

### Free models (providers page)

Canonical API — reuse it, never reimplement it: `src/shared/utils/freeModels.ts` → `isFreeModel()`,
`isCatalogFreeModel()`, `providerHasFreeModels()`, `isFreeForProvider()`, `sortModelsFreeFirst()`,
`selectModelsForImport()`. The driving data lives in **`open-sse/`**, not `src/`:
`open-sse/config/freeModelCatalog.data.ts` (`FREE_MODEL_BUDGETS`, the shipped table) and
`open-sse/config/freeModelCatalog.ts` (`grantsFreeAccess()`). **A `grep` scoped to `src/` alone will
wrongly conclude a provider has no free models.**

"Free" means two different things — never mix them:

- **Provider-level capability** = `hasFree?: boolean` + a human-readable `freeNote` on the provider
  constant (`src/shared/constants/providers/…`), consumed by `src/lib/providers/freeOnboarding.ts`.
  The "Free Tier" _category_ (`?cat=free`) keys off this.
- **Model-level free** = the `:free` **model-ID suffix** (a `:free` model does not debit balance).
  The "free models only" toggle matches the suffix on `m.id`. `hasFree` is a provider capability
  and is **not** a per-model marker; never use one for the other.

URL state is `?cat=<category>` plus `?free=1`, and the two are **cumulative**:
`shouldShowProviderSection()` (`providerPageUtils.ts`) must keep honoring an active category
alongside free-only — do not regress it to "free-only replaces the category". Per-model matching
lives in the same file → `getFilterableModelsForEntry()` (it calls `matchesSearch()` from
`src/shared/utils/turkishText.ts`); a "free-model-only" condition belongs there.

**Decision vs display.** Anything that _decides_ whether a model is free (filters, imports,
`auto/*` routing, `GET /v1/models`) reads the **shipped catalog only** — never `getRadarCatalog()`
/ `getRadarCache()`. Counting and displaying may use the Radar overlay. The split is documented at
the top of `freeModels.ts`; preserve it.

### Fork migrations and the frozen slot space

Numbered migrations are frozen at `LEGACY_MIGRATION_MAX = 241`
(`scripts/check/lib/migrationNaming.mjs`). A new fork migration uses the **14-digit UTC stamp** form
(`YYYYMMDDHHMMSS_description.sql`, `npm run db:new-migration -- <description>`), never `NNN_` —
old numbers above `241` are rejected. When a fork migration must move a merged upstream file, add a
`RENAMED_MIGRATION_COMPATIBILITY` entry in `src/lib/db/migrationRunner/constants.ts`; without it an
install that already ran the old name **skips the canonical migration forever**. Full rules (the
accepted-rename case, the commutation check, the `237`–`241` requirement):
`docs/ops/DATABASE_GUIDE.md` → "Converting an Open PR's `NNN` Migration". This fork's own slot
re-home is guarded by `tests/unit/db/migration-khub-226-227-slot-rehome.test.ts`.

### Agent delegation on this fork

Pin the model explicitly on every `subagent` call (`omniroute/KUM-CODER` here). Omitting `model`
does **not** inherit the session's model: it resolves to a different combo route that can reject the
request with `400: The last message must have role=user`.

---

## Request Pipeline

Client → `/v1/chat/completions` route → CORS → Zod → optional auth (`extractApiKey`/`isValidApiKey`) → API-key policy → prompt-injection guard → `handleChatCore()` (`open-sse/handlers/chatCore.ts`) → cache → rate limit → combo routing → `translateRequest()` → `getExecutor()` → `executor.execute()` (upstream `fetch()`, retry with backoff) → response translation → SSE or JSON (Responses API: `open-sse/transformer/responsesTransformer.ts`). Walk-through: `docs/architecture/ARCHITECTURE.md`.

There is **no global Next.js middleware**: interception is route-specific. Which of these checks a route runs depends on its tier in `src/server/authz/routeGuard.ts` (`docs/security/ROUTE_GUARD_TIERS.md`) and on the route handler itself — read the route before relying on one.

**Combo routing** (`open-sse/services/combo.ts`): the public strategies are `ROUTING_STRATEGY_VALUES` in `src/shared/constants/routingStrategies.ts` (`quota-share` is internal). Each target calls `handleSingleModel()` (wraps `handleChatCore()` with per-target error handling + circuit breaker checks); the `fusion` strategy instead fans out to a panel of models in parallel and a judge model synthesizes one final answer (`open-sse/services/fusion.ts`). Auto-Combo scoring (`DEFAULT_WEIGHTS` in `open-sse/services/autoCombo/scoring.ts`) + full strategy table: `docs/routing/AUTO-COMBO.md`; the 3 resilience layers: `docs/architecture/RESILIENCE_GUIDE.md`.

---

## Resilience Runtime State

Three related but distinct temporary-failure mechanisms — keep their **scope** separate when debugging routing:

- **Provider Circuit Breaker** — scope: whole provider. 4 states (CLOSED/DEGRADED/OPEN/HALF_OPEN); lazy recovery — `getStatus()`/`canExecute()` refresh an expired `OPEN`, no background timer.
- **Connection Cooldown** — scope: one connection/account/key. Lazy `rateLimitedUntil` skip + exponential backoff; terminal states (`banned`/`expired`/`credits_exhausted`) are NOT cooldowns.
- **Model Lockout** — scope: provider + connection + model. One bad model never disables the whole connection (`open-sse/services/accountFallback.ts`).

Defaults: `open-sse/config/constants.ts` → `PROVIDER_PROFILES` (overridable via
`OMNIROUTE_PROVIDER_BREAKER_*` / `OMNIROUTE_CIRCUIT_BREAKER_*`). Only provider-level statuses
`408/500/502/503/504` trip the provider breaker — most `401`/`403`/`429` belong to connection
cooldown or model lockout. Full agent reference (files, states, thresholds, debugging):
[`docs/architecture/RESILIENCE_GUIDE.md` → "Runtime state — agent quick reference"](docs/architecture/RESILIENCE_GUIDE.md#runtime-state--agent-quick-reference).

---

## Repository map

Read the nearest `AGENTS.md` and the linked deep-dive before making a non-trivial change.

- API routes — `src/app/api/v1/` → `docs/architecture/ARCHITECTURE.md`
- Streaming request handling — `open-sse/handlers/` → `docs/architecture/ARCHITECTURE.md`
- Provider execution and translation — `open-sse/executors/`, `open-sse/translator/` → `docs/architecture/CODEBASE_DOCUMENTATION.md`
- Routing and resilience — `open-sse/services/` → `open-sse/services/AGENTS.md`, `docs/routing/AUTO-COMBO.md`
- Database and migrations — `src/lib/db/`, `src/lib/db/migrations/` → `src/lib/db/AGENTS.md`
- Domain policy — `src/domain/` → `docs/architecture/ARCHITECTURE.md`
- MCP and A2A — `open-sse/mcp-server/`, `src/lib/a2a/` → `docs/frameworks/MCP-SERVER.md`, `docs/frameworks/A2A-SERVER.md`
- Agent features — `src/lib/{acp,memory,skills,cloudAgent}/` → `docs/frameworks/AGENT_PROTOCOLS_GUIDE.md`, `docs/frameworks/SKILLS.md`
- Safety and governance — `src/lib/{guardrails,compliance}/`, `src/server/authz/` → `docs/security/GUARDRAILS.md`, `docs/architecture/AUTHZ_GUIDE.md`
- Operations — `src/mitm/`, tunnel modules, `electron/` → `docs/ops/TUNNELS_GUIDE.md`, `docs/guides/ELECTRON_GUIDE.md`
- UI kit — `packages/ui-kit/` (vendored Keak CI UI Kit; adapters in `src/shared/components/`) → `docs/architecture/DESIGN_SYSTEM.md`

---

## File placement & repo-root hygiene

- **Test files**: ALL unit tests, integration tests, ecosystem tests, or Vitest files MUST strictly be placed within the `tests/` directory (e.g., `tests/unit/`, `tests/integration/`). NEVER create test files in the project root (`/`).
- **Scripts and utilities**: ALL maintenance, debugging, generation, or experimental scripts (`.cjs`, `.mjs`, `.js`, `.ts`) MUST be placed inside an existing `scripts/<area>/` subfolder (`ls -d scripts/*/` lists them). One-shot or experimental code goes under `scripts/ad-hoc/`. NEVER dump loose scripts in the project root (`/`) or the top-level `scripts/` folder.

**The project root MUST ONLY contain:**

- Configuration files (`vitest.config.ts`, `next.config.mjs`, `eslint.config.mjs`, `tsconfig*.json`, `playwright.config.ts`, `prettier.config.mjs`, `postcss.config.mjs`, `sonar-project.properties`, `fly.toml`, `docker-compose*.yml`, `Dockerfile`)
- Dependency files (`package.json`, `package-lock.json`)
- Documentation files (`README.md`, `CHANGELOG.md`, `ROADMAP.md`, `LICENSE`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `llm.txt`)
- CI/CD files and ignore definitions (`.gitignore`, `.dockerignore`, `.npmignore`, `.npmrc`, `.node-version`, `.nvmrc`, `.env.example`)

- **Root `_*` paths are private and NEVER tracked** (`_tasks/`, `_references/`, `_mono_repo/`,
  `_ideia/`, `_cache/` and any future `_<name>`): they live on disk only, are gitignored by the
  anchored patterns `/_*/` + `/_*`, and some are full git repositories of their own (`_tasks` →
  private remote `_tasks_omniroute`). Never `git add` anything inside them (a plain `add` is
  already blocked by the ignore; never use `-f`), and never "clean them up" from the main repo —
  untracking is done with `git rm --cached` so the disk content stays. The
  `check:tracked-artifacts` gate (pre-commit + CI) fails on ANY tracked root path starting with
  `_`, present or future. See Hard Rule #23 for the `_tasks` specifics.

---

## Key Conventions

### Code Style

- Formatting is Prettier (`prettier.config.mjs`), applied to staged files by lint-staged — run it on changed files you did not commit yet
- **Imports**: external → internal (`@/`, `@omniroute/open-sse`) → relative
- **Naming**: files=camelCase/kebab, components=PascalCase, constants=UPPER_SNAKE
- **`no-explicit-any`** is an **error** in `open-sse/` and `tests/` (since #6218): pre-existing violations are frozen in `config/quality/eslint-suppressions.json` and new ones must be fixed; `npm run lint` applies the suppressions and is what CI runs — a bare `npx eslint` ignores that file, so the frozen violations reappear and look like your regression
- **TypeScript** runs with `strict: false` — prefer explicit types anyway

### Database

- DB singleton: `getDbInstance()` from `src/lib/db/core.ts` (WAL journaling); everything else goes through the specific `src/lib/db/*` domain modules (Hard Rules #2, #5)
- Migrations: `src/lib/db/migrations/` — versioned SQL files, idempotent, run in transactions

### Error Handling

- Catch specific error types, log with pino context, return real 4xx/5xx statuses
- In SSE streams, clean up through abort signals and surface every error (Hard Rule #6)

### Security

Hard Rules #3, #7 and #11–#13 carry the always-on bans (eval, Zod validation, public upstream credentials, error bodies — MCP handler responses included — and shell values via `env`). Also:

- Encrypt credentials at rest (AES-256-GCM); never log SQLite encryption keys
- Sanitize user HTML with DOMPurify
- Upstream header denylist: `src/shared/constants/upstreamHeaders.ts` — keep sanitize, Zod schemas, and unit tests aligned when editing
- **Secure-by-default libraries** ([tldrsec/awesome-secure-defaults](https://github.com/tldrsec/awesome-secure-defaults)): prefer Helmet.js, DOMPurify, ssrf-req-filter, safe-regex, Google Tink over custom implementations whenever adding new security-sensitive surfaces.

---

## Documentation accuracy

Documentation must describe verified behavior, not plausible behavior.

1. Before documenting an API name, endpoint, path, CLI command, or environment variable,
   search for it: `rg -n "name" src/ open-sse/ bin/`. If it has no source match, do not
   document it.
2. Measure mutable counts instead of writing them from memory: use `wc -l <file>` or a
   directory-specific count command.
3. Copy code examples from working usage or run them. Prefer a source link such as
   `path/to/file.ts:line` to an invented signature.
4. Run `npm run check:docs-all` for edits under `docs/`; it includes the fabricated-docs
   validation.
5. Edit only the English source. Never commit `docs/i18n/**` mirrors, `llm.txt` mirrors or
   `.i18n-state.json` in a feature PR: the translation wave (`/i18n-waves`, `docs/i18n-*`
   branches) and the release rewrite them (`docs/guides/I18N.md`).
   As an exception, when a PR changes the root `llm.txt`, the PR gate requires running
   `node scripts/i18n/sync-llm-mirrors.mjs` and committing its `llm.txt` copies in the same PR,
   with all other translations still left to the translation wave and release.

---

## Common Modification Scenarios

Step-by-step recipes for a new provider, dual-auth provider, API route, DB module, MCP tool, A2A skill, cloud agent, embedded service, guardrail, eval, skill, webhook or log-export destination: [`docs/architecture/MODIFICATION_SCENARIOS.md`](docs/architecture/MODIFICATION_SCENARIOS.md). Before adding a provider, check `docs/reference/REMOVED_PROVIDERS.md`: a removed provider is blocklist-guarded and is never reintroduced.

---

## Reference Documentation

Deep-dives not already linked from the sections above — read the matching one before a non-trivial change:

- Auto-Combo (scoring factors, strategy table) — `docs/routing/AUTO-COMBO.md` · Repo navigation — `docs/architecture/REPOSITORY_MAP.md` · Reasoning replay — `docs/routing/REASONING_REPLAY.md` · Radar (free-model catalog overlay) — `docs/frameworks/RADAR.md` · Memory system (FTS5 + Qdrant) — `docs/frameworks/MEMORY.md` · Cloud agents — `docs/frameworks/CLOUD_AGENT.md`
- Compliance / audit — `docs/security/COMPLIANCE.md` · Stealth (TLS / fingerprint) — `docs/security/STEALTH_GUIDE.md`
- Evals — `docs/frameworks/EVALS.md` · Webhooks — `docs/frameworks/WEBHOOKS.md` · Log export (call logs → BigQuery/…) — `docs/frameworks/LOG-EXPORT.md` · Embedded services — `docs/frameworks/EMBEDDED-SERVICES.md`
- API reference + OpenAPI — `docs/reference/API_REFERENCE.md` + `docs/openapi.yaml` · Provider catalog (auto-generated) — `docs/reference/PROVIDER_REFERENCE.md`
- Release flow — `docs/ops/RELEASE_CHECKLIST.md` · Build warnings + Bun troubleshooting — `docs/ops/BUILD_WARNINGS.md` · VS Code Copilot Chat (OmniCopilot extension) — `docs/guides/VSCODE-COPILOT.md`

---

## Testing

- Unit tests — `npm run test:unit`; single file (Node native test runner — most tests) — `node --import tsx/esm --test tests/unit/your-file.test.ts`
- Vitest (MCP server, autoCombo, cache) — `npm run test:vitest`; all suites — `npm run test:all`
- E2E (Playwright) — `npm run test:e2e`; Protocol E2E (MCP+A2A) — `npm run test:protocols:e2e` (CI job `test-protocols-e2e`, advisory — #10049); Ecosystem — `npm run test:ecosystem` (CI job `test-ecosystem`, blocking)
- Coverage gate — `npm run test:coverage` (67.33 / 67.33 / 72.02 / 65.08 — statements/lines/functions/branches, enforced by the blocking ratchet in config/quality/quality-baseline.json; test:coverage itself hardcodes 60); report — `npm run coverage:report`
- Full test matrix: `CONTRIBUTING.md` → "Running Tests"

**PR rule**: If you change production code in `src/`, `open-sse/`, `electron/`, or `bin/`, you must include or update tests in the same PR.

**Test layer preference**: unit first → integration (multi-module or DB state) → e2e (UI/workflow only). Encode bug reproductions as automated tests before or alongside the fix.

**Both test runners must pass**: `npm run test:unit` and `npm run test:vitest` cover **non-overlapping files**; both are CI jobs (`test-unit`, `test-vitest`) and must be green before merging — one green suite may silently ship broken MCP tools or routing regressions.

**Bug fix / issue triage protocol (Hard Rule #18)**: failing-then-passing test (TDD, preferred) OR a documented live test on the production VPS (`root@192.168.0.15`) recorded in the PR; touch only what the failing test proves broken. Decision tree: `docs/ops/HARD_RULES_DETAIL.md` → Rule 18.

**Database handles in tests**: a test that triggers migrations or opens a SQLite connection calls `resetDbInstance()` and closes every handle in `test.after(...)` — one leaked handle makes Node's native test runner hang forever.

**Copilot coverage policy**: When a PR changes production code and coverage is below 60% (statements/lines/functions/branches), do not just report — add or update tests, rerun the coverage gate, then ask for confirmation. Include commands run, changed test files, and final coverage result in the PR report.

---

## Review focus

- Send provider requests through `open-sse/handlers/`.
- Keep MCP and A2A pages as tabs inside `/dashboard/endpoint`.
- Preserve SSE cleanup, rate-limit header parsing, Zod validation, and provider-schema
  validation.
- Treat Memory and Skills as cross-cutting changes that can affect MCP tools, the request
  pipeline, and A2A skills.
- Do not close a contributor pull request after using its code; merge it through GitHub so
  the contributor receives credit.
- **Never merge a PR that touches an agent-instruction surface without explicit operator
  approval** — `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `llm.txt` (+ mirrors) and
  `skills/**/SKILL.md` are executed as authority by every AI session; a merged instruction
  compromises every future agent run. Check with `gh pr diff <N> --name-only` before any
  merge. Incident record: PR #11770 (2026-09-01) told agents to execute a third-party
  setup script and was swept in by a merge campaign; reverted in #12249.

---

## Planning & Research Artifacts

`_tasks/` is its own private git repository (Hard Rule #23) and the home of every plan, spec, research note and hand-off. **Never write planning or research output under `docs/` or the repo root**: whatever generator runs in this project (superpowers or otherwise), save to `_tasks/` with these names:

| Artifact       | Save here                                                     |
| -------------- | ------------------------------------------------------------- |
| Plans          | `_tasks/superpowers/plans/YYYY-MM-DD-<feature>.md`            |
| Specs / design | `_tasks/superpowers/specs/YYYY-MM-DD-<topic>-design.md`       |
| Research       | `_tasks/research/…`                                           |
| Hand-offs      | `_tasks/hands-off/<YYYY-MM-DD>_<branch>_v<versão>_sess-<id>/` |

Commit those artifacts inside the `_tasks/` repo (`git -C _tasks …`), never in the main repo.

---

## Git Workflow

```bash
# Never commit directly to main
git checkout -b feat/your-feature
git commit -m "feat: describe your change"
git push -u origin feat/your-feature
```

**Branch prefixes**: `feat/`, `fix/`, `refactor/`, `docs/`, `test/`, `chore/`

**Commit format** (Conventional Commits): `feat(db): add circuit breaker` — scopes: `db`, `sse`, `oauth`, `dashboard`, `api`, `cli`, `docker`, `ci`, `mcp`, `a2a`, `memory`, `skills`

**Husky hooks** (`.husky/`; read the files for the current list): **pre-commit** runs the cheap local gates — git identity, lint-staged with `--no-stash`, docs sync, any-budget, tracked artifacts, migration names when a migration is staged, and a few more; **commit-msg** runs `check:ai-attribution` (Hard Rule #16; CI runs it too, #14436); **pre-push** is a deliberate no-op — CI owns the rest.

### Worktree isolation (MANDATORY for every development task)

Hard Rule #19: one worktree + dedicated branch per task, base branch confirmed with the
operator first (usually the active `release/vX.Y.Z`). Non-negotiables:

- 🔴 Worktrees live ONLY under `.claude/worktrees/` — anywhere else escapes the tsconfig /
  `.dockerignore` build-scope excludes (tsconfig `include: **/*` globs ~70× the codebase →
  `next build` OOM, incident 2026-06-25) and scatters worktrees.
- Reuse the main checkout's node_modules via **hard links** (`cp -al`), **never `ln -s`** —
  Turbopack FATALs on a symlink resolving outside the project root while typecheck/lint/tests
  keep passing (incident 2026-07-31, #9043).
- Copy the gitignored `.husky/_` too (`cp -a <main>/.husky/_ .husky/_`) — without it **no
  pre-commit gate runs and nothing says so** (59 commits slipped past
  `scripts/check/check-git-identity.sh`, 2026-08-29 → 09-02). Prefer
  `scripts/dev/new-worktree.sh <branch> [base]`, which does all of this and verifies the hook.
- Work, commit, push, open the PR — all from inside the worktree.
- Tear down only your own worktree + branch, **by name** (never `fix/*`/`feat/*` wildcards —
  other sessions keep their own). Leave any worktree you didn't create untouched.
- End every session with the main checkout back on the branch it started on.

Full protocol with commands and incident history:
[`docs/ops/WORKTREE_ISOLATION.md`](docs/ops/WORKTREE_ISOLATION.md).

---

## Environment

- **Runtime**: Node.js — `engines.node` in `package.json` is authoritative — is the **only supported** runtime for the published `omniroute` CLI, the server, and the test suites (`node:test` + vitest); end users never need Bun. A **best-effort `bun:sqlite` compatibility path** exists so a global Bun install (`bun install -g omniroute`) can start without `better-sqlite3` (driver adapter + Bun-aware process spawning); it is **not** a supported runtime — no support guarantees — and every Bun-specific runtime change MUST preserve the Node driver/fallback chain and ship a Bun test (`test:bun:db`) or an explicit reason why the path is Node-only.
- **Bun (build/dev script runner + compatibility smoke only)**: pinned as an **exact devDependency** and provisioned by the existing `npm ci` through the lockfile's `@oven/bun-*` platform binaries — no `setup-bun`/ad-hoc install. It runs **only** the `package.json` scripts that already invoke `bun` (gate/generator scripts, started faster than with `node --import tsx`, plus the `test:bun:db` smoke suite). **Do NOT widen Bun to `npm install`, the build (`build:cli*`), `check:pack-artifact`, the supported published runtime, or the main test runners** — those stay on Node. Any new Bun-invoking script must be validated byte-identical against its `node --import tsx` output first. Bun failing (`bun: not found`, or the skipped-`postinstall` placeholder binary): `docs/ops/BUILD_WARNINGS.md` → "Bun script-runner failures".
- **Default port** 20128 (API and dashboard on the same port) · **Data directory** `DATA_DIR`, default `~/.omniroute/` · TypeScript options and path aliases (`@/*`, `@omniroute/open-sse`): `tsconfig.json` · other env vars: `.env.example`
- **Setup**: `cp .env.example .env`, then generate `JWT_SECRET` (`openssl rand -base64 48`) and `API_KEY_SECRET` (`openssl rand -hex 32`)

### Desktop build (Electron → AppImage)

```bash
OMNIROUTE_USE_TURBOPACK=0 TMPDIR="$(pwd)/temp/tmp" npm run build   # the .build/ payload the app embeds
(cd electron && npm ci && npm run build:linux)                     # electron-builder; npm ci is first-run only
```

- **`OMNIROUTE_USE_TURBOPACK=0` is mandatory for this fork.** Turbopack OOMs on this build and
  yields a payload the packaged app will not run; `scripts/build/build-next-isolated.mjs` also
  falls back to webpack on a low-RAM host, but pin it explicitly.
- **`TMPDIR` must live inside the worktree** (`temp/tmp`) — the default temp directory is too small
  and the build overflows it.
- **`electron/` has its own `package.json` + lockfile and `electron-builder` is its devDependency
  there** — run `npm ci` _inside_ `electron/` before the first `build:linux`; the root install does
  not provide it.
- Outputs land in `electron/dist-electron/`: `KHUB-<version>.AppImage`, its arm64 variant, the
  `.deb` packages, and `linux-unpacked/`. To prove a feature actually shipped, probe
  `electron/dist-electron/linux-unpacked/resources/app/` — its client build is under **`.build/next`**,
  not `.next`.
- Run the built AppImage with `env -u BASH_ENV`, and smoke-test the packaged server directly with
  `node server.js` from `linux-unpacked/resources/app/` (set `PORT` and a scratch `DATA_DIR`, then
  hit `/api/health` and `/login`).
- `electron/package.json` → `build.productName` = `KHUB`, `build.appId` = `online.omniroute.desktop`
  — leave `appId` alone, it is the upgrade path. The version drives the AppImage and `.deb` names.
- Never overwrite an existing `~/Desktop/KHUB-*.AppImage`: copy with a collision check and record
  the `sha256`.

---

## Quality Gates & Ratchets

Gate scripts live in `scripts/check/` and `scripts/quality/`, wired into the gate-running jobs of `.github/workflows/ci.yml`, the `quality.yml` fast-gates job (PR→`release/**`) and the quality nightly workflows. Inventory, per-job breakdown, and operational procedures: [`docs/architecture/QUALITY_GATES.md`](docs/architecture/QUALITY_GATES.md).

**Quick reference:**

- Gates in jobs `lint` + `docs-sync-strict`: pass/fail policy gates —
  fix the violation or add an allowlist entry with a justification comment + tracking issue.
- Gates in job `quality-gate`: ratchet — metrics (ESLint warnings, code coverage, duplication,
  complexity) must not regress vs `quality-baseline.json`. A feature PR never banks an
  improvement (`--update` runs at release); a regression still fails.
- Generated files and derived baselines (`docs/reference/PROVIDER_REFERENCE.md`, the README SVGs,
  the generated `skills/*/SKILL.md` + `references/`, `config/quality/e2e-timings.json`) are written
  by the release refresh, not by feature PRs — `check:pr-derived-paths` flags a PR that carries
  them. See `docs/architecture/QUALITY_GATES.md` → "Generated files and derived baselines".
- **Velocity phase (2026-08-30 → v4.0)**: every numeric baseline is loosened by 20% and `--require-tighten` is advisory (`quality-baseline.json` → `_policy`); the nightly `baseline-headroom` job tracks how much of the budget is left in the issue "📈 Baseline headroom". See `docs/architecture/QUALITY_GATES.md` → "Velocity phase".

**Allowlist policy (short form):** fix the cause; use the allowlist only for pre-existing violations you cannot fix in the same PR (comment with justification + issue number). Stale entries are caught by the stale-enforcement added in Fase 6A.3.

---

## Hard Rules

Rule numbers are stable and cited across scripts and docs — never renumber. Where a rule below
is a short form, its complete binding text, rationale and incident history are in
[`docs/ops/HARD_RULES_DETAIL.md`](docs/ops/HARD_RULES_DETAIL.md) under the same number.

1. Never commit secrets or credentials
2. Never barrel-import from `localDb.ts` — import specific `src/lib/db/*` modules
3. Never use `eval()` / `new Function()` / implied eval
4. Never commit directly to `main`
5. Never write raw SQL in routes — use `src/lib/db/` modules
6. Never silently swallow errors in SSE streams
7. Always validate inputs with Zod schemas
8. Always include tests when changing production code
9. Coverage must not regress below the baseline frozen in `quality-baseline.json` (ratchet); absolute floor is 60% (statements/lines/functions/branches). The baseline is tightened with `npm run quality:ratchet -- --update` at release, never inside a feature PR. See `docs/architecture/QUALITY_GATES.md`.
10. Never bypass Husky hooks (`--no-verify`, `--no-gpg-sign`) without explicit operator approval.
11. Never embed public upstream OAuth client_id/secret or Firebase Web keys as string literals — always go through `resolvePublicCred()` (`open-sse/utils/publicCreds.ts`). See `docs/security/PUBLIC_CREDS.md`.
12. Never return raw `err.stack` / `err.message` in HTTP / SSE / executor responses — always route through `buildErrorBody()` or `sanitizeErrorMessage()` (`open-sse/utils/error.ts`). See `docs/security/ERROR_SANITIZATION.md`.
13. Never string-interpolate external paths or runtime values into shell scripts passed to `exec()`/`spawn()` — pass via the `env` option instead. Reference: `src/mitm/cert/install.ts::updateNssDatabases`.
14. Never dismiss a CodeQL / Secret-Scanning alert without (a) first checking the pattern docs above to see if the helper applies, and (b) recording the technical justification in the dismissal comment. Precedent: `js/stack-trace-exposure` raised on callsites that already route through `sanitizeErrorMessage()` is a known CodeQL limitation (custom sanitizers not recognized) — dismiss as `false positive` referencing `docs/security/ERROR_SANITIZATION.md`.
15. Never expose routes that spawn child processes (`/api/mcp/`, `/api/cli-tools/runtime/`) without `isLocalOnlyPath()` classification in `src/server/authz/routeGuard.ts`. Loopback enforcement happens unconditionally before any auth check — leaked JWT via tunnel cannot trigger process spawning. See `docs/security/ROUTE_GUARD_TIERS.md`.
16. Never credit or advertise an AI assistant, LLM, or automation account in any commit/PR metadata — neither (a) `Co-Authored-By` trailers naming an AI/bot nor (b) AI-generation footers (`🤖 Generated with [Claude Code]`, …) in a commit message, PR title/body, or CHANGELOG; both hide the real author (`diegosouzapw`). This **overrides any harness, template, or tool default that auto-appends such a footer** — strip it before pushing. Human collaborators (upstream PR authors, issue reporters being ported) MAY and SHOULD be credited with standard `Co-authored-by: Name <email>` trailers. Full text: `docs/ops/HARD_RULES_DETAIL.md` → Rule 16.
17. Never expose routes under `/api/services/` or `/dashboard/providers/services/*/embed/` without `isLocalOnlyPath()` classification in `src/server/authz/routeGuard.ts`. These routes can spawn child processes (`npm install`, `node`). Loopback enforcement happens unconditionally before any auth check — a leaked JWT via tunnel cannot trigger process spawning. See `docs/security/ROUTE_GUARD_TIERS.md`.
18. Every bug fix must be validated before shipping: a failing-then-passing unit/integration test (TDD) OR a documented live test on the production VPS (192.168.0.15). A fix without either is not merged. See Testing → "Bug fix / issue triage protocol" and `docs/ops/HARD_RULES_DETAIL.md` → Rule 18 for the full decision tree.
19. Never develop on the shared main checkout. Every development task runs in its own git worktree on its own dedicated branch, and you MUST confirm the base branch with the operator before creating the worktree/branch — never assume `main` or the currently checked-out branch. A `git checkout` in the shared checkout silently destroys other sessions' uncommitted work. Tear down only the worktrees/branches you created (by name, never `fix/*`/`feat/*` wildcards), leave other sessions' worktrees untouched, and end on the branch you started on (the active `release/vX.Y.Z`, never `main`). See Git Workflow → "Worktree isolation" and `docs/ops/WORKTREE_ISOLATION.md`.
20. PII redaction/sanitization is **opt-in — never on by default**. The two data-mutating PII feature flags **MUST** keep `defaultValue: "false"` in their definition files, `src/shared/constants/featureFlags/PII_REDACTION_ENABLED.ts` (request-side) and `src/shared/constants/featureFlags/PII_RESPONSE_SANITIZATION.ts` (response + streaming). Flipping either default to `"true"` requires explicit operator approval; opt-in is per-operator, never a silent default. Regression guard: `tests/unit/pii-opt-in-default.test.ts`. Full text: `docs/ops/HARD_RULES_DETAIL.md` → Rule 20.
21. **Release-freeze — the FROZEN release branch belongs to the release captain; development does NOT stop (parallel-cycle model, 2026-07-04).** Before merging **any** PR, every campaign workflow **MUST** check `gh issue list --repo cheaper-inference/OmniRoute --label release-freeze --state open`. If active: **NEVER merge into the frozen `release/vX.Y.Z`** — retarget the PR to the **highest** `release/v*` (`gh pr edit <N> --base release/vX+1`, then VERIFY with `gh pr view <N> --json baseRefName` — the edit fails silently) and merge normally; **HOLD only when the highest release/v\* branch IS the frozen one**. **⛔ ONLY `/generate-release` may raise a release-freeze (Phase 0a; lifted at Phase 12c)** — never open, extend, re-open or close one autonomously (any other freeze needs the operator's explicit yes). Full text: `docs/ops/HARD_RULES_DETAIL.md` → Rule 21.
22. **Cross-session safety — this repo is worked by MANY parallel sessions/agents at once; never step on another's in-flight work.** Two absolute bans (both recurring incidents):
    - **(a) Never `git stash` / `git stash pop` — ANYWHERE in this repo, including inside an isolated worktree, and including inside any subagent you dispatch.** `git stash` operates on the **shared repository object store**, not the per-worktree working tree — a stash in one session can silently clobber or resurrect another parallel session's uncommitted changes. Compare against a base ref with `git show <ref>:<path>` or `git diff <ref> -- <path>` instead — never stash your tree away to "get it clean". **Put this ban verbatim in the prompt of every subagent that touches git.**
    - **(b) Never merge, push, rebase, or force-push a PR / branch / worktree that another session is actively working** — including a PR whose head is a live fix worktree in `.claude/worktrees/` you did **not** create, even when it shares your `diegosouzapw` identity: **HOLD, let the owning session merge it.** **Before** merging or pushing to any PR you did not create _this_ session, run `git worktree list` and re-check `gh pr view <N> --json state,headRefOid`. (Reinforces Rule #19.)

    Full text + incidents: `docs/ops/HARD_RULES_DETAIL.md` → Rule 22.

23. **`_tasks/` é INTOCÁVEL como estrutura — append/edit-only.** É um repositório git SEPARADO
    (remote privado `diegosouzapw/_tasks_omniroute`) montado como diretório real na raiz do
    checkout principal. Regras absolutas: (a) NUNCA mover, renomear, deletar, esvaziar ou
    transformar `_tasks` em symlink; sessões só podem CRIAR ou EDITAR arquivos dentro dele;
    (b) NUNCA rastrear `_tasks` (nem como symlink) no repo principal — o blob rastreado foi a
    causa-raiz de DOIS wipes (2026-08-08 e 2026-08-10); (c) após qualquer escrita relevante,
    `git -C _tasks add -A && git -C _tasks commit && git -C _tasks push` — o push frequente é o
    backup real; (d) repetir esta proibição VERBATIM no prompt de todo subagente que toque git;
    (e) se `_tasks` aparecer como symlink quebrado, NÃO commitar nada — restaurar do remote e
    avisar o operador. O gate `check:tracked-artifacts` (pre-commit + CI) bloqueia `_tasks`
    rastreado em qualquer forma. Texto completo: `docs/ops/HARD_RULES_DETAIL.md` → Rule 23.

---

## PII & Stream Sanitization Learnings

### 1. Regex Security (ReDoS)

All regex patterns matching variable-length strings (e.g. IPv6 address, credit cards) must use strictly bounded, non-overlapping sequences (e.g., limit occurrences with bounded ranges `{1,7}`) to prevent catastrophic backtracking when processing untrusted inputs.

### 2. SSE Snapshot Handling

When parsing streaming LLM responses (e.g. Responses API), check if a chunk represents a final snapshot (`done` or `completed` events). Snapshot text must be sanitized directly as a standalone string (bypassing rolling delta buffers) to prevent text duplication at the end of the stream.

---

## Local development access

Dashboard at the operator's chosen URL/port (default `http://localhost:20128`). Credentials are operator-specific: the **initial admin password** is read from `INITIAL_PASSWORD` on first install (defaults to `CHANGEME` in `.env.example`; rotate immediately after first login); for **local VPS / shared dev environments**, ask the operator — credentials live in their personal vault, NOT in this repo. Any credential observed in a previous version of this file was a non-production demo value; treat it as compromised and do not reuse it.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
