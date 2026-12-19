// Unit tests for the generator. Run: npm test  (node --test)
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { promises as fs, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  build, cleanLogline, escapeHtml, decodeEntities, klDate, klDateISO, titleNumber, episodeKind,
  normaliseGenre, sanitiseInline, splitNotes, parseFeed, slugify, aboutBody,
} from "../build.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const XML = readFileSync(path.join(ROOT, "feed-cache.rss"), "utf8");
const FIX = readFileSync(path.join(ROOT, "test", "fixtures", "notes.html"), "utf8");
let OUT, RESULT;
const read = (p) => fs.readFile(path.join(OUT, p), "utf8");
async function walk(dir) {
  const out = [];
  for (const d of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) out.push(...(await walk(p))); else out.push(p);
  }
  return out;
}

before(async () => {
  OUT = await fs.mkdtemp(path.join(os.tmpdir(), "tf-dist-"));
  RESULT = await build({ outDir: OUT, xml: XML, quiet: true });
});

/* ---- logline cleaning: each junk pattern ---- */
test("logline: strips the 'In this episode…' opener (dots and ellipsis)", () => {
  assert.equal(cleanLogline("<div>In this episode... A boy meets a frog.</div>"), "A boy meets a frog.");
  assert.equal(cleanLogline("<div>In this episode… A boy meets a frog.</div>"), "A boy meets a frog.");
});
test("logline: strips 'Support this podcast'", () => {
  assert.equal(cleanLogline("A boy meets a frog. <a href='https://x'>Support this podcast</a>"), "A boy meets a frog.");
});
test("logline: strips 'Subscribe here!'", () => {
  assert.equal(cleanLogline("<div>A boy meets a frog.</div><div><b>Subscribe here!</b></div>"), "A boy meets a frog.");
});
test("logline: strips 'Rate us on Podchaser!' and 'Discuss this episode on Kyrie!'", () => {
  assert.equal(cleanLogline("<div>A boy meets a frog.</div><div>Rate us on Podchaser!</div><div>Discuss this episode on Kyrie!</div>"), "A boy meets a frog.");
});
test("logline: cuts the genre line and everything after it", () => {
  assert.equal(cleanLogline("<div>A boy meets a frog.</div><div><b>Genres:</b> Fantasy!</div>"), "A boy meets a frog.");
  assert.equal(cleanLogline("A boy meets a frog. The genres are... family, life."), "A boy meets a frog.");
});
test("logline: cuts the warnings line", () => {
  assert.equal(cleanLogline("<div>A boy meets a frog.</div><div>Warnings: Weird. Crazy talk.</div>"), "A boy meets a frog.");
});
test("logline: cuts music credits, including a non-breaking space and no space after", () => {
  assert.equal(cleanLogline("<div>A boy meets a frog.</div><div><b>Music\u00a0Credits</b></div><div>Music from https://filmmusic.io</div>"), "A boy meets a frog.");
  assert.equal(cleanLogline("<div>A boy meets a frog.Music CreditsMusic from x</div>"), "A boy meets a frog.");
});
test("logline: cuts a P.S. tail (EP 8)", () => {
  const ep8 = parseFeed(XML).items.find((e) => e.number === 8);
  assert.equal(cleanLogline("A tale.P.S. Now getting into voice talent work! Woo!"), "A tale.");
  assert.ok(!/P\.?\s?S\./.test(ep8.logline), ep8.logline);
  assert.ok(!/voice talent/.test(ep8.logline));
});
test("logline: no junk survives in any of the 42", () => {
  for (const e of parseFeed(XML).items) {
    assert.doesNotMatch(e.logline, /In this episode|Support this podcast|Subscribe here|Podchaser|Kyrie|Genres?\b|Warnings?:|Music Credits|P\.S\./, e.title);
    assert.ok(e.logline.length > 10, e.title);
  }
});
test("logline: an abbreviation is not a sentence end when the summary is cut", () => {
  const long = "Welcome back, My Dear Friend. I hope you've rested well over the holidays. Now, let's enjoy some stories, shall we? Welcome back to the Tempered Fables, my name is N.T. Cloever. Come, sit by the fire; let me tell you a story.";
  assert.doesNotMatch(cleanLogline(long), /N\.T\.$/);
});

/* ---- escaping ---- */
test("escape once: the feed's &#39; becomes one apostrophe, printed as &#39; once", () => {
  assert.equal(decodeEntities("Cloever&amp;#39;s"), "Cloever's");
  assert.equal(escapeHtml(decodeEntities("Cloever&#39;s")), "Cloever&#39;s");
});
test("escape once: no double-escaped entity anywhere in dist", async () => {
  const files = (await walk(OUT)).filter((f) => /\.(html|xml|json)$/.test(f));
  for (const f of files) {
    const s = await fs.readFile(f, "utf8");
    assert.doesNotMatch(s, /&amp;(#\d+|#x[0-9a-f]+|amp|quot|lt|gt|apos|nbsp);/i, path.relative(OUT, f));
  }
});
test("escape once: a journal title prints Cloever's correctly on its page", async () => {
  const j = RESULT.items.find((e) => /Apology And Loss/.test(e.title));
  const html = await read(`episodes/${j.slug}/index.html`);
  assert.match(html, /<title>Cloever&#39;s Journal: Apology And Loss · Tempered Fables<\/title>/);
});

/* ---- dates in Kuala Lumpur ---- */
test("KL dates: EP 31 is 18 Dec 2019 (the feed's UTC date is the 17th)", async () => {
  assert.equal(klDate("Wed, 18 Dec 2019 07:00:00 +0800"), "18 Dec 2019");
  assert.equal(klDateISO("2019-12-17T23:00:00Z"), "2019-12-18");
  const ep31 = RESULT.items.find((e) => e.number === 31);
  assert.equal(ep31.dateLabel, "18 Dec 2019");
  assert.match(await read(`episodes/${ep31.slug}/index.html`), /<time datetime="2019-12-18">18 Dec 2019<\/time>/);
});

/* ---- numbers from the title ---- */
test("title numbers: from 'EP n:', never itunes:episode", async () => {
  assert.equal(titleNumber("EP 31: Journey To Gojarna Of The Northern Islands"), 31);
  assert.equal(titleNumber("Season 2: Introduction"), null);
  assert.match(XML, /EP 31: Journey[\s\S]*?<itunes:episode>36<\/itunes:episode>/); // the feed's wrong number
  const ep31 = RESULT.items.find((e) => /Gojarna/.test(e.title));
  assert.equal(ep31.number, 31);
  const html = await read(`episodes/${ep31.slug}/index.html`);
  assert.match(html, /<span class="no">EP 31/);
  assert.doesNotMatch(html, /Episode 36|EP 36 ·/);
});
test("title numbers: journals, intros and specials are labelled by kind", () => {
  assert.equal(episodeKind("Cloever's Journal: Apology And Loss"), "journal");
  assert.equal(episodeKind("Introducing The Tempered Fables!"), "intro");
  assert.equal(episodeKind("Season 2: Introduction"), "intro");
  assert.equal(episodeKind("SPECIAL EPISODE: In Memoriam"), "special");
  const labels = RESULT.items.filter((e) => e.number == null).map((e) => e.label).sort();
  assert.deepEqual(labels, ["Intro", "Intro", "Journal", "Journal", "Journal", "Special"]);
});

/* ---- genres ---- */
test("genres: trailing ! and ? dropped; the horror pair is one genre", () => {
  assert.equal(normaliseGenre("Fantasy!"), "Fantasy");
  assert.equal(normaliseGenre("Loss?"), "Loss");
  assert.equal(normaliseGenre("Horror? Speculative Horror?"), "Speculative horror");
  assert.equal(normaliseGenre("Magic"), "Magic");
  assert.equal(normaliseGenre("Magical"), "Magical");
});
test("genres: Magic and Magical stay two genres; 13 episodes tagged; no ! or ? left", () => {
  const all = new Set(RESULT.items.flatMap((e) => e.genres));
  assert.ok(all.has("Magic") && all.has("Magical"));
  assert.ok(all.has("Speculative horror") && all.has("Loss") && !all.has("Loss?"));
  for (const g of all) assert.doesNotMatch(g, /[!?]$/);
  assert.equal(RESULT.items.filter((e) => e.genres.length).length, 13);
});
test("genres: no season playlists; season-1 and season-4 are stubs pointing at the library", async () => {
  for (const n of [1, 4]) {
    const html = await read(`playlists/season-${n}/index.html`);
    assert.match(html, /Seasons aren't tracked; see <a href="\/episodes\/">all stories<\/a>/);
  }
  const dirs = await fs.readdir(path.join(OUT, "playlists"));
  assert.deepEqual(dirs.filter((d) => d.startsWith("season-")).sort(), ["season-1", "season-4"]);
});

/* ---- show notes sanitised ---- */
test("show notes: <script>, onclick and inline styles are removed; links kept", () => {
  const out = sanitiseInline(FIX);
  assert.doesNotMatch(out, /<script|alert\(|onclick|evil\(|style=|<iframe|javascript:/i);
  assert.match(out, /<a href="https:\/\/filmmusic\.io" rel="noopener">filmmusic\.io<\/a>/);
  assert.match(out, /<b>Genres:<\/b>/);
});
test("show notes: the fixture splits into notes and music credits", () => {
  const { notes, credits } = splitNotes(FIX);
  assert.ok(notes.some((b) => /A boy meets a frog/.test(b)));
  assert.ok(credits.some((b) => /Drums of the Deep/.test(b)));
  assert.ok(!notes.some((b) => /Kevin MacLeod/.test(b)));
  for (const b of [...notes, ...credits]) assert.doesNotMatch(b, /script|onclick|style=/i);
});
test("show notes: every episode page has a sanitised Show notes disclosure; EP 31 has Music credits", async () => {
  for (const e of RESULT.items) {
    const html = await read(`episodes/${e.slug}/index.html`);
    const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    assert.doesNotMatch(main, /<script|\son[a-z]+=/i, e.title);
    // the feed's own markup lives in the notes bodies: no inline styles or attributes but a safe href there
    for (const wrapped of main.match(/<div class="notes-body">[\s\S]*?<\/div><\/details>/g) || []) {
      const body = wrapped.replace(/^<div class="notes-body">|<\/div><\/details>$/g, "");
      assert.doesNotMatch(body, /style=|class=|target=|<(?!\/?(p|a|b|i|em|strong|u|br|ul|ol|li|blockquote|div)\b)/i, e.title);
      for (const a of body.match(/<a\b[^>]*>/g) || []) assert.match(a, /^<a( href="(https?:|mailto:)[^"]*" rel="noopener")?>$/, e.title);
    }
    if (e.notes.length) assert.match(main, /<summary>Show notes<\/summary>/, e.title);
  }
  const ep31 = RESULT.items.find((e) => e.number === 31);
  const html = await read(`episodes/${ep31.slug}/index.html`);
  assert.match(html, /<summary>Music credits<\/summary>[\s\S]*Drums of the Deep[\s\S]*Ghost Story/);
  assert.match(html, /Gojarna · “Eternal Winter”/);
  assert.equal((html.match(/class="engr"/g) || []).length, 1);
  const ep5 = RESULT.items.find((e) => e.number === 5);
  // (EP 31's title still appears on EP 5's page as a strip segment label; the engraving and its lore must not)
  assert.doesNotMatch(await read(`episodes/${ep5.slug}/index.html`), /class="engr"|Eternal Winter|<dt>Lore<\/dt>/);
});

/* ---- pages and sitemap ---- */
test("pages: all 42 episode pages written, with the same slugs as v0", async () => {
  assert.equal(RESULT.items.length, 42);
  const eps = (await fs.readdir(path.join(OUT, "episodes"), { withFileTypes: true })).filter((d) => d.isDirectory());
  assert.equal(eps.length, 42);
  for (const e of RESULT.items) await fs.access(path.join(OUT, "episodes", e.slug, "index.html"));
  // v0 slugged the raw feed title, so the journals keep their "-39-s-" slugs
  assert.ok(RESULT.items.some((e) => e.slug === "cloever-39-s-journal-apology-and-loss"));
  assert.equal(slugify("EP 11: Melody&#39;s Way"), "ep-11-melody-39-s-way");
});
test("pages: every page in the brief exists", async () => {
  for (const p of ["index.html", "where-to-start/index.html", "episodes/index.html", "playlists/index.html", "about/index.html", "404.html", "sitemap.xml", "robots.txt", "episodes.json", "assets/og.jpg", "assets/cover.jpg", "assets/styles.css", "assets/app.js", "assets/player.js"]) {
    await fs.access(path.join(OUT, p));
  }
});
test("sitemap: lists every page (and nothing else)", async () => {
  const xml = await read("sitemap.xml");
  const locs = [...xml.matchAll(/<loc>https:\/\/temperedfables\.com(\/[^<]*)<\/loc>/g)].map((m) => m[1]);
  const pages = (await walk(OUT)).filter((f) => f.endsWith("index.html"))
    .map((f) => "/" + path.relative(OUT, path.dirname(f)).split(path.sep).join("/")).map((p) => (p === "/" ? "/" : p + "/"));
  assert.deepEqual([...locs].sort(), [...pages].sort());
  assert.ok(locs.includes("/where-to-start/"));
  assert.equal(new Set(locs).size, locs.length);
});

/* ---- head, footer, about ---- */
test("head: unique title and description, canonical, absolute OG/Twitter image on every page", async () => {
  const pages = (await walk(OUT)).filter((f) => f.endsWith(".html"));
  const titles = new Set();
  for (const f of pages) {
    const h = await fs.readFile(f, "utf8");
    const t = h.match(/<title>([^<]+)<\/title>/)[1];
    assert.ok(!titles.has(t), "duplicate title " + t); titles.add(t);
    assert.match(h, /<meta name="description" content="[^"]{10,}">/);
    assert.match(h, /<link rel="canonical" href="https:\/\/temperedfables\.com\/[^"]*">/);
    assert.match(h, /<meta property="og:image" content="https:\/\/temperedfables\.com\/assets\/og\.jpg">/);
    assert.match(h, /<meta name="twitter:card" content="summary_large_image">/);
    assert.equal((h.match(/fonts\.googleapis\.com\/css2/g) || []).length, 1);
    assert.match(h, /display=swap/);
    assert.match(h, /Site design and build: AI-assisted/);
  }
  const ep = RESULT.items.find((e) => e.number === 5);
  const h = await read(`episodes/${ep.slug}/index.html`);
  assert.ok(h.includes(`<meta name="description" content="${escapeHtml(ep.logline)}">`));
});
test("about: visible text unchanged from src/about.html; the 'Replace this copy' comment is gone", async () => {
  const src = readFileSync(path.join(ROOT, "src", "about.html"), "utf8");
  const text = (s) => decodeEntities(s.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  const html = await read("about/index.html");
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  // Norm's words, untouched; the only other visible text in <main> is the cover plate's caption
  assert.equal(text(main), text(src) + " Plate I By the fire");
  assert.equal((main.match(/<img /g) || []).length, 1);
  assert.doesNotMatch(html, /Replace this copy/);
  assert.equal(aboutBody("<!-- x -->\n<p>a</p>"), "<p>a</p>");
});
test("home: the cover appears once; the strip and the eight-star route are in the HTML", async () => {
  const h = await read("index.html");
  const main = h.slice(h.indexOf("<main"), h.indexOf("</main>")); // (the head also uses it as the favicon)
  assert.equal((main.match(/<img[^>]+\/assets\/cover\.jpg"/g) || []).length, 1);
  assert.equal((h.match(/class="seg"/g) || []).length, 42);
  assert.equal((h.match(/class="cstar /g) || []).length, 8);
  assert.match(h, /Personal Recommendations/);
  const s = await read("where-to-start/index.html");
  assert.equal((s.match(/<li class="pick"/g) || []).length, 8);
});
test("player: hidden in the markup until the first Play", async () => {
  const h = await read("index.html");
  assert.match(h, /<div id="player" class="player" hidden>/);
});
