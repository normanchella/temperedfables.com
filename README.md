# Tempered Fables: static site

A lean, hand-coded static site for **Tempered Fables**, generated from the
show's Buzzsprout RSS feed. A *Wisteria* layer of the Eterna garden.

The design is **Temper Colours II**: smoked paper and eventide ink, with the
real tempering colours of steel (pale straw → bronze → peacock → blue) as the
one accent family. Every story sits on the **temper strip** (all of them end to
end, oldest first, each as wide as it is long), and Cloever's eight Personal
Recommendations form a numbered listening route on an engraved star-atlas plate.

No framework, no database, no dependencies (Node 18+ built-ins only).

## Quick start

```bash
npm run build      # generates ./dist from the live RSS (falls back to feed-cache.rss offline)
npm run serve      # builds, then previews at http://localhost:8080
npm test           # unit tests for the generator (node --test)
```

## How it works

```
content.json       ← editable site text (title, tagline, pen name, links)
build.mjs          ← the generator: fetch RSS → parse and clean → write ./dist
                     (also a module: its helpers are exported for the tests)
feed-cache.rss     ← offline fallback + last-known-good copy of the feed
src/
  styles.css       ← all styling; palette and type tokens at the top
  app.js           ← page enhancements (strip, constellation, filters, page swap, Lamplight)
  player.js        ← the persistent audio player
  picks.json       ← Cloever's eight picks and their one-line pitches (his 2020 quick guide)
  quotes.json      ← the two fire quotes (same source)
  about.html       ← the About page body
  cover.jpg        ← the show cover (shown once, on the home page)
  og.jpg           ← 1200×630 share image (the whole cover, centred on ink)
test/              ← node --test unit tests + a show-notes fixture
serve.mjs          ← tiny local preview server
dist/              ← generated output: what gets deployed (git-ignored)
.github/workflows/rebuild.yml  ← daily rebuild, publishes dist/ to the `built` branch
```

### Pages written
`/` · `/where-to-start/` · `/episodes/` · `/episodes/<slug>/` (one per episode,
same slugs as before) · `/playlists/` · `/playlists/<genre>/` ·
`/playlists/season-1/` and `/season-4/` (small pages: the feed's season numbers
are wrong, so seasons aren't tracked) · `/about/` · `404.html` · `sitemap.xml` ·
`robots.txt` · `episodes.json`.

Every page is real HTML that reads without JavaScript: the strip is a
server-drawn SVG whose segments link to their stories, the constellation is a
static plate whose stars link to the picks, and the library lists every story.
Controls that only work with JavaScript carry `data-needs-js hidden` until
`src/app.js` turns them on.

### The player keeps playing while you browse
`src/player.js` owns the bar at the foot of every page (hidden until the first
Play). `src/app.js` intercepts clicks on internal links, fetches the next page,
swaps `<main>`, the title, head tags and nav, and calls `pushState`; back and
forward use `popstate`. The bar and its `<audio>` sit outside `<main>`, so the
same element keeps playing. External links, new-tab clicks (modifier keys,
middle click), downloads, file links (mp3, xml, json…) and hash-only links
behave normally; if the fetch fails, the browser navigates the plain way.
After a swap the page's strip, constellation and filters start up again and
focus moves to the new page's `h1`.

On a full reload (or with app.js missing) the player restores the story,
position and speed from `sessionStorage`, paused, with a Resume control: it
never autoplays. "Play from 1" / "Continue from N" queue Cloever's picks; the
queue lives in the player, so it survives page swaps. A pick counts as heard
when it ends (or passes 90 %); heard picks are kept in `localStorage`
(`tf-route-heard-v1`). Lamplight is remembered in `localStorage` (`tf-lamp`).

### Tests
- `npm test`: the generator's unit tests (`node --test`).
- `TF_BROWSER=1 PW=<node_modules with playwright-core>/ node test/browser.mjs`:
  the browser suite, against `dist/` served by `serve.mjs` (port 8091; set
  `CHROMIUM=` to your Chromium). Run `npm run build:offline` first. It stubs
  every `.mp3` with a generated WAV (with Range support) and Google Fonts
  with an empty stylesheet. `npm test` doesn't run it (run alone under
  `node --test` without `TF_BROWSER=1`, it reports itself as skipped).
  Results per run are in `test/RESULTS.md`.

### What the generator cleans
- **Loglines** from the feed's notes, as the content pack did: the first
  ~200 characters cut back to a sentence end, then "In this episode…",
  "Support this podcast", "Subscribe here!", "Rate us on Podchaser!",
  "Discuss this episode on Kyrie!", genre/warning lines, music credits and
  "P.S." tails removed. Text is decoded fully, then escaped once.
- **Dates** in Asia/Kuala_Lumpur (EP 31 is 18 Dec 2019).
- **Episode numbers** from the title (`EP 31:`), never `itunes:episode`.
  Journals, intros and the special are labelled by kind.
- **Genres**: trailing `!`/`?` dropped; "Horror? Speculative horror?" is one
  genre, "Speculative horror"; Magic and Magical stay two.
- **Show notes** are sanitised to a small allowlist (links kept with a safe
  `href`; scripts, iframes, event handlers and inline styles removed). Music
  credits go in their own "Music credits" disclosure.

## Editing your text
- **Site copy** (title, tagline, pen name, subscribe links): `content.json`.
- **About page**: `src/about.html`.
- **Cloever's picks and quotes**: `src/picks.json`, `src/quotes.json`.
- **Episodes**: not edited here; they come from the RSS feed automatically.

After editing, run `npm run build` (or just push: the Action rebuilds).

## New episodes appear automatically
Buzzsprout updates the RSS feed when an episode is published; the workflow
rebuilds **daily** (and on every push to main, and on demand), then publishes
`dist/` to the `built` branch, which the Cloudflare Worker serves.
