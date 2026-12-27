import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeTagName } from './normalize-tag-name.ts';

test('one spelling for each name', () => {
  const expectedNames: [rawName: string, tagName: string][] = [
    ['React Hooks', 'react-hook'],
    ['  Databases ', 'database'],
    ['Machine   Learning', 'machine-learning'],
    ['machine_learning', 'machine-learning'],
    ['#Recipes', 'recipe'],
    ['CI/CD', 'ci-cd'],
    ['Women’s Health', 'womens-health'],
    ['Libraries', 'library'],
    ['Movies', 'movie'],
    ['Cookies', 'cookie'],
    ['Searches', 'search'],
    ['Boxes', 'box'],
    ['Classes', 'class'],
    ['Heroes', 'hero'],
    ['Shoes', 'shoe'],
    ['Caches', 'cache'],
    ['Videos', 'video'],
    ['Ideas', 'idea'],
    ['Archives', 'archive'],
    ['Houses', 'house'],
    ['APIs', 'api'],
    ['Emojis', 'emoji'],
    ['Menus', 'menu'],
    ['Children', 'child'],
    // Not plurals.
    ['CSS', 'css'],
    ['news', 'news'],
    ['kubernetes', 'kubernetes'],
    ['AWS', 'aws'],
    ['Redis', 'redis'],
    ['Economics', 'economics'],
    ['macOS', 'macos'],
    ['Status', 'status'],
    // Signs that belong to the name.
    ['C++', 'c++'],
    ['C#', 'c#'],
    ['Node.js', 'node.js'],
    ['.NET', '.net'],
    ['etc.', 'etc'],
    // Other languages and widths.
    ['Diseño Gráfico', 'diseño-gráfico'],
    ['日本語', '日本語'],
    ['ＣＳＳ', 'css'],
  ];

  for (const [rawName, tagName] of expectedNames) {
    assert.equal(normalizeTagName(rawName), tagName, rawName);
    assert.equal(normalizeTagName(tagName), tagName, `${tagName}, again`);
  }
});

test('refuses names with nothing in them, and very long ones', () => {
  for (const emptyName of ['', '   ', '#', '--', '...', '\u200b', '🎉']) {
    assert.equal(normalizeTagName(emptyName), null, JSON.stringify(emptyName));
  }

  assert.equal(normalizeTagName('a'.repeat(51)), null);
  assert.equal(normalizeTagName('a'.repeat(50)), 'a'.repeat(50));
});
