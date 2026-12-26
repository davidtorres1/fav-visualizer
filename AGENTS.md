# AGENTS.md

Rules for agents working in this repository.

## Code style

### Blank line between statements

Separate every statement from the next one with a blank line. Code reads as a
series of small steps, and each step gets room to breathe.

```ts
const config = loadConfig();

const db = createDb(config, 'fav-api');

if (!db) throw new Error('No database');

return db;
```

Keep lines together only when they are extremely related:

- **Imports:** the import block stays as one block.
- **A value and its type of the same name:** `export const Uuid = …;` followed by
  `export type Uuid = Static<typeof Uuid>;`.
- **A run of the same kind of statement over parallel data:** class field
  declarations, `this.x = x` assignments in a constructor, a series of fixture
  writes, or a series of assertions on the same result.
- **A comment and the code it describes:** no blank line between them.

This rule is about statements, not physical lines: never split a single
statement that spans several lines (a multi-line call, object literal, chained
call or template string). There is also no blank line right after an opening
`{` or right before a closing `}`.
