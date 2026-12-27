import type { Static, TSchema } from 'typebox';
import { Value } from 'typebox/value';

/**
 * Checks form values with the schema the API uses (TD §6 rule 5). Returns the
 * first problem per field, or null when there are none.
 *
 * `emptyMessages` replaces the schema's wording for a field left empty,
 * or with nothing that shows.
 */
export function findFormErrors<FormSchema extends TSchema>(
  formSchema: FormSchema,
  formValues: unknown,
  emptyMessages: Partial<Record<keyof Static<FormSchema> & string, string>> = {},
): Record<string, string> | null {
  const messagesByField: Record<string, string> = {};

  for (const validationError of Value.Errors(formSchema, formValues)) {
    const fieldName = validationError.instancePath.slice(1);

    // Patterns ask for something that shows, or for a form: their message is for programmers.
    const isEmpty = ['minLength', 'required', 'pattern'].includes(validationError.keyword);

    const customMessage = (emptyMessages as Record<string, string | undefined>)[fieldName];

    messagesByField[fieldName] ??= (isEmpty && customMessage) || `This ${validationError.message}.`;
  }

  return Object.keys(messagesByField).length > 0 ? messagesByField : null;
}
