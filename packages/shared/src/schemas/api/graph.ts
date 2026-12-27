import { Type, type Static } from 'typebox';
import { Uuid } from '../common.ts';

/** The bookmarks that share a tag. */
export const GraphCluster = Type.Object(
  { tagId: Uuid, name: Type.String(), size: Type.Integer({ minimum: 1 }) },
  { additionalProperties: false },
);
export type GraphCluster = Static<typeof GraphCluster>;

/** Two tags with bookmarks in common, and how many. Each pair is listed once. */
export const GraphEdge = Type.Object(
  { a: Uuid, b: Uuid, weight: Type.Integer({ minimum: 1 }) },
  { additionalProperties: false },
);
export type GraphEdge = Static<typeof GraphEdge>;

/** `GET /v1/graph`. Without the trash. */
export const GraphResponse = Type.Object(
  {
    clusters: Type.Array(GraphCluster),
    edges: Type.Array(GraphEdge),
    /** How many bookmarks have no tag. */
    untagged: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type GraphResponse = Static<typeof GraphResponse>;

/** The query of `GET /v1/graph/clusters/:tagId`. */
export const ClusterQuery = Type.Object(
  { cursor: Type.Optional(Type.String()), limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })) },
  { additionalProperties: false },
);
export type ClusterQuery = Static<typeof ClusterQuery>;
