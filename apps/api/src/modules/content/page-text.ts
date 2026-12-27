// What this module needs of the DOM: the API doesn't have its types.

export interface PageNode {
  nodeType: number;
  nodeName: string;
  nodeValue: string | null;
  childNodes: Iterable<PageNode>;
}

export interface PageElement extends PageNode {
  textContent: string | null;
  getAttribute: (attributeName: string) => string | null;
  attributes: Iterable<{ name: string; value: string }>;
  setAttribute: (attributeName: string, attributeValue: string) => void;
  closest: (selector: string) => PageElement | null;
}

export interface PageDocument {
  documentElement: PageElement | null;
  querySelector: (selector: string) => PageElement | null;
  querySelectorAll: (selector: string) => Iterable<PageElement>;
}

const ELEMENT_NODE = 1;

const TEXT_NODE = 3;

const UNREADABLE_ELEMENTS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'OBJECT', 'SELECT', 'BUTTON', 'TEXTAREA', 'HEAD',
  'TITLE',
]);

/** Around the content, on every page of a site. */
const SITE_ELEMENTS = new Set(['NAV', 'HEADER', 'FOOTER', 'ASIDE']);

/** These don't separate words. */
const INLINE_ELEMENTS = new Set([
  'A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'CODE', 'DEL', 'DFN', 'EM', 'FONT', 'I', 'INS', 'KBD', 'LABEL', 'MARK', 'Q',
  'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR', 'WBR',
]);

/**
 * The text of a page or a part of it, up to `maxLength`. Unlike `textContent`,
 * it keeps the words of neighboring blocks apart. No recursion: some pages are
 * nested deeper than the stack.
 */
export function readText(
  rootNode: PageNode,
  { maxLength, withSiteElements = false }: { maxLength: number; withSiteElements?: boolean },
): string {
  const textParts: string[] = [];

  let foundLength = 0;

  // Text to add, or nodes to look into, last one first.
  const waitingParts: (string | PageNode)[] = [rootNode];

  while (waitingParts.length > 0 && foundLength <= maxLength) {
    const nextPart = waitingParts.pop()!;

    if (typeof nextPart === 'string') {
      textParts.push(nextPart);

      continue;
    }

    if (nextPart.nodeType === TEXT_NODE) {
      const nodeText = (nextPart.nodeValue ?? '').replace(/\s+/g, ' ');

      textParts.push(nodeText);

      foundLength += nodeText.trim().length;

      continue;
    }

    const elementName = nextPart.nodeName.toUpperCase();

    if (
      nextPart.nodeType !== ELEMENT_NODE ||
      UNREADABLE_ELEMENTS.has(elementName) ||
      (!withSiteElements && SITE_ELEMENTS.has(elementName))
    ) {
      continue;
    }

    const separator = INLINE_ELEMENTS.has(elementName) ? '' : ' ';

    waitingParts.push(separator);

    // One by one: a call can't take the children of the largest pages as arguments.
    for (const childNode of [...nextPart.childNodes].reverse()) {
      waitingParts.push(childNode);
    }

    waitingParts.push(separator);
  }

  return cutText(textParts.join(''), maxLength);
}

/** On one line, and never ending in half an emoji. */
export function cutText(text: string, maxLength: number): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd();
}

/** Whether a page has more elements, or deeper ones, than this. */
export function isLargerThan(rootNode: PageNode, { maxElements, maxDepth }: { maxElements: number; maxDepth: number }) {
  let elementCount = 0;

  const waitingNodes = [{ node: rootNode, depth: 0 }];

  while (waitingNodes.length > 0) {
    const { node, depth } = waitingNodes.pop()!;

    elementCount += 1;

    if (elementCount > maxElements || depth > maxDepth) {
      return true;
    }

    for (const childNode of node.childNodes) {
      if (childNode.nodeType === ELEMENT_NODE) {
        waitingNodes.push({ node: childNode, depth: depth + 1 });
      }
    }
  }

  return false;
}
