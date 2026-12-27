import { Type, type Static } from 'typebox';

/** `POST /v1/auth/login`. One password, no user accounts (TD §3 "auth"). */
export const LoginRequest = Type.Object(
  { password: Type.String({ minLength: 1, maxLength: 1024 }) },
  { additionalProperties: false },
);
export type LoginRequest = Static<typeof LoginRequest>;
