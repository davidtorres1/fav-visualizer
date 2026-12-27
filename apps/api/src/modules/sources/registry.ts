import type { SourceKind } from '@fav/shared';
import { browserSource } from './browser.ts';
import type { SourceDefinition, SourceDefinitions, SourceWriteAction } from './source-definition.ts';
import { xSource } from './x.ts';

/** The core modules ask this registry instead of checking kinds (TD §3.2). */
export const sourceDefinitions: SourceDefinitions = {
  browser: browserSource,
  x: xSource,
};

/** Whether the app may make this change at a source of this kind. */
export function canWrite(kind: SourceKind, writeAction: SourceWriteAction): boolean {
  return sourceDefinitions[kind].writes[writeAction];
}

/** The kinds whose copies the app can't delete at the source. */
export function readOnlyKinds(): SourceKind[] {
  return Object.values(sourceDefinitions)
    .filter((sourceDefinition) => !sourceDefinition.writes.remove)
    .map((sourceDefinition) => sourceDefinition.kind);
}

/** The kind that the URL belongs to, wherever it was saved, or null for an ordinary URL. */
export function ownerOfUrl(
  normalizedKey: string,
  definitions: Iterable<SourceDefinition<SourceKind>> = Object.values(sourceDefinitions),
): SourceKind | null {
  for (const sourceDefinition of definitions) {
    if (sourceDefinition.ownsUrl?.(normalizedKey)) {
      return sourceDefinition.kind;
    }
  }

  return null;
}
