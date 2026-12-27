import type { ReadOnlySourceKind } from '@fav/shared';
import type { SourceReader } from './reader.ts';
import { xReader } from './x/reader.ts';

/** One reader per kind: a missing one doesn't compile. */
export const sourceReaders: { [Kind in ReadOnlySourceKind]: SourceReader<Kind> } = { x: xReader };
