import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TSchema } from 'typebox';
import { Value } from 'typebox/value';

export interface SchemaCase {
  name: string;
  schema: TSchema;
  valid: unknown[];
  /** Label → a value the schema must reject. */
  invalid: Record<string, unknown>;
}

/** Test helper: declares one test per valid and invalid example (TD §8 "Shared package"). */
export function testSchemaCases(schemaCases: SchemaCase[]) {
  for (const { name, schema, valid, invalid } of schemaCases) {
    describe(name, () => {
      for (const [exampleIndex, validExample] of valid.entries()) {
        test(`accepts example ${exampleIndex + 1}`, () => {
          assert.deepEqual([...Value.Errors(schema, validExample)], []);
        });
      }

      for (const [invalidLabel, invalidExample] of Object.entries(invalid)) {
        test(`rejects ${invalidLabel}`, () => {
          assert.equal(Value.Check(schema, invalidExample), false);
        });
      }
    });
  }
}
