-- Finds "Música" with "musica", and the other way round: accents are taken off
-- here and in the query (search-repo.ts).
create extension if not exists unaccent;

-- The title as it's compared. `unaccent` isn't immutable, so an index can't use it directly.
alter table bookmarks add column search_title text not null default '';

create or replace function bookmarks_update_search() returns trigger
language plpgsql
-- `unaccent` lives in public; naming the schema keeps the function safe.
set search_path = pg_catalog
as $$
begin
  new.search_title := public.unaccent('public.unaccent'::regdictionary, lower(new.title));

  new.search :=
    setweight(to_tsvector('simple', new.search_title), 'A') ||
    -- As one word, `docs.example.com` would only match in full.
    setweight(to_tsvector('simple', translate(new.domain, '.-', '  ')), 'B');

  return new;
end;
$$;

update bookmarks set title = title;

drop index bookmarks_title_trgm_idx;

create index bookmarks_search_title_trgm_idx on bookmarks using gin (search_title gin_trgm_ops);
