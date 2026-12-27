import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { LoginRequest } from '@fav/shared';
import { Type } from 'typebox';
import { SESSION_COOKIE, sessionCookieOptions } from '../../plugins/auth.ts';
import type { AuthService } from './service.ts';

export const authRoutes: FastifyPluginAsyncTypebox<{ authService: AuthService }> = async (app, { authService }) => {
  app.post(
    '/v1/auth/login',
    {
      config: { auth: 'none', rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { body: LoginRequest, response: { 204: Type.Null() } },
    },
    async (request, reply) => {
      const { sessionSecret, expiresAt } = await authService.login(request.body.password);

      return reply
        .setCookie(SESSION_COOKIE, sessionSecret, { ...sessionCookieOptions, expires: expiresAt })
        .code(204)
        .send(null);
    },
  );

  // Open to everyone, so logging out also works after the session expired.
  app.post(
    '/v1/auth/logout',
    { config: { auth: 'none' }, schema: { response: { 204: Type.Null() } } },
    async (request, reply) => {
      const sessionSecret = request.cookies[SESSION_COOKIE];

      if (sessionSecret) {
        await authService.logout(sessionSecret);
      }

      return reply.clearCookie(SESSION_COOKIE, sessionCookieOptions).code(204).send(null);
    },
  );

  app.get(
    '/v1/auth/me',
    { config: { auth: 'session' }, schema: { response: { 204: Type.Null() } } },
    async (_request, reply) => reply.code(204).send(null),
  );
};
