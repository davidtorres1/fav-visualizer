---
Status: Draft
Version: 0.5
Last updated: 2026-12-26
Based on: "[SPEC.md](./SPEC.md) v0.4, [TECHNICAL-DESIGN.md](./TECHNICAL-DESIGN.md) v0.9"
---

# fav-visualizer — Implementation plan

This plan splits the build order of the technical design (§9) into small tasks. Each one can be merged and checked on its own.

**How to read it**
- Tasks are numbered `<milestone>.<n>` and listed in dependency order. A task only depends on tasks above it.
- **Dependencies** lists the tasks that must be merged first. Tasks with no dependency between them can run in parallel (see §2).
- **Verification criteria** is what must be true before the task is done. "Tests" means new automated tests, merged with the task and green in CI. No task is done with failing `typecheck`, `lint` or `test`.
- Section references like "TD §4.1" point to TECHNICAL-DESIGN.md.
- Every milestone ends with an **exit check**: a manual walkthrough that proves the milestone is usable, as TD §9 requires.

## 1. Task index

| # | Task | Dependencies |
|---|---|---|
| **M0** | **Gate** | |
| 0.1 | Confirm design decisions and close plan gaps | — |
| **M1** | **Foundation** | |
| 1.1 | Monorepo scaffold | — |
| 1.2 | Spike: shared TS source across workspaces | 1.1 |
| 1.3 | Lint setup, including the `.unsafe` ban | 1.1 |
| 1.4 | Dev PostgreSQL (Docker, roles, extensions) | — |
| 1.5 | `normalizeUrl` and `registrableDomain` | 1.2 |
| 1.6 | Error catalog and common schemas | 1.2 |
| 1.7 | API core lib: config, AppError, clock, ids, logger | 1.6 |
| 1.8 | DB client, constraint mapping, `escapeLike` | 1.4, 1.7 |
| 1.9 | Migration runner | 1.8 |
| 1.10 | Migration 0001: sessions | 1.9 |
| 1.11 | `buildApp`, error handlers, `/healthz`, server entry | 1.7, 1.8 |
| 1.12 | Backend test harness | 1.10, 1.11 |
| 1.13 | Auth module | 1.12 |
| 1.14 | CI pipeline | 1.3, 1.12 |
| 1.15 | Web scaffold and typed API client | 1.6 |
| 1.16 | Web login and auth guard | 1.13, 1.15 |
| **M2** | **One-way sync** | |
| 2.1 | Migration 0002: devices, sources, bookmarks, placements, sync log | 0.1, 1.10 |
| 2.2 | Shared schemas: devices, snapshot, events | 1.6 |
| 2.3 | Devices module and device-token auth | 1.13, 2.1, 2.2 |
| 2.4 | Conflict resolver (pure) | 1.2 |
| 2.5 | Sync events ingest | 1.5, 2.3, 2.4 |
| 2.6 | Snapshot ingest and reconcile | 2.5 |
| 2.7 | Web devices page | 1.16, 2.3 |
| 2.8 | Extension scaffold and `chrome.*` fakes | 1.2, 1.3 |
| 2.9 | Extension storage and API client | 2.2, 2.8 |
| 2.10 | Extension pairing popup | 2.3, 2.9 |
| 2.11 | Extension snapshot builder and uploader | 2.6, 2.9 |
| 2.12 | Extension event collector and outbox | 2.5, 2.9 |
| 2.13 | Source registry | 2.1, 2.2 |
| **M3** | **Find** | |
| 3.1 | Migration 0003: search column and indexes | 2.1 |
| 3.2 | Shared schemas: bookmarks and folders | 2.2 |
| 3.3 | Bookmark search repo | 3.1, 3.2 |
| 3.4 | Bookmark read routes and folder tree | 3.3 |
| 3.5 | Web app shell and search list | 1.16, 3.4 |
| 3.6 | Web filters and folder tree | 3.5 |
| 3.7 | Web bookmark detail panel | 3.5 |
| **M4** | **Two-way sync** | |
| 4.1 | Migration 0005: `sync_ops`, `ws_tickets` | 2.1 |
| 4.2 | Shared schemas: ops, acks, WebSocket | 2.2 |
| 4.3 | Op queue service, pull and ack routes | 2.5, 2.13, 4.1, 4.2 |
| 4.4 | Trash, restore, bulk delete, empty trash | 3.4, 4.3 |
| 4.5 | Create bookmark and edit title from the web app | 3.4, 4.3 |
| 4.6 | Echo guard and conflict-rule wiring | 4.4, 4.5 |
| 4.7 | Device revoke cleanup and pending-op counts | 2.3, 4.3 |
| 4.8 | Realtime hub | 4.2, 4.3 |
| 4.9 | Extension op applier | 2.12, 4.3 |
| 4.10 | Extension live connection and alarm fallback | 4.8, 4.9 |
| 4.11 | Web realtime listener | 3.5, 4.8 |
| 4.12 | Web delete, trash and restore UI | 3.7, 4.4 |
| 4.13 | Web add-bookmark and title-edit UI | 3.7, 4.5 |
| **M5** | **Content and cards** | |
| 5.1 | `safe-fetch` with SSRF guard | 1.7 |
| 5.2 | Jobs plugin and worker entry | 1.12 |
| 5.3 | Migration 0006: `page_content`, search trigger update | 3.1 |
| 5.4 | HTML extraction (pure) | 1.2 |
| 5.5 | `content.fetch` job, enqueue and backfill | 2.5, 4.5, 5.1–5.4 |
| 5.6 | Content in API responses | 3.4, 5.5 |
| 5.7 | Web cards view | 3.5, 5.6 |
| **M6** | **Cleanup** | |
| 6.1 | Migration 0007: `link_health`, `link_checks` | 2.1 |
| 6.2 | Link-check classifier and flag rule (pure) | 1.5 |
| 6.3 | Link-check scheduling, job and "check now" | 2.13, 5.1, 5.2, 6.1, 6.2 |
| 6.4 | Low-value flag | 3.4 |
| 6.5 | Cleanup queue routes | 4.4, 6.3, 6.4 |
| 6.6 | Maintenance crons: trash purge and pruning | 4.4, 5.2, 6.1 |
| 6.7 | Web cleanup queue and health badges | 3.7, 6.5 |
| **M7** | **Tagging** | |
| 7.1 | `normalizeTagName` | 1.2 |
| 7.2 | Migration 0008: tags | 2.1 |
| 7.3 | Tags module | 3.4, 7.1, 7.2 |
| 7.4 | Tag filters and tags in bookmark responses | 3.3, 7.3 |
| 7.5 | Tag result processing (pure) | 7.1 |
| 7.6 | LLM client, prompt and output schema | 1.7 |
| 7.7 | `tagging.drain` job, re-tag and status | 4.8, 5.2, 5.5, 7.3, 7.5, 7.6 |
| 7.8 | Tags on bookmark creation | 4.5, 7.3 |
| 7.9 | Web tag editor and tag management | 3.7, 7.3 |
| 7.10 | Web tag filters and tagging progress | 4.11, 7.4, 7.7 |
| 7.11 | `eval:tagging` script | 7.6 |
| **M8** | **Graph** | |
| 8.1 | Graph endpoints | 7.3 |
| 8.2 | Web graph data transform | 8.1 |
| 8.3 | Web graph view | 3.5, 8.2 |
| **M9** | **X source** | |
| 9.1 | `normalizeUrl` for X post URLs | 1.5 |
| 9.2 | Shared schemas: X source | 2.13, 3.2 |
| 9.3 | X source definition and sync ingest | 4.4, 5.5, 9.1, 9.2 |
| 9.4 | Extension X reader | 2.12, 9.2 |
| 9.5 | Extension popup: X source controls | 9.3, 9.4 |
| 9.6 | Web: sources and X posts | 2.7, 3.6, 3.7, 9.3 |
| **Later** | | |
| 10.1 | Playwright end-to-end tests | 4.10 |

## 2. Critical path and parallel work

The longest chain runs through the backend foundation and sync:

```
1.1 → 1.2 → 1.6 → 1.7 → 1.8 → 1.9 → 1.10 → 1.11 → 1.12 → 1.13 → 2.3 → 2.5 → 2.6
     → 4.3 → 4.5 → 5.5 → 7.7
```

Work that can start early, off the critical path:
- **Pure logic, any time after 1.2:** 1.5, 2.4, 5.4, 6.2, 7.1, 7.5. These have no DB or HTTP and are the cheapest tasks to get right first.
- **Infra, from day one:** 1.4 and 1.3 have no dependency on code.
- **Clients next to the backend:** the web track (1.15 → 1.16 → 2.7 → 3.5 …) and the extension track (2.8 → 2.9 → 2.10 …) each follow the backend task they call, not the whole milestone.
- **Migrations** for later milestones (3.1, 4.1, 6.1, 7.2) only need 2.1. Still, keep them in milestone order so migration numbers match the build order.

```mermaid
flowchart LR
  M0[M0 Gate] --> M2
  M1[M1 Foundation] --> M2[M2 One-way sync]
  M2 --> M3[M3 Find]
  M2 --> M4[M4 Two-way sync]
  M3 --> M4
  M4 --> M5[M5 Content and cards]
  M5 --> M6[M6 Cleanup]
  M5 --> M7[M7 Tagging]
  M7 --> M8[M8 Graph]
  M4 --> M9[M9 X source]
  M5 --> M9
```

## 3. Tasks

### M0 — Gate

#### 0.1 Confirm design decisions and close plan gaps
- **Objective:** Confirm or change the decisions in TD §10, and settle the gaps this plan found in the design (§4 below), before any sync schema is written.
- **Files affected:** `docs/TECHNICAL-DESIGN.md` (new version), `docs/SPEC.md` if a decision changes behaviour.
- **Dependencies:** —
- **Expected outcome:** Every TD §10 item is marked confirmed or changed. Every gap in §4 has a written answer in the design doc (done in TD v0.3).
- **Verification criteria:** The design doc has a new version and changelog entry. §4 of this plan has no open item that blocks M2 (items for later milestones can stay open until that milestone starts).

---

### M1 — Foundation

#### 1.1 Monorepo scaffold
- **Objective:** Create the pnpm workspace layout from TD §2 with empty, typechecking packages.
- **Files affected:** `package.json`, `pnpm-workspace.yaml` (also holds `engineStrict: true`; pnpm 12 ignores it in `.npmrc`), `tsconfig.base.json`, `.gitignore`, `.nvmrc` (Node 24); `packages/shared/{package.json,tsconfig.json,src/index.ts}`; `apps/api/…`, `apps/web/…`, `apps/extension/…` (each with `package.json`, `tsconfig.json`, a placeholder `src/` entry).
- **Dependencies:** —
- **Expected outcome:** `tsconfig.base.json` is `strict` with `erasableSyntaxOnly`, `verbatimModuleSyntax`, `allowImportingTsExtensions` and `noEmit`. The root scripts `dev`, `test`, `typecheck`, `lint`, `db:migrate` exist (some as stubs). `engines.node` is `>=24`, and installing on an older Node fails. TypeScript is pinned to `~6.0`, because typescript-eslint (1.3) doesn't support 7.x yet.
- **Verification criteria:**
  - `pnpm install` succeeds from a clean clone and writes a lockfile.
  - `pnpm -r typecheck` passes.
  - Using `enum` or a parameter property in any package fails typecheck (`erasableSyntaxOnly` is on).

#### 1.2 Spike: shared TS source across workspaces
- **Objective:** Prove TD §10.9: Node type stripping, Vite and WXT can all import `@fav/shared` as `.ts` source through the pnpm symlink.
- **Files affected:** `packages/shared/src/index.ts` (one trivial export), `packages/shared/package.json` (`exports` → `./src/*.ts`), `apps/api/src/smoke.ts` (deleted after), `apps/web/src/main.tsx`, `apps/extension/src/background.ts`; a short note in `docs/TECHNICAL-DESIGN.md` §10.9.
- **Dependencies:** 1.1
- **Expected outcome:** One import style works in all three apps. If Node refuses the symlinked source, the fallback (`tsc` build of `@fav/shared`) is in place and documented.
- **Verification criteria:**
  - `node apps/api/src/smoke.ts` prints the shared export, with no flags and no build step.
  - `pnpm --filter @fav/web build` and `pnpm --filter @fav/extension build` both bundle the shared export.
  - The outcome is written in TD §10.9.

#### 1.3 Lint setup, including the `.unsafe` ban
- **Objective:** One ESLint flat config for the repo, with the `no-restricted-properties` rule from TD §4.1 rule 2.
- **Files affected:** `eslint.config.js`, root `package.json` (devDependencies, `lint` script), each workspace's `lint` script.
- **Dependencies:** 1.1
- **Expected outcome:** `typescript-eslint` recommended-type-checked rules, React rules for `apps/web`, and `.unsafe` banned everywhere except `apps/api/src/db/migrate.ts` and `apps/api/src/db/boss-adapter.ts`.
- **Verification criteria:**
  - `pnpm -r lint` passes on the scaffold.
  - A throwaway file calling `db.unsafe('…')` in `apps/api/src/modules/` fails lint. The same call in `db/migrate.ts` passes.

#### 1.4 Dev PostgreSQL (Docker, roles, extensions)
- **Objective:** A local PostgreSQL 18 matching production: an owner role for migrations, an app role with DML only (TD §4.1 "Roles"), and `pg_trgm` available.
- **Files affected:** `docker-compose.yml`, `docker/postgres/init.sql`, `.env.example`.
- **Dependencies:** —
- **Expected outcome:** `docker compose up -d db` starts PostgreSQL 18 with databases `fav` and `fav_test`, roles `fav_owner` and `fav_app`, and default privileges so tables created by `fav_owner` grant `SELECT/INSERT/UPDATE/DELETE` (and sequence usage) to `fav_app`.
- **Verification criteria:**
  - `psql` as `fav_owner` can `create extension pg_trgm` and create a table.
  - As `fav_app`, `insert`/`select` on that table work and `create table` / `drop table` are refused.
  - `.env.example` lists every connection string the API, worker and tests need.

#### 1.5 `normalizeUrl` and `registrableDomain`
- **Objective:** The pure URL functions from TD §3 "Shared", following the spec's "moderate" normalization rules.
- **Files affected:** `packages/shared/src/url/normalize-url.ts`, `packages/shared/src/url/registrable-domain.ts`, `packages/shared/src/url/index.ts`, `packages/shared/src/url/*.test.ts`, `packages/shared/package.json` (`tldts`).
- **Dependencies:** 1.2
- **Expected outcome:** `normalizeUrl(url)` returns the dedup key (or a typed failure for invalid / non-http(s) input). `registrableDomain(url)` returns eTLD+1. The tracking-param list is one exported constant.
- **Verification criteria:** `node --test` with 50+ table cases (TD §8): scheme, `www.`, trailing slash, `#fragment`, host case, `utm_*`/`fbclid`/`gclid`/`ref`, param sorting, YouTube `?v=` kept, IDNs, non-default ports kept, encoded characters, `javascript:`/`file:`/garbage rejected. Includes eTLD+1 cases like `a.b.example.co.uk` → `example.co.uk`.

#### 1.6 Error catalog and common schemas
- **Objective:** The shared error codes and envelope (TD §7), and the reusable TypeBox pieces every API schema needs.
- **Files affected:** `packages/shared/src/errors.ts`, `packages/shared/src/schemas/common.ts`, `packages/shared/src/schemas/index.ts`, tests next to each.
- **Dependencies:** 1.2
- **Expected outcome:** `ErrorCode` union and `ERROR_STATUS` map with every code in TD §7; `ErrorEnvelope` schema; common schemas: `Uuid`, `DateTime`, `HttpUrl` (≤ 4,096), `Title` (≤ 1,000), `Paginated(T)` → `{ items, nextCursor }`, `PageQuery` (`cursor`, `limit` 1–200, default 50). All objects use `additionalProperties: false`.
- **Verification criteria:** Every schema has one valid and one invalid example tested with `Value.Check` (TD §8 "Shared package"). A test asserts every `ErrorCode` has a status.

#### 1.7 API core lib: config, AppError, clock, ids, logger
- **Objective:** The small building blocks every API module uses.
- **Files affected:** `apps/api/src/config.ts`, `apps/api/src/lib/{app-error.ts,clock.ts,ids.ts,logger.ts}`, tests next to each.
- **Dependencies:** 1.6
- **Expected outcome:**
  - `loadConfig(env)` validates env vars with TypeBox and throws a readable error listing every bad or missing key. It's loaded once at startup.
  - `AppError(code, status, message, details?)`, typed against `ErrorCode`.
  - `Clock` interface (`now()`), with a system implementation and a fake that can be advanced.
  - `newId()` returns UUID v7.
  - Logger options: pino with `redact` for `authorization`, `cookie`, `token`, `password`.
- **Verification criteria:** Unit tests: config rejects a missing `DATABASE_URL` and an invalid port; `newId()` values sort by creation time; the redaction test logs a request with those fields and finds `[Redacted]`.

#### 1.8 DB client, constraint mapping, `escapeLike`
- **Objective:** `db/client.ts` and `db/errors.ts` exactly as in TD §4.1.
- **Files affected:** `apps/api/src/db/client.ts`, `apps/api/src/db/errors.ts`, `apps/api/src/db/escape-like.ts`, tests.
- **Dependencies:** 1.4, 1.7
- **Expected outcome:** `createDb(config, appName)` returns a postgres.js `Sql` with `postgres.camel`, `int8` → `number`, `statement_timeout` 10 s, `idle_in_transaction_session_timeout` 30 s and `application_name`. `type Db = ISql` (pool, transaction or reserved connection) and `type DbPool = Sql`. `mapDbErrors(promise, { constraintName: () => AppError })` rethrows unmapped errors. `withTxRetry(fn)` reruns `fn` on `40001`/`40P01`, for up to 3 attempts in total.
- **Verification criteria:** Tests against the dev DB: `select 1::int8` returns a `number`; a snake_case column comes back camelCased; a unique violation on a named constraint becomes the mapped `AppError`, and an unnamed one is rethrown; `withTxRetry` retries a forced serialization failure; `escapeLike('50%_off\\')` escapes all three characters.

#### 1.9 Migration runner
- **Objective:** `db/migrate.ts` as specified in TD §4.1 "Migrations".
- **Files affected:** `apps/api/src/db/migrate.ts`, `apps/api/scripts/db-new.ts`, `apps/api/src/db/migrations/` (empty), `apps/api/package.json` and root `package.json` (`db:migrate`, `db:new`), tests.
- **Dependencies:** 1.8
- **Expected outcome:** The runner takes an advisory lock, keeps `schema_migrations (version, name, checksum, applied_at)`, applies pending files in order (one transaction each, unless the first line is `-- migrate:no-transaction`) and refuses to run if an applied file's checksum changed. `pnpm db:new <name>` creates the next numbered file.
- **Verification criteria:** Tests against a fresh database (TD §8 "Migrations"):
  - two files apply in order and are recorded;
  - a second run applies nothing;
  - editing an applied file makes the run fail with a clear message;
  - two runners started at once apply each file exactly once;
  - a failing file rolls back and leaves no row in `schema_migrations`.

#### 1.10 Migration 0001: sessions
- **Objective:** The first schema migration.
- **Files affected:** `apps/api/src/db/migrations/0001_init.sql`.
- **Dependencies:** 1.9
- **Expected outcome:** `create extension if not exists pg_trgm`; `sessions` from TD §4, with named constraints (`sessions_pk`, …). There is no `users` table (TD v0.6).
- **Verification criteria:** `pnpm db:migrate` on an empty DB succeeds. As `fav_app`, `insert into sessions` works and `drop table sessions` is refused.

#### 1.11 `buildApp`, error handlers, `/healthz`, server entry
- **Objective:** The Fastify app factory and the cross-cutting plugins.
- **Files affected:** `apps/api/src/app.ts`, `apps/api/src/server.ts`, `apps/api/src/plugins/{error-handler.ts,db.ts}`, `apps/api/src/modules/health/routes.ts`, tests.
- **Dependencies:** 1.7, 1.8
- **Expected outcome:**
  - `buildApp(deps)` takes `{ config, db, clock, logger, … }` and registers plugins and modules. The TypeBox type provider is set, Ajv uses `coerceTypes: 'array'`, `removeAdditional: false`, and formats are enabled.
  - `setErrorHandler`: validation errors → `VALIDATION_FAILED` with `[{ path, message }]`; `AppError` → its own code and status; anything else → `INTERNAL` with a generic message and the stack in the log. Every response carries `requestId`.
  - `setNotFoundHandler` → `NOT_FOUND`.
  - An `onRoute` hook throws at startup when a route has no `response` schema (TD §8 "CI").
  - `GET /healthz` returns `200` when the DB answers and `503 UNAVAILABLE` when it doesn't.
  - `server.ts` loads config, builds the app, listens and closes cleanly on `SIGTERM`.
- **Verification criteria:** `app.inject()` tests: unknown route → `404` envelope; a test route that throws `AppError` → its envelope; one that throws `Error` → `500 INTERNAL` with no stack in the body; a body with an unknown field → `400 VALIDATION_FAILED`; registering a route without a response schema fails `buildApp`; `/healthz` returns `503` with a closed DB handle. `pnpm --filter @fav/api dev` starts and `curl /healthz` → `200`.

#### 1.12 Backend test harness
- **Objective:** The test infrastructure from TD §8: one migrated template DB, one cloned DB per test file, an app factory with fakes.
- **Files affected:** `apps/api/test/helpers/{global-setup.ts,test-db.ts,app.ts,fakes.ts,seed.ts}`, `apps/api/package.json` (`test` script with `--test-global-setup`).
- **Dependencies:** 1.10, 1.11
- **Expected outcome:**
  - Global setup creates `fav_test_template` and runs migrations into it, once per run.
  - `createTestDb()` runs `CREATE DATABASE … TEMPLATE fav_test_template` with a unique name and drops it after the file.
  - `buildTestApp(overrides)` returns an app wired to the test DB with a fake `Clock` (and later fake `LlmClient`, `HttpFetcher`, `Notifier`).
  - `seed.ts` has small factories, each added with the table it fills (`createSession` now, later `createDevice`, `createBookmark`).
- **Verification criteria:** Two test files that insert the same unique row both pass when run in parallel. A full `pnpm --filter @fav/api test` run leaves no `fav_test_*` databases behind.

#### 1.13 Auth module
- **Objective:** Password-only web login with a session cookie; no user accounts (TD §3 "auth", §5 "Auth").
- **Files affected:** `apps/api/src/modules/auth/{routes.ts,service.ts,repo.ts}`, `apps/api/src/plugins/auth.ts`, `apps/api/src/config.ts` (`APP_PASSWORD_HASH`), `apps/api/scripts/password-hash.ts`, `.env.example`, `packages/shared/src/schemas/api/auth.ts`, tests.
- **Dependencies:** 1.12
- **Expected outcome:**
  - `POST /v1/auth/login` takes `{ password }`, checks it against `config.APP_PASSWORD_HASH` with `argon2`, creates a session (random 32-byte value; only its sha256 stored), and sets an `httpOnly`, `Secure`, `SameSite=Lax` cookie. Rate-limited with `@fastify/rate-limit`.
  - `POST /v1/auth/logout` deletes the session.
  - `GET /v1/auth/me` returns `204` with a valid session.
  - The auth plugin adds `requireSession` (cookie) as a route option. Device bearer auth is added in 2.3.
  - `pnpm --filter @fav/api password:hash` reads a password without echoing it and prints the argon2 hash to put in `.env`.
- **Verification criteria:** Tests: login success sets the cookie and `/me` works with it; a wrong password → `401 INVALID_CREDENTIALS`; a missing `APP_PASSWORD_HASH` fails `loadConfig`; an expired session → `401 UNAUTHENTICATED`; logout makes the cookie stop working; the DB never contains the raw session value or the plain password; the 11th quick login attempt → `429 RATE_LIMITED` with `Retry-After`.

#### 1.14 CI pipeline
- **Objective:** Run the TD §8 "CI" pipeline on every push.
- **Files affected:** `.github/workflows/ci.yml`.
- **Dependencies:** 1.3, 1.12 (can be added earlier with fewer steps)
- **Expected outcome:** `pnpm install --frozen-lockfile` → `pnpm -r typecheck` → `pnpm -r lint` → `pnpm -r test`, with a PostgreSQL 18 service container initialised like 1.4.
- **Verification criteria:** The workflow passes on `main`. A branch with a deliberate type error, lint error or failing test each turns the run red.

#### 1.15 Web scaffold and typed API client
- **Objective:** The React app skeleton with routing, TanStack Query and the typed client from TD §7 "Web app".
- **Files affected:** `apps/web/{index.html,vite.config.ts,vitest.config.ts}`, `apps/web/src/{main.tsx,router.tsx}`, `apps/web/src/api/{client.ts,api-error.ts,query-client.ts,query-keys.ts}`, `apps/web/src/components/ErrorBoundary.tsx`, `apps/web/test/{setup.ts,msw.ts}`, tests.
- **Dependencies:** 1.6
- **Expected outcome:**
  - Vite dev server proxies `/v1` (including WebSocket upgrades) to the API, so the browser sees one origin.
  - `apiFetch` sends cookies, parses the error envelope into `ApiError { code, status, message, details, requestId }`.
  - Query client: no retry on 4xx, retry with backoff on 5xx and network errors, a global `401` hook.
  - A per-route error boundary shows the `requestId` and a retry button.
- **Verification criteria:** Vitest + MSW tests: a `409` envelope becomes an `ApiError` with the right code and details; a non-JSON `502` becomes an `ApiError` with code `INTERNAL`; a `401` calls the hook; a `400` query is not retried and a `503` is. `pnpm --filter @fav/web dev` renders a page that calls `/healthz` through the proxy.

#### 1.16 Web login and auth guard
- **Objective:** The login screen and protected routes.
- **Files affected:** `apps/web/src/features/auth/{LoginPage.tsx,useMe.ts,RequireAuth.tsx}`, `apps/web/src/router.tsx`, tests.
- **Dependencies:** 1.13, 1.15
- **Expected outcome:** Visiting a protected route without a session redirects to `/login` and back after login. Logout clears the cache and returns to `/login`. The form validates with the shared schema (`Value.Errors`) before sending.
- **Verification criteria:** Feature tests: wrong credentials show the server message; a successful login lands on the originally requested route; a `401` on any later query redirects to `/login`. Manual: log in against the real API with the password whose hash is in `.env`.

**M1 exit check:** From a clean clone: `docker compose up -d db`, `pnpm install`, `pnpm db:migrate`, set `APP_PASSWORD_HASH` in `.env` from `pnpm --filter @fav/api password:hash`, `pnpm dev`, log in through the web app, see an empty authenticated page. CI is green.

---

### M2 — One-way sync

#### 2.1 Migration 0002: devices, sources, bookmarks, placements, sync log
- **Objective:** All tables one-way sync needs, as in TD §4.
- **Files affected:** `apps/api/src/db/migrations/0002_sync.sql`.
- **Dependencies:** 0.1, 1.10
- **Expected outcome:** `devices`, `pairing_codes`, `sources`, `bookmarks` (all columns from TD §4 except `search`, which comes in 3.1; includes `title_updated_at`; `tagging_status` defaults to `pending`; `trash_reason` includes `source_removed`), `placements` (per source, with `external_id` and `metadata`, as in TD §4), `sync_events` and `sync_snapshot_nodes`. All constraints are named; CHECK constraints cover every enum-like column and `status = 'trashed'` ⇔ `trashed_at is not null`; indexes as in TD §4.
- **Verification criteria:** Repo-level test inserts: a duplicate `normalized_url` hits `bookmarks_url_uq`; `status='trashed'` without `trashed_at` hits the CHECK; a `browser` source without `device_id` hits the CHECK; deleting a device cascades to its source and that source's placements.

#### 2.2 Shared schemas: devices, snapshot, events
- **Objective:** TypeBox schemas for the Devices and Sync endpoints in TD §5 (everything except ops).
- **Files affected:** `packages/shared/src/schemas/api/devices.ts`, `packages/shared/src/schemas/sync/{snapshot.ts,events.ts}`, tests.
- **Dependencies:** 1.6
- **Expected outcome:** `Device`, `PairingCodeResponse`, `PairRequest`/`PairResponse`, `RenameDeviceRequest`, `SnapshotRequest` (≤ 2,000 nodes), `SnapshotPartResponse`/`SnapshotDoneResponse`, `SyncEvent` (discriminated by `type`), `EventsRequest` (≤ 500), `EventsResponse`.
- **Verification criteria:** Valid/invalid example per schema; a 2,001-node snapshot and a 501-event batch are rejected; a `created` event without `url` is rejected.

#### 2.3 Devices module and device-token auth
- **Objective:** Pairing, device tokens and device management (TD §3 "devices", §5 "Devices").
- **Files affected:** `apps/api/src/modules/devices/{routes.ts,service.ts,repo.ts}`, `apps/api/src/plugins/auth.ts` (add `requireDevice`), tests.
- **Dependencies:** 1.13, 2.1, 2.2
- **Expected outcome:**
  - `POST /v1/devices/pairing-codes` returns an `ABCD-1234` code (unambiguous alphabet), stored hashed, valid 10 minutes, single use.
  - `POST /v1/devices/pair` (no auth, rate-limited) exchanges it for a 32-byte token, stored as sha256, and creates the device and its browser source in one transaction.
  - `GET`, `PATCH` (rename), `DELETE` (sets `revoked_at`; full cleanup lands in 4.7).
  - `requireDevice` reads `Authorization: Bearer`, sets `request.deviceId`, updates `last_seen_at` (throttled to once a minute), and answers `401 DEVICE_REVOKED` for a revoked device.
  - `pendingOps` in `Device` is `0` until 4.7.
- **Verification criteria:** Tests: pair with a valid code → token works on a device route and one `browser` source exists for the device; the same code again → `400 PAIRING_CODE_INVALID`; an expired code (fake clock + 11 min) → same; a revoked device's token → `401 DEVICE_REVOKED`; a web session can't call a device route and a device token can't call a web route; an unknown device id → `404`; responses never include `tokenHash`.

#### 2.4 Conflict resolver (pure)
- **Objective:** The rules of TD §3.1 as pure functions, so the sync service only executes their decisions.
- **Files affected:** `apps/api/src/modules/sync/conflicts.ts`, `apps/api/src/modules/sync/conflicts.test.ts`.
- **Dependencies:** 1.2
- **Expected outcome:** Functions like `decideEvent(event, bookmarkState) → 'apply' | 'ignore' | 'restore' | …` and `decideTitle(eventOccurredAt, appEditedAt)`, covering rules 1–4 (rule 5 is handled in the extension and ack path).
- **Verification criteria:** Table tests: `changed`/`moved` on a trashed bookmark → ignore; `created` for a trashed URL with `dateAdded > trashed_at` → restore, with `dateAdded <= trashed_at` → ignore; title conflict picks the newer timestamp, ties go to the app.

#### 2.5 Sync events ingest
- **Objective:** `POST /v1/sync/events`: turn browser events into placements and merged bookmarks.
- **Files affected:** `apps/api/src/modules/sync/{routes.ts,service.ts,repo.ts}`, `apps/api/src/modules/bookmarks/service.ts` (upsert-by-normalized-URL entry point), tests.
- **Dependencies:** 1.5, 2.3, 2.4
- **Expected outcome:**
  - The whole batch runs in one transaction under `withTxRetry`. Event ids already in `sync_events` are counted as duplicates and skipped.
  - `created` → normalize the URL, upsert the `bookmark` (first-seen URL and title are kept as canonical), insert the placement.
  - `changed` → update the placement's URL/title; a URL change moves the placement to another bookmark, and the old bookmark goes to the trash if it has no placement left.
  - `moved` → update `parent_external_id` / `folder_path`.
  - `removed` → delete the placement; with no placement left in any source, trash the bookmark with `source_removed` (rule 3).
  - Rules 1 and 2 via the resolver. Events with an invalid URL (`javascript:`, …) are accepted and ignored.
- **Verification criteria:** Integration tests via `app.inject()`:
  - **Scenario 7:** the same batch twice → second response is all `duplicates`, DB unchanged.
  - **Scenario 5:** removing the only placement → bookmark `trashed`, `trash_reason = source_removed`.
  - Two `created` events for `http://www.x.com/a/?utm_source=1` and `https://x.com/a` → one bookmark, two placements.

#### 2.6 Snapshot ingest and reconcile
- **Objective:** `POST /v1/sync/snapshot`: multi-part full snapshot, reconciled against the device's placements on the last part.
- **Files affected:** `apps/api/src/modules/sync/{routes.ts,service.ts,repo.ts,snapshot.ts}`, tests.
- **Dependencies:** 2.5
- **Expected outcome:** Parts are staged in `sync_snapshot_nodes` per `(device_id, snapshot_id)`; parts before the last return `202 { received }`. The last part runs one transaction that diffs staged nodes against current placements: new nodes are created, changed ones updated, missing ones removed (with rule 3), and the counts are returned. Bulk inserts are batched under the 65,535-parameter limit. `appFolderNodeId` is saved on the device. The last part deletes its staging rows; a new snapshot from the same device deletes that device's older staging rows, and the daily prune (6.6) catches the rest.
- **Verification criteria:**
  - **Scenario 1:** two devices snapshot overlapping bookmarks → shared URLs are one bookmark with two `sourceIds`.
  - A second snapshot with one node removed and one retitled → `{ created: 0, updated: 1, removed: 1 }`.
  - A 5,000-node snapshot in 3 parts succeeds within the 10 s statement timeout.
  - Sending the last part twice doesn't double-apply.

#### 2.7 Web devices page
- **Objective:** Pair and manage browsers from the web app.
- **Files affected:** `apps/web/src/features/devices/{DevicesPage.tsx,PairingCodeDialog.tsx,api.ts}`, `apps/web/src/router.tsx`, tests.
- **Dependencies:** 1.16, 2.3
- **Expected outcome:** A "Connect a browser" button shows the code with an expiry countdown; a device list with browser, last seen and pending ops; inline rename; revoke with confirmation.
- **Verification criteria:** Feature tests with MSW: code is shown and the countdown reaches "expired"; rename updates the row; revoke removes it from the active list.

#### 2.8 Extension scaffold and `chrome.*` fakes
- **Objective:** WXT project with the MV3 manifest and an in-memory fake of the Chrome APIs it uses (TD §8 "Extension").
- **Files affected:** `apps/extension/{wxt.config.ts,vitest.config.ts}`, `apps/extension/src/background.ts`, `apps/extension/src/popup/index.html`, `apps/extension/test/fake-chrome/{bookmarks.ts,storage.ts,alarms.ts,index.ts}`, tests for the fake.
- **Dependencies:** 1.2, 1.3
- **Expected outcome:** Manifest permissions: `bookmarks`, `storage`, `alarms` (and `unlimitedStorage` since 2.11); `host_permissions` only for the API origin (`WXT_API_ORIGIN`, set at build time). No content scripts. The fake `chrome.bookmarks` keeps a tree and fires `onCreated`/`onChanged`/`onMoved`/`onRemoved`/`onImportEnded` with Chrome's payload shapes.
- **Verification criteria:** `pnpm --filter @fav/extension build` produces a loadable unpacked extension (manual: load it in Chrome, no errors on `chrome://extensions`). Fake tests: `remove` on a folder fires one `onRemoved` for the folder (like Chrome), `move` fires `onMoved` with old and new parent.

#### 2.9 Extension storage and API client
- **Objective:** Typed wrappers over `chrome.storage.local` and a typed client for the sync API.
- **Files affected:** `apps/extension/src/storage/{token.ts,cursor.ts,outbox.ts,index.ts}`, `apps/extension/src/api/client.ts`, tests.
- **Dependencies:** 2.2, 2.8
- **Expected outcome:** Get/set/clear for token, device id, op cursor and outbox (validated on read with `TypeCompiler`). The client adds the bearer token, parses the error envelope, and on `DEVICE_REVOKED` clears the token and emits a "revoked" state.
- **Verification criteria:** Tests: storage values survive a simulated service-worker restart (new module instance, same fake storage); a corrupt stored value is reset, not thrown; a `401 DEVICE_REVOKED` response clears the token.

#### 2.10 Extension pairing popup
- **Objective:** Pair the browser by typing the code from the web app.
- **Files affected:** `apps/extension/src/popup/{main.ts,Popup.ts}` (or a small framework-free UI), `apps/extension/src/background.ts` (pair message handler), tests.
- **Dependencies:** 2.3, 2.9
- **Expected outcome:** States: not paired (code input + device name, defaulting to the detected browser), pairing, paired (status, last sync, unpair), revoked (re-pair prompt). On success the token is stored and an initial snapshot is triggered.
- **Verification criteria:** Tests with a mocked API: a valid code stores the token and requests a snapshot; an invalid code shows `PAIRING_CODE_INVALID`'s message. Manual: pair a real Chrome against the dev API and see the device on the web Devices page.

#### 2.11 Extension snapshot builder and uploader
- **Objective:** Walk `chrome.bookmarks.getTree()`, build nodes with folder paths, upload in parts.
- **Files affected:** `apps/extension/src/sync/snapshot.ts`, `apps/extension/src/background.ts` (triggers), tests.
- **Dependencies:** 2.6, 2.9
- **Expected outcome:** Only URL nodes are sent, with `folderPath` as the folder names from the root. Parts of ≤ 2,000 nodes share one `snapshotId` and come from one read of the tree, so `totalParts` never changes within a snapshot (the server can't tell a lowered total from bookmarks that are gone). Triggers: after pairing, a daily `chrome.alarms` alarm, and `onImportEnded`. While a snapshot runs, incremental events are paused (stay in the outbox), and so are ops once they exist (4.9): the server takes the snapshot as the whole truth, so it would remove anything newer. `SNAPSHOT_INCOMPLETE` starts a new snapshot. Every node is first fitted to the shared schema's limits, since one oversized value gets its whole part refused: bookmarks with a URL over 4,096 characters are left out, longer titles and folder names are cut, and dates outside years 1–9999 are clamped.
- **Verification criteria:** Tests on the fake tree: nested folders give the right `folderPath`; 4,500 nodes → 3 parts with one `snapshotId`; a bookmark with a 5,000-character URL is left out and the rest is sent; a failed part retries from that part on the next alarm.

#### 2.12 Extension event collector and outbox
- **Objective:** Turn bookmark events into sync events, persist them and flush them.
- **Files affected:** `apps/extension/src/sync/{event-collector.ts,outbox.ts}`, `apps/extension/src/background.ts`, tests.
- **Dependencies:** 2.5, 2.9
- **Expected outcome:** Each Chrome event becomes a `SyncEvent` with a fresh `eventId` and `occurredAt`, written to the outbox before anything is sent. Removing a folder becomes one `removed` event per URL inside it (from the `removeInfo.node` subtree); moving or renaming a folder becomes one `moved` event per URL with the new `folderPath`. (Chrome's undo of a folder removal reports every bookmark in it, so a new folder itself sends nothing.) A new title or URL also sends where the bookmark is, so that the server can add one whose URL couldn't be synced until then. After a failed flush, new events wait for the alarm. A batch refused with `VALIDATION_FAILED` would be refused forever, so it's dropped and a snapshot replaces it. The outbox flushes in batches of ≤ 500 right away and on each alarm, and drops events only after a `2xx`. Events are fitted to the schema's limits the same way as snapshot nodes (2.11), and absent fields are left out, never `null`. If an event can't be stored (a full storage), it asks for a snapshot instead of trying again, which would store it out of order.
- **Verification criteria:** Tests: removing a folder with 3 bookmarks → 3 `removed` events; a flush that fails keeps the events, and they're sent once on the next alarm; events survive a simulated service-worker restart; batches never exceed 500.

#### 2.13 Source registry
- **Objective:** The strategy seam for sources (TD §3.2), with the `browser` definition.
- **Files affected:** `packages/shared/src/schemas/sources/kinds.ts` (`SourceKind`, only `browser` for now), `apps/api/src/modules/sources/{registry.ts,browser.ts}`, tests.
- **Dependencies:** 2.1, 2.2
- **Expected outcome:** `SourceDefinition` and `sourceDefinitions` as in TD §3.2. The `browser` definition allows every write and runs link-check. Helpers for the core: `canWrite(kind, action)` and `ownerOfUrl(normalizedKey)`.
- **Verification criteria:** Unit tests: `canWrite('browser', 'remove')` is true; `ownerOfUrl` returns nothing for an ordinary URL. A `@ts-expect-error` test shows a kind without a definition doesn't compile.

**M2 exit check:** Pair Chrome and Brave (or two Chrome profiles) to the dev API. Bookmarks from both appear in `bookmarks`/`placements` (checked with `psql`), duplicates merged. Adding, renaming, moving and deleting a bookmark in a browser shows up in the DB within a minute.

---

### M3 — Find

#### 3.1 Migration 0003: search column and indexes
- **Objective:** The search infrastructure on `bookmarks` (TD §4).
- **Files affected:** `apps/api/src/db/migrations/0003_search.sql`.
- **Dependencies:** 2.1
- **Expected outcome:** `search tsvector` column maintained by a trigger function (title weighted `A`, domain `B`; the excerpt is added in 5.3), back-filled for existing rows; GIN indexes on `search`, `title gin_trgm_ops`, `normalized_url gin_trgm_ops`.
- **Verification criteria:** After the migration, updating a bookmark's title updates `search`; `explain` on a `title % 'x'` query uses the trigram index (on a seeded table large enough that the planner picks it).

#### 3.2 Shared schemas: bookmarks and folders
- **Objective:** `BookmarkSummary`, `BookmarkDetail`, list query and folder tree schemas from TD §5.
- **Files affected:** `packages/shared/src/schemas/api/bookmarks.ts`, `packages/shared/src/schemas/api/folders.ts`, tests.
- **Dependencies:** 2.2
- **Expected outcome:** All fields from TD §5, with optional ones optional so later milestones (content, health, tags) fill them in without breaking changes. `BookmarkListQuery` with `q, tag[], domain, sourceId, folder, status, flag, sort, cursor, limit`. `FolderNode` is recursive.
- **Verification criteria:** Valid/invalid examples; `sort=foo` is rejected; `tag` given once still parses as an array (coercion).

#### 3.3 Bookmark search repo
- **Objective:** The search query with filters, ranking and cursor pagination (TD §4.1 rule 3, §5 "Search").
- **Files affected:** `apps/api/src/modules/bookmarks/search-repo.ts`, `apps/api/src/modules/bookmarks/cursor.ts`, `apps/api/src/db/migrations/0004_search_accents.sql`, tests.
- **Dependencies:** 3.1, 3.2
- **Expected outcome:** One `search(filters, page)` built from fragments. Every word of `q` must match: `search_title %> word OR normalized_url %> word OR search @@ plainto_tsquery(word)`. Compared as a whole (`title % q`), a misspelt word is lost in a long title. Ranks by a weighted sum of `word_similarity()`, `ts_rank()` and `similarity()`. Filters: domain, source (via placements), folder path prefix, status. Sorts from a fixed map. Opaque cursor encodes the sort key + id. `limit + 1` to compute `nextCursor`.
- **Verification criteria:** Repo tests on seeded rows: a typo (`kubernets`) finds "Kubernetes"; a word in the domain matches; every filter narrows correctly and filters combine; paging through 120 rows with `limit=50` returns each row exactly once, for every sort; `q` containing `%`, `'` and `&` doesn't error.

#### 3.4 Bookmark read routes and folder tree
- **Objective:** `GET /v1/bookmarks`, `GET /v1/bookmarks/:id`, `GET /v1/folders`.
- **Files affected:** `apps/api/src/modules/bookmarks/{routes.ts,service.ts}`, `apps/api/src/modules/bookmarks/folders.ts`, tests.
- **Dependencies:** 3.3
- **Expected outcome:** The service maps rows to `BookmarkSummary` / `BookmarkDetail` (with `sourceIds` and `placements`). The folder tree is built per browser source from placements' `folder_path`.
- **Verification criteria:** Integration tests: list returns the schema shape; detail of an unknown id → `404`; `limit=500` → `400`; the folder tree for a seeded browser source matches the expected nesting.

#### 3.5 Web app shell and search list
- **Objective:** The main screen: layout, navigation and fast search (spec's main use case).
- **Files affected:** `apps/web/src/features/search/{SearchPage.tsx,SearchBox.tsx,BookmarkList.tsx,useBookmarks.ts}`, `apps/web/src/components/{AppShell.tsx,…}`, `apps/web/src/router.tsx`, tests.
- **Dependencies:** 1.16, 3.4
- **Expected outcome:** App shell with nav (Search, Cards, Graph, Cleanup, Trash, Tags, Devices; unbuilt ones hidden). Search input debounced ~150 ms, URL query string holds the search state, infinite scroll with `nextCursor`, rows with favicon placeholder, title, domain and sources. Empty and no-results states. Keyboard: `/` focuses search, arrows move, `Enter` opens the URL.
- **Verification criteria:** Feature tests: typing fires one request after the debounce; the empty state shows with no bookmarks; scrolling loads page 2; reloading with `?q=react` restores the search.

#### 3.6 Web filters and folder tree
- **Objective:** Filter by domain, source, folder and status.
- **Files affected:** `apps/web/src/features/search/{Filters.tsx,FolderTree.tsx}`, tests.
- **Dependencies:** 3.5
- **Expected outcome:** A sidebar folder tree per browser (from `GET /v1/folders`); clicking a folder filters the list. Domain and source filters as chips. All filters live in the URL.
- **Verification criteria:** Feature tests: selecting a folder sends `folder=` and highlights the node; clearing filters resets the URL; filters combine with `q`.

#### 3.7 Web bookmark detail panel
- **Objective:** A side panel with everything known about a bookmark.
- **Files affected:** `apps/web/src/features/bookmark/{BookmarkPanel.tsx,useBookmark.ts}`, tests.
- **Dependencies:** 3.5
- **Expected outcome:** Opens from a list row (URL param `?id=`). Shows URL, title, domain, created date and placements (each source, with the folder path for browsers). Later milestones add actions (delete, tags, low value, health) to this panel.
- **Verification criteria:** Feature tests: opening a row shows its placements; a `404` shows "not found" instead of crashing; closing the panel removes `id` from the URL.

**M3 exit check:** With real synced bookmarks, find a bookmark by a misspelt word from its title in under a few seconds; filter by a browser folder; open its detail and its URL.

---

### M4 — Two-way sync

#### 4.1 Migration 0005: `sync_ops`, `ws_tickets`
- **Objective:** The per-device op queue and WebSocket ticket tables (TD §4).
- **Files affected:** `apps/api/src/db/migrations/0005_sync_ops.sql`.
- **Dependencies:** 2.1
- **Expected outcome:** `sync_ops` with CHECKs on `type`/`status`, the partial index `(device_id, id) where status = 'pending'`, and `app_role` usage on its sequence. `ws_tickets` as in TD §4.
- **Verification criteria:** Migration applies; an op with `type = 'move'` hits the CHECK; deleting the device cascades to its ops.

#### 4.2 Shared schemas: ops, acks, WebSocket
- **Objective:** The `Op` union, ack request, ops response, ws-ticket response and all WebSocket messages (TD §5 "Sync", "Realtime").
- **Files affected:** `packages/shared/src/schemas/sync/ops.ts`, `packages/shared/src/schemas/ws/messages.ts`, `packages/shared/src/schemas/api/realtime.ts`, tests.
- **Dependencies:** 2.2
- **Expected outcome:** Discriminated unions on `type` for `Op`, client messages (`ping`) and server messages (`ops_available`, `bookmarks_changed`, `tagging_progress`, `devices_changed`).
- **Verification criteria:** Valid/invalid example per variant; a `remove` op without `nodeId` is rejected; an unknown message `type` is rejected.

#### 4.3 Op queue service, pull and ack routes
- **Objective:** Writing ops from app changes and delivering them to devices (TD §3.1 "Backend → browser").
- **Files affected:** `apps/api/src/modules/sync/{ops-service.ts,ops-repo.ts,routes.ts}`, tests.
- **Dependencies:** 2.5, 4.1, 4.2
- **Expected outcome:**
  - `enqueueRemoveOps(tx, bookmarkIds)` → one `remove` per placement on each non-revoked device.
  - `enqueueCreateOps(tx, { id, url, title }, { parentNodeIdByDevice? })` → one `create` per non-revoked device.
  - `enqueueUpdateOps(tx, bookmarkId, title)` → one `update` per placement.
  - Ops only go to placements whose source allows the action (`canWrite`, 2.13), so read-only sources never get any.
  - `GET /v1/sync/ops?after=&limit=` returns the device's pending ops after the cursor, with `hasMore`.
  - `POST /v1/sync/ops/ack` sets status and `acked_at`, only for the device's own ops (others are ignored and logged). An `applied` `create` ack with `nodeId` creates the placement right away. If the bookmark was deleted meanwhile, the new node gets a `remove` op. An acked `remove` or `update` updates the placement too.
- **Verification criteria:** Tests: ops are returned in `id` order and the cursor pages correctly; device A can't ack device B's op (B's op stays pending); acking the same result twice is a no-op; an applied `create` ack creates exactly one placement.

#### 4.4 Trash, restore, bulk delete, empty trash
- **Objective:** Deleting from the app removes the bookmark from every browser, with undo (spec "Delete semantics", "Deletion flow").
- **Files affected:** `apps/api/src/modules/bookmarks/{routes.ts,service.ts,repo.ts}`, tests.
- **Dependencies:** 3.4, 4.3
- **Expected outcome:**
  - `DELETE /v1/bookmarks/:id` and `POST /v1/bookmarks/bulk-delete` (≤ 500) trash the bookmarks (`trash_reason = user`) and enqueue `remove` ops in the same transaction.
  - `POST /v1/bookmarks/:id/restore` sets it active and enqueues `create` ops: into the placement's original folder (`parentNodeId`) when known, otherwise the app folder (TD §3.1, §10.8).
  - `DELETE /v1/trash` hard-deletes all trashed bookmarks.
  - `GET /v1/bookmarks?status=trashed` lists the trash.
- **Verification criteria:**
  - **Scenario 2:** delete in the app → one `remove` op per placement on every device; replaying the acks is idempotent.
  - Bulk delete of 3 ids where one is already trashed → `{ trashed: 2 }`.
  - Restore → `create` ops whose `parentNodeId` matches the old placement; restore of an active bookmark → no ops.
  - A failure while enqueuing ops rolls back the trash (fault injected through a fake).

#### 4.5 Create bookmark and edit title from the web app
- **Objective:** `POST /v1/bookmarks` and `PATCH /v1/bookmarks/:id` (title only here).
- **Files affected:** `apps/api/src/modules/bookmarks/{routes.ts,service.ts,repo.ts}`, tests.
- **Dependencies:** 3.4, 4.3
- **Expected outcome:** Create normalizes the URL, refuses non-http(s) with `422 INVALID_URL`, returns `409 BOOKMARK_EXISTS { existingId, status }` on a duplicate, and enqueues `create` ops into each device's app folder. Title edit updates the bookmark, sets `title_updated_at` (used by rule 4) and enqueues `update` ops. The `tags` field is accepted but ignored until 7.8.
- **Verification criteria:** Tests: creating with a tracking-param variant of an existing URL → `409` with the existing id; `ftp://x` → `422 INVALID_URL`; create with two paired devices → two `create` ops with no `parentNodeId`; title edit → one `update` op per placement.

#### 4.6 Echo guard and conflict-rule wiring
- **Objective:** Close the loop between ops and browser events (TD §3.1 "Echo guard", rules 1, 2, 4, 5).
- **Files affected:** `apps/api/src/modules/sync/service.ts`, `apps/api/test/sync-scenarios/*.test.ts`, `apps/api/test/helpers/sim-device.ts`.
- **Dependencies:** 4.4, 4.5
- **Expected outcome:** A `created` event with `originOpId` attaches the placement to that op's bookmark (and is idempotent with the ack in 4.3). It never restores a trashed bookmark: if the app deleted it meanwhile, the new placement gets a `remove` op. So does an older copy that rule 2 leaves in the trash, whether it arrives by event or by snapshot; otherwise it would stay in the browser and come back once the trash is purged. A `changed` title event vs. an app title edit picks the newer one (`occurredAt` vs. `title_updated_at`); if the browser wins, `update` ops go to the other devices. A simulated-device helper drives the real endpoints for multi-device stories.
- **Verification criteria:** Scenario tests from TD §8:
  - **3:** browser offline, app deletes, browser edits the title, browser reconnects → the bookmark stays trashed and the `remove` op is still delivered.
  - **4:** browser re-adds a trashed URL → bookmark restored.
  - **6:** `create` op then `onCreated` with `originOpId` → no duplicate bookmark, one placement.
  - **9:** two devices on one Chrome profile; one applies `remove`, the other reports `removed` and then acks its own `remove` as `skipped` → no errors.

#### 4.7 Device revoke cleanup and pending-op counts
- **Objective:** Finish revoke semantics (TD §3.1, §10.4) and fill `Device.pendingOps`.
- **Files affected:** `apps/api/src/modules/devices/{service.ts,repo.ts}`, `apps/api/src/modules/sync/ops-service.ts`, tests.
- **Dependencies:** 2.3, 4.3
- **Expected outcome:** Revoking takes `lockBookmarkWrites`, so it can't interleave with a batch being applied. Revoke, in one transaction: sets `revoked_at`, deletes the device's browser source with its placements, and its pending ops. Bookmarks left with no placement stay active (unlike rule 3, revoking isn't a delete). `GET /v1/devices` returns real `pendingOps` and failed-op counts.
- **Verification criteria:** **Scenario 8:** revoke mid-sync → the next call returns `401 DEVICE_REVOKED`; its placements and ops are gone; its bookmarks are still `active`.

#### 4.8 Realtime hub
- **Objective:** WebSocket push for devices and web sessions (TD §3 "realtime", §5 "Realtime").
- **Files affected:** `apps/api/src/modules/realtime/{routes.ts,hub.ts,notifier.ts,tickets.ts}`, `apps/api/src/plugins/realtime.ts`, calls to `notifier.notify(tx, …)` in the sync, bookmarks and devices services, tests.
- **Dependencies:** 4.2, 4.3
- **Expected outcome:**
  - `POST /v1/ws-ticket` (web or device auth) → a single-use ticket valid 30 s, stored hashed in `ws_tickets`. Redeeming sets `used_at` atomically (`update … where used_at is null and expires_at > now() returning …`).
  - `GET /v1/ws?ticket=` upgrades, binds the socket to its web session or device, answers `ping`, closes on invalid messages.
  - `Notifier.notify(tx, event)` runs `pg_notify('fav_events', …)` inside the writing transaction. The hub `listen`s and forwards `ops_available` to the target devices and `bookmarks_changed` / `devices_changed` to the web sockets.
- **Verification criteria:** Tests with a real socket: a used or expired ticket is refused; two concurrent redeems of one ticket let only one through; deleting a bookmark sends `ops_available` to each device and `bookmarks_changed` to the web socket; a rolled-back transaction sends nothing; a device with no new ops gets no `ops_available`.

#### 4.9 Extension op applier
- **Objective:** Apply ops to the browser and ack them (TD §3.1, §7 "Extension").
- **Files affected:** `apps/extension/src/sync/{op-applier.ts,app-folder.ts,echo-guard.ts,pull.ts}`, `apps/extension/src/sync/event-collector.ts`, tests.
- **Dependencies:** 2.12, 4.3
- **Expected outcome:**
  - Ensures the app folder (`Other bookmarks/fav-visualizer`) exists, recreating it if the user deleted it, and reports its id.
  - Pulls ops after the stored cursor, validates each with `Value.Check` (Manifest V3 doesn't allow `TypeCompiler`'s generated code; an invalid op is acked `failed`, never applied), applies them in order, acks in batches, advances the cursor only after a successful ack.
  - `create` → into `parentNodeId` if it still exists, else the app folder; `remove` of a missing node → `skipped`; `update` → `chrome.bookmarks.update`.
  - The echo guard tags the `onCreated` event caused by a `create` op with `originOpId`, and drops the `onRemoved`/`onChanged` events caused by its own `remove`/`update` ops.
- **Verification criteria:** Tests on the fake Chrome API (TD §8 "Extension"): create into the app folder; remove of a missing node → `skipped`; update; echo guard tagging; cursor doesn't advance if the ack fails; a malformed op is acked `failed` and the next op still applies.

#### 4.10 Extension live connection and alarm fallback
- **Objective:** Pull ops right away when nudged, and every minute regardless.
- **Files affected:** `apps/extension/src/api/ws.ts`, `apps/extension/src/background.ts`, tests.
- **Dependencies:** 4.8, 4.9
- **Expected outcome:** Gets a ticket, opens the WebSocket, pings every 20 s, triggers a pull on `ops_available`, reconnects with backoff. A 1-minute `chrome.alarms` alarm flushes the outbox and pulls ops even when the socket is down. `DEVICE_REVOKED` stops everything and shows the re-pair state.
- **Verification criteria:** Tests: an `ops_available` message triggers exactly one pull even if three arrive at once; a socket drop doesn't stop the alarm pull; a revoked response stops both. Manual: delete a bookmark in the web app and watch it disappear from Chrome within a couple of seconds.

#### 4.11 Web realtime listener
- **Objective:** Keep the web app's data fresh from WebSocket messages (TD §7 "Web app").
- **Files affected:** `apps/web/src/api/ws-listener.ts`, `apps/web/src/components/LiveBanner.tsx`, `packages/shared/src/live-socket.ts` (moved out of the extension's `ws.ts`), tests.
- **Dependencies:** 3.5, 4.8
- **Expected outcome:** One socket per tab. `bookmarks_changed` invalidates bookmark lists and the affected details; `devices_changed` invalidates devices. On disconnect a banner says live updates are paused; it reconnects with backoff and refetches active queries.
- **Verification criteria:** Tests with a mock socket: a `bookmarks_changed` message invalidates the right query keys; a disconnect shows the banner and a reconnect hides it and refetches.

#### 4.12 Web delete, trash and restore UI
- **Objective:** Delete bookmarks and undo from the trash.
- **Files affected:** `apps/web/src/features/search/BulkActions.tsx`, `apps/web/src/features/trash/TrashPage.tsx`, `apps/web/src/features/bookmark/BookmarkPanel.tsx`, tests.
- **Dependencies:** 3.7, 4.4
- **Expected outcome:** Multi-select in the list with bulk delete; delete in the detail panel; an "Undo" toast after delete that calls restore; a Trash page with restore and "Empty trash" (confirmed).
- **Verification criteria:** Feature tests: bulk delete of 3 rows sends one request and removes them from the list; "Undo" restores; the trash shows trashed items and restore moves one back.

#### 4.13 Web add-bookmark and title-edit UI
- **Objective:** Create a bookmark and edit titles from the web app.
- **Files affected:** `apps/web/src/features/bookmark/{AddBookmarkDialog.tsx,TitleEditor.tsx}`, tests.
- **Dependencies:** 3.7, 4.5
- **Expected outcome:** An "Add" dialog (URL + optional title) with client-side schema validation; `BOOKMARK_EXISTS` offers "Open existing"; inline title edit in the detail panel.
- **Verification criteria:** Feature tests: an invalid URL is caught before sending; a `409` shows "Open existing" and opening it shows the existing id's panel; a title edit updates the list row.

**M4 exit check:** With two browsers paired: delete a bookmark in the web app and see it gone from both; undo and see it come back in its original folder; add one in the web app and see it in `fav-visualizer` in both; edit a title in one browser and see it everywhere.

---

### M5 — Content and cards

#### 5.1 `safe-fetch` with SSRF guard
- **Objective:** The only outbound HTTP path for page content and link checks (TD §7 "Outbound HTTP").
- **Files affected:** `apps/api/src/lib/safe-fetch.ts`, `apps/api/src/lib/http-fetcher.ts` (`HttpFetcher` interface), `apps/api/test/helpers/test-http-server.ts`, tests.
- **Dependencies:** 1.7
- **Expected outcome:** `undici` with a 10 s total timeout, manual redirects (≤ 5), a 2 MB body cap, a browser-like `User-Agent`, and DNS resolution before each hop refusing loopback, private, link-local, CGNAT and metadata addresses (IPv4 and IPv6, including IPv4-mapped). It returns a result object (status, final URL, redirect chain, headers, body or typed error) and never throws for network failures.
- **Verification criteria:** Tests against a local `node:http` server (TD §8 "Fetcher"): 5 redirects followed, 6th refused; a 3 MB body truncated/refused; a slow response times out; `http://127.0.0.1`, `http://[::1]`, `http://169.254.169.254` and a redirect to a private IP are all refused. (The private-IP check is bypassed for the test server through an explicit test-only allowlist, not by turning the guard off.)

#### 5.2 Jobs plugin and worker entry
- **Objective:** pg-boss setup, the transactional enqueue adapter and the worker process (TD §3 "jobs", §4.1 "pg-boss").
- **Files affected:** `apps/api/src/plugins/jobs.ts`, `apps/api/src/worker.ts`, `apps/api/src/db/boss-adapter.ts`, `apps/api/src/jobs/{queues.ts,registry.ts}`, root `dev` script (runs API + worker), tests.
- **Dependencies:** 1.12
- **Expected outcome:** One place that defines queues, retry policies (transient: 5 retries with exponential backoff), dead-letter queues and cron schedules. `enqueue(tx, queue, data)` uses the adapter so the job commits with the data write. `worker.ts` loads config, starts pg-boss, registers handlers and shuts down gracefully.
- **Verification criteria:** Tests: a job enqueued in a transaction that rolls back is never seen; one that commits is; a handler failing with a transient error is retried, a permanent one isn't. One light test that a cron schedule is registered (TD §8 "Jobs").

#### 5.3 Migration 0006: `page_content`, search trigger update
- **Objective:** Content storage and full-text search over the excerpt.
- **Files affected:** `apps/api/src/db/migrations/0006_page_content.sql`.
- **Dependencies:** 3.1
- **Expected outcome:** `page_content` from TD §4, including `origin`. The search trigger function now adds the excerpt (weight `C`), and a trigger on `page_content` insert/update refreshes the bookmark's `search`.
- **Verification criteria:** Inserting `page_content` for a bookmark makes it match a word that's only in the excerpt.

#### 5.4 HTML extraction (pure)
- **Objective:** Turn fetched HTML into the fields `page_content` stores.
- **Files affected:** `apps/api/src/modules/content/extract.ts`, `apps/api/test/fixtures/pages/*.html`, tests.
- **Dependencies:** 1.2
- **Expected outcome:** `extract(html, finalUrl)` → `{ title, description, siteName, faviconUrl, imageUrl, excerpt (≤ 8,000 chars), blocked }` using `linkedom` + `@mozilla/readability`, with OG and Twitter tags as fallbacks and relative URLs resolved against `finalUrl`. `blocked` is detected heuristically (login walls, Cloudflare challenge pages, paywall markers). `contentHash` is a sha256 of the excerpt.
- **Verification criteria:** Fixture tests: an article page, a page with only OG tags, a Cloudflare challenge page (→ `blocked`), a page with a relative favicon, a huge page (excerpt capped).

#### 5.5 `content.fetch` job, enqueue and backfill
- **Objective:** Fetch content for every bookmark and keep it stored (TD §3 "content").
- **Files affected:** `apps/api/src/modules/content/{jobs.ts,service.ts,repo.ts}`, `apps/api/src/modules/bookmarks/service.ts` and `apps/api/src/modules/sync/service.ts` (enqueue on new bookmark), `apps/api/scripts/content-backfill.ts`, tests.
- **Dependencies:** 2.5, 4.5, 5.1, 5.2, 5.3, 5.4
- **Expected outcome:** New bookmarks (sync or web app) enqueue `content.fetch` in the same transaction. The job fetches via `HttpFetcher`, extracts, upserts `page_content`, and on a blocked or failed fetch stores the fallback (title + URL + folder path) with `blocked`/`fetch_error`. Rows with `origin = 'source'` (content sent by the source, like X post text) are never fetched or overwritten. A backfill script enqueues bookmarks with no `page_content`, rate-limited per host.
- **Verification criteria:** Job tests with a fake fetcher: success stores all fields; a blocked page stores the fallback with `blocked = true`; a DNS failure records `fetch_error` and doesn't throw; running the job twice gives the same row; a row with `origin = 'source'` is left untouched.

#### 5.6 Content in API responses
- **Objective:** Fill `faviconUrl`, `imageUrl`, `description` in summaries and `content` in details.
- **Files affected:** `apps/api/src/modules/bookmarks/{repo.ts,service.ts}`, tests.
- **Dependencies:** 3.4, 5.5
- **Expected outcome:** List and detail queries join `page_content`; the detail adds `{ fetchedAt, excerpt, blocked, fetchError? }`.
- **Verification criteria:** Route tests: a bookmark with content returns the fields; one without content omits them and still validates against the response schema.

#### 5.7 Web cards view
- **Objective:** The visual grid from the spec's visualization goals.
- **Files affected:** `apps/web/src/features/cards/{CardsPage.tsx,BookmarkCard.tsx}`, `apps/web/src/router.tsx`, tests.
- **Dependencies:** 3.5, 5.6
- **Expected outcome:** A responsive grid with favicon, title, domain and preview image (or a generated placeholder), sharing search state and filters with the list view, lazy-loaded images, infinite scroll. Favicons and images are loaded with `referrerpolicy="no-referrer"`.
- **Verification criteria:** Feature tests: switching list ↔ cards keeps `q` and filters; a card without `imageUrl` shows the placeholder; a broken image falls back to the placeholder.

**M5 exit check:** After the backfill, the cards view shows previews for most bookmarks, and searching for a word that's only in a page's text finds it.

---

### M6 — Cleanup

#### 6.1 Migration 0007: `link_health`, `link_checks`
- **Objective:** Link-check state and history tables (TD §4).
- **Files affected:** `apps/api/src/db/migrations/0007_link_health.sql`.
- **Dependencies:** 2.1
- **Expected outcome:** Both tables with CHECKs on `last_outcome` and `flagged_reason`, and the two indexes from TD §4. Existing bookmarks get a `link_health` row with `next_check_at` spread over the next 7 days.
- **Verification criteria:** Migration applies on a DB with bookmarks; every bookmark has a row; `next_check_at` values span about 7 days.

#### 6.2 Link-check classifier and flag rule (pure)
- **Objective:** The outcome classification and the "3 failures over ≥ 14 days" rule (TD §3 "linkcheck", §10.5).
- **Files affected:** `apps/api/src/modules/linkcheck/{classify.ts,flag-rule.ts,parked-domains.ts}`, tests.
- **Dependencies:** 1.5
- **Expected outcome:** `classify(originalUrl, fetchResult)` → `ok | http_error | dns_error | timeout | offsite_redirect | homepage_redirect | parked`. Offsite = a different registrable domain after redirects; homepage = a deep URL redirected to `/`. Parked = final host in a known parking-provider list or parked-page markers. `applyOutcome(state, outcome, now)` → new `consecutive_failures`, `failing_since`, `flagged_at`/`flagged_reason`; an `ok` resets everything.
- **Verification criteria:** Table tests: `404`, `410`, `503` → `http_error`; `http→https` same host → `ok`; `example.com/post/1 → example.com/` → `homepage_redirect`; `→ sedoparking.com` → `parked`. Flag rule: 3 failures over 13 days → not flagged; 3 over 14 days → flagged; 2 failures then `ok` → reset.

#### 6.3 Link-check scheduling, job and "check now"
- **Objective:** Check every bookmark about weekly, spread out and rate-limited (spec "Link check cadence").
- **Files affected:** `apps/api/src/modules/linkcheck/{service.ts,repo.ts,jobs.ts,routes.ts}`, `apps/api/src/modules/sync/service.ts` and `bookmarks/service.ts` (create `link_health` for new bookmarks), `apps/api/src/jobs/queues.ts`, tests.
- **Dependencies:** 5.1, 5.2, 6.1, 6.2
- **Expected outcome:** A cron every 10 min selects due, active bookmarks, skipping URLs owned by a source with `linkCheck: false` (`ownerOfUrl`, 2.13), and enqueues `linkcheck.check` with a per-host singleton/throttle. The job fetches (HEAD, falling back to GET), classifies, applies the flag rule, writes a `link_checks` row and sets `next_check_at = now + 7 days`. `POST /v1/bookmarks/check` enqueues the given ids right away. Outcome changes reset `dismissed_at` when the flag reason changes.
- **Verification criteria:** Tests: the due scan picks only due, active bookmarks; three failing runs with the fake clock advanced 7 days each → flagged `dead`; `check now` enqueues regardless of `next_check_at`; two bookmarks on one host aren't checked concurrently; a URL owned by a source with `linkCheck: false` is never scheduled (tested with a stub definition).

#### 6.4 Low-value flag
- **Objective:** The manual "no longer interested" flag (spec "Dead / low-value detection").
- **Files affected:** `apps/api/src/modules/bookmarks/{routes.ts,service.ts,repo.ts}`, tests.
- **Dependencies:** 3.4
- **Expected outcome:** `PATCH /v1/bookmarks/:id { lowValue }` sets or clears `low_value_at`; `flag=low_value` filters the list; `lowValue` appears in summaries.
- **Verification criteria:** Tests: set → filter returns it; clear → it disappears from the filter; no ops are enqueued.

#### 6.5 Cleanup queue routes
- **Objective:** The review queue (TD §3 "cleanup", §5 "Cleanup").
- **Files affected:** `apps/api/src/modules/cleanup/{routes.ts,service.ts,repo.ts}`, `apps/api/src/modules/bookmarks/{repo.ts,service.ts}` (`health` in summaries, `linkHealth` in detail, `flag=dead`), tests.
- **Dependencies:** 4.4, 6.3, 6.4
- **Expected outcome:** `GET /v1/cleanup` lists active bookmarks that are flagged (not dismissed) or low value, with reason, since, last outcome and per-reason `counts`. `approve` trashes them with `trash_reason = cleanup` and enqueues `remove` ops through the bookmarks service. `dismiss` sets `dismissed_at`; for a low-value item it clears `low_value_at` instead.
- **Verification criteria:** Tests: the queue includes each reason and filters by `reason`; approve → trashed + ops; dismissed items leave the queue and return when the outcome changes; dismissing a low-value item clears its flag; counts match items.

#### 6.6 Maintenance crons: trash purge and pruning
- **Objective:** The daily housekeeping jobs (TD §3 "jobs").
- **Files affected:** `apps/api/src/jobs/maintenance.ts`, `apps/api/src/jobs/queues.ts`, tests.
- **Dependencies:** 4.4, 5.2, 6.1
- **Expected outcome:** Daily: hard-delete bookmarks trashed > 30 days ago, after turning read-only sources' placements into tombstones (TD §3.2); delete `sync_events` > 30 days; delete acked `sync_ops` > 30 days; delete `link_checks` > 90 days; delete `sync_snapshot_nodes` rows > 1 day old; delete expired `ws_tickets`. Each runs in batches so it never holds long locks.
- **Verification criteria:** Job tests with the fake clock: a 31-day-old trashed bookmark is gone with its placements, content and health rows; a 29-day-old one stays; pending ops are never pruned; a purged bookmark's read-only placement stays with `bookmark_id = null`.

#### 6.7 Web cleanup queue and health badges
- **Objective:** The Cleanup review screen and health info elsewhere.
- **Files affected:** `apps/web/src/features/cleanup/{CleanupPage.tsx,CleanupItem.tsx}`, `apps/web/src/features/bookmark/{HealthSection.tsx,LowValueToggle.tsx}`, `apps/web/src/features/search/BookmarkList.tsx` (badge), tests.
- **Dependencies:** 3.7, 6.5
- **Expected outcome:** Reason tabs with counts; select one, many or all; bulk approve and dismiss; "check now" per item. The detail panel shows link health and a low-value toggle; list rows show a badge for flagged bookmarks.
- **Verification criteria:** Feature tests (TD §8): select 2 and approve → one request, both removed; dismiss removes the item; tab counts update after an action.

**M6 exit check:** Seed a bookmark pointing to a dead local URL, advance the schedule (or "check now" three times with a test clock override in dev), see it in the cleanup queue, approve it and see it removed from the browsers.

---

### M7 — Tagging

#### 7.1 `normalizeTagName`
- **Objective:** Tag normalization (TD §3 "Shared").
- **Files affected:** `packages/shared/src/tags/normalize-tag-name.ts`, tests.
- **Dependencies:** 1.2
- **Expected outcome:** Lowercase, trim, collapse and hyphenate spaces, singularize with an exceptions list.
- **Verification criteria:** Table tests (TD §8): `"React Hooks"` → `react-hook`; `css`, `news`, `kubernetes`, `aws` unchanged; `"  Databases "` → `database`; empty or whitespace-only → rejected.

#### 7.2 Migration 0008: tags
- **Objective:** `tags`, `tag_aliases`, `bookmark_tags`, `bookmark_tag_exclusions` (TD §4).
- **Files affected:** `apps/api/src/db/migrations/0008_tags.sql`.
- **Dependencies:** 2.1
- **Expected outcome:** Tables with named constraints (`tags_name_uq`, …) and CHECKs on `created_by`/`source`.
- **Verification criteria:** Migration applies; a duplicate tag name hits `tags_name_uq`; deleting a tag cascades to `bookmark_tags` and aliases.

#### 7.3 Tags module
- **Objective:** Manual tag control (spec "Tag editing", TD §3 "tags", §5 "Tags").
- **Files affected:** `apps/api/src/modules/tags/{routes.ts,service.ts,repo.ts}`, `packages/shared/src/schemas/api/tags.ts`, tests.
- **Dependencies:** 3.4, 7.1, 7.2
- **Expected outcome:**
  - `GET /v1/tags` with counts and aliases.
  - `PATCH /v1/tags/:id` renames; the old name becomes an alias; `409 TAG_EXISTS { existingId }` on collision.
  - `POST /v1/tags/:id/merge` moves bookmark links to the target (respecting the cap), turns the source name and aliases into target aliases, deletes the source; `422 INVALID_MERGE` for self-merge.
  - `DELETE /v1/tags/:id?block=` removes it everywhere; with `block=true` it's kept with `blocked_at` so the LLM can't reuse it.
  - `PUT /v1/bookmarks/:id/tags` sets tags by name: added ones are `source=user`, removed ones go to exclusions; max 3 (`422 TAG_LIMIT_EXCEEDED`); blocked names → `422 TAG_BLOCKED`. Runs in one transaction with `select … for update` on the bookmark.
- **Verification criteria:** Tests: rename then `GET` shows the alias; merge where a bookmark has both tags keeps one link; merging into itself → `422`; a 4th tag → `422`; concurrent `PUT`s on one bookmark never leave more than 3 tags; a removed LLM tag lands in exclusions.

#### 7.4 Tag filters and tags in bookmark responses
- **Objective:** Filter by tag and show tags everywhere bookmarks appear.
- **Files affected:** `apps/api/src/modules/bookmarks/{repo.ts,service.ts}`, tests.
- **Dependencies:** 3.3, 7.3
- **Expected outcome:** `tag[]` filter (matches bookmarks with any of the given tags), `flag=untagged`, `tags` in summaries, `tagging` in details.
- **Verification criteria:** Repo tests: tag filter and `q` combine; `untagged` excludes bookmarks with any tag; tags come back in a stable order.

#### 7.5 Tag result processing (pure)
- **Objective:** Turn raw LLM tag names into the final set saved for a bookmark (TD §3 "tagging").
- **Files affected:** `apps/api/src/modules/tagging/process-tags.ts`, tests.
- **Dependencies:** 7.1
- **Expected outcome:** `processTags(raw, { existingTags, aliases, blocked, exclusions, userTags })` → normalize, resolve aliases, drop blocked and excluded, dedupe, keep `source=user` tags, cap at 3 total; returns tags to link and new tag names to create.
- **Verification criteria:** Table tests: an alias maps to its tag; a blocked tag is dropped; with 2 user tags only 1 LLM tag is kept; a plural of an existing tag reuses it.

#### 7.6 LLM client, prompt and output schema
- **Objective:** The `LlmClient` interface and the Haiku 4.5 implementation (spec "LLM tagging", TD §6 layer 4).
- **Files affected:** `apps/api/src/modules/tagging/{llm-client.ts,anthropic-client.ts,prompt.ts,output-schema.ts}`, `apps/api/test/helpers/fakes.ts` (fake `LlmClient`), tests.
- **Dependencies:** 1.7
- **Expected outcome:** `tagChunk({ bookmarks, tags, aliases }) → { results: { bookmarkId, tags: string[] }[] }`. The Anthropic implementation uses `claude-haiku-4-5`, structured JSON output, `maxRetries: 2`, a timeout, and a prompt that lists the vocabulary and requires reuse-first, 1–3 flat tags. Output is validated with `TypeCompiler`; invalid output is retried once, then reported as a permanent failure for that chunk.
- **Verification criteria:** Unit tests with recorded responses: valid output parses; output missing a bookmark id or with 5 tags fails validation; the prompt contains every current tag and alias; page text is truncated to the excerpt cap.

#### 7.7 `tagging.drain` job, re-tag and status
- **Objective:** The sequential, chunked tagging pipeline (TD §3 "tagging").
- **Files affected:** `apps/api/src/modules/tagging/{jobs.ts,service.ts,repo.ts,routes.ts}`, `apps/api/src/modules/bookmarks/routes.ts` (`POST /v1/bookmarks/retag`), `apps/api/src/jobs/queues.ts`, tests.
- **Dependencies:** 4.8, 5.2, 5.5, 7.3, 7.5, 7.6
- **Expected outcome:**
  - `tagging.drain` runs with concurrency 1 (singleton). Each run takes the next chunk of pending bookmarks that have a `page_content` row (fetched, blocked or failed): 25–50 while there's a backlog, 1 otherwise. It loads the current vocabulary, calls the LLM, processes and saves results, then re-enqueues itself while pending bookmarks remain.
  - `content.fetch` enqueues a drain when it finishes, so new bookmarks are tagged after their page is fetched. An LLM transport failure puts the chunk back to `pending`; invalid output twice marks them `failed` with `tagging_error`.
  - `POST /v1/bookmarks/retag` sets the chosen bookmarks to `pending` and removes their `source=llm` tags (user tags and exclusions stay).
  - `GET /v1/tagging/status`; `tagging_progress` WebSocket messages after each chunk.
- **Verification criteria:** Job tests with the fake LLM: 120 pending bookmarks are processed in 3 sequential chunks and chunk 2's prompt includes tags created by chunk 1; locked user tags survive a re-tag; a transport error leaves bookmarks `pending`; two drain jobs never run at once; a pending bookmark without `page_content` is not picked.

#### 7.8 Tags on bookmark creation
- **Objective:** Honour `tags` in `POST /v1/bookmarks`.
- **Files affected:** `apps/api/src/modules/bookmarks/service.ts`, tests.
- **Dependencies:** 4.5, 7.3
- **Expected outcome:** Given tags are saved as `source=user` through the tags service, in the same transaction, with the same cap and block rules.
- **Verification criteria:** Tests: create with 2 tags → both `source=user`; with 4 → `422 TAG_LIMIT_EXCEEDED` and nothing created.

#### 7.9 Web tag editor and tag management
- **Objective:** Edit a bookmark's tags and manage the vocabulary.
- **Files affected:** `apps/web/src/features/bookmark/TagEditor.tsx`, `apps/web/src/features/tags/{TagsPage.tsx,RenameTagDialog.tsx,MergeTagDialog.tsx,DeleteTagDialog.tsx}`, tests.
- **Dependencies:** 3.7, 7.3
- **Expected outcome:** Tag chips with autocomplete in the detail panel (user tags marked as locked); a Tags page with counts and aliases; rename, merge, delete with a "block from AI" checkbox; `TAG_EXISTS` on rename offers "Merge instead?".
- **Verification criteria:** Feature tests (TD §8): rename → `TAG_EXISTS` → merge flow completes; adding a 4th tag is blocked in the UI; delete with block sends `block=true`.

#### 7.10 Web tag filters and tagging progress
- **Objective:** Use tags to find bookmarks and see tagging progress.
- **Files affected:** `apps/web/src/features/search/{Filters.tsx,BookmarkList.tsx}`, `apps/web/src/features/tags/TaggingProgress.tsx`, `apps/web/src/api/ws-listener.ts`, tests.
- **Dependencies:** 4.11, 7.4, 7.7
- **Expected outcome:** Tag filter chips and an "untagged" filter; tags shown on rows and cards; a progress indicator driven by `tagging_progress`; a "Re-tag" bulk action.
- **Verification criteria:** Feature tests: selecting a tag adds `tag=` to the request; a `tagging_progress` message updates the indicator; "Re-tag" on 2 selected rows sends their ids.

#### 7.11 `eval:tagging` script
- **Objective:** The opt-in quality check from TD §8 "LLM quality".
- **Files affected:** `apps/api/scripts/eval-tagging.ts`, `apps/api/test/fixtures/eval-bookmarks.json` (~50 items), `apps/api/package.json`.
- **Dependencies:** 7.6
- **Expected outcome:** Runs the real prompt in sequential chunks against the fixtures and prints tag reuse rate, near-duplicate tags (by edit distance after normalization) and tags per bookmark. Refuses to run without `ANTHROPIC_API_KEY` and is not part of `pnpm test`.
- **Verification criteria:** A manual run prints the report. CI does not run it (`grep` the workflow).

**M7 exit check:** Run the backlog through tagging (it starts automatically since every bookmark is `pending`), check the tag list looks sane, rename and merge a couple of tags, and re-tag a bookmark without losing its manual tags.

---

### M8 — Graph

#### 8.1 Graph endpoints
- **Objective:** `GET /v1/graph` and `GET /v1/graph/clusters/:tagId` (TD §3 "graph", §5).
- **Files affected:** `apps/api/src/modules/graph/{routes.ts,service.ts,repo.ts}`, `packages/shared/src/schemas/api/graph.ts`, tests.
- **Dependencies:** 7.3
- **Expected outcome:** Clusters = non-blocked tags with active-bookmark counts; edges = tag pairs co-occurring on active bookmarks with their count; `untagged` count. Cluster members reuse the bookmark summary mapping with cursor pagination.
- **Verification criteria:** Repo tests on seeded data: edge weights match hand-counted pairs; trashed bookmarks are excluded; each pair appears once (`a < b`).

#### 8.2 Web graph data transform
- **Objective:** API response → graphology graph with layout attributes.
- **Files affected:** `apps/web/src/features/graph/build-graph.ts`, tests.
- **Dependencies:** 8.1
- **Expected outcome:** Node size scaled from cluster size, edge thickness from weight, an initial layout (e.g. ForceAtlas2 run for a fixed number of iterations), weak edges below a threshold hidden.
- **Verification criteria:** Unit tests (TD §8 "Graph"): node and edge counts match the input; sizes are monotonic in cluster size; an empty response gives an empty graph.

#### 8.3 Web graph view
- **Objective:** The map-like cluster view from the spec.
- **Files affected:** `apps/web/src/features/graph/{GraphPage.tsx,ClusterPanel.tsx}`, `apps/web/src/router.tsx`.
- **Dependencies:** 3.5, 8.2
- **Expected outcome:** sigma.js renders the graph; hover highlights neighbours; clicking a cluster opens a side panel listing its bookmarks (from `/graph/clusters/:tagId`), with links into the detail panel.
- **Verification criteria:** Feature test of `ClusterPanel` with MSW. Manual: with the real tagged data, the graph renders smoothly and clicking a cluster lists its bookmarks. (The WebGL canvas itself isn't unit-tested, per TD §8.)

**M8 exit check:** Open the graph, recognize topic clusters, click one and open a bookmark from it.

### M9 — X source

Only needs M4 and M5, so it can be scheduled before M6–M8 if X matters sooner.

#### 9.1 `normalizeUrl` for X post URLs
- **Objective:** The same post merges wherever it was saved (TD §3 "Shared").
- **Files affected:** `packages/shared/src/url/normalize-url.ts`, its tests.
- **Dependencies:** 1.5
- **Expected outcome:** `x.com`, `twitter.com` and `mobile.twitter.com` URLs (with or without `www.`) shaped `/<handle>/status/<id>`, also with `/photo/<n>`, `/video/<n>` or query params, → `x.com/i/status/<id>`. Other X URLs (profiles, search) follow the normal rules.
- **Verification criteria:** Table cases: `https://twitter.com/jack/status/20`, `https://x.com/jack/status/20?s=20` and `https://mobile.twitter.com/someone/status/20/photo/1` all → `x.com/i/status/20`; `https://x.com/jack` is untouched by the new rule.

#### 9.2 Shared schemas: X source
- **Objective:** The X kind's schemas (TD §3.2, §5 "Sources").
- **Files affected:** `packages/shared/src/schemas/sources/{kinds.ts,x.ts,sync.ts}`, `packages/shared/src/schemas/api/{sources.ts,bookmarks.ts}`, tests.
- **Dependencies:** 2.13, 3.2
- **Expected outcome:** `SourceKind` gains `x`. `XPost`, the `SourceSyncBatch` union (discriminated by `kind`), `SourceSyncResponse`, the `x` member of `Placement`, and `Source` with `accountHandle` and `lastFullSyncAt`.
- **Verification criteria:** Valid/invalid example per schema; a batch of 201 posts, a 25,001-char text and a batch with `kind: 'browser'` are rejected.

#### 9.3 X source definition and sync ingest
- **Objective:** `POST /v1/sources/sync` and the `x` definition (TD §3.2).
- **Files affected:** `apps/api/src/modules/sources/{x.ts,routes.ts,service.ts,repo.ts}`, `apps/api/src/jobs/maintenance.ts` (tombstones), tests.
- **Dependencies:** 4.4, 5.5, 9.1, 9.2
- **Expected outcome:**
  - The `x` definition: no writes, owns `x.com/i/status/…`, `linkCheck: false`. `toPlacement` builds the title (`@handle: ` plus the first ~100 chars of text), the metadata and the content (text as the excerpt, the first photo as the image, site name "X").
  - The ingest from TD §3.2: upsert the source by account; stamp placements with `runId`; new placements create or restore bookmarks; `page_content` with `origin = 'source'`; enqueue a tagging drain (7.7; if M7 isn't built yet, the bookmarks wait as `pending` and the first drain picks them up); complete-run reconcile; tombstones kept by the trash purge.
  - `GET /v1/sources` and `DELETE /v1/sources/:id`.
- **Verification criteria:** Integration tests for TD §8 scenarios 10–13. The same batch twice changes nothing. A device token is required (a web session → `401`). Deleting or retitling an X-only bookmark in the app enqueues no ops.

#### 9.4 Extension X reader
- **Objective:** Read my X bookmarks from x.com (TD §3.2 "The X reader").
- **Files affected:** `apps/extension/wxt.config.ts` (`optional_host_permissions`, `scripting`), `apps/extension/src/sources/{reader.ts,registry.ts}`, `apps/extension/src/sources/x/{reader.ts,page-capture.ts,parse-timeline.ts,runner.ts}`, `apps/extension/test/fixtures/x/*.json`, tests.
- **Dependencies:** 2.12, 9.2
- **Expected outcome:**
  - The `SourceReader` interface and a registry holding the `x` reader.
  - Page capture: a main-world script, registered only while a run is active, forwards the bookmarks timeline responses to the content script and on to the background.
  - `parseTimeline(json)` → `{ posts: XPost[], end: boolean }`, each post validated against `XPost`; unknown entries are ignored.
  - The runner opens the bookmarks tab inactive, scrolls steadily, applies the stop rules, closes the tab and returns `{ complete, items, reason }`. Posts go to the outbox in batches of ≤ 200.
- **Verification criteria:** Fixture tests: a recorded response gives the expected posts (full text of a long post, expanded links, media); a quoted post isn't counted as a bookmark; a response with an unknown shape gives zero posts and a "format not recognized" result. Runner tests with fake pages: *Sync X* stops after two responses with no new post; *Full X sync* sends `reachedEnd` only when X returns no more posts; a closed tab or a login redirect → incomplete, and `reachedEnd` is never sent.

#### 9.5 Extension popup: X source controls
- **Objective:** Turn the X source on and run syncs from the popup.
- **Files affected:** `apps/extension/src/popup/{Popup.ts,XSource.ts}`, `apps/extension/src/background.ts` (run messages), tests.
- **Dependencies:** 9.3, 9.4
- **Expected outcome:** An "X bookmarks" section: turn on (requests `https://x.com/*`; turning off removes the permission), *Sync X*, *Full X sync*, progress (posts read) and the last result (complete, or incomplete with its reason). One run at a time.
- **Verification criteria:** Tests with a mocked API and fake permissions: denying the permission leaves X off; a running sync disables both buttons; an incomplete run shows its reason. Manual: a full sync against my real X account imports the posts into the dev API.

#### 9.6 Web: sources and X posts
- **Objective:** See and manage every source, and read X posts in the app.
- **Files affected:** `apps/web/src/features/sources/{SourcesPage.tsx,api.ts}` (takes over the devices page route and reuses its components), `apps/web/src/features/search/Filters.tsx`, `apps/web/src/features/bookmark/placements/{BrowserPlacement.tsx,XPlacement.tsx}`, tests.
- **Dependencies:** 2.7, 3.6, 3.7, 9.3
- **Expected outcome:** A Sources page: browsers as on the devices page, plus the X source with handle, post count, last sync, last full sync and remove. Source filter chips include X. In the detail panel each placement renders through a per-kind component; X shows the author, posted time, full text, links and media.
- **Verification criteria:** Feature tests with MSW: the X row shows its counts; removing it asks for confirmation; filtering by the X source sends `sourceId`; an X placement shows the post text and links.

**M9 exit check:** Turn on X in the popup and run *Full X sync* against my real account. My X bookmarks appear in the web app, merged with the same posts saved in Chrome, findable by words in the post text, and tagged (once M7 exists). Unbookmark a post on X and run *Full X sync* again → it moves to the trash. Delete an X bookmark in the app → it stays on X, and the next sync doesn't bring it back.

---

### Later

#### 10.1 Playwright end-to-end tests
- **Objective:** The full loop with a real browser (TD §8 "Later").
- **Files affected:** `e2e/{playwright.config.ts,pair-sync-delete.spec.ts}`, `.github/workflows/ci.yml` (optional job).
- **Dependencies:** 4.10
- **Expected outcome:** Chromium launched with the unpacked extension: pair → bookmarks synced → delete in the web app → gone from the browser → restore → back.
- **Verification criteria:** The spec passes locally and in CI (headed Chromium via `xvfb`).

## 4. Gaps found in the design

All resolved on 2026-12-20 and written into TD v0.3. The tasks above already reflect these decisions.

| # | Gap | Decision | Affects |
|---|---|---|---|
| G1 | Where snapshot parts wait until the last part arrives. | A `sync_snapshot_nodes` staging table keyed by `(device_id, snapshot_id)`, cleared after reconcile and by the daily prune for abandoned snapshots. | 2.1, 2.6, 6.6 |
| G2 | Where single-use, 30 s WebSocket tickets live. In-memory breaks with more than one API process. | A `ws_tickets` table (hashed ticket, expiry, `used_at`), pruned daily. | 4.1, 4.8, 6.6 |
| G3 | Ordering between `content.fetch` and `tagging.drain`. | The drain only picks bookmarks with a `page_content` row (fetched, blocked or failed); `content.fetch` enqueues a drain when it finishes. | 7.7 |
| G4 | What "dismiss" means for a low-value item, which has no outcome that can change. | Dismissing a low-value item clears `low_value_at`. | 6.5 |
| G5 | Rule 4 compared against `updated_at`, which also changes on trash, low value, tagging, etc. | A `title_updated_at` column on `bookmarks`, set by title edits (since 2.5 also by those made in a browser). | 2.1, 4.5, 4.6 |
| G6 | Whether several `tag[]` values match any or all. | Any (OR). | 7.4 |
| G7 | Production hosting (serving the web app from the API origin, TLS, worker, backups). | Out of scope for TD (§11). A separate deployment doc is written before the first real deploy; dev uses the Vite proxy. | Before first deploy |
| G8 | How the extension knows the API origin. | Build-time env var `WXT_API_ORIGIN`; no runtime setting. | 2.8 |

The decisions in TD §10 were all confirmed unchanged on 2026-12-20 (TD v0.4), which closes task 0.1.
