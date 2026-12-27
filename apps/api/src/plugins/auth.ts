import fastifyCookie, { type CookieSerializeOptions } from '@fastify/cookie';
import fp from 'fastify-plugin';
import type { AuthService } from '../modules/auth/service.ts';

export const SESSION_COOKIE = 'fav_session';

export const sessionCookieOptions = {
  path: '/',
  httpOnly: true,
  // Browsers also accept Secure cookies on http://localhost, so dev needs no exception.
  secure: true,
  sameSite: 'lax',
} satisfies CookieSerializeOptions;

/** Who may call a route: anyone, or the web app with a session cookie. */
export type RouteAuth = 'none' | 'session';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Required on every route; the app doesn't start without it. */
    auth?: RouteAuth;
  }
}

/** Enforces each route's `config.auth` before its body is even parsed. */
export const authPlugin = fp<{ authService: AuthService }>(
  async (app, { authService }) => {
    await app.register(fastifyCookie);

    app.addHook('onRoute', (routeOptions) => {
      if (!routeOptions.config?.auth) {
        throw new Error(`${String(routeOptions.method)} ${routeOptions.url} doesn't declare config.auth`);
      }
    });

    app.addHook('onRequest', async (request) => {
      // The 404 handler has no route config, and nothing to protect.
      if (request.is404 || request.routeOptions.config.auth === 'none') {
        return;
      }

      await authService.requireSession(request.cookies[SESSION_COOKIE]);
    });
  },
  { name: 'auth' },
);
