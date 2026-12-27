import { Type } from 'typebox';
import type { SourceDefinition } from './source-definition.ts';

/** Bookmarks of a paired browser, synced both ways by the extension (TD §3.1). */
export const browserSource: SourceDefinition<'browser'> = {
  kind: 'browser',
  writes: { create: true, remove: true, updateTitle: true },
  metadata: Type.Object({}, { additionalProperties: false }),
  linkCheck: true,
  showPlacement: ({ sourceId, sourceName, externalId, folderPath, url, title }) => ({
    kind: 'browser',
    sourceId,
    sourceName,
    nodeId: externalId,
    folderPath,
    url,
    title,
  }),
};
