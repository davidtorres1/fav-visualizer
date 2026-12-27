-- Search over bookmarks (TD §4): words through `search`, typos and parts of
-- words through the trigram indexes.

alter table bookmarks add column search tsvector not null default '';

-- 'simple' keeps words as they are: titles come in more than one language, and
-- stemming one of them as another loses matches.
create function bookmarks_update_search() returns trigger
language plpgsql
-- pg_catalog only, so that the function means the same whoever fires it.
set search_path = pg_catalog
as $$
begin
  new.search :=
    setweight(to_tsvector('simple', new.title), 'A') ||
    -- As one word, `docs.example.com` would only match in full.
    setweight(to_tsvector('simple', translate(new.domain, '.-', '  ')), 'B');

  return new;
end;
$$;

create trigger bookmarks_search_trigger
before insert or update of title, domain on bookmarks
for each row execute function bookmarks_update_search();

-- Fires the trigger for the existing rows. Not a change of the bookmark, so
-- `updated_at` stays.
update bookmarks set title = title;

create index bookmarks_search_idx on bookmarks using gin (search);

create index bookmarks_title_trgm_idx on bookmarks using gin (title gin_trgm_ops);

create index bookmarks_url_trgm_idx on bookmarks using gin (normalized_url gin_trgm_ops);
