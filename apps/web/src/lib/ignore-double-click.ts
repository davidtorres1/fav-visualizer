/** The longest that systems usually wait for the second click. */
const DOUBLE_CLICK_MS = 500;

/**
 * Call it when a click takes away what was clicked. The second click of a double
 * click would otherwise hit whatever is there then, such as "Log out" or the next row.
 */
export function ignoreRestOfDoubleClick() {
  // Tests may be over, and the page with them, before the time is.
  const { document: openDocument } = window;

  const ignoreRepeatedClick = (clickEvent: MouseEvent) => {
    if (clickEvent.detail > 1) {
      clickEvent.preventDefault();
      clickEvent.stopPropagation();
    }
  };

  // Its mousedown too: that would take the focus.
  openDocument.addEventListener('mousedown', ignoreRepeatedClick, { capture: true });
  openDocument.addEventListener('click', ignoreRepeatedClick, { capture: true });

  setTimeout(() => {
    openDocument.removeEventListener('mousedown', ignoreRepeatedClick, { capture: true });
    openDocument.removeEventListener('click', ignoreRepeatedClick, { capture: true });
  }, DOUBLE_CLICK_MS);
}
