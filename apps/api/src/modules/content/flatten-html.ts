/** Without a closing tag, or often written without one. These don't make a page deeper. */
const UNCOUNTED_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
  'colgroup', 'dd', 'dt', 'li', 'optgroup', 'option', 'p', 'rp', 'rt', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr',
]);

/** Takes the tags out that are deeper than this, by a quick estimate. Their text stays. */
export function flattenHtml(html: string, maxDepth: number): string {
  let depth = 0;

  return (
    html
      // Not a tag. Each would become a piece of text by itself, which is slow if there are many.
      .replace(/<(?![a-z/!?])/gi, '')
      .replace(/<(\/?)([a-z][a-z0-9-]*)/gi, (tagStart: string, slash: string, tagName: string) => {
        if (UNCOUNTED_TAGS.has(tagName.toLowerCase())) {
          return tagStart;
        }

        const tagDepth = slash ? depth : depth + 1;

        depth = slash ? Math.max(depth - 1, 0) : depth + 1;

        // One that shows nothing, contains nothing and separates no words.
        return tagDepth > maxDepth ? '<wbr' : tagStart;
      })
  );
}
