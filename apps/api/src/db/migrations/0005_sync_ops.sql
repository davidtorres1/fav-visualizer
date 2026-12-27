-- What the app wants each browser to do (TD §3.1 "Backend → browser").
create table sync_ops (
  -- Also the device's cursor. Ids only become visible in order because every
  -- transaction that adds some holds the bookmark write lock.
  id          bigint      not null generated always as identity,
  device_id   uuid        not null,
  type        text        not null,
  -- Not a foreign key: a `remove` must still reach the browser after the trash is emptied.
  bookmark_id uuid        not null,
  -- The fields of the op's type: url, title, nodeId, parentNodeId.
  payload     jsonb       not null,
  status      text        not null default 'pending',
  error       text,
  created_at  timestamptz not null default now(),
  acked_at    timestamptz,

  constraint sync_ops_pk primary key (id),
  constraint sync_ops_device_fk foreign key (device_id) references devices (id) on delete cascade,
  constraint sync_ops_type_check check (type in ('create', 'remove', 'update')),
  constraint sync_ops_status_check check (status in ('pending', 'applied', 'skipped', 'failed')),
  constraint sync_ops_acked_consistent check ((status = 'pending') = (acked_at is null)),
  constraint sync_ops_payload_object check (jsonb_typeof(payload) = 'object')
);

create index sync_ops_pending_idx on sync_ops (device_id, id) where status = 'pending';

-- Events look up the ops of their node, and undo looks up those of its bookmark.
create index sync_ops_node_idx on sync_ops (device_id, (payload ->> 'nodeId'));

create index sync_ops_bookmark_idx on sync_ops (bookmark_id);

-- For a copy the app adds: its folder's path is taken from the other copies in there.
create index placements_parent_idx on placements (source_id, parent_external_id);

-- Single-use, short-lived: a browser WebSocket can't send the session or the token.
create table ws_tickets (
  ticket_hash  bytea       not null,
  -- Who may use it: a browser or a web login.
  device_id    uuid,
  session_hash bytea,
  expires_at   timestamptz not null,
  used_at      timestamptz,

  constraint ws_tickets_pk primary key (ticket_hash),
  constraint ws_tickets_device_fk foreign key (device_id) references devices (id) on delete cascade,
  constraint ws_tickets_session_fk foreign key (session_hash) references sessions (id_hash) on delete cascade,
  constraint ws_tickets_one_owner check (num_nonnulls(device_id, session_hash) = 1),
  constraint ws_tickets_ticket_hash_sha256 check (octet_length(ticket_hash) = 32)
);

create index ws_tickets_expires_at_idx on ws_tickets (expires_at);
