import type { GraphResponse } from '@fav/shared';
import { UndirectedGraph } from 'graphology';
import forceAtlas2 from 'graphology-layout-forceatlas2';

export interface ClusterAttributes {
  label: string;
  x: number;
  y: number;
  /** The radius of its dot. */
  size: number;
}

export interface LinkAttributes {
  weight: number;
  /** The width of its line. */
  size: number;
  /** Not drawn, unless one of its ends is looked at. */
  isWeak: boolean;
}

export type ClusterGraph = UndirectedGraph<ClusterAttributes, LinkAttributes>;

const [SMALLEST_DOT, LARGEST_DOT] = [4, 22];

const [THINNEST_LINE, THICKEST_LINE] = [1, 7];

/** With more lines than this, nobody could tell them apart. */
const LINES_PER_CLUSTER = 3;

const LAYOUT_ITERATIONS = 300;

/** Even turns by this angle never put two points in one direction. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** The answer of the API as a map: tags that share many bookmarks end up close to each other. */
export function buildGraph({ clusters, edges }: GraphResponse): ClusterGraph {
  const clusterGraph: ClusterGraph = new UndirectedGraph();

  const largestSize = Math.max(...clusters.map(({ size }) => size));

  clusters.forEach(({ tagId, name, size }, index) => {
    // From here the layout moves them. Always from the same place, so that the map looks the same each time.
    clusterGraph.addNode(tagId, {
      label: name,
      x: Math.sqrt(index + 1) * Math.cos(index * GOLDEN_ANGLE),
      y: Math.sqrt(index + 1) * Math.sin(index * GOLDEN_ANGLE),
      size: scaleByArea(size / largestSize, SMALLEST_DOT, LARGEST_DOT),
    });
  });

  const heaviestWeight = Math.max(...edges.map(({ weight }) => weight));

  const lightestShown = findLightestShown(
    edges.map(({ weight }) => weight),
    clusters.length * LINES_PER_CLUSTER,
  );

  for (const { a, b, weight } of edges) {
    clusterGraph.addEdge(a, b, {
      weight,
      size: scaleByArea(weight / heaviestWeight, THINNEST_LINE, THICKEST_LINE),
      isWeak: weight < lightestShown,
    });
  }

  if (clusterGraph.order > 1) {
    forceAtlas2.assign(clusterGraph, {
      iterations: LAYOUT_ITERATIONS,
      // Without the strong pull, tags that share nothing would drift out of sight.
      settings: {
        ...forceAtlas2.inferSettings(clusterGraph),
        strongGravityMode: true,
        gravity: 0.05,
        // In full, those that share the most would lie on top of each other.
        edgeWeightInfluence: 0.3,
      },
    });
  }

  return clusterGraph;
}

/** For a share from 0 to 1. The eye compares areas, not widths. */
function scaleByArea(share: number, smallest: number, largest: number): number {
  return smallest + (largest - smallest) * Math.sqrt(share);
}

/** The weight from which at most `maxCount` are left. The heaviest are always shown. */
function findLightestShown(weights: number[], maxCount: number): number {
  const byWeight = [...weights].sort((oneWeight, otherWeight) => otherWeight - oneWeight);

  const firstTooMany = byWeight[maxCount];

  if (firstTooMany === undefined) {
    return 0;
  }

  return Math.min(firstTooMany + 1, byWeight[0]!);
}
