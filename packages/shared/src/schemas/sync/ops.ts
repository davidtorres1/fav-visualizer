import { Type, type Static } from 'typebox';
import { Title, Uuid } from '../common.ts';
import { BrowserUrl, NodeId } from './nodes.ts';

export const MAX_OPS_PER_PAGE = 200;

/** Rises with each op, so it's also the cursor of `GET /v1/sync/ops`. */
export const OpId = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
export type OpId = Static<typeof OpId>;

const opBase = { id: OpId, bookmarkId: Uuid };

// Without `additionalProperties: false`: in a union, the serializer fails on an
// extra field instead of dropping it.

export const CreateOp = Type.Object({
  ...opBase,
  type: Type.Literal('create'),
  url: BrowserUrl,
  title: Title,
  /** Without it, or when that folder is gone, it goes into the fav-visualizer folder. */
  parentNodeId: Type.Optional(NodeId),
});
export type CreateOp = Static<typeof CreateOp>;

export const RemoveOp = Type.Object({ ...opBase, type: Type.Literal('remove'), nodeId: NodeId });
export type RemoveOp = Static<typeof RemoveOp>;

export const UpdateOp = Type.Object({ ...opBase, type: Type.Literal('update'), nodeId: NodeId, title: Title });
export type UpdateOp = Static<typeof UpdateOp>;

/** Something the app wants a browser to do (TD §3.1). */
export const Op = Type.Union([CreateOp, RemoveOp, UpdateOp]);
export type Op = Static<typeof Op>;

/** The query of `GET /v1/sync/ops`. */
export const OpsQuery = Type.Object(
  {
    after: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER, default: 0 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_OPS_PER_PAGE, default: 100 })),
  },
  { additionalProperties: false },
);
export type OpsQuery = Static<typeof OpsQuery>;

export const OpsResponse = Type.Object(
  { ops: Type.Array(Op), hasMore: Type.Boolean() },
  { additionalProperties: false },
);
export type OpsResponse = Static<typeof OpsResponse>;

export const OpResult = Type.Object(
  {
    opId: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
    /** `skipped`: there was nothing to do, such as removing a node that is gone. It counts as success. */
    status: Type.Enum(['applied', 'skipped', 'failed']),
    /** The node an applied `create` made. */
    nodeId: Type.Optional(NodeId),
    error: Type.Optional(Type.String({ maxLength: 1000 })),
  },
  { additionalProperties: false },
);
export type OpResult = Static<typeof OpResult>;

/** `POST /v1/sync/ops/ack`. */
export const AckRequest = Type.Object(
  { results: Type.Array(OpResult, { maxItems: MAX_OPS_PER_PAGE }) },
  { additionalProperties: false },
);
export type AckRequest = Static<typeof AckRequest>;
