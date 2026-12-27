import { Type, type Static } from 'typebox';

/** Where bookmarks come from (TD §3.2). Each kind has a `SourceDefinition` in the API. */
export const SourceKind = Type.Union([Type.Literal('browser'), Type.Literal('x')]);
export type SourceKind = Static<typeof SourceKind>;
