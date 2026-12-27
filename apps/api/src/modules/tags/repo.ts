import type { BookmarkTag } from '@fav/shared';
import type { Db } from '../../db/client.ts';

export interface TagRow {
  id: string;
  name: string;
  createdBy: 'llm' | 'user';
  isBlocked: boolean;
  aliases: string[];
  count: number;
}

/** What a name stands for: a tag with that name, or with that alias. */
export interface NamedTag {
  wantedName: string;
  id: string;
  name: string;
  isBlocked: boolean;
}

export function tagsRepo(db: Db) {
  return {
    async list(tagId?: string): Promise<TagRow[]> {
      return db<TagRow[]>`
        select t.id, t.name, t.created_by, t.blocked_at is not null as is_blocked,
               array(select a.alias from tag_aliases a where a.tag_id = t.id order by a.alias) as aliases,
               (
                 select count(*)::int
                 from bookmark_tags bt
                 join bookmarks b on b.id = bt.bookmark_id
                 where bt.tag_id = t.id and b.status = 'active'
               ) as count
        from tags t
        ${tagId === undefined ? db`` : db`where t.id = ${tagId}`}
        order by t.name`;
    },

    async findByNames(wantedNames: string[]): Promise<NamedTag[]> {
      return db<NamedTag[]>`
        select wanted_name, t.id, t.name, t.blocked_at is not null as is_blocked
        from unnest(${wantedNames}::text[]) as wanted_name
        left join tag_aliases a on a.alias = wanted_name
        join tags t on t.name = wanted_name or t.id = a.tag_id`;
    },

    async listUserTags(bookmarkIds: string[]): Promise<{ bookmarkId: string; tagId: string }[]> {
      return db<{ bookmarkId: string; tagId: string }[]>`
        select bookmark_id, tag_id from bookmark_tags
        where bookmark_id = any(${bookmarkIds}::uuid[]) and source = 'user'`;
    },

    async listExclusions(bookmarkIds: string[]): Promise<{ bookmarkId: string; tagId: string }[]> {
      return db<{ bookmarkId: string; tagId: string }[]>`
        select bookmark_id, tag_id from bookmark_tag_exclusions where bookmark_id = any(${bookmarkIds}::uuid[])`;
    },

    async deleteLlmLinks(bookmarkIds: string[]) {
      await db`delete from bookmark_tags where bookmark_id = any(${bookmarkIds}::uuid[]) and source = 'llm'`;
    },

    async insertLlmLinks(tagLinks: { bookmarkId: string; tagId: string }[], createdAt: Date) {
      if (tagLinks.length > 0) {
        const linkRows = tagLinks.map((tagLink) => ({ ...tagLink, source: 'llm', createdAt }));

        await db`insert into bookmark_tags ${db(linkRows, 'bookmarkId', 'tagId', 'source', 'createdAt')}`;
      }
    },

    async insert(newTags: { id: string; name: string }[], createdBy: 'llm' | 'user', createdAt: Date) {
      if (newTags.length > 0) {
        const tagRows = newTags.map((newTag) => ({ ...newTag, createdBy, createdAt }));

        await db`insert into tags ${db(tagRows, 'id', 'name', 'createdBy', 'createdAt')}`;
      }
    },

    async rename(tagId: string, newName: string) {
      await db`update tags set name = ${newName} where id = ${tagId}`;
    },

    async addAlias(tagId: string, alias: string) {
      await db`insert into tag_aliases (alias, tag_id) values (${alias}, ${tagId})`;
    },

    async removeAlias(alias: string) {
      await db`delete from tag_aliases where alias = ${alias}`;
    },

    /** Everything of the first tag goes to the second, which is what remains. */
    async merge(sourceTagId: string, targetTagId: string) {
      // Not where the user took the second one off. A tag of the user's own counts more than that.
      await db`
        insert into bookmark_tags (bookmark_id, tag_id, source, created_at)
        select bt.bookmark_id, ${targetTagId}, bt.source, bt.created_at
        from bookmark_tags bt
        where bt.tag_id = ${sourceTagId}
          and (
            bt.source = 'user'
            or not exists (
              select 1 from bookmark_tag_exclusions e
              where e.bookmark_id = bt.bookmark_id and e.tag_id = ${targetTagId}
            )
          )
        on conflict on constraint bookmark_tags_pk do update set source = 'user'
        where excluded.source = 'user'`;

      await db`
        insert into bookmark_tag_exclusions (bookmark_id, tag_id)
        select e.bookmark_id, ${targetTagId} from bookmark_tag_exclusions e where e.tag_id = ${sourceTagId}
        on conflict on constraint bookmark_tag_exclusions_pk do nothing`;

      await db`
        delete from bookmark_tag_exclusions e
        where e.tag_id = ${targetTagId}
          and exists (
            select 1 from bookmark_tags bt where bt.bookmark_id = e.bookmark_id and bt.tag_id = ${targetTagId}
          )`;

      await db`update tag_aliases set tag_id = ${targetTagId} where tag_id = ${sourceTagId}`;

      await db`delete from tags where id = ${sourceTagId}`;
    },

    async delete(tagId: string) {
      await db`delete from tags where id = ${tagId}`;
    },

    /** Keeps the tag and its aliases, so that none of the names is used again. */
    async block(tagId: string, blockedAt: Date) {
      await db`update tags set blocked_at = ${blockedAt} where id = ${tagId}`;

      await db`delete from bookmark_tags where tag_id = ${tagId}`;

      await db`delete from bookmark_tag_exclusions where tag_id = ${tagId}`;
    },

    async listOfBookmark(bookmarkId: string): Promise<BookmarkTag[]> {
      return db<BookmarkTag[]>`
        select t.id, t.name, bt.source
        from bookmark_tags bt
        join tags t on t.id = bt.tag_id
        where bt.bookmark_id = ${bookmarkId}
        order by t.name`;
    },

    /** Tags of the user's own, also if the user had taken them off before. */
    async link(bookmarkId: string, tagIds: string[], createdAt: Date) {
      await db`
        delete from bookmark_tag_exclusions where bookmark_id = ${bookmarkId} and tag_id = any(${tagIds}::uuid[])`;

      await db`
        insert into bookmark_tags (bookmark_id, tag_id, source, created_at)
        select ${bookmarkId}, tag_id, 'user', ${createdAt} from unnest(${tagIds}::uuid[]) as tag_id`;
    },

    /** And remembers that the user did it. */
    async unlink(bookmarkId: string, tagIds: string[]) {
      await db`delete from bookmark_tags where bookmark_id = ${bookmarkId} and tag_id = any(${tagIds}::uuid[])`;

      await db`
        insert into bookmark_tag_exclusions (bookmark_id, tag_id)
        select ${bookmarkId}, tag_id from unnest(${tagIds}::uuid[]) as tag_id
        on conflict on constraint bookmark_tag_exclusions_pk do nothing`;
    },
  };
}
