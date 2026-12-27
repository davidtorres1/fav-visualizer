import { Type, type Static } from 'typebox';

/** A Chrome bookmark node id: a short string, unique within one browser profile. Visible ASCII only. */
export const NodeId = Type.String({ minLength: 1, maxLength: 64, pattern: '^[!-~]+$' });
export type NodeId = Static<typeof NodeId>;

/*
 * One value over these limits gets its whole batch refused, so the extension
 * leaves out bookmarks with a longer URL and cuts longer titles and folder names.
 */

/**
 * A bookmark's URL exactly as the browser has it. Not `HttpUrl`: browsers also
 * hold `javascript:` and `chrome:` bookmarks, which the server accepts and ignores.
 */
export const BrowserUrl = Type.String({ minLength: 1, maxLength: 4096 });
export type BrowserUrl = Static<typeof BrowserUrl>;

/** Folder names from the root down, e.g. `['Bookmarks bar', 'Dev']`. */
export const FolderPath = Type.Array(Type.String({ maxLength: 1000 }), { maxItems: 100 });
export type FolderPath = Static<typeof FolderPath>;
