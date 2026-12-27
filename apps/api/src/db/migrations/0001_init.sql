-- Trigram search on titles and URLs (TD §4).
create extension if not exists pg_trgm;

-- Web sessions. There are no user accounts, so a session belongs to no one in
-- particular. Only the sha256 of the cookie value is stored.
create table sessions (
  id_hash    bytea       not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),

  constraint sessions_pk primary key (id_hash),
  constraint sessions_id_hash_sha256 check (octet_length(id_hash) = 32)
);

create index sessions_expires_at_idx on sessions (expires_at);
