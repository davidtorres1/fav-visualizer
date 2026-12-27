import { Type, type Static } from 'typebox';
import { Uuid } from '../common.ts';

/** A browser folder. Its path is the names from the root down to it. */
export const FolderNode = Type.Cyclic(
  {
    FolderNode: Type.Object(
      {
        name: Type.String(),
        /** Active bookmarks in it and in its subfolders. */
        count: Type.Integer({ minimum: 0 }),
        children: Type.Array(Type.Ref('FolderNode')),
      },
      { additionalProperties: false },
    ),
  },
  'FolderNode',
);
export type FolderNode = Static<typeof FolderNode>;

/** `GET /v1/folders`: the folders of each connected browser. */
export const FolderTrees = Type.Object(
  {
    sources: Type.Array(
      Type.Object(
        { sourceId: Uuid, name: Type.String(), tree: Type.Array(FolderNode) },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type FolderTrees = Static<typeof FolderTrees>;
