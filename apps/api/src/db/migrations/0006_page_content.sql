-- What a bookmark's page says (TD §4), for search, previews and tagging.
create table page_content (
  bookmark_id  uuid        not null,
  -- 'fetch': from the page itself. 'source': from where the bookmark came, such
  -- as the text of an X post, and never fetched.
  origin       text        not null,
  fetched_at   timestamptz not null default now(),
  http_status  int,
  final_url    text,
  title        text,
  description  text,
  site_name    text,
  favicon_url  text,
  image_url    text,
  excerpt      text,
  -- sha256 of the excerpt.
  content_hash bytea,
  -- Why there is no content, if the page couldn't be read.
  fetch_error  text,
  -- A login, a paywall or a check for bots instead of the page.
  blocked      boolean     not null default false,

  constraint page_content_pk primary key (bookmark_id),
  constraint page_content_bookmark_fk foreign key (bookmark_id) references bookmarks (id) on delete cascade,
  constraint page_content_origin_check check (origin in ('fetch', 'source')),
  constraint page_content_content_hash_sha256 check (octet_length(content_hash) = 32),
  constraint page_content_hash_with_excerpt check ((excerpt is null) = (content_hash is null))
);

create or replace function bookmarks_update_search() returns trigger
language plpgsql
-- `unaccent` lives in public; naming the schema keeps the function safe.
set search_path = pg_catalog
as $$
declare
  page_excerpt text;
begin
  select excerpt into page_excerpt from public.page_content where bookmark_id = new.id;

  new.search_title := public.unaccent('public.unaccent'::regdictionary, lower(new.title));

  new.search :=
    setweight(to_tsvector('simple', new.search_title), 'A') ||
    -- As one word, `docs.example.com` would only match in full.
    setweight(to_tsvector('simple', translate(new.domain, '.-', '  ')), 'B') ||
    setweight(
      to_tsvector('simple', public.unaccent('public.unaccent'::regdictionary, lower(coalesce(page_excerpt, '')))),
      'C'
    );

  return new;
end;
$$;

create function page_content_update_search() returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  -- Fires the bookmark's own trigger, which reads the excerpt. Not a change of
  -- the bookmark, so `updated_at` stays.
  if tg_op = 'INSERT' or new.excerpt is distinct from old.excerpt then
    update public.bookmarks set title = title where id = new.bookmark_id;
  end if;

  return null;
end;
$$;

create trigger page_content_search_trigger
after insert or update of excerpt on page_content
for each row execute function page_content_update_search();
