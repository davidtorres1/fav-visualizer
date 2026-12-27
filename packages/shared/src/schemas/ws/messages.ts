import { Type, type Static } from 'typebox';
import { Uuid } from '../common.ts';

/** Sent every 20 s: Chrome keeps an extension's worker alive while its socket is in use. */
export const PingMessage = Type.Object({ type: Type.Literal('ping') }, { additionalProperties: false });
export type PingMessage = Static<typeof PingMessage>;

export const ClientMessage = Type.Union([PingMessage]);
export type ClientMessage = Static<typeof ClientMessage>;

/** To a browser: ops are waiting. They're fetched with `GET /v1/sync/ops`, never sent here. */
export const OpsAvailableMessage = Type.Object({ type: Type.Literal('ops_available') });
export type OpsAvailableMessage = Static<typeof OpsAvailableMessage>;

/** Without ids: many changed, or it isn't known which. Everything shown may be outdated. */
export const BookmarksChangedMessage = Type.Object({
  type: Type.Literal('bookmarks_changed'),
  ids: Type.Array(Uuid),
});
export type BookmarksChangedMessage = Static<typeof BookmarksChangedMessage>;

export const TaggingProgressMessage = Type.Object({
  type: Type.Literal('tagging_progress'),
  pending: Type.Integer({ minimum: 0 }),
  done: Type.Integer({ minimum: 0 }),
});
export type TaggingProgressMessage = Static<typeof TaggingProgressMessage>;

export const DevicesChangedMessage = Type.Object({ type: Type.Literal('devices_changed') });
export type DevicesChangedMessage = Static<typeof DevicesChangedMessage>;

/** The answer to a ping. */
export const PongMessage = Type.Object({ type: Type.Literal('pong') });
export type PongMessage = Static<typeof PongMessage>;

/** Everything the server sends. The last three go to the web app only. */
export const ServerMessage = Type.Union([
  PongMessage,
  OpsAvailableMessage,
  BookmarksChangedMessage,
  TaggingProgressMessage,
  DevicesChangedMessage,
]);
export type ServerMessage = Static<typeof ServerMessage>;
