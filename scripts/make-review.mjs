/* ==========================================================================
   THE YEAR IN REVIEW, AS A PDF

   `npm run review` writes assets/review/<year>.pdf. The club asked for the
   calendar year in full - detail, graphics, figures - and a calendar year is
   the one frame the website cannot show, because every figure it publishes is
   derived per season.

   CHROME'S CLI, NOT THE DEVTOOLS PROTOCOL, for the reasons make-covers.mjs
   and make-programme.mjs already paid for: `--headless=new` hangs on this
   machine trying to open a display link, a launch with no `--user-data-dir`
   hands the URL to the Chrome the person already has open and waits for a
   window that never appears, and Chrome does not exit after doing the job.
   Start it, wait for the file, kill it.

   THE DEPLOY CANNOT RUN THIS. Vercel's build has no browser, which is why the
   output is committed like the share cards and the programme.

   IT DECLARES ITS OWN FONTS, which the programme does not and should. Naming
   Archivo in a stylesheet without an @font-face rule gets you Helvetica: the
   file is in assets/fonts/ and the little server below is already serving it,
   so the document is set in the club's own type rather than in whatever the
   printing machine happened to have.
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { buildDataset } from '../src/lib/dataset.mjs';
import { reviewYear, reviewBody } from '../src/lib/review-year.mjs';
import { oppBadge } from '../src/templates/home.mjs';
import { esc } from '../src/lib/html.mjs';
import * as S from '../src/lib/stats.mjs';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'assets', 'review');
const TMP = path.join(ROOT, '.review-tmp');
const PROFILE = path.join(os.tmpdir(), 'sa-review-profile');
const YEAR = (process.argv.find((a) => /^\d{4}$/.test(a)) || '2026');

const CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  process.env.CHROME_PATH,
].filter(Boolean).find((p) => fs.existsSync(p));
if (!CHROME) { console.error('No Chrome found. Install one, or set CHROME_PATH.'); process.exit(2); }

const d = buildDataset();
const r = reviewYear(d, YEAR);
if (!r.comp.length) { console.log(`Nothing played in ${YEAR}, so there is no year to review.`); process.exit(0); }

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });

const INK = '#0d0d0f';
const ORANGE = '#FF7034';

/* THE DOCUMENT'S OWN STYLESHEET. It loads none of the site's: home.css is
   built for a dark animated page and drags in every atmospheric layer, which
   Chrome embeds - the programme's first version came out at 22MB that way.
   An undefined custom property deletes its whole declaration, so every token
   this sheet reads is stated here rather than inherited from a sheet that is
   not loaded. */
const CSS = `
@font-face { font-family: 'Archivo'; src: url('/assets/fonts/Archivo-Variable.woff2') format('woff2-variations'),
  url('/assets/fonts/Archivo-Variable.woff2') format('woff2'); font-weight: 100 900; font-stretch: 62% 125%; }
@font-face { font-family: 'Geist'; src: url('/assets/fonts/Geist-Variable.woff2') format('woff2-variations'),
  url('/assets/fonts/Geist-Variable.woff2') format('woff2'); font-weight: 100 900; }

*, *::before, *::after { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
@page { size: A4; margin: 14mm 13mm 13mm; }
/* THE COVER BLEEDS AND THE REST DOES NOT, which needs a named page rather
   than a negative margin. A 210mm block with -13mm margins inside a page box
   that already has 13mm of margin is clipped to the box by Chrome, so the
   photograph came out floating in a white frame on the one page where the
   club's name is the whole design. A named page gives that one its own
   margin of nothing and leaves every other page alone. */
@page cover { size: A4; margin: 0; }
html { background: ${INK}; }
body { margin: 0; background: ${INK}; color: #e9e5e1;
  font-family: Geist, 'Helvetica Neue', Helvetica, Arial, sans-serif;
  font-size: 9.6pt; line-height: 1.55; }
h1, h2, h3 { font-family: Archivo, 'Helvetica Neue', Helvetica, Arial, sans-serif;
  color: #fff; margin: 0; font-weight: 700; }
p { margin: 0 0 0.55rem; }
b, strong { color: #fff; font-weight: 600; }
em { font-style: normal; }

/* ---- Cover ---- */
.rv-cover { page: cover; position: relative; width: 210mm; height: 297mm; margin: 0; overflow: hidden;
  page-break-after: always; background: ${INK}; }
.rv-cover::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 8mm;
  background: ${ORANGE}; z-index: 3; }
.rv-cover__shot { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
  object-position: 54% 28%; z-index: 0; }
.rv-cover__wash { position: absolute; inset: 0; z-index: 1; background:
  linear-gradient(to top, ${INK} 16%, rgba(13,13,15,0.42) 58%, rgba(13,13,15,0.78) 100%); }
.rv-cover__in { position: absolute; z-index: 2; left: 20mm; right: 16mm; bottom: 22mm; }
.rv-cover__kick { font-family: Archivo; font-size: 8.5pt; letter-spacing: 0.3em; text-transform: uppercase;
  color: ${ORANGE}; font-weight: 700; margin: 0 0 3mm; }
.rv-cover__y { font-family: Archivo; font-weight: 800; font-stretch: 116%; font-size: 118pt; line-height: 0.82;
  letter-spacing: -0.035em; color: #fff; margin: 0 0 4mm; }
.rv-cover__t { font-family: Archivo; font-weight: 600; font-size: 21pt; line-height: 1.1; color: #fff;
  margin: 0 0 6mm; max-width: 118mm; }
.rv-cover__sum { font-size: 10.5pt; color: #ded8d2; max-width: 128mm; margin: 0 0 7mm; }
.rv-cover__sum b { color: ${ORANGE}; }
.rv-cover__line { display: flex; gap: 7mm; border-top: 0.6mm solid rgba(255,112,52,0.5); padding-top: 4mm; }
.rv-cover__line div b { display: block; font-family: Archivo; font-size: 20pt; color: #fff; line-height: 1; }
.rv-cover__line div i { font-style: normal; font-size: 7.5pt; letter-spacing: 0.14em; text-transform: uppercase;
  color: #a9a39d; }
.rv-cover__crest { position: absolute; z-index: 3; right: 16mm; top: 16mm; width: 30mm; }
.rv-cover__crest img { width: 100%; height: auto; display: block; }
.rv-cover__foot { position: absolute; z-index: 3; left: 20mm; bottom: 10mm; font-size: 7.5pt;
  letter-spacing: 0.16em; text-transform: uppercase; color: #8d8782; }

/* ---- Contents ---- */
.rv-toc { page-break-after: always; padding-top: 2mm; }
.rv-toc ol { list-style: none; margin: 0; padding: 0; column-count: 2; column-gap: 12mm; }
.rv-toc li { padding: 2.1mm 0; border-top: 0.25mm solid #2a2b31; break-inside: avoid; }
.rv-toc__n { display: inline-block; width: 9mm; color: ${ORANGE}; font-family: Archivo; font-weight: 700; }
.rv-toc li b { color: #fff; font-weight: 500; }
.rv-toc li i { font-style: normal; color: #918b86; display: block; margin-left: 9mm; font-size: 8.4pt; }

/* ---- Sections ---- */
/* A SECTION NUMBER AND ITS HEADING ALONE AT THE FOOT OF A PAGE reads as a
   section with nothing in it. Three of the fifteen shipped that way. The
   rail, the heading and whatever comes first are kept together. */
.rv-sec { page-break-inside: auto; margin-block-end: 9mm; }
.rv-sec--fresh { page-break-before: always; break-before: page; }
.rv-sec > .rv-rail { break-after: avoid; page-break-after: avoid; }
.rv-h2 { break-after: avoid; page-break-after: avoid; }
.rv-rail { display: flex; justify-content: space-between; font-size: 7.2pt; letter-spacing: 0.2em;
  text-transform: uppercase; color: ${ORANGE}; font-weight: 700; margin: 0 0 1.5mm; }
.rv-rail__n { opacity: 0.55; margin-right: 3mm; }
.rv-h2 { font-size: 19pt; font-stretch: 112%; letter-spacing: -0.02em; line-height: 1.05;
  border-bottom: 0.8mm solid ${ORANGE}; padding-bottom: 2mm; margin: 0 0 4mm; }
.rv-h3 { font-size: 11.5pt; color: ${ORANGE}; margin: 5mm 0 2mm; text-transform: uppercase;
  letter-spacing: 0.04em; border-top: 0.25mm solid #2a2b31; padding-top: 2.5mm; }
.rv-lede { font-size: 11pt; line-height: 1.5; color: #ded8d2; margin-bottom: 5mm; }
.rv-note { font-size: 8.4pt; color: #a9a39d; }
.rv-season, .rv-cup { page-break-inside: avoid; }

/* ---- Tiles ---- */
.rv-tiles { display: grid; grid-template-columns: repeat(6, 1fr); gap: 2.4mm; margin: 0 0 5mm; }
/* A GRID ITEM'S min-width IS auto, so it refuses to shrink below the widest
   thing in it, and a tile row that gains a longer label would push its last
   tile off the right margin. Measured at the print content width before this
   was added and nothing overflowed, so this is a guard rather than a fix:
   the sixth tile ends flush with the margin, which is correct and reads in a
   downsampled page image exactly like a tile that has been cut off. */
.rv-tile { background: #17181c; border: 0.25mm solid #2a2b31; border-radius: 2mm; padding: 3mm 2.5mm;
  page-break-inside: avoid; min-width: 0; overflow-wrap: anywhere; }
.rv-tile b { display: block; font-family: Archivo; font-size: 21pt; line-height: 1; color: #fff;
  font-variant-numeric: tabular-nums; }
.rv-tile i { font-style: normal; display: block; font-size: 7.4pt; letter-spacing: 0.12em;
  text-transform: uppercase; color: ${ORANGE}; margin-top: 1.6mm; }
.rv-tile em { display: block; font-size: 7.6pt; color: #918b86; margin-top: 0.8mm; }
.rv-two { display: grid; grid-template-columns: 52mm 1fr; gap: 7mm; align-items: start; }

/* ---- Tables ---- */
.rv-tbl { width: 100%; border-collapse: collapse; margin: 0 0 4mm; font-size: 8.6pt;
  font-variant-numeric: tabular-nums; }
.rv-tbl th, .rv-tbl td { padding: 1.5mm 1.6mm; border-bottom: 0.2mm solid #26272c; text-align: left;
  vertical-align: middle; }
.rv-tbl thead th { color: ${ORANGE}; font-family: Archivo; font-weight: 700; font-size: 7.3pt;
  letter-spacing: 0.12em; text-transform: uppercase; border-bottom: 0.4mm solid ${ORANGE};
  background: ${INK}; }
.rv-tbl thead { display: table-header-group; }
.rv-tbl tbody th { font-weight: 500; color: #fff; }
.rv-tbl tbody tr { page-break-inside: avoid; }
.rv-num { text-align: right !important; }
.rv-tbl--clubs th:first-child, .rv-tbl--matches td:nth-child(2) { white-space: nowrap; }
/* HEIGHT IS AUTO, and that is load-bearing now the crests come through the
   site's resolver: oppBadge writes width="40" height="40" from its own
   parameters, so a SHIELD badge carries a square ratio in its attributes and
   a browser given a width alone would draw it squashed. Auto lets the
   image's real intrinsic ratio win once it has loaded. The descendant rule
   below still covers the one club with no badge at all, where oppBadge falls
   back to clubCrest's lettered span. */
.rv-crest { display: inline-block; width: 4.6mm; height: auto; vertical-align: -1.1mm; margin-right: 1.6mm; }
.rv-crest img { width: 100%; height: auto; display: block; }
.rv-crest.crest--letter { width: 4.6mm; height: 4.6mm; border-radius: 50%; background: #1a1a1a;
  border: 0.22mm solid ${ORANGE}; color: ${ORANGE}; font-family: Archivo; font-weight: 700;
  font-size: 2.6mm; line-height: 4.2mm; text-align: center; }
.rv-cn--us { color: ${ORANGE}; font-weight: 700; }
.rv-s--w { color: ${ORANGE}; }
.rv-s--d { color: #c3bdb7; }
.rv-s--l { color: #8d8782; }
.rv-dash { color: #6c6761; }

/* ---- Lists ---- */
.rv-runs { list-style: none; margin: 0 0 4mm; padding: 0; }
.rv-runs li { padding: 1.8mm 0; border-top: 0.25mm solid #2a2b31; page-break-inside: avoid; }
.rv-ties { list-style: none; margin: 0 0 3mm; padding: 0; font-size: 8.8pt; }
.rv-ties li { display: grid; grid-template-columns: 24mm 1fr 14mm auto; gap: 2mm; padding: 1.4mm 0;
  border-top: 0.2mm solid #26272c; align-items: baseline; }
.rv-ties__d { color: #918b86; font-size: 8pt; }
.rv-ties__s { text-align: right; color: ${ORANGE}; font-variant-numeric: tabular-nums; }
.rv-ties i { color: #918b86; font-size: 7.8pt; }

/* ---- Charts ---- */
.rv-chart { margin: 0 0 5mm; page-break-inside: avoid; }
.rv-chart svg { width: 100%; height: auto; display: block; }
.rv-chart figcaption { font-size: 7.3pt; letter-spacing: 0.11em; text-transform: uppercase;
  color: ${ORANGE}; margin-top: 1.6mm; }
.rv-chart--ring svg { max-width: 48mm; }
.rv-ring__s { fill: none; stroke-width: 15; }
.rv-ring__s--w { stroke: ${ORANGE}; }
.rv-ring__s--d { stroke: #6a6b72; }
.rv-ring__s--l { stroke: #33343a; }
.rv-ring__big { fill: #fff; font-family: Archivo; font-size: 30px; font-weight: 800; text-anchor: middle; }
.rv-ring__sub { fill: #a9a39d; font-family: Geist; font-size: 10px; text-anchor: middle; }
.rv-axis { stroke: #3a3b42; stroke-width: 0.8; }
.rv-grid { stroke: #26272c; stroke-width: 0.8; }
.rv-grid__k { fill: #777; font-family: Geist; font-size: 9px; }
.rv-col--for { fill: ${ORANGE}; }
.rv-col--ag { fill: #45464e; }
.rv-col__n { fill: ${ORANGE}; font-family: Geist; font-size: 10px; font-weight: 700; text-anchor: middle; }
.rv-col__a { fill: #918b86; font-family: Geist; font-size: 9px; text-anchor: middle; }
.rv-col__k { fill: #d8d3ce; font-family: Archivo; font-size: 10px; font-weight: 700; text-anchor: middle; }
.rv-col__p { fill: #7d7872; font-family: Geist; font-size: 8px; text-anchor: middle; }
.rv-bar { fill: ${ORANGE}; }
.rv-bar--2 { fill: #8a4423; }
.rv-bar__k { fill: #e2ddd8; font-family: Geist; font-size: 11px; }
.rv-bar__v { fill: ${ORANGE}; font-family: Geist; font-size: 11px; font-weight: 700; }
.rv-bar__v2 { fill: #918b86; font-weight: 400; }
.rv-rib { fill: #1d1e23; }
.rv-rib--w { fill: ${ORANGE}; }
.rv-rib--d { fill: #6a6b72; }
.rv-rib--l { fill: #33343a; }
.rv-rib--fr { fill: none; stroke-width: 1.4; stroke: #55565d; }
.rv-rib--w.rv-rib--fr { stroke: ${ORANGE}; }
.rv-line { fill: none; stroke: ${ORANGE}; stroke-width: 2; stroke-linejoin: round; }
.rv-dot { fill: ${ORANGE}; }
.rv-dot--idle { fill: ${INK}; stroke: ${ORANGE}; stroke-width: 1.2; }
.rv-axis__k { fill: #7d7872; font-family: Geist; font-size: 9px; text-anchor: middle; }
.rv-rail--0 { fill: ${ORANGE}; } .rv-rail--1 { fill: #b04f24; } .rv-rail--2 { fill: #6a3a22; }
.rv-rail--none { fill: #26272c; }
.rv-signs { list-style: none; margin: 0 0 5mm; padding: 0;
  display: grid; grid-template-columns: repeat(2, 1fr); gap: 2.6mm 5mm; }
.rv-signs li { display: flex; gap: 3mm; align-items: flex-start; break-inside: avoid;
  background: #17181c; border: 0.25mm solid #2a2b31; border-radius: 2mm; padding: 2.8mm 3mm; }
.rv-signs b { font-family: Archivo; font-size: 15pt; line-height: 1; color: ${ORANGE};
  width: 6mm; flex: 0 0 6mm; }
.rv-signs em { display: block; font-style: normal; color: #fff; font-weight: 600; margin-bottom: 0.6mm; }
.rv-signs span { font-size: 8.8pt; line-height: 1.4; color: #b9b2ac; }
.rv-key { list-style: none; margin: 2mm 0 0; padding: 0; display: flex; flex-wrap: wrap;
  gap: 1.5mm 6mm; font-size: 8.6pt; color: #ded8d2; }
.rv-key li { display: flex; align-items: center; gap: 1.8mm; }
.rv-key b { color: ${ORANGE}; font-weight: 700; }
.rv-key__sw { display: block; width: 3.4mm; height: 2.2mm; border-radius: 0.6mm; }
.rv-key__sw--0 { background: ${ORANGE}; } .rv-key__sw--1 { background: #b04f24; }
.rv-key__sw--2 { background: #6a3a22; } .rv-key__sw--none { background: #26272c; }
`;

const s = r.summary;

/* THE COVER PHOTOGRAPH IS FLATTENED TO A JPEG FIRST, and that one line is
   worth 5MB of the 6 this document first came out at. Chrome embeds a JPEG
   source in the PDF as it stands; anything else - a WebP, a PNG - it decodes
   and re-encodes LOSSLESSLY, so a 133KB photograph filling an A4 page became
   a 4.95MB Flate stream. The club shares this in a WhatsApp group, and a
   review nobody can send is not a review.

   SIZED FOR PRINT RATHER THAN FOR THE SOURCE: A4 at about 160dpi, which is
   past what anybody will notice on a page this dark and a tenth of the file. */
const heroSrc = path.join(ROOT, (d.hero && (d.hero.src || d.hero.image) || '/assets/hero/team.webp').replace(/^\//, ''));
let hero = '/assets/hero/team.webp';
if (fs.existsSync(heroSrc)) {
  const jpg = path.join(TMP, 'cover.jpg');
  const r2 = spawnSync('ffmpeg', ['-y', '-i', heroSrc, '-vf',
    'scale=1320:-1:flags=lanczos', '-q:v', '4', jpg], { stdio: 'ignore' });
  hero = (!r2.error && fs.existsSync(jpg)) ? '/.review-tmp/cover.jpg' : hero;
}
const crestSrc = '/assets/brand/crest.webp';
const seasonLine = r.seasons.map((x) => `${x.summary.played} in ${x.season}`).join(' and ');
const st = r.standing;

const cover = `<section class="rv-cover">
  <img class="rv-cover__shot" src="${esc(hero)}" alt="">
  <div class="rv-cover__wash"></div>
  <div class="rv-cover__crest"><img src="${esc(crestSrc)}" alt="Sue's Angels FC crest"></div>
  <div class="rv-cover__in">
    <p class="rv-cover__kick">Sue's Angels FC &middot; the year in review</p>
    <h1 class="rv-cover__y">${esc(YEAR)}</h1>
    <p class="rv-cover__t">A title finished unbeaten, and a division begun.</p>
    <p class="rv-cover__sum">${s.played} competitive matches, <b>${s.won} won</b>, ${s.goalsFor} scored and
      ${s.goalsAgainst} conceded. ${seasonLine}.${st ? ` The year ends ${S.ordinal(st.pos)} of ${st.field}
      in ${esc(st.division)}.` : ''}</p>
    <div class="rv-cover__line">
      <div><b>${s.played}</b><i>Played</i></div>
      <div><b>${s.won}</b><i>Won</i></div>
      <div><b>${s.goalsFor}</b><i>Scored</i></div>
      <div><b>${s.goalsAgainst}</b><i>Conceded</i></div>
      <div><b>${s.cleanSheets}</b><i>Clean sheets</i></div>
    </div>
  </div>
  <p class="rv-cover__foot">Every figure derived from the club's own match records</p>
</section>`;

/* THE CONTENTS, READ OFF THE DOCUMENT RATHER THAN TYPED. A list that is
   written by hand is a list that disagrees with the document the first time
   a section is added, which is the same fault as a hard-coded rail number. */
/* The site's own resolver, handed in: see the note on reviewBody. A script
   may import a template; the library it calls may not. */
const body = reviewBody(d, r, (n) => oppBadge(n, d.badges, 40, 40, 'rv-crest'));
const heads = [...body.matchAll(/<p class="rv-rail"><span class="rv-rail__n">(\d+)<\/span>([^<]*)<\/p>\s*<h2 class="rv-h2">([^<]*)<\/h2>/g)];
const toc = `<section class="rv-toc">
  <p class="rv-rail"><span class="rv-rail__n">00</span>Contents</p>
  <h2 class="rv-h2">What is in here</h2>
  <ol>${heads.map((h) => `<li><span class="rv-toc__n">${h[1]}</span><b>${h[3]}</b><i>${h[2]}</i></li>`).join('')}</ol>
</section>`;

const html = `<!doctype html><html lang="en-GB"><head><meta charset="utf-8">
<title>Sue's Angels FC &middot; ${esc(YEAR)} in review</title>
<style>${CSS}</style></head><body>
${cover}${toc}${body}
</body></html>`;

/* EVERY CREST IS SHRUNK TO THE SIZE IT IS ACTUALLY DRAWN AT, which is worth
   another two megabytes. A badge is painted at 4.6mm in a table cell - about
   thirty pixels - and the registry holds it at 512. Chrome embeds each one at
   its SOURCE resolution and does not share the stream between the 76 places a
   crest appears, so the club's badge wall cost more than the cover photograph
   did.

   PNG AND NOT JPEG, unlike the cover: a crest is a transparent mark on a dark
   page and flattening it onto a background would put a white tile round every
   club in the document. So it stays lossless and simply stops being 512 wide.

   The site's own files are never touched; the copies live in the temp folder
   with the page, and a crest that cannot be converted is left exactly as it
   was rather than dropped. */
const SHRUNK = new Map();
let saved = 0;
const smallCrest = (src) => {
  if (SHRUNK.has(src)) return SHRUNK.get(src);
  const from = path.join(ROOT, src.replace(/^\//, ''));
  const to = path.join(TMP, `c${SHRUNK.size}.png`);
  let out = src;
  if (fs.existsSync(from)) {
    const done = spawnSync('ffmpeg', ['-y', '-i', from, '-vf',
      'scale=96:-1:flags=lanczos', to], { stdio: 'ignore' });
    if (!done.error && fs.existsSync(to)) {
      saved += fs.statSync(from).size - fs.statSync(to).size;
      out = `/.review-tmp/${path.basename(to)}`;
    }
  }
  SHRUNK.set(src, out);
  return out;
};
const shrunk = html.replace(/src="(\/assets\/(?:badge|brand)\/[^"]+)"/g,
  (m0, src) => `src="${smallCrest(src)}"`);

const file = `review-${YEAR}.html`;
fs.writeFileSync(path.join(TMP, file), shrunk);

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  const p = path.join(ROOT, url);
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
  const types = { '.html': 'text/html', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r2) => server.listen(0, r2));
const PORT = server.address().port;

const pdf = path.join(OUT, `${YEAR}.pdf`);
fs.rmSync(pdf, { force: true });
const child = spawn(CHROME, [
  '--headless', '--disable-gpu', '--hide-scrollbars',
  `--user-data-dir=${PROFILE}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--virtual-time-budget=12000', '--no-pdf-header-footer',
  `--print-to-pdf=${pdf}`,
  `http://localhost:${PORT}/.review-tmp/${file}`,
], { stdio: 'ignore' });

for (let i = 0; i < 160 && !fs.existsSync(pdf); i += 1) await new Promise((r2) => setTimeout(r2, 250));
if (fs.existsSync(pdf)) await new Promise((r2) => setTimeout(r2, 700));
child.kill();
server.close();
if (!process.env.SA_KEEP_REVIEW_HTML) fs.rmSync(TMP, { recursive: true, force: true });

if (!fs.existsSync(pdf)) { console.error(`  could not make ${YEAR}.pdf`); process.exit(1); }
console.log(`  ${YEAR}.pdf  ${heads.length} sections  ${Math.round(fs.statSync(pdf).size / 1024)}KB`
  + `  (${SHRUNK.size} crests resized)`);
