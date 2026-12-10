#!/usr/bin/env node
/* ==========================================================================
   SITE GENERATOR
   Runs locally; its output is committed. Vercel therefore needs no build
   step (buildCommand: null) while every page still ships real HTML and each
   player, match and article gets its own crawlable URL.

     node src/build.mjs            generate everything
     node src/build.mjs --check    generate to memory and report only
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { buildDataset } from './lib/dataset.mjs';
import { page, esc, CLUB_ID } from './lib/html.mjs';
import { CLUB, SEPSIS } from './lib/club.mjs';
import { teamSummary, fmtDate, isUs, isLeague} from './lib/stats.mjs';
import { home, oppBadge, oppBadgeSrc } from './templates/home.mjs';
import { COACH_ROLES } from './lib/coach-roles.mjs';
import { HOME_BANDS, HOME_AREAS, homeBandFilled, reportsIn, albumsIn, playersIn, LEAGUE_FIRST, leagueUnderway } from './lib/home-layout.mjs';
import { about } from './templates/about.mjs';
import { cause } from './templates/cause.mjs';
import { donate } from './templates/donate.mjs';
import { privacy } from './templates/privacy.mjs';
import { INDEXNOW_FILE, INDEXNOW_KEY } from './lib/indexnow.mjs';
import { champions } from './templates/champions.mjs';
import { awards } from './templates/awards.mjs';
import { sponsors } from './templates/sponsors.mjs';
import { squad } from './templates/squad.mjs';
import { stats } from './templates/stats.mjs';
import { programme } from './templates/programme.mjs';
import { coaches } from './templates/coaches.mjs';
import { results, fixtures } from './templates/results.mjs';
import { league } from './templates/league.mjs';
import { records } from './templates/records.mjs';
import { live } from './templates/live.mjs';
import { news, newsArticle, articleSlug, isDrawnCard } from './templates/news.mjs';
import { matchReport } from './templates/report.mjs';
import { gallery, galleryAlbum, splitTitle } from './templates/gallery.mjs';
import { videos } from './templates/videos.mjs';
import { behindScenes } from './templates/behind-the-scenes.mjs';
import { join } from './templates/join.mjs';
import { contact } from './templates/contact.mjs';
import { notFound } from './templates/notfound.mjs';
import { PENDING_ROUTES, isLive, groupLive } from './lib/routes.mjs';
import { matchPage, articlePage } from './templates/detail.mjs';
import { plainText } from './lib/prose.mjs';
import { playerPage } from './templates/player.mjs';
import { coachPage } from './templates/coach.mjs';
import { search } from './templates/search.mjs';
import { quiz } from './templates/quiz.mjs';
import { games } from './templates/games.mjs';
import { fixturesIcs } from './lib/ics.mjs';
import { control } from './templates/control.mjs';
import { VOCAB } from './lib/football.mjs';
import { POSITION_VOCAB, ROLE_VOCAB } from './lib/positions.mjs';
import { pitchMarks } from './lib/pitch.mjs';
import { STATUS_VOCAB } from './lib/squad-status.mjs';
import * as esbuild from 'esbuild';

const ROOT = process.cwd();
const CHECK = process.argv.includes('--check');
const written = [];

/* ---- WHAT THE SITE PUBLISHES, AS A LIST ---------------------------------
   The website stats screen knows what has been READ and had no idea what
   exists, which makes two questions unanswerable: what is a page called
   (a reader is not looking at "/players/charlie-dunkley.html"), and which
   of the club's 108 pages has nobody opened at all. The second is the more
   useful of the two and it cannot be derived from traffic by definition -
   a page with no views leaves no row.

   Built here rather than seeded into the panel bundle, and shipped as its
   own JSON fetched by that one screen, the way home-previews.json is: it is
   6KB of data read by a screen most people never open, and control-seed.js
   is on the critical path for every screen that is. Same rule that moved
   homeBands out of the shared seed.

   A DATE where the page has one. A match report and a news article are the
   two things the club publishes ON a day, which is what lets the traffic
   chart mark the days something happened and what lets the screen ask how a
   report did in the week after the match. */
const catalogue = [];
function cat(route, title, kind, date) {
  catalogue.push({
    p: route,
    /* The club's name is on every title and in the panel's own header. It is
       the one word that cannot tell two of these pages apart. */
    t: String(title || '').replace(/\s*·\s*Sue's Angels FC\s*$/, '')
      .replace(/\s*-\s*League Ten Champions\s*$/, '').trim(),
    k: kind,
    ...(isoDay(date) ? { d: isoDay(date) } : {}),
  });
}

/* A DATE HAS TO BE ONE. The article rows carry both an ISO timestamp and a
   human "20 Jul 2026", and which of the two reaches here depends on what the
   dataset kept: slicing ten characters off the second produced "20 Jul 202",
   a string that sorts wrongly, parses to nothing and would have marked the
   traffic chart on a day that does not exist. Anything that will not parse is
   dropped, because a page with no date is a page with no date and a wrong one
   is worse. */
function isoDay(v) {
  if (!v) return '';
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const t = new Date(s);
  if (Number.isNaN(t.getTime())) return '';
  /* LOCAL COMPONENTS, NOT toISOString(). An article stamped 2026-07-19T23:06Z
     is published on the 20th in London and the site prints "20 Jul 2026", so
     a UTC slice marks the traffic chart on the day before the thing happened.
     Reading the parts back out is also what makes a date-only string like
     "20 Jul 2026" survive being built in any time zone, which matters because
     the deploy builds in UTC and a laptop does not. */
  const pad = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}
let bytes = 0;

function write(rel, content) {
  const full = path.join(ROOT, rel);
  if (!CHECK) {
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  written.push(rel);
  bytes += Buffer.byteLength(content);
}

/* ---- MINIFICATION ------------------------------------------------------
   This repo comments heavily on purpose: the reasoning behind a decision is
   worth more than the line it explains, and it is why anybody can pick this
   codebase up. But those comments were being SHIPPED. sa.js was 98KB raw and
   27KB gzipped, and half of that was prose written for whoever reads the
   repository next, downloaded by a supporter on a phone who never will.

   So the source keeps every word and the output keeps none. Measured on the
   files this build writes: sa.js 27.2 -> 13.7KB gzipped, control.js 16.3 ->
   9.5, control-match.js 22.9 -> 12.8, sa.css 19.6 -> 11.4, home.css 23.5 ->
   15.4, control.css 8.1 -> 3.7. A first visit to the home page is about
   twenty kilobytes lighter.

   NOT TRANSPILED, only minified: no `target` is set, so esbuild rewrites
   nothing about the syntax and cannot introduce a behaviour difference by
   downlevelling something. `charset: 'utf8'` keeps the literal characters
   this codebase insists on (`·`, `’`, `–`) as themselves rather than
   escaping them back into the entities it spent a day removing.

   The service worker is deliberately left alone. It is small, it is the one
   file whose failure mode is a stale cache nobody can clear, and its cache
   name is read back by the test suite.

   THE COST, stated plainly: the generated files committed to this repo are
   now single lines and their diffs are unreadable. That is the right trade
   only because `src/` is what anybody reviews and the root is a build
   artefact Vercel serves without building. */
const minifyJs = (code) => esbuild.transformSync(code, {
  minify: true, charset: 'utf8', legalComments: 'none',
}).code;
const minifyCss = (code) => esbuild.transformSync(code, {
  loader: 'css', minify: true, charset: 'utf8', legalComments: 'none',
}).code;

/* ---- Asset version: content-hashed so caches bust correctly and every
   page necessarily carries the same value (mixed versions were a recurring
   bug when they were hand-edited). Hashed AFTER minification, so the version
   describes the bytes a browser actually receives. ---- */
function bundle(dir, files) {
  return files.map((f) => fs.readFileSync(path.join(ROOT, 'src', dir, f), 'utf8')).join('\n');
}
const cssFiles = fs.readdirSync(path.join(ROOT, 'src', 'styles')).filter((f) => f.endsWith('.css')).sort();
const jsFiles = fs.readdirSync(path.join(ROOT, 'src', 'scripts')).filter((f) => f.endsWith('.js')).sort();
let css = bundle('styles', cssFiles);
let js = bundle('scripts', jsFiles);

/* The homepage is art-directed end to end and shares almost no component CSS
   with the rest of the site, so it ships its own sheet. Splitting the two
   made BOTH smaller than the single sheet that used to serve both.

   That sheet then split again. `src/styles-home/*.css` is the core every
   rebuilt page wears (tokens, shell, header, footer); `pages/*.css` is one
   band file per route, and a page links only its own. Concatenated, the
   twelve band files were 42KB gzipped that every page downloaded to use one
   of them, and the budget had been raised twice to keep pace. Linked
   separately the core caches once across the whole visit and first paint
   halves. */
const homeCssFiles = fs.readdirSync(path.join(ROOT, 'src', 'styles-home')).filter((f) => f.endsWith('.css')).sort();
let homeCss = bundle('styles-home', homeCssFiles);

const pageCssDir = path.join(ROOT, 'src', 'styles-home', 'pages');
const pageCssFiles = fs.readdirSync(pageCssDir).filter((f) => f.endsWith('.css')).sort();
const sharedCssDir = path.join(ROOT, 'src', 'styles-home', 'shared');
/* Which bands include which shared partial, by band name. */
const BAND_SHARED = { media: ['interview'], report: ['interview'] };

// Font URLs are written relative in source so the file reads naturally;
// rewrite to absolute for the deployed bundle at the root.
const absAssets = (s) => s.replace(/url\('assets\//g, "url('/assets/");
css = absAssets(css);
homeCss = absAssets(homeCss);

/* Inject runtime config the client needs (public values only - the anon key
   is designed to be public and all protection comes from RLS). Prepended
   BEFORE minification so it is part of the hashed bytes. */
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'runtime.json'), 'utf8'));
/* GOOGLE ANALYTICS IS A FIELD NOBODY COULD FILL IN. `20-consent.js` has always
   offered a Google choice when `window.SA_GA_ID` is set, the CSP has always
   permitted googletagmanager and google-analytics, and the suite has a check
   about the day somebody sets it - and NOTHING ANYWHERE SET IT. Three parts of
   a mechanism and no switch, which is the same fault as a field with no reader
   read backwards: a reader with no field.

   Emitted ONLY when the ID is a real one, so an empty string leaves the global
   undefined and the banner offers three choices rather than four. A measurement
   ID is public by design - it names a property and grants nothing - so it
   belongs here beside the anon key and not in Vercel's environment. */
const gaId = typeof cfg.gaId === 'string' && /^G-[A-Z0-9]{4,}$/.test(cfg.gaId.trim()) ? cfg.gaId.trim() : '';
js = `window.SA_SUPABASE=${JSON.stringify(cfg.supabase)};window.SA_EMAIL=${JSON.stringify(CLUB.email)};`
  + (gaId ? `window.SA_GA_ID=${JSON.stringify(gaId)};` : '')
  + `\n${js}`;

const cssSrc = css;
const homeCssSrc = homeCss;
const jsSrc = js;
css = minifyCss(css);
homeCss = minifyCss(homeCss);
js = minifyJs(js);

const crypto = await import('node:crypto');
const assetV = crypto.createHash('sha256').update(css + js).digest('hex').slice(0, 8);
const homeV = crypto.createHash('sha256').update(homeCss + js).digest('hex').slice(0, 8);

write('sa.css', css);
write('home.css', homeCss);
write('sa.js', js);

/* The performance probe. Emitted always so it is there when somebody needs
   it, fetched only by a URL carrying ?perf=1, and referenced by no page - so
   it costs an ordinary visitor nothing at all. Deliberately NOT part of
   sa.js: the whole point is that it is absent unless asked for. */
write('perf.js', minifyJs(fs.readFileSync(path.join(ROOT, 'src', 'perf', 'perf.js'), 'utf8')));

/* The site's own search, which is one page's script and nobody else's.
   `sa.js` has 92 bytes left of its 24KB ceiling, and a search that every
   visitor to every page downloads to render a page that cannot use it is the
   fault `control.css` was split out of `sa.css` to fix. It carries its own
   content hash for the same reason every other bundle does. */
const searchJs = minifyJs(fs.readFileSync(path.join(ROOT, 'src', 'search', 'search.js'), 'utf8'));
const searchV = crypto.createHash('sha256').update(searchJs).digest('hex').slice(0, 8);
write('search.js', searchJs);

/* The quiz's own script, for the reason search.js is its own script: `sa.js`
   has 92 bytes left of its 24KB ceiling, and a quiz player shipped to all 199
   pages to run on one is the fault `control.css` was split out of `sa.css` to
   fix. It is linked by quiz.html alone. */
const quizJs = minifyJs(fs.readFileSync(path.join(ROOT, 'src', 'quiz', 'quiz.js'), 'utf8'));
const quizV = crypto.createHash('sha256').update(quizJs).digest('hex').slice(0, 8);
write('quiz.js', quizJs);

/* The games page's own script, for the same reason and on the same terms:
   eight games is more code than the quiz, not less, and none of it is wanted
   on the other 198 pages. */
const gamesJs = minifyJs(fs.readFileSync(path.join(ROOT, 'src', 'games', 'games.js'), 'utf8'));
const gamesV = crypto.createHash('sha256').update(gamesJs).digest('hex').slice(0, 8);
write('games.js', gamesJs);

/* The service worker, stamped with the same content hash the pages carry, so
   a deploy renames the cache and `activate` drops every older one. The
   retired site hard-coded its cache name and relied on somebody remembering
   to bump it. */
write('sw.js', fs.readFileSync(path.join(ROOT, 'src', 'sw-template.js'), 'utf8')
  /* replaceAll, not replace: the placeholder appears in the file's own
     comment as well as the code, and a string-pattern replace only takes the
     first, which stamped the comment and left the cache name literal. */
  .replaceAll('__CACHE__', `sa-${assetV}`));

/* One sheet per page band, each independently hashed so editing the league
   page cannot bust the cache on the other eleven. `26-campaign.css` ships as
   `p-campaign.css`: the number is only there to order the source folder. */
const pageCss = new Map();
/* A band's output name is its source name without the ordering prefix, so
   30-squad.css and 32-squad.css both emit p-squad.css and the later one wins
   silently. That happened: a new file appended alongside 33-player.css was
   called 50-player.css, sorted after it, and replaced the entire 34KB player
   stylesheet with a 2KB fragment. Every player profile shipped unstyled and
   nothing said a word.

   Two files cannot share an output name. This is a build error now, named,
   before anything is written. */
const seenBand = new Map();
for (const f of pageCssFiles) {
  const name = `p-${f.replace(/^\d+-/, '')}`;
  if (seenBand.has(name)) {
    throw new Error(
      `two page bands both emit ${name}: ${seenBand.get(name)} and ${f}. `
      + 'Rename one, or fold it into the other. The later one would silently '
      + 'replace the earlier and the page would ship unstyled.',
    );
  }
  seenBand.set(name, f);
  /* A BAND MAY INCLUDE A SHARED PARTIAL, and exactly one does so far. The
     interview vocabulary is rendered by `articleBody()`, which news.mjs and
     report.mjs both call, so it belongs to two bands and a page loads one
     sheet. It shipped in the media band alone and a match report carrying an
     interview drew it with no styling at all - see the head of
     src/styles-home/shared/interview.css.

     Concatenated here rather than duplicated in both source files, because
     two copies of a component's styling drift. */
  const body = minifyCss(absAssets(
    (BAND_SHARED[f.replace(/^\d+-|\.css$/g, '')] || [])
      .map((n) => `${fs.readFileSync(path.join(sharedCssDir, `${n}.css`), 'utf8')}\n`).join('')
    + fs.readFileSync(path.join(pageCssDir, f), 'utf8'),
  ));
  write(name, body);
  pageCss.set(f.replace(/^\d+-|\.css$/g, ''), {
    href: name,
    v: crypto.createHash('sha256').update(body).digest('hex').slice(0, 8),
  });
}
/* Which band each route wears. Kept here rather than in the templates so the
   whole mapping is legible in one place, and so a route that forgets its band
   fails loudly below rather than rendering unstyled. */
const PAGE_CSS = {
  'index.html': 'campaign',
  'about.html': 'about',
  'sepsis.html': 'cause',
  'donate.html': 'cause',
  'privacy.html': 'cause',
  'champions.html': 'champions',
  'awards.html': 'awards',
  'sponsors.html': 'sponsors',
  'squad.html': 'squad',
  'stats.html': 'stats',
  'coaches.html': 'coaches',
  'fixtures.html': 'matches',
  'results.html': 'matches',
  'league.html': 'league',
  'records.html': 'records',
  'live.html': 'media',
  'news.html': 'media',
  'news/': 'media',
  'matches/': 'report',
  'gallery.html': 'gallery',
  'videos.html': 'media',
  'behind-the-scenes.html': 'media',
  'gallery/': 'gallery',
  'players/': 'player',
  'coaches/': 'coaches',
  'join.html': 'join',
  'contact.html': 'contact',
  'programme.html': 'programme',
  'search.html': 'search',
  'quiz.html': 'quiz',
  'games.html': 'games',
  '404.html': 'notfound',
};
const bandFor = (file) => {
  const key = PAGE_CSS[file];
  if (!key) return null;
  const rec = pageCss.get(key);
  if (!rec) throw new Error(`page band "${key}" for ${file} has no stylesheet in src/styles-home/pages`);
  return rec;
};

/* ---- Data ---- */
const d = buildDataset();

/* ---- The venues that are a GROUND ----
   Read here rather than inside the calendar, because which strings are a
   ground and which are an opponent's club name typed into a free-text venue
   field is a fact recorded in venues.json. A calendar entry whose LOCATION is
   a team would send somebody looking for a place that is not one. */
const ICS_GROUNDS = (() => {
  const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'venues.json'), 'utf8'));
  const skip = new Set(v.notGrounds || []);
  const addr = v.grounds || {};
  return (v.known || []).filter((n) => !skip.has(n))
    .map((n) => ({ name: n, address: (addr[n] && addr[n].address) || '' }));
})();

/* THE PROGRAMME PDF, IF ONE HAS BEEN MADE. Checked on disk rather than
   assumed, exactly like the drawn share cards and for the same reason: the
   deploy has no browser, so `npm run programme` runs on a laptop or not at
   all, and a fixture nobody has made one for must offer no download instead
   of a dead link. */
{
  const id = d.nextFixture && d.nextFixture.id;
  const rel = id ? path.join('assets', 'programme', `${id}.pdf`) : '';
  if (rel && fs.existsSync(path.join(ROOT, rel))) {
    d.programmePdf = `/${rel}`;
    d.programmePdfKb = Math.round(fs.statSync(path.join(ROOT, rel)).size / 1024);
    /* WHAT IS ACTUALLY IN IT (src/data/programme-contents.json). The page
       described the programme the GENERATOR draws, and the club uploads its
       own document, so the quiz and the word search were a claim about a file
       nobody here had read. A fixture named in that file describes its own
       PDF; one that is not falls back to the derived list. */
    const pc = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'programme-contents.json'), 'utf8'));
    d.programmeContents = (pc.fixtures || {})[id] || null;
  }

  /* EVERY PROGRAMME EVER MADE, so the page is a collection rather than one
     download. The club will publish one a week and people keep these: an
     archive is the difference between a file and a set worth completing.

     Read off the DIRECTORY, not from a list somebody maintains. A programme
     exists because its PDF is on disk, which is the same thing the download
     button already asks, so the two can never disagree about what is there. */
  const dir = path.join(ROOT, 'assets', 'programme');
  d.programmes = (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    .filter((f) => f.endsWith('.pdf'))
    .map((f) => {
      const key = f.replace(/\.pdf$/, '');
      /* A programme is drawn for the FIXTURE (f20260913-haydons) and the
         result is saved as r20260913-haydons, the same match with one letter
         changed. Matching the id exactly found nothing once the result was in,
         so the collection printed the file's code and a bare ISO date where
         the opponent, the day and the score belong.

         AND A CUP TIE HAS NO DATE TO MATCH ON. A tie read off the draw is
         identified by its round rather than by a day (f2627-pcup-r1-peps),
         because the league publishes the bracket months before it schedules
         it - so the file and the result (r20261011-peps) share no date, no
         suffix and no letter. Both of the club's next two matches are that
         shape, so this is the ordinary case from here and not a one-off.

         The last resort reads the MATCH's id as a description of the match
         and asks whether the file's name contains all of it: r20261011-peps
         is "peps", which the cup key carries, while f2627-pcup-r2-swans is
         "pcup, r2, swans", which it does not. Asking it the other way round
         - any segment in common - answers Peps AND Celtic Swans, because
         both ties are in the same cup and so share `pcup`.

         The leading token is dropped from both before comparing, because it
         is the date or the season and is exactly the part these two shapes
         disagree about. And it refuses to guess: two matches that fit
         resolve to neither, so a club played twice in a season can never
         have one programme labelled with the other fixture. */
      const seg = (id) => String(id || '').split('-').slice(1).filter(Boolean);
      const want = new Set(seg(key));
      const shared = [...(d.matches || [])]
        .filter((x) => seg(x.id).length && seg(x.id).every((t) => want.has(t)));
      const match = [...(d.matches || [])].find((x) => x.id === key)
        || [...(d.matches || [])].find((x) => /^[fr]/.test(key) && String(x.id || '').slice(1) === key.slice(1))
        || (shared.length === 1 ? shared[0] : null);
      const day = /^[fr](\d{4})(\d{2})(\d{2})/.exec(key);
      return {
        id: key,
        href: `/assets/programme/${f}`,
        kb: Math.round(fs.statSync(path.join(dir, f)).size / 1024),
        iso: match ? match.iso : (day ? `${day[1]}-${day[2]}-${day[3]}` : ''),
        date: match ? match.date : '',
        opponent: match ? match.opponent : '',
        competition: match ? match.competition : '',
        homeAway: match ? match.homeAway : '',
        played: !!(match && match.played),
        result: match && match.played ? match.ourScoreline : '',
      };
    })
    .sort((a, b) => String(b.iso).localeCompare(String(a.iso)));
}

/* THE COVER DRAWN FOR THIS MATCH OR ARTICLE, if one has been. Written by
   scripts/make-covers.mjs and committed; missing simply means nobody has run
   it since that record was added, and the generic card takes over the way it
   always did. Checked on disk rather than assumed, so a card that was never
   drawn cannot be linked as though it were.

   Defined up here beside the dataset because BOTH the page writers and the
   control panel's seed need it, and the seed is built first. */
/* ROOT-RELATIVE, exactly like ogCard(). absUrl() in html.mjs puts CLUB.site
   on the front of anything that is not already absolute, so returning an
   absolute URL here would double it and returning a bad one poisons it.

   This said `${CLUB.url}`, and there is no CLUB.url - the field is CLUB.site.
   So every one of the 43 drawn covers shipped as
   `https://www.suesangelsfc.co.ukundefined/assets/covers/<id>.jpg`, in og:image,
   twitter:image and the JSON-LD primaryImageOfPage alike. The cards were drawn,
   committed and correctly linked to the right record, and not one of them has
   ever loaded: every match report and every article shared to WhatsApp,
   Facebook or X has had a broken preview since the day covers landed. */
const drawnCover = (id) => (fs.existsSync(path.join(ROOT, 'assets', 'covers', `${id}.jpg`))
  ? `/assets/covers/${id}.jpg`
  : '');

/* Handed to the templates so a drawn card can be SHOWN, not only shared.
   Attached here rather than inside dataset.mjs because whether a card exists
   is a question about the build's own output directory, which the dataset
   knows nothing about. Templates pass the id; the id for an article is
   `a-<slug>`, the same one make-covers.mjs writes. */
d.drawnCoverSrc = drawnCover;

const all = teamSummary(d.played);
const ourRow = d.table.find((r) => r.us);

/* The control panel gets its own JS bundle: none of it belongs on a public
   page, and keeping it separate keeps sa.js small. */
const adminFiles = fs.readdirSync(path.join(ROOT, 'src', 'admin')).filter((f) => f.endsWith('.js')).sort();
let adminJs = bundle('admin', adminFiles);
/* The panel gets three things the generator already knows and it otherwise
   could not: the club's own name (so a fixture form can tell "us" from "them"
   without the operator typing it), the competitions and opponents already in
   the record (so those become pickers instead of free text that misspells a
   club and breaks its badge), and the pre-season fixtures transcribed in the
   code baseline but never entered as rows, so the panel can offer to import
   them in one action instead of six hand-typed JSON documents. */
const isoById = new Map((d.matches || []).map((m) => [m.id, m.iso]));
/* Filled by the band-weighing render inside `adminSeed.homePage`, and written
   out below as its own file. See the note there. */
let previews = {};

const adminSeed = {
  club: CLUB.name,
  division: CLUB.nextDivision,
  venue: `${CLUB.venue.shortName}, ${CLUB.venue.district}`,
  competitions: [...new Set([CLUB.nextDivision, CLUB.division,
    ...d.played.map((m) => m.competition), 'Pre-season friendly'])].filter(Boolean).sort(),
  /* EVERY CLUB THE PANEL MIGHT BE ASKED TO NAME, which is not the same as
     every club it has played.

     This was the played list alone, so four of the eight clubs in the new
     division - Bristol City (London) Supporters, Junction Elite FC Sunday 3rd
     Team, Pure Football FC 1st Team and TSM Rovers - were not offered when
     the club came to enter a result against them. The name would then be
     typed free-hand, and a club spelled a second way is a club counted twice:
     that is exactly how the archive's "BPR Men's" and the fixture list's
     "BPR FC" came to be two clubs on the home page at once.

     The division list is the one place a club can be named before it has been
     played, so it belongs here for the same reason it exists at all. */
  /* One list of coach titles for both screens that write one. See
     src/lib/coach-roles.mjs: there were two and they had drifted. */
  coachRoles: COACH_ROLES,
  clubs: [...new Set([
    ...d.matches.flatMap((m) => [m.home, m.away]),
    ...(((d.nextDivisionTable || {}).clubs) || []),
  ])].filter((n) => n && !isUs(n)).sort(),
  /* WHICH OF THEM ALREADY HAVE A CREST, worked out the way the website works
     it out.

     The dashboard counted rows in the `team_badges` table, which is the table
     the panel's own uploader writes and which has none in it, and reported
     "0 of 26 opponents have a badge" while twenty-five crests were shipping
     on every match card on the site. It was asking the club to go and find
     twenty-five badges it already had.

     A badge resolves from three places, in order: an uploaded row, the
     curated file, and the recovered registry, with a needle so "Woking
     Veterans Sundays" finds the Woking Vets crest. Only oppBadge() knows all
     of that, so the answer is computed here with oppBadge() rather than
     guessed at again in the browser. One club is genuinely without: Mala
     Vida FC. */
  clubsWithBadge: [...new Set(d.matches.flatMap((m) => [m.home, m.away]))]
    .filter((n) => n && !isUs(n))
    .filter((n) => /src="/.test(oppBadge(n, d.badges, 22, 22)))
    .sort(),
  /* And the same question for photographs: which shirt numbers the website
     can actually draw a face for, counting the ones on disk as well as the
     ones stored against a row. */
  squadWithPhoto: d.squad.filter((p) => p.hasPhoto).map((p) => p.num),
  /* THE GROUNDS THE CLUB HAS PLAYED AT, offered as you type.

     A venue was a bare text field and nothing compared what you typed with
     what had been typed before, so sixteen strings were stored for about nine
     grounds: "Meadhurst Sports Clun", the club's own ground written out as a
     postal address, Barn Elms spelled two ways, Prince George's with and
     without its apostrophe. src/data/venues.json cleans that up on the way
     into the build, which fixes the website and does nothing about the next
     one being typed.

     A suggestion list rather than a fixed menu, on purpose: the club will
     play somewhere new and a form that refuses the name of the ground it is
     standing on is worse than one that lets a typo through. */
  /* Grounds played at UNION the canonical list, not just the former. The
     suggestion list existed to stop the same pitch being spelled three ways,
     and derived from matches alone it can only offer a spelling AFTER
     somebody has already typed it - which is one fixture too late, and
     exactly how "The Matthew Arnold School, Staines-upon-Thames, Staines
     TW18 1PF" got stored for a ground the club had not played at yet.
     venues.json holds the spelling the site wants; offering it first is the
     cheap half of the fix. */
  venues: [...new Set([
    ...d.matches.map((m) => m.venue).filter(Boolean),
    ...(JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'venues.json'), 'utf8')).known || []),
  ])].sort(),
  /* The transcribed pre-season list. Carries the competition and kick-off the
     dataset resolved for each one, which the raw file does not hold: without
     it the report writer could not tell that a fixture was a friendly, so
     "the first of six" came out as nothing at all. Taken from `d.fixtures`
     rather than defaulted here a second time, so the two cannot drift. */
  /* WHICH RECORDS ALREADY SHIP A DRAWN SHARE CARD. The covers panel asks
     whether a record carries a stored `cover` and prints "None" when it does
     not, which became wrong the moment the build started drawing a card for
     every match and article: thirty-eight reports would have shown a red
     None, and the button would have offered to draw forty-three that already
     exist. Two answers to one question, which is the fault this repository
     keeps having.

     Keyed by what the PANEL holds - a match by its id, an article by its row
     key - because an article's card is named for its slug and the panel has
     never seen a slug. */
  /* A cover stored on the record wins on the page (see ogImage below), so a
     card left on disk behind one is not what that match shares, and calling
     it drawn made the panel and the pages disagree by one. */
  drawnCovers: [
    ...(d.matches || []).filter((m) => !m.detail?.cover && drawnCover(m.id)).map((m) => m.id),
    ...(d.articles || []).filter((a) => (!a.cover || isDrawnCard(a.cover)) && drawnCover(`a-${articleSlug(a)}`)).map((a) => a.key),
  ].filter(Boolean),
  /* A MATCH THAT HAS BEEN PLAYED AND NOT RECORDED.
     `baselineFixtures` offers to IMPORT a transcribed fixture, and it is
     filtered to what the site is still showing as upcoming, which is right
     for that question and leaves a hole the morning after: the Brockwell
     match of 8 November was played, had no row in the fixtures table, and so
     stopped being offered for import at the same moment it stopped being a
     fixture. No Enter result anywhere in the panel, and the only way left
     was to type the date, the opponent, the competition and the venue into
     Results by hand, which is the duplication that button exists to remove.

     Every fixture the site knows that has no match record, whether it is a
     database row or a transcription, with no date test at all: the site
     knows whether a result exists and the BROWSER knows what day it is, and
     a build is days old by the time anybody opens the panel. */
  awaitingResult: (d.fixtures || [])
    .filter((f) => !(d.matches || []).some((m) => m.played
      && String(m.id || '').slice(1, 9) === String(f.id || '').slice(1, 9)))
    .map((f) => ({
      id: f.id, iso: f.iso || '', date: f.date || '',
      home: f.home || '', away: f.away || '',
      competition: f.competition || '', venue: f.venue || '',
      kick: f.kick || '', neutral: !!f.neutral,
    })),
  baselineFixtures: (JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'fixtures-2627.json'), 'utf8')).fixtures || [])
    /* A FIXTURE THAT HAS BEEN PLAYED IS NOT MISSING FROM ANYTHING.
       The panel offers to import any of these that is not a row in the
       fixtures table, and it compared against FIXTURES only - never against
       results. Five of the six pre-season friendlies have been played and
       scored, and every one of them was being offered for import, so the
       banner was inviting the club to create five fixture rows for matches
       that are finished. Pressing it would have put five played matches back
       on "still to come", underneath reports of their own scores, which is
       precisely the state the club cleared by hand two days ago.

       Filtered here rather than in the panel because the site is what knows a
       match has been played, and a rule the panel judged for itself would be
       a second answer to a question already settled. */
    .filter((f) => {
      const day = String(f.id || '').slice(1, 9);
      return !(d.matches || []).some((m) => m.played && String(m.id || '').slice(1, 9) === day);
    })
    /* AND THE BANNER'S OWN SENTENCE HAS TO BE TRUE. It says "the website is
       showing these from the site's code", which is the whole reason to
       import them, and that was false for any transcribed fixture whose day
       has gone by with no result: the site derives what is still to come
       against the day it was generated, so those are on no page. The Mousa
       Mountain fixture of 18 October was being offered weeks after the club
       folded, and importing it would have created a row for a match nobody
       will ever play, on the Fixtures list and on Matchday, deletable only by
       hand. Offer what the site is actually showing. */
    .filter((f) => (d.upcoming || []).some((x) => x.id === f.id))
    .map((f) => {
      const resolved = (d.fixtures || []).find((x) => x.id === f.id) || {};
      return { ...f, competition: resolved.competition || '', kick: f.kick || resolved.kick || '' };
    }),
  /* The squad, so a result is recorded by picking players rather than typing
     shirt numbers into JSON and hoping. Numbers are the storage key the match
     record already uses; they are never shown on the website. */
  /* `first`/`last`/`bio` so the panel can EDIT somebody rather than only add
     him, `base` so it knows an override from a signing (removing an override
     leaves the baseline player standing, so a Remove button on one would do
     nothing), and `lastPlayed` so a departure with no date can offer the day
     he was last named in a side. */
  squad: d.squad.map((p) => ({
    num: p.num, name: p.name, pos: p.position || '',
    first: p.first || '', last: p.last || '',
    base: !p.signedHere,
    lastPlayed: d.lastPlayedOn(p.num) || '',
    /* The day somebody stops being pickable, derived once in dataset.mjs so
       no screen carries its own copy of the rule. Three already did and one
       had drifted to a different season boundary. A screen filters with one
       comparison: `!goneFrom || matchDate < goneFrom`. */
    goneFrom: d.unavailableFrom(p.num) || '',
  })),
  /* The bios ride with the Squad chunk, not here. They are 1.6KB gzipped of
     prose read by one screen, and control-seed.js is not deferred, so in the
     main seed every panel would pay for them to render the Inbox. Same rule
     as the home bands, and the note by HOME_SEED_KEYS said this is the shape
     to use when another screen grew one. */
  squadBios: Object.fromEntries(d.squad
    .filter((p) => (p.bio || []).length)
    .map((p) => [String(p.num), p.bio])),
  /* THE CLUB'S OWN RECORD, so a report can close the way a report closes.

     "Eighteen wins from eighteen. Fifty-four points. Ninety goals scored
     across the league alone. Just eleven conceded. In thirty-three matches
     across all competitions we scored 137 and won eighty-eight per cent" -
     every figure in that paragraph is derived on this site and none of it
     reached the writer, so the club was typing its own history from memory
     into a box, which is exactly how a published figure goes wrong.

     Counted at the point the season the match belongs to had reached would be
     better and is harder; this is the season entire, which is right for a
     report written after it and slightly generous for one written in October.
     Stated as the season's final record so nothing reads as a claim about the
     day. */
  clubRecord: (() => {
    const byYear = {};
    for (const sn of (d.seasons || [])) {
      const inSeason = d.competitive.filter((m) => m.season === sn.name);
      if (!inSeason.length) continue;
      const all = teamSummary(inSeason);
      const lg = teamSummary(inSeason.filter(isLeague));
      byYear[sn.name] = {
        played: all.played, won: all.won, drawn: all.drawn, lost: all.lost,
        gf: all.goalsFor, ga: all.goalsAgainst,
        league: lg.played ? { played: lg.played, won: lg.won, drawn: lg.drawn, lost: lg.lost,
          gf: lg.goalsFor, ga: lg.goalsAgainst, points: lg.won * 3 + lg.drawn } : null,
      };
    }
    return byYear;
  })(),
  /* HOW LONG A MATCH REPORT SHOULD BE, defined once because three places ask:
     the gauge under the notes box, the line beside the Build button, and the
     brief the model is written to. Typed into each of them they would drift,
     and the one nobody re-reads would be the brief.

     700 to 900 is a full club-site report. It is worth knowing what that
     costs: a properly written incident runs 20 to 25 words, so seven hundred
     of them is roughly twenty timed moments plus the team news, the player
     records and the context. Two goals and no incidents cannot reach it, and
     the house rule against inventing anything means nothing will pad it out
     to look as though they had. */
  reportWords: { min: 700, max: 900, perMoment: 22, base: 150 },
  /* THE HOME PAGE'S BANDS, handed to the panel rather than listed there.
     The panel offers exactly what the page can draw, in the order the page
     currently draws it, because it is given the list instead of holding its
     own copy of it. A band renamed here is renamed in the panel on the next
     publish, and a band the panel invented would simply not appear.

     `empty` is the honest part: a band with nothing in it is not published
     whatever the club chooses, so the switch beside it says so rather than
     appearing to do something. */
  /* One date format for every list the panel offers, read off the ISO date
     the site sorts by rather than the free text the record was typed with. */
  /* The areas, handed over with the bands, so the panel groups by exactly the
     set the site defines and cannot offer an area no band belongs to. */
  homeAreas: HOME_AREAS.map((a) => ({ key: a.key, name: a.name, what: a.what })),
  /* WHAT THE PAGE WEIGHS AND WHAT EACH BAND COSTS, so switching one on is an
     informed decision rather than a surprise on the next build.

     This was written after the archive went on and the home page landed 230
     bytes inside its own ceiling. The note in the suite said the fix was to
     turn a band off - which is not a fix, it is telling the club to undo what
     it asked for. The actual gap is that the cost of a band is invisible at
     the moment somebody flicks the switch, and the only place it was ever
     computed was a test the club never runs.

     RAW MARKUP, not gzipped, and that is deliberate. Raw bytes ADD UP: the
     panel can total whatever is selected and be exactly right. Gzipped bytes
     do not, because a band compresses against everything else on the page, so
     a per-band gzip figure could only ever be an estimate and an estimate
     shown to two decimal places is a lie with a unit on it. The gzipped
     ceiling is the tighter of the two and the build reports it on every run;
     the panel deals in the number it can be honest about.

     NO CEILING AND NO PREDICTED TOTAL, which is the second thing this got
     wrong before it was written properly. Comparing a running total against
     the page's 160KB ceiling means knowing the fixed part of the document -
     the head, the hero, the scripts - and every cheap way of getting that is
     either order-dependent on a file the build has not written yet, or
     optimistic by the few KB it leaves out. A budget readout that is
     optimistic is worse than none.

     So the panel compares against something real instead: what THE STANDARD
     ORDER comes to. That is the right reference for two reasons - it is
     measured rather than modelled, and it is a button on this same screen, so
     "you are 40KB above the standard order" names both the problem and the
     way back from it. */
  /* The bands that lead the page whatever the saved order says, while League
     Eight is played, so the panel's preview publishes what the site does. */
  leagueFirst: leagueUnderway(d) ? LEAGUE_FIRST.filter((k) => homeBandFilled(k, d)) : [],
  homePage: (() => {
    const body = home({ ...d, homeLayout: { order: HOME_BANDS.map((b) => b.key), hidden: [] } }).body;
    const bytes = {};
    /* +24 puts back the opening tag the split consumed, so a band's figure is
       the whole element rather than everything after its class attribute. */
    for (const part of body.split('<section class="sec sec--').slice(1)) {
      bytes[part.slice(0, part.indexOf('"'))] = Buffer.byteLength(part) + 24;
    }

    /* THE MARKUP WAS ALREADY HERE AND WAS BEING THROWN AWAY.
       This render exists to weigh every band, which means every band has just
       been drawn in full. Fifty-three of them are switched off with real data
       behind them, and the only way to see one was to switch it on, publish,
       and look at the live site. Keeping what has already been rendered turns
       that into a click.

       Its own file rather than part of the seed: it is a quarter of a megabyte
       and it is wanted by one button on one screen. `control-seed.js` sits on
       the critical path for all twenty-one panels and has been down this road
       once already, when the home screen's band list was in it. */
    previews = {};
    for (const part of body.split('<section class="sec sec--').slice(1)) {
      previews[part.slice(0, part.indexOf('"'))] =
        '<section class="sec sec--' + part.slice(0, part.lastIndexOf('</section>') + 10);
    }
    return {
      bytes,
      /* The bands the page draws with no record at all, which is exactly what
         "Put the standard order back" produces. Empty ones contribute nothing
         because they are not drawn. */
      standard: HOME_BANDS
        .filter((b) => !b.off && homeBandFilled(b.key, d))
        .reduce((n, b) => n + (bytes[b.key] || 0), 0),
    };
  })(),
  homeBands: ((pickDate) => HOME_BANDS.map((b) => ({
    key: b.key,
    area: b.area,
    name: b.name,
    what: b.what,
    empty: !homeBandFilled(b.key, d),
    ...(b.off ? { off: true } : {}),
    /* WHAT THIS BAND CAN BE POINTED AT, drawn from the same functions the page
       resolves a pick with, so the dropdown cannot offer a match whose report
       was cleared or an album that was deleted. First entry is the derived
       default, which is why `auto` describes it rather than naming it: the
       answer changes on its own and a name typed here would go stale. */
    ...(b.pick ? {
      pick: b.pick,
      auto: b.auto,
      options: {
        /* DATES FROM `iso`, NOT `date`. `date` is whatever was typed into the
           record and the seven reports carry two different conventions
           ("02 Aug 2026" beside "31 May 26"); `dateLabel` is undefined on
           every one of them, so the fallback WAS the value. A list the club
           picks from by eye needs one format.

           And the result in words. `ourScoreline` is us-first, which is the
           house rule when no venue is shown, but "FC Porto of London (0-3)" is
           only unambiguous to somebody who already knows that. Won and lost
           cannot be read the wrong way round. */
        match: () => reportsIn(d).map((m) => ({
          id: String(m.id || m.slug),
          label: `${pickDate(m.iso || m.date)} · ${m.opponent} · `
            + `${{ W: 'won', D: 'drew', L: 'lost' }[m.outcome] || 'played'} `
            + `${m.ourScoreline || m.scoreline} ${m.weAreHome ? 'at home' : 'away'}`,
        })),
        album: () => albumsIn(d).map((g) => ({
          id: String(g.key || g.slug),
          label: `${g.title} · ${g.photoCount || (g.photos || []).length} photographs`,
        })),
        player: () => playersIn(d).map((p) => ({
          id: String(p.num),
          label: `${p.name}${p.goals ? ` · ${p.goals} goals` : ''}`,
        })),
      }[b.pick]() ,
    } : {}),
  })))((iso) => {
    const t = new Date(String(iso));
    return Number.isNaN(+t) ? String(iso) : t.toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric',
    });
  }),
  /* WHAT THE CLUB KNOWS ABOUT EACH PLAYER, so a match report can say
     something a person would say. The panel knew a name, a number and a
     position, so every report described eleven interchangeable men: it could
     not tell that one of Sunday's scorers had never played for the club and
     that the goalkeeper behind him kept thirteen clean sheets winning the
     league.

     COMPETITIVE ONLY, the same figures every page publishes, so a report
     cannot claim a total the stats page disagrees with. Zeroes are omitted
     rather than stored: two thirds of the fields are zero and the seed ships
     on every panel load. `f` is the first competitive appearance, which is
     what makes "his first" derivable rather than asserted. */
  history: Object.fromEntries(d.players
    .filter((p) => p.starts || p.subApps || p.goals)
    .map((p) => {
      const first = (p.matches || []).map((r) => isoById.get(r.id))
        .filter(Boolean).sort()[0] || '';
      const row = {};
      if (p.starts) row.a = p.starts;
      if (p.goals) row.g = p.goals;
      if (p.assists) row.as = p.assists;
      if (p.cleanSheets) row.cs = p.cleanSheets;
      if (p.motm) row.m = p.motm;
      if (p.captained) row.c = p.captained;
      if (first) row.f = first;
      return [p.num, row];
    })),
  /* Trialists. They are picked on a team sheet like anybody else and have no
     profile, no squad card and no place in any club record, which is what a
     trial is. Numbers run from 900 so they can never collide with a real one. */
  trialists: Object.entries(d.trialists || {})
    .map(([num, name]) => ({ num: Number(num), name })),
  /* The seasons the club has, so the photographs section can hold one picture
     per player per season and fall back to the default until this year's are
     taken. */
  seasons: (d.seasons || []).map((x) => x.name),
  currentSeason: d.currentSeason,
  /* THE SEASON THE CLUB IS IN, which is not the season its figures describe.
     `currentSeason` counts competitive matches, so in August it is correctly
     still 25/26 - and the Squad screen used it for the season tab, so the
     panel opened on last season. Three new signings were therefore recorded
     as being in the 25/26 squad, because that was the tab showing when the
     club added them. The screen asks "what is he this season" and has to mean
     the season the club is living in. */
  clubSeason: d.latestSeason,
  /* Fixture fields per match, so opening an existing record shows the real
     date and scoreline instead of an empty form. Rows edited in the panel
     carry their own copy and win over this. */
  matches: d.rawMatches.map((m) => ({
    id: m.id, date: m.date || '', kick: m.kick || '', home: m.home || '', away: m.away || '',
    hs: m.hs, as: m.as, kind: m.kind || 'score', competition: m.competition || '',
    /* Which club a walkover was awarded to, H-W or A-W. Without it the form
       reopens a walkover with no winner and saving would quietly drop one. */
    wo: m.wo || '',
  })),
  /* MATCHES THE SITE PUBLISHES AND THE PANEL CANNOT EDIT. The `matches` table
     refuses an anonymous write, so a result only an admin session can enter is
     carried in src/data/match-additions.json until it is entered - and the
     club IS signed in on the Results screen, so it offers to adopt them. The
     whole record, because adopting is one upsert of exactly this. Normally an
     empty list, which is the resting state and costs the seed nothing. */
  matchAdditions: d.addedMatches || [],
  /* PLAYERS THE SITE PUBLISHES AND THE PANEL CANNOT EDIT, the same device and
     the same reason: `player_photos` refuses an anonymous write, so a signing
     only an admin session can enter is carried in
     src/data/player-additions.json until it is entered - and the club IS
     signed in on the Squad screen, so it offers to adopt them. Both halves of
     each entry, because adding a man to the roster alone publishes him as
     "Not at the club": the season and the signing date belong to the status
     record, which is the second write. Normally an empty list. */
  playerAdditions: d.addedPlayerEntries || [],
  /* How a goal was scored and how the chance was made, defined once in
     src/lib/football.mjs. The panel builds its dropdowns from this, so the
     words it offers and the words the website prints cannot drift apart. */
  vocab: VOCAB,
  /* The pitch the picker draws, measured once in src/lib/pitch.mjs. The panel
     cannot import a module, so the markings are handed over rather than drawn
     a second time by hand - which is how a penalty spot ends up in two
     different places on the same website. */
  pitch: pitchMarks(140),
  /* Club crests, so the panel can DRAW a match-report cover: two badges, the
     score and the date. The panel matches names exactly, so every opponent
     the club has played or will play is also keyed under the name as STORED,
     resolved by the site's own chain: "BPR Men's" is not a registry key, and
     without this the panel drew that match wearing the club's crest twice. */
  badges: Object.fromEntries([
    ...Object.entries(d.badges || {})
      .map(([name, b]) => [name, '/' + String(b.src || '').replace(/^\//, '')]),
    ...[...new Set([...(d.matches || []), ...(d.upcoming || [])].map((m) => m.opponent).filter(Boolean))]
      .filter((name) => !(d.badges || {})[name] && oppBadgeSrc(name, d.badges))
      .map((name) => [name, oppBadgeSrc(name, d.badges)]),
  ]),
  crest: '/assets/badge/sue-angels-badge-star.webp',
  /* Every position the site can name and draw, with its place on the pitch.
     The panel's dropdown and its team-sheet pitch both come from here, so the
     panel cannot offer a position the player pages have no name for, which is
     how RDM and LAM ended up in the archive as bare codes. */
  positions: POSITION_VOCAB,
  /* What a player can be ASKED to do from a position, and which positions each
     one attaches to. A role is extra information about a place, never a
     replacement for it, so the team sheet asks for both and everything derived
     from where somebody stood is untouched by it. */
  roles: ROLE_VOCAB,
  /* WHICH SEASONS EACH SHIRT NUMBER IS NAMED IN, so the Squad screen can say
     WHY it worked out what it worked out, and can spot the one thing no
     derivation can: a number that changed hands. Counted from the team sheets
     in src/lib/dataset.mjs, not kept by anybody. */
  namedIn: d.namedIn || {},
  /* What a player can BE, and in which season. The panel's dropdown is built
     from `set`; `derived` is the three the site works out for itself (new
     signing, retained, back at the club) and is here so the editor can SHOW
     them beside a player without offering them as something to type. Defined
     once in src/lib/squad-status.mjs, so the panel and the website cannot
     describe the same player differently. */
  statuses: STATUS_VOCAB,
  /* Every season the club has had, and which one is current, so nothing in
     the panel has to carry a year in a string. "Retained for 26/27" was
     typed into two files and would have been wrong from July 2027. */
  seasons: (d.seasons || []).map((s) => s.name),
  currentSeason: d.currentSeason,
  /* The staff as the website builds them, so the panel's editor opens showing
     what the page actually shows, including the founding three that live in
     the site's own records rather than in a database row. */
  coaches: d.coaches.map((c) => ({
    id: c.id || c.slug, name: c.name, role: c.role || '', short: c.short || '',
    photo: c.photo || '', photoUrl: c.photoUrl || '', bio: c.bio || [],
  })),
  /* The partners as the website builds them, so the editor opens showing what
     the two pages actually show - including the four that still come from the
     code baseline because nobody has saved the list yet. Without this the
     screen would open empty and invite somebody to type in five partners the
     site is already publishing. */
  partners: d.partners,
};
/* The seed is DATA, and it grew: the squad, every match's fixture fields, the
   known clubs and competitions. Inlined it pushed control.js past its budget
   on its own. It ships as its own file loaded before the bundle, so it caches
   and busts independently of the code, and control.js goes back to being
   code. A plain script rather than a fetch, because the modules read
   window.SA_SEED synchronously as they define themselves. */
/* ---- The home-page data rides with the home-page chunk -------------------
   `homeBands` is 15KB of raw JSON, the biggest thing in the seed by a factor
   of two, and it is read by exactly one screen. control-seed.js is loaded
   first and NOT deferred, so every one of the eighteen panels was paying for
   seventy band descriptions and their pick lists to render the Inbox.

   That is the same fault the lazy split was built to fix, arriving by a
   different door: last time it was thirteen modules in one file, this time it
   is one module's data in everybody's file. Growing the catalogue from eight
   bands to seventy is what made it worth finding.

   So these three keys are lifted out and prepended to control-home.js, which
   is fetched the first time somebody opens Home page and by nobody else. The
   module reads `window.SA_SEED` at its own top, and this assignment runs
   above it in the same file, so it is merged before anything looks. */
const CHUNK_SEED_KEYS = {
  home: ['homeBands', 'homeAreas', 'homePage', 'leagueFirst'],
  /* Player bios: prose, read only by the screen that edits it. */
  squad: ['squadBios'],
  /* The partners carry a paragraph each, their placements and their links -
     2KB gzipped of prose read by one section of one screen. In the shared
     seed it put control-seed.js 0.8KB over its ceiling for every panel
     visitor, which is the same fault as homeBands above and was caught the
     same way: by the budget, the first time the data was added. */
  content: ['partners'],
  /* The thirty-eight player roles and the goal vocabulary, each option
     carrying the sentence that explains it, are read by the match editor and
     by nothing else - and control-seed.js loads first for every one of the
     eighteen panels. Third time this rule has arrived by a different door,
     and the third time the budget is what found it. `positions` stays in the
     shared seed because the match LISTS chunk reads it too. */
  matchedit: ['roles', 'vocab'],
  pitch: ['pitch'],
};
const chunkSeedJs = {};
for (const [chunk, keys] of Object.entries(CHUNK_SEED_KEYS)) {
  const lifted = {};
  for (const k of keys) {
    lifted[k] = adminSeed[k];
    delete adminSeed[k];
  }
  chunkSeedJs[chunk] = `window.SA_SEED=Object.assign(window.SA_SEED||{},${JSON.stringify(lifted)});\n`;
}

/* One file, fetched by the Home page screen the first time somebody presses
   Preview and by nobody else. Not in the sitemap and not linked from any page,
   because it is not a page: it is the panel's copy of what each band draws. */
write('home-previews.json', JSON.stringify(previews));

const adminSeedJs = `window.SA_SEED=${JSON.stringify(adminSeed)};\n`;
const seedV = crypto.createHash('sha256').update(adminSeedJs).digest('hex').slice(0, 8);
write('control-seed.js', adminSeedJs);

/* ---- Panel modules loaded on demand ----
   control.js carried all thirteen modules and handed every one of them to
   somebody who opened one; its budget went 16 -> 18 -> 24 -> 30KB in a single
   sitting, always for that reason. src/admin/lazy/*.js are the two heaviest,
   emitted as their own hashed files and fetched the first time their panel is
   opened. `10-match.js` ships as `control-match.js`: the number is only there
   to order the source folder, exactly as the page CSS bands work. */
const lazyDir = path.join(ROOT, 'src', 'admin', 'lazy');
const chunkUrls = {};
for (const f of fs.readdirSync(lazyDir).filter((x) => x.endsWith('.js')).sort()) {
  const name = f.replace(/^\d+-|\.js$/g, '');
  /* The home chunk carries its own data, prepended UNMINIFIED-then-minified
     with the module so the two ship and cache as one file. Nothing else needs
     a seed of its own; if another screen ever grows one, this is the shape. */
  const src = (chunkSeedJs[name] || '') + fs.readFileSync(path.join(lazyDir, f), 'utf8');
  const body = minifyJs(src);
  const v = crypto.createHash('sha256').update(body).digest('hex').slice(0, 8);
  write(`control-${name}.js`, body);
  chunkUrls[name] = `control-${name}.js?v=${v}`;
}

adminJs = `window.SA_SUPABASE=${JSON.stringify(cfg.supabase)};window.SA_EMAIL=${JSON.stringify(CLUB.email)};`
  + `window.CP_CHUNKS=${JSON.stringify(chunkUrls)};\n${adminJs}`;
adminJs = minifyJs(adminJs);
const adminV = crypto.createHash('sha256').update(adminJs).digest('hex').slice(0, 8);
write('control.js', adminJs);

/* The panel's own stylesheet, linked by control.html and nowhere else.
   It used to be src/styles/70-control.css, which put it inside sa.css: the
   panel has always been private, but every visitor to the website was
   downloading its styling to render a page that cannot show any of it. */
const adminCssFiles = fs.readdirSync(path.join(ROOT, 'src', 'styles-control')).filter((f) => f.endsWith('.css')).sort();
const adminCss = minifyCss(absAssets(bundle('styles-control', adminCssFiles)));
const adminCssV = crypto.createHash('sha256').update(adminCss).digest('hex').slice(0, 8);
write('control.css', adminCss);

/* ---- Schema.org --------------------------------------------------------
   SportsTeam for the club, SportsEvent per match, Article per news item,
   BreadcrumbList on detail routes. */
/* The club node itself now lives in html.mjs and ships on EVERY page with a
   stable @id, so a crawler on a player profile or a match report can tie it
   back to the club. All that is left here is the part that belongs on the
   home page alone: the squad and the coaching staff, forty Person entries
   that would otherwise be repeated on all 100 pages for no extra signal.
   These are merged INTO the canonical club node rather than sitting beside it
   as a second, competing SportsTeam. */
const clubExtra = {
  coach: d.coaches.map((c) => ({ '@type': 'Person', name: c.name, jobTitle: c.role })),
  athlete: d.squad.slice(0, 40).map((p) => ({ '@type': 'Person', name: p.name, url: `${CLUB.site}/players/${p.slug}.html` })),
};

const breadcrumb = (items) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: items.map((it, i) => ({
    '@type': 'ListItem', position: i + 1, name: it.label, item: `${CLUB.site}${it.href}`,
  })),
});

/* A MATCH, AND A FIXTURE, AS A SPORTS EVENT

   `matchSchema` has shipped on all 48 match pages for months and the fixtures
   had nothing at all - which is the half that matters, because "when do Sue's
   Angels play next" is a question somebody asks a search engine and a played
   match is one they ask about afterwards.

   Four things the old node got wrong, three of them silent.

   - `eventStatus: m.played ? EventScheduled : EventScheduled`. Both branches
     were the same string. Schema.org has no "finished", so the honest answer
     is to say nothing about status on a match already played and to declare
     it only on a fixture, where it means something a reader can act on.
   - `homeTeam` and `awayTeam` instead of a flat `competitor` pair. The sides
     were named in document order and which of them was at home was nowhere
     in the node, though the site knows. A NEUTRAL GROUND still names two
     sides, because a bracket has to, and carries no claim that either was at
     home: the club's own rule for the Dylan Rigobert Trophy final.
   - The address was the literal string "London" on every match at every
     ground, which is a fact about none of them. It is the ground's recorded
     address where there is one, through the same derived grounds the calendar
     reads, and the ground's NAME alone where there is not - a Place with a
     name and no address is honest; one with an invented locality is not.
   - `isAccessibleForFree`. Grassroots Sunday league charges nobody on the
     touchline, and that is a real fact about the event rather than padding. */
const groundPlace = (venue) => {
  if (!venue) return undefined;
  const addr = d.groundFor ? (d.groundFor(venue) || null) : null;
  return {
    '@type': 'Place',
    name: venue,
    ...(addr && addr.address
      ? { address: { '@type': 'PostalAddress', streetAddress: addr.address, addressCountry: 'GB' } }
      : {}),
  };
};

const eventBase = (m, { url, upcoming }) => ({
  '@type': 'SportsEvent',
  name: m.title || `${m.home} v ${m.away}`,
  sport: 'Association football',
  /* A FIXTURE THE LEAGUE HAS NOT DATED IS STILL A FIXTURE, and `startDate`
     is the one field on an Event that has to be a date: `null` is neither a
     date nor an absent field, and the quarter-final of 29 November 2026
     shipped exactly that. `programme.mjs` already wrote this rule down for
     the same reason on the same kind of tie and nothing here read it, which
     is two copies of one question and only one of them answered. */
  ...(m.isoDateTime || m.iso ? { startDate: m.isoDateTime || m.iso } : {}),
  eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
  isAccessibleForFree: true,
  ...(upcoming ? { eventStatus: 'https://schema.org/EventScheduled' } : {}),
  ...(url ? { url } : {}),
  location: groundPlace(m.venue),
  /* Which side is at home is a fact the site holds and the node did not, and
     a neutral ground is the one case where nobody is: the sides are still
     named, because a fixture has to name them. */
  ...(m.neutral
    ? { competitor: [{ '@type': 'SportsTeam', name: m.home }, { '@type': 'SportsTeam', name: m.away }] }
    : {
      homeTeam: { '@type': 'SportsTeam', name: m.home },
      awayTeam: { '@type': 'SportsTeam', name: m.away },
    }),
  organizer: { '@id': CLUB_ID },
  superEvent: { '@type': 'SportsOrganization', name: m.competition },
});

const matchSchema = (m) => eventBase(m, {
  url: `${CLUB.site}/matches/${m.slug}.html`, upcoming: false,
});

/* The fixtures have no page of their own, so each one is a node on the page
   that lists them, inside an ItemList that says what the page IS - a list of
   matches to come - rather than leaving a search engine to infer it from
   several loose events. The next one rides on the home page too, where the
   card already answers the same question in words. */
const fixtureSchema = (f) => eventBase(f, {
  url: `${CLUB.site}/fixtures.html`, upcoming: true,
});

const fixtureListSchema = (list) => (list.length ? {
  '@type': 'ItemList',
  name: `${CLUB.name} fixtures`,
  numberOfItems: list.length,
  itemListOrder: 'https://schema.org/ItemListOrderAscending',
  itemListElement: list.map((f, i) => ({
    '@type': 'ListItem', position: i + 1, item: fixtureSchema(f),
  })),
} : null);

/* ---- Which routes are live ----
   The gate itself lives in src/lib/routes.mjs so the test suite reads the
   same list. The control panel is deliberately outside it: it is the admin
   app on its own bundle, not part of the public rebuild. */

/* ---- Static routes ---- */
const R = d.pages || {};
/* Detail routes generate their description from data, so it cannot simply be
   written to length the way the DESC map above is. This keeps them in the same
   120 to 155 band: append the next top-up clause while it is too short, and
   trim at a word boundary when it is too long. Truncating mid-word is what
   made one news description read "...and the club will trav". */
/* ---- Share cards --------------------------------------------------------
   Which 1200x630 card each route unfurls with, and what it says for anyone
   reading it through a screen reader on the platform that unfurled it.

   Every page used to share one og-default.png, so a link to the squad, a
   match report and the sponsorship page all looked identical in a message.
   Cards are generated by tools/social-cards.mjs and committed; that script is
   not part of `npm run build` because it needs Chrome and the copy changes
   about twice a season. */
const OG = {
  'index.html': ['og-home', 'Sue’s Angels FC: League Ten champions, played 18, won 18, unbeaten and promoted'],
  'about.html': ['og-about', 'Built in her name: Sue’s Angels FC, founded 2025 in memory of Susan Anne Martin'],
  'sepsis.html': ['og-sepsis', 'Sue’s Angels FC play for sepsis awareness. 48,000 lives lost a year in the UK'],
  'champions.html': ['og-champions', 'Champions, unbeaten: 18 played, 18 won, 90 scored, 54 points'],
  'awards.html': ['og-awards', 'Sue’s Angels FC awards and honours, and the best defensive record in League Ten history'],
  'sponsors.html': ['og-sponsors', 'Back the Angels: shirt, matchday and player sponsorship at Sue’s Angels FC'],
  'squad.html': ['og-squad', 'The Sue’s Angels FC squad: every player and every profile'],
  'stats.html': ['og-stats', 'Sue’s Angels FC player statistics: goals, assists and appearances'],
  'coaches.html': ['og-coaches', 'The coaching staff behind an unbeaten Sue’s Angels FC season'],
  'fixtures.html': ['og-fixtures', 'Sue’s Angels FC fixtures: League Eight, Sunday mornings at The Reeves'],
  'results.html': ['og-results', 'Every Sue’s Angels FC result: 33 matches across league and cups'],
  'league.html': ['og-league', 'Sue’s Angels FC top of the League Ten table with 54 points from 18 games'],
  'records.html': ['og-records', 'Sue’s Angels FC club records: goals, runs, clean sheets and club firsts'],
  'live.html': ['og-live', 'Sue’s Angels FC live and on replay, free to watch'],
  'news.html': ['og-news', 'Club news from Sue’s Angels FC: match reports and announcements'],
  'gallery.html': ['og-gallery', 'The Sue’s Angels FC gallery: 606 photographs across seven matchdays'],
  'videos.html': ['og-videos', 'Goals and highlights from Sue’s Angels FC'],
  'behind-the-scenes.html': ['og-videos', 'Behind the scenes at Sue’s Angels FC'],
  'join.html': ['og-join', 'Join Sue’s Angels FC: play, volunteer, shoot or sponsor'],
  'contact.html': ['og-contact', 'Contact Sue’s Angels FC at The Reeves, Hanworth'],
  '404.html': ['og-404', 'Off target: that page does not exist on the Sue’s Angels FC website'],
};
const ogCard = (name) => `/assets/social/${name}.jpg`;

/* "1 starts" read like a bug because it was one. */
const plural = (n, word) => `${n} ${word}${Number(n) === 1 ? '' : 's'}`;

function fitDesc(primary, ...topUps) {
  const clean = (t) => String(t).replace(/\s+/g, ' ').trim();
  let out = clean(primary);
  /* Only take a top-up that FITS. Appending one and then trimming produced
     "Sue's Angels FC played at a…", a clause cut mid-thought, which is worse
     than simply being a few characters shorter. */
  const unused = [];
  for (const t of topUps) {
    const c = clean(t);
    /* A TOP-UP THAT IS NOTHING IS NOT A TOP-UP. Callers pass '' for a clause
       that does not apply, and appending it left two spaces in the middle of
       a meta description - and put an empty string into the leftovers, where
       it is the shortest and would be chosen first. */
    if (!c) continue;
    if (out.length >= 120) { unused.push(c); continue; }
    if (out.length + 1 + c.length <= 155) out = `${out} ${c}`;
    else unused.push(c);
  }
  /* Still short and nothing fitted whole: take the SHORTEST leftover, which is
     the one most likely to survive intact. Taking the first instead is what
     left twelve match pages reading "Sue's Angels FC played at a…". */
  if (out.length < 120 && unused.length) {
    out = `${out} ${unused.slice().sort((a, b) => a.length - b.length)[0]}`;
  }
  if (out.length > 155) {
    const cut = out.slice(0, 154);
    const sp = cut.lastIndexOf(' ');
    out = `${(sp > 100 ? cut.slice(0, sp) : cut).replace(/[\s,;:.-]+$/, '')}…`;
  }
  return out;
}

/* ---- Meta descriptions, all of them, in one place -----------------------
   Every one is 120 to 155 characters. Shorter and the search engine pads the
   snippet with whatever text it scrapes off the page; longer and it truncates
   mid-sentence. Several also name the town, because "Sunday league football
   Hanworth" is a real search in a way that "Sunday league football" is not.
   The same string is reused for og:description, twitter:description and the
   JSON-LD description, so the three can never disagree. */
const DESC = {
  home: "London Sunday-league football club playing for sepsis awareness in memory of Susan Anne Martin. League Ten champions, unbeaten in our first season.",
  about: "How Sue's Angels FC began in 2025 in memory of Susan Anne Martin, and how a club built on one family's loss won its league unbeaten at the first try.",
  champions: "How Sue's Angels FC won League Ten unbeaten in 25/26: played 18, won 18, 90 goals scored, 11 conceded, 54 points and promotion to League Eight.",
  coaches: "The coaching staff behind Sue's Angels FC, the people who took a brand new Hanworth Sunday-league side to the League Ten title without losing a game.",
  join: "Play, volunteer, shoot or sponsor. Sue's Angels FC welcome new players and helpers for 26/27 at The Reeves in Hanworth. One form, reply in 48 hours.",
  live: "Watch Sue's Angels FC live and on replay. Match streams, highlights and every result from a Hanworth Sunday-league club, free and with no sign-up.",
  records: "Every Sue's Angels FC club record: most goals, most appearances, clean sheets, the longest winning runs, the biggest wins and the club's firsts.",
  sepsis: "Sue's Angels FC was founded in memory of Susan Anne Martin, who we lost to sepsis. Why we play, the signs of sepsis to know, and how to help.",
  squad: "Every player in the Sue's Angels FC first-team squad, grouped by position, with goals, assists and appearances on each player's own profile.",
  stats: "Sue's Angels FC player statistics for 25/26: goals, assists and appearances for every player, derived from the club's own match records.",
  contact: "How to reach Sue's Angels FC: the club email, Instagram, and The Reeves in Hanworth where we play our home matches on Sunday mornings.",
  fixtures: "Upcoming Sue's Angels FC fixtures across League Eight and the cups. Home matches are Sunday mornings at The Reeves in Hanworth, free to watch.",
  results: "Every Sue's Angels FC result from the unbeaten League Ten title season, across league and cups, each with its own line-up and match report.",
  league: "The full League Ten 25/26 table Sue's Angels FC won unbeaten, every result across the division, and the competition's leading goalscorers.",
  awards: "Sue's Angels FC awards and honours: Player of the Month, the 25/26 end of season winners, and the best defensive record in League Ten history.",
  sponsors: "Meet the businesses backing Sue's Angels FC, and how your company can sponsor a London Sunday-league club playing for sepsis awareness.",
  news: "Match reports, club announcements and the stories behind the badge, straight from Sue's Angels FC in Hanworth, south-west London.",
  gallery: "Matchday photography from Sue's Angels FC: 606 photographs across seven albums, shot by the people who give up their Sundays for the club.",
  bts: "Behind the scenes at Sue's Angels FC: the dressing room, the travel and the warm-up from the London Sunday-league club playing for sepsis awareness.",
  videos: "Goals, highlights and clips from Sue's Angels FC, the Hanworth Sunday-league club that won League Ten unbeaten in its first season.",
};

/* The description written HERE wins; the recovered one from the old site is
   the fallback for a route that has not been given its own yet.

   It used to be the other way round, which meant ten pages shipped whatever
   the retired site happened to say. Those ran from 74 to 158 characters:
   too short and a search engine pads the snippet with whatever text it finds
   on the page, too long and it truncates mid-sentence. The band that survives
   intact is roughly 120 to 155, and the test suite now enforces it so this
   cannot quietly drift back. */
const meta = (slug, fallbackTitle, desc) => ({
  title: R[slug]?.title || fallbackTitle,
  description: DESC[slug] || desc || R[slug]?.desc || '',
});

/* THE DIVISION THE CLUB WON, AND WHEN.

   These eight strings said `CLUB.division`, which is the division the club
   plays in NOW, to state what the club had WON. Updating that constant on
   promotion - which is the entire purpose of that constant - would have had
   them claiming the club won League Eight.

   BUT THEY ARE FALLBACKS, and the honest version of this note says so: `meta()`
   is `R[slug]?.title || fallbackTitle` and `DESC[slug] || desc`, and every one
   of these eight slugs has a hand-written literal in DESC or in
   recovered-pages.json that wins. So the shipped wording never came from here
   and was never at risk. This is the fallback being made correct rather than a
   live bug being fixed, and the mutation probe for it is right to report that
   changing it back alters nothing.

   The live instance of the same fault was the 37 player descriptions, which
   have no such override - see the note at the player route below.

   Derived from the archive, which carries each season's own league name and
   whether it was won, so it also stays right through a second title. */
const TITLE_DIV = (d.lastTitle && d.lastTitle.division) || CLUB.division;
const TITLE_SEASON = (d.lastTitle && d.lastTitle.season) || d.currentSeason;

/* THE HOME PAGE'S TAB LEADS WITH THE DIVISION BEING PLAYED. It read "Sue's
   Angels FC - League Ten Champions" from the recovered page list, a title
   from the summer that nothing moved on when League Eight started. Once the
   division's table has a match in it the tab names it and its season; before
   that the recovered title stands. No claim of a title sits beside the new
   division, which the suite's wrong-division check would rightly fail. */
const homeMeta = meta('home', `${CLUB.name} - ${TITLE_DIV} Champions`,
  `London Sunday-league football club, founded in memory of ${CLUB.memorial.name}. ${TITLE_DIV} champions, unbeaten in our inaugural season.`);
const l8Now = d.nextDivisionTable || {};
if ((l8Now.rows || []).some((r) => (r.played || 0) > 0)) {
  /* "Sunday league football" says what the club is to somebody who has never
     heard the name, which is who a search result is for, and brings the tab
     to 60 characters: 36 read as too short to name the page. */
  homeMeta.title = `${l8Now.division} ${l8Now.season || d.currentSeason} · ${CLUB.name}, Sunday league football`;
}

const routes = [
  /* THE NEXT MATCH IS WHAT THE FRONT PAGE IS ASKED. The card already answers
     it in words and in a countdown; this is the same answer in the form a
     search engine reads, and it is the NEXT fixture alone rather than the
     list, because that is what the page shows. Where there is no fixture -
     May, and the whole of the summer - there is no node, because a page with
     no next match must not claim one. */
  { file: 'index.html', tpl: () => home(d), ...homeMeta,
    schema: d.nextFixture ? [fixtureSchema(d.nextFixture)] : [],
    clubExtra },

  { file: 'about.html', tpl: () => about(d), ...meta('about', `Our story · ${CLUB.name}`,
      `The story of ${CLUB.name}, built in memory of ${CLUB.memorial.name}, supporting sepsis awareness.`) },

  { file: 'sepsis.html', tpl: () => cause(d), ...meta('sepsis', `Our cause: sepsis awareness · ${CLUB.name}`,
      `${CLUB.name} was founded in memory of ${CLUB.memorial.name}, who we lost to sepsis. Why we play, the signs of sepsis to know, and how to support the cause.`) },

  { file: 'donate.html', tpl: () => donate(d), ...meta('donate', `Donate · ${CLUB.name}`,
      `Donate to ${CLUB.name} for pitch hire, match fees, referees and kit, paid securely by Stripe, or give to the UK Sepsis Trust in Sue's memory.`) },

  { file: 'privacy.html', tpl: () => privacy(d), ...meta('privacy', `Privacy and your choices · ${CLUB.name}`,
      `What the ${CLUB.name} website counts, what it never collects, the law it works under, and how to switch any of it off.`) },

  { file: 'champions.html', tpl: () => champions(d), ...meta('champions', `Champions · ${CLUB.name}`,
      `${TITLE_DIV} champions ${TITLE_SEASON}: the season in numbers, unbeaten and promoted.`) },

  { file: 'awards.html', tpl: () => awards(d), ...meta('awards', `Awards · ${CLUB.name}`,
      `${CLUB.name} Player of the Month, Man of the Match and end of season awards, plus the best defensive record in ${TITLE_DIV} history.`) },

  { file: 'squad.html', tpl: () => squad(d), ...meta('squad', `Squad · ${CLUB.name}`,
      `The ${CLUB.name} first-team squad, grouped by position. Tap any player for their full performance profile.`) },

  { file: 'stats.html', tpl: () => stats(d), ...meta('stats', `Player stats · ${CLUB.name}`,
      `${CLUB.name} player stats: goals, assists and appearances across the season, derived from our own match records.`) },

  { file: 'coaches.html', tpl: () => coaches(d), ...meta('coaches', `Coaches · ${CLUB.name}`,
      `Meet the coaching staff guiding ${CLUB.name}, the people shaping our ${TITLE_DIV} champions on and off the pitch.`) },

  { file: 'fixtures.html', tpl: () => fixtures(d), ...meta('fixtures', `Fixtures · ${CLUB.name}`,
      `Upcoming ${CLUB.name} fixtures across league and cups. Each one moves to the results page once it has been played.`),
    schema: [fixtureListSchema(d.upcoming || [])] },

  { file: 'results.html', tpl: () => results(d), ...meta('results', `Results · ${CLUB.name}`,
      `Every ${CLUB.name} result across league and cups, from our unbeaten ${TITLE_DIV} title-winning season.`) },

  { file: 'league.html', tpl: () => league(d), ...meta('league', `League table · ${CLUB.name}`,
      `The full ${TITLE_DIV} ${TITLE_SEASON} table, every result across the division, and the league's leading scorers.`) },

  { file: 'records.html', tpl: () => records(d), ...meta('records', `Club records · ${CLUB.name}`,
      `Every ${CLUB.name} club record: honours, most goals, appearances, clean sheets, the longest runs and the club firsts.`) },

  { file: 'programme.html', tpl: () => programme(d), ...meta('programme', `Match programme · ${CLUB.name}`,
      `The digital matchday programme for ${CLUB.name}: today's fixture, the squad, what the archive knows about the opponent, and how the season stands.`) },

  { file: 'live.html', tpl: () => live(d), ...meta('live', `Live and replays · ${CLUB.name}`,
      `Watch ${CLUB.name} matches live and on replay, streamed from our YouTube channel.`) },

  { file: 'news.html', tpl: () => news(d), ...meta('news', `News · ${CLUB.name}`,
      `The latest from ${CLUB.name}: match reports, club announcements and the stories behind the badge.`) },

  { file: 'gallery.html', tpl: () => gallery(d), ...meta('gallery', `Gallery · ${CLUB.name}`,
      `Matchday photography from ${CLUB.name}, season by season.`) },

  { file: 'videos.html', tpl: () => videos(d), ...meta('videos', `Videos · ${CLUB.name}`,
      `${CLUB.name} matchday videos and highlights from our unbeaten ${TITLE_DIV} season.`) },

  { file: 'behind-the-scenes.html', tpl: () => behindScenes(d), ...meta('bts', `Behind the scenes · ${CLUB.name}`,
      `The dressing room, the travel and the warm-up at ${CLUB.name}: the parts of a Sunday that never make the match report.`) },

  { file: 'sponsors.html', tpl: () => sponsors(d), ...meta('sponsors', `Sponsors · ${CLUB.name}`,
      `Meet the partners backing ${CLUB.name}, and find out how your business can sponsor a London Sunday-league club with a cause at its heart.`) },

  { file: 'join.html', tpl: () => join(d), ...meta('join', `Join · ${CLUB.name}`,
      `Trials, volunteering, media and sponsorship. Join ${CLUB.name} for the new season.`) },

  { file: 'contact.html', tpl: () => contact(d), ...meta('contact', `Contact · ${CLUB.name}`,
      `Get in touch with ${CLUB.name}. Enquiries about trials, volunteering, media, sponsorship and the cause.`) },

  { file: '404.html', tpl: () => notFound(d), title: `Page not found · ${CLUB.name}`,
    description: "That page does not exist. Find Sue's Angels FC results, the squad, the league table, club news and how to get in touch from here instead.",
    noindex: true },
];

for (const r of routes) {
  if (!isLive(r.file)) continue;
  const out = r.tpl();
  write(r.file, page({
    title: r.title,
    description: r.description,
    path: `/${r.file}`,
    body: out.body,
    bodyClass: out.bodyClass || '',
    // A template may contribute its own structured data (the homepage FAQ,
    // a sub-page's own AboutPage/breadcrumb block).
    schema: [...(r.schema || []), ...(out.schema || []), ...(out.faqSchema ? [out.faqSchema] : [])],
    clubExtra: r.clubExtra || null,
    ogImage: ogCard((OG[r.file] || ['og-default'])[0]),
    ogImageAlt: (OG[r.file] || [, `${CLUB.name} club crest`])[1],
    noindex: r.noindex,
    // The homepage carries its own stylesheet, shell and footer.
    css: out.css || 'sa.css',
    pageCss: out.css === 'home.css' ? bandFor(r.file) : null,
    shell: out.shell,
    footerHtml: out.footerHtml,
    preMain: out.preMain,
    preloadImage: out.preloadImage,
    assetV: out.css === 'home.css' ? homeV : assetV,
    jsV: assetV,
  }));
  /* The home page's title is the club's name, which is the one thing every
     page here has in common and so the one thing that names none of them. */
  cat(`/${r.file}`, r.file === 'index.html' ? 'Home page' : r.title,
    r.file === 'index.html' ? 'home' : 'main');
}

/* ---- The home page with EVERY band switched on --------------------------

   Not a route. Written only when SA_ALL_BANDS is set, which is what
   `npm run visual` does, and deleted again as soon as it has been rendered.

   The reason is the one src/test/run.mjs already gives for rendering the page
   this way: the built files contain none of the off bands. The club has 17 of
   the 75 switched on, so a headless browser looking at index.html sees 17,
   and the other 58 could each carry a defect that appears the day somebody
   flicks a switch. That is exactly what happened with the nine components
   drawing an unreadable label on a selected pill - all nine were on bands
   that DO ship, and there is no reason to think the other 58 are cleaner.

   It goes through page() rather than being assembled by the caller, because a
   hand-rolled wrapper that forgot the stylesheet would render an unstyled
   document and every check against it would pass for the wrong reason.

   fs.writeFileSync, not write(): write() records what the generator produced
   and scripts/guard.mjs judges exactly that list. A file that is deleted
   thirty seconds later does not belong on it. */
if (!CHECK && process.env.SA_ALL_BANDS) {
  const everything = home({ ...d, homeLayout: { order: HOME_BANDS.map((b) => b.key), hidden: [] } });
  fs.writeFileSync(path.join(ROOT, '__all-bands.html'), page({
    title: `Every band · ${CLUB.name}`,
    description: 'Not a published page. The home page with every band switched on, for the browser pass.',
    path: '/__all-bands.html',
    body: everything.body,
    bodyClass: everything.bodyClass || '',
    schema: [],
    ogImage: ogCard('og-default'),
    ogImageAlt: `${CLUB.name} club crest`,
    noindex: true,
    css: everything.css || 'sa.css',
    pageCss: everything.css === 'home.css' ? bandFor('index.html') : null,
    shell: everything.shell,
    footerHtml: everything.footerHtml,
    preMain: everything.preMain,
    preloadImage: everything.preloadImage,
    assetV: everything.css === 'home.css' ? homeV : assetV,
    jsV: assetV,
  }));
}

/* ---- Control panel ----
   noindex, and it renders its own shell rather than the public header/footer. */
{
  const { body } = { body: control() };
  write('control.html', page({
    title: `Control panel · ${CLUB.name}`,
    description: 'Administrative control panel.',
    path: '/control.html',
    body,
    bodyClass: 'is-control',
    pageCss: { href: 'control.css', v: adminCssV },
    js: `control.js?v=${adminV}`,
    /* Loaded first and NOT deferred: the modules read window.SA_SEED as they
       define themselves, so it has to be there before the bundle runs. */
    preScript: `control-seed.js?v=${seedV}`,
    noindex: true,
    assetV,
    bare: true,
  }));
  cat('/control.html', 'Control panel', 'panel');
}

/* ---- Player profiles ---- */
/* Everybody with a competitive record gets a page, league or cup: the figures
   on it are the league's, but a man who has only played cup ties still played. */
/* WHO WAS ACTUALLY THERE. The title sentence below was printed on every
   player page, so two men who signed in September 2026 were telling Google
   they were part of the squad that won League Ten unbeaten in 25/26. The
   derivation fixed the DIVISION and the SEASON and left the claim itself
   unconditional, which is the same class of error one layer up: a historical
   fact about the club stated as a fact about a person.

   Being in that season's list is not evidence - every player the club has
   ever had is in it, with zeroes - so the evidence is having played, which
   is what the sentence means. `playersBySeason` is built with the signing
   dates applied, so a shirt slot handed on from 25/26 does not lend the
   title to whoever holds it now. */
const titleSquad = d.lastTitle
  ? new Set((d.playersBySeason[d.lastTitle.season] || [])
    .filter((x) => (x.starts || 0) + (x.subApps || 0) > 0)
    .map((x) => String(x.num)))
  : null;
const profilePlayers = groupLive('players') ? (d.playersCompetitive || d.players).filter((p) => !p.unknown) : [];
for (const p of profilePlayers) {
  const out = playerPage(p, d);
  const pr = out.profile;
  write(`players/${p.slug}.html`, page({
    title: `${p.name} · ${CLUB.name}`,
    /* Starts, not appearances: the engine counts only the eleven named on a
       team sheet, so calling that figure appearances in a meta description
       would overstate it for anyone who mostly came off the bench. */
    /* NO SEASON ON A CAREER FIGURE, and no CLUB.division on a historical one.
       Both of these were true only by coincidence.

       `pr.starts/goals/assists` are the player's whole record for the club,
       and the sentence said "in 25/26" over them. That reads correctly today
       only because every player's career IS one season; the first competitive
       26/27 appearance makes it a season claim over a career total, in the
       one sentence Google prints under the result.

       And `CLUB.division` means the division the club plays in NOW. Using it
       to say what the club WON meant that promotion silently rewrote a
       historical fact on all thirty-seven of these pages. `d.lastTitle` is
       derived from the archive, which knows both the season and its league. */
    description: fitDesc(
      `${p.name}, ${p.position} for ${CLUB.name}. ${plural(pr.starts, 'start')}, `
      + `${plural(pr.goals, 'goal')} and ${plural(pr.assists, 'assist')} for the club.`,
      d.lastTitle && titleSquad && titleSquad.has(String(p.num))
        ? `Part of the squad that won ${d.lastTitle.division} unbeaten in ${d.lastTitle.season}.` : '',
      `${CLUB.name}, ${CLUB.venue.district}.`,
      `Sunday-league football in south-west London.`),
    path: `/players/${p.slug}.html`,
    ogImage: ogCard('og-player'),
    ogImageAlt: `${p.name}, ${p.position} for ${CLUB.name}`,
    body: out.body,
    bodyClass: out.bodyClass,
    css: out.css,
    pageCss: bandFor('players/'),
    shell: out.shell,
    footerHtml: out.footerHtml,
    preMain: out.preMain,
    assetV: homeV,
    jsV: assetV,
    schema: [
      /* ProfilePage, not a bare WebPage that happens to mention a Person. It
         tells a crawler the page IS about this player, and mainEntity says
         which one, so "who plays centre back for Sue's Angels" has something
         to resolve against. */
      { '@type': 'ProfilePage', mainEntity: { '@id': `${CLUB.site}/players/${p.slug}.html#person` } },
      {
        '@type': 'Person',
        '@id': `${CLUB.site}/players/${p.slug}.html#person`,
        name: p.name,
        jobTitle: p.position,
        /* By reference: the club node is already in this page's graph. */
        memberOf: { '@id': CLUB_ID },
        url: `${CLUB.site}/players/${p.slug}.html`,
      },
      breadcrumb([{ label: 'Home', href: '/' }, { label: 'Squad', href: '/squad.html' }, { label: p.name, href: `/players/${p.slug}.html` }]),
    ],
  }));
  cat(`/players/${p.slug}.html`, p.name, 'player');
}

/* ---- The manager's own page ----
   ONLY THE MANAGER GETS ONE. A coach's record would be the same list of
   matches with nothing to distinguish it, so a page each would say all three
   of them personally won eighteen games. The figures are his because the
   record says when he took charge. */
const manager = groupLive('coaches')
  ? (d.coaches || []).find((c) => /manager/i.test(c.role || '')) : null;
if (manager) {
  const out = coachPage(manager, d);
  const r = out.record;
  write(`coaches/${manager.slug}.html`, page({
    title: `${manager.name} · ${CLUB.name}`,
    description: fitDesc(
      `${manager.name}, ${String(manager.role || 'manager').toLowerCase()} of ${CLUB.name}.`,
      r.played ? `${plural(r.played, 'competitive match')} in charge, ${r.won} won, ${r.winPct}% of them.` : '',
      `Formations, results and every player used, season by season.`,
      `Sunday-league football in south-west London.`),
    path: `/coaches/${manager.slug}.html`,
    ogImage: ogCard('og-default'),
    ogImageAlt: `${manager.name}, ${CLUB.name}`,
    body: out.body,
    bodyClass: out.bodyClass,
    css: out.css,
    pageCss: bandFor('coaches/'),
    shell: out.shell,
    footerHtml: out.footerHtml,
    preMain: out.preMain,
    assetV: homeV,
    jsV: assetV,
    schema: [
      { '@type': 'ProfilePage', mainEntity: { '@id': `${CLUB.site}/coaches/${manager.slug}.html#person` } },
      {
        '@type': 'Person',
        '@id': `${CLUB.site}/coaches/${manager.slug}.html#person`,
        name: manager.name,
        jobTitle: manager.role || 'First-team manager',
        memberOf: { '@id': CLUB_ID },
        url: `${CLUB.site}/coaches/${manager.slug}.html`,
      },
      breadcrumb([{ label: 'Home', href: '/' }, { label: 'The staff', href: '/coaches.html' },
        { label: manager.name, href: `/coaches/${manager.slug}.html` }]),
    ],
  }));
  cat(`/coaches/${manager.slug}.html`, manager.name, 'coach');
}

/* ---- Match centre ----
   Every PLAYED match gets a page. A fixture with no result has nothing to
   report yet and lives on /fixtures.html until it does, so writing a page for
   one would only create a second empty URL. */
for (const m of (groupLive('matches') ? d.played : [])) {
  const out = matchReport(m, d);
  const desc = fitDesc(
    `${m.title}, ${m.competition}, ${fmtDate(m.date, { long: true })}.`,
    out.hasReport ? 'Line-ups, goals and the full match report.' : 'Line-ups, goals and the scorers.',
    m.homeAway === 'Neutral' ? 'Played at a neutral ground.' : `Played ${m.homeAway.toLowerCase()}.`,
    `${CLUB.name}, ${CLUB.venue.district}.`,
    `Sunday-league football in south-west London.`);
  write(`matches/${m.slug}.html`, page({
    title: `${m.title} · ${CLUB.name}`,
    description: desc,
    /* The drawn cover if the club has made one, which carries the two badges,
       the score and the date, and is far more use in a WhatsApp group than a
       generic card that says nothing about this match. Falls back to the
       generic one, so a match without a cover still shares properly. */
    /* The club's own picture first, then the card drawn from this match's
       own record, then the generic one. */
    ogImage: m.detail?.cover || drawnCover(m.id) || ogCard('og-match'),
    ogImageAlt: `${m.title}, ${m.competition}, ${fmtDate(m.date, { long: true })}`,
    path: `/matches/${m.slug}.html`,
    body: out.body,
    bodyClass: out.bodyClass,
    css: out.css,
    pageCss: bandFor('matches/'),
    shell: out.shell,
    footerHtml: out.footerHtml,
    preMain: out.preMain,
    assetV: homeV,
    jsV: assetV,
    schema: [
      matchSchema(m),
      breadcrumb([{ label: 'Home', href: '/' }, { label: 'Results', href: '/results.html' }, { label: m.title, href: `/matches/${m.slug}.html` }]),
    ],
  }));
  cat(`/matches/${m.slug}.html`, m.title, 'match', m.iso);
}

/* ---- Articles ---- */
for (const a of (groupLive('news') ? d.articles : [])) {
  const slug = articleSlug(a);
  const out = newsArticle(a, d);
  write(`news/${slug}.html`, page({
    title: `${a.title} · ${CLUB.name}`,
    description: fitDesc(plainText(a.lede) || String(a.title), `${CLUB.name}, ${CLUB.venue.district}.`),
    /* The article's own cover, drawn or photographed, in preference to the
       generic news card. */
    /* A headline card the panel drew gives way to the build's (see
       articleStoredCover in news.mjs). */
    ogImage: ((isDrawnCard(a.cover) && drawnCover(`a-${slug}`)) || a.cover || drawnCover(`a-${slug}`) || ogCard('og-news')),
    ogImageAlt: `${a.title} - ${CLUB.name}`,
    path: `/news/${slug}.html`,
    body: out.body,
    bodyClass: out.bodyClass,
    css: out.css,
    pageCss: bandFor('news/'),
    shell: out.shell,
    footerHtml: out.footerHtml,
    preMain: out.preMain,
    assetV: homeV,
    jsV: assetV,
    schema: [
      ...out.schema,
      breadcrumb([{ label: 'Home', href: '/' }, { label: 'News', href: '/news.html' }, { label: a.title, href: `/news/${slug}.html` }]),
    ],
  }));
  cat(`/news/${slug}.html`, a.title, 'news', a.date || a.sortISO);
}

/* ---- Gallery albums ---- */
for (const g of (groupLive('gallery') ? d.galleries : [])) {
  const out = galleryAlbum(g, d);
  write(`gallery/${g.slug}.html`, page({
    title: `${g.title} · ${CLUB.name}`,
    description: fitDesc(
      `${g.photoCount} matchday photographs from ${splitTitle(g.title).fixture}.`,
      g.photographer ? `Shot by ${g.photographer} for ${CLUB.name}.` : `${CLUB.name} matchday photography.`,
      `${CLUB.name}, ${CLUB.venue.district}.`,
      `Sunday-league football in south-west London.`),
    path: `/gallery/${g.slug}.html`,
    /* An album's own cover photograph is a far better share image than a
       generated card, and all seven albums have one. Absolute already, since
       these are served from Supabase storage. */
    ogImage: g.cover || ogCard('og-gallery'),
    ogImageAlt: `${splitTitle(g.title).fixture}, ${g.photoCount} matchday photographs`,
    body: out.body,
    bodyClass: out.bodyClass,
    css: out.css,
    pageCss: bandFor('gallery/'),
    shell: out.shell,
    footerHtml: out.footerHtml,
    preMain: out.preMain,
    assetV: homeV,
    jsV: assetV,
    schema: [
      ...out.schema,
      breadcrumb([{ label: 'Home', href: '/' }, { label: 'Gallery', href: '/gallery.html' }, { label: g.title, href: `/gallery/${g.slug}.html` }]),
    ],
  }));
  cat(`/gallery/${g.slug}.html`, g.title, 'gallery', g.date);
}

/* ---- THE QUIZ ----------------------------------------------------------
   Fifteen questions drawn in the browser from a pool the build counts out of
   the club's own record. It ships every question, every option and every
   answer as markup, so the page works with no script at all - and the script
   it does load is this page's own, never sa.js.

   Catalogued like any other page, so the index lists it: a quiz nobody can
   find is a quiz nobody plays. */
if (isLive('quiz.html')) {
  const quizOut = quiz(d);
  write('quiz.html', page({
    title: `Club trivia: how well do you know ${quizOut.season}? · ${CLUB.name}`,
    description: `Fifteen questions about ${CLUB.name}'s ${quizOut.season} season, counted from the club's own record. Answer as you go and see how well you know the Angels.`,
    path: '/quiz.html',
    body: quizOut.body,
    bodyClass: quizOut.bodyClass,
    schema: quizOut.schema,
    ogImage: ogCard('og-default'),
    ogImageAlt: `${CLUB.name} club crest`,
    css: 'home.css',
    pageCss: bandFor('quiz.html'),
    shell: quizOut.shell,
    footerHtml: quizOut.footerHtml,
    preMain: quizOut.preMain,
    preScript: `quiz.js?v=${quizV}`,
    assetV: homeV,
    jsV: assetV,
  }));
  /* NAMED CLUB TRIVIA, AND THE ADDRESS STAYS /quiz.html. The club named the
     section after the page went live, was indexed and was sent to IndexNow;
     moving the address now would cost a permanent redirect in vercel.json to
     buy nothing a reader can see, because nobody types a path. The label is
     what the site says and the path is what it answers to, and they are
     allowed to differ - /search.html is headed "Find anything" for the same
     reason. One name, in `NAV`, the footer and here, so the nav, the footer
     and the site index cannot drift. */
  cat('/quiz.html', 'Club trivia', 'main');
}

/* ---- FIVE GAMES --------------------------------------------------------
   The quiz asks one shape of question and refuses whole classes of thing the
   record knows; each game here exists because it can ask one of them. Same
   contract as the quiz in every other respect: the pools are counted, the
   whole lot ships as markup so the page works with no script, and the script
   it does load is this page's own. */
if (isLive('games.html')) {
  const gamesOut = games(d);
  write('games.html', page({
    title: `Games: eight of them, built from the record · ${CLUB.name}`,
    description: `Higher or lower, guess the score, who scored it, odd one out and four more: eight games counted out of ${CLUB.name}'s own match record.`,
    path: '/games.html',
    body: gamesOut.body,
    bodyClass: gamesOut.bodyClass,
    schema: gamesOut.schema,
    ogImage: ogCard('og-default'),
    ogImageAlt: `${CLUB.name} club crest`,
    css: 'home.css',
    pageCss: bandFor('games.html'),
    shell: gamesOut.shell,
    footerHtml: gamesOut.footerHtml,
    preMain: gamesOut.preMain,
    preScript: `games.js?v=${gamesV}`,
    assetV: homeV,
    jsV: assetV,
  }));
  cat('/games.html', 'Games', 'main');
}

/* ---- THE INDEX, WHICH IS THE LAST PAGE WRITTEN -------------------------
   198 pages and no way to find one. /search.html is the whole catalogue as
   linked markup, filtered in the browser by a script this page alone loads,
   so a reader with JavaScript off gets a complete browsable index rather
   than a search box over nothing.

   It is outside the `routes` array ON PURPOSE. `catalogue` is filled as each
   page is written, so a page about the pages cannot be rendered in the middle
   of writing them: in the route loop it would have listed the 27 static
   routes and known nothing of the 47 players, the 48 matches or either of the
   two families added this week. It reads the same catalogue the panel's
   website-stats screen reads as stats-pages.json - one statement of what this
   site publishes, two readers. */
if (isLive('search.html')) {
  const searchOut = search(d, catalogue);
  write('search.html', page({
    title: `Find anything · ${CLUB.name}`,
    description: `Search every page on the ${CLUB.name} website: every player, every match, every club played, every ground, every article and every album.`,
    path: '/search.html',
    body: searchOut.body,
    bodyClass: searchOut.bodyClass,
    schema: searchOut.schema,
    ogImage: ogCard('og-default'),
    ogImageAlt: `${CLUB.name} club crest`,
    css: 'home.css',
    pageCss: bandFor('search.html'),
    shell: searchOut.shell,
    footerHtml: searchOut.footerHtml,
    preMain: searchOut.preMain,
    preScript: `search.js?v=${searchV}`,
    assetV: homeV,
    jsV: assetV,
  }));
  /* It catalogues itself AFTER rendering, so the page never lists itself:
     a search result reading "Find anything" is a reader going in a circle. */
  cat('/search.html', 'Find anything', 'main');
}

/* ---- Sitemap, robots, manifest ---- */
// 404 and the control panel are noindex, so neither belongs in the sitemap.
const NO_SITEMAP = new Set(['404.html', 'control.html']);
const urls = written
  .filter((f) => f.endsWith('.html') && !NO_SITEMAP.has(f))
  .map((f) => (f === 'index.html' ? '/' : `/${f}`));

/* lastmod PER URL, from the content itself. Every URL used to carry the same
   date, so a match report from September 2025 and a page rebuilt this morning
   both claimed the same day. That is not wrong so much as useless: a crawler
   uses lastmod to decide what to re-fetch, and a single site-wide date tells
   it either everything changed or nothing did.

   Detail routes date from their own content. Static routes take the newest
   content date in the dataset rather than the wall clock, so a rebuild with no
   content change does not churn the whole sitemap and cry wolf. */
const iso10 = (v) => (v ? String(v).slice(0, 10) : '');
const newest = [
  ...d.played.map((m) => iso10(m.iso || m.date)),
  ...d.articles.map((a) => iso10(a.updatedAt || a.iso)),
  ...d.galleries.map((g) => iso10(g.date)),
].filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort();
const siteDate = newest[newest.length - 1] || new Date().toISOString().slice(0, 10);

const lastmodFor = (u) => {
  if (u.startsWith('/matches/')) {
    const m = d.played.find((x) => `/matches/${x.slug}.html` === u);
    return iso10(m?.iso || m?.date) || siteDate;
  }
  if (u.startsWith('/news/')) {
    const a = d.articles.find((x) => `/news/${articleSlug(x)}.html` === u);
    return iso10(a?.updatedAt || a?.iso) || siteDate;
  }
  if (u.startsWith('/gallery/')) {
    const g = d.galleries.find((x) => `/gallery/${x.slug}.html` === u);
    return iso10(g?.date) || siteDate;
  }
  return siteDate;
};
/* THE ARTICLES THE SITE PUBLISHES FROM CODE, so the panel can adopt them.
   An article in articles-extra.json is on the website and cannot be edited by
   anybody without a deploy, which is the same bind the transcribed fixtures
   were in. The News screen offers to import them: the club is signed in, so
   the club's own session can write what an anonymous key cannot, and once the
   row exists the file's copy loses to it and the piece becomes ordinary
   content they own.

   Fetched by that one screen rather than seeded, because a long article is
   tens of kilobytes and control-seed.js is on the critical path for every
   panel. Same rule as home-previews.json and stats-pages.json. */
write('baseline-articles.json', JSON.stringify(
  (JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'articles-extra.json'), 'utf8')).articles || [])
));

/* One file, fetched by the Website stats screen the first time it draws and
   by nobody else. Not in the sitemap and not linked from any page, because it
   is not a page: it is the panel's copy of what the site publishes. */
write('stats-pages.json', JSON.stringify(catalogue));

/* ---- The fixtures as a calendar ----------------------------------------
   A subscription, so a phone re-reads it and a fixture cancelled in the panel
   leaves the calendar on the next publish. src/lib/ics.mjs holds the six
   decisions; what matters here is that it is told which venues are a ground,
   because a LOCATION pointed at an opponent's name is worse than none. */
write('fixtures.ics', fixturesIcs(d, ICS_GROUNDS, {
  site: CLUB.site, name: `${CLUB.name} fixtures`, club: CLUB.name,
}));

write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${CLUB.site}${u}</loc><lastmod>${lastmodFor(u)}</lastmod><changefreq>${u === '/' ? 'daily' : 'weekly'}</changefreq><priority>${u === '/' ? '1.0' : u.includes('/players/') || u.includes('/matches/') ? '0.6' : '0.8'}</priority></url>`).join('\n')}
</urlset>
`);

/* The IndexNow key, served at the root so search engines can confirm the site
   owns the host. Public by design: see src/lib/indexnow.mjs. */
write(INDEXNOW_FILE, INDEXNOW_KEY);

write('robots.txt', `User-agent: *
Allow: /
Disallow: /control.html
Disallow: /api/

Sitemap: ${CLUB.site}/sitemap.xml
`);

write('manifest.webmanifest', JSON.stringify({
  name: CLUB.name,
  short_name: 'Sue’s Angels',
  description: `${CLUB.name}, founded in memory of ${CLUB.memorial.name}.`,
  start_url: '/',
  display: 'standalone',
  background_color: '#000000',
  theme_color: '#FF7034',
  icons: [
    { src: '/assets/brand/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/assets/brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/assets/brand/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
  ],
}, null, 2));

/* Favicons and the crest itself are real raster assets generated from the
   brand crest (see scripts/make-icons.py). Nothing to emit here. */

/* ---- Report ---- */
const kinds = written.reduce((acc, f) => {
  const k = f.includes('/') ? f.split('/')[0] : path.extname(f).slice(1);
  acc[k] = (acc[k] || 0) + 1;
  return acc;
}, {});

console.log(`${CHECK ? 'CHECK' : 'BUILD'} complete`);
console.log(`asset version: ${assetV} (home ${homeV})`);
console.log(`css: ${cssFiles.join(', ')} -> sa.css (${(Buffer.byteLength(css) / 1024).toFixed(1)} KB)`);
console.log(`home css: ${homeCssFiles.join(', ')} -> home.css (${(Buffer.byteLength(homeCss) / 1024).toFixed(1)} KB)`);
console.log(`js:  ${jsFiles.join(', ')} -> sa.js (${(Buffer.byteLength(js) / 1024).toFixed(1)} KB)`);
console.log(`files: ${written.length}, total ${(bytes / 1024).toFixed(0)} KB`);
console.log('by group:', JSON.stringify(kinds));
/* Counted from what was written, not from the dataset: while the site is
   rebuilt page by page most of the dataset has no route, and reporting the
   dataset here would read as "33 matches built" when none were. */
const wrote = (dir) => written.filter((f) => f.startsWith(`${dir}/`)).length;
console.log(`routes: ${written.filter((f) => f.endsWith('.html') && !f.includes('/')).length} static, `
  + `${wrote('players')} players, ${wrote('matches')} matches, ${wrote('news')} articles, ${wrote('gallery')} albums`);
/* The held-back list and PENDING_ROUTES must describe the same set, or the
   test suite starts excusing a link the rebuild has actually reached. */
const held = routes.filter((r) => !isLive(r.file)).map((r) => r.file);
const drift = [
  ...held.filter((f) => !PENDING_ROUTES.has(f)).map((f) => `held but not pending: ${f}`),
  ...[...PENDING_ROUTES].filter((f) => !held.includes(f)).map((f) => `pending but not held: ${f}`),
];
if (drift.length) {
  console.error(`\nROUTE GATE DRIFT - fix src/lib/routes.mjs:\n  ${drift.join('\n  ')}`);
  process.exitCode = 1;
}
console.log(`NOT BUILT (${held.length} routes awaiting rebuild): ${held.join(' ')}`);
console.log(`sitemap urls: ${urls.length}`);

/* ==========================================================================
   A PAGE FOR A RECORD THAT NO LONGER EXISTS

   The generator wrote files and never removed one. Delete an article in the
   control panel and its page kept serving at the same URL for good: gone from
   the news feed, gone from the sitemap, still there for anyone holding the
   link, still in Google. Same for a deleted album, and for a match whose id
   changed. It surfaced here as a probe article that outlived the record it
   came from and broke the sitemap check on the next run.

   Only these four directories, which the build owns completely: every file in
   them is one route per record and nothing else is ever put there. Assets,
   the root pages and anything hand-written are not touched. --check writes
   nothing, so it removes nothing either.

   Reported rather than silent. A build that quietly deletes files is a build
   nobody trusts, and if this ever removes something it should not, the line
   it prints is the evidence. */
if (!CHECK) {
  /* `coaches` was missing from this list, a latent orphan: a manager renamed
     in the panel leaves the old address on disk serving a page nothing links
     to and the sitemap does not know about. */
  const OWNED = ['news', 'matches', 'players', 'gallery', 'coaches'];
  const kept = new Set(written);
  const orphans = [];
  for (const dir of OWNED) {
    const full = path.join(ROOT, dir);
    if (!fs.existsSync(full)) continue;
    for (const name of fs.readdirSync(full)) {
      if (!name.endsWith('.html')) continue;
      const rel = `${dir}/${name}`;
      if (kept.has(rel)) continue;
      fs.unlinkSync(path.join(ROOT, rel));
      orphans.push(rel);
    }
  }
  if (orphans.length) {
    console.log(`removed ${orphans.length} page(s) whose record is gone: ${orphans.join(' ')}`);
  }
}

/* ---- WHAT THIS BUILD WROTE ---------------------------------------------
   The repo root is not the same thing as the site: it also holds scraped
   third-party pages, recovery copies and tooling caches. Anything walking the
   directory to find "the site" finds those too, and judges them - which is how
   a deploy gate ends up reporting three hundred failures about a WordPress
   plugin's flag icons and gets switched off within the hour.

   The generator knows exactly what it wrote, so it says so. scripts/guard.mjs
   reads this and judges nothing else. */
if (!CHECK) {
  write('src/data/build-manifest.json', JSON.stringify({
    generatedFrom: 'src/build.mjs',
    routes: written.filter((r) => r.endsWith('.html')).sort(),
  }, null, 2) + '\n');
}
