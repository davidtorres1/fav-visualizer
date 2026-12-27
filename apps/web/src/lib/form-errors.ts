import type { Static, TSchema } from 'typebox';
import { Value } from 'typebox/value';

/**
 * Checks form values with the schema the API uses (TD §6 rule 5). Returns the
 * first problem per field, or null when there are none.
 *
 * `emptyMessages` replaces the schema's wording for a field left empty.
 */
export function findFormErrors<FormSchema extends TSchema>(
  formSchema: FormSchema,
  formValues: unknown,
  emptyMessages: Partial<Record<keyof Static<FormSchema> & string, string>> = {},
): Record<string, string> | null {
  const messagesByField: Record<string, string> = {};

  for (const validationError of Value.Errors(formSchema, formValues)) {
    const fieldName = validationError.instancePath.slice(1);

    const isEmpty = validationError.keyword === 'minLength' || validationError.keyword === 'required';

    const customMessage = (emptyMessages as Record<string, string | undefined>)[fieldName];

    messagesByField[fieldName] ??= (isEmpty && customMessage) || `This ${validationError.message}.`;
  }

  return Object.keys(messagesByField).length > 0 ? messagesByField : null;
}
