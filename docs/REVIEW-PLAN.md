# Review plan (draft)

Every task of `IMPLEMENTATION-PLAN.md` is implemented. This is how to check them, ordered by risk instead of by number.

**Where it stands**

| Tasks | Checked by | Pushed |
|---|---|---|
| 1.1–5.3 | Own tests; from 1.10 also an independent review | yes |
| 5.5–5.7, 6.1–6.3 | Own tests and an independent review; 5.5, 6.2 and 6.3 changed after it | no |
| 5.4 | The review failed it; fixed, not reviewed again | no |
| 6.4–9.6 | Own tests only | no |
| 10.1 | Runs locally, headless and headed | no |

Each stage ends the same way: write down what's wrong, fix it in one commit per task, run all checks and the end-to-end test again.

## Stage 1: CI

- [ ] Push the 32 local commits and see CI pass, including the new `e2e` job. (1.14, 10.1)

## Stage 2: Walkthrough with real browsers

Needs you: your browsers, and your X account for the last part. Use a copy of your browser profile, or export your bookmarks first: from here on, deleting in the web app deletes in the browser.

- [ ] **Setup and login.** `pnpm db:migrate`, `pnpm dev`, log in, log out. (1.x)
- [ ] **One-way sync.** Pair two browsers. All bookmarks arrive, duplicates merged. Add, rename, move and delete one in a browser. (2.x)
- [ ] **Find.** Search with a misspelt word, filter by folder, open the details. (3.x)
- [ ] **Two-way sync.** Delete in the web app: gone from both browsers. Undo: back in its folder. Add one, edit a title. Repeat with one browser closed. (4.x)
- [ ] **Pages and cards.** `pnpm --filter @fav/api content:backfill`, then look at the cards and search for a word that's only in a page's text. (5.x)
- [ ] **Cleanup.** Check a dead link three times, find it in Cleanup, approve it. Look for good links that were flagged: that's the costly mistake. (6.x)
- [ ] **Tags.** See stage 3 first. Rename, merge and block tags; re-tag a bookmark and see its manual tags stay. (7.x)
- [ ] **Map.** Recognize your topics, open a bookmark from one. (8.x)
- [ ] **X.** Turn on X, allow access, run *Full X sync*. Compare the post count with X. Unbookmark a post and run it again: it moves to the trash. Delete one here: it stays on X and doesn't come back. (9.x)

The X part is the least certain. Its test data was written by hand from the known format, so only a real run shows whether it matches what X sends today.

## Stage 3: Tagging with the real AI

Needs an `ANTHROPIC_API_KEY` in `.env`, and costs money. Or `TAGGING_PROVIDER=claude-code`, which uses your Claude subscription.

- [ ] `eval:tagging` on its sample; judge the tags. (7.6, 7.11)
- [ ] Tag about 100 bookmarks, then the rest. (7.5, 7.7)

## Stage 4: Code review

Read against the plan and the design, riskiest first:

1. **Can lose bookmarks:** 6.6 purge and pruning (a real bug was found here once), 6.5 cleanup approval, 9.3 full X sync and removals.
2. **Takes in untrusted input:** 5.4 page extraction, 9.4 X reader and its messages, 9.2 schemas.
3. **Wrong results without an error:** 6.2 and 6.3 link checks, 7.5 and 7.7 tagging, 7.3 merging tags, 9.1 X addresses.
4. **The rest:** 5.5, 6.1, 6.4, 7.1, 7.2, 7.4, 7.6, 7.8, 7.11, 8.1, 8.2, then the screens 6.7, 7.9, 7.10, 8.3, 9.5, 9.6.

1.1–5.3, 5.6 and 5.7 only if the walkthrough shows a problem.

## Known limits, to accept or fix

| Task | Limit |
|---|---|
| 6.3 | Short links (youtu.be, bit.ly) count as redirects to another site. |
| 6.3 | Every link check makes open pages load their lists again. |
| 6.3 | The test for "longest due first" would pass without the ordering. |
| 7.7 | If the AI answers wrongly twice, up to 40 bookmarks are marked as failed together. |
| 8.3 | The map doesn't update while it's open. |
| 9.1 | X posts saved before this task keep their old address, so they don't merge with the X copy. |
| 9.3 | X doesn't say when a post was saved, so "Added" is the day of the import. |
| 9.3 | A bookmark tagged without its text isn't tagged again when X brings it. |
| 9.3 | Two full syncs of one X account at the same time can move posts to the trash. The next one restores them. |
| 9.4 | A post that X no longer shows, for example from a deleted account, moves to the trash. |
| 9.6 | Removing the X source forgets which posts you deleted for good. |
