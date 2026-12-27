export const MAX_TAG_NAME_LENGTH = 50;

/** Plurals that the rules below would get wrong. */
const IRREGULAR_SINGULARS = new Map<string, string>(
  Object.entries({
    aliases: 'alias',
    analyses: 'analysis',
    axes: 'axe',
    buses: 'bus',
    caches: 'cache',
    campuses: 'campus',
    canvases: 'canvas',
    children: 'child',
    gases: 'gas',
    headaches: 'headache',
    knives: 'knife',
    leaves: 'leaf',
    lenses: 'lens',
    menus: 'menu',
    niches: 'niche',
    quizzes: 'quiz',
    shelves: 'shelf',
    shoes: 'shoe',
    statuses: 'status',
    viruses: 'virus',
    wolves: 'wolf',
  }),
);

/** They end like a plural, but aren't one. */
const NOT_PLURAL = new Set([
  'alias', 'always', 'atlas', 'axios', 'bias', 'business', 'canvas', 'centos', 'chaos', 'christmas', 'cosmos', 'devops',
  'gas', 'https', 'iaas', 'iris', 'jenkins', 'kairos', 'keras', 'kubernetes', 'lens', 'macos', 'nagios', 'news', 'paas', 'pandas',
  'paris', 'postgres', 'rails', 'redis', 'saas', 'sales', 'series', 'species', 'sports', 'texas', 'travis', 'tvos', 'watchos',
  'windows',
]);

/** Movies and cookies, and not "movy" and "cooky". */
const ENDS_IN_IE =
  /^(?:birdies|bookies|brownies|calories|cookies|foodies|genies|hippies|hoodies|indies|movies|rookies|selfies|smoothies|veggies|zombies)$/;

/**
 * The one spelling of a tag name (TD §3 "Shared"): lowercase, singular, with
 * hyphens between words. Null for a name with nothing in it, or a very long one.
 */
export function normalizeTagName(rawName: string): string | null {
  const words = rawName
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’]/g, '')
    // `c++`, `c#`, `node.js` and `.net` keep their signs.
    .replace(/[^\p{L}\p{M}\p{N}+#.]+/gu, '-')
    .replace(/(?<![\p{L}\p{M}\p{N}+#])[#+]+|\.+(?![\p{L}\p{N}])/gu, '')
    .split('-')
    .filter((word) => word !== '');

  const lastWord = words.pop();

  if (lastWord === undefined) {
    return null;
  }

  const tagName = [...words, toSingular(lastWord)].join('-');

  return /[\p{L}\p{N}]/u.test(tagName) && tagName.length <= MAX_TAG_NAME_LENGTH ? tagName : null;
}

/** By its spelling, as English: a word that isn't may lose an "s", but always the same one. */
function toSingular(word: string): string {
  const irregularSingular = IRREGULAR_SINGULARS.get(word);

  if (irregularSingular !== undefined) {
    return irregularSingular;
  }

  // Short ones are mostly abbreviations: `aws`, `css`, `dns`.
  if (!/^[a-z]{4,}$/.test(word) || NOT_PLURAL.has(word) || /(?:ss|us|sis|nis|ics)$/.test(word) || !word.endsWith('s')) {
    return word;
  }

  if (/[^aeiou]ies$/.test(word) && word.length > 4 && !ENDS_IN_IE.test(word)) {
    return `${word.slice(0, -3)}y`;
  }

  if (/(?:ch|sh|x|ss|zz|[^aeiou]o)es$/.test(word)) {
    return word.slice(0, -2);
  }

  return word.slice(0, -1);
}
