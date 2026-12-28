import { Type, type Static, type TObject } from 'typebox';
import { Value } from 'typebox/value';

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const PostgresUrl = Type.String({ pattern: '^postgres(ql)?://' });
const LogLevel = Type.Enum([...LOG_LEVELS], { default: 'info' });

const ConfigSchema = Type.Object({
  NODE_ENV: Type.Enum(['development', 'test', 'production'], { default: 'development' }),
  HOST: Type.String({ minLength: 1, default: '127.0.0.1' }),
  PORT: Type.Integer({ minimum: 1, maximum: 65535, default: 3000 }),
  LOG_LEVEL: LogLevel,
  DATABASE_URL: PostgresUrl,
  /** The web app password (TD §3 "auth"), printed by `password:hash`. */
  APP_PASSWORD_HASH: Type.String({ pattern: '^\\$argon2id\\$v=\\d+\\$m=\\d+,t=\\d+,p=\\d+\\$[A-Za-z0-9+/]+\\$[A-Za-z0-9+/]+$' }),
  /** Who chooses tags: the paid API, or the installed Claude Code with its subscription. */
  TAGGING_PROVIDER: Type.Enum(['api', 'claude-code'], { default: 'api' }),
  /** For `claude-code`: the command, or its full path when it's not in PATH. */
  CLAUDE_CODE_PATH: Type.String({ minLength: 1, default: 'claude' }),
  /** For `api`. Without it, the worker chooses no tags. */
  ANTHROPIC_API_KEY: Type.Optional(Type.String({ minLength: 1 })),
});

export type Config = Readonly<Static<typeof ConfigSchema>>;

/** `pnpm db:migrate` connects as the owner role, so it needs its own URL (TD §4.1 "Roles"). */
const MigrationConfigSchema = Type.Object({
  LOG_LEVEL: LogLevel,
  MIGRATION_DATABASE_URL: PostgresUrl,
});

export type MigrationConfig = Readonly<Static<typeof MigrationConfigSchema>>;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/**
 * Validates env vars against the schema (TD §6 rule 4). Call once at startup;
 * on failure the error lists every bad or missing key and the process exits.
 */
export function loadConfig(processEnv: NodeJS.ProcessEnv = process.env): Config {
  return parseEnv(ConfigSchema, processEnv);
}

export function loadMigrationConfig(processEnv: NodeJS.ProcessEnv = process.env): MigrationConfig {
  return parseEnv(MigrationConfigSchema, processEnv);
}

function parseEnv<EnvSchema extends TObject>(
  envSchema: EnvSchema,
  processEnv: NodeJS.ProcessEnv,
): Readonly<Static<EnvSchema>> {
  // Only the keys we know: processEnv holds the whole shell environment.
  const knownEnvValues: Record<string, unknown> = {};

  for (const [envKey, propertySchema] of Object.entries(envSchema.properties)) {
    const envValue = processEnv[envKey];

    if (envValue === undefined || envValue === '') {
      continue;
    }

    // Not Value.Convert: it truncates "80.5" to 80 instead of rejecting it.
    knownEnvValues[envKey] = Type.IsInteger(propertySchema) ? Number(envValue) : envValue;
  }

  const configWithDefaults = Value.Default(envSchema, knownEnvValues);

  const problemsByKey = new Map<string, string>();

  for (const validationError of Value.Errors(envSchema, configWithDefaults)) {
    if (validationError.keyword === 'required') {
      for (const missingKey of validationError.params.requiredProperties) {
        problemsByKey.set(missingKey, 'is required');
      }

      continue;
    }

    const invalidKey = validationError.instancePath.slice(1);

    const problemMessage =
      validationError.keyword === 'enum'
        ? `must be one of ${validationError.params.allowedValues.join(', ')}`
        : validationError.message;

    if (!problemsByKey.has(invalidKey)) {
      problemsByKey.set(invalidKey, problemMessage);
    }
  }

  if (problemsByKey.size > 0) {
    const problemLines = [...problemsByKey].map(([envKey, problemMessage]) => `  ${envKey}: ${problemMessage}`);

    throw new ConfigError(`Invalid environment:\n${problemLines.join('\n')}`);
  }

  return Object.freeze(configWithDefaults as Static<EnvSchema>);
}
