/** Creates an element with its properties and children, so the popup needs no framework. */
export function createElement<TagName extends keyof HTMLElementTagNameMap>(
  tagName: TagName,
  properties: Partial<HTMLElementTagNameMap[TagName]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[TagName] {
  const element = Object.assign(document.createElement(tagName), properties);

  // Text is always set as text, never as HTML.
  element.append(...children);

  return element;
}
