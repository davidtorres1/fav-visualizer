import type { GraphResponse } from '@fav/shared';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Sigma from 'sigma';
import { useWideScreen } from '../../lib/use-wide-screen.ts';
import { buildGraph, type ClusterAttributes, type ClusterGraph, type LinkAttributes } from './build-graph.ts';

interface GraphCanvasProps {
  graphResponse: GraphResponse;
  selectedTagId: string | null;
  onSelect: (tagId: string) => void;
}

/** What fades while another cluster is looked at, and what stands out. */
type FocusState = { isFaded: boolean; isFocused: boolean };

const NO_FOCUS: FocusState = { isFaded: false, isFocused: false };

type MapRenderer = Sigma<ClusterAttributes, LinkAttributes, object, FocusState, FocusState>;

/** The map. Only for the eye and the pointer: the list beside it has the same clusters. */
export function GraphCanvas({ graphResponse, selectedTagId, onSelect }: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  const [mapRenderer, setMapRenderer] = useState<MapRenderer | null>(null);

  const [isSupported] = useState(() => document.createElement('canvas').getContext('webgl2') !== null);

  const [hoveredTagId, setHoveredTagId] = useState<string | null>(null);

  const isWideScreen = useWideScreen();

  const isDark = useSyncExternalStore(subscribeToColorScheme, () => matchMedia(DARK_SCHEME).matches);

  const clusterGraph = useMemo(() => buildGraph(graphResponse), [graphResponse]);

  const onSelectRef = useRef(onSelect);

  useEffect(() => {
    onSelectRef.current = onSelect;
  });

  useEffect(() => {
    if (!isSupported) {
      return;
    }

    // On a narrow screen the page scrolls, so one finger has to be left for that.
    const newRenderer = createRenderer(clusterGraph, containerRef.current!, isWideScreen ? 'graph' : 'shared');

    newRenderer.on('enterNode', ({ node }) => {
      setHoveredTagId(node);
    });

    newRenderer.on('leaveNode', () => {
      setHoveredTagId(null);
    });

    newRenderer.on('clickNode', ({ node }) => {
      onSelectRef.current(node);
    });

    setMapRenderer(newRenderer);

    return () => {
      newRenderer.kill();

      setMapRenderer(null);

      setHoveredTagId(null);
    };
    // `isDark`: the colors are read from the page only once.
  }, [clusterGraph, isSupported, isWideScreen, isDark]);

  useEffect(() => {
    if (mapRenderer) {
      showFocus(mapRenderer, clusterGraph, hoveredTagId ?? selectedTagId);
    }
  }, [mapRenderer, clusterGraph, hoveredTagId, selectedTagId]);

  return (
    <div className="graph-map">
      <div ref={containerRef} className="graph-canvas" aria-hidden="true" />
      {!isSupported && <p className="graph-problem">This browser can’t draw the map. The list has the same topics.</p>}
    </div>
  );
}

const DARK_SCHEME = '(prefers-color-scheme: dark)';

function subscribeToColorScheme(onChange: () => void) {
  const mediaQuery = matchMedia(DARK_SCHEME);

  mediaQuery.addEventListener('change', onChange);

  return () => {
    mediaQuery.removeEventListener('change', onChange);
  };
}

function createRenderer(
  clusterGraph: ClusterGraph,
  container: HTMLElement,
  gestureTarget: 'graph' | 'shared',
): MapRenderer {
  const [ink, inkSoft, line, ribbon] = ['--ink', '--ink-soft', '--line', '--ribbon'].map(
    (colorName) => readColor(container, colorName),
  );

  return new Sigma<ClusterAttributes, LinkAttributes, object, FocusState, FocusState>(clusterGraph, container, {
    customNodeState: NO_FOCUS,
    customEdgeState: NO_FOCUS,
    settings: {
      gestureTarget,
      labelRenderedSizeThreshold: 7,
      minCameraRatio: 0.05,
      maxCameraRatio: 2,
    },
    styles: {
      nodes: {
        x: { attribute: 'x' },
        y: { attribute: 'y' },
        size: { attribute: 'size' },
        color: (_cluster, { isFocused }) => (isFocused ? ribbon! : inkSoft!),
        opacity: (_cluster, { isFaded }) => (isFaded ? 0.2 : 1),
        depth: (_cluster, { isFocused }) => (isFocused ? 'topNodes' : 'nodes'),
        cursor: 'pointer',
        label: { attribute: 'label' },
        labelColor: ink!,
        labelSize: 14,
        labelFont: getComputedStyle(container).fontFamily,
        labelVisibility: (_cluster, { isFocused, isFaded }) => (isFocused ? 'visible' : isFaded ? 'hidden' : 'auto'),
      },
      edges: {
        size: { attribute: 'size' },
        color: (_link, { isFocused }) => (isFocused ? ribbon! : line!),
        depth: (_link, { isFocused }) => (isFocused ? 'topEdges' : 'edges'),
        visibility: ({ isWeak }, { isFocused, isFaded }) => (isFaded || (isWeak && !isFocused) ? 'hidden' : 'visible'),
      },
    },
  });
}

/** As the renderer takes it: it knows neither variables nor `light-dark()`. */
function readColor(container: HTMLElement, colorName: string): string {
  const colorProbe = document.createElement('span');

  colorProbe.style.color = `var(${colorName})`;

  container.append(colorProbe);

  const { color } = getComputedStyle(colorProbe);

  colorProbe.remove();

  return color;
}

/** The cluster with this tag and those it shares bookmarks with, and the rest in the background. */
function showFocus(mapRenderer: MapRenderer, clusterGraph: ClusterGraph, focusedTagId: string | null) {
  const hasFocus = focusedTagId !== null && clusterGraph.hasNode(focusedTagId);

  clusterGraph.forEachNode((tagId) => {
    mapRenderer.setNodeState(tagId, {
      isFocused: hasFocus && tagId === focusedTagId,
      isFaded: hasFocus && tagId !== focusedTagId && !clusterGraph.areNeighbors(tagId, focusedTagId),
    });
  });

  clusterGraph.forEachEdge((edgeId, _link, oneTagId, otherTagId) => {
    const isFocused = hasFocus && [oneTagId, otherTagId].includes(focusedTagId);

    mapRenderer.setEdgeState(edgeId, { isFocused, isFaded: hasFocus && !isFocused });
  });
}
