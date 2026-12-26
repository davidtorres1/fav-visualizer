import { Type, type Static, type TSchema } from 'typebox';

export const Uuid = Type.String({ format: 'uuid' });
export type Uuid = Static<typeof Uuid>;

/** RFC 3339 timestamp, as the API serializes every date. */
export const DateTime = Type.String({ format: 'date-time' });
export type DateTime = Static<typeof DateTime>;

/**
 * An absolute URL. The http(s)-only rule is a domain rule checked in services
 * (`INVALID_URL`, 422), not here, so the client gets the specific code.
 */
export const HttpUrl = Type.String({ format: 'uri', maxLength: 4096 });
export type HttpUrl = Static<typeof HttpUrl>;

export const Title = Type.String({ maxLength: 1000 });
export type Title = Static<typeof Title>;

/** One page of a list endpoint. `nextCursor` is null on the last page. */
export const Paginated = <ItemSchema extends TSchema>(itemSchema: ItemSchema) =>
  Type.Object(
    {
      items: Type.Array(itemSchema),
      nextCursor: Type.Union([Type.String(), Type.Null()]),
    },
    { additionalProperties: false },
  );

export const PageQuery = Type.Object(
  {
    cursor: Type.Optional(Type.String()),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, default: 50 })),
  },
  { additionalProperties: false },
);
export type PageQuery = Static<typeof PageQuery>;
