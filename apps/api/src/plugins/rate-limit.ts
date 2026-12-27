import fastifyRateLimit from '@fastify/rate-limit';
import fp from 'fastify-plugin';
import { AppError } from '../lib/app-error.ts';

/** Off by default. A route opts in with `config.rateLimit`; `Retry-After` is set on a 429. */
export const rateLimitPlugin = fp(
  async (app) => {
    await app.register(fastifyRateLimit, {
      global: false,
      errorResponseBuilder: (_request, limitContext) =>
        new AppError('RATE_LIMITED', 429, `Too many attempts. Try again in ${limitContext.after}.`),
    });
  },
  { name: 'rate-limit' },
);
