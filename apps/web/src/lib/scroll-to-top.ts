/** For a list that starts anew. */
export function scrollToTop() {
  if (window.scrollY > 0) {
    window.scrollTo(0, 0);
  }
}
