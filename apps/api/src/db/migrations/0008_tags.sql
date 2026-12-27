-- What bookmarks are about (TD §4). Names come from `normalizeTagName`.
create table tags (
  id         uuid        not null,
  name       text        not null,
  created_by text        not null,
  -- Deleted by the user, and not to be created again.
  blocked_at timestamptz,
  created_at timestamptz not null default now(),

  constraint tags_pk primary key (id),
  constraint tags_name_uq unique (name),
  constraint tags_created_by_check check (created_by in ('llm', 'user')),
  constraint tags_name_not_empty check (name <> '')
);

-- Former names, and those of tags merged into this one.
create table tag_aliases (
  alias  text not null,
  tag_id uuid not null,

  constraint tag_aliases_pk primary key (alias),
  constraint tag_aliases_tag_fk foreign key (tag_id) references tags (id) on delete cascade
);

create index tag_aliases_tag_idx on tag_aliases (tag_id);

create table bookmark_tags (
  bookmark_id uuid        not null,
  tag_id      uuid        not null,
  -- The user's own are never changed by the LLM.
  source      text        not null,
  created_at  timestamptz not null default now(),

  constraint bookmark_tags_pk primary key (bookmark_id, tag_id),
  constraint bookmark_tags_bookmark_fk foreign key (bookmark_id) references bookmarks (id) on delete cascade,
  constraint bookmark_tags_tag_fk foreign key (tag_id) references tags (id) on delete cascade,
  constraint bookmark_tags_source_check check (source in ('llm', 'user'))
);

create index bookmark_tags_tag_idx on bookmark_tags (tag_id);

-- Tags the user took off a bookmark, which the LLM doesn't put back.
create table bookmark_tag_exclusions (
  bookmark_id uuid not null,
  tag_id      uuid not null,

  constraint bookmark_tag_exclusions_pk primary key (bookmark_id, tag_id),
  constraint bookmark_tag_exclusions_bookmark_fk foreign key (bookmark_id) references bookmarks (id) on delete cascade,
  constraint bookmark_tag_exclusions_tag_fk foreign key (tag_id) references tags (id) on delete cascade
);

create index bookmark_tag_exclusions_tag_idx on bookmark_tag_exclusions (tag_id);
