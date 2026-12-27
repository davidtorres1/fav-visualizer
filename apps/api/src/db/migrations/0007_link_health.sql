-- Whether a bookmark's page still answers (TD §4). Every bookmark has a row.
create table link_health (
  bookmark_id          uuid        not null,
  next_check_at        timestamptz not null,
  last_checked_at      timestamptz,
  last_outcome         text,
  consecutive_failures int         not null default 0,
  -- The first of those failures.
  failing_since        timestamptz,
  -- Set once it failed often and long enough to be reviewed.
  flagged_at           timestamptz,
  flagged_reason       text,
  -- The user wants to keep it as it is, until there's another reason.
  dismissed_at         timestamptz,

  constraint link_health_pk primary key (bookmark_id),
  constraint link_health_bookmark_fk foreign key (bookmark_id) references bookmarks (id) on delete cascade,
  constraint link_health_last_outcome_check check (last_outcome in (
    'ok', 'http_error', 'dns_error', 'connection_error', 'timeout', 'offsite_redirect', 'homepage_redirect', 'parked'
  )),
  constraint link_health_flagged_reason_check check (flagged_reason in (
    'dead', 'offsite_redirect', 'parked', 'homepage_redirect'
  )),
  constraint link_health_checked_with_outcome check ((last_checked_at is null) = (last_outcome is null)),
  constraint link_health_failures_have_start check (
    consecutive_failures >= 0 and (consecutive_failures = 0) = (failing_since is null)
  ),
  constraint link_health_flag_has_reason check ((flagged_at is null) = (flagged_reason is null)),
  constraint link_health_dismissed_is_flagged check (dismissed_at is null or flagged_at is not null)
);

create index link_health_next_check_idx on link_health (next_check_at);
create index link_health_flagged_idx on link_health (bookmark_id) where flagged_at is not null and dismissed_at is null;

-- The history, pruned after 90 days.
create table link_checks (
  id          bigint      generated always as identity,
  bookmark_id uuid        not null,
  checked_at  timestamptz not null,
  outcome     text        not null,
  http_status int,
  final_url   text,
  duration_ms int         not null,

  constraint link_checks_pk primary key (id),
  constraint link_checks_bookmark_fk foreign key (bookmark_id) references bookmarks (id) on delete cascade,
  constraint link_checks_outcome_check check (outcome in (
    'ok', 'http_error', 'dns_error', 'connection_error', 'timeout', 'offsite_redirect', 'homepage_redirect', 'parked'
  ))
);

-- For deleting a bookmark, and for the pruning.
create index link_checks_bookmark_idx on link_checks (bookmark_id);
create index link_checks_checked_at_idx on link_checks (checked_at);

-- The bookmarks from before this, spread over a week, and those of one site too.
insert into link_health (bookmark_id, next_check_at)
select id, now() + interval '7 days' * (row_number() over (order by random()) - 0.5) / count(*) over ()
from bookmarks;
