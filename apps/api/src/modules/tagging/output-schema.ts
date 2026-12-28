import { MAX_TAGS_PER_BOOKMARK } from '@fav/shared';
import { Type } from 'typebox';
import { Compile } from 'typebox/compile';

/** By their number in the prompt, which takes fewer tokens than an id and is harder to get wrong. */
export type NumberedTags = Map<number, string[]>;

/** What the API makes the LLM stick to. It knows no lengths, so those are checked here. */
export const OUTPUT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          bookmark: { type: 'integer', description: 'The number of the bookmark' },
          tags: { type: 'array', items: { type: 'string' }, description: `1 to ${MAX_TAGS_PER_BOOKMARK} tags` },
        },
        required: ['bookmark', 'tags'],
        additionalProperties: false,
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
};

/** For Claude Code, which does know lengths, and has the LLM correct what doesn't fit. */
export const STRICT_OUTPUT_JSON_SCHEMA = structuredClone(OUTPUT_JSON_SCHEMA);

Object.assign(STRICT_OUTPUT_JSON_SCHEMA.properties.results.items.properties.tags, {
  minItems: 1,
  maxItems: MAX_TAGS_PER_BOOKMARK,
});

const outputCheck = Compile(
  Type.Object({
    results: Type.Array(
      Type.Object({
        bookmark: Type.Integer(),
        tags: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), {
          minItems: 1,
          maxItems: MAX_TAGS_PER_BOOKMARK,
        }),
      }),
    ),
  }),
);

/** The tags of bookmarks 1 to `bookmarkCount`, or what is wrong with the answer. */
export function parseOutput(outputText: string, bookmarkCount: number): { tags: NumberedTags } | { problem: string } {
  let parsedOutput: unknown;

  try {
    parsedOutput = JSON.parse(outputText);
  } catch {
    return { problem: 'The answer isn’t JSON.' };
  }

  if (!outputCheck.Check(parsedOutput)) {
    const [firstError] = outputCheck.Errors(parsedOutput);

    return { problem: `The answer has the wrong shape: ${firstError?.instancePath} ${firstError?.message}.` };
  }

  const tagsByNumber: NumberedTags = new Map(parsedOutput.results.map(({ bookmark, tags }) => [bookmark, tags]));

  const missingNumber = Array.from({ length: bookmarkCount }, (_, index) => index + 1).find(
    (bookmarkNumber) => !tagsByNumber.has(bookmarkNumber),
  );

  if (missingNumber !== undefined) {
    return { problem: `The answer has no tags for bookmark ${missingNumber}.` };
  }

  if (parsedOutput.results.length !== bookmarkCount) {
    return { problem: 'The answer has more results than there are bookmarks.' };
  }

  return { tags: tagsByNumber };
}
