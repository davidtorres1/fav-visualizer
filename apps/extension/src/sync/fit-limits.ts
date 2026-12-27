// The server refuses a whole request over one value outside the shared schemas'
// limits, so everything is fitted to them first. Lengths count UTF-16 units,
// which is never less than what the schemas count.

const MAX_URL_LENGTH = 4_096;

const MAX_TITLE_LENGTH = 1_000;

const MAX_FOLDER_DEPTH = 100;

const EARLIEST_DATE = Date.parse('0001-01-01T00:00:00.000Z');

const LATEST_DATE = Date.parse('9999-12-31T23:59:59.999Z');

/** A cut URL would be another page, so a bookmark with a longer one isn't synced at all. */
export function isUrlSyncable(url: string): boolean {
  return url.length > 0 && url.length <= MAX_URL_LENGTH;
}

export function fitTitle(title: string): string {
  // toWellFormed: cutting may leave half an emoji.
  return title.length > MAX_TITLE_LENGTH ? title.slice(0, MAX_TITLE_LENGTH).toWellFormed() : title;
}

export function fitFolderPath(folderNames: string[]): string[] {
  return folderNames.slice(0, MAX_FOLDER_DEPTH).map(fitTitle);
}

/** Imported bookmarks can have a missing or an impossible date. */
export function fitDate(dateMs: number | undefined): string {
  const knownDateMs = dateMs ?? Date.now();

  return new Date(Math.min(Math.max(knownDateMs, EARLIEST_DATE), LATEST_DATE)).toISOString();
}
