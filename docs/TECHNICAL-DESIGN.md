---
Status: Draft
Version: 0.5
Last updated: 2026-12-20
Based on: "[SPEC.md](./SPEC.md) v0.3"
---

# fav-visualizer — Technical design

## 1. Stack

| Area | Choice |
|---|---|
| Package manager | pnpm workspaces |
| Runtime | Node 24 LTS (runs `.ts` directly through type stripping; no build step for the API) |
| Backend | Fastify, TypeScript, TypeBox (`@fastify/type-provider-typebox`), PostgreSQL 18 |
| Backend tests | `node --test` |
| Frontend | React, Vite, TypeScript |
| Frontend tests | Vitest |
| Extension | TypeScript, Manifest V3, built with Vite (via WXT); tested with Vitest |

### Supporting libraries (not in the requested stack, proposed here)

| Need | Proposal | Why |
|---|---|---|
| SQL access | `postgres` (postgres.js) | Raw SQL through tagged templates: values are always bound parameters, fragments compose safely, plus transactions, bulk inserts and LISTEN/NOTIFY. No ORM or query builder (§4.1) |
| Migrations | Plain `.sql` files + a small in-house runner | Forward-only, checksummed, no extra DSL (§4.1) |
| Background jobs + cron | pg-boss | Queue lives in the same PostgreSQL, so there's no Redis to run |
| WebSockets | `@fastify/websocket` | Live push to extensions and the web app |
| LLM | `@anthropic-ai/sdk`, model `claude-haiku-4-5` | From the spec |
| Content extraction | `undici` (fetch), `@mozilla/readability` + `linkedom` | Readable text, title, OG tags |
| Domain parsing | `tldts` | Registrable domain (eTLD+1) for redirect checks and grouping |
| Password hashing | `argon2` | Single-user web login |
| Frontend data / routing | TanStack Query, React Router | Server-state cache + invalidation over WebSocket |
| Graph rendering | sigma.js + graphology | WebGL, handles thousands of nodes |
| Frontend test helpers | Testing Library, MSW, jsdom | |

## 2. Project structure

```
fav-visualizer/
├── package.json              root scripts: dev, test, typecheck, lint, db:migrate
├── pnpm-workspace.yaml
├── tsconfig.base.json        strict, erasableSyntaxOnly, verbatimModuleSyntax
├── docker-compose.yml        PostgreSQL for dev and tests
├── docs/
│   ├── SPEC.md
│   └── TECHNICAL-DESIGN.md
├── packages/
│   └── shared/               @fav/shared — consumed as TS source by all apps
│       └── src/
│           ├── schemas/      TypeBox schemas: api/, sync/, ws/, common.ts
│           ├── errors.ts     error codes + error envelope schema
│           ├── url/          normalizeUrl(), registrableDomain()
│           └── tags/         normalizeTagName()
└── apps/
    ├── api/                  @fav/api
    │   ├── src/
    │   │   ├── server.ts     entry: HTTP + WebSocket server
    │   │   ├── worker.ts     entry: pg-boss job worker
    │   │   ├── app.ts        buildApp(deps): registers plugins and modules
    │   │   ├── config.ts     env schema (TypeBox), loaded once, fail fast
    │   │   ├── db/           client.ts, errors.ts, migrate.ts, boss-adapter.ts, migrations/*.sql
    │   │   ├── plugins/      auth, error-handler, db, jobs, realtime
    │   │   ├── lib/          AppError, clock, ids, logger, safe-fetch
    │   │   └── modules/
    │   │       ├── auth/        web login, sessions
    │   │       ├── devices/     pairing, device tokens, revoke
    │   │       ├── sync/        snapshot, events, op queue, conflict rules
    │   │       ├── bookmarks/   CRUD, search, trash, folders
    │   │       ├── tags/        tags, aliases, rename/merge/delete
    │   │       ├── tagging/     LLM client, prompt, drain job
    │   │       ├── content/     page fetch + extraction
    │   │       ├── linkcheck/   scheduling, classification, flag rule
    │   │       ├── cleanup/     review queue, approve, dismiss
    │   │       ├── graph/       cluster graph
    │   │       └── realtime/    WebSocket hub, Postgres LISTEN/NOTIFY
    │   └── test/             helpers (test db, app factory, fakes), fixtures/
    ├── web/                  @fav/web
    │   └── src/
    │       ├── main.tsx, router.tsx
    │       ├── api/          typed client, ApiError, query keys, ws listener
    │       ├── features/     search, cards, graph, cleanup, trash, tags, devices, auth
    │       ├── components/   shared UI
    │       └── lib/
    └── extension/            @fav/extension
        └── src/
            ├── background.ts   service worker entry
            ├── sync/           snapshot, event-collector, outbox, op-applier, echo-guard
            ├── api/            typed client, ws connection
            ├── storage/        chrome.storage wrappers (token, cursor, outbox)
            └── popup/          pairing UI, status
```

Each backend module has the same layout:

| File | Responsibility |
|---|---|
| `routes.ts` | Fastify plugin. Declares routes with TypeBox schemas, does auth checks, calls the service. No business logic. |
| `service.ts` | Domain logic. Receives dependencies (repo, clock, other services) as arguments, so it can be tested without HTTP. |
| `repo.ts` | All SQL for the module, as raw SQL tagged templates (§4.1). Declares its row types. Maps DB constraint violations to `AppError`s. |
| `jobs.ts` | pg-boss job handlers, thin wrappers around the service. |

Dependencies point one way: `routes → service → repo`. Modules call each other through services only, never through another module's repo.

## 3. Module responsibilities

### Shared (`packages/shared`)
- **TypeBox schemas** for every API body, query, params and response; sync events and ops; and WebSocket messages. They're the single source of truth for validation and TypeScript types.
- **`normalizeUrl(url)`**, used for de-duplication (spec rules):
  - lowercase the host;
  - ignore the scheme (`http`/`https`);
  - drop `www.`, the trailing slash and the `#fragment`;
  - strip tracking params (`utm_*`, `fbclid`, `gclid`, `ref`, …);
  - sort the remaining params.

  Pure and table-tested.
- **`normalizeTagName(name)`**: lowercase, trim, hyphenate spaces, singularize (with an exceptions list).
- **Error code catalog**, so every client can branch on `error.code`.

### API modules
| Module | Responsibilities |
|---|---|
| **auth** | Single-user web login with a password, `httpOnly` session cookie, logout, `GET /me`. The user is created with a CLI script (`pnpm --filter @fav/api user:create`). Every table still carries `user_id`. |
| **devices** | Creates short pairing codes, which expire in 10 minutes and can be used once. Exchanges a code for a device token, which is high-entropy and stored hashed. Lists, renames and revokes devices. Updates `last_seen_at`. |
| **sync** | Takes in snapshots and incremental events from extensions. Maintains each browser's copy of a bookmark (`placements`). Upserts merged `bookmarks` by normalized URL. Writes per-device ops when the app changes something. Serves ops and records acks. Owns the **conflict rules** (§3.1). |
| **bookmarks** | Search and filtering, detail view, create from the web app, title edit, low-value flag, trash and restore, emptying the trash, and the browser folder tree (from placement metadata). |
| **tags** | Lists tags with counts. Rename (the old name becomes an alias), merge, delete (optionally blocked). Sets a bookmark's tags by hand: added tags get `source=user`, removed ones go to the exclusions list. Enforces the 3-tag cap. |
| **tagging** | One job, `tagging.drain`, with concurrency 1. Each run takes the next chunk of untagged bookmarks whose content is ready (they have a `page_content` row, even a blocked or failed one): 25–50 while there's a backlog (the first import), 1 for a new bookmark. It sends the chunk plus the current tag list and aliases to Haiku 4.5 and validates the output. Then it normalizes the tags, resolves aliases, skips blocked and excluded tags, and saves the result. It keeps re-enqueuing itself while untagged bookmarks remain, which makes the chunked import sequential by construction. Manual re-tag marks the chosen bookmarks pending and keeps `source=user` tags. `content.fetch` enqueues a drain when it finishes, so a new bookmark is tagged only after its page is fetched. |
| **content** | Fetches pages (`content.fetch` job) through `safe-fetch`. Extracts readable text (capped at ~8k chars, about 2k tokens), title, description, favicon and OG image. On a blocked page, falls back to title, URL and folder path. Stores a `content_hash`. |
| **linkcheck** | Gives each bookmark a `next_check_at` spread evenly across a 7-day window. A cron job enqueues the due checks, rate-limited per host. Each check is classified as `ok`, `http_error` (404/410/5xx), `dns_error`, `timeout`, `offsite_redirect`, `parked` or `homepage_redirect`. **Flag rule:** 3 consecutive failing outcomes spanning at least 14 days. Also supports a manual "check now". |
| **cleanup** | The review queue: active bookmarks that are flagged dead, redirected or parked, or marked low value by the user, and not dismissed. Bulk approve sends them to the trash; dismiss keeps them until the outcome changes. Dismissing a low-value item clears `low_value_at` instead, since no outcome can change for it. |
| **graph** | Returns clusters (one per tag, with its size) and edges (how often two tags appear on the same bookmark), plus the bookmarks in a cluster on demand. |
| **realtime** | WebSocket hub. Workers and the API emit `pg_notify('fav_events', …)`, and the hub forwards to sockets: `ops_available` to devices, and `bookmarks_changed` / `tagging_progress` to web sessions. Sockets authenticate with single-use tickets stored hashed in `ws_tickets`, so any API process can redeem them. |
| **jobs (plugin)** | pg-boss setup, queue definitions, retry policies, cron schedules: link-check due scan every 10 min, trash purge daily, daily pruning of sync events, acked ops, abandoned snapshot staging rows and expired WebSocket tickets. |

### 3.1 Sync design and conflict rules
- **Bookmark vs. placement.** A `bookmark` is the merged item (one per normalized URL per user). A `placement` is one browser's copy (`device_id` + Chrome `node_id`), with its original URL, title and folder path. A bookmark can have several placements, even in the same browser.
- **Browser → backend.**
  - On pairing, the extension sends a full **snapshot** in parts. It sends one again daily, and after `onImportEnded`, as a drift safety net.
  - Parts are staged in `sync_snapshot_nodes` until the last part arrives. The last part reconciles the staged nodes against the device's placements in one transaction, then deletes the staging rows.
  - Between snapshots it sends **incremental events**: `created`, `changed`, `moved`, `removed`.
  - Events carry a client-generated `eventId`. Duplicates are ignored, so resending is always safe.
- **Backend → browser.** When the app changes something, it writes **ops** into a per-device queue (`sync_ops`, ordered by `id`). There are three kinds: `create` into the fav-visualizer folder, `remove` a node, and `update` a title. The extension pulls ops after its cursor, applies them and acks each one as `applied`, `skipped` or `failed`.
- **Live push.** Over WebSocket, the server only sends a nudge that ops are waiting; data always moves through the pull endpoint. If the socket is down, a `chrome.alarms` poll (every 1 min) does the same pull.
- **Echo guard.** When the extension applies a `create` op, Chrome fires `onCreated`. The extension marks that event with `originOpId`, so the backend links the new node to the op's bookmark instead of treating it as a new bookmark.
- **Conflict rules:**
  1. **A delete from the app wins.** Once a bookmark is trashed, `changed` / `moved` events for its placements are ignored. Its `remove` ops are still delivered.
  2. **Re-adding a URL restores it.** A browser `created` event for a trashed bookmark's URL, with `dateAdded > trashed_at`, takes it out of the trash.
  3. **Deleting in a browser** removes only that placement. If no placement is left on any device, the bookmark goes to the trash (`trash_reason = browser_removed`), so it's still recoverable for 30 days.
  4. **Other conflicts** (a title edited in both places) go to the newest change: the event's `occurredAt` vs. the bookmark's `title_updated_at`. A separate column is used because `updated_at` also changes on trash, low value and tagging, which must not win a title conflict.
  5. **A `remove` op for a node that no longer exists** is acked `skipped` and counts as success.
- **Undo from the trash** writes `create` ops. Each goes into the placement's original folder if it still exists, otherwise into the fav-visualizer folder.
- **Revoking a device** deletes its placements and pending ops. Its bookmarks stay in the tool.

## 4. Database design

PostgreSQL 18 with the `pg_trgm` extension. All ids are `uuid` (v7, time-ordered) unless noted. Every user-owned table has `user_id` (FK → `users`, `ON DELETE CASCADE`). Timestamps are `timestamptz`. pg-boss keeps its own tables in the `pgboss` schema.

```
users
  id, email (unique), password_hash, created_at

sessions
  id_hash (pk, sha256 of cookie value), user_id, expires_at, created_at

devices
  id, user_id, name, browser ('chrome'|'brave'|'edge'|'vivaldi'|'other'),
  token_hash (unique), app_folder_node_id (nullable), extension_version,
  last_seen_at, created_at, revoked_at (nullable)

pairing_codes
  code_hash (pk), user_id, expires_at, used_at (nullable)

bookmarks
  id, user_id, normalized_url, url (canonical display URL: first seen),
  title, domain (eTLD+1),
  status ('active'|'trashed'), trashed_at, trash_reason ('user'|'cleanup'|'browser_removed'),
  low_value_at (nullable),
  title_updated_at (set only by app title edits; rule 4 in §3.1),
  tagging_status ('pending'|'done'|'failed'), tagging_error, tagged_at,
  search tsvector GENERATED (title + domain + content excerpt via trigger),
  created_at, updated_at
  UNIQUE (user_id, normalized_url)
  INDEX gin (title gin_trgm_ops), gin (normalized_url gin_trgm_ops), gin (search)
  INDEX (user_id, status, created_at DESC)
  INDEX (user_id, created_at) WHERE tagging_status = 'pending'

placements
  id, bookmark_id (FK cascade), device_id (FK cascade), node_id, parent_node_id,
  url (original), title, folder_path text[], date_added, created_at, updated_at
  UNIQUE (device_id, node_id)
  INDEX (bookmark_id)

sync_snapshot_nodes                  -- staging for multi-part snapshots, cleared on reconcile
  device_id (FK cascade), snapshot_id (uuid), part int, node_id, parent_node_id,
  url, title, folder_path text[], date_added, received_at
  PRIMARY KEY (device_id, snapshot_id, node_id)

ws_tickets                           -- single-use WebSocket tickets, pruned daily
  ticket_hash (pk), user_id, device_id (nullable: null for web sessions),
  expires_at, used_at (nullable)

sync_events                          -- idempotency log, pruned after 30 days
  device_id, event_id (uuid), received_at
  PRIMARY KEY (device_id, event_id)

sync_ops
  id bigserial (pk, also the device's cursor), user_id, device_id (FK cascade),
  type ('create'|'remove'|'update'), bookmark_id (nullable), payload jsonb,
  status ('pending'|'applied'|'skipped'|'failed'), error, created_at, acked_at
  INDEX (device_id, id) WHERE status = 'pending'

page_content
  bookmark_id (pk, FK cascade), fetched_at, http_status, final_url,
  title, description, site_name, favicon_url, image_url,
  excerpt (≤ ~8k chars), content_hash, fetch_error, blocked boolean

link_health
  bookmark_id (pk, FK cascade), next_check_at, last_checked_at,
  last_outcome, consecutive_failures int, failing_since,
  flagged_at, flagged_reason ('dead'|'offsite_redirect'|'parked'|'homepage_redirect'),
  dismissed_at
  INDEX (next_check_at)
  INDEX (bookmark_id) WHERE flagged_at IS NOT NULL AND dismissed_at IS NULL

link_checks                          -- history, pruned after 90 days
  id bigserial, bookmark_id (FK cascade), checked_at, outcome,
  http_status, final_url, duration_ms

tags
  id, user_id, name (normalized), created_by ('llm'|'user'),
  blocked_at (nullable: deleted + blocked from LLM reuse), created_at
  UNIQUE (user_id, name)

tag_aliases
  user_id, alias, tag_id (FK cascade)
  PRIMARY KEY (user_id, alias)

bookmark_tags
  bookmark_id (FK cascade), tag_id (FK cascade), source ('llm'|'user'), created_at
  PRIMARY KEY (bookmark_id, tag_id)

bookmark_tag_exclusions              -- tags the user removed; re-tagging never re-adds them
  bookmark_id (FK cascade), tag_id (FK cascade)
  PRIMARY KEY (bookmark_id, tag_id)
```

Notes:
- **CHECK constraints** cover every enum-like column, plus the rule that `status = 'trashed'` ⇔ `trashed_at IS NOT NULL`.
- **The 3-tag cap** is enforced in the tags service, inside one transaction (`SELECT … FOR UPDATE` on the bookmark row).
- **Trash purge** hard-deletes bookmarks trashed more than 30 days ago; cascades clean up the rest.
- **Migrations** are forward-only `.sql` files in `apps/api/src/db/migrations`, run by `pnpm db:migrate` (§4.1). Tests run them once into the template database.

### 4.1 Data access: raw SQL, no ORM

All queries are hand-written SQL. There's no ORM and no query builder. The SQL in a repo is the SQL that runs.

**Client (`db/client.ts`).** One postgres.js instance per process (API and worker), created from config:
- `transform: postgres.camel`: result columns come back camelCased (`created_at` → `createdAt`), and the `db(rows, …columns)` insert helper maps camelCase keys back to snake_case.
- `int8` is parsed to `number`, so `count(*)` and `sync_ops.id` aren't strings. Op ids stay far below 2⁵³.
- Per-connection settings: `statement_timeout` 10 s (the worker raises it for long jobs), `idle_in_transaction_session_timeout` 30 s, `application_name` (`fav-api` / `fav-worker`).
- Exports `type Db = Sql`. A transaction handle is also a `Sql`, so a repo works the same inside or outside a transaction.

**Writing queries.** Every query is a tagged template on a `Db` handle:

```ts
// modules/bookmarks/repo.ts
export type BookmarkRow = {
  id: string; url: string; title: string; domain: string;
  status: 'active' | 'trashed'; createdAt: Date;
};

export function bookmarksRepo(db: Db) {
  return {
    async findById(userId: string, id: string) {
      const [row] = await db<BookmarkRow[]>`
        select id, url, title, domain, status, created_at
        from bookmarks
        where user_id = ${userId} and id = ${id}`;
      return row ?? null;
    },

    trash(userId: string, ids: string[], reason: TrashReason) {
      return db<{ id: string }[]>`
        update bookmarks
        set status = 'trashed', trashed_at = now(), trash_reason = ${reason}, updated_at = now()
        where user_id = ${userId} and id = any(${ids}::uuid[]) and status = 'active'
        returning id`;
    },
  };
}
```

Rules:
1. **Values are always parameters.** Every `${…}` in a tagged template becomes a bound parameter (`$1`, `$2`, …), never text spliced into the SQL. That's what makes this safe from injection, and it's why the tagged template is the only allowed way to run SQL.
2. **No `db.unsafe()`.** An ESLint `no-restricted-properties` rule bans `.unsafe` everywhere except `db/migrate.ts` (runs migration files) and `db/boss-adapter.ts` (see pg-boss below). Neither ever builds SQL text from input: migrations are static files, and the adapter passes pg-boss's own parameterized SQL with its values array.
3. **Dynamic SQL composes fragments.** Optional filters are nested tagged templates, with `` db`` `` as the empty fragment. Identifiers and sort orders come from a fixed map in the repo, never from input:
   ```ts
   const orderBy = {
     created:   db`b.created_at desc, b.id desc`,
     title:     db`b.title asc, b.id asc`,
     relevance: db`rank desc, b.id desc`,
   } satisfies Record<BookmarkSort, Fragment>;

   db`select …
      from bookmarks b
      where b.user_id = ${userId} and b.status = ${f.status}
        ${f.domain ? db`and b.domain = ${f.domain}` : db``}
        ${f.tagIds.length ? db`and exists (select 1 from bookmark_tags bt
                                where bt.bookmark_id = b.id and bt.tag_id = any(${f.tagIds}::uuid[]))` : db``}
      order by ${orderBy[f.sort]}
      limit ${limit + 1}`
   ```
   The `db(value)` identifier helper is never passed user input.
4. **Lists use arrays, not `IN (…)` strings:** `= any(${ids}::uuid[])`. Bulk inserts use `` db`insert into placements ${db(rows, 'bookmarkId', 'deviceId', 'nodeId', …)}` ``, with the column list always explicit and batches sized to stay under Postgres's 65,535-parameter limit (a 2,000-node snapshot part is ~20k).
5. **No `select *`.** Each query lists its columns, so its row type matches what it actually selects, and a new sensitive column (like `token_hash`) is never fetched by accident.
6. **Every user-owned query filters on `user_id`.** Repo functions take `userId` as an explicit argument. An integration test per resource checks that another user's id returns `NOT_FOUND`.
7. **`LIKE` input is escaped** with `escapeLike()` from `db/`. Search uses `pg_trgm` operators and `websearch_to_tsquery(${q})`, which take the raw query as a parameter.

**Row types.** Each repo declares the row type next to its query and passes it as `db<Row[]>`. That generic is a type assertion, not a runtime check. What keeps it honest: explicit column lists (rule 5), the type sitting right beside the SQL, and integration tests that run every repo query against the real migrated schema (§8). Repos return rows; services map them to API shapes.

**Transactions.** Only services open transactions, with `db.begin(async (tx) => …)`. Inside, they build repos on `tx`. When a write crosses modules, the other module's service exposes a function that takes the handle (`syncService.enqueueRemoveOps(tx, userId, bookmarkIds)`), so the one-way `routes → service → repo` rule still holds. `tx.savepoint()` covers the rare nested case. Serialization failures (`40001`) and deadlocks (`40P01`) are retried by a `withTxRetry()` helper (3 attempts) for the sync paths that need it.

**Constraint errors (`db/errors.ts`).** Every constraint is named in the migration (`constraint bookmarks_user_url_uq unique (user_id, normalized_url)`). Repos map errors by name instead of parsing messages:
```ts
await mapDbErrors(insertTag(…), {
  tags_user_name_uq: () => new AppError('TAG_EXISTS', 409, 'A tag with this name already exists.'),
});
```
Anything not in the map is rethrown and becomes `INTERNAL` (§7).

**Migrations (`db/migrate.ts`).** Plain SQL files named `0001_init.sql`, `0002_link_health.sql`, …; `pnpm db:new <name>` creates the next one. The runner:
- takes a Postgres advisory lock, so two processes starting at once don't race;
- keeps `schema_migrations (version, name, checksum, applied_at)`;
- applies pending files in order, each in its own transaction (a `-- migrate:no-transaction` first line opts out, for `CREATE INDEX CONCURRENTLY`);
- refuses to start if an applied file's checksum changed. Migrations are forward-only: fix mistakes with a new file.

**Roles.** Migrations run as an owner role. The API and worker connect as an app role with `SELECT/INSERT/UPDATE/DELETE` only, so a bug or an injected statement can't run DDL.

**pg-boss and LISTEN/NOTIFY.** pg-boss keeps its own small `pg` pool for its `pgboss` schema. When a job must be enqueued atomically with a data write (for example `content.fetch` for a new bookmark), `send()` is given the transaction through `db/boss-adapter.ts`: a few lines that implement pg-boss's `executeSql(text, values)` on top of `tx.unsafe(text, values)`. Realtime uses postgres.js `db.listen('fav_events', …)`, which reconnects on its own, and `pg_notify` inside the writing transaction, so a notification is only sent if the write commits.

## 5. API contracts

Conventions:
- All routes are under `/v1`, and bodies are JSON.
- **Web app** authenticates with a session cookie (`SameSite=Lax`, `Secure`, `httpOnly`). It's served from the same origin as the API, so no CORS is needed.
- **Extension** authenticates with `Authorization: Bearer <device token>`. Its `host_permissions` include the API origin, which is set at build time (`WXT_API_ORIGIN`). There is no runtime server setting.
- **List endpoints** use cursor pagination: `?cursor=&limit=` (default 50, max 200) → `{ items, nextCursor }`.
- **Errors** use the shared envelope (§7).

Shapes are TypeBox schemas in `@fav/shared/schemas`; the notation below is shorthand.

### Shared shapes
```ts
BookmarkSummary = { id, url, title, domain, faviconUrl?, imageUrl?, description?,
                    tags: { id, name, source }[], status, lowValue: boolean,
                    health?: { flaggedReason, since }, deviceIds: string[], createdAt }
BookmarkDetail  = BookmarkSummary & { placements: { deviceId, nodeId, folderPath, url, title }[],
                    content?: { fetchedAt, excerpt, blocked, fetchError? },
                    linkHealth?: { lastOutcome, lastCheckedAt, consecutiveFailures, nextCheckAt },
                    tagging: { status, error?, taggedAt? } }
Device          = { id, name, browser, lastSeenAt?, pendingOps, createdAt, revokedAt? }
Tag             = { id, name, count, createdBy, aliases: string[] }
```

### Auth (web)
| Method & path | Request | Response |
|---|---|---|
| `POST /v1/auth/login` | `{ email, password }` | `204` + cookie · `401 INVALID_CREDENTIALS` · rate-limited |
| `POST /v1/auth/logout` | — | `204` |
| `GET /v1/auth/me` | — | `{ user: { id, email } }` · `401` |

### Devices
| Method & path | Auth | Request | Response |
|---|---|---|---|
| `POST /v1/devices/pairing-codes` | web | — | `{ code: "ABCD-1234", expiresAt }` |
| `POST /v1/devices/pair` | none (rate-limited) | `{ code, name, browser, extensionVersion }` | `{ deviceId, token }` · `400 PAIRING_CODE_INVALID` |
| `GET /v1/devices` | web | — | `{ items: Device[] }` |
| `PATCH /v1/devices/:id` | web | `{ name }` | `Device` |
| `DELETE /v1/devices/:id` | web | — | `204` (revoke) |

### Sync (extension)
| Method & path | Request | Response |
|---|---|---|
| `POST /v1/sync/snapshot` | `{ snapshotId, part, totalParts, appFolderNodeId?, nodes: { nodeId, parentNodeId, url, title, folderPath, dateAdded }[] }` (≤ 2,000 nodes per part) | `202 { received }`; last part → `200 { created, updated, removed }` |
| `POST /v1/sync/events` | `{ events: { eventId, type: 'created'\|'changed'\|'moved'\|'removed', nodeId, url?, title?, folderPath?, parentNodeId?, dateAdded?, occurredAt, originOpId? }[] }` (≤ 500) | `{ accepted, duplicates }` |
| `GET /v1/sync/ops?after=<opId>&limit=100` | — | `{ ops: Op[], hasMore }` |
| `POST /v1/sync/ops/ack` | `{ results: { opId, status: 'applied'\|'skipped'\|'failed', nodeId?, error? }[] }` | `204` |

```ts
Op = { id, type: 'create', bookmarkId, url, title, parentNodeId? }   // parentNodeId absent → app folder
   | { id, type: 'remove', bookmarkId, nodeId }
   | { id, type: 'update', bookmarkId, nodeId, title }
```

### Realtime
| Method & path | Auth | Notes |
|---|---|---|
| `POST /v1/ws-ticket` | web or extension | `{ ticket, expiresAt }`: single-use, 30 s, stored hashed in `ws_tickets`. Needed because a browser WebSocket can't send headers. |
| `GET /v1/ws?ticket=` | ticket | Upgrade. Clients send `{ type: 'ping' }` every 20 s (keeps the MV3 service worker alive). |

Server messages: `{ type: 'ops_available' }` (devices); `{ type: 'bookmarks_changed', ids }`, `{ type: 'tagging_progress', pending, done }`, `{ type: 'devices_changed' }` (web).

### Bookmarks (web)
| Method & path | Request | Response |
|---|---|---|
| `GET /v1/bookmarks` | query: `q, tag[], domain, deviceId, folder, status=active\|trashed, flag=dead\|low_value\|untagged, sort=relevance\|created\|title, cursor, limit` | `{ items: BookmarkSummary[], nextCursor }` |
| `GET /v1/bookmarks/:id` | — | `BookmarkDetail` |
| `POST /v1/bookmarks` | `{ url, title?, tags?: string[] }` | `201 BookmarkDetail` · `409 BOOKMARK_EXISTS { existingId, status }` · `422 INVALID_URL` |
| `PATCH /v1/bookmarks/:id` | `{ title?, lowValue?: boolean }` | `BookmarkDetail` |
| `PUT /v1/bookmarks/:id/tags` | `{ tags: string[] }` (≤ 3) | `BookmarkDetail` · `422 TAG_LIMIT_EXCEEDED` |
| `DELETE /v1/bookmarks/:id` | — | `204` (moves to trash, queues `remove` ops) |
| `POST /v1/bookmarks/bulk-delete` | `{ ids }` (≤ 500) | `{ trashed }` |
| `POST /v1/bookmarks/:id/restore` | — | `BookmarkDetail` (queues `create` ops) |
| `POST /v1/bookmarks/retag` | `{ ids }` | `202 { queued }` |
| `POST /v1/bookmarks/check` | `{ ids }` | `202 { queued }` ("check now") |
| `DELETE /v1/trash` | — | `{ deleted }` (empty the trash now) |
| `GET /v1/folders` | — | `{ devices: { deviceId, tree: FolderNode[] }[] }` |

Search: `q` matches trigram similarity on title and URL, OR full-text search over title, domain and excerpt, then ranks the results by combining both scores. The client debounces input (~150 ms). Several `tag[]` values match bookmarks with **any** of the tags.

### Cleanup (web)
| Method & path | Request | Response |
|---|---|---|
| `GET /v1/cleanup` | query: `reason=dead\|offsite_redirect\|parked\|homepage_redirect\|low_value, cursor, limit` | `{ items: { bookmark: BookmarkSummary, reason, since, lastOutcome? }[], nextCursor, counts }` |
| `POST /v1/cleanup/approve` | `{ ids }` | `{ trashed }` |
| `POST /v1/cleanup/dismiss` | `{ ids }` | `{ dismissed }` |

### Tags (web)
| Method & path | Request | Response |
|---|---|---|
| `GET /v1/tags` | — | `{ items: Tag[] }` |
| `PATCH /v1/tags/:id` | `{ name }` | `Tag` · `409 TAG_EXISTS { existingId }` (client offers merge) |
| `POST /v1/tags/:id/merge` | `{ intoTagId }` | `Tag` (the target) |
| `DELETE /v1/tags/:id?block=true\|false` | — | `204` |

### Graph and tagging status (web)
| Method & path | Response |
|---|---|
| `GET /v1/graph` | `{ clusters: { tagId, name, size }[], edges: { a, b, weight }[], untagged }` |
| `GET /v1/graph/clusters/:tagId` | `{ items: BookmarkSummary[], nextCursor }` |
| `GET /v1/tagging/status` | `{ pending, failed, running: boolean, lastRunAt? }` |

### Ops
`GET /healthz` checks the process and the DB connection. It has no auth.

## 6. Validation strategy

**One schema source.** Every request, response, sync message and WebSocket message is a TypeBox schema in `@fav/shared`. TypeScript types come from `Static<typeof X>`, so the API, web app and extension can't drift apart.

Layers, outside in:

1. **HTTP boundary (Fastify + Ajv).** Every route declares `body`, `querystring`, `params` and `response` schemas.
   - Objects use `additionalProperties: false`, so unknown fields are **rejected**.
   - The querystring is coerced (`coerceTypes: 'array'` for `tag[]`).
   - String formats (`uuid`, `date-time`, `uri`) are checked.
   - Lengths are capped: titles ≤ 1,000 chars, URLs ≤ 4,096, array sizes as listed in §5.
   - Response schemas also serialize the output (fast-json-stringify) and **drop fields not in the schema**, so internal columns like `token_hash` can't leak.
2. **Domain rules (services).** These are rules that depend on state, not shape:
   - URLs must be `http(s)`;
   - at most 3 tags, with blocked tags refused;
   - a merge target can't be the same tag;
   - a pairing code must be unexpired and unused;
   - ops can only be acked by the device they belong to.

   Violations throw `AppError` with a specific code.
3. **Database constraints** are the last line: UNIQUE, FK, CHECK. The repo layer maps them by constraint name (§4.1): unique violations (`23505`) → `409`, and FK (`23503`) / check (`23514`) violations → `422` or `500` depending on context.
4. **Untrusted inputs inside the system** are checked at runtime with compiled TypeBox validators (`TypeCompiler`):
   - **LLM output:** structured JSON output, validated again. Invalid output is retried once, then the bookmark is marked `tagging_status = failed`.
   - **Extension:** validates every op and WebSocket message before acting on it, because ops delete bookmarks.
   - **Config:** env vars are validated at startup and the process exits on failure.
   - **Fetched HTML:** handled defensively (size and time caps, never trusted).
5. **Web forms** validate client-side with the same schemas (`Value.Errors`) for inline messages. The server stays authoritative.

**Normalization** (`normalizeUrl`, `normalizeTagName`) happens in services, never in routes. The original values are stored alongside the normalized ones.

## 7. Error handling

### Envelope (all non-2xx responses)
```json
{ "error": { "code": "BOOKMARK_EXISTS", "message": "A bookmark with this URL already exists.",
             "details": { "existingId": "…" }, "requestId": "req-1a2b" } }
```

### Error codes (`@fav/shared/errors`)
| Code | HTTP | When |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Schema validation. `details` = `[{ path, message }]` |
| `PAIRING_CODE_INVALID` | 400 | Unknown, expired or used code |
| `UNAUTHENTICATED` | 401 | Missing or expired session or token |
| `INVALID_CREDENTIALS` | 401 | Wrong login |
| `DEVICE_REVOKED` | 401 | Extension token revoked. The extension clears its token and shows "re-pair". |
| `NOT_FOUND` | 404 | Resource or route not found (resources owned by another user are reported as not found too) |
| `BOOKMARK_EXISTS`, `TAG_EXISTS` | 409 | Uniqueness conflicts, with `existingId` |
| `INVALID_URL`, `TAG_LIMIT_EXCEEDED`, `TAG_BLOCKED`, `INVALID_MERGE` | 422 | Domain rule violations |
| `RATE_LIMITED` | 429 | `@fastify/rate-limit`, with a `Retry-After` header |
| `INTERNAL` | 500 | Anything unexpected. The message is generic; details go to the log only. |
| `UNAVAILABLE` | 503 | DB down (`/healthz`, startup) |

### Backend
- **`AppError(code, status, message, details?)`** is the only error type services throw on purpose.
- **One `setErrorHandler`** maps errors to the envelope:
  - Fastify validation errors → `VALIDATION_FAILED`;
  - `AppError` → its own code and status;
  - anything else → `INTERNAL`.

  `setNotFoundHandler` → `NOT_FOUND`.
- **Logging** uses pino (Fastify's logger), one entry per request with `requestId`. Logs redact `authorization`, `cookie`, `token` and `password`. 4xx is logged at `info`, 5xx at `error` with the stack.
- **Transactions.** Multi-step writes run in one `db.begin()` transaction (§4.1): trash + ops, merge tags, snapshot reconcile. A failure rolls everything back, so no half-applied sync state is left.
- **Jobs.** pg-boss retries with exponential backoff, and every job is safe to run twice. Errors are classified:
  - *Transient* (network, timeout, Anthropic `429`/`5xx`, DB serialization): retry up to 5 times.
  - *Permanent* (invalid LLM output twice, unparseable page): no retry. The error is recorded on the row (`tagging_error`, `fetch_error`) and shown in the UI.
  - Jobs that run out of retries go to a pg-boss dead-letter queue, which is visible in logs.
- **Outbound HTTP (`safe-fetch`)** has a 10 s timeout, follows up to 5 redirects manually, and caps the body at 2 MB.
  - **SSRF guard:** it resolves DNS and refuses loopback, private, link-local and metadata IPs, and checks again on every redirect.
  - Errors become link-check outcomes, never exceptions that kill the job.
- **The Anthropic SDK** runs with `maxRetries: 2` and a timeout. A failure marks the chunk's bookmarks `pending` again, so they're retried, rather than `failed`.

### Web app
- **The API client** throws `ApiError { code, status, message, details, requestId }`, parsed from the envelope.
- **TanStack Query:** queries don't retry on 4xx, and retry 5xx/network errors with backoff. A global `401` handler redirects to login.
- **Mutations** show a toast with the message. Known codes get dedicated UI: `BOOKMARK_EXISTS` → "Open existing"; `TAG_EXISTS` → "Merge instead?".
- **A React error boundary** per route shows a fallback with `requestId` and a retry button.
- **On WebSocket disconnect**, a banner says live updates are paused. It reconnects with backoff and refetches active queries after reconnecting.

### Extension
- **Failed outbox flushes** stay in the `chrome.storage.local` outbox and are retried on the next alarm. Events are never dropped.
- **Op application errors** are acked `failed` with a reason, and the next op continues. The backend shows failed ops on the Devices page.
- **`DEVICE_REVOKED` / `401`** stops sync, clears the token and shows a re-pair prompt in the popup.

## 8. Testing strategy

### Principles
- Test behaviour through public interfaces: HTTP routes, service functions, React components as the user sees them.
- Use a **real PostgreSQL** for backend tests. Sync correctness depends on constraints and transactions, so mocking the DB would hide the bugs that matter.
- Hide external dependencies behind small interfaces injected into `buildApp(deps)`: `LlmClient`, `HttpFetcher`, `Clock`, `Notifier`. Tests pass fakes, and no test hits the network or the Anthropic API.

### Shared package (`node --test`)
- `normalizeUrl` is table-driven with 50+ cases: scheme, `www`, trailing slash, fragments, tracking params, param ordering, YouTube `?v=`, IDNs, ports, encoded chars, invalid input.
- `normalizeTagName` covers plurals, exceptions (`css`, `news`, `kubernetes`), whitespace and casing.
- Every schema has a valid example and an invalid one that must be rejected.

### API (`node --test`)
| Level | What | How |
|---|---|---|
| Unit | Conflict resolver, flag rule (3 fails / 14 days), link-check classifier (status codes, redirects, parked pages), tag result processing (normalize, alias, block, exclude, cap), LLM response parsing | Pure functions, fixtures, fake `Clock` |
| Integration | Every route: success, validation failure, auth failure, domain errors, response shape | `app.inject()` against a test DB. Each test file gets its own database cloned from a migrated template DB (`CREATE DATABASE … TEMPLATE`), so files run in parallel. |
| Sync scenarios | Multi-device stories (below) | Two or three simulated devices driving the real sync endpoints |
| Jobs | `content.fetch`, `linkcheck.check`, `tagging.drain`, `trash.purge` | Handlers called directly with fakes, then assert DB state. pg-boss scheduling is tested once, lightly. |
| Fetcher | Redirect handling, size and time caps, SSRF refusals | Local `node:http` server with routes for each case |
| Repo queries | The complex SQL: search filters and ranking, cursor pagination, graph edge counts, link-check due scan, snapshot reconcile, constraint-name → `AppError` mapping | Repo functions called directly against a test DB with seeded rows |
| Migrations | All files apply to an empty DB; the runner refuses an edited migration and serializes concurrent runs | Runner pointed at a fresh database |

Sync scenarios that must have tests:
1. Pair, snapshot, and duplicates across two browsers merge into one bookmark.
2. Delete in the app → `remove` ops for every device. Replaying acks is idempotent.
3. Browser offline, app deletes, browser edits the title, browser reconnects → the delete wins.
4. A browser re-adds a trashed URL after the trash → the bookmark is restored.
5. A browser deletes its only placement → the bookmark goes to the trash (`browser_removed`).
6. Echo guard: a `create` op followed by an `onCreated` event with `originOpId` → no duplicate bookmark.
7. The same event batch sent twice → processed once.
8. The device is revoked mid-sync → `DEVICE_REVOKED`. Its ops and placements are gone; its bookmarks stay.
9. Chrome Sync case: two devices on the same profile, one applies a `remove` and the other reports `removed` → no errors, and the second device's op is acked `skipped`.

### Web (Vitest + Testing Library + MSW, jsdom)
- **Feature tests per screen**, with MSW serving responses built from the shared schemas:
  - search (typing, filters, empty state);
  - cleanup (select, bulk approve, dismiss);
  - trash (restore);
  - tags (rename → `TAG_EXISTS` → merge flow);
  - devices (pairing code display, revoke).
- **API client:** envelope parsing into `ApiError`, the `401` redirect, and cache invalidation on WebSocket messages.
- **Graph:** test the data transform (API → graphology graph). The WebGL canvas isn't tested.

### Extension (Vitest)
- **An in-memory fake of `chrome.bookmarks` / `chrome.storage` / `chrome.alarms`** that fires the same events as Chrome.
- Tests cover:
  - snapshot building, including nested folders and folder paths;
  - turning a folder removal into one event per URL;
  - outbox persistence across a simulated service-worker restart;
  - the op applier (create into the app folder, remove of a missing node → `skipped`, update);
  - echo guard tagging;
  - cursor/ack ordering;
  - refusing ops that fail schema validation.

### LLM quality (manual, opt-in)
`pnpm --filter @fav/api eval:tagging` runs the real tagging prompt against about 50 fixture bookmarks with Haiku 4.5. It reports tag reuse rate, near-duplicate tags and tags per bookmark. It spends real money, so it never runs in CI. Use it when changing the prompt.

### CI (per push)
`pnpm install --frozen-lockfile` → `pnpm -r typecheck` → `pnpm -r lint` → `pnpm -r test`, with a PostgreSQL 18 service container. A test fails if any route is registered without a `response` schema. Lint fails on any `.unsafe` outside the two allowed files (§4.1).

### Later
Playwright end-to-end tests with the unpacked extension loaded into Chromium (pair → sync → delete in the app → gone from the browser), once the core sync is stable.

## 9. Build order

Each milestone ends with its tests green and something usable.

1. **Foundation.** Monorepo, tsconfig, `@fav/shared` with `normalizeUrl`, Docker Postgres, migrations, `buildApp`, error handler, config, auth (login and session), `/healthz`, CI.
2. **One-way sync.** Devices and pairing, extension pairing popup, snapshot and events, placements, and merged bookmarks.
3. **Find.** Search endpoint and list UI with filters and the folder tree. This is the main use case, usable from here on.
4. **Two-way sync.** Ops queue, extension op applier, echo guard, WebSocket hub plus alarm fallback, trash and restore, create from the web app.
5. **Content and cards.** `content.fetch`, previews, and the cards view.
6. **Cleanup.** Link-check scheduling and classification, flag rule, low-value flag, cleanup queue UI, trash purge.
7. **Tagging.** `tagging.drain` (chunked import, new bookmarks, manual re-tag), tags UI (edit, rename, merge, delete, block), eval script.
8. **Graph.** Graph endpoint and the sigma.js view.

## 10. Decisions this plan makes beyond the spec

These fill gaps in SPEC.md. All nine were confirmed on 2026-12-20 (implementation plan task 0.1).

1. **Deleting in a browser** removes only that browser's copy. If no browser has the bookmark anymore, it goes to the trash (recoverable for 30 days).
2. **Re-adding a trashed URL in a browser** after it was trashed restores the bookmark.
3. **Title edits in the web app** are pushed to browsers. URLs can't be edited; delete it and add the new one instead.
4. **Revoking a device** removes its copies and pending ops. Its bookmarks stay in the tool.
5. **Offsite redirects, homepage redirects and parked domains** use the same 3-fails / 14-days rule as dead links, to avoid flagging on a flaky redirect.
6. **The 3-tag cap** applies to manual tags too.
7. **Web login** is email and password for the single user, created with a CLI script.
8. **Undo from the trash** restores into the original browser folder if it still exists, otherwise into the fav-visualizer folder.
9. **Shared code is consumed as TS source.** `@fav/shared` has no build step. Its `package.json` `exports` point at `./src/*.ts`, and every app imports it as `@fav/shared` through the pnpm workspace symlink. Node's type stripping accepts it because the symlink resolves to the real path outside `node_modules`, where stripping is allowed. If that ever fails, build `@fav/shared` with `tsc` instead.
   - **Spike result** (implementation plan task 1.2, Node 24.22, Vite 8.4, WXT 0.21): it works in all three runtimes with no flags and no fallback. `node` runs an API file that imports it. `vite build` (web) and `wxt build` (extension) both bundle it. In WXT, auto-imports are turned off (`imports: false`) and `defineBackground` etc. are imported explicitly, so `tsc` doesn't depend on the generated `.wxt/` folder.

## 11. Out of scope for this document

- **Production hosting**: serving the web app from the API origin, TLS, the process manager, where the worker runs and backups. These go in a separate deployment doc, written before the first real deploy. In development, the Vite dev server proxies `/v1` to the API.

## Changelog

- **0.5** (2026-12-20): Recorded the result of the shared-source spike in §10.9 (implementation plan task 1.2).
- **0.4** (2026-12-20): Confirmed every decision in §10 unchanged (implementation plan task 0.1).
- **0.3** (2026-12-20): Settled the gaps found while planning the implementation ([IMPLEMENTATION-PLAN.md](./IMPLEMENTATION-PLAN.md) §4). Snapshot parts are staged in `sync_snapshot_nodes`. WebSocket tickets are stored in `ws_tickets`. Title conflicts compare against a new `title_updated_at` column. Tagging waits for page content. Dismissing a low-value item clears the flag. The `tag[]` filter matches any tag. The extension's API origin is set at build time. Hosting moves to a separate doc (§11).
- **0.2**: Raw SQL data access through postgres.js tagged templates instead of an ORM or query builder, with plain `.sql` migrations.
