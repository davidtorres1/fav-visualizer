import fastifyCookie, { type CookieSerializeOptions } from '@fastify/cookie';
import type { FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { AuthService } from '../modules/auth/service.ts';
import type { DevicesService } from '../modules/devices/service.ts';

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
 * extension with its device token. One never works in place of the other.
 */
export type RouteAuth = 'none' | 'session' | 'device';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Required on every route; the app doesn't start without it. */
    auth?: RouteAuth;
  }

  interface FastifyRequest {
    /** The calling device. Only set on routes with `auth: 'device'`; reading it elsewhere throws. */
    deviceId: string;
  }
}

/** Enforces each route's `config.auth` before its body is even parsed. */
export const authPlugin = fp<{ authService: AuthService; devicesService: DevicesService }>(
  async (app, { authService, devicesService }) => {
    await app.register(fastifyCookie);

    const deviceIds = new WeakMap<FastifyRequest, string>();

    app.decorateRequest('deviceId', {
      getter() {
        const deviceId = deviceIds.get(this);

        if (deviceId === undefined) {
          throw new Error('request.deviceId is only available on routes with auth: device');
        }

        return deviceId;
      },
    });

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

      if (request.routeOptions.config.auth === 'device') {
        deviceIds.set(request, await devicesService.requireDevice(readBearerToken(request)));

        return;
      }

      await authService.requireSession(request.cookies[SESSION_COOKIE]);
    });
  },
  { name: 'auth' },
);

function readBearerToken(request: FastifyRequest): string | undefined {
  return /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
}
