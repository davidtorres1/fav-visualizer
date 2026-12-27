import fastifyCookie, { type CookieSerializeOptions } from '@fastify/cookie';
import type { FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { AuthService } from '../modules/auth/service.ts';
import type { DevicesService } from '../modules/devices/service.ts';
import type { Caller } from '../modules/realtime/tickets.ts';

export const SESSION_COOKIE = 'fav_session';

export const sessionCookieOptions = {
  path: '/',
  httpOnly: true,
  // Browsers also accept Secure cookies on http://localhost, so dev needs no exception.
  secure: true,
  sameSite: 'lax',
} satisfies CookieSerializeOptions;

/**
 * Who may call a route: anyone, the web app with its session cookie, or an
 * extension with its device token. One only works in place of the other on
 * `session_or_device` routes, where a token counts before a cookie.
 */
export type RouteAuth = 'none' | 'session' | 'device' | 'session_or_device';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Required on every route; the app doesn't start without it. */
    auth?: RouteAuth;
  }

  interface FastifyRequest {
    /** The calling device. Only set on routes with `auth: 'device'`; reading it elsewhere throws. */
    deviceId: string;
    /** Who is calling. Reading it on a route with `auth: 'none'` throws. */
    caller: Caller;
  }
}

/** Enforces each route's `config.auth` before its body is even parsed. */
export const authPlugin = fp<{ authService: AuthService; devicesService: DevicesService }>(
  async (app, { authService, devicesService }) => {
    await app.register(fastifyCookie);

    const callers = new WeakMap<FastifyRequest, Caller>();

    app.decorateRequest('deviceId', {
      getter() {
        const caller = callers.get(this);

        if (caller?.type !== 'device') {
          throw new Error('request.deviceId is only available on routes with auth: device');
        }

        return caller.deviceId;
      },
    });

    app.decorateRequest('caller', {
      getter() {
        const caller = callers.get(this);

        if (!caller) {
          throw new Error('request.caller is not available on routes with auth: none');
        }

        return caller;
      },
    });

    app.addHook('onRoute', (routeOptions) => {
      if (!routeOptions.config?.auth) {
        throw new Error(`${String(routeOptions.method)} ${routeOptions.url} doesn't declare config.auth`);
      }
    });

    app.addHook('onRequest', async (request) => {
      // The 404 handler has no route config, and nothing to protect.
      const routeAuth = request.is404 ? 'none' : request.routeOptions.config.auth;

      if (routeAuth === 'none') {
        return;
      }

      const isDeviceCall =
        routeAuth === 'device' || (routeAuth === 'session_or_device' && request.headers.authorization !== undefined);

      callers.set(
        request,
        isDeviceCall
          ? { type: 'device', deviceId: await devicesService.requireDevice(readBearerToken(request)) }
          : { type: 'session', sessionHash: await authService.requireSession(request.cookies[SESSION_COOKIE]) },
      );
    });
  },
  { name: 'auth' },
);

function readBearerToken(request: FastifyRequest): string | undefined {
  return /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
}
