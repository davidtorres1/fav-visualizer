import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const ConfigSchema = Type.Object({
  NODE_ENV: Type.Enum(['development', 'test', 'production'], { default: 'development' }),
  HOST: Type.String({ minLength: 1, default: '127.0.0.1' }),
  PORT: Type.Integer({ minimum: 1, maximum: 65535, default: 3000 }),
  LOG_LEVEL: Type.Enum([...LOG_LEVELS], { default: 'info' }),
  DATABASE_URL: Type.String({ pattern: '^postgres(ql)?://' }),
});

export type Config = Readonly<Static<typeof ConfigSchema>>;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/**
 * Validates env vars against the schema (TD §6 rule 4). Call once at startup;
 * on failure the error lists every bad or missing key and the process exits.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Only the keys we know: env holds the whole shell environment.
  const raw: Record<string, unknown> = {};

  for (const [key, schema] of Object.entries(ConfigSchema.properties)) {
    const value = env[key];

    if (value === undefined || value === '') continue;

    // Not Value.Convert: it truncates "80.5" to 80 instead of rejecting it.
    raw[key] = Type.IsInteger(schema) ? Number(value) : value;
  }

  const config = Value.Default(ConfigSchema, raw);

  const problems = new Map<string, string>();

  for (const error of Value.Errors(ConfigSchema, config)) {
    if (error.keyword === 'required') {
      for (const key of error.params.requiredProperties) problems.set(key, 'is required');

      continue;
    }

    const key = error.instancePath.slice(1);

    const message =
      error.keyword === 'enum'
        ? `must be one of ${error.params.allowedValues.join(', ')}`
        : error.message;

    if (!problems.has(key)) problems.set(key, message);
  }

  if (problems.size > 0) {
    const lines = [...problems].map(([key, message]) => `  ${key}: ${message}`);

    throw new ConfigError(`Invalid environment:\n${lines.join('\n')}`);
  }

  return Object.freeze(config as Static<typeof ConfigSchema>);
}
