# fav-visualizer

---
Status: Draft
Version: 0.3
Last updated: 2026-12-19
---

During past years i've been bookmarking all type of sites from technical posts, tutorials to even things i want to buy later. With every bookmark searching for a site became a problem, with more than 100 sites searching for a specific one is a real problem. Adding to that is the fact that some sites doesn't even exists now, so the bookmark list keeps growing and a lot of bookmarks become accumulated garbage. 

## Objective

Create a **tool** to help me with the task of **navigating through my browser bookmarks**, allowing me to **easily identify** the one that im looking for, clean the ones that doesnt exist or dont provide a value anymore. The general goal would be to **manage and visualize bookmarks** with ease and in a friendly way.


## Tool type

fav-visualizer is a **hosted web app** backed by a **thin browser extension**.

- The **web app** is where all the work happens: searching, visualizing, organizing and cleaning bookmarks. It is the source of truth.
- The **extension** is only a sync bridge. It reads the browser's bookmarks, pushes them to the backend and applies changes made in the web app (for example, deletes) back to the browser through the `chrome.bookmarks` API.

```
Chrome ext ───┐
              ├──► backend / store ◄──── web app UI
Brave/Edge ext┘    (hosted)
```

### Why this shape

- Regular web pages can't access browser bookmarks, so a standalone web app on its own can't read them or sync changes back.
- Browsers lock or overwrite their bookmark files while running, so editing those files directly doesn't work for live sync.
- An extension is the only reliable way to edit bookmarks live, and a central backend is what makes a **merged view across several browsers** possible.

## Key decisions

| Topic | Decision |
|---|---|
| Browsers | Chromium-based only (Chrome, Brave, Edge, Vivaldi, …). A single Manifest V3 extension covers all of them. Firefox and Safari are out of scope for now. |
| Sync direction | Two-way, live. Changes made in the web app are applied to every connected browser. |
| Merged view | Bookmarks from all connected browsers appear as one collection. A bookmark is identified by its (normalized) URL. |
| Delete semantics | Deleting a bookmark in the tool removes it **from every browser** that has it. |
| Organization | The tool owns organization (tags / collections / clusters). Browser folders are kept as metadata only. Folder moves and renames are **not** replicated to browsers. |
| Hosting / privacy | Cloud-hosted backend is acceptable, so the tool can be used from any device. |
| Audience | Built for me first, with user accounts designed in from the start so others can sign up later. |
| Bookmarks created in the web app | Pushed to every connected browser into one dedicated folder (e.g. `Other bookmarks/fav-visualizer`). Tool tags and collections are never turned into browser folders. |
| URL normalization | Moderate. Ignore scheme (`http`/`https`), `www.`, trailing slash, `#fragment` and host case. Strip known tracking params (`utm_*`, `fbclid`, `gclid`, `ref`, …) and sort the remaining params. Meaningful params (e.g. YouTube `?v=`) are kept. The original URL is stored per browser. |
| Dead / low-value detection | Periodic backend HTTP checks (404/410, DNS failure, timeouts), flagged only after repeated failures (see Link check cadence). Also flag redirects to another domain or a homepage, and known parked-domain pages. Low value is a **manual** user flag ("no longer interested"); there is no age or last-visit heuristic, so no history permission is needed. |
| Deletion flow | Flagged links go to a **Cleanup review queue**, where they are approved one by one or in bulk. Deletes are soft (trash, ~30 days) and can be undone, which restores the bookmark to the browsers. |
| Clusters / topics | LLM-based from day one. An LLM reads each bookmark's content and assigns topic tags; clusters in the graph view are groups of bookmarks sharing tags. |
| LLM tagging | Claude Haiku 4.5 (`claude-haiku-4-5`), roughly $0.003 per bookmark (~$3 per 1,000), assuming page text is capped at ~2k tokens. **First import:** chunks of 25–50 bookmarks per request, processed one chunk at a time so each chunk sees the tags created by earlier chunks (the Batch API is not used, because parallel requests against an empty tag list would fragment the vocabulary). **New bookmarks:** tagged one by one as they arrive. **Re-tagging:** manual only, through a "Re-tag" action on one bookmark or a selection; nothing re-tags automatically, and locked manual tags are never touched. |
| Tag vocabulary | Reuse-first. The LLM gets the current tag list and must reuse an existing tag when one fits; it creates a new tag only when nothing fits. New tags are normalized (lowercase, singular, alias lookup) before saving. Tags are flat, 1–3 per bookmark. On the first import there is no seed list or review step: the LLM builds the vocabulary as it goes, and I adjust it afterwards with the tag editing tools. |
| Tag editing | Manual control over tags. (1) Add or remove tags on any bookmark; manual changes are locked, so LLM re-tagging never overwrites them. (2) Rename a tag or merge one into another; the old name becomes an alias that the LLM maps to the new one. (3) Delete a tag everywhere, optionally blocking the LLM from proposing it again. |
| Content fetching | Server-side. The backend fetches each URL and extracts readable text and OG tags. When a page is blocked (login, paywall, bot protection), it falls back to title + URL + browser folder path. The extension keeps narrow permissions (no page-content access). |
| Offline browsers / conflicts | Backend keeps a pending-operation queue per browser, replayed on reconnect. Rules: a web-app delete beats an offline browser edit; other conflicts are last-write-wins by timestamp. |
| Auth | Single user for now (one account / API key). Real auth comes before sign-ups open. Data is still scoped per user so that change doesn't need a data migration. |
| Extension auth | Pairing code. The web app shows a short code; the extension exchanges it for a long-lived, revocable token. Each browser is registered as its own device. The same flow is kept when real accounts are added. |
| Link check cadence | Every bookmark is checked about once a week, spread across the week with per-domain rate limits. A link is flagged as dead after 3 consecutive failures spanning at least 14 days. A manual "check now" is also available. |

## Visualization goals

- **List + search**: fast fuzzy search, filters and the browser folder tree. Finding a bookmark quickly is the main use case.
- **Cards / thumbnails**: a visual grid with favicon, title and a preview of each site.
- **Graph / clusters**: a map-like view that groups bookmarks by topic or domain.

## Open questions

- Real auth provider and timing, when sign-ups open (managed provider vs. self-built OAuth).
