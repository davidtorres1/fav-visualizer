# X timeline fixtures

What X's web app gets for `x.com/i/bookmarks`, with made-up posts. They were written by hand after X's format, not
recorded: a recording would hold someone's own bookmarks. If X changes its format, copy the new shape from the
browser's network panel (the `Bookmarks` request), replace every id, name and text, and update `parse-timeline.ts`.
