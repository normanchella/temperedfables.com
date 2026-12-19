#!/usr/bin/env node
/* ============================================================
   Tempered Fables: static site generator
   ------------------------------------------------------------
   Reads the Buzzsprout RSS feed and writes a fully static site
   into ./dist in the "Temper Colours II" design:
     /                      home: title, temper strip, the route
     /where-to-start/       Cloever's eight picks (plate + list)
     /episodes/             the library of every story
     /episodes/<slug>/      one engraved plate per episode
     /playlists/            genres; /playlists/<genre>/
     /playlists/season-N/   stubs (the feed's seasons are wrong)
     /about/, 404.html, sitemap.xml, robots.txt, episodes.json

   - No dependencies. Node 18+ (built-in fetch, Intl).
   - Tries the live feed first; falls back to ./feed-cache.rss
     if offline. A successful fetch refreshes the cache.
   - Every page is real HTML that reads without JavaScript.
     src/app.js and src/player.js enhance it.

   Run:  npm run build   (or: node build.mjs)
   Test: npm test        (node --test)
   ============================================================ */
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(__dirname, "src");

/* ============================ TEXT HELPERS ============================ */

/** Escape text for HTML, exactly once. Input must be plain (decoded) text. */
export const escapeHtml = (s = "") =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const NAMED = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", rsquo: "’", lsquo: "‘",
  ldquo: "“", rdquo: "”", mdash: "—", ndash: "–", eacute: "é", copy: "©",
};
/** Decode HTML entities until none are left (the feed double-escapes some titles). */
export function decodeEntities(s = "") {
  let out = String(s);
  for (let i = 0; i < 4; i++) {
    const next = out.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === "#") {
        const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : m;
      }
      return NAMED[e.toLowerCase()] ?? m;
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

/** v0's slug rule, unchanged, applied to the RAW feed title so every URL stays the same. */
export const slugify = (s = "") =>
  s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 80) || "episode";

const titleCase = (s = "") =>
  s.toLowerCase().replace(/(^|[\s-])(\w)/g, (_, p, c) => p + c.toUpperCase());

/** Episode number from the title ("EP 31: …"), never from itunes:episode (wrong from EP 31 on). */
export function titleNumber(title = "") {
  const m = String(title).match(/^\s*EP\s*(\d+)\s*:/i);
  return m ? parseInt(m[1], 10) : null;
}

/** What kind of episode it is (as make_pack.py): story, journal, intro or special. */
export function episodeKind(title = "") {
  const t = title.toLowerCase();
  if (titleNumber(title) != null) return "story";
  if (t.includes("journal") || t.includes("review")) return "journal";
  if (t.includes("introduc") || t.includes("season 2")) return "intro";
  if (t.includes("special")) return "special";
  return "story";
}
const KIND_LABEL = { journal: "Journal", intro: "Intro", special: "Special", story: "Story" };

/* ---- dates: always Asia/Kuala_Lumpur ---- */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const KL = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit" });
/** YYYY-MM-DD in Kuala Lumpur time. */
export function klDateISO(d) {
  const date = new Date(d);
  if (isNaN(date)) return "";
  const p = Object.fromEntries(KL.formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
/** "18 Dec 2019" in Kuala Lumpur time. */
export function klDate(d) {
  const iso = klDateISO(d);
  if (!iso) return "";
  const [y, m, dd] = iso.split("-").map(Number);
  return `${dd} ${MONTHS[m - 1]} ${y}`;
}
export const mins = (s) => Math.round(s / 60) + " min";
export const mmss = (s) => {
  s = Math.floor(s || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`;
};

/* ---- genres ---- */
/** Normalise one genre: trailing ! and ? go; "Horror? Speculative horror?" is one genre. Magic and Magical stay apart. */
export function normaliseGenre(raw = "") {
  let g = String(raw).replace(/\s+/g, " ").trim();
  if (/speculative horror/i.test(g)) return "Speculative horror";
  g = g.replace(/[!?.\s]+$/, "").replace(/^[.\s]+/, "").trim();
  return g;
}

/** v0's genre reader (keywords + the "Genres include: …" line), then normalised. */
export function deriveGenres(keywords = "", html = "", rawTitle = "") {
  const found = new Map();
  const add = (raw) => {
    const g0 = (raw || "").replace(/[.\s]+$/, "").replace(/^[.\s]+/, "").trim();
    if (g0.length > 1 && g0.length <= 30 && !/^\d+$/.test(g0)) {
      const g = normaliseGenre(titleCase(g0));
      if (g) found.set(g.toLowerCase(), g);
    }
  };
  if (keywords) keywords.split(",").forEach(add);
  const segments = html
    .split(/<\/div>|<\/p>|<br\s*\/?>/i)
    .map((s) => s.replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/gi, " ").replace(/\s+/g, " ").trim());
  for (const seg of segments) {
    const m = seg.match(/genres?\b[^a-z0-9]*(?:are|include)?\s*[:.]*\s*(.+)/i);
    if (m) {
      m[1].split(/warnings?|music|no warning|there are no|rate us|enjoy/i)[0]
        .split(/[,.;]|\band\b|\bor\b/i).forEach(add);
    }
  }
  if (/cloever'?s journal|reviewing \d{4}/i.test(rawTitle)) add("Cloever's Journal");
  if (/in memoriam|special episode/i.test(rawTitle)) add("Special");
  return [...found.values()];
}

/* ---- loglines ---- */
const JUNK = [
  /Support this podcast/gi, /Subscribe here!?/gi, /Thanks for listening!?/gi,
  /Rate us on Podchaser!?/gi, /Discuss this episode on Kyrie!?/gi,
  /For more info,? check out temperedfables\.com!?/gi, /temperedfables\.com/gi,
];
/** Feed notes (HTML) → plain text with block breaks as newlines. */
export function notesToText(html = "") {
  return decodeEntities(
    String(html)
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<\/(div|p|li|h\d)>|<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  );
}
export const LOGLINE_CUT = 200;
/** The summary the content pack started from: the notes as flat text (tags dropped, no separators),
 *  cut at 200 characters back to the last sentence end. Abbreviations (Dr., N.T.) aren't sentence ends. */
export function summaryCut(notes = "", max = 200) {
  const s = decodeEntities(String(notes).replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<\/(div|p|li)>|<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const head = s.slice(0, max + 1);
  let cut = -1;
  for (const m of head.matchAll(/[.!?…](?=\s)/g)) {
    const before = head.slice(Math.max(0, m.index - 4), m.index + 1);
    if (/(^|[\s(])(Dr|Mr|Mrs|Ms|St|vs)\.$|(^|\s)([A-Z]\.){1,3}$/.test(before)) continue;
    cut = m.index + 1;
  }
  return cut > 0 ? s.slice(0, cut) : s.slice(0, max);
}
/** A clean one-paragraph logline from the feed's notes (the make_pack.py rules). Plain text: escape it once when printing. */
export function cleanLogline(notes = "", max = LOGLINE_CUT) {
  let s = summaryCut(notes, max).replace(/\u00a0/g, " ");
  for (const j of JUNK) s = s.replace(j, "");
  s = s.replace(/^\s*(In this (episode|story)\s*(\.\.\.|…)?\s*|Summary:\s*)/i, "");
  s = s.split(/\s*(?:Genres?\b|The genres\b|Warnings?\b|Songs?\s+Credits|Music\s+Credits|Music\s+from\b)/)[0];
  s = s.split(/\s*(?<![A-Za-z])P\.?\s?S\./)[0];
  // the feed's <div>s ran sentences together ("own.Initially"): put the space back
  s = s.replace(/([a-z)][.!?…])([A-Z])/g, "$1 $2");
  return s.replace(/\s+/g, " ").trim();
}

/* ---- show notes ---- */
const KEEP = new Set(["a", "b", "strong", "i", "em", "u", "br", "ul", "ol", "li", "blockquote"]);
/** Sanitise feed HTML inline content: only a small allowlist of tags, no attributes but a safe href. */
export function sanitiseInline(html = "") {
  return String(html)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|object|embed|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(script|style|iframe|object|embed)\b[^>]*\/?>/gi, "")
    .replace(/<\/?([a-z][a-z0-9]*)\b([^>]*)>/gi, (m, tag, attrs) => {
      tag = tag.toLowerCase();
      if (!KEEP.has(tag)) return "";
      if (m[1] === "/") return `</${tag}>`;
      if (tag === "a") {
        const h = attrs.match(/\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
        const href = h ? decodeEntities(h[2] ?? h[3] ?? h[4] ?? "").trim() : "";
        if (!/^(https?:|mailto:)/i.test(href)) return "<a>";
        return `<a href="${escapeHtml(href)}" rel="noopener">`;
      }
      return tag === "br" ? "<br>" : `<${tag}>`;
    })
    .replace(/<(?![a-z/])/gi, "&lt;");
}
/** Split the notes into sanitised paragraphs, and pull music credits out into their own list. */
export function splitNotes(html = "") {
  const blocks = String(html)
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
    .split(/<\/?(?:div|p)\b[^>]*>|<br\s*\/?>\s*<br\s*\/?>/i)
    .map((b) => sanitiseInline(b).replace(/^(\s|<br>)+|(\s|<br>)+$/g, "").trim())
    .filter((b) => b && b.replace(/<[^>]+>|&nbsp;|\s/g, ""));
  const text = (b) => decodeEntities(b.replace(/<[^>]+>/g, "")).trim();
  const isCreditHead = (t) => /^(songs?|music)\s+credits?\b/i.test(t);
  const isCredit = (t) => isCreditHead(t) || /^music from\b|^music:|\bby kevin macleod\b|^license:|incompetech|filmmusic\.io/i.test(t);
  const notes = [], credits = [];
  let inCredits = false;
  for (const b of blocks) {
    const t = text(b);
    if (isCredit(t)) { inCredits = true; if (!isCreditHead(t)) credits.push(b); continue; }
    if (inCredits && /^"|^“/.test(t)) { credits.push(b); continue; }
    inCredits = false;
    notes.push(b);
  }
  return { notes, credits };
}

/* ============================ FEED ============================ */
function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"));
  if (!m) return "";
  return m[1].replace(/^\s*<!\[CDATA\[/, "").replace(/\]\]>\s*$/, "").trim();
}
function attr(xml, name, a) {
  const m = xml.match(new RegExp(`<${name}[^>]*\\b${a}="([^"]*)"`, "i"));
  return m ? m[1] : "";
}

/* temper ramp: real tempering colours of plain carbon steel, by heat */
export const STOPS = [
  { name: "pale straw", hex: "#E3CB8B", c: "220" }, { name: "dark straw", hex: "#C99A4B", c: "240" },
  { name: "bronze", hex: "#A2622B", c: "255" }, { name: "peacock", hex: "#7B3F78", c: "270" },
  { name: "violet", hex: "#57408F", c: "285" }, { name: "blue", hex: "#2F5AA0", c: "300" },
  { name: "grey-blue", hex: "#71849B", c: "330" },
];
const hx = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export function ramp(t) {
  const f = t * (STOPS.length - 1), i = Math.min(STOPS.length - 2, Math.floor(f)), u = f - i;
  const a = hx(STOPS[i].hex), b = hx(STOPS[i + 1].hex);
  return "#" + a.map((x, k) => Math.round(x + (b[k] - x) * u).toString(16).padStart(2, "0")).join("");
}

/** Parse the RSS into episodes, oldest first, with every derived field the pages need. */
export function parseFeed(xml) {
  const channelHead = xml.split("<item")[0];
  const channel = {
    title: decodeEntities(tag(channelHead, "title")),
    description: decodeEntities(tag(channelHead, "description")),
    image: attr(channelHead, "itunes:image", "href"),
  };
  const items = [];
  const re = /<item[\s\S]*?<\/item>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const x = m[0];
    const rawTitle = tag(x, "itunes:title") || tag(x, "title");
    const audio = attr(x, "enclosure", "url");
    if (!audio) continue;
    const title = decodeEntities(rawTitle).trim();
    const notesHtml = tag(x, "content:encoded") || tag(x, "description");
    const pubDate = tag(x, "pubDate");
    const durationSec = parseInt(tag(x, "itunes:duration"), 10) || 0;
    const number = titleNumber(title);
    const kind = episodeKind(title);
    const { notes, credits } = splitNotes(notesHtml);
    items.push({
      slug: slugify(rawTitle), title,
      short: number != null ? title.replace(/^\s*EP\s*\d+\s*:\s*/i, "") : title,
      number, kind, label: number != null ? `EP ${number}` : KIND_LABEL[kind],
      logline: cleanLogline(notesHtml),
      notes, credits,
      audio, image: attr(x, "itunes:image", "href") || channel.image,
      pubDate, dateISO: new Date(pubDate).toISOString(), date: klDateISO(pubDate), dateLabel: klDate(pubDate),
      year: klDateISO(pubDate).slice(0, 4),
      durationSec,
      genres: deriveGenres(tag(x, "itunes:keywords"), notesHtml, rawTitle),
    });
  }
  items.sort((a, b) => new Date(a.pubDate) - new Date(b.pubDate)); // oldest first: the strip's order
  items.forEach((e, i) => {
    e.i = i;
    const t = items.length > 1 ? i / (items.length - 1) : 0;
    e.col = ramp(t);
    e.stop = STOPS[Math.round(t * (STOPS.length - 1))].name;
  });
  return { channel, items };
}

/* ============================ PEN MARKS (seeded, irregular) ============================ */
function rnd(seed) { let s = (seed * 2654435761) >>> 0 || 7; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function smooth(pts) {
  let d = "M" + pts[0][0].toFixed(1) + " " + pts[0][1].toFixed(1);
  for (let i = 1; i < pts.length - 1; i++) {
    const q = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2];
    d += "Q" + pts[i][0].toFixed(1) + " " + pts[i][1].toFixed(1) + " " + q[0].toFixed(1) + " " + q[1].toFixed(1);
  }
  const L = pts[pts.length - 1];
  return d + "L" + L[0].toFixed(1) + " " + L[1].toFixed(1);
}
function penCircle(cx, cy, rx, ry, seed) {
  const r = rnd(seed), n = 22, a0 = -2.2 + r() * 0.6, turn = 1.12 + r() * 0.08, pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = a0 + t * turn * Math.PI * 2, j = 1 + (r() - 0.5) * 0.07 + t * 0.07;
    pts.push([cx + Math.cos(a) * rx * j, cy + Math.sin(a) * ry * j * (1 - 0.04 * Math.sin(a * 2))]);
  }
  return smooth(pts);
}
function penUnder(x1, x2, y, seed) {
  const r = rnd(seed), n = 7, pts = [];
  for (let i = 0; i <= n; i++) { const t = i / n; pts.push([x1 + (x2 - x1) * t, y + (r() - 0.5) * 2.2 - t * 2.5]); }
  pts.push([x2 - 5, y - 1 + r() * 2]);
  return smooth(pts);
}
const ROMAN = (n) => {
  const t = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let o = ""; for (const [v, r] of t) while (n >= v) { o += r; n -= v; } return o;
};

/* ============================ SITE MODEL ============================ */
async function readJSON(p) { return JSON.parse(await fs.readFile(p, "utf8")); }

export async function loadSources(srcDir = SRC, contentFile = path.join(__dirname, "content.json")) {
  const content = await readJSON(contentFile);
  const picks = await readJSON(path.join(srcDir, "picks.json"));
  const quotes = await readJSON(path.join(srcDir, "quotes.json"));
  return { content, picks, quotes };
}

function makeSite({ channel, items }, { content, picks, quotes }) {
  const byNum = (n) => items.find((e) => e.number === n);
  const PICKS = picks.items.map((p, k) => ({ ...p, k: k + 1, ep: byNum(p.number) })).filter((p) => p.ep);
  const PICKSET = new Map(PICKS.map((p) => [p.ep.slug, p.k]));
  items.forEach((e) => (e.pick = PICKSET.get(e.slug) || null));
  const TOTAL = items.reduce((s, e) => s + e.durationSec, 0) || 1;
  const G = {};
  items.forEach((e) => e.genres.forEach((g) => (G[g] = G[g] || []).push(e)));
  const genreNames = Object.keys(G).sort((a, b) => G[b].length - G[a].length || a.localeCompare(b));
  const ARCG = genreNames.filter((g) => G[g].length > 1);
  const TAGGED = items.filter((e) => e.genres.length).length;
  const MAXD = Math.max(1, ...items.map((e) => e.durationSec));
  const first = items[0], last = items[items.length - 1];
  const span = first && last ? `${MONTHS[+first.date.slice(5, 7) - 1]} ${first.year} to ${MONTHS[+last.date.slice(5, 7) - 1]} ${last.year}` : "";
  return { channel, items, content, picks, quotes, PICKS, PICKSET, TOTAL, G, genreNames, ARCG, TAGGED, MAXD, span, url: content.siteUrl.replace(/\/$/, "") };
}

/* ============================ MARKUP PIECES ============================ */
const ICON_PLAY = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 1 L11 6 L2 11 Z" fill="currentColor"/></svg>';
const CORNERS = '<span class="corner tl"></span><span class="corner tr"></span><span class="corner bl"></span><span class="corner br"></span>';

/** A Play control. Without JS it is a plain link to the mp3; player.js takes it over. */
const playBtn = (e, cls = "btn", label = "Play") =>
  `<a class="${cls} play-btn" href="${escapeHtml(e.audio)}" data-audio="${escapeHtml(e.audio)}" data-title="${escapeHtml(e.title)}" data-image="${escapeHtml(e.image)}" data-slug="${e.slug}" data-colour="${e.col}" data-duration="${e.durationSec}"${e.pick ? ` data-pick="${e.pick}"` : ""}>${ICON_PLAY}<span>${label}</span></a>`;
const swDot = (col) => `<span class="sw-dot" style="background:${col}"></span>`;
const epHref = (e) => `/episodes/${e.slug}/`;
/** The last two words of a title never part (no title ends on one word alone). Text unchanged. */
function ttHTML(t) {
  const w = t.split(" ");
  return w.length < 3 ? escapeHtml(t) : `${escapeHtml(w.slice(0, -2).join(" "))} <span class="nw">${escapeHtml(w.slice(-2).join(" "))}</span>`;
}

function head(S, { title, desc, pathname, type = "website", noindex = false }) {
  const canonical = S.url + pathname;
  const og = S.url + "/assets/og.jpg";
  const t = escapeHtml(title), d = escapeHtml(desc);
  return `<!doctype html>
<html lang="en-GB" data-theme="day">
<head>
<meta charset="utf-8">
<script>try{if(localStorage.getItem("tf-lamp")==="1")document.documentElement.dataset.theme="lamp"}catch(e){}</script>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t}</title>
<meta name="description" content="${d}">
<link rel="canonical" href="${canonical}">
${noindex ? '<meta name="robots" content="noindex">\n' : ""}<meta property="og:site_name" content="${escapeHtml(S.content.title)}">
<meta property="og:type" content="${type}">
<meta property="og:title" content="${t}">
<meta property="og:description" content="${d}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${og}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="The Tempered Fables cover: a campfire at night with the show's wordmark">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${t}">
<meta name="twitter:description" content="${d}">
<meta name="twitter:image" content="${og}">
<meta name="theme-color" content="#E4DFD3">
<link rel="icon" href="/assets/cover.jpg">
<link rel="alternate" type="application/rss+xml" title="${escapeHtml(S.content.title)}" href="${escapeHtml(S.content.links.rss)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;1,400;1,500&family=IM+Fell+English+SC&family=Spectral:ital,wght@0,400;0,500;1,400&display=swap">
<link rel="stylesheet" href="/assets/styles.css">
</head>`;
}

const TABS = [["home", "/", "Home"], ["start", "/where-to-start/", "Where to start"], ["library", "/episodes/", "Library"], ["playlists", "/playlists/", "Playlists"], ["about", "/about/", "About"]];
function nav(current) {
  return `<header class="nav">
  <div class="wrap">
    <a class="wm" href="/">Tempered <i>Fables</i></a>
    <nav aria-label="Site"><ul class="tabs" role="list">
${TABS.map(([k, href, label]) => `      <li><a href="${href}"${k === current ? ` aria-current="page"` : ""}>${label}${k === current ? `<svg viewBox="0 0 100 9" preserveAspectRatio="none" aria-hidden="true"><path class="pen" d="${penUnder(2, 98, 6, 4)}" vector-effect="non-scaling-stroke"/></svg>` : ""}</a></li>`).join("\n")}
    </ul></nav>
    <button class="lampbtn" id="lamp" type="button" aria-pressed="false" title="Switch to the darker Lamplight level" hidden>Lamplight</button>
  </div>
</header>`;
}

function footer(S) {
  const L = S.content.links;
  return `<footer class="site-foot">
  <div class="wrap">
    <p class="foot-sub">Subscribe: <a href="${L.spotify}">Spotify</a> · ${L.apple ? `<a href="${L.apple}">Apple Podcasts</a> · ` : ""}<a href="${L.rss}">RSS</a> · <a href="${L.buzzsprout}">Buzzsprout</a></p>
    <p class="foot-eterna">A <a href="${L.eterna}">Wisteria</a> layer of the Eterna garden · written under the pen name ${escapeHtml(S.content.penName)}</p>
    <p class="foot-ai">Site design and build: AI-assisted</p>
  </div>
</footer>`;
}

/* The persistent player bar (v0's element ids, so src/player.js keeps working). Hidden until the first Play. */
const ICO_PREV = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="1.5" y="1.5" width="1.6" height="9" fill="currentColor"/><path d="M10.5 1.5 L3.6 6 L10.5 10.5 Z" fill="currentColor"/></svg>';
const ICO_NEXT = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="8.9" y="1.5" width="1.6" height="9" fill="currentColor"/><path d="M1.5 1.5 L8.4 6 L1.5 10.5 Z" fill="currentColor"/></svg>';
const playerBar = `<div id="player" class="player" hidden>
  <div class="wrap">
    <div class="pl-ctl">
      <button id="pl-prev" class="pl-btn" type="button" title="Previous" aria-label="Previous">${ICO_PREV}</button>
      <button id="pl-play" class="pl-btn pl-play" type="button" title="Play" aria-label="Play">${ICON_PLAY}</button>
      <button id="pl-next" class="pl-btn" type="button" title="Next" aria-label="Next">${ICO_NEXT}</button>
    </div>
    <div class="pnow"><small><span class="pl-sw" id="pl-sw"></span><span id="pl-state">Paused</span> <span id="pl-route" hidden></span></small><b id="pl-title" class="pl-title"></b></div>
    <div class="pseek"><span id="pl-cur" class="pl-time">0:00</span><input id="pl-seek" class="pl-seek" type="range" min="0" max="1000" value="0" step="1" aria-label="Seek"><span id="pl-dur" class="pl-time">0:00</span></div>
    <button id="pl-rate" class="prate" type="button" title="Playback speed" aria-label="Playback speed">1×</button>
  </div>
  <audio id="pl-audio" preload="none"></audio>
</div>`;

function page(S, opts) {
  return head(S, opts) + `
<body data-page="${opts.page}">
${opts.page === "home" ? `<a class="skip" id="skipRoute" href="#route">Skip to the route</a>\n` : ""}${nav(opts.page)}
<main id="main" data-page="${opts.page}">
${opts.body}
</main>
${footer(S)}
${playerBar}
<script src="/assets/player.js" defer></script>
<script src="/assets/app.js" defer></script>
</body>
</html>
`;
}

/* ============================ THE TEMPER STRIP (server-rendered SVG) ============================ */
// opts: {id, arcs, picks, stripH, focus (slug), minW}
function stripSVG(S, opts) {
  const { items, TOTAL, ARCG, G, PICKS } = S;
  const W = 1200;
  const arcH = opts.arcs ? Math.min(150, W * 0.11) : 0;
  const topPad = opts.picks ? 108 : 10;
  const y0 = topPad + arcH, sh = opts.stripH || 54, H = y0 + sh + 46;
  const usable = W - 2;
  const pos = {};
  let x = 1;
  items.forEach((e) => { const w = Math.max(3, (usable * e.durationSec) / TOTAL); pos[e.slug] = { x, w }; x += w; });
  const k = usable / (x - 1);
  x = 1;
  items.forEach((e) => { const p = pos[e.slug]; p.w *= k; p.x = x; p.c = x + p.w / 2; x += p.w; });
  // The shapes stretch across the column (preserveAspectRatio="none", strokes don't scale); every word
  // and pen mark sits in an HTML overlay placed by %, so type stays at its real size at any width.
  const pc = (u) => ((u / W) * 100).toFixed(3) + "%";
  const ov = [];
  const pid = opts.id + "-hatch";
  let s = `<svg class="strip" id="${opts.id}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" width="100%" height="${H}" role="group" aria-label="The temper strip: all ${items.length} stories in order, oldest first">`;
  s += `<defs><pattern id="${pid}" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(-32)"><line x1="0" y1="0" x2="0" y2="4" stroke="#22232F" stroke-width=".55" stroke-opacity=".2"/></pattern></defs>`;
  if (opts.arcs) {
    s += `<g class="arcs">`;
    ARCG.forEach((g) => {
      const list = G[g];
      for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
        const p1 = pos[list[a].slug].c, p2 = pos[list[b].slug].c, lo = Math.min(p1, p2), hi = Math.max(p1, p2);
        const h = Math.min(arcH - 8, (hi - lo) * 0.55 + 10);
        const on = opts.focus && (list[a].slug === opts.focus || list[b].slug === opts.focus);
        s += `<path class="arc${on ? " on" : ""}" data-g="${escapeHtml(g)}" data-a="${list[a].slug}" data-b="${list[b].slug}" d="M${lo.toFixed(1)} ${y0} C${lo.toFixed(1)} ${(y0 - h * 1.33).toFixed(1)} ${hi.toFixed(1)} ${(y0 - h * 1.33).toFixed(1)} ${hi.toFixed(1)} ${y0}"/>`;
      }
    });
    s += `</g>`;
  }
  s += `<g class="ribbon">`;
  items.forEach((e) => {
    const p = pos[e.slug];
    const hitY = y0 - (opts.arcs ? arcH : topPad), hitH = (opts.arcs ? arcH : topPad) + sh + 8;
    s += `<a class="seg" href="${epHref(e)}" data-slug="${e.slug}" aria-label="${escapeHtml(`${e.title}, ${mins(e.durationSec)}`)}">`
      + `<rect class="hit" x="${p.x.toFixed(2)}" y="${hitY}" width="${p.w.toFixed(2)}" height="${hitH}" fill="transparent"/>`
      + `<rect class="segr" x="${p.x.toFixed(2)}" y="${y0}" width="${p.w.toFixed(2)}" height="${sh}" fill="${e.col}" stroke="#22232F" stroke-width=".6" vector-effect="non-scaling-stroke"/>`
      + `<rect x="${p.x.toFixed(2)}" y="${y0}" width="${p.w.toFixed(2)}" height="${sh}" fill="url(#${pid})" pointer-events="none"/>`
      + `<line x1="${p.x.toFixed(2)}" x2="${(p.x + p.w).toFixed(2)}" y1="${y0 + 3.5}" y2="${y0 + 3.5}" stroke="#F2EDE2" stroke-opacity=".45" stroke-width="1" vector-effect="non-scaling-stroke" pointer-events="none"/>`
      + (e.genres.length && opts.arcs ? `<line class="gdot" x1="${p.c.toFixed(1)}" x2="${p.c.toFixed(1)}" y1="${y0 - 5}" y2="${y0 - 1}" stroke="var(--ink)" stroke-width="4" vector-effect="non-scaling-stroke" pointer-events="none"/>` : "")
      + `</a>`;
  });
  s += `</g><rect x="1" y="${y0}" width="${usable}" height="${sh}" fill="none" stroke="var(--ink)" stroke-width="1.2" vector-effect="non-scaling-stroke" pointer-events="none"/>`;
  // year ticks, labels in the overlay: the end label first; a year label that would come within
  // 8 px of a placed one at the narrowest unscrolled width (~330 px for the episode strip) is skipped (its tick stays)
  const last = items[items.length - 1], pl = pos[last.slug];
  const endLabel = `${MONTHS[+last.date.slice(5, 7) - 1]} ${last.year}`;
  const narrow = opts.minW || 1100;               // px: the strip is never drawn narrower than this... except unscrolled on tablets
  const unit = (W / Math.min(narrow, opts.stripH === 30 ? 330 : 640)); // viewBox units per px at the narrowest unscrolled width
  const tw = (t) => (t.length * 7.4 + 8) * unit;
  ov.push(`<span class="ax end" style="left:${pc(pl.x + pl.w)};top:${y0 + sh + 10}px">${endLabel}</span>`);
  const placed = [[pl.x + pl.w - tw(endLabel), pl.x + pl.w]];
  [...new Set(items.map((e) => e.year))].forEach((y, yi) => {
    const f = items.find((e) => e.year === y), p = pos[f.slug];
    s += `<line x1="${p.x.toFixed(1)}" x2="${p.x.toFixed(1)}" y1="${y0 + sh}" y2="${y0 + sh + 12}" stroke="var(--ink)" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    const label = yi === 0 ? `${MONTHS[+f.date.slice(5, 7) - 1]} ${y}` : y;
    const bx = [p.x, p.x + tw(label)];
    if (!placed.some((q) => bx[0] < q[1] && q[0] < bx[1])) {
      placed.push(bx);
      ov.push(`<span class="ax" style="left:${pc(p.x)};top:${y0 + sh + 10}px">${label}</span>`);
    }
  });
  if (opts.picks) {
    // neighbours closer than a pen circle at the narrowest unscrolled width step up a row, so no two circles touch
    // (greedy: each circle takes the lowest of three rows whose last circle is far enough away)
    const near = 34 * unit, ROWS = [82, 50, 18], lastIn = ROWS.map(() => -9999);
    PICKS.slice().sort((a, b) => a.ep.i - b.ep.i).forEach((pk) => {
      const p = pos[pk.ep.slug];
      let row = ROWS.findIndex((_, r) => p.c - lastIn[r] >= near);
      if (row < 0) row = lastIn.indexOf(Math.min(...lastIn));
      lastIn[row] = p.c;
      const cy = ROWS[row];
      s += `<line x1="${p.c.toFixed(1)}" x2="${p.c.toFixed(1)}" y1="${cy + 15}" y2="${y0 - 1}" stroke="var(--bronzeInk)" stroke-width=".9" vector-effect="non-scaling-stroke"/>`;
      ov.push(`<span class="pk" data-k="${pk.k}" style="left:${pc(p.c)};top:${cy - 15}px"><svg viewBox="-15 -15 30 30" aria-hidden="true"><path class="pen warm" d="${penCircle(0, 0, 13, 13, pk.k * 7 + 3)}"/></svg><span class="picknum">${pk.k}</span></span>`);
    });
  }
  if (opts.focus && pos[opts.focus]) {
    const p = pos[opts.focus];
    s += `<line x1="${p.c.toFixed(1)}" x2="${p.c.toFixed(1)}" y1="${y0 + sh + 11}" y2="${H - 3}" stroke="var(--blueInk)" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    ov.push(`<span class="fc" style="left:${pc(p.c)};top:${y0 - 11}px;height:${sh + 22}px;--w:${pc(p.w)}"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="pen focus" vector-effect="non-scaling-stroke" d="${penCircle(50, 50, 46, 46, opts.focus.length * 13 + 5)}"/></svg></span>`
      + `<span class="fcdot" style="left:${pc(p.c)};top:${H - 5}px"></span>`);
  }
  s += `</svg>`;
  return `<div class="scroller"><div class="stripbox" style="--minw:${opts.minW || 0}px;height:${H}px">${s}<div class="strip-ov" aria-hidden="true">${ov.join("")}</div></div></div>`;
}

/* ============================ THE CONSTELLATION (static plate) ============================ */
// Wide charts: two rows, 1→4 left to right, then 5→8 back right to left; labels above the top row and
// below the bottom row, in their own grid cells, so the route never crosses words. Narrow charts (a
// container query in styles.css) become a list: stars down the left, titles to their right.
// The route band places stars by % across and px down, so it needs no measuring and no JS.
const JIT = [[-14, 6], [10, -8], [-6, 9], [14, -4], [-10, -7], [8, 8], [-12, -6], [6, 5]];
const BAND_H = 150, ROW_Y = [38, 112];
function starPos(k) {
  const i = k - 1, row = k <= 4 ? 0 : 1, col = row ? 8 - k : k - 1;
  return { row, col, xp: ((col + 0.5) / 4) * 100 + JIT[i][0] / 11, y: ROW_Y[row] + JIT[i][1] };
}
function glyphInner(pk) {
  const c = pk.ep.col;
  const rays = [0, 45, 90, 135, 180, 225, 270, 315].map((a, i) => {
    const r = i % 2 ? 12 : 16, t = (a * Math.PI) / 180;
    return `<line x1="${(Math.cos(t) * 9).toFixed(1)}" y1="${(Math.sin(t) * 9).toFixed(1)}" x2="${(Math.cos(t) * r).toFixed(1)}" y2="${(Math.sin(t) * r).toFixed(1)}"/>`;
  }).join("");
  return `<g stroke="var(--ink)" stroke-width="1" stroke-linecap="round">${rays}</g><circle r="7" fill="var(--paper2)" stroke="${c}" stroke-width="3.2"/><circle r="8.6" fill="none" stroke="var(--ink)" stroke-width=".8"/>`;
}
const glyphSVG = (pk) => `<svg class="glyph" viewBox="-17 -17 34 34" aria-hidden="true">${glyphInner(pk)}</svg>`;

function consMarkup(S, { withHead, onStart }) {
  const { PICKS, picks, content } = S;
  const href = (pk) => (onStart ? `#pick-${pk.k}` : `/where-to-start/#pick-${pk.k}`);
  const stars = PICKS.map((pk) => {
    const p = starPos(pk.k);
    return `<a class="cstar k${pk.k} ${p.row ? "row1" : "row0"}" href="${href(pk)}" data-k="${pk.k}" data-slug="${pk.ep.slug}" style="grid-column:${p.col + 1}" aria-label="${escapeHtml(`${pk.k} of ${PICKS.length}: ${pk.ep.title}, ${mins(pk.ep.durationSec)}${pk.k === 1 ? ", start here" : ""}`)}">${glyphSVG(pk)}<span class="lab"><span class="num">${pk.k}</span><span class="tt">${ttHTML(pk.ep.title)}</span><span class="st">${mins(pk.ep.durationSec)}${pk.k === 1 ? " · <b>start here</b>" : ""}</span></span></a>`;
  }).join("\n");
  // the band: route (dotted, unheard), masks, glyphs, the next-star pen ring, faint specks
  const pts = PICKS.map((pk) => starPos(pk.k));
  let band = `<svg class="band-svg" width="100%" height="${BAND_H}" aria-hidden="true" focusable="false">`;
  const r = rnd(8);
  for (let i = 0; i < 26; i++) {
    const xp = 2 + r() * 96, y = 8 + r() * (BAND_H - 16), sz = r() * 0.9 + 0.35;
    if (pts.some((q) => Math.abs(q.xp - xp) < 4 && Math.abs(q.y - y) < 26)) continue;
    band += `<circle class="speck" cx="${xp.toFixed(1)}%" cy="${y.toFixed(1)}" r="${sz.toFixed(2)}"/>`;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    band += `<line class="route unheard" data-seg="${i + 1}" x1="${pts[i].xp.toFixed(2)}%" y1="${pts[i].y}" x2="${pts[i + 1].xp.toFixed(2)}%" y2="${pts[i + 1].y}"/>`;
  }
  PICKS.forEach((pk, i) => {
    const p = pts[i];
    band += `<svg class="bstar" x="${p.xp.toFixed(2)}%" y="${p.y}" overflow="visible"><circle class="mask" r="21"/>${glyphInner(pk)}${pk.k === 1 ? `<path class="pen next-ring" d="${penCircle(0, 0, 23, 23, 6)}"/>` : ""}</svg>`;
  });
  band += `</svg>`;
  const pk1 = PICKS[0], e1 = pk1.ep;
  const panel = `<aside class="cpanel" aria-live="polite">
        <p class="kick">Star 1 of ${PICKS.length} · start here</p>
        <h3>${escapeHtml(e1.title)}</h3>
        <blockquote>“${escapeHtml(pk1.line)}”</blockquote><cite>${escapeHtml(content.penName)}, ${escapeHtml(picks.citation)}</cite>
        <p class="meta"><span>${swDot(e1.col)} ${escapeHtml(e1.stop)}</span><span>${mins(e1.durationSec)}</span><span>${e1.dateLabel}</span></p>
        <div class="row">${playBtn(e1)}<a class="btn ghost" href="${epHref(e1)}">Open story</a></div>
      </aside>`;
  return `<div class="conshead">
      <div>${withHead ? `<h2 id="routeH" tabindex="-1">${escapeHtml(picks.heading)}</h2><p class="src">${escapeHtml(picks.sourceLine)}</p>` : ""}
        <p class="how">Start at 1 and follow the line. Choose a star to read Cloever's line about it, then press Play.</p></div>
      <div class="routectl" data-needs-js hidden><button class="btn route-play" type="button">${ICON_PLAY}<span>Play from 1</span></button><button class="btn ghost route-cont" type="button" hidden></button><span class="prog" aria-live="polite"></span><button class="linkbtn clr route-clear" type="button" hidden>Clear heard</button></div>
    </div>
    <div class="consgrid">
      <div class="chart" role="group" aria-label="${escapeHtml(picks.heading)}: eight stars, numbered in listening order">
        <svg class="atlas" viewBox="0 0 1000 600" preserveAspectRatio="none" aria-hidden="true" focusable="false"><g class="grat">${[1, 2, 3, 4, 5].map((i) => `<path vector-effect="non-scaling-stroke" d="M8 ${i * 100} Q500 ${i * 100 - 36} 992 ${i * 100}"/>`).join("")}${[1, 2, 3, 4, 5, 6, 7, 8].map((i) => { const x = (1000 * i) / 9; return `<path vector-effect="non-scaling-stroke" d="M${x.toFixed(1)} 8 L${(500 + (x - 500) * 0.86).toFixed(1)} 592"/>`; }).join("")}</g></svg>
        <div class="cgrid">
${stars}
          <div class="band">${band}</div>
        </div>
      </div>
      ${panel}
    </div>`;
}

/* ============================ PAGES ============================ */
function lrow(S, e) {
  const pk = S.PICKSET.get(e.slug);
  return `<li class="lrow" data-i="${e.i}" data-year="${e.year}" data-dur="${e.durationSec}" data-kind="${e.kind}"${pk ? ` data-pick="${pk}"` : ""}>
    <span class="sw" style="background:${e.col}" title="${escapeHtml(e.stop)}"></span>
    <span class="no">${e.number != null ? e.number : "·"}</span>
    <div class="tt"><h3><a href="${epHref(e)}">${escapeHtml(e.title)}</a>${pk ? `<span class="pickmark">Pick ${pk}</span>` : ""}${e.genres.length ? `<span class="tag">${escapeHtml(e.genres.join(", "))}</span>` : ""}</h3>${e.logline ? `<p>${escapeHtml(e.logline)}</p>` : ""}</div>
    <div class="lc"><div class="lenbar" aria-hidden="true"><i style="width:${((100 * e.durationSec) / S.MAXD).toFixed(1)}%"></i></div><div class="len">${mins(e.durationSec)}</div></div>
    <span class="date">${e.dateLabel}</span>
    <span class="pl">${playBtn(e, "btn ghost")}</span></li>`;
}

function homePage(S) {
  const { items, content, quotes, ARCG, G, TAGGED } = S;
  const q1 = quotes.quotes[0];
  const body = `<section class="view" id="v-home">
  <div class="wrap">
    <div class="hero">
      <div>
        <p class="kicker">${escapeHtml(content.penName)} · ${items.length} stories · ${S.span}</p>
        <h1 class="title">Tempered <em>Fables</em></h1>
        <p class="tagline">${escapeHtml(content.tagline)}</p>
        <div class="heroquote"><q>${escapeHtml(q1.text)}</q><a class="btn ghost" href="/where-to-start/">Where to start</a></div>
      </div>
      <figure class="plate coverplate">
        <img src="/assets/cover.jpg" alt="Tempered Fables cover: a campfire at night with the show's wordmark" width="600" height="600">
        <figcaption class="cap"><span>Plate I</span><span>The cover</span></figcaption>
      </figure>
    </div>
    <div class="stripsec">
      <div class="striphead">
        <h2>The temper strip</h2>
        <p>Every story laid end to end along one ribbon, coloured by its place on the temper ramp from straw to blue; each width is its length.</p>
      </div>
      <div class="genres" id="genreKey"><span class="lbl">Arcs join stories that share a genre:</span>${ARCG.map((g) => `<a class="gchip" href="/playlists/${slugify(g)}/" data-g="${escapeHtml(g)}">${escapeHtml(g)} · ${G[g].length}</a>`).join("")}<span class="count">${TAGGED} of ${items.length} tagged</span></div>
      ${stripSVG(S, { id: "homeStrip", arcs: true, picks: true, minW: 1100 })}
      <div class="ramp">${STOPS.map((s) => `<span><span class="sw" style="background:${s.hex}"></span>${s.name} <span>~${s.c}°C</span></span>`).join("")}<span>Temper colours of steel, by heat.</span></div>
      <div id="homeCardWrap"><p class="hint" id="homeHint" data-needs-js hidden>Hover or tap a segment.</p><div class="card" id="homeCard" hidden></div></div>
    </div>
    <section class="conssec" id="route" aria-labelledby="routeH">
    ${consMarkup(S, { withHead: true, onStart: false })}
    </section>
    <section class="libinto" aria-labelledby="libintoH">
      <h2 id="libintoH">The library</h2>
      <div class="row"><a class="btn" href="/episodes/">All ${items.length} stories</a><a class="btn ghost" href="/playlists/">Playlists by genre</a><a class="btn ghost" href="/where-to-start/">Where to start</a></div>
    </section>
  </div>
</section>`;
  return page(S, { page: "home", title: `${content.title} · ${content.tagline}`, desc: `${content.tagline} ${items.length} stories by ${content.penName}, ${S.span}.`, pathname: "/", body });
}

function startPage(S) {
  const { PICKS, picks, quotes } = S;
  const q1 = quotes.quotes[0];
  const body = `<section class="view" id="v-start">
  <div class="wrap">
    <div class="bigplate">${CORNERS}
      <div class="platehead"><h1 id="routeH" tabindex="-1">${escapeHtml(picks.heading)}</h1><span class="no">Plate II</span></div>
      <p class="opener"><span>“${escapeHtml(q1.text)}”</span><cite>${escapeHtml(q1.who)}, ${escapeHtml(q1.source)}</cite></p>
      <section class="conssec" id="route" aria-labelledby="routeH">
      ${consMarkup(S, { withHead: false, onStart: true })}
      </section>
      ${stripSVG(S, { id: "startStrip", picks: true, stripH: 40, minW: 1100 })}
      <ol class="picks" id="picks">
${PICKS.map((p) => `      <li class="pick" id="pick-${p.k}" data-k="${p.k}" data-slug="${p.ep.slug}">
        <div class="n"><svg viewBox="0 0 60 62" aria-hidden="true"><path class="pen warm" d="${penUnder(10, 54, 52, p.k * 11)}"/></svg>${p.k}</div>
        <div><h2 class="ph3"><a href="${epHref(p.ep)}">${escapeHtml(p.ep.title)}</a></h2><blockquote>“${escapeHtml(p.line)}”</blockquote>
        <div class="meta"><span>${swDot(p.ep.col)} ${escapeHtml(p.ep.stop)}</span><span>${mins(p.ep.durationSec)}</span><span>${p.ep.dateLabel}</span>${playBtn(p.ep)}<a class="linkbtn" href="${epHref(p.ep)}">Plate</a></div></div></li>`).join("\n")}
      </ol>
      <p class="srcnote">${escapeHtml(picks.heading)}: ${escapeHtml(S.content.penName)}, ${escapeHtml(picks.citation)}.</p>
    </div>
  </div>
</section>`;
  return page(S, { page: "start", title: `Where to start · ${S.content.title}`, desc: `${picks.heading}: eight stories, ${picks.sourceLine}.`, pathname: "/where-to-start/", body });
}

const SORTS = { chron: "Oldest first", recent: "Newest first", short: "Shortest first", long: "Longest first", picks: "Cloever's picks first" };
const FILTERS = { all: "All", y2018: "2018", y2019: "2019", y2020: "2020", lt15: "Under 15 min", m15: "15 to 25 min", gt25: "Over 25 min", picks: "Cloever's picks", other: "Journals and intros" };
function libraryPage(S) {
  const { items } = S;
  const chips = (map, sel) => Object.entries(map).map(([k, v]) => `<button class="fchip" type="button" data-k="${k}" aria-pressed="${k === sel}">${escapeHtml(v)}</button>`).join("");
  const body = `<section class="view" id="v-library">
  <div class="wrap">
    <div class="bigplate">${CORNERS}
      <div class="platehead"><h1>All stories</h1><span class="no">Plate III</span></div>
      <div class="libtools" data-needs-js hidden>
        <div class="grp" id="fSort"><span class="lbl">Order</span>${chips(SORTS, "chron")}</div>
        <div class="grp" id="fFilter"><span class="lbl">Show</span>${chips(FILTERS, "all")}</div>
      </div>
      <div class="libways"><span class="lbl">Genres</span>${S.genreNames.map((g) => `<a class="gchip" href="/playlists/${slugify(g)}/">${escapeHtml(g)} · ${S.G[g].length}</a>`).join("")}</div>
      <p class="count" id="libCount" aria-live="polite">${items.length} of ${items.length}</p>
      <ul class="lib" id="lib">
${items.map((e) => lrow(S, e)).join("\n")}
      </ul>
    </div>
  </div>
</section>`;
  return page(S, { page: "library", title: `Library · ${S.content.title}`, desc: `All ${items.length} stories of ${S.content.title}, ${S.span}: by length, year, genre and Cloever's picks.`, pathname: "/episodes/", body });
}

/* EP 31's engraving: three islands, one leader to one island, one label (Gojarna is Eternal Winter). */
function islands() {
  const W = 640, H = 270;
  let s = `<svg class="engr" viewBox="0 0 ${W} 312" role="img" aria-label="Engraved plate: the northern islands">`;
  s += `<defs><pattern id="ih" width="3.2" height="3.2" patternUnits="userSpaceOnUse" patternTransform="rotate(28)"><line x1="0" y1="0" x2="0" y2="3.2" stroke="var(--ink)" stroke-width=".7"/></pattern><pattern id="ih2" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(-20)"><line x1="0" y1="0" x2="0" y2="5" stroke="var(--ink)" stroke-width=".45"/></pattern></defs>`;
  const r = rnd(31);
  // star specks, kept clear of the label boxes (both layouts)
  const clear = [[300, 0, 340, 80]];
  for (let i = 0; i < 40; i++) {
    const x = r() * W, y = r() * 90, rr = r() * 0.9 + 0.3;
    if (clear.some(([bx, by, bw, bh]) => x > bx && x < bx + bw && y > by && y < by + bh)) continue;
    s += `<circle class="star" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rr.toFixed(2)}" fill="var(--ink)" opacity=".55"/>`;
  }
  for (let y = 184; y < H; y += 5) {
    let x = 0;
    while (x < W) { const len = 30 + r() * 110; s += `<line x1="${x.toFixed(1)}" y1="${y}" x2="${Math.min(W, x + len).toFixed(1)}" y2="${y}" stroke="var(--ink)" stroke-width="${(0.4 + (y - 184) / 180).toFixed(2)}"/>`; x += len + 4 + r() * 16; }
  }
  const isl = [["M60 184 L92 150 L108 160 L132 118 L150 132 L176 104 L206 140 L224 134 L250 184 Z", "M132 118 L150 132 L162 124 L176 104 L190 122 L170 130 L150 140 Z"],
    ["M262 184 L300 120 L320 134 L356 62 L384 100 L402 92 L446 184 Z", "M356 62 L384 100 L372 104 L360 96 L344 104 L338 98 Z"],
    ["M468 184 L500 148 L520 156 L548 126 L578 160 L600 152 L622 184 Z", "M548 126 L566 146 L552 150 L540 142 Z"]];
  isl.forEach(([d, cap]) => { s += `<path d="${d}" fill="url(#ih)" stroke="var(--ink)" stroke-width="1.1"/><path d="${cap}" fill="var(--paper)" stroke="var(--ink)" stroke-width=".9"/><path d="${cap}" fill="url(#ih2)"/>`; });
  // one label, two layouts: one line beside the elbow (wide), two lines under it (narrow; CSS picks)
  s += `<path class="lead" d="M356 66 L356 30 L410 30"/><circle cx="356" cy="66" r="2.4" fill="var(--ink)"/>`;
  s += `<text class="lab-goj one" x="416" y="35">Gojarna · “Eternal Winter”</text>`;
  s += `<text class="lab-goj two" x="416" y="26" aria-hidden="true"><tspan x="416">Gojarna ·</tspan><tspan x="416" dy="27">“Eternal Winter”</tspan></text>`;
  s += `<path class="lead span" d="M60 274 L60 282 L622 282 L622 274 M341 282 L341 288"/><text class="lab-north" x="341" y="306" text-anchor="middle">the Northern Islands</text>`;
  return s + `</svg>`;
}

const LORE = { 31: { name: "Gojarna", fact: "otherwise known in the world of Tempered Fables as Eternal Winter (EP 31)" } };
function episodePage(S, e) {
  const { items, PICKSET } = S;
  const prev = items[e.i - 1], next = items[e.i + 1];
  // the Lore row only when it adds something: EP 31's logline already says Gojarna is Eternal Winter (Edenra, 17 Dec)
  const lore0 = LORE[e.number];
  const lore = lore0 && !(e.logline.includes(lore0.name) && /eternal winter/i.test(e.logline)) ? lore0 : null;
  const title = e.number === 31 ? `Journey To <em>Gojarna</em> Of The Northern Islands` : escapeHtml(e.short);
  const pk = PICKSET.get(e.slug);
  const pn = (x, dir) => x
    ? `<a class="pn" href="${epHref(x)}" rel="${dir}">${swDot(x.col)}<span><small>${dir === "prev" ? "← Earlier on the strip" : "Later on the strip →"}</small><span class="t">${escapeHtml(x.title)}</span></span></a>`
    : `<span class="pn end"><span><small>${dir === "prev" ? "← Earlier on the strip" : "Later on the strip →"}</small><span class="t">${dir === "prev" ? "Start of the strip" : "End of the strip"}</span></span></span>`;
  const body = `<section class="view" id="v-ep">
  <div class="wrap">
    <article class="bigplate ep" data-slug="${e.slug}">${CORNERS}
      <div class="platehead"><span class="no">${escapeHtml(e.label)}${e.genres.length ? " · " + escapeHtml(e.genres.join(", ")) : ""}</span><span class="no">Plate ${ROMAN(e.i + 1)} of ${ROMAN(items.length)}</span></div>
      <div class="epgrid">
        <div><h1>${title}</h1>${e.number === 31 ? islands() : ""}
          <div class="epstrip">${stripSVG(S, { id: "epStrip", stripH: 30, focus: e.slug, minW: 900 })}</div>
          <!-- every episode's feed artwork is the show cover (checked 19 Dec 2026: 42 files, one picture), so the local copy serves it once, cached.
               EP 31 already fills this column with its engraving, so it goes without. -->
          ${e.number === 31 ? "" : `<figure class="plate epart" aria-hidden="true"><img src="/assets/cover.jpg" alt="" width="900" height="900" loading="lazy"><figcaption class="cap"><span>${escapeHtml(e.label)}</span><span>By the fire</span></figcaption></figure>`}</div>
        <div>
          ${e.logline ? `<p class="eplog">${escapeHtml(e.logline)}</p>` : ""}
          <dl class="facts">
            <dt>Length</dt><dd>${mmss(e.durationSec)}</dd>
            <dt>Released</dt><dd><time datetime="${e.date}">${e.dateLabel}</time></dd>
            <dt>Temper</dt><dd>${swDot(e.col)} ${escapeHtml(e.stop)}, ${e.i + 1} of ${items.length} along the strip</dd>
            ${lore ? `<dt>Lore</dt><dd>${escapeHtml(lore.name)}: ${escapeHtml(lore.fact)}</dd>` : ""}
            ${pk ? `<dt>Pick</dt><dd><a href="/where-to-start/#pick-${pk}">Cloever's recommendation ${pk}</a></dd>` : ""}
          </dl>
          ${playBtn(e)}
          ${e.notes.length ? `<details class="credits notes"><summary>Show notes</summary><div class="notes-body">${e.notes.map((b) => `<p>${b}</p>`).join("")}</div></details>` : ""}
          ${e.credits.length ? `<details class="credits"><summary>Music credits</summary><div class="notes-body">${e.credits.map((b) => `<p>${b}</p>`).join("")}</div></details>` : ""}
          <nav class="prevnext" aria-label="Along the strip">${pn(prev, "prev")}${pn(next, "next")}</nav>
        </div>
      </div>
    </article>
  </div>
</section>`;
  return page(S, { page: "episode", type: "article", title: `${e.title} · ${S.content.title}`, desc: e.logline || `${e.title}, from ${S.content.title}.`, pathname: epHref(e), body });
}

function playlistsPage(S) {
  const { G, genreNames, items } = S;
  const body = `<section class="view" id="v-playlists">
  <div class="wrap">
    <div class="bigplate">${CORNERS}
      <div class="platehead"><h1>Playlists</h1><span class="no">Plate IV</span></div>
      <p class="count">${S.TAGGED} of ${items.length} stories carry a genre in the feed.</p>
      <ul class="plist">
${genreNames.map((g) => `        <li><a href="/playlists/${slugify(g)}/"><span class="gname">${escapeHtml(g)}</span><span class="gdots" aria-hidden="true">${G[g].map((e) => swDot(e.col)).join("")}</span><span class="gn">${G[g].length} ${G[g].length === 1 ? "story" : "stories"}</span></a></li>`).join("\n")}
      </ul>
      <p class="hint"><a href="/episodes/">All ${items.length} stories</a> · <a href="/where-to-start/">Where to start</a></p>
    </div>
  </div>
</section>`;
  return page(S, { page: "playlists", title: `Playlists · ${S.content.title}`, desc: `${S.content.title} by genre: ${genreNames.join(", ")}.`, pathname: "/playlists/", body });
}

function genrePage(S, g) {
  const list = S.G[g];
  const body = `<section class="view" id="v-genre">
  <div class="wrap">
    <div class="bigplate">${CORNERS}
      <div class="platehead"><h1>${escapeHtml(g)}</h1><span class="no"><a href="/playlists/">Playlists</a></span></div>
      <div class="routectl gplay"><span class="count">${list.length} ${list.length === 1 ? "story" : "stories"}</span><button class="btn play-btn" type="button" data-queue="${slugify(g)}" data-needs-js hidden>${ICON_PLAY}<span>Play all</span></button></div>
      <ul class="lib">
${list.map((e) => lrow(S, e)).join("\n")}
      </ul>
    </div>
  </div>
</section>`;
  return page(S, { page: "playlist", title: `${g} · Playlists · ${S.content.title}`, desc: `${list.length} ${g} ${list.length === 1 ? "story" : "stories"} from ${S.content.title}.`, pathname: `/playlists/${slugify(g)}/`, body });
}

function seasonStub(S, n) {
  const body = `<section class="view" id="v-season">
  <div class="wrap">
    <div class="bigplate small">${CORNERS}
      <div class="platehead"><h1>Season ${n}</h1></div>
      <p class="lead">Seasons aren't tracked; see <a href="/episodes/">all stories</a>.</p>
    </div>
  </div>
</section>`;
  return page(S, { page: "season", title: `Season ${n} · ${S.content.title}`, desc: "Seasons aren't tracked; see all stories.", pathname: `/playlists/season-${n}/`, noindex: true, body });
}

// v0 playlist addresses that genre normalisation renamed: keep old links working
const MOVED_PLAYLISTS = { "horror-speculative-horror": "speculative-horror" };
function movedStub(S, from, to) {
  const body = `<section class="view" id="v-moved">
  <div class="wrap">
    <div class="bigplate small">${CORNERS}
      <div class="platehead"><h1>This playlist has moved</h1></div>
      <p class="lead">See <a href="/playlists/${to}/">its new page</a>, or <a href="/episodes/">all stories</a>.</p>
    </div>
  </div>
</section>`;
  return page(S, { page: "season", title: `Playlist moved · ${S.content.title}`, desc: "This playlist has moved.", pathname: `/playlists/${from}/`, noindex: true, body });
}

export function aboutBody(raw) {
  return raw.replace(/<!--[\s\S]*?-->\s*/g, "");
}
function aboutPage(S, raw) {
  const body = `<section class="view" id="v-about">
  <div class="wrap">
    <div class="bigplate about">${CORNERS}
      <div class="aboutgrid">
${aboutBody(raw)}
        <figure class="plate coverplate aboutcover">
          <img src="/assets/cover.jpg" alt="Tempered Fables cover: a campfire at night with the show's wordmark" width="900" height="900" loading="lazy">
          <figcaption class="cap"><span>Plate I</span><span>By the fire</span></figcaption>
        </figure>
      </div>
    </div>
  </div>
</section>`;
  return page(S, { page: "about", title: `About · ${S.content.title}`, desc: S.content.tagline, pathname: "/about/", body });
}

function notFoundPage(S) {
  const body = `<section class="view" id="v-404">
  <div class="wrap">
    <div class="bigplate small">${CORNERS}
      <div class="platehead"><h1>Page not found</h1><span class="no">404</span></div>
      <p class="lead">That page doesn't exist.</p>
      <div class="row"><a class="btn" href="/">Home</a><a class="btn ghost" href="/episodes/">Library</a></div>
    </div>
  </div>
</section>`;
  return page(S, { page: "404", title: `Not found · ${S.content.title}`, desc: "Page not found.", pathname: "/404", noindex: true, body });
}

/* ============================ BUILD ============================ */
export async function loadFeed(content, cacheFile = path.join(__dirname, "feed-cache.rss"), { offline = false } = {}) {
  if (!offline) {
    try {
      const res = await fetch(content.feedUrl, { headers: { "user-agent": "TemperedFablesBuild/2.0" }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const xml = await res.text();
      if (!xml.includes("<item")) throw new Error("Feed had no items");
      await fs.writeFile(cacheFile, xml);
      console.log("✓ Fetched live feed and refreshed cache.");
      return xml;
    } catch (err) {
      console.warn(`! Live feed unavailable (${err.message}). Using feed-cache.rss.`);
    }
  }
  return fs.readFile(cacheFile, "utf8");
}

/** Build the whole site. Returns {outDir, pages: [url paths], items}. */
export async function build({ outDir = path.join(__dirname, "dist"), xml, offline = false, quiet = false } = {}) {
  const sources = await loadSources();
  if (!xml) xml = await loadFeed(sources.content, undefined, { offline });
  const S = makeSite(parseFeed(xml), sources);
  const log = quiet ? () => {} : console.log;
  log(`✓ Parsed ${S.items.length} episodes.`);

  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(path.join(outDir, "assets"), { recursive: true });
  for (const f of ["styles.css", "player.js", "app.js", "cover.jpg", "og.jpg"]) {
    await fs.copyFile(path.join(SRC, f), path.join(outDir, "assets", f));
  }

  const pages = [];
  const write = async (urlPath, html) => {
    const dir = path.join(outDir, urlPath);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "index.html"), html);
    pages.push(urlPath);
  };

  await write("/", homePage(S));
  await write("/where-to-start/", startPage(S));
  await write("/episodes/", libraryPage(S));
  for (const e of S.items) await write(epHref(e), episodePage(S, e));
  await write("/playlists/", playlistsPage(S));
  for (const g of S.genreNames) await write(`/playlists/${slugify(g)}/`, genrePage(S, g));
  for (const n of [1, 4]) await write(`/playlists/season-${n}/`, seasonStub(S, n));
  for (const [from, to] of Object.entries(MOVED_PLAYLISTS)) await write(`/playlists/${from}/`, movedStub(S, from, to));
  await write("/about/", aboutPage(S, await fs.readFile(path.join(SRC, "about.html"), "utf8")));
  await fs.writeFile(path.join(outDir, "404.html"), notFoundPage(S));

  // data for the client (player queues, filters); newest first as v0 shipped it
  await fs.writeFile(path.join(outDir, "episodes.json"), JSON.stringify({
    title: S.content.title, image: S.channel.image,
    picks: S.PICKS.map((p) => ({ k: p.k, slug: p.ep.slug, line: p.line })),
    episodes: S.items.slice().reverse().map((e) => ({
      slug: e.slug, title: e.title, number: e.number, kind: e.kind, audio: e.audio, image: e.image,
      duration: e.durationSec, date: e.dateISO, dateKL: e.date, genres: e.genres, logline: e.logline,
      colour: e.col, temper: e.stop, strip: e.i + 1, pick: S.PICKSET.get(e.slug) || null,
    })),
  }, null, 2));

  await fs.writeFile(path.join(outDir, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${S.url}/sitemap.xml\n`);
  await fs.writeFile(path.join(outDir, ".nojekyll"), "");
  try { const host = new URL(S.url).host; if (host) await fs.writeFile(path.join(outDir, "CNAME"), host + "\n"); } catch {}
  await fs.writeFile(path.join(outDir, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    pages.map((u) => `  <url><loc>${S.url}${u}</loc></url>`).join("\n") + `\n</urlset>\n`);

  log(`✓ Built site to ${outDir}`);
  log(`  ${S.items.length} episodes · ${S.genreNames.length} genres · ${pages.length} pages + 404`);
  return { outDir, pages, items: S.items, site: S };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  build({ offline: process.argv.includes("--offline") }).catch((e) => { console.error(e); process.exit(1); });
}
