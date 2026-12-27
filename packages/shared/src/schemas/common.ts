import { Type, type Static, type TSchema } from 'typebox';

// The format alone also allows a `urn:uuid:` prefix, which PostgreSQL refuses.
export const Uuid = Type.String({ format: 'uuid', pattern: '^[0-9a-fA-F-]{36}$' });
export type Uuid = Static<typeof Uuid>;

/** The path params of every `/:id` route. */
export const IdParams = Type.Object({ id: Uuid }, { additionalProperties: false });
export type IdParams = Static<typeof IdParams>;

/**
 * RFC 3339 timestamp, as the API serializes every date. The format alone also
 * allows leap seconds and hour-only offsets, which `new Date()` can't read.
 */
export const DateTime = Type.String({
  format: 'date-time',
  pattern: ':[0-5][0-9](\\.[0-9]+)?([Zz]|[+-][0-9]{2}:[0-9]{2})$',
});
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
