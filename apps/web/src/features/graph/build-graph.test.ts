import type { GraphResponse } from '@fav/shared';
import { expect, test } from 'vitest';
import { buildGraph } from './build-graph.ts';

const makeResponse = (sizes: number[], edges: [from: number, to: number, weight: number][]): GraphResponse => ({
  clusters: sizes.map((size, index) => ({ tagId: `tag-${index}`, name: `Tag ${index}`, size })),
  edges: edges.map(([from, to, weight]) => ({ a: `tag-${from}`, b: `tag-${to}`, weight })),
  untagged: 0,
});

test('has a dot for each cluster and a line for each pair', () => {
  const clusterGraph = buildGraph(makeResponse([100, 10, 10, 1], [[0, 1, 8], [1, 2, 2]]));

  expect(clusterGraph.order).toBe(4);
  expect(clusterGraph.size).toBe(2);
  expect(clusterGraph.getNodeAttribute('tag-3', 'label')).toBe('Tag 3');

  const dotSizes = clusterGraph.mapNodes((_tagId, { size }) => size);

  expect(dotSizes[0]).toBeGreaterThan(dotSizes[1]!);
  expect(dotSizes[1]).toBe(dotSizes[2]);
  expect(dotSizes[2]).toBeGreaterThan(dotSizes[3]!);

  const [heavyLine, lightLine] = clusterGraph.mapEdges((_edgeId, { size }) => size);

  expect(heavyLine).toBeGreaterThan(lightLine!);
});

test('puts every dot in a place of its own, always the same', () => {
  const graphResponse = makeResponse([5, 4, 3, 2, 1], [[0, 1, 3], [2, 3, 1]]);

  const readPlaces = () => buildGraph(graphResponse).mapNodes((_tagId, { x, y }) => `${x} ${y}`);

  const places = readPlaces();

  expect(new Set(places).size).toBe(5);
  expect(places.join()).not.toMatch(/NaN|Infinity/);
  expect(readPlaces()).toEqual(places);
});

test('tags that share bookmarks are closer than those that do not', () => {
  const clusterGraph = buildGraph(makeResponse([5, 5, 5, 5], [[0, 3, 5], [1, 2, 5]]));

  const measure = (one: string, other: string) => {
    const [from, to] = [clusterGraph.getNodeAttributes(one), clusterGraph.getNodeAttributes(other)];

    return Math.hypot(from.x - to.x, from.y - to.y);
  };

  expect(measure('tag-0', 'tag-3')).toBeLessThan(measure('tag-0', 'tag-1'));
  expect(measure('tag-1', 'tag-2')).toBeLessThan(measure('tag-3', 'tag-2'));
});

test('hides the weakest lines only when there are too many', () => {
  const allPairs = Array.from({ length: 10 }, (_, from) =>
    Array.from({ length: 10 - from - 1 }, (_unused, offset): [number, number, number] => [
      from,
      from + offset + 1,
      from === 0 ? 5 : 1,
    ]),
  ).flat();

  const countWeak = (edges: [number, number, number][]) =>
    buildGraph(makeResponse(Array<number>(10).fill(1), edges)).filterEdges((_edgeId, { isWeak }) => isWeak).length;

  expect(countWeak(allPairs)).toBe(36);
  expect(countWeak(allPairs.slice(0, 12))).toBe(0);
  // All the same: none is weaker than the others.
  expect(countWeak(allPairs.map(([from, to]) => [from, to, 1]))).toBe(0);
});

test('nothing gives an empty map', () => {
  expect(buildGraph(makeResponse([], [])).order).toBe(0);
  expect(buildGraph(makeResponse([3], [])).order).toBe(1);
});
