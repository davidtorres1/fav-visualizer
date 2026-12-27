-- Everything one-way browser sync needs (TD §3.1, §3.2, §4).

create table devices (
  id                 uuid        not null,
  name               text        not null,
  browser            text        not null,
  token_hash         bytea       not null,
  -- The "fav-visualizer" folder in this browser, once the extension reports it.
  app_folder_node_id text,
  extension_version  text        not null,
  last_seen_at       timestamptz,
  created_at         timestamptz not null default now(),
  revoked_at         timestamptz,

  constraint devices_pk primary key (id),
  constraint devices_token_hash_uq unique (token_hash),
  constraint devices_token_hash_sha256 check (octet_length(token_hash) = 32),
  constraint devices_browser_check check (browser in ('chrome', 'brave', 'edge', 'vivaldi', 'other'))
);

create table pairing_codes (
  code_hash  bytea       not null,
  expires_at timestamptz not null,
  used_at    timestamptz,

  constraint pairing_codes_pk primary key (code_hash),
  constraint pairing_codes_code_hash_sha256 check (octet_length(code_hash) = 32)
);

-- Where bookmarks come from (TD §3.2).
create table sources (
  id                uuid        not null,
  kind              text        not null,
  name              text        not null,
  -- Browser sources only.
  device_id         uuid,
  -- Read-only kinds only: the X user id, for example.
  account_id        text,
  account_handle    text,
  last_synced_at    timestamptz,
  last_full_sync_at timestamptz,
  created_at        timestamptz not null default now(),

  constraint sources_pk primary key (id),
  constraint sources_device_fk foreign key (device_id) references devices (id) on delete cascade,
  constraint sources_device_uq unique (device_id),
  constraint sources_account_uq unique (kind, account_id),
  constraint sources_kind_check check (kind in ('browser', 'x')),
  constraint sources_browser_has_device check ((kind = 'browser') = (device_id is not null)),
  constraint sources_account_matches_kind check ((kind = 'browser') = (account_id is null))
);

-- The merged item: one per normalized URL.
create table bookmarks (
  id               uuid        not null,
  normalized_url   text        not null,
  url              text        not null,
  title            text        not null,
  domain           text        not null,
  status           text        not null default 'active',
  trashed_at       timestamptz,
  trash_reason     text,
  low_value_at     timestamptz,
  -- Set only by title edits in the app; the other side of conflict rule 4.
  title_updated_at timestamptz,
  tagging_status   text        not null default 'pending',
  tagging_error    text,
  tagged_at        timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint bookmarks_pk primary key (id),
  constraint bookmarks_status_check check (status in ('active', 'trashed')),
  constraint bookmarks_trash_reason_check check (trash_reason in ('user', 'cleanup', 'source_removed')),
  constraint bookmarks_trashed_consistent check (
    (status = 'trashed') = (trashed_at is not null) and (status = 'trashed') = (trash_reason is not null)
  ),
  constraint bookmarks_tagging_status_check check (tagging_status in ('pending', 'done', 'failed'))
);

-- One bookmark per normalized URL. On the hash, because an index entry can't hold
-- a URL over about 2,700 bytes. Look up and upsert by md5(normalized_url) too.
create unique index bookmarks_url_uq on bookmarks (md5(normalized_url));

create index bookmarks_status_created_at_idx on bookmarks (status, created_at desc);

create index bookmarks_tagging_pending_idx on bookmarks (created_at) where tagging_status = 'pending';

-- One source's copy of a bookmark.
create table placements (
  id                 uuid        not null,
  -- Null is a tombstone: a read-only source still has the item, but its bookmark was purged.
  bookmark_id        uuid,
  source_id          uuid        not null,
  -- A Chrome node id or an X post id.
  external_id        text        not null,
  parent_external_id text,
  url                text        not null,
  title              text        not null,
  folder_path        text[]      not null default '{}',
  metadata           jsonb       not null default '{}',
  date_added         timestamptz,
  last_seen_run_id   uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint placements_pk primary key (id),
  constraint placements_bookmark_fk foreign key (bookmark_id) references bookmarks (id) on delete cascade,
  constraint placements_source_fk foreign key (source_id) references sources (id) on delete cascade,
  constraint placements_source_external_uq unique (source_id, external_id)
);

create index placements_bookmark_id_idx on placements (bookmark_id);

-- Event ids already processed, so resending a batch is safe. Pruned after 30 days.
create table sync_events (
  device_id   uuid        not null,
  event_id    uuid        not null,
  received_at timestamptz not null default now(),

  constraint sync_events_pk primary key (device_id, event_id),
  constraint sync_events_device_fk foreign key (device_id) references devices (id) on delete cascade
);

create index sync_events_received_at_idx on sync_events (received_at);

-- Snapshot parts wait here until the last one arrives.
create table sync_snapshot_nodes (
  device_id      uuid        not null,
  snapshot_id    uuid        not null,
  part           int         not null,
  node_id        text        not null,
  parent_node_id text        not null,
  url            text        not null,
  title          text        not null,
  folder_path    text[]      not null,
  date_added     timestamptz not null,
  received_at    timestamptz not null default now(),

  constraint sync_snapshot_nodes_pk primary key (device_id, snapshot_id, node_id),
  constraint sync_snapshot_nodes_device_fk foreign key (device_id) references devices (id) on delete cascade
);
