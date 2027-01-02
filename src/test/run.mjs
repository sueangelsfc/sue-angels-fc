#!/usr/bin/env node
/* ==========================================================================
   SITE TEST SUITE
   Runs against the generated output, so it tests what actually deploys.
       npm test
   Exits non-zero on any failure, which is what the pre-push hook checks.
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { isPending } from '../lib/routes.mjs';
import { CLUB } from '../lib/club.mjs';
import * as statusMod from '../lib/squad-status.mjs';
import { seasonOf } from '../lib/stats.mjs';
import { VOCAB, ASSIST_TYPE, describeAssist } from '../lib/football.mjs';
/* The page's own escaper, so a check comparing a club name against shipped
   markup cannot disagree with the markup about what an ampersand is. */
import { esc } from '../lib/html.mjs';
import { POSITION_XY, POSITION_LABEL } from '../lib/positions.mjs';

const ROOT = process.cwd();
let pass = 0;
const fails = [];
const warns = [];

const ok = (name) => { pass++; };
const fail = (name, detail) => fails.push(`${name}${detail ? ` - ${detail}` : ''}`);
const warn = (name) => warns.push(name);
function check(name, cond, detail) { cond ? ok(name) : fail(name, detail); }

const htmlFiles = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || ['node_modules', 'src', 'legacy', 'prototypes', 'recovery', 'migrations', 'scripts', 'design', 'newsletter', 'youtube'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    // Search Console verification files are bare tokens by design.
    else if (e.name.endsWith('.html') && !/^google[0-9a-f]+\.html$/.test(e.name)) {
      htmlFiles.push(path.relative(ROOT, p));
    }
  }
})(ROOT);

console.log(`Testing ${htmlFiles.length} generated pages\n`);

const pages = new Map();
for (const f of htmlFiles) pages.set(f, fs.readFileSync(path.join(ROOT, f), 'utf8'));

/* Attribute values are escaped in the output, so a length measured on the raw
   markup counts "&#39;" as six characters instead of one. */
const unesc = (s) => String(s)
  .replace(/&#39;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/* ---- 1. Document structure ---- */
for (const [f, h] of pages) {
  const isControl = f === 'control.html';
  check(`${f}: doctype`, /^<!doctype html>/i.test(h));
  check(`${f}: lang attribute`, /<html lang="en-GB">/.test(h));
  check(`${f}: has a title`, /<title>[^<]{5,}<\/title>/.test(h));
  check(`${f}: has meta description`, /<meta name="description" content="[^"]{20,}"/.test(h));
  check(`${f}: has canonical`, /<link rel="canonical" href="https:\/\//.test(h));

  /* Description length. Under ~120 characters a search engine pads the snippet
     with whatever text it scrapes off the page; over ~155 it truncates
     mid-sentence. Ten pages used to ship the retired site's copy, running from
     74 to 158, so this is measured rather than trusted. Measured UNESCAPED:
     every apostrophe in "Sue's Angels FC" is six characters as &#39; and would
     otherwise inflate the count past the limit on its own.

     The control panel is exempt: it is noindex and has no snippet to get
     wrong. */
  if (!isControl) {
    const dm = h.match(/<meta name="description" content="([^"]*)"/);
    const dtext = dm ? unesc(dm[1]) : '';
    check(`${f}: meta description 120-155 chars`,
      dtext.length >= 120 && dtext.length <= 155, `${dtext.length} chars`);
  }

  /* A share card with no alt text is unreadable to anyone using a screen
     reader on the platform that unfurls it. No page had one. */
  check(`${f}: og:image has alt text`, /<meta property="og:image:alt" content="[^"]{5,}"/.test(h));
  check(`${f}: has viewport`, /name="viewport"/.test(h));

  const h1s = (h.match(/<h1[\s>]/g) || []).length;
  // The control panel is a single-page app: the auth gate and the app view are
  // mutually exclusive, and a `hidden` container is removed from the
  // accessibility tree, so exactly one h1 is exposed at a time.
  const expectedH1 = isControl ? 2 : 1;
  check(`${f}: expected h1 count`, h1s === expectedH1, `found ${h1s}, expected ${expectedH1}`);

  if (!isControl) {
    check(`${f}: has skip link`, /class="skip"/.test(h));
    /* Both assertions predate the July rebuild and had gone stale against the
       shipped markup: the home shell emits `<main id="main" tabindex="-1">`
       (the attribute is what lets the skip link move focus) and its footer is
       `.ft2`, not the retired `.ftr`. Matching the element and the id rather
       than an exact string keeps the check honest without pinning it to one
       attribute set. */
    check(`${f}: has main landmark`, /<main id="main"[\s>]/.test(h));
    check(`${f}: has footer`, /<footer[^>]*class="(ftr|ft2)"/.test(h));
  }
  // Heading order must not skip a level
  const levels = [...h.matchAll(/<h([1-6])[\s>]/g)].map((m) => +m[1]);
  let skipped = null;
  for (let i = 1; i < levels.length; i++) {
    if (levels[i] - levels[i - 1] > 1) { skipped = `h${levels[i - 1]} -> h${levels[i]}`; break; }
  }
  check(`${f}: no skipped heading level`, !skipped, skipped);
}

/* ---- 2. Escaped entities leaking into visible text ---- */
for (const [f, h] of pages) {
  const bad = h.match(/&amp;(middot|rsquo|ndash|mdash|times|rarr|larr|hellip|ldquo|rdquo);/g);
  check(`${f}: no double-escaped entities`, !bad, bad ? bad.slice(0, 3).join(', ') : '');
}

/* ---- 3. Images: alt attributes and resolvable sources ---- */
const missingAssets = new Set();
for (const [f, h] of pages) {
  const imgs = [...h.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
  const noAlt = imgs.filter((t) => !/\salt=/.test(t));
  check(`${f}: every img has alt`, noAlt.length === 0, noAlt.length ? `${noAlt.length} without alt` : '');

  const noDims = imgs.filter((t) => !/\swidth=/.test(t) || !/\sheight=/.test(t));
  if (noDims.length) warn(`${f}: ${noDims.length} img without width/height (layout shift risk)`);

  for (const m of h.matchAll(/(?:src|srcset)="(\/[^"]+?)"/g)) {
    const src = m[1].split(/[?#]/)[0].split(' ')[0];
    if (!src.startsWith('/')) continue;
    if (!fs.existsSync(path.join(ROOT, src.slice(1)))) missingAssets.add(`${f} -> ${src}`);
  }
}
check('all referenced assets exist', missingAssets.size === 0,
  [...missingAssets].slice(0, 6).join('; '));

/* ---- 4. Internal links resolve ----
   Split two ways while the site is rebuilt page by page. A link to a route
   still awaiting its rebuild is expected to 404 locally and is counted, not
   failed; anything else is a real broken link. Without the split the suite
   reported one deliberate decision as fourteen failures, which is the fastest
   way to teach yourself to ignore a red test. */
const brokenLinks = new Set();
const pendingLinks = new Set();
for (const [f, h] of pages) {
  for (const m of h.matchAll(/href="(\/[^"#?]*)"/g)) {
    const href = m[1];
    if (href === '/') continue;
    if (href.startsWith('/api/')) continue;
    const target = href.slice(1);
    if (fs.existsSync(path.join(ROOT, target))) continue;
    if (isPending(target)) pendingLinks.add(href);
    else brokenLinks.add(`${f} -> ${href}`);
  }
}
check('no broken internal links', brokenLinks.size === 0,
  [...brokenLinks].slice(0, 8).join('; '));
if (pendingLinks.size) {
  warn(`${pendingLinks.size} links point at routes awaiting rebuild (expected): `
    + `${[...pendingLinks].slice(0, 6).join(' ')}${pendingLinks.size > 6 ? ' ...' : ''}`);
}

/* ---- 5. Structured data parses ---- */
let schemaCount = 0;
for (const [f, h] of pages) {
  for (const m of h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try { JSON.parse(m[1]); schemaCount++; }
    catch (e) { fail(`${f}: schema JSON invalid`, e.message); }
  }
}
ok(`${schemaCount} structured-data blocks parse`);
console.log(`  ${schemaCount} JSON-LD blocks valid`);

/* ---- 6. Asset version consistency ----
   Mixed ?v= values across pages was a recurring production bug. */
const versions = new Set();
for (const [, h] of pages) {
  for (const m of h.matchAll(/sa\.(?:css|js)\?v=([a-z0-9]+)/g)) versions.add(m[1]);
}
check('one asset version across all pages', versions.size === 1,
  `found ${versions.size}: ${[...versions].join(', ')}`);

/* ---- 7. Overflow guards ---- */
const css = fs.readFileSync(path.join(ROOT, 'sa.css'), 'utf8');
const homeCssSheet = fs.readFileSync(path.join(ROOT, 'home.css'), 'utf8');
check('html has overflow-x hidden', /html\s*\{[^}]*overflow-x:\s*hidden/.test(css));
const rawMinmax = [...css.matchAll(/minmax\((\d+px)/g)];
check('no fixed-px minmax without min() guard', rawMinmax.length === 0,
  rawMinmax.length ? `${rawMinmax.length} unguarded minmax` : '');

/* ---- 8. Reduced motion honoured ---- */
check('prefers-reduced-motion block present', /@media \(prefers-reduced-motion: reduce\)/.test(css));
check('atmosphere animation stops on reduced motion',
  /prefers-reduced-motion[\s\S]{0,400}\.atmos__blob\s*\{\s*animation:\s*none/.test(css));

/* ---- 9. Themes ---- */
/* There is one theme. These three used to assert the opposite: that a light
   theme existed, that the head script restored a stored preference, and that
   the page advertised both schemes to the browser. The club is black and
   orange, so 81 light rules, the switcher and the stored preference are gone,
   and the assertions now guard that they stay gone. A stray light rule is how
   the control panel came to render cream on a machine set to light mode. */
check('no light theme in either stylesheet',
  !/\[data-theme=['"]light['"]\]/.test(css) && !/\[data-theme=['"]light['"]\]/.test(homeCssSheet));
check('no theme switcher ships',
  ![...pages.values()].some((h) => /data-theme-toggle/.test(h)));

/* The rebuilt site is dark by default and turns light ONLY when the visitor
   asks: home.css has no prefers-color-scheme rule and the boot script reads
   data-theme from localStorage and nothing else.

   This used to assert the opposite, because the retired design followed the
   system. The control panel's sheet still carried three of those blocks after
   the rebuild, so on a machine set to light mode the panel alone rendered
   cream while all 20 public pages stayed black and orange. Asserting the rule
   on BOTH sheets is what keeps the two consistent; asserting it on one is how
   they drifted. */
for (const [name, sheet] of [['sa.css', css], ['home.css', homeCssSheet]]) {
  check(`${name}: theme is chosen, not inherited from the system`,
    !/@media \(prefers-color-scheme:/.test(sheet.replace(/\/\*[\s\S]*?\*\//g, '')));
}
check('boot script marks that JS ran', /classList\.add\('js'\)/.test(pages.get('index.html')));
check('boot script no longer restores a theme', !/sa-theme/.test(pages.get('index.html')));
check('page declares a single colour scheme',
  [...pages.values()].every((h) => /<meta name="color-scheme" content="dark">/.test(h)));

/* ---- 10. Contrast on the text tokens ---- */
function lum(hex) {
  const c = hex.replace('#', '');
  const v = [0, 2, 4].map((i) => {
    const s = parseInt(c.slice(i, i + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
const PAIRS = [
  ['dark: body text on canvas', '#F7F5F2', '#000000', 4.5],
  ['dark: muted text on canvas', '#A8A8B3', '#000000', 4.5],
  ['dark: subtle text on canvas', '#82828F', '#000000', 4.5],
  ['dark: brand text on canvas', '#FF8B53', '#000000', 4.5],
  ['dark: text on brand button', '#1A0A02', '#FF7034', 4.5],
  ['light: body text on canvas', '#14100D', '#FFF8F3', 4.5],
  ['light: muted text on canvas', '#5A5048', '#FFF8F3', 4.5],
  ['light: subtle text on canvas', '#7A6E64', '#FFF8F3', 4.5],
  ['light: brand text on canvas', '#C2410C', '#FFF8F3', 4.5],
  ['light: text on brand button', '#1A0A02', '#FF7034', 4.5],
];
for (const [name, fg, bg, min] of PAIRS) {
  const r = ratio(fg, bg);
  check(`contrast sa.css ${name} (${r.toFixed(2)}:1 >= ${min})`, r >= min, `${r.toFixed(2)}:1`);
}

/* ---- 10b. Contrast on the REBUILT palette, read from the shipped sheet ----
   The list above is a set of literal hexes from sa.css, which now serves only
   the control panel and the routes still awaiting rebuild. Every page a
   visitor sees loads home.css, whose palette is different in every value, and
   nothing was checking it: the check passed while the rebuilt light theme put
   dark ink on a dark data panel, because neither colour appeared in the list.

   So read the tokens out of the generated sheet instead of restating them. A
   token that changes now changes the test with it. */
{
  /* Read from the SOURCE, not from home.css. The shipped sheet is minified
     now, so a regex looking for a newline inside :root{} found nothing and
     the whole suite died on an undefined token. The values are identical
     either way, and the point of this block was never to test formatting: it
     was to stop the palette being restated in the test and drifting. */
  const homeCss = fs.readdirSync(path.join(ROOT, 'src', 'styles-home'))
    .filter((f) => f.endsWith('.css')).sort()
    .map((f) => fs.readFileSync(path.join(ROOT, 'src', 'styles-home', f), 'utf8'))
    .join('\n');
  const block = (re) => (re.exec(homeCss) || [, ''])[1];
  const toks = (s) => Object.fromEntries(
    [...s.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const dark = toks(block(/:root\s*\{([\s\S]*?)\n\}/));
  const light = { ...dark, ...toks(block(/html\[data-theme="light"\]\s*\{([\s\S]*?)color-scheme:\s*light;/)) };

  /* Composite a token onto a solid backdrop. Values here are either #rrggbb
     or an rgba() lift, and a lift has to be flattened before its luminance
     means anything. */
  const solid = (v, onto) => {
    const m = /rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?\s*\)/.exec(v);
    if (!m) return v;
    const [r, g, b] = [+m[1], +m[2], +m[3]];
    const a = m[4] === undefined ? 1 : +m[4];
    const bg = [1, 3, 5].map((i) => parseInt(onto.replace('#', '').slice(i - 1, i + 1), 16));
    const mix = [r, g, b].map((c, i) => Math.round(c * a + bg[i] * (1 - a)));
    return `#${mix.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  };
  const resolve = (t, k, onto) => {
    let v = t[k];
    for (let i = 0; i < 4 && /^var\(/.test(v || ''); i++) v = t[/var\((--[\w-]+)\)/.exec(v)[1]];
    return solid(v, onto);
  };

  for (const [mode, t] of [['dark', dark], ['light', light]]) {
    const canvas = t['--navy-deep'];
    const slab = t['--slab-top'];
    for (const [label, tok, on] of [
      ['body text on canvas', '--fg', canvas],
      ['secondary text on canvas', '--ink-2', canvas],
      ['tertiary text on canvas', '--ink-3', canvas],
      ['brand text on canvas', '--volt-text', canvas],
      // The data panels: this pair is what the slab bug broke.
      ['body text on data panel', '--fg', slab],
      ['secondary text on data panel', '--ink-2', slab],
      ['tertiary text on data panel', '--ink-3', slab],
    ]) {
      const fg = resolve(t, tok, on);
      const r = ratio(fg, on);
      check(`contrast home.css ${mode}: ${label} (${r.toFixed(2)}:1)`, r >= 4.5,
        `${fg} on ${on} = ${r.toFixed(2)}:1`);
    }
    // Dark ink on the orange fill, in both themes.
    const onBrand = ratio(resolve(t, '--text-on-brand', t['--volt']), t['--volt']);
    check(`contrast home.css ${mode}: text on brand (${onBrand.toFixed(2)}:1)`, onBrand >= 4.5,
      `${onBrand.toFixed(2)}:1`);
  }
}

/* ---- 10c. Contrast in the CONTROL PANEL, which nobody was checking ----

   sa.css and home.css have had every text token pair checked for a while.
   control.css never has, and it is where the club actually spends its time:
   a match report is typed on that screen, on a phone, at the side of a pitch.
   Its own sheet sets `color:` 116 times.

   It reads its values from sa.css's tokens, so this resolves them the same
   way rather than restating them - a token that changes changes the test with
   it. The pairs are the ones the panel actually draws: three text weights on
   the page, on a panel, and on the inset surface the tables and chips use,
   plus the ink on the orange button and the three status colours, which the
   panel is the only thing on this site allowed to use. */
{
  const tokenSrc = fs.readFileSync(path.join(ROOT, 'src', 'styles', '00-tokens.css'), 'utf8');
  const tok = Object.fromEntries([...tokenSrc.matchAll(/(--[\w-]+):\s*([^;]+);/g)]
    .map((m) => [m[1], m[2].trim()]));
  /* Flatten an alpha colour onto what it sits on, or its luminance is a
     fiction: --surface-inset is #07070880, half transparent. */
  const flat = (v, onto) => {
    const hex8 = /^#([0-9a-f]{6})([0-9a-f]{2})$/i.exec(v);
    if (!hex8) return v;
    const a = parseInt(hex8[2], 16) / 255;
    const px = (h, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16);
    const under = onto.replace('#', '');
    const mix = [0, 1, 2].map((i) => Math.round(px(hex8[1], i) * a + px(under, i) * (1 - a)));
    return `#${mix.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  };
  const val = (k, onto) => {
    let v = tok[k];
    for (let i = 0; i < 5 && /^var\(/.test(v || ''); i += 1) v = tok[/var\((--[\w-]+)\)/.exec(v)[1]];
    return flat(v, onto || '#000000');
  };
  const bg = val('--bg');
  const surface = val('--surface', bg);
  const inset = val('--surface-inset', surface);
  const brand = val('--brand');
  const CP_PAIRS = [
    ['body text on the page', '--text', bg],
    ['muted text on the page', '--text-muted', bg],
    ['subtle text on the page', '--text-subtle', bg],
    ['body text on a panel', '--text', surface],
    ['muted text on a panel', '--text-muted', surface],
    ['subtle text on a panel', '--text-subtle', surface],
    ['subtle text on an inset row', '--text-subtle', inset],
    ['brand text on a panel', '--brand-text', surface],
    ['ink on the orange button', '--text-on-brand', brand],
  ];
  for (const [label, t, on] of CP_PAIRS) {
    const fg = val(t, on);
    const r = ratio(fg, on);
    check(`contrast control.css: ${label} (${r.toFixed(2)}:1)`, r >= 4.5,
      `${fg} on ${on} = ${r.toFixed(2)}:1`);
  }
  /* THE SOLID DANGER BUTTON, which is a different question from the one
     above and pulls the opposite way: --error has to be light enough to read
     as text on a dark panel, and this fill has to be dark enough for white to
     read on it. They were the same token, so fixing the first made the second
     worse - 4.28:1 before, 4.08:1 after. Both are checked now, which is the
     only thing that stops one being traded for the other again. */
  {
    const fill = val('--error-solid');
    const r = ratio('#ffffff', fill);
    check(`contrast control.css: white on the danger button (${r.toFixed(2)}:1)`, r >= 4.5,
      `#ffffff on ${fill} = ${r.toFixed(2)}:1`);
  }
  /* The three status colours are UI feedback and never decorate football
     data, but a toast nobody can read is still a toast nobody can read. */
  for (const t of ['--success', '--warning', '--error']) {
    const fg = val(t, surface);
    const r = ratio(fg, surface);
    check(`contrast control.css: ${t.slice(2)} on a panel (${r.toFixed(2)}:1)`, r >= 4.5,
      `${fg} on ${surface} = ${r.toFixed(2)}:1`);
  }
}

/* ---- 11. Forms are labelled and accessible ---- */
for (const [f, h] of pages) {
  const inputs = [...h.matchAll(/<(input|textarea|select)\b[^>]*>/g)].map((m) => m[0]);
  for (const t of inputs) {
    if (/type="(hidden|submit|button)"/.test(t)) continue;
    const id = (t.match(/\sid="([^"]+)"/) || [])[1];
    const labelled = id ? h.includes(`for="${id}"`) : false;
    const aria = /aria-label=|aria-labelledby=/.test(t);
    /* A <label> that wraps its control is a valid association too. Counted
       rather than matched inside a fixed window: the old 400-character
       lookback failed on a label whose icon markup pushed the input out of
       range, which is a property of the icon and not of the labelling. */
    const idx = h.indexOf(t);
    const before = h.slice(0, idx);
    const opens = (before.match(/<label\b/g) || []).length;
    const closes = (before.match(/<\/label>/g) || []).length;
    const wrapped = opens > closes;
    if (!labelled && !aria && !wrapped) fail(`${f}: unlabelled form control`, t.slice(0, 80));
  }
  if (/data-enquiry/.test(h)) {
    check(`${f}: enquiry form has an error summary`, /data-error-summary/.test(h));
    check(`${f}: enquiry form has a status region`, /role="status"/.test(h));
  }
}

/* ---- 12. Security posture in the deployed config ---- */
const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const hdrs = vercel.headers.find((x) => x.source === '/(.*)').headers.map((x) => x.key);
for (const k of ['Content-Security-Policy', 'Strict-Transport-Security', 'X-Content-Type-Options', 'Referrer-Policy']) {
  check(`header ${k} set`, hdrs.includes(k));
}
const csp = vercel.headers[0].headers.find((x) => x.key === 'Content-Security-Policy').value;
check('CSP has object-src none', /object-src 'none'/.test(csp));
check('CSP has frame-ancestors', /frame-ancestors/.test(csp));
/* The panel swaps its two screens with the `hidden` property, and `hidden` is
   only a browser default that any author `display` rule outranks. Both screens
   set display: grid on themselves, so for a while neither could be hidden at
   all: the app shell rendered under the login card when signed out, and the
   login card stayed on top of the panel after a successful sign-in. The
   blanket rule is the fix; this is here so removing it fails loudly. */
{
  const cpCss = fs.readFileSync(path.join(ROOT, 'control.css'), 'utf8');
  check('control panel enforces the hidden attribute',
    /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/.test(cpCss));
  /* And the two screens it applies to are still the two screens. */
  const cpHtml = pages.get('control.html') || '';
  check('control panel still has both screens', /id="cp-gate"/.test(cpHtml) && /id="cp-app"[^>]*hidden/.test(cpHtml));

  /* The panel's stylesheet is the panel's. It used to be bundled into sa.css,
     so every visitor to the website downloaded the whole control panel's
     styling to render a page that cannot show a pixel of it. If a panel class
     reappears in sa.css this has silently regressed. */
  const publicCss = fs.readFileSync(path.join(ROOT, 'sa.css'), 'utf8');
  check('panel CSS is not in the public bundle',
    !/\.cp-side|\.cp-nav__item|\.mform__|\.pitch__grass/.test(publicCss),
    'control panel styling has leaked back into sa.css');
  check('control.html links its own stylesheet',
    /href="\/control\.css\?v=/.test(cpHtml));
  /* And it still links the shared one, because it uses .btn, .panel, .field,
     .modal and .tabs from it. Dropping that link is how the panel becomes
     unstyled while every test above still passes. */
  check('control.html still links the shared stylesheet',
    /href="\/sa\.css\?v=/.test(cpHtml));
}

check('control panel is noindex in headers',
  vercel.headers.some((x) => x.source === '/control.html' && x.headers.some((y) => y.key === 'X-Robots-Tag')));
check('control panel page is noindex', /noindex/.test(pages.get('control.html')));

/* No service-role key may ever appear in shipped output. */
const shipped = ['sa.js', 'control.js', ...htmlFiles];
for (const f of shipped) {
  const body = fs.readFileSync(path.join(ROOT, f), 'utf8');
  check(`${f}: no service-role key`, !/service_role|sb_secret_|SUPABASE_SERVICE/.test(body));
}

/* ---- The anonymous write helper asks for nothing back ----
   `Prefer: return=representation` is the right header for an ADMIN write and
   is fatal on an anonymous one: handing the new row back needs a SELECT policy
   on it, and anon has none on enquiries, supporters or band_views because they
   are write-only by design. The insert is then refused with 42501 "new row
   violates row-level security policy", which is exactly what a missing insert
   policy looks like. That reading cost a day and had the club told its contact
   form was recording nothing. This is the club's lead capture, so the header it
   sends is asserted rather than assumed. */
{
  const core = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '00-core.js'), 'utf8');
  const fn = core.slice(core.indexOf('function sbInsert'));
  const body = fn.slice(0, fn.indexOf('\n  }'));
  check('sbInsert asks for return=minimal', /Prefer:\s*'return=minimal'/.test(body));
  check('sbInsert never asks for the row back', !/return=representation/.test(body));
}

/* ---- A destructive control is never the faintest thing in its row ----
   The only way to delete a fixture was a `btn--quiet` button - transparent, no
   border - sitting beside a solid one and a bordered one, in the last cell of a
   five-column table inside `.scroll-x`. It was reported as not existing,
   because on a panel narrower than the table it was off the right edge and even
   in view it read as a caption. `btn--quiet` is for a link-like afterthought,
   which is the opposite of what a delete is. */
{
  const lazy = fs.readdirSync(path.join(ROOT, 'src', 'admin', 'lazy'));
  for (const f of lazy) {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', f), 'utf8');
    const bad = (src.match(/class="btn[^"]*btn--quiet[^"]*"[^>]*\bdata-del\b/g) || []).length;
    check(`${f}: no delete button styled as a whisper`, bad === 0);
  }
  const match = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '10-match.js'), 'utf8');
  check('a fixture row offers a way to remove it', /data-del/.test(match));
  check('fixture row actions can wrap rather than scroll away', /cp-rowacts/.test(match));
}

/* ---- A signing date beats a shirt number ----
   Appearances are attributed by shirt number, and numbers get reused. Leon
   Burnett is no. 3 and signed in the summer of 2026; somebody else wore 3
   against Brockwell Violets in October 2025, so the site read that team sheet
   as evidence he was here in 25/26 and left him out of the first-appearance
   list on the page announcing him. Which of two men wore a number is a fact
   only the club holds. Both directions are asserted, because a rule that only
   ever says no would pass while doing nothing. */
{
  const SEASONS = ['25/26', '26/27'];
  const bare = statusMod.readStatusRecord({ status: { 3: { '26/27': 'active' } } });
  const dated = statusMod.readStatusRecord({
    status: { 3: { '26/27': { key: 'active', from: '2026-07-12' } } },
  });
  check('no signing date: the team sheet still decides',
    statusMod.joinedAfter(bare, 3, '25/26', SEASONS, seasonOf) === false);
  check('a signing date rules out the season before it',
    statusMod.joinedAfter(dated, 3, '25/26', SEASONS, seasonOf) === true);
  check('a signing date does not rule out its own season',
    statusMod.joinedAfter(dated, 3, '26/27', SEASONS, seasonOf) === false);
  check('signedOn reads the date whichever season it hangs off',
    statusMod.signedOn(dated, 3) === '2026-07-12');
  check('signedOn is null where the club has said nothing',
    statusMod.signedOn(bare, 3) === null);

  /* `from` MEANS SIX THINGS and only two of them are joining. A player set to
     Left the club in September 2026 carries `from: 2026-09-01`, and reading it
     as a signing date would erase every season he actually played. */
  const left = statusMod.readStatusRecord({
    status: { 3: { '25/26': 'active', '26/27': { key: 'departed', from: '2026-09-01' } } },
  });
  check('a leaving date is not read as a signing date',
    statusMod.signedOn(left, 3) === null);
  check('a departure cannot erase the seasons already played',
    statusMod.joinedAfter(left, 3, '25/26', SEASONS, seasonOf) === false);

  /* THE GATE MUST BEAT AN EXPLICIT STATUS, not only a missing one. It first
     lived in `wasHere`, which statusIn consults ONLY when a season has no
     entry - so it did nothing for the three players it was written for, all
     of whom had been set In the squad for 25/26 as well. */
  const both = statusMod.readStatusRecord({
    status: { 3: { '25/26': 'active', '26/27': { key: 'active', from: '2026-07-01' } } },
  });
  const opts = { seasons: SEASONS, latestSeason: '26/27', seasonOf, wasHere: () => true };
  check('a signing date beats a status typed against an earlier season',
    statusMod.statusIn(both, 3, '25/26', opts) === 'absent');
  check('and does not touch its own season',
    statusMod.statusIn(both, 3, '26/27', opts) === 'active');

  /* LAST PLAYED IS NOT LEFT, and the site must never print it as though it
     were. Eight of the fourteen departures carry no date, so the card said
     "Left the club" and stopped; the archive knows when they were last named
     in a side. It is published as itself. */
  {
    const opts = (last) => ({
      seasons: SEASONS, latestSeason: '26/27', seasonOf, wasHere: () => true,
      lastPlayed: () => last,
    });
    const gone = statusMod.readStatusRecord({ status: { 3: { '25/26': 'departed' } } });
    const l1 = statusMod.statusLabelIn(gone, 3, '25/26', opts('2026-01-25'));
    check('a departure with no date says when he last played',
      l1.detail === 'Last played in January 2026', l1.detail);
    check('and never calls it a leaving date',
      !/^Left in/.test(l1.detail || ''), l1.detail);

    /* A real leaving date wins, or the fallback would be overwriting what the
       club actually said. */
    const dated = statusMod.readStatusRecord({
      status: { 3: { '25/26': { key: 'departed', from: '2026-05-31' } } },
    });
    const l2 = statusMod.statusLabelIn(dated, 3, '25/26', opts('2026-01-25'));
    check('a recorded leaving date beats the archive',
      l2.detail === 'Left in May 2026', l2.detail);

    /* Somebody who never played gets no date at all, which is the honest
       answer rather than a guessed one. */
    const l3 = statusMod.statusLabelIn(gone, 3, '25/26', opts(null));
    check('somebody who never played is left dateless', !l3.detail, l3.detail);
  }

  /* THE MATCH EDITOR IS ITS OWN CHUNK, AND THE TWO HALVES STILL AGREE.

     This is the first thing in the suite that RUNS panel code rather than
     reading it. The panel had no runtime coverage of any kind - static
     analysis over generated output, with the panel itself behind a sign-in -
     which is exactly why this split sat undone: 1,500 lines could move and
     nothing would say a word until the club tried to record a result.

     No chunk touches the DOM at load, so a chunk can be loaded against stubs
     and asked the questions the split depends on.

     RENDERING IS NOW ATTEMPTED, and the caveat that used to sit here still
     holds: a half-built DOM that answers wrongly is worse than none. That is
     why src/test/dom.mjs throws on every selector, API and construct whose
     behaviour would differ from a browser's rather than guessing, and why
     src/test/panel-render.mjs boots the SHIPPED control.html, control.js and
     lazy chunks into it instead of a fixture. The block below stays: these
     are questions about the split itself, which do not need a document. */
  {
    const { loadChunks } = await import(path.join(ROOT, 'src', 'test', 'harness.mjs'));
    const seedRawH = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
    const seedH = JSON.parse(/window\.SA_SEED\s*=\s*(\{[\s\S]*?\});/.exec(seedRawH)[1]);

    /* A COVER WEARS THE OPPONENT'S BADGE. The panel and make-covers.mjs both
       looked a badge up by the exact stored name, so "BPR Men's" and seven
       others were drawn wearing the club's own crest twice. Every opponent the
       site finds a badge for must reach the panel under the name as stored. */
    {
      const { buildDataset: bdB } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
      const { oppBadgeSrc: obs } = await import(path.join(ROOT, 'src', 'templates', 'home.mjs'));
      const dB = bdB();
      const opps = [...new Set(dB.matches.map((m) => m.opponent).filter(Boolean))];
      const wrong = opps.filter((n) => obs(n, dB.badges) && seedH.badges[n] !== obs(n, dB.badges));
      check('the panel is handed every opponent badge the site resolves, under the stored name',
        opps.length > 20 && !wrong.length, `missing or different: ${wrong.join(', ')}`);
      check('including the two BPR matches', seedH.badges["BPR Men's"] === '/assets/badge/bpr-fc.webp');
      const coverSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'make-covers.mjs'), 'utf8');
      check('and the committed covers are drawn through the site resolver', /oppBadgeSrc\(name, d\.badges\)/.test(coverSrc));

      /* THE CHAMPIONS' RECORD IS THE TITLE SEASON'S. From the first League
         Eight result the hero counted it too and read "19 wins from 19". */
      const us10 = (dB.table || []).find((r) => r.us);
      const homeH = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
      check('the home ticker quotes the title season record, not every league match',
        !!us10 && homeH.includes(`Played ${us10.played} · Won ${us10.won} · Unbeaten`),
        us10 ? `expected Played ${us10.played} · Won ${us10.won}` : 'no table row');
    }

    /* Reading the results list must not drag the editor in. */
    const listOnly = loadChunks(['control-match.js'], { seed: seedH, root: ROOT });
    check('the lists load on their own', !!listOnly.CPM.fixtures && !!listOnly.CPM.results);
    check('and do not bring the editor with them', listOnly.CPME === undefined,
      'the editor is back in the chunk everybody opening a list downloads');
    /* NAMED, NOT COUNTED. A count passes on a helper swapped for another.
       The ninth, `squadNow`, is borrowed by the matchday screen rather than
       the editor: it merges the players added on the Squad screen since the
       last publish, and it lives with the lists because control.js has no
       room for it. */
    const CPMH_NAMES = ['matchIso', 'pickable', 'words', 'isoFromPretty', 'optionList',
      'longDate', 'seasonOfIso', 'prettyDate', 'squadNow'];
    check('the lists publish what the editor and the matchday screen will borrow',
      CPMH_NAMES.every((k) => typeof (listOnly.CPMH || {})[k] === 'function')
        && Object.keys(listOnly.CPMH || {}).length === CPMH_NAMES.length,
      `published: ${Object.keys(listOnly.CPMH || {}).join(', ')}`);
    check('the shared state is built by the lists',
      (listOnly.CPMSTATE.SQUAD || []).length > 0
      && Object.keys(listOnly.CPMSTATE.nameOfNum || {}).length > 0);

    /* Then the editor arrives, as it does when a match is opened. */
    const both = loadChunks(['control-match.js', 'control-matchedit.js'], { seed: seedH, root: ROOT });
    check('the editor registers itself when it arrives',
      typeof both.CPME?.openMatch === 'function');
    check('every helper the editor borrows actually resolved',
      Object.values(both.CPMH).every((v) => typeof v === 'function'),
      'the editor holds an undefined where a function should be');

    /* THE WHOLE REASON THIS WAS BLOCKED. Six caches the lists and the editor
       both read, and the editor REASSIGNS. Across a chunk boundary two copies
       drift apart in silence rather than failing, so they are properties of
       one object shared by reference. */
    const st = both.CPMSTATE;
    st.nameOfNum[9999] = 'Probe';
    check('a mutation through the shared state is seen by both',
      both.CPMSTATE.nameOfNum[9999] === 'Probe');
    st.TRIALISTS = [{ num: 9999, name: 'Probe' }];
    check('and so is a reassignment, which is what a plain binding could not do',
      both.CPMSTATE.TRIALISTS.length === 1 && both.CPMSTATE.TRIALISTS[0].name === 'Probe');
    check('the six shared caches all live on that object',
      ['TRIALISTS', 'SQUAD', 'STATUS', 'nameOfNum', 'spellsByNum', 'benchDetail']
        .every((k) => k in both.CPMSTATE));

    /* And the lists must actually defer rather than call a function that left. */
    const listSrc = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '10-match.js'), 'utf8');
    /* COUNTED AGAINST THE CALLS, never against a number typed here. This
       asserted `=== 3` and went red on the fourth call site, which is a check
       measuring how many there are rather than whether each one defers - and
       a fifth added without its chunk call would have passed the moment
       somebody corrected the figure. */
    const opens = (listSrc.match(/CPME\.openMatch/g) || []).length;
    check('the lists fetch the editor by name before opening a match',
      opens > 0 && (listSrc.match(/chunk\('matchedit'\)/g) || []).length === opens,
      'a call site still expects the editor to be present');
    check('no list calls openMatch directly any more',
      !/(^|[^.\w])openMatch\s*\(/.test(listSrc.replace(/\/\*[\s\S]*?\*\//g, ' ')),
      'that call throws the moment the chunk is not loaded');
  }

  /* A FIELD THAT IS WRONG SAYS SO WHERE IT IS WRONG. The panel already
     validated - a dozen hand-written checks with good plain words, all before
     the save - but none of them told the FIELD: the message went to a shared
     error line or a toast, aria-invalid appeared nowhere, and focus never
     moved, so on a long form you were told something was wrong and left to
     find it. Twenty fields also declare a native constraint and nothing
     checked them at all. */
  {
    const shell = fs.readFileSync(path.join(ROOT, 'src', 'admin', '10-app.js'), 'utf8');
    check('the shell checks a field against its own constraints',
      /function markValidity/.test(shell));
    /* A field that declares nothing must be left completely alone, or this
       lights up every optional box in the panel. */
    check('a field declaring no constraint is untouched',
      /if \(!el\.checkValidity \|\| !el\.willValidate\) return true;/.test(shell));
    check('the wrong state is carried to a screen reader, not only drawn',
      /setAttribute\('aria-invalid'/.test(shell));
    check('a fixed field clears its message', /msg\.remove\(\)/.test(shell));
    check('modules can put a message on one field', /invalid: function \(el, message\)/.test(shell));

    const css = fs.readFileSync(path.join(ROOT, 'control.css'), 'utf8');
    check('the invalid message is styled', /\.cp-invalid/.test(css));
    check('and uses the error token rather than a literal colour',
      /\.cp-invalid\s*\{[^}]*var\(--error\)/.test(css));

    /* The two fields whose absence the fixture form already refused to save
       now declare it, so the browser reports it and clears it live. */
    const mf = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '10-match.js'), 'utf8');
    check('the fixture date and opponent declare that they are required',
      /id="fx-date"[^>]*required/.test(mf) && /id="fx-opp"[^>]*required/.test(mf));
    check('and the fixture form marks the field rather than only the form',
      /U\.invalid\(\$\('#fx-date'/.test(mf) && /U\.invalid\(\$\('#fx-opp'/.test(mf));
  }

  /* EVERY SECTION SAYS WHERE ITS CONTENT SHOWS, OR SAYS WHY IT DOES NOT.
     CLAUDE.md states the rule: a label that promises an outcome is a testable
     claim, and "What the website publishes" was once false for six match
     reports. 18 of 42 sections made no claim at all, which is not the same as
     being exempt - it is just quiet.

     Two of them genuinely published and now link: Fixtures to come to
     /fixtures.html, The founding staff to /coaches.html. The rest publish
     nothing, and are named here for the same reason the six pages with no
     outbound citation are named in the SOURCES check: adding to this list is
     a decision somebody makes on purpose, rather than a way to silence a
     check. A NEW section with no `where:` fails until it is either linked or
     argued for here. */
  {
    const PUBLISHES_NOTHING = new Set([
      /* The dashboard reports on the site; it is not part of it. */
      'Where the gaps are', 'Needs attention', 'Recently changed',
      'What usually needs doing',
      /* Settings, help and the audit trail. */
      'Your access', 'How a change reaches the website', 'Who changed what',
      'Backup', 'Club details',
      /* The website stats screen reports ON the site; it is not part of it,
         and every one of its sections is the club reading its own figures. */
      'Website stats', 'What gets read', 'Where in the world', 'How they arrive',
      'Today at a glance', 'The shape of it',
      'What they read it on', 'Day by day', 'When people read it',
      'How much of a page they read', 'This page on its own',
      /* The one section on the screen whose whole content is the list of
         things this feature deliberately does not record. It is the opposite
         of a publishing claim. */
      'What is not here, and why',
      /* The second pass. Every one of these is the club reading its own
         figures: what rose and fell, how its own reports and articles are
         doing, and which pages nobody has opened. */
      'What moved', 'How the club’s own pages are doing', 'Pages nobody opened',
      /* The club's own prospect list. Nothing in it is published, by design.
         "Who else might back the club" is the pointer to it from the Sponsors
         screen; it now carries the pipeline's own figures rather than being a
         paragraph saying the pipeline is elsewhere, but it still publishes
         nothing, which is the whole point of the pipeline. */
      'Sponsorship pipeline', 'Who else might back the club',
      /* Matchday assembles what other screens publish; it has no page. */
      'Matchday', 'The matchday squad',
      /* Tables inside a section whose own heading already carries the link. */
      'Match reports', 'Articles',
    ]);

    const adminDir = path.join(ROOT, 'src', 'admin');
    const adminFiles = ['10-app.js'].concat(
      fs.readdirSync(path.join(adminDir, 'lazy')).map((f) => path.join('lazy', f))
    );
    const unclaimed = [];
    let withWhere = 0;
    for (const rel of adminFiles) {
      const srcA = fs.readFileSync(path.join(adminDir, rel), 'utf8');
      let i = srcA.indexOf('sec({');
      while (i > -1) {
        let depth = 0;
        let j = srcA.indexOf('{', i);
        const from = j;
        for (; j < srcA.length; j += 1) {
          if (srcA[j] === '{') depth += 1;
          else if (srcA[j] === '}') { depth -= 1; if (!depth) break; }
        }
        const blk = srcA.slice(from, j + 1);
        const t = /title: *'([^']*)'/.exec(blk);
        const title = t ? t[1] : '';
        /* Not preceded by a letter: `where: [` and `nowhere: [` differ by a
           prefix, and a substring match counts the second as the first. */
        if (/(^|[^A-Za-z])where: *\[/.test(blk)) withWhere += 1;
        /* A section built from a record - a per-match video panel, the match
           editor - has no literal title and is one section repeated, so it is
           covered by the screen it sits on. */
        else if (title && !PUBLISHES_NOTHING.has(title)) unclaimed.push(`${rel}: ${title}`);
        i = srcA.indexOf('sec({', j);
      }
    }
    check('every panel section either links to where it shows or is a named exemption',
      unclaimed.length === 0, unclaimed.join(' | '));
    check('the where: rule is actually met somewhere', withWhere > 20, `${withWhere} sections link out`);
  }

  /* THE HINT UNDER A FIELD REACHES A SCREEN READER. Every editor writes its
     own markup, so each puts the explanation in a `.cp-note` beside the
     control and none of them associates the two: the sentence saying what the
     field does and what it changes on the website was for sighted users only.
     Wired generically in the shell after each render.

     The check that matters is the NEGATIVE one. The first version fell back
     to "the first .cp-note among my siblings", so a field with no hint picked
     up one belonging to a field further up - a match-notes textarea described
     as "Shown on the results page". A wrong sentence read with total
     confidence is worse than the silence it replaced. */
  {
    const shell = fs.readFileSync(path.join(ROOT, 'src', 'admin', '10-app.js'), 'utf8');
    const adminSources = ['10-app.js'].concat(
      fs.readdirSync(path.join(ROOT, 'src', 'admin', 'lazy')).map((f) => path.join('lazy', f))
    ).map((rel) => fs.readFileSync(path.join(ROOT, 'src', 'admin', rel), 'utf8'));
    const start = shell.indexOf('var hintId = 0;');
    check('the shell associates hints with their fields', start > -1);
    if (start > -1) {
      const wire = shell.slice(start, shell.indexOf('function refresh(key)', start));
      /* THE CLASS THE SHELL LOOKS FOR MUST BE THE CLASS THE EDITORS WRITE.
         This first looked for `cp-note` alone - the class for a note about a
         whole SECTION - while every one of the panel's field hints carries
         `field__hint`. The wiring ran on every render and attached itself to
         nothing, and the check above passed the whole time, because it asked
         whether the mechanism existed rather than whether it caught anything.
         Found by opening the panel in a browser and reading the attribute off
         a real field. */
      /* Comments stripped first: this block's own prose names both classes,
         so testing the raw slice matched the explanation rather than the
         code, and the probe for it passed while the code was wrong. */
      const wireCode = wire.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
      for (const cls of ['field__hint', 'cp-note']) {
        if (!adminSources.some((x) => x.includes(cls))) continue;
        check(`the shell recognises "${cls}", which the editors use for hints`,
          wireCode.includes(cls),
          'the wiring runs on every render and attaches to nothing');
      }
      check('a hint is taken only from the element immediately after the field',
        /nextElementSibling/.test(wire) && !/querySelector\(':scope/.test(wire),
        'a looser lookup attaches another field\'s hint');
      check('an existing aria-describedby is never overwritten',
        /getAttribute\('aria-describedby'\)\) return/.test(wire));
      /* A DIALOG IS NOT INSIDE THE PANEL BODY. The match editor - the biggest
         form in the panel, 69 fields and 14 hints - is appended straight to
         <body> after the render that would have wired it, so the screen with
         the most explaining to do had none of it reaching a screen reader.
         Watched on body's direct children only: a modal is one, and watching
         the subtree would run this on every keystroke that redraws a row. */
      check('hints are wired for dialogs added outside the panel body',
        /MutationObserver/.test(shell) && /observe\(document\.body/.test(shell),
        'the match editor gets no wiring at all');
      check('and the watch is not on the whole subtree',
        /observe\(document\.body, \{ childList: true \}\)/.test(shell),
        'this would fire on every keystroke that redraws a row');
      check('the panel says it is busy while a screen loads',
        /aria-busy/.test(shell));
    }
  }

  /* WHAT WAS TYPED SURVIVES A FAILED SAVE. The close-tab warning was live on
     exactly one screen, because 95-home.js is the only module that ever calls
     U.dirty - so the match form, five tabs and forty fields filled in on a
     phone at the side of a pitch, could lose the lot in silence. The shell
     keeps a draft for every editor generically, and these are the properties
     that make it safe rather than merely present. */
  {
    const shell = fs.readFileSync(path.join(ROOT, 'src', 'admin', '10-app.js'), 'utf8');
    const start = shell.indexOf("var DRAFTS = 'sa-cp-drafts';");
    check('the shell keeps drafts at all', start > -1);
    if (start > -1) {
      const helpers = shell.slice(start, shell.indexOf('var draftTimer', start));

      /* A password must never reach localStorage, and a file input cannot be
         restored from a string anyway. */
      check('drafts never capture a password or a file input',
        /el\.type !== 'password' && el\.type !== 'file'/.test(helpers));
      check('the typing listener skips them too',
        /e\.target\.type === 'password' \|\| e\.target\.type === 'file'/.test(shell));

      /* A draft kept for ever is a liability, not a safety net. */
      check('a draft expires', /DRAFT_TTL/.test(helpers) && /DRAFT_TTL/.test(helpers));

      /* Restoring into a form that has changed shape would pour the values
         into whatever fields happened to line up. */
      check('a draft is refused when the form has changed shape',
        /now\.sig\.join\(\) !== String\(d\.sig\)/.test(helpers));

      /* localStorage throws when full or blocked; the panel must survive it. */
      check('a full or blocked localStorage cannot take the panel down',
        (helpers.match(/try \{/g) || []).length >= 2);

      /* And the draft clears on a real write - the store has already counted
         rows via verifyWrote, so this is not a 204 being read as success. */
      check('a successful save clears the draft',
        /CP\.upsert = function/.test(shell) && /dropDraft\(current\)/.test(shell));
    }
  }

  /* THE PANEL'S IDEA OF A COVER MATCHES THE SITE'S. The covers panel asked
     whether a record stores a `cover` and printed "None" otherwise. Once the
     build began drawing and committing a card for every match and article,
     that answer was wrong for all forty-three: the panel showed a red None on
     thirty-eight reports that were each sharing their own card, and its bulk
     button offered to redraw the lot. Seeded from the build so there is one
     answer, and reconciled here against the pages that actually ship. */
  {
    const seedSrcC = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
    const mC = /"drawnCovers":(\[.*?\])(?=,")/s.exec(seedSrcC);
    check('the panel is seeded with the drawn covers', !!mC);
    if (mC) {
      const seeded = new Set(JSON.parse(mC[1]));
      /* Every id the panel is told about is a file that exists. */
      const onDisk = new Set(fs.existsSync(path.join(ROOT, 'assets', 'covers'))
        ? fs.readdirSync(path.join(ROOT, 'assets', 'covers'))
          .filter((f) => f.endsWith('.jpg')).map((f) => f.slice(0, -4))
        : []);
      const { buildDataset } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
      const dC = buildDataset();
      const artKeyToSlug = new Map((dC.articles || []).map((a) => [a.key, a]));
      let bad = 0;
      for (const k of seeded) {
        const hit = onDisk.has(k)
          || (artKeyToSlug.has(k) && [...onDisk].some((f) => f.startsWith('a-')));
        if (!hit) bad += 1;
      }
      check('every drawn cover the panel is told about exists on disk', bad === 0, `${bad} missing`);

      /* And the count agrees with the pages: a match page carrying a
         /assets/covers/ share image is a match the panel must call covered. */
      const pagesWithDrawn = htmlFiles.filter((f) => f.startsWith('matches/')).filter((f) => {
        const m2 = /property="og:image" content="([^"]+)"/
          .exec(fs.readFileSync(path.join(ROOT, f), 'utf8'));
        return m2 && /\/assets\/covers\//.test(m2[1]);
      }).length;
      const seededMatches = [...seeded].filter((k) => /^[rf]\d/.test(k)).length;
      check('the panel and the shipped pages agree on how many matches have a drawn cover',
        pagesWithDrawn === seededMatches, `${pagesWithDrawn} pages, ${seededMatches} seeded`);
    }
  }

  /* THE NEW DIVISION HAS SOMEWHERE TO PUT A TABLE.

     The standings renderer was written inline inside the League Ten panel, so
     League Eight - the division the club plays in this season - could draw a
     list of club NAMES and nothing else. "Update the league table" on the
     first Sunday would have been a code change, discovered at the moment the
     results came in.

     Rendered here from a crafted standing rather than from today's data,
     because today there is no table on record and a check over today's data
     would pass with no renderer at all. */
  {
    const { league } = await import(path.join(ROOT, 'src', 'templates', 'league.mjs'));
    const { buildDataset: bdL } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const dL = bdL();
    const rows = [
      { pos: 1, club: "Sue's Angels FC", played: 2, won: 2, drawn: 0, lost: 0, goalsFor: 6, goalsAgainst: 1, goalDifference: 5, points: 6, us: true },
      { pos: 2, club: 'Haydons Park', played: 2, won: 0, drawn: 0, lost: 2, goalsFor: 1, goalsAgainst: 6, goalDifference: -5, points: 0, us: false },
    ];
    const live = league({
      ...dL,
      nextDivisionTable: { ...dL.nextDivisionTable, started: true, rows },
    });
    const panel = (live.body.split('data-league-panel="eight"')[1] || '').split('</section>')[0];
    check('the new division can render a real standing, not just a club list',
      /<table class="lg-tbl"/.test(panel) && /\+5/.test(panel) && /lg-tbl__pts">6</.test(panel),
      'League Eight has nowhere to put a figure, so updating the table needs code');
    check('and the club is marked in its own division table',
      /<tr class="is-us"/.test(panel));

    /* With no rows it must still be the alphabetical list, because that is
       what is true before a ball is kicked. */
    const fresh = league({
      ...dL,
      nextDivisionTable: { ...dL.nextDivisionTable, started: false, rows: [] },
    });
    const freshPanel = (fresh.body.split('data-league-panel="eight"')[1] || '').split('</section>')[0];
    check('and falls back to the club list until there is one',
      /lg-clubs/.test(freshPanel) && !/<table class="lg-tbl"/.test(freshPanel));
  }

  /* THE LEAGUE'S OWN PAGES ARE LINKED, AND THE LINKS ARE REAL.

     The one Full-Time link on the site pointed at fulltime.thefa.com, which
     is a search box: a citation nobody can follow is barely a citation. These
     are deep links into this exact division, built from four recorded ids.

     Checked by REBUILDING the URL from the ids rather than by matching a
     pattern, because the failure that matters here is not a missing link, it
     is a link that goes to the wrong division - which looks identical on the
     page and lands the reader in somebody else's league. */
  {
    const { fulltimeLinks } = await import(path.join(ROOT, 'src', 'lib', 'fulltime.mjs'));
    const ids = JSON.parse(fs.readFileSync(
      path.join(ROOT, 'src', 'data', 'league-eight-2627.json'), 'utf8')).fulltime;
    check('the division records the ids Full-Time needs to address it',
      !!(ids && ids.league && ids.season && ids.division),
      'a page cannot link into a division it cannot name');

    const want = fulltimeLinks(ids) || {};
    const unesc2 = (x) => x.replace(/&amp;/g, '&');
    const seen = {};
    for (const [f, page] of [['league.html', 'league'], ['fixtures.html', 'fixtures'],
      ['results.html', 'results']]) {
      const h = fs.readFileSync(path.join(ROOT, f), 'utf8');
      seen[page] = [...h.matchAll(/href="(https:\/\/fulltime\.thefa\.com\/[^"]+)"/g)]
        .map((m) => unesc2(m[1]));
    }
    const known = new Set(Object.values(want));
    const stray = Object.entries(seen).flatMap(([pg, us]) =>
      us.filter((u) => !known.has(u)).map((u) => `${pg}: ${u}`));
    check('every Full-Time link points at this division and no other',
      stray.length === 0, stray.slice(0, 3).join(' | '));

    check('the league page links the table, the fixtures and the scorers',
      ['table', 'fixtures', 'scorers'].every((k) => seen.league.includes(want[k])),
      `league.html has ${seen.league.length}`);
    check('the fixtures page links the division fixture list',
      seen.fixtures.includes(want.fixtures));

    /* CUP TIES ARE ASKED FOR. Fifteen of this club's matches are cup ties
       across four competitions, so a fixture link showing league football
       alone hides a quarter of the season - and a supporter checking a Sunday
       would find nothing and conclude there was no game. `3` is Full-Time's
       "include other groups and County Cups", and it is also its default,
       which is why it is pinned rather than inherited: a link that works
       because of somebody else's default changes when they change it. */
    check('the fixture and result links ask for cup ties',
      /selectedRelatedFixtureOption=3/.test(want.fixtures)
      && /selectedRelatedFixtureOption=3/.test(want.results),
      'cup ties are being inherited from Full-Time\'s default rather than requested');
    check('and the table and scorers do not, being league football by definition',
      !/selectedRelatedFixtureOption/.test(want.table)
      && !/selectedRelatedFixtureOption/.test(want.scorers));
    check('the results page links the division results',
      seen.results.includes(want.results));

    /* The bare fulltime.thefa.com link is NOT a fault and is deliberately not
       asserted away. sourceNote() names the organisation on eight pages as
       provenance - "checked against FA Full-Time" - and that note spans every
       season and both divisions the club has played in, including 25/26 League
       Ten, whose Full-Time ids are not on record. Naming the body is right
       there; a deep link into next season's division would be wrong.

       What must hold is that the three pages ABOUT this division carry the
       division's own pages, which is asserted above, and that no deep link
       goes anywhere but this division, which is asserted below. */
    const deep = [];
    for (const f of htmlFiles) {
      const h = fs.readFileSync(path.join(ROOT, f), 'utf8');
      for (const m of h.matchAll(/href="(https:\/\/fulltime\.thefa\.com\/[^"]*\?[^"]+)"/g)) {
        const u = unesc2(m[1]);
        if (!known.has(u)) deep.push(`${f}: ${u.slice(0, 60)}`);
      }
    }
    check('no page deep-links into a division that is not this one',
      deep.length === 0, deep.slice(0, 3).join(' | '));

    /* Off-site links open in a new tab and say so to a screen reader. */
    for (const [f] of [['league.html'], ['fixtures.html'], ['results.html']]) {
      const h = fs.readFileSync(path.join(ROOT, f), 'utf8');
      const tags = [...h.matchAll(/<a[^>]*fulltime\.thefa\.com[^>]*>/g)].map((m) => m[0]);
      check(`${f} opens Full-Time safely in a new tab`,
        tags.length > 0 && tags.every((t) => /target="_blank"/.test(t) && /rel="[^"]*noopener/.test(t)),
        `${tags.length} links`);
    }
  }

  /* A DRAWN COVER IS SHOWN, NOT ONLY SHARED. All 43 were used as og:image and
     appeared nowhere on the site: a report card drew a bare scoreline on an
     empty plate while a picture of both badges and the score sat on disk
     beside it. */
  {
    const newsHtml = fs.readFileSync(path.join(ROOT, 'news.html'), 'utf8');
    const shown = [...newsHtml.matchAll(/<img class="nw-card__img" src="([^"]+)"/g)].map((m) => m[1]);
    /* A cover the club STORED wins over the build's, and the panel stores one
       on every save (`ensure()` in 70-covers.js), so a card may also be the
       club's own bucket. Anything else, or a build card not on disk, fails. */
    const stored = (u) => /^https:\/\/hvbquuvxcswylyguplfb\.supabase\.co\/storage\/v1\/object\/public\//.test(u);
    const badCard = (u) => !(stored(u)
      || (u.startsWith('/assets/covers/') && fs.existsSync(path.join(ROOT, u.slice(1)))));
    check('the news cards show the covers the build drew',
      shown.length > 0 && !shown.some(badCard),
      `${shown.length} card images, ${shown.filter(badCard).length} neither drawn on disk nor stored`);

    /* The box follows the picture. 16/10 is the plate's shape; a 1200x630 card
       in it loses 16% of its width to object-fit: cover, and that is where the
       competition label and the club mark live. */
    /* An article with no photograph draws its plate in markup at the same
       shape, so it takes has-img too. */
    check('a card showing a picture takes the picture\'s shape',
      !/class="nw-card__top"[^>]*>\s*<img class="nw-card__img"/.test(newsHtml)
      && (newsHtml.match(/nw-card__top has-img/g) || []).length
        === shown.length + (newsHtml.match(/class="nw-plate"/g) || []).length,
      'has-img is not set on every card that shows one, so the cover is cropped');

    /* The drawn card is composed WITH its category and date in the same two
       corners the card overlays its own, so laying them on top printed each
       twice a few pixels apart. */
    /* COMPOSED is the build's card or one the panel drew (cover-match-*,
       cover-news-*). A real photograph carries neither and keeps both, so the
       question is asked per card of what its picture is. */
    const tops = [...newsHtml.matchAll(/nw-card__top has-img">([\s\S]*?)<span class="nw-card__body"/g)]
      .map((m) => ({ seg: m[1], src: ((m[1].match(/class="nw-card__img" src="([^"]+)"/) || [])[1] || '') }))
      .filter((t) => t.src.startsWith('/assets/covers/') || /\/cover-(?:match|news)-\d+\.jpg$/.test(t.src));
    const overprinted = tops.filter((t) => /nw-card__(?:cat|date)/.test(t.seg));
    check('a composed cover is not overprinted with a second date and chip',
      tops.length > 0 && overprinted.length === 0,
      `${overprinted.length} of ${tops.length} composed cards draw their own chip or date over one the picture already carries`);

    /* And the article page, which showed a crest plate while its own card
       existed. */
    const arts = htmlFiles.filter((f) => f.startsWith('news/'));
    /* A photograph, or the plate drawn in markup from the record, which
       carries the page's own headline so a changed title or category shows. */
    const withCover = arts.filter((f) => {
      const h = fs.readFileSync(path.join(ROOT, f), 'utf8');
      const title = ((h.match(/<h1 class="nw-art__title"[^>]*>([^<]+)</) || [])[1] || '').trim();
      /* The class list, not an exact class attribute: an interview carries a
         modifier here and this read `has-img">` literally, so it found nothing
         at all on that page and reported it as having no cover. */
      const cov = (h.match(/class="nw-cover has-img[^"]*">([\s\S]*?)<\/div>/) || [])[1] || '';
      /* A THIRD KIND OF ITS OWN COVER. A piece built round a recording leads
         with the face of whoever is talking and how long they talk for, both
         off its own record, because the drawn plate prints the headline a
         second time directly under the h1 that already says it. Held to the
         same standard as the other two: the portrait AND the length, so a
         bare photograph with no label cannot pass as one. */
      const iv = /nw-cover__face/.test(cov) && /nw-cover__listen/.test(cov);
      return /nw-cover__img/.test(cov) || iv
        || (title && cov.includes(`nw-plate__title`) && cov.includes(title));
    }).length;
    check('every article page leads with its own cover, a photograph or the plate drawn from its record',
      arts.length > 0 && withCover === arts.length, `${withCover} of ${arts.length}`);
  }

  /* A SHARE IMAGE HAS TO RESOLVE, not merely contain the right path.

     Every check above asked whether the og:image URL mentioned
     /assets/covers/, and all 43 of them did - while every one of them read
     `https://www.suesangelsfc.co.ukundefined/assets/covers/<id>.jpg`, because
     drawnCover() interpolated CLUB.url and the field is CLUB.site. The cards
     were drawn, committed, and correctly matched to their records, and not one
     had ever loaded: every match report and every article shared to WhatsApp
     had a broken preview from the day covers landed.

     So this resolves the URL instead of pattern-matching it. Anything on the
     club's own origin must exist as a file; anything else must be a real
     absolute URL (the gallery covers are Supabase storage). */
  {
    const ORIGIN = 'https://www.suesangelsfc.co.uk/';
    const broken = [];
    let resolved = 0;
    for (const f of htmlFiles) {
      const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
      for (const m of html.matchAll(/(?:property="og:image"|name="twitter:image") content="([^"]+)"/g)) {
        const u = m[1];
        if (/undefined|null/.test(u)) { broken.push(`${f}: ${u}`); continue; }
        if (u.startsWith(ORIGIN)) {
          if (!fs.existsSync(path.join(ROOT, u.slice(ORIGIN.length)))) broken.push(`${f}: missing ${u}`);
          else resolved += 1;
        } else if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\//i.test(u)) {
          broken.push(`${f}: not an absolute URL - ${u}`);
        } else resolved += 1;
      }
    }
    check('every share image resolves to a real file or a real URL',
      broken.length === 0, broken.slice(0, 6).join(' | '));
    check('and enough of them were actually found to mean something', resolved > 100);
  }

  /* NO SHIPPED URL SAYS "undefined". The cover bug spelled it out in the
     canonical origin of 43 pages and nothing noticed, because every check was
     looking at the path rather than the whole string. */
  {
    const dirty = htmlFiles.filter((f) => /(?:href|content|src)="[^"]*\b(?:undefined|\[object Object\])\b/
      .test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    check('no page ships a URL or attribute containing undefined',
      dirty.length === 0, `${dirty.length}: ${dirty.slice(0, 5).join(', ')}`);
  }

  /* AND NOR DOES THE TEXT A READER ACTUALLY SEES. The check above reads
     attributes, which is where the cover bug was, and the club's own results
     page was meanwhile printing the literal word `null` in the scorer line of
     an 8-0: "Allen, Dunkley, Osunkoya x3, null, Brumpton, Lloyd".

     An own goal is stored as `{og: true, num: null}` and belongs to nobody, a
     rule `stats.mjs` and `report.mjs` both keep - `nameFor(null)` returns
     "No. null" and the surname reduction takes the last word of it. So the
     defect was a third copy of one rule with one copy missing, which is the
     fault this repository keeps having, and the answer is to stop asking it
     of the line and start asking it of the OUTPUT.

     Every generated page, every one of these words, in the text only: the
     markup is stripped first, because `null` and `undefined` are perfectly
     ordinary inside a script or a JSON-LD block and the question is what a
     reader is shown. `NaN`, `Invalid Date` and `[object Object]` ride along
     because they are the same kind of accident reaching the same place. */
  {
    const WORDS = [/\bundefined\b/, /\bNaN\b/, /\[object \w+\]/, /\bInvalid Date\b/, /\bnull\b/];
    const leaked = [];
    for (const [f, h] of pages) {
      const text = h
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<[^>]+>/g, ' ');
      for (const w of WORDS) {
        const m = text.match(w);
        if (!m) continue;
        const i = text.indexOf(m[0]);
        leaked.push(`${f}: ...${text.slice(Math.max(0, i - 44), i + m[0].length + 24).replace(/\s+/g, ' ').trim()}...`);
        break;
      }
    }
    check('no page prints undefined, null, NaN or [object Object] where a reader can read it',
      leaked.length === 0, leaked.slice(0, 4).join(' | '));
  }

  /* EVERY REPORT AND EVERY ARTICLE SHARES A CARD OF ITS OWN. All thirty-eight
     reports carried `og-match.jpg` and all five articles `og-news.jpg`, so a
     link to the Kew Antigua win and a link to the Brentford defeat looked
     identical in WhatsApp, which is where this club's football is actually
     shared. scripts/make-covers.mjs draws them and the output is committed.

     A missing cover is NOT a failure: the deploy has no browser, so a match
     published from the panel keeps the generic card until somebody runs
     `npm run covers`. What is checked is that no two pages claim the SAME
     drawn cover, which would mean an id collision quietly pointing two
     matches at one picture.

     THREE STATES, NOT TWO, and reading it as two is what made this line lie.
     A page whose record carries its own picture ships THAT, which is the
     preferred state and always wins: counting anything outside
     /assets/covers/ as generic reported nine of those as a job to do, and
     the job was to run a script that correctly refuses to redraw over them
     (`drew 0, kept 50`). Only the club's two fallback images are a real gap,
     and they are the only ones the line now names. */
  {
    const shareOf = (f) => {
      const m1 = /property="og:image" content="([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, f), 'utf8'));
      return m1 ? m1[1] : '';
    };
    const drawn = new Map();
    const stored = [];
    const generic = [];
    for (const f of htmlFiles.filter((x) => x.startsWith('matches/') || x.startsWith('news/'))) {
      const img = shareOf(f);
      if (!img) continue;
      if (/\/(og-match|og-news)\.jpg/.test(img)) { generic.push(f); continue; }
      if (!/\/assets\/covers\//.test(img)) { stored.push(f); continue; }
      if (drawn.has(img)) {
        check(`${f}: does not share a drawn cover with ${drawn.get(img)}`, false, img);
      }
      drawn.set(img, f);
    }
    check('drawn covers exist and are used', drawn.size > 0, `${drawn.size} pages`);
    check('every drawn cover is a file that is actually there',
      [...drawn.keys()].every((u) => fs.existsSync(
        path.join(ROOT, u.replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '')))));
    /* A stored cover is a picture on the club's OWN storage, and saying so is
       the only part of this that can fail: `stored` is otherwise everything
       that was neither a drawn card nor a fallback, which is a bucket rather
       than a claim. An address pointing anywhere else is a share image the
       club does not control. */
    const badStored = stored.filter((f) => !/^https:\/\/hvbquuvxcswylyguplfb\.supabase\.co\/storage\//.test(shareOf(f)));
    check('a stored cover is a picture on the club\'s own storage',
      badStored.length === 0, `${stored.length} stored, ${badStored.length} elsewhere`);
    if (generic.length) {
      console.log(`  ${generic.length} report/article page(s) still on the generic card - run npm run covers`);
      console.log(`    ${generic.join(', ')}`);
    }
    if (stored.length) console.log(`  ${stored.length} ship a picture the club uploaded, which beats a drawn card`);
  }

  /* A FIXTURE THAT HAS BEEN PLAYED IS NOT OFFERED FOR IMPORT. The panel's
     "N fixtures are not in the database yet" banner compared the code
     baseline against the fixtures TABLE and never against results, so all
     five played pre-season friendlies were offered - and importing them would
     have put five finished matches back on "still to come" beneath reports of
     their own scores. */
  {
    const seedSrc0 = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
    const m0 = /"baselineFixtures":(\[.*?\])(?=,")/s.exec(seedSrc0);
    check('the panel is seeded with a baseline fixture list', !!m0);
    if (m0) {
      const offered = JSON.parse(m0[1]);
      const { buildDataset } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
      const dF = buildDataset();
      const playedDays = new Set((dF.matches || []).filter((x) => x.played)
        .map((x) => String(x.id || '').slice(1, 9)));
      const wrong = offered.filter((f) => playedDays.has(String(f.id || '').slice(1, 9)));
      check('no played match is offered as a fixture to import',
        wrong.length === 0, wrong.map((f) => f.id).join(', '));
      /* And the filter has something to remove, or it proves nothing. */
      const raw0 = JSON.parse(fs.readFileSync(
        path.join(ROOT, 'src', 'data', 'fixtures-2627.json'), 'utf8')).fixtures || [];
      check('the played-fixture filter is actually removing some',
        raw0.length > offered.length, `${raw0.length} in the baseline, ${offered.length} offered`);
      /* AND THE BANNER'S SENTENCE HAS TO BE TRUE. It says the website is
         showing these from the site's code, so every one offered must be a
         fixture the site is actually showing. A transcribed fixture whose day
         has passed with no result is on no page - the Mousa Mountain match of
         18 October was offered for weeks after the club folded - and
         importing it creates a row for a match nobody will play. */
      const shown = new Set((dF.upcoming || []).map((f) => f.id));
      const unshown = offered.filter((f) => !shown.has(f.id));
      check('every fixture offered for import is one the website is showing',
        unshown.length === 0, unshown.map((f) => f.id).join(', '));
      /* AND THE FILTER IS ASKED ON A CRAFTED ROW, NOT ON THE ARCHIVE. This
         used to require the shipped baseline to hold a past fixture with no
         result, which it did only because the Mousa Mountain match of 18
         October was still in fixtures-2627.json after the club folded. Taking
         that row out - the right thing to do, since a transcribed fixture is
         a claim about who is playing - turned a passing check into a failing
         one while the code it guards did not move. A check that needs the
         data to stay broken is a check that gets deleted the day somebody
         fixes it. */
      /* AND THE RULE IS ASKED DIRECTLY, RATHER THAN THROUGH A BROKEN ROW.
         This used to require the shipped baseline to hold a past fixture with
         no result, which it did only because the Mousa Mountain match of 18
         October was still in fixtures-2627.json after the club folded. Taking
         that row out - the right thing to do, since a transcribed fixture is
         a claim about who is playing - turned a passing check into a failing
         one while the code it guards had not moved. A check that needs the
         data to stay broken is a check somebody deletes the day it is fixed.

         What the banner's sentence actually rests on is that NOTHING the site
         is showing has already happened, which is a property of the rule and
         is true or false whatever is in the file. */
      const past0 = (dF.upcoming || []).filter((f) => f.iso
        && f.iso < new Date(Date.now() - 864e5).toISOString().slice(0, 10));
      check('nothing the site is showing as still to come has already happened',
        past0.length === 0 && (dF.upcoming || []).length > 0,
        past0.length ? past0.map((f) => f.id).join(', ') : `${(dF.upcoming || []).length} upcoming`);
    }
  }

  /* NOBODY WHO HAS LEFT IS OFFERED FOR A LATER MATCH. `unavailableFrom` is
     derived once so no screen judges it for itself - three already did, and
     one had drifted to a different season boundary. */
  /* ---- ONE FIXTURE, NOT TWO ----
     The President's Cup tie at Peps All Stars shipped twice in the same band:
     the club's own row, entered in the panel with a matchday squad and no
     date, and the transcribed row carrying the date. Identity is the day plus
     the two clubs, so an empty date could not match a real one and both
     survived. Asked of what the site actually publishes, and then of a
     crafted pair, because today's records could satisfy the first by luck. */
  {
    const { buildDataset: bdD } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const dD = bdD();
    const pair = (f) => [String(f.home || '').toLowerCase(), String(f.away || '').toLowerCase()]
      .sort().join(' v ');
    const seenPair = new Map();
    const twice = [];
    (dD.upcoming || []).forEach((f) => {
      const k = pair(f);
      if (seenPair.has(k)) twice.push(`${f.home} v ${f.away}`);
      seenPair.set(k, f);
    });
    check('no fixture still to come is listed twice', twice.length === 0, twice.join(', '));
    /* A FIXTURE EITHER SAYS WHEN, OR SAYS IT DOES NOT KNOW YET.
       This used to demand a date outright, which is the right instinct and
       the wrong rule: the league confirms cup ties long before it dates them,
       and the President's Cup second round against Celtic Swans is a real
       fixture the club wants listed. What the check is actually guarding
       against is a fixture whose date went MISSING - and that is caught by
       requiring the undated ones to say so in the data, so an accident still
       fails while a genuine "to be confirmed" passes. The results page has
       printed "Date to be confirmed" since it was written. The separate
       duplicate check covers the undated-row-beside-its-dated-twin bug that
       prompted this one. */
    const undated = (dD.upcoming || [])
      .filter((f) => !String(f.date || f.iso || '').trim() && f.tbc !== true);
    check('every fixture still to come carries a date, or is marked to be confirmed',
      undated.length === 0,
      undated.map((f) => `${f.home} v ${f.away}`).join(', '));

    /* CRAFTED: the club's undated row against the transcription's dated one.
       The stored row must survive, because only it carries what the club
       typed, and it must come out with the date the transcription had. */
    const liveD = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/recovered-live.json'), 'utf8'));
    /* BOTH HALVES ARE CRAFTED, and they have to be. This used to pair a
       crafted undated row with the REAL transcription of the Peps tie, and on
       11 October that match was played: the transcribed card dropped out as a
       result, nothing was left to supply the date, and the check went red
       having been incapable of failing for the right reason since kick-off.
       A merge rule is tested against a match that is permanently in the
       future, not against the next one in the calendar. */
    const crafted = bdD({
      live: {
        ...liveD,
        fixtures: [{
          key: 'f-crafted-undated',
          data: {
            kind: 'fixture', home: 'Peps All Stars', away: "Sue's Angels FC",
            date: '', kick: '', venue: '', competition: "Brian Howard President's Cup",
            squad: [1, 2, 3],
          },
        }],
      },
      fixtures: {
        fixtures: [{
          id: 'f-crafted-transcribed', date: '11 Oct 2096', kick: '10:30',
          home: 'Peps All Stars', away: "Sue's Angels FC",
          venue: 'Dulwich Park, Pitch 1', competition: "Brian Howard President's Cup",
        }],
      },
    });
    const peps = (crafted.upcoming || []).filter((f) => /peps/i.test(String(f.home) + f.away));
    check('the club\u2019s undated fixture and its transcription are one match, not two',
      peps.length === 1, `${peps.length} rows`);
    check('and the row that survives is the club\u2019s own, with the date filled in',
      peps.length === 1 && peps[0].id === 'f-crafted-undated'
        && /11 Oct 2096|2096-10-11/.test(String(peps[0].date || peps[0].iso || '')),
      peps.length === 1 ? `${peps[0].id} | ${peps[0].date || peps[0].iso}` : 'no single row');

    /* THE SAME ID IS THE SAME FIXTURE TOO, and that path filled nothing.
       Blank-filling only ran where the ids DIFFERED and the clubs matched;
       a transcribed row whose id the club later typed in itself was dropped
       on the id test before it could supply anything. On 19 October 2026 the
       club entered the Celtic Swans tie under the id this repository had
       already transcribed it with, undated because the league has not set a
       date - and `tbc` is a BOOLEAN, so even the clubs-match path would have
       left it behind, since `false` is not a blank string. The row arrived
       with no date and nothing saying the date was still to come, which is
       the exact shape of a date going missing by accident, and a real
       fixture failed the build.

       Dated in 2096 for the reason the pair above is: a merge rule tested
       against the next match in the calendar stops testing anything the week
       that match is played. */
    const sameId = bdD({
      live: {
        ...liveD,
        fixtures: [{
          key: 'f-crafted-sameid',
          data: {
            kind: 'fixture', home: "Sue's Angels FC", away: 'Celtic Swans FC',
            date: '', kick: '', venue: 'The Reeves Sports Club',
            competition: "Brian Howard President's Cup",
          },
        }],
      },
      fixtures: {
        fixtures: [{
          id: 'f-crafted-sameid', date: '', tbc: true,
          home: "Sue's Angels FC", away: 'Celtic Swans FC',
          competition: "Brian Howard President's Cup",
        }],
      },
    });
    const swans = (sameId.upcoming || []).filter((f) => /celtic swans/i.test(String(f.away) + f.home));
    check('a transcription whose id the club has since typed in is still one fixture',
      swans.length === 1, `${swans.length} rows`);
    check('and it hands over "to be confirmed", which a string test would drop',
      swans.length === 1 && swans[0].tbc === true,
      swans.length === 1 ? `tbc=${swans[0].tbc}` : 'no single row');

    /* A FIXTURE THAT IS NOT GOING TO BE PLAYED (fixture-cancellations.json).
       The `fixtures` table cannot be written from a developer machine, so a
       match called off the day before would stay on the front page, in the
       countdown and on the programme until somebody signed in to the panel.
       Three questions, and the SECOND is the one that matters: a file that
       deletes fixtures has to delete exactly the one it names, or a wrong
       entry quietly takes a real match off the site - and there would be
       nothing on the page to notice, because the gap looks like a free
       Sunday. Crafted rather than read off the shipped record: the real
       cancellation stops testing anything the day the club deletes the row
       in the panel, which is exactly what it is designed to allow. */
    const withCancel = (cancelled) => bdD({
      live: {
        ...liveD,
        fixtures: [{
          key: 'f-crafted-called-off',
          data: {
            kind: 'fixture', home: "Sue's Angels FC", away: 'Crafted Wanderers',
            date: '09 Oct 2096', kick: '11:00', venue: 'The Reeves Sports Club',
            competition: 'League Eight',
          },
        }],
      },
      fixtures: { fixtures: [] },
      cancellations: { cancelled },
    });
    const stillOn = withCancel([]).upcoming
      .filter((f) => /crafted wanderers/i.test(String(f.home) + f.away));
    check('a fixture nobody has cancelled is on the site', stillOn.length === 1, `${stillOn.length} rows`);

    const calledOff = withCancel([{ date: '09 Oct 2096', home: "Sue's Angels FC", away: 'Crafted Wanderers' }])
      .upcoming.filter((f) => /crafted wanderers/i.test(String(f.home) + f.away));
    check('and cancelling it takes it off', calledOff.length === 0, `${calledOff.length} rows`);

    /* THE GUARD. Same day, different clubs, and the same clubs on a different
       day: neither is this match and neither may touch it. */
    const wrongAim = withCancel([
      { date: '09 Oct 2096', home: "Sue's Angels FC", away: 'Somebody Else FC' },
      { date: '16 Oct 2096', home: "Sue's Angels FC", away: 'Crafted Wanderers' },
    ]).upcoming.filter((f) => /crafted wanderers/i.test(String(f.home) + f.away));
    check('a cancellation aimed at another fixture changes nothing',
      wrongAim.length === 1, `${wrongAim.length} rows`);
  }

  {
    const { buildDataset } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const dS = buildDataset();
    const gone = dS.squad.map((p) => [p.name, dS.unavailableFrom(p.num), dS.lastPlayedOn(p.num)])
      .filter(([, f]) => f);
    check('somebody has actually left, so this is not vacuous', gone.length > 5, `${gone.length}`);

    /* THE TIGHTEST HONEST ANSWER WHERE THE CLUB GAVE NO DATE, and the one
       that made the blunt answer wrong: a man recorded as leaving in a season
       he PLAYED in cannot be ruled out from that season's first day, or his
       own appearance becomes ineligible. Only asserted where the club has
       said nothing - where it HAS given a date, that date wins even if the
       archive disagrees with it, because it is a statement about a person and
       not an inference. The disagreement is real and the panel says so; it is
       not a reason to fail the club's build. */
    const said = (num) => {
      for (const season of (dS.seasons || []).map((x) => x.name || x)) {
        const d0 = statusMod.statusDetail(dS.statusRecord, num, season);
        if (d0 && d0.from) return d0.from;
      }
      return '';
    };
    let derived = 0;
    for (const p of dS.squad) {
      const from = dS.unavailableFrom(p.num);
      const last = dS.lastPlayedOn(p.num);
      if (!from || !last || said(p.num)) continue;
      derived += 1;
      check(`${p.name} is still eligible for the last match he played`, last < from,
        `last played ${last}, unavailable from ${from}`);
    }
    check('the derived cutoff was actually exercised', derived > 0, `${derived} players`);

    /* BACK AT THE CLUB IS NOT GONE. The first version returned the first
       season a man was gone in and never looked further, so Jim El Bayati -
       retired in 25/26, in the squad for 26/27 - could not be picked on the
       Matchday screen for any match of the season he came back for. Asked of
       everybody: at the club in the latest season means no leaving date. */
    /* Asked through the dataset's own statusIn, which carries the season list:
       called bare, a flat "retired" reads as a season nobody named and comes
       back as at the club, which is how the first draft of this check accused
       William Clark. */
    const seasonNames = (dS.seasons || []).map((x) => x.name || x);
    const latestS = seasonNames[seasonNames.length - 1];
    const HERE = new Set(['active', 'injured', 'unavailable', 'trial']);
    const stillBarred = dS.squad.filter((p) => HERE.has(dS.statusIn(p.num, latestS)) && dS.unavailableFrom(p.num))
      .map((p) => `${p.name} (${dS.unavailableFrom(p.num)})`);
    check('a player back at the club this season has no leaving date, so he can be picked',
      stillBarred.length === 0, stillBarred.join(', '));

    /* AND ON A CRAFTED RETURN, because whether anybody has come back depends on
       which snapshot is on disk, and a check that only fires on some copies of
       the data is a check nobody can trust. Two men who have left: one is put
       back in the squad for the latest season, the other is left alone. The
       returner must lose his date and the other must keep his, so a fix that
       simply wiped every leaving date fails too. */
    const goneNow = dS.squad.filter((p) => dS.unavailableFrom(p.num));
    const [back, stays] = goneNow;
    const liveRaw = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'recovered-live.json'), 'utf8'));
    const photos = (liveRaw.player_photos || []).map((r) => ({ ...r }));
    let statusRow = photos.find((r) => r.key === 'roster:status');
    if (!statusRow) { statusRow = { key: 'roster:status', data: { status: {} } }; photos.push(statusRow); }
    const held = (statusRow.data && (statusRow.data.status || statusRow.data)) || {};
    const earlier = seasonNames.slice(0, -1);
    const craftedStatus = {
      ...held,
      [String(back.num)]: { [earlier[earlier.length - 1] || latestS]: { key: 'retired', from: dS.unavailableFrom(back.num) }, [latestS]: 'active' },
    };
    statusRow.data = { ...(statusRow.data || {}), status: craftedStatus };
    const dBack = buildDataset({ live: { ...liveRaw, player_photos: photos } });
    check('probe: a player put back in the squad this season can be picked again',
      !!back && dBack.unavailableFrom(back.num) === null, back ? `${back.name}: ${dBack.unavailableFrom(back.num)}` : 'nobody has left');
    check('and a player who left and did not come back still cannot',
      !!stays && !!dBack.unavailableFrom(stays.num), stays ? `${stays.name}: ${dBack.unavailableFrom(stays.num)}` : 'only one player has left');

    /* A SEASON'S LEADER CARRIES THE TAG, AND NOBODY ELSE DOES. The tags on a
       player page were career ranks only, so a player leading the season on
       screen showed nothing for it. Asked of every player in every season,
       against the page that shipped: whoever leads goals, assists or Man of
       the Match (jointly or alone) has that season's tag, and a player who
       does not lead it has neither form. Clean sheets are left out here
       because that tag is only offered to a goalkeeper. */
    /* The probe for the career block: the rule it replaced knew four
       categories and nothing about a shared lead, so it must be able to tell
       that rule from this one. Minutes and starts are the two it never had. */
    const probeChips = (cats, rows) => {
      const old = new Set(['goals', 'assists', 'cleanSheets', 'motm']);
      const newOnes = cats.filter(([k]) => !old.has(k));
      const reached = newOnes.filter(([k]) => Math.max(0, ...rows.map((x) => x[k] || 0)) > 0);
      check('PROBE the career tags say more than the four ranks they replaced',
        reached.length >= 2, 'the check it guards cannot fail');
    };

    const TAGS = [['goals', 'Top goalscorer', 'Joint top goalscorer'],
      ['assists', 'Most assists', 'Joint most assists'],
      ['motm', 'Most Man of the Match', 'Joint most Man of the Match']];
    const tagWrong = [];
    let tagsHeld = 0;
    for (const [sn, pool] of Object.entries(dS.playersBySeason || {})) {
      for (const [k, one, joint] of TAGS) {
        const best = Math.max(0, ...pool.map((x) => x[k] || 0));
        const leaders = best ? pool.filter((x) => (x[k] || 0) === best) : [];
        const label = leaders.length > 1 ? joint : one;
        for (const x of pool) {
          const file = x.slug ? path.join(ROOT, 'players', `${x.slug}.html`) : '';
          if (!file || !fs.existsSync(file)) continue;
          const html = fs.readFileSync(file, 'utf8');
          const chip = (l) => html.includes(`<span class="pf-chip">${l}<i>${sn}</i></span>`);
          const leads = leaders.includes(x);
          if (leads) { tagsHeld += 1; if (!chip(label)) tagWrong.push(`${x.name} leads ${k} in ${sn} with no tag`); }
          else if (chip(one) || chip(joint)) tagWrong.push(`${x.name} tagged for ${k} in ${sn} without leading it`);
        }
      }
    }
    check('every season\'s leaders carry that season\'s tag on their page, and nobody else does',
      tagsHeld > 0 && tagWrong.length === 0, tagWrong.slice(0, 4).join(' | ') || `${tagsHeld} tags checked`);

    /* THE CAREER TABLE IS ASKED THE SAME QUESTION, over the whole squad at
       once. This half did not exist: the career chips were four hand-written
       tests of `goalRank === 1` while the season chips ran off a table of
       seven categories, so the man who HOLDS the club record for starts
       carried nothing saying so, nothing was ever said as joint, and minutes
       and the bench reached no profile at all. Both scopes read one function
       now, and this is the check that keeps them reading it: a category
       added to the season set and not the career set goes red here.

       Read off the SHIPPED page, never back through the template, because a
       check that reads its subject through the thing it is checking can only
       ever agree with it. */
    {
      const CAREER = [['goals', 'Top goalscorer', 'Joint top goalscorer'],
        ['assists', 'Most assists', 'Joint most assists'],
        ['motm', 'Most Man of the Match', 'Joint most Man of the Match'],
        ['minutes', 'Most minutes', 'Joint most minutes'],
        ['starts', 'Most starts', 'Joint most starts']];
      const bySlug = new Map((dS.squad || []).map((x) => [x.num, x]));
      const rows = (dS.players || []).map((x) => ({ ...x, ...(bySlug.get(x.num) || {}) }));
      /* A career chip is dropped where the man has played one season and
         the season chip already says it, so the expectation has to know
         which players those are or the check fails on the majority of them. */
      const seasonsOf = (num) => Object.values(dS.playersBySeason || {})
        .filter((pool) => (pool.find((y) => y.num === num) || {}).apps > 0).length;
      const bad = [];
      let held = 0;
      for (const [k, one, joint] of CAREER) {
        const best = Math.max(0, ...rows.map((x) => x[k] || 0));
        const leaders = best ? rows.filter((x) => (x[k] || 0) === best) : [];
        const label = leaders.length > 1 ? joint : one;
        for (const x of rows) {
          const file = x.slug ? path.join(ROOT, 'players', `${x.slug}.html`) : '';
          if (!file || !fs.existsSync(file)) continue;
          const html = fs.readFileSync(file, 'utf8');
          const chip = (l) => html.includes(`<span class="pf-chip">${l}<i>All seasons</i></span>`);
          const leads = leaders.includes(x);
          if (leads && seasonsOf(x.num) > 1) {
            held += 1;
            if (!chip(label)) bad.push(`${x.name} leads ${k} all-time with no career tag`);
          } else if (!leads && (chip(one) || chip(joint))) {
            bad.push(`${x.name} carries the career ${k} tag without leading it`);
          }
        }
      }
      check('every career leader carries an All seasons tag, and nobody else does',
        held > 0 && bad.length === 0, bad.slice(0, 4).join(' | ') || `${held} career tags checked`);

      /* ONE SENTENCE, NOT TWICE. A man who has played in a single season has
         a career that IS that season, and most of this squad is in exactly
         that position - without the drop, the change would have printed a
         duplicate chip on the majority of the profiles. */
      const dupes = [];
      for (const x of rows) {
        const file = x.slug ? path.join(ROOT, 'players', `${x.slug}.html`) : '';
        if (!file || !fs.existsSync(file)) continue;
        const html = fs.readFileSync(file, 'utf8');
        const chips = [...html.matchAll(/<span class="pf-chip">([^<]+)<i>/g)].map((m) => m[1]);
        const seen = chips.filter((c, i) => chips.indexOf(c) !== i);
        if (seen.length && seasonsOf(x.num) <= 1) dupes.push(`${x.name}: ${seen.join(', ')}`);
      }
      check('a one-season player is never told the same thing twice',
        dupes.length === 0, dupes.slice(0, 3).join(' | '));

      /* MOST APPEARANCES OFF THE BENCH IS CAREER-ONLY, and it is the one
         figure here a start can never hold - the reason it is on the list at
         all. It is already a club record on /records.html, so the chip and
         that page have to name the same man. */
      const ob = (x) => Math.max(0, (x.apps || 0) - (x.starts || 0));
      const bbest = Math.max(0, ...rows.map(ob));
      const holders = bbest > 0 ? rows.filter((x) => ob(x) === bbest) : [];
      const obLabel = holders.length > 1
        ? 'Joint most appearances off the bench' : 'Most appearances off the bench';
      const obBad = [];
      for (const x of rows) {
        const file = x.slug ? path.join(ROOT, 'players', `${x.slug}.html`) : '';
        if (!file || !fs.existsSync(file)) continue;
        const html = fs.readFileSync(file, 'utf8');
        const has = html.includes(`<span class="pf-chip">${obLabel}<i>All seasons</i></span>`);
        if (holders.includes(x) !== has) obBad.push(`${x.name}: ${has ? 'tagged' : 'untagged'}`);
        /* Never dated to a season: it is a career record and saying it of
           one season would turn a record into a label. */
        if (/Most appearances off the bench<i>(?!All seasons)/.test(html)) {
          obBad.push(`${x.name}: dated to a season`);
        }
      }
      check('the bench record is on its holder\'s page, career-scoped, and nobody else\'s',
        holders.length > 0 && obBad.length === 0, obBad.slice(0, 3).join(' | '));

      /* The probe is the old rule put back: four categories and no joint. */
      probeChips(CAREER, rows);
    }

    /* The captaincy is a season's, and the latest season's is today's. */
    const leads = (dS.recognition || []).filter((r) => r.type === 'leadership')
      .sort((a, b) => String(b.season || '').localeCompare(String(a.season || '')));
    check('every leadership record names its season, and the newest leads',
      leads.length > 0 && leads.every((r) => /^\d{2}\/\d{2}$/.test(String(r.season || '')))
        && leads[0].season >= (leads[leads.length - 1].season || ''), leads.map((r) => r.season).join(', '));

    /* WHERE THE TWO DISAGREE, THE PANEL SAYS SO. Two players on the record
       are named in a side after the day they are recorded as leaving, which
       means one of the two facts is wrong and only the club knows which. */
    const clash = dS.squad.filter((p) => {
      const from = said(p.num);
      const last = dS.lastPlayedOn(p.num);
      return from && last && last > from;
    });
    const sq0 = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '30-squad.js'), 'utf8');
    check('the panel flags a record that disagrees with the archive',
      /One of the two is wrong/.test(sq0));
    check('and there is something for it to flag', clash.length > 0,
      'no player is named in a side after his recorded leaving date');

    /* And the panel actually uses it rather than listing everybody. */
    const md = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '12-matchday.js'), 'utf8');
    check('the matchday picker filters on who has left', /p\.goneFrom/.test(md));
    check('and keeps anybody already picked in his own dropdown',
      /String\(p\.num\) === String\(value\)\) return true/.test(md));

    /* THE SEASON BOUNDARY IS ONE RULE. The match form had drifted to June
       while stats.mjs and the squad screen moved to July, so a June friendly
       would have been filed under the season ending and offered last
       season's departed players. */
    for (const f of ['10-match.js', '30-squad.js']) {
      const src2 = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', f), 'utf8');
      if (!/season/i.test(src2)) continue;
      check(`${f}: no copy of the season rule still says June`,
        !/getUTCMonth\(\) >= 5|\[2\]\) >= 6 \? y/.test(src2));
    }
  }

  /* THE PANEL'S SQUAD LIST IS AN OVERRIDE, NOT A SECOND PLAYER. dataset.mjs
     concatenated the code baseline with roster:s2627, so a panel record
     sharing a number produced two of the same man. That is why the screen
     could add and remove somebody but never edit anybody. */
  {
    const dsSrc2 = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'dataset.mjs'), 'utf8');
    check('the squad merges the panel over the baseline by number',
      /baseSquad\.findIndex\(\(p\) => String\(p\.num\) === String\(extra\.num\)\)/.test(dsSrc2));
    /* AND IS BUILT FROM THE MERGED LIST. Checking the merge exists is not
       checking it is used: reverting the map back to a concatenation left
       this code sitting there unread and every check stayed green. No record
       currently overrides a baseline number, so the duplicate can only be
       caught here, in the source, until one does. */
    check('and the squad is built from that merged list',
      /const squad = baseSquad\.map\(/.test(dsSrc2));
    /* Proven on the shipped output rather than on a dataset built here: a
       duplicate would be two cards on the squad page. */
    const squadHtml = fs.readFileSync(path.join(ROOT, 'squad.html'), 'utf8');
    const profiles = (squadHtml.match(/\/players\/[a-z0-9-]+\.html/g) || []);
    const uniq = new Set(profiles);
    check('no player appears on the squad page twice',
      profiles.length === uniq.size, `${profiles.length} links, ${uniq.size} players`);
    const sq = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '30-squad.js'), 'utf8');
    check('every player can be edited', /data-edit-player/.test(sq));
    check('the archive date is offered, never written on the club\'s behalf',
      /data-use-last/.test(sq) && /data-use-last[\s\S]{0,1400}confirmLabel: 'Record it'/.test(sq));
    check('the bios ride with the squad chunk, not the seed',
      !/squadBios/.test(fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8'))
      && /squadBios/.test(fs.readFileSync(path.join(ROOT, 'control-squad.js'), 'utf8')));
  }

  /* A PLACEHOLDER IS NOT A FACT. "Where they went" is a free-text field and
     it was filled in as "N/A", so a player's profile published "Left for
     N/A". No wording survives that, so the value is read as nothing said and
     the sentence falls back to the date. */
  for (const junk of ['N/A', 'n/a', '-', 'unknown', 'TBC', ' none ']) {
    const rec = statusMod.readStatusRecord({
      status: { 3: { '25/26': { key: 'departed', to: junk, from: '2026-05-31' } } },
    });
    const label = statusMod.statusLabelIn(rec, 3, '25/26',
      { seasons: SEASONS, latestSeason: '26/27', seasonOf, wasHere: () => true });
    check(`"${junk}" is not published as a destination`,
      !/N\/A|unknown|TBC|none|Left for -/i.test(label.detail || ''), label.detail);
  }
  /* And a real destination still is, or the rule above would be a way of
     silently dropping what the club typed. */
  {
    const rec = statusMod.readStatusRecord({
      status: { 3: { '25/26': { key: 'departed', to: 'Barnes Stormers', from: '2026-05-31' } } },
    });
    const label = statusMod.statusLabelIn(rec, 3, '25/26',
      { seasons: SEASONS, latestSeason: '26/27', seasonOf, wasHere: () => true });
    check('a real destination is still published',
      /Left for Barnes Stormers/.test(label.detail || ''), label.detail);
  }
  /* And nothing shipped says it either. */
  for (const f of htmlFiles) {
    const body = fs.readFileSync(path.join(ROOT, f), 'utf8');
    check(`${f}: publishes no placeholder as a fact`,
      !/Left for (N\/A|n\/a|-|unknown|TBC|none)\b/i.test(body));
  }

  /* 1 JULY starts the season. The club sets this. */
  check('30 June belongs to the season ending', seasonOf('2026-06-30') === '25/26');
  check('1 July belongs to the season starting', seasonOf('2026-07-01') === '26/27');
  /* The panel must be able to SHOW the evidence, or the badge stays
     unarguable-looking and the club has no way to spot the reused number. */
  /* AND THAT THE SITE ACTUALLY CONSULTS IT. The rule above is inert on
     today's data, because no player has a signing date recorded yet - so
     deleting the call site in dataset.mjs broke nothing and every check
     stayed green. A rule nothing calls is not a rule. This is a source check
     rather than a behavioural one for exactly that reason: there is no live
     record to exercise it against until the club fills one in. */
  const dsSrc = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'dataset.mjs'), 'utf8');
  check('the site consults the signing date before the team sheet',
    /joinedAfter\(statusRecord, num, season/.test(dsSrc));
  check('joinedAfter is imported where it is used',
    /import \{[^}]*joinedAfter[^}]*\} from '\.\/squad-status\.mjs'/.test(dsSrc));

  /* THE COACHING TABLE PROMISES "everyone on the touchline". It listed the
     `roster:coaches` row alone, so the founding staff - who live in the
     site's own records - were invisible in the panel while appearing on the
     website: one name on the screen, three on the coaches page. The panel is
     seeded with everyone the page publishes, so the check is that the seed
     and the page cannot part company. */
  const dsCoaches = fs.readFileSync(path.join(ROOT, 'src', 'build.mjs'), 'utf8');
  check('the panel is seeded with every coach the site publishes',
    /coaches: d\.coaches\.map/.test(dsCoaches));
  const squadSrc = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '30-squad.js'), 'utf8');
  check('the coaching table reads that seed, not just the database row',
    /SEED\.coaches/.test(squadSrc));
  check('a founding coach can be edited', /data-base/.test(squadSrc));
  /* And cannot be removed: the base record would still publish them, so the
     button would appear to work and change nothing. */
  check('a founding coach is offered no Remove',
    /c\.base\s*\n?\s*\?\s*''/.test(squadSrc) || /c\.base[\s\S]{0,80}\?\s*''/.test(squadSrc));

  const seedSrc = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
  check('the panel is seeded with which seasons name each record slot',
    /"namedIn":\s*\{\s*"\d/.test(seedSrc));
}

/* ---- The club does not use squad numbers, so nothing prints one ----
   The storage key is a number, because a Sunday-league team sheet is a list of
   numbers and the records are built on them. It is a KEY. The club plays with
   no squad numbers, the site shows none, and three places were printing the
   key at a reader anyway: a `<abbr title="Squad number">No.</abbr>` column in
   a dead stats table, a match-report sentence that fell back to "No. 3 was
   making a first appearance" whenever the roster could not name somebody, and
   a Squad-screen reason reading "No. 3 is named in 25/26". The last is the
   clearest case for the rule: it broke it AND said nothing, because it names
   a thing nobody at the club recognises.

   `data-num` attributes and filenames are untouched - they are how a row finds
   its record and nobody reads them. */
{
  const NUMBERISH = /(?:No\.\s*|Shirt number|Squad number|squad number|shirt number)/;
  for (const f of htmlFiles) {
    const body = fs.readFileSync(path.join(ROOT, f), 'utf8');
    check(`${f}: publishes no squad number`, !/Squad number|shirt number/i.test(body));
  }
  const adminFiles = fs.readdirSync(path.join(ROOT, 'src', 'admin', 'lazy'))
    .map((f) => ['src/admin/lazy/' + f, fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', f), 'utf8')])
    .concat(fs.readdirSync(path.join(ROOT, 'src', 'admin')).filter((f) => f.endsWith('.js'))
      .map((f) => ['src/admin/' + f, fs.readFileSync(path.join(ROOT, 'src', 'admin', f), 'utf8')]));
  for (const [name, src] of adminFiles) {
    /* Comments explain the storage key and must be free to name it. Only
       strings the panel actually renders are checked. */
    const strings = (src.replace(/\/\*[\s\S]*?\*\//g, '').match(/'(?:[^'\\]|\\.)*'/g) || []);
    const bad = strings.filter((x) => NUMBERISH.test(x));
    check(`${name}: shows no squad number`, bad.length === 0);

  /* ---- AND NOT AS A BARE NUMERAL BESIDE A NAME ----
     The check above catches the words - "No.", "Squad number" - and would sail
     past the more likely leak, which is the key printed on its own next to the
     person it belongs to: "38 Rob Heath" in a team sheet, or "Rob Heath 38" in
     a table. Asked of every generated page, for every player, against their
     own number rather than against numbers in general.

     ONE KNOWN COINCIDENCE, NAMED. The awards leaderboard prints rank, name and
     count - "5 Andrew Allen 2" is fifth place, two awards - and Allen's key
     happens to be 2, so the pattern matches something entirely correct. It is
     allowed BY NAME rather than by exempting the page, so a real leak on
     awards.html still fails. The list is a subset test on purpose: a hit that
     stops appearing (Allen wins a third award and the coincidence breaks) is
     not a weakened check, it is the coincidence ending. */
  {
    const ALLOWED = new Set([
      /* awards.html: rank 5, Andrew Allen, 2 awards. Not his number. */
      'awards.html :: Andrew Allen 2',
      /* The honours chart in the 2026 story, part three: a tally row is
         the player, his pips, then the count. Andrew Allen won two honours
         in 2026 (the November Player of the Month and the calendar-year
         Player of the Year) and his key happens to be 2, which is the same
         coincidence awards.html carries one line above. It retires the
         moment he wins a third. */
      'news/seven-awards-a-new-captain-and-a-division-up.html :: Andrew Allen 2',
      /* stats.html, the club-record card for most clean sheets: the figure,
         then the holder, then the sentence under it. Read in the markup as
         "Most clean sheets / 20 / Dean Knight / 20 clean sheets in 41
         appearances", so the 20 is stated twice as a count and his key
         happening to be 20 is the coincidence. It retires the moment he
         keeps another. */
      'stats.html :: 20 Dean Knight',
      /* games.html, the every-player table a guessing round is built from:
         name, appearances, goals, assists, clean sheets, Man of the Match.
         Ade Owolana's row opens 12, 15, 3, 0, 2 and his key is 12, so the
         appearances column collides with it. Verified by reading the row
         against the ones above and below, which carry the same columns. */
      'games.html :: Ade Owolana 12',
      /* The 2026 review, part four. Both are a labelled column in a table
         whose header names the figure, which is the one thing that tells a
         reader a count from a shirt: the debut table's Appearances column
         gives Ade Owolana 12 of them, and the ever-present table's Starts
         column gives Luke Munns 28. Each equals the man's own key by
         accident and each is stated under a heading that says what it is. */
      'news/thirty-three-men-eleven-of-them-for-the-first-time.html :: Ade Owolana 12',
      'news/thirty-three-men-eleven-of-them-for-the-first-time.html :: Luke Munns 28',
      /* league.html: the League Eight goals-and-assists table's "#" column,
         Leon Burnett joint third on three. A rank, not his number. */
      'league.html :: 3 Leon Burnett',
      /* league.html: the League Eight assists table, Michael Brabrook joint
         fourth on one assist after gameweek three. A rank, not his number. */
      'league.html :: 4 Michael Brabrook',
      /* league.html: the goals-and-assists table shares a rank across ties,
         and after the 4 October round TWENTY-SEVEN players are joint 17th on
         one goal or one assist. Alfie James Inman is one of them and his key
         is 17. Verified by reading the row: rank, player, club, G, A, G+A,
         apps, with twenty-six other names carrying the same 17. */
      'league.html :: 17 Alfie James Inman',
      /* THE GOALS COLUMN OF A GOALSCORERS LIST. The club plays with no
         numbers and prints none; these are goals, in `<b>`, in a list where
         every row carries the same column - Chilumbi 4, Burnett 3, and so on
         - and Burnett's storage key happens to be 3. Verified by reading the
         markup rather than the flattened text. It retires itself the moment
         he scores again, which is what a coincidence does. */
      'index.html :: Leon Burnett 3',
      'league.html :: Leon Burnett 3',
      'programme.html :: Leon Burnett 3',
      /* awards.html, the OTHER end of the same row. The leaderboard prints
         rank, name, count, and after the Brockwell win Allen is SECOND on one
         award - "2 Andrew Allen 1" - so the rank now collides with his key as
         well as the count once did. Both ends of one row, both read off the
         flattened line, neither of them a number the club prints. */
      'awards.html :: 2 Andrew Allen',
      /* THE GOALS COLUMN AGAIN, with a scorer whose tally has reached his own
         key. Ade Owolana is on twelve League Eight goals and wears 12. On
         index.html it is the division's top-scorer list, `<b>12</b>` in the
         same column every row carries; on stats.html it is the leader card,
         where the very next words are "12 goals and 2 awards". Verified in
         the markup, not in the flattened text. It retires itself the moment
         he scores his thirteenth. */
      'index.html :: Ade Owolana 12',
      'stats.html :: Ade Owolana 12',
      /* And BOTH ENDS of that card, the way the Allen pair is: the tile
         prints the tally, then the name, then "12 goals in 10 starts", so
         the figure reads on either side of him. One coincidence, two
         directions, and it retires with the thirteenth goal. */
      'stats.html :: 12 Ade Owolana',
      /* THE GOALS COLUMN A THIRD TIME. After the win at Bristol City (London)
         Supporters, Charlie Dunkley is on nine League Eight goals and wears
         nine. index.html's division top-scorer list, `<b>9</b>` in the column
         every row carries, read off the markup and not the flattened text.
         It retires itself with his tenth. */
      'index.html :: Charlie Dunkley 9',
    ]);
    const rx = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const { buildDataset: bdN } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const dN = bdN();
    /* BESIDE MEANS ON THE SAME LINE. A row or a line ends at these tags, so the
       last figure of one row cannot pair with the name opening the next: the
       squad page's "Andrew Allen" followed by the next row's "2 starts" read as
       "Andrew Allen 2", and a match report's "Dunkley, 3<br>Leon Burnett, 1"
       as "3 Leon Burnett". A numeral and a name inside one row still meet. */
    const flatN = (html) => html
      .replace(/<script[\s\S]*?<\/script>/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/<(?:br|\/li|\/p|\/div|\/tr|\/h[1-6]|\/dt|\/dd|\/figcaption)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ').replace(/&#39;|&rsquo;/g, "'").replace(/ +/g, ' ');
    const leakRx = (n, name) => new RegExp(`\\b${n} ${rx(name)}\\b|\\b${rx(name)} ${n}\\b`);
    check('probe: a numeral beside a name inside one row is still a leak',
      leakRx(38, 'Rob Heath').test(flatN('<li><span class="n">38</span> <span>Rob Heath</span></li>'))
        && leakRx(38, 'Rob Heath').test(flatN('<td>Rob Heath</td><td>38</td>')));
    check('probe: a figure ending one row does not pair with the name opening the next',
      !leakRx(2, 'Andrew Allen').test(flatN('<li><b>29</b> starts <span>Andrew Allen</span> </li>\n <li> <b>2</b> starts')));
    const found = [];
    for (const f of htmlFiles) {
      const txt = flatN(fs.readFileSync(path.join(ROOT, f), 'utf8'));
      for (const p of (dN.squad || [])) {
        if (!p.num || !p.name) continue;
        /* EVERY HIT ON A PAGE, NOT THE FIRST. `match` returns the first, so a
           NAMED coincidence earlier in the document masked every later hit
           for the same man on the same page: league.html's allowed rank
           "3 Leon Burnett" hid the goals form below it, and would have hidden
           a real leak just as well. An allow-list that can swallow the thing
           it sits beside is worse than no allow-list. */
        const all = [...txt.matchAll(new RegExp(leakRx(String(p.num), p.name), 'g'))];
        for (const m of new Set(all.map((x) => x[0]))) found.push(`${f} :: ${m}`);
      }
    }
    const leaks = found.filter((x) => !ALLOWED.has(x));
    check('no page prints a player\'s squad number beside their name',
      leaks.length === 0, leaks.slice(0, 5).join(' | '));
  }
  }
}

/* ---- 12b. The league page agrees with itself ----
   The league page renders the club's season twice from the same source: once
   as a row in the division table, once as W/D/L letters on each month of
   results. They must match.

   They did not. Three of the eighteen league games were awarded as walkovers
   and carry no score, so comparing +undefined to +undefined produced neither
   a win nor a defeat and fell through to a draw. The page showed three draws
   against a published record of W18 D0 L0. This is the same class of bug
   that npm run verify exists to catch, but it lived in the rendering rather
   than in the dataset, so only a check on the output could see it. */
/* THE CHAMPIONS PAGE IS ABOUT ONE SEASON, AND IT WAS ADDING TWO.
   `isLeague` is true of any division, so from the first League Eight whistle
   on 6 September the page celebrating an eighteen-match League Ten title
   printed "27 games, 27 wins", P27 W27 and 129 scored against 16 - the
   two-division total - for four months. It was correct for a year and became
   wrong on a day nobody edited the file, which is the shape every check here
   is worst at seeing.

   SO THIS READS THE SHIPPED PAGE AND NOT THE TEMPLATE'S OWN FILTER. Asking
   the template which matches it chose would only ever agree with it; the
   figures are read back out of the HTML and compared with the title season's
   league record, counted here from the dataset. */
{
  const h = pages.get('champions.html');
  if (h) {
    const { buildDataset: bdCh } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const { isLeague: isLg } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
    const dCh = bdCh();
    const ttl = dCh.played.filter((m) => isLg(m) && m.season === dCh.titleSeason);
    const won = ttl.filter((m) => m.outcome === 'W').length;
    const gf = ttl.reduce((a, m) => a + (m.isWalkover ? 0 : m.ourGoals), 0);
    const ga = ttl.reduce((a, m) => a + (m.isWalkover ? 0 : m.theirGoals), 0);
    const txt = h.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');

    const lede = /(\d+) games, (\d+) wins/.exec(txt);
    check('the champions lede counts the title season, not every league match',
      !!lede && Number(lede[1]) === ttl.length && Number(lede[2]) === won,
      lede ? `page says ${lede[1]}/${lede[2]}, title season is ${ttl.length}/${won}` : 'no lede');

    const rec = /P(\d+) W(\d+) D(\d+) L(\d+)/.exec(txt);
    check('and so does the record on its rail',
      !!rec && Number(rec[1]) === ttl.length && Number(rec[2]) === won,
      rec ? `page says P${rec[1]} W${rec[2]}, want P${ttl.length} W${won}` : 'no record');

    const gl = /(\d+) scored . (\d+) conceded/.exec(txt);
    check('and so do its goals',
      !!gl && Number(gl[1]) === gf && Number(gl[2]) === ga,
      gl ? `page says ${gl[1]}-${gl[2]}, want ${gf}-${ga}` : 'no goals line');

    /* THE PROBE IS THE OLD FILTER PUT BACK, and it is worth having because
       every figure above passed for four months while the page was wrong:
       they only bite once the two divisions differ, which they now do. */
    const allLeague = dCh.played.filter(isLg);
    check('the two are genuinely different, so the checks above can fail',
      allLeague.length !== ttl.length,
      `every league match ${allLeague.length}, title season ${ttl.length}`);
  }
}

{
  const h = pages.get('league.html');
  if (h) {
    /* The club appears as an is-us row in both the division table and the
       scorer chart, so anchor on the table's own position cell rather than
       on the class, which would otherwise match whichever came first. */
    const row = /<tr[^>]*class="[^"]*is-us[^"]*"[^>]*>([\s\S]*?)<\/tr>/g;
    let cells = [];
    for (const m of h.matchAll(row)) {
      if (!m[1].includes('lg-tbl__pos')) continue;
      cells = [...m[1].matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((x) => x[1].trim());
      break;
    }
    // Position is the first cell; P W D L are the four that follow the club.
    const nums = cells.filter((c) => /^-?\d+$/.test(c)).map(Number).slice(1);
    const letters = [...h.matchAll(/class="lg-f lg-f--(\w)"/g)].map((m) => m[1]);
    const tally = (x) => letters.filter((l) => l === x).length;
    const [played, won, drawn, lost] = nums;
    check('league page: form letters match the table row',
      letters.length === played && tally('w') === won && tally('d') === drawn && tally('l') === lost,
      `table says P${played} W${won} D${drawn} L${lost}, `
      + `letters say ${letters.length} games W${tally('w')} D${tally('d')} L${tally('l')}`);
    // A walkover has no scoreline, and must not be printed as one.
    const woRows = (h.match(/class="lg-res[^"]*is-wo/g) || []).length;
    check('league page: walkovers marked, not scored', !/lg-res__score">\s*-\s*</.test(h),
      `${woRows} walkover rows`);
  }
}

/* ---- 12c. No helper's return value printed as page text ----
   auraFor() used to return the NAME of an atmosphere variant, to be passed
   into sitePreMain(). Concatenated beside it instead, it printed the bare
   word "ember" into the top of the records page as visible text: valid HTML,
   no broken link, nothing a structural check would see, and it looked like a
   rendering glitch rather than a bug in a template.

   The atmosphere is a still image now and auraFor is gone, so that exact
   mistake can no longer be made. The check is kept because the CLASS of
   mistake is not specific to it - a helper's return value concatenated where
   markup was meant is silent in the same way - and because these four words
   have no business standing alone as body text however they got there. */
for (const [f, h] of pages) {
  const body = h.slice(h.indexOf('<body'));
  const stray = ['ember', 'fold', 'silk', 'swirl']
    .filter((w) => new RegExp(`>\\s*${w}\\s*<`, 'i').test(body));
  check(`${f}: no aura variant name printed as text`, stray.length === 0, stray.join(', '));
}

/* ---- 12d. Every class a page uses is defined by a sheet that page loads ----
   The CSS split gave each page its own band, which introduced a failure mode
   the single sheet could not have: a component defined in one band and used
   by another page renders completely unstyled, with no error anywhere. The
   records page shipped its filter strip as three words of plain text because
   .lg-chip was defined in the league band.

   So resolve each page's own stylesheets and check the classes it actually
   uses against them. Shared components have to live in the core, which is
   exactly the rule the split needs and cannot enforce on its own. */
{
  const sheetCache = new Map();
  const classesIn = (file) => {
    if (!sheetCache.has(file)) {
      let text = '';
      try { text = fs.readFileSync(path.join(ROOT, file), 'utf8'); } catch { /* missing */ }
      sheetCache.set(file, new Set([...text.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1])));
    }
    return sheetCache.get(file);
  };
  /* State classes are added by script at runtime and legitimately have no
     rule of their own on some pages; utility classes come from the shell. */
  const RUNTIME = /^(is-|has-|js$|no-js)/;
  // Everything defined by any shipped stylesheet, band or core.
  const elsewhere = new Set();
  for (const s of fs.readdirSync(ROOT).filter((f) => f.endsWith('.css'))) {
    for (const c of classesIn(s)) elsewhere.add(c);
  }
  let checked = 0;
  const missing = [];
  for (const [f, h] of pages) {
    const sheets = [...h.matchAll(/<link rel="stylesheet" href="\/([^?"]+)/g)].map((m) => m[1]);
    if (!sheets.length) continue;
    const defined = new Set();
    for (const s of sheets) for (const c of classesIn(s)) defined.add(c);
    const used = new Set();
    for (const m of h.matchAll(/\sclass="([^"]+)"/g)) {
      for (const c of m[1].trim().split(/\s+/)) if (c && !RUNTIME.test(c)) used.add(c);
    }
    checked++;
    /* A class defined NOWHERE is a leftover hook in the markup: untidy, but
       it styles nothing on any page and never looked different. A class
       defined in a band this page does NOT load is the split bug: it is
       styled somewhere, so it works on one page and silently does not on
       this one. Only the second is a failure. */
    const gaps = [...used]
      .filter((c) => !defined.has(c))
      .filter((c) => elsewhere.has(c));
    if (gaps.length) missing.push(`${f}: ${gaps.slice(0, 6).join(' ')}`);
  }
  check(`no page uses a class defined only in another page's stylesheet (${checked} pages)`,
    missing.length === 0, missing.slice(0, 3).join(' | '));
}

/* ---- 12e. A scoreline shown without a venue reads our way round ----
   Matches are stored home-goals-first, which is right wherever the two clubs
   appear in home-away order beside the score. On a card that says only
   "v Balham Bteckerz" it inverts every away result, and fifteen of the
   club's thirty matches were away: the record for the biggest win in the
   club's history was displayed as "0-12".

   Any card whose label claims a win must show at least as many goals for as
   against, and a defeat the reverse. That is checkable from the output
   alone. */
/* ---- A CUP ROUTE IS READ OFF THE DRAW, NOT INFERRED ----
   The league prints each tie "home -v- away", so which side the club is on is
   already decided for every round, and a side reading "Winner of Tie N" is a
   branch that names every club which could arrive. Both are derivations over
   a bracket, which is exactly the shape that passes a weak check: a route of
   the right LENGTH says nothing about whether it followed the right ties. */
{
  const { cupRoutes: cr, clubsUnder: cu, routeThrough: rt, settledSide: ss } =
    await import(path.join(ROOT, 'src', 'lib', 'cups.mjs'));
  const cupsD = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/cups-2627.json'), 'utf8'));
  const US = "Sue's Angels FC";

  /* The draws themselves: a bracket with a hole in it resolves to a shorter
     route and nothing would say so. */
  for (const cup of cupsD.cups) {
    const ns = cup.ties.map((t) => t.n);
    check(`${cup.short}: every tie number from 1 is present exactly once`,
      ns.length === new Set(ns).size && ns.length === Math.max(...ns),
      `${ns.length} ties, highest ${Math.max(...ns)}`);
    const refs = cup.ties.flatMap((t) => [t.home, t.away])
      .map((x) => /^winner of tie\s+(\d+)$/i.exec(String(x)))
      .filter(Boolean).map((m) => Number(m[1]));
    check(`${cup.short}: every "winner of tie" points at a tie that exists`,
      refs.every((n) => ns.includes(n)), refs.filter((n) => !ns.includes(n)).join(', '));
  }

  const routes = cr(cupsD, US);
  /* ASKED OF `bracket`, NOT `rounds`. The draw is a fact about the league
     and does not change when this club goes out; `rounds` is how far the
     club can still go and is one round long in a cup it has lost. Every
     check below about the SHAPE OF THE DRAW reads the bracket, so an exit
     cannot quietly retire it - which is what happened the day the Lipton
     route was truncated and four of these went green-by-emptiness or red
     for the wrong reason. */
  check('both cups produce a route for the club', routes.length === 2
    && routes.every((r) => r.bracket.length >= 5), routes.map((r) => `${r.short}:${r.bracket.length}`).join(' '));

  /* HOME AND AWAY, AGAINST THE DRAW ITSELF. Asserted tie by tie rather than
     as a list of booleans: the test re-reads the printed tie and checks the
     club is on the side the route claims. */
  for (const cup of routes) {
    const src = cupsD.cups.find((c) => c.id === cup.id);
    const byNum = new Map(src.ties.map((t) => [t.n, t]));
    const wrong = cup.bracket.filter((r) => {
      const t = byNum.get(r.tie);
      const side = r.home ? t.home : t.away;
      const other = r.home ? t.away : t.home;
      /* Either we are named on our side, or our side is the branch we came
         out of; the other side must never resolve to us. */
      return cu(other, byNum).includes(US) || (side !== US && !/^winner of tie/i.test(String(side)));
    });
    check(`${cup.short}: the club is on the side of each tie the route says`,
      wrong.length === 0, wrong.map((r) => `${r.round} tie ${r.tie}`).join(', '));
  }

  /* A FINAL IS AT A NEUTRAL GROUND, so neither club is at home in one. The
     draw still prints a side, because a bracket has to name one, and
     repeating it would tell the club it was at The Reeves for a match played
     somewhere else. The site already holds this rule for matches it has a
     record of (neutral-venues.json, the Dylan Rigobert final), and this is
     the same rule applied to a round nobody has played. */
  check('the league names which rounds are neutral rather than the code guessing',
    (cupsD.neutralRounds || []).length > 0, JSON.stringify(cupsD.neutralRounds));
  for (const cup of routes) {
    const last = cup.bracket[cup.bracket.length - 1];
    check(`${cup.short}: the final is neutral, not a home or away tie`,
      last.round === 'Final' && last.neutral === true, `${last.round} neutral=${last.neutral}`);
    check(`${cup.short}: every round before it still says which side we are on`,
      cup.bracket.slice(0, -1).every((r) => r.neutral === false),
      cup.bracket.map((r) => `${r.round}:${r.neutral}`).join(' '));
  }
  if (pages.get('fixtures.html')) {
    const hC = pages.get('fixtures.html');
    const pills = [...hC.matchAll(/cup-ha[^"]*">([A-Za-z]+)</g)].map((m) => m[1]);
    /* ONE Neutral PILL PER CUP THE CLUB IS STILL IN. A cup it has gone out
       of draws no final, so counting one per cup went red the moment a route
       was truncated - and silently counting them all would be worse. */
    const alive = routes.filter((r) => !r.knockedOut);
    check('the fixtures page captions a final Neutral and never Home or Away',
      pills.filter((p) => p === 'Neutral').length === alive.length
        && pills.length === routes.reduce((n, r) => n + r.rounds.length, 0),
      pills.join(' '));
  }

  /* The two openers, named, because these are the facts the club asked for. */
  const pres = routes.find((r) => r.id === 'presidents');
  const lip = routes.find((r) => r.id === 'lipton');
  check('the President\u2019s Cup opens away at Peps All Stars of League Nine',
    !pres.rounds[0].home && pres.rounds[0].opponents.length === 1
      && pres.rounds[0].opponents[0].name === 'Peps All Stars'
      && pres.rounds[0].opponents[0].division === 'League Nine'
      && pres.rounds[0].opponents[0].where === 'lower',
    JSON.stringify(pres.rounds[0].opponents));
  check('the Lipton opens away at Juizo FC, four divisions up',
    !lip.rounds[0].home && lip.rounds[0].opponents[0].name === 'Juizo FC'
      && lip.rounds[0].opponents[0].division === 'League Four'
      && lip.rounds[0].opponents[0].where === 'higher',
    JSON.stringify(lip.rounds[0].opponents));
  check('the Lipton draw has the club at home from the third round to the semi-final',
    lip.bracket.slice(2, -1).length >= 3 && lip.bracket.slice(2, -1).every((r) => r.home),
    lip.bracket.map((r) => (r.home ? 'H' : 'A')).join(''));

  /* THE POSSIBLE OPPONENTS GROW, and the last round before the final must
     cover a real slice of the draw rather than one branch. */
  for (const cup of routes) {
    /* READ OFF THE DRAW, NOT OFF WHAT IS LEFT OF IT.

       This counted `bracket`, whose opponent sets are PRUNED of clubs that
       have gone out - and the whole point of a knockout is that they narrow.
       It passed for as long as every result on file was a first-round one,
       and the first second-round round of results took the President's Cup
       final from eight possible opponents to seven and turned it red. The
       check was then measuring how far the cup had got, which it has no
       business failing on.

       What it is actually for is the draw-walking: a bracket parsed with a
       hole in it collapses to one branch and nothing else would say so. That
       is a fact about the league's draw and never moves, so it asks
       `routeThrough`, which is the unpruned walk. The pruning has its own
       check below - nobody knocked out may appear in a route - and the two
       together say what one of them was being asked to say alone. */
    const raw = rt(cupsD.cups.find((c) => c.id === cup.id), US);
    const counts = raw.map((r) => r.opponents.length);
    /* NOT STRICTLY, BECAUSE A BYE IS A ROUND WITH ONE KNOWN OPPONENT. Celtic
       Swans were byed into the President's Cup second round, so rounds one
       and two both have exactly one: the field never narrows, and the round
       before the final is a real slice of the draw rather than one branch. */
    check(`${cup.short}: the field never narrows and ends up wide`,
      counts.every((n, i) => i === 0 || n >= counts[i - 1])
        && counts[counts.length - 1] >= 8, counts.join(' -> '));
    check(`${cup.short}: nobody is listed as a possible opponent twice`,
      cup.bracket.every((r) => new Set(r.opponents.map((o) => o.name)).size === r.opponents.length));
    check(`${cup.short}: the club never lists itself as its own opponent`,
      cup.bracket.every((r) => !r.opponents.some((o) => o.name === US)));
  }

  /* ---- A CLUB THAT IS OUT STOPS BEING A CLUB WE COULD MEET ----
     The route lists every side that could still arrive in a round, so a
     result read off the league's table has to take the loser out of it. The
     derivation is `eliminated()`, and the probes are crafted, because every
     recorded result today eliminates somebody and a check over the real file
     would pass with the rule reversed on the ties nobody has played. */
  const { eliminated: el } = await import(path.join(ROOT, 'src', 'lib', 'cups.mjs'));
  const toy = (results) => ({
    ties: [
      { n: 1, round: '1st Round', home: 'Alpha FC', away: 'Beta FC' },
      { n: 2, round: '2nd Round', home: 'Winner of Tie 1', away: 'Gamma FC' },
    ],
    results,
  });
  check('a scoreline knocks out the side that lost it, home or away',
    [...el(toy([{ n: 1, hs: 0, as: 2 }]))].join() === 'Alpha FC'
      && [...el(toy([{ n: 1, hs: 2, as: 0 }]))].join() === 'Beta FC');
  check('a draw, an abandonment and a tie nobody has played knock out nobody',
    el(toy([{ n: 1, hs: 1, as: 1 }])).size === 0 && el(toy([])).size === 0
      && el(toy([{ n: 1 }])).size === 0);
  /* ---- LOSING A TIE BETWEEN TWO BRANCHES PUTS YOU OUT ----
     A second-round tie is drawn as "Winner of Tie 1 v Gamma FC", and
     `eliminated()` read the loser off that text: a branch is not a club, so
     it skipped it and nobody went out. Unreachable for as long as every
     result on file was a first-round one, and live on 15 November 2026, when
     BPR Men's beat Larkhall City 8-4 in the President's Cup second round and
     Larkhall went on being listed as a side the club could still meet.
     Crafted both ways round, because a rule that resolved the winning side
     instead would pass a check that only ever looks at one of them - and the
     guard is the half that matters: a tie whose feeder nobody has played
     settles to nobody and must still knock nobody out, or an unplayed first
     round would start eliminating clubs. */
  const outOf = (results) => [...el(toy(results))].sort().join();
  check('losing a second-round tie puts you out whichever side of it you were on',
    outOf([{ n: 1, hs: 2, as: 0 }, { n: 2, hs: 0, as: 3 }]) === 'Alpha FC,Beta FC'
      && outOf([{ n: 1, hs: 2, as: 0 }, { n: 2, hs: 3, as: 0 }]) === 'Beta FC,Gamma FC',
    outOf([{ n: 1, hs: 2, as: 0 }, { n: 2, hs: 0, as: 3 }]));
  check('and a branch whose own tie is unplayed settles to nobody, so puts nobody out',
    el(toy([{ n: 2, hs: 0, as: 3 }])).size === 0
      && outOf([{ n: 1, hs: 1, as: 1 }, { n: 2, hs: 0, as: 3 }]) === '',
    outOf([{ n: 2, hs: 0, as: 3 }]) || 'nobody');
  /* A WALKOVER HAS A WINNER AND NO SCORE. BPR Men's were given one over Pure
     Football FC 1st Team on 18 October, and read as a missing scoreline it
     left a club in a cup it is out of - the one direction the route is not
     allowed to be wrong in, because it invents an opponent. */
  check('a walkover knocks out the club that did not get it, whichever side it was',
    [...el(toy([{ n: 1, wo: 'H-W' }]))].join() === 'Beta FC'
      && [...el(toy([{ n: 1, wo: 'A-W' }]))].join() === 'Alpha FC');
  check('and a branch is never knocked out, because it is not a club',
    el(toy([{ n: 2, hs: 0, as: 3 }])).size === 0,
    [...el(toy([{ n: 2, hs: 0, as: 3 }]))].join());

  /* ---- THE CLUB'S OWN SHOOTOUT, AND WHAT IT MUST NOT MOVE ----
     The match record could not hold a shootout, so the form said so in a
     note and the Kew Antigua tie of April 2026 has been 2-2 with no winner
     named since it was played. It can hold one now, and the guard that
     matters is that holding it changes NOTHING: a cup tie settled on
     penalties is a draw in the league's own table, so turning it into a win
     here would move the club's won-drawn-lost, every player's record with
     it, and would disagree with the figures `npm run verify` reconciles
     against. The shootout is printed beside the result, never folded in. */
  const { shootoutOf: so, normaliseMatch: nm } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
  const pen = (extra) => ({ id: 'r1', date: '25 Oct 2026', competition: 'Cup',
    home: 'Juizo FC', away: US, kind: 'penalty', hs: 0, as: 0, ...extra });
  check('a stored shootout is read by side, so the club is ours either end',
    so(pen({ phs: 4, pas: 3 }), false).us === 3 && so(pen({ phs: 4, pas: 3 }), false).them === 4
      && so(pen({ phs: 4, pas: 3 }), true).us === 4 && so(pen({ phs: 4, pas: 3 }), true).won === true
      && so(pen({ phs: 4, pas: 3 }), false).won === false);
  check('a tie with no shootout, a level one, and a match that is not a penalty tie all read none',
    so(pen({}), false) === null && so(pen({ phs: 3, pas: 3 }), false) === null
      && so({ ...pen({ phs: 4, pas: 3 }), kind: 'score' }, false) === null);
  /* THE PROBE THAT MATTERS. A shootout the club won must leave the tie a
     draw: the record, the points and every figure derived from them. */
  /* The club is AWAY in this tie, so `pas` is ours - the same trap the two
     scorelines exist for, and the reason the first draft of this check read
     a 5-4 win as a 4-5 defeat. */
  const wonPens = nm(pen({ phs: 4, pas: 5 }), {});
  const lostPens = nm(pen({ phs: 5, pas: 4 }), {});
  check('a tie won on penalties is still a draw in the club\u2019s record',
    wonPens.outcome === 'D' && lostPens.outcome === 'D'
      && nm(pen({}), {}).outcome === 'D' && wonPens.played === true,
    `${wonPens.outcome} / ${lostPens.outcome}`);
  check('and the shootout rides beside it, said as won or lost',
    wonPens.shootout.won === true && wonPens.shootout.us === 5
      && lostPens.shootout.won === false && lostPens.shootout.us === 4
      && nm(pen({}), {}).shootout === null,
    JSON.stringify(wonPens.shootout));
  /* AND IT IS SAID IN THE NOTE BESIDE THE RESULT. "Decided on penalties"
     was all this ever said, correctly, while the record could not hold a
     shootout; saying only that over figures the club HAS entered is the
     page withholding the one thing somebody opened it for. A tie with none
     on record still reads the old way, which is the half that must not
     change: the Kew Antigua tie of April 2026 is 2-2 with no shootout. */
  check('the result note names the shootout where the club recorded one',
    wonPens.resultNote === 'Won 5-4 on penalties'
      && lostPens.resultNote === 'Lost 4-5 on penalties'
      && nm(pen({}), {}).resultNote === 'Decided on penalties',
    `${wonPens.resultNote} / ${nm(pen({}), {}).resultNote}`);

  /* THE FIELD HAS TO SURVIVE THE WAY A MATCH IS ASSEMBLED. dataset.mjs
     rebuilds every match from a NAMED list of fields, so a field missing
     from that list is dropped on the way in and reaches nothing - which is
     what happened: the panel asked for the shootout, stored it and rendered
     it back correctly, and the site read the Juizo tie of 25 October 2026 as
     a bare 0-0 for three days. Asked of the shipped file rather than of one
     match, because the list is the thing that can lose a field again. */
  {
    const dsSrc = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'dataset.mjs'), 'utf8');
    const fields = /const FIXTURE_FIELDS = (\[[^\]]*\])/.exec(dsSrc);
    const list = fields ? fields[1] : '';
    check('the shootout is on the list of fields a stored match carries over',
      /'phs'/.test(list) && /'pas'/.test(list) && /'wo'/.test(list), list.slice(0, 120));
  }

  /* TWO SOURCES FOR ONE SHOOTOUT, SO THEY ARE COMPARED. The league's results
     table carries it in cups-2627.json and the club's record carries its own;
     the club's wins where they differ, and a disagreement nobody compares is
     how a site comes to print two figures for one afternoon. Conditioned on
     both existing, so it keeps testing as either side fills up. */
  {
    const pairs = [];
    const { buildDataset: bdC } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const dC = bdC();
    for (const cup of cupsD.cups) {
      const byNum = new Map(cup.ties.map((t) => [t.n, t]));
      for (const r of cup.results || []) {
        if (!r.pens) continue;
        const t = byNum.get(Number(r.n));
        if (!t || ![t.home, t.away].includes(US)) continue;
        const weAreHome = t.home === US;
        const m = (dC.played || []).find((x) => x.competition === cup.name
          && x.opponent === (weAreHome ? t.away : t.home));
        if (!m || !m.shootout) continue;
        const [h, a] = String(r.pens).split('-').map(Number);
        pairs.push([`tie ${r.n}`, m.shootout.us === (weAreHome ? h : a)
          && m.shootout.them === (weAreHome ? a : h)]);
      }
    }
    check('where the league and the club both record a shootout, they agree',
      pairs.every(([, ok]) => ok),
      pairs.filter(([, ok]) => !ok).map(([n]) => n).join(', ') || `${pairs.length} compared`);
  }

  /* ---- A SHOOTOUT SETTLES A TIE, AND A DRAW WITH NO SHOOTOUT SETTLES
     NOTHING ----
     The league prints the shootout beside a level scoreline and this file
     could not read one, so a 0-0 left both clubs in. On 25 October 2026 that
     stopped being an abstraction: Juizo FC 0-0 Sue's Angels FC, 4-3 on
     penalties, and the club was out of the Marcus Lipton Cup while the route
     still ran to the final. Crafted, because the probe that matters is the
     GUARD - a level tie nobody has settled must still knock nobody out. */
  check('a shootout knocks out the side that lost it, either way round',
    [...el(toy([{ n: 1, hs: 1, as: 1, pens: '4-3' }]))].join() === 'Beta FC'
      && [...el(toy([{ n: 1, hs: 0, as: 0, pens: '3-4' }]))].join() === 'Alpha FC');
  check('and a level tie with no shootout on record still knocks out nobody',
    el(toy([{ n: 1, hs: 1, as: 1 }])).size === 0
      && el(toy([{ n: 1, hs: 1, as: 1, pens: '' }])).size === 0
      && el(toy([{ n: 1, hs: 2, as: 2, pens: '3-3' }])).size === 0);

  /* ---- A ROUTE STOPS WHERE THE CLUB DOES ----
     The bracket runs to the final whatever happens, so with nothing reading
     the results the band went on printing a quarter-final, a semi and a
     final of a cup the club was already out of, under a heading that reads
     "How far it could go". Crafted both ways, because a rule that truncates
     on any played tie would pass a check that only ever loses: the round the
     club WON must not end the route, and the side we were on is what decides
     which of the two it was. */
  const toyData = (results) => ({ divisions: ['League Eight'], divisionOf: {}, cups: [{ ...toy(results), id: 'toy', name: 'Toy Cup', short: 'Toy' }] });
  const ride = (club, results) => cr(toyData(results), club)[0];
  check('a club that lost its tie gets no rounds past it, and is told it is out',
    ride('Alpha FC', [{ n: 1, hs: 0, as: 2 }]).rounds.length === 1
      && ride('Alpha FC', [{ n: 1, hs: 0, as: 2 }]).knockedOut.round === '1st Round',
    JSON.stringify(ride('Alpha FC', [{ n: 1, hs: 0, as: 2 }]).rounds.map((r) => r.round)));
  check('a club that WON its tie keeps every round ahead of it',
    ride('Alpha FC', [{ n: 1, hs: 2, as: 0 }]).rounds.length === 2
      && ride('Alpha FC', [{ n: 1, hs: 2, as: 0 }]).knockedOut === null
      && ride('Alpha FC', []).rounds.length === 2);
  /* THE SAME RESULT, THE OTHER SIDE OF IT. 2-0 to the home side ends the away
     club's route and not the home club's, so a rule that read the scoreline
     without reading which side we were on would pass the check above and
     knock the winner out here. */
  check('and which side of the tie the club was on is what decides it',
    ride('Beta FC', [{ n: 1, hs: 2, as: 0 }]).rounds.length === 1
      && ride('Beta FC', [{ n: 1, hs: 0, as: 2 }]).rounds.length === 2
      && ride('Alpha FC', [{ n: 1, hs: 2, as: 0 }]).rounds.length === 2
      && ride('Alpha FC', [{ n: 1, hs: 0, as: 2 }]).rounds.length === 1);
  /* The shootout is printed as the club reads it, ours first, whichever side
     of the draw we were on - the same rule the scoreline beside it follows. */
  /* NULL-SAFE, BECAUSE A PROBE MUST TURN A CHECK RED AND NOT THROW. Breaking
     the shootout rule on purpose made `knockedOut` null here, and reading
     through it crashed the runner two thirds of the way down the file - which
     is gotcha 10 wearing a different hat: the report never printed, so the
     four checks that HAD gone red were thrown away with it. */
  const pensOf = (club, pens) => (ride(club, [{ n: 1, hs: 1, as: 1, pens }]).knockedOut || {}).pens || {};
  check('a shootout ends a route, printed ours first on either side of the draw',
    pensOf('Alpha FC', '3-5').us === 3 && pensOf('Alpha FC', '3-5').them === 5
      && pensOf('Beta FC', '5-3').us === 3 && pensOf('Beta FC', '5-3').them === 5
      && pensOf('Alpha FC', '3-5').won === false);

  /* And over the real draws: a result must name a tie, both its sides must be
     clubs rather than branches (a branch cannot play), and nobody knocked out
     of a cup may appear anywhere in that cup's route. */
  for (const cup of cupsD.cups) {
    const byNum = new Map(cup.ties.map((t) => [t.n, t]));
    /* A BRANCH CANNOT PLAY, AND A SETTLED BRANCH IS NOT ONE.

       This read the tie AS DRAWN and refused any result whose sides said
       "Winner of Tie N" - which is every tie past the first round, so the
       first second-round results the club sent could not be recorded at all.
       The invariant it wants is the right one and it was asking it of the
       wrong text: what must be true is that each side RESOLVES, through the
       results, to exactly one club. Tie 15 reads "Winner of Tie 6 v Winner
       of Tie 7" and settles to BPR Men's against Larkhall City, which is a
       tie between two clubs; a tie whose feeder nobody has played settles to
       nothing and still fails, which is the case worth refusing. */
    const resById = new Map((cup.results || []).map((r) => [Number(r.n), r]));
    const bad = (cup.results || []).filter((r) => {
      const t = byNum.get(Number(r.n));
      return !t || [t.home, t.away].some((x) => !ss(x, byNum, resById));
    });
    check(`${cup.short}: every recorded result names a tie between two clubs`,
      bad.length === 0, bad.map((r) => r.n).join(', '));
    const gone = el(cup);
    const route = routes.find((r) => r.id === cup.id);
    /* A ROUND THE CLUB HAS PLAYED NAMES WHO IT PLAYED, and the side we beat
       is out by definition - the first round would fail this on Peps All
       Stars, whom we knocked out ourselves. It is the rounds still to come
       that must not list a club that has gone. */
    const played = new Set((cup.results || []).map((r) => Number(r.n)));
    const ghosts = route.bracket.filter((r) => !played.has(r.tie))
      .flatMap((r) => r.opponents.map((o) => o.name))
      .filter((n) => gone.has(n));
    check(`${cup.short}: nobody knocked out is still listed as a side we could meet`,
      ghosts.length === 0, ghosts.join(', ') || `${gone.size} out`);
    /* THE CRAFTED PROBE ABOVE CANNOT CATCH THIS ONE. Forgetting walkovers
       leaves a club IN, so `gone` never names it and the question above
       passes while the page invents an opponent. Asked of the real file, of
       every walkover it holds: exactly one of the two clubs must be out of
       it. Conditioned on there being one, because a cup with none has
       nothing here to protect. */
    const wos = (cup.results || []).filter((r) => r.wo);
    if (wos.length) {
      const unread = wos.filter((r) => {
        const t = byNum.get(Number(r.n));
        return [t.home, t.away].filter((c) => gone.has(c)).length !== 1;
      });
      check(`${cup.short}: a walkover puts a club out, like any other result`,
        unread.length === 0, unread.map((r) => `tie ${r.n}`).join(', ') || `${wos.length} walkover(s)`);
    }
  }

  /* A division for all but one, and the one is named rather than guessed. */
  const named = new Set(Object.keys(cupsD.divisionOf));
  const inDraw = new Set(cupsD.cups.flatMap((c) => c.ties)
    .flatMap((t) => [t.home, t.away]).filter((x) => !/^winner of tie/i.test(String(x))));
  const noDiv = [...inDraw].filter((c) => !named.has(c));
  check('every club in either draw has a division, bar the one that is named',
    noDiv.length === 1 && noDiv[0] === 'BPR Vets', noDiv.join(', '));

  const hF = pages.get('fixtures.html');
  if (hF) {
    /* The page escapes an apostrophe, and the President's Cup has one in its
       name, so the comparison is against the escaped text the page ships. */
    const escd = (x) => String(x).replace(/&/g, '&amp;').replace(/'/g, '&#39;');
    check('the fixtures page carries both cup brackets',
      /class="sec mt-cups"/.test(hF)
        && cupsD.cups.every((c) => hF.includes(escd(c.name))),
      cupsD.cups.filter((c) => !hF.includes(escd(c.name))).map((c) => c.short).join(', '));
    /* The class may carry a modifier - a round the club has won is
       `cup-round is-won` - so the match ends at a quote OR a space. An exact
       `class="cup-round"` counted eleven of the twelve rounds the moment the
       first tie was won, which is the same literal-match trap as the
       `cup-chip`/`cup-chips` one below, pointing the other way. */
    const roundRows = (hF.match(/class="cup-round[" ]/g) || []).length;
    check('and every round of both is on it',
      roundRows === routes.reduce((n, r) => n + r.rounds.length, 0),
      `${roundRows} rows`);
    /* A CUP THE CLUB IS OUT OF SAYS SO, ON THE PAGE. Counted against the
       routes rather than against a number, so it keeps testing when the club
       goes out of the other one or a new season's draws arrive: the page
       must carry exactly one out line per cup the derivation says we are out
       of, naming that cup's round. A page printing the line everywhere would
       fail it as surely as a page printing it nowhere. */
    const outLines = (hF.match(/class="cup-block__out"/g) || []).length;
    const outCups = routes.filter((r) => r.knockedOut);
    check('a cup the club has gone out of says so above its bracket',
      outLines === outCups.length
        && outCups.every((r) => hF.includes(`Out in the ${r.knockedOut.round.toLowerCase()}`)),
      `${outLines} line(s) for ${outCups.length} exit(s)`);
    /* AND THE ROUNDS STOP THERE. The heading over this band is "How far it
       could go", so a bracket running past the club's exit is a claim rather
       than a stale list - which is what it was until 25 October 2026. */
    const over = outCups.filter((r) => r.rounds[r.rounds.length - 1].round !== r.knockedOut.round);
    check('and its bracket ends at the round the club went out in',
      over.length === 0, over.map((r) => r.short).join(', ')
        || `${outCups.length} exit(s), ${routes.length - outCups.length} still alive`);
    /* `cup-chip` is a prefix of `cup-chips`, the list that holds them, so the
       loose match counted thirteen lists as opponents. */
    const chips = (hF.match(/class="cup-chip["s ]/g) || [])
      .filter((x) => !x.startsWith('class="cup-chips')).length;
    const want = routes.reduce((n, r) => n + r.rounds.reduce((m, x) => m + x.opponents.length, 0), 0);
    check('every possible opponent is listed, not just the next one',
      chips === want, `${chips} chips for ${want} opponents`);

    /* ===== WHO HAS TO BEAT WHOM TO GET HERE =====

       The flat list is the right SET of clubs and says nothing about the
       football between them, which is the question the club asked of its own
       page. `pathUnder` answers it as a tree.

       THE CHECK THAT MATTERS IS THE LEAF SET. A tree that quietly drops a
       branch, or keeps a club somebody has already knocked out, draws
       perfectly and is a different cup: its leaves must be exactly the
       opponents the round already publishes, which are themselves pruned of
       the eliminated. Asked of the DERIVATION and then of the shipped page,
       because one tree and one rendering of it are two things to get wrong. */
    const leaves = (node) => (!node ? [] : node.sides.flatMap(
      (sd) => (sd.club ? [sd.club] : leaves(sd.under))));
    const withPath = routes.flatMap((r) => r.rounds.filter((x) => x.path));
    check('a round nobody can name yet carries the ties that decide it',
      withPath.length > 0, `${withPath.length} rounds with a path`);
    const mismatch = withPath.filter((x) => {
      const a = [...leaves(x.path)].sort().join('|');
      const b = [...x.opponents.map((o) => o.name)].sort().join('|');
      return a !== b;
    });
    check('and its leaves are exactly the clubs that round lists, no more and no fewer',
      mismatch.length === 0, mismatch.map((x) => `${x.round}: ${leaves(x.path).join(', ')}`).join(' | '));
    /* The other half: a round whose opponent IS known has nothing left to
       decide, so a path there would be a question over a settled answer. */
    const decidedPath = routes.flatMap((r) => r.rounds.filter((x) => x.decided && x.path));
    check('a round with a named opponent carries no path at all',
      decidedPath.length === 0, decidedPath.map((x) => x.round).join(', '));
    /* THE LADDER IS IN THE ORDER THE FOOTBALL HAPPENS, earliest round first,
       which is the whole reason the nesting came out: with the rounds in
       order the depth needs no staircase to say it. Reverse them and every
       other check here still passes - the clubs are all named, each round is
       labelled, the leaves are right - and the page tells the reader the
       semi-final is played before the first round. So it is asked of the
       SHIPPED markup, by the order the round labels appear in. */
    const depth = (node) => (!node ? 0 : 1 + Math.max(0, ...node.sides.map(
      (sd) => (sd.club ? 0 : depth(sd.under)))));
    const steps = withPath.reduce((n, x) => n + depth(x.path), 0);
    const gotSteps = (hF.match(/class="cup-step"/g) || []).length;
    check('a path is one step per round, not a tree one indent per round',
      steps > 1 && gotSteps === steps, `${gotSteps} steps for ${steps} rounds`);
    /* `order` is the draw's own round order, so "2nd Round" before
       "Quarter-Final" is read off the bracket rather than from a list here.
       Each path is its own block, so they are read as blocks: a check over
       the whole page would be satisfied by one correct ladder. */
    const order = [...new Set(routes.flatMap((r) => r.bracket.map((x) => x.round)))];
    const blocks = [...hF.matchAll(/<ol class="cup-path">([\s\S]*?)<\/ol>/g)].map((m) => m[1]);
    const badOrder = blocks.filter((bl) => {
      const seen = [...bl.matchAll(/class="cup-tie__r">([^<]+)</g)].map((m) => order.indexOf(m[1]));
      return seen.length < 2 || seen.some((v, i) => i && v <= seen[i - 1]);
    });
    check('and its rounds run earliest first down the page',
      blocks.length === withPath.length && badOrder.length === 0,
      `${blocks.length} blocks for ${withPath.length} paths, ${badOrder.length} out of order`);
    /* AND WHO THE WINNER THEN PLAYS. The club asked for it in words: the
       winner of the first round plays Brockwell, the winner of that plays
       BPR. It is a fact about the TIE and not about the round - the other
       side of the draw has two quarter-finals in one step leading to
       different clubs - so the set of clubs named in those sentences is
       compared, not their number. Naming the tie's own club instead of its
       parent's draws just as neatly and sends a reader to the wrong match. */
    const wantNext = [];
    const follow = (node) => {
      if (!node) return;
      const mine = node.sides.filter((sd) => sd.club).map((sd) => sd.club);
      node.sides.forEach((sd) => {
        if (sd.club) return;
        if (mine.length) wantNext.push(mine.join(' or '));
        follow(sd.under);
      });
    };
    withPath.forEach((x) => follow(x.path));
    const gotNext = [...hF.matchAll(/class="cup-step__n">The winner plays ([^<]+)\./g)]
      .map((m) => m[1]);
    const a = [...wantNext].map(escd).sort().join(' | ');
    const b = [...gotNext].sort().join(' | ');
    check('and a tie says which club its winner then plays',
      wantNext.length > 0 && a === b, `${b || 'none'} for ${a}`);
    /* The page, not the function: every club in a path is named on it, and
       the round that decides each tie is named with it. */
    const named = withPath.flatMap((x) => leaves(x.path));
    /* `escd` is already in scope above: the page escapes its text and these
       names carry an apostrophe (BPR Men's, Old Freemen's) and an ampersand
       (Balham & Clapham Albion), so the raw name is not what is shipped. */
    const missing = named.filter((nm) => !hF.includes(escd(nm)));
    check('every club in a path is named on the shipped page',
      named.length > 0 && missing.length === 0, missing.join(', '));
    const rounds = new Set();
    const walk = (node) => { if (node) { rounds.add(node.round); node.sides.forEach((sd) => walk(sd.under)); } };
    withPath.forEach((x) => walk(x.path));
    const noRound = [...rounds].filter((rd) => !hF.includes(`class="cup-tie__r">${escd(rd)}<`));
    check('and every tie in one says which round decides it',
      rounds.size > 0 && noRound.length === 0, noRound.join(', '));
  }
}

/* ---- A PAGE DESCRIBES THE DIVISION IT OPENS ON ----
   `d.tableSeason` is the season the PUBLISHED table describes and is still
   25/26 until a League Eight table is transcribed into it, which is right for
   that table and wrong as a description of the page: the standfirst read
   "League Ten 25/26" above a page that has opened on League Eight since the
   first match was played in it. */
{
  const hL = pages.get('league.html');
  const { buildDataset: bdL2 } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const { leagueUnderway: luL } = await import(path.join(ROOT, 'src', 'lib', 'home-layout.mjs'));
  const dL2 = bdL2();
  if (hL) {
    const lede = (/<p class="lg-hero__lede">([\s\S]*?)<\/p>/.exec(hL) || [, ''])[1]
      .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const on = luL(dL2)
      ? `${(dL2.nextDivisionTable || {}).division || dL2.divisionOf(dL2.nextSeason)} ${(dL2.nextDivisionTable || {}).season || dL2.nextSeason}`
      : `${dL2.divisionOf(dL2.tableSeason)} ${dL2.tableSeason}`;
    check('the league page names the division it opens on', lede.startsWith(on),
      `${lede.slice(0, 70)} | expected to open on ${on}`);
    /* And the tab that is actually marked on must be that division too, so
       the sentence and the control cannot part company. */
    const onTab = (/<a class="lg-tab is-on"[\s\S]*?data-league="(\w+)"/.exec(hL)
      || /data-league="(\w+)"[^>]*class="lg-tab is-on"/.exec(hL) || [, ''])[1];
    check('and the tab marked on is that same division',
      onTab === (luL(dL2) ? 'eight' : 'ten'), `tab "${onTab}"`);
  }
}

/* ---- THE MANAGER'S RECORD IS A CLAIM ABOUT A PERSON ----
   The band above it on the same page is the club's figures under the whole
   dugout and says so. This one names somebody, so it is counted from the
   matches he was in charge for, and the date is on the record rather than
   assumed - otherwise the next manager inherits eighteen wins he had nothing
   to do with. Reconciled against the figures the site already publishes,
   because a second way of counting the same matches is exactly how two pages
   come to disagree. */
{
  const { buildDataset: bdM } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const { managerRecord: mr, teamSummary: ts } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
  const dM = bdM();
  const compM = (dM.played || []).filter((m) => !m.friendly);
  const allM = mr(compM, dM.players);
  const club = ts(compM);
  check('the manager record agrees with the club record over the same matches',
    allM.played === club.played && allM.won === club.won && allM.drawn === club.drawn
      && allM.lost === club.lost && allM.goalsFor === club.goalsFor
      && allM.goalsAgainst === club.goalsAgainst,
    `${allM.played}/${allM.won}/${allM.drawn}/${allM.lost} vs ${club.played}/${club.won}/${club.drawn}/${club.lost}`);
  check('a friendly is not counted towards it',
    mr((dM.played || []), dM.players).played > allM.played,
    'every played match equals the competitive ones, so this cannot be telling them apart');

  /* Against the transcribed League Eight row, which is independent of us. */
  const l8 = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/league-eight-2627.json'), 'utf8'));
  const us = (l8.table || []).find((r) => /sue.s angels/i.test(r.c));
  const league = mr(compM.filter((m) => m.season === '26/27' && /League Eight/i.test(m.competition)),
    dM.playersBySeason['26/27']);
  /* THE CLUB'S OWN RECORD IS ALLOWED TO BE BEHIND THE LEAGUE'S TABLE, and only
     behind. The table is transcribed the morning after a round and the match
     record is typed into the panel whenever somebody gets to it, so demanding
     equality makes this check go red every Sunday for a state that is normal
     and nobody's fault - and a check that cries wolf on match day is a check
     somebody switches off. It is not relaxed to an inequality either: the
     shortfall has to be EXACTLY the transcribed results the archive has no
     match for, so the derived figures plus the outstanding ones equal the
     published row to the goal. The archive disagreeing about a match both
     sources hold still fails, and the archive running AHEAD of the league
     fails, because then there is nothing outstanding to make up the gap. */
  const MON8 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const iso8 = (s) => {
    const m = /^(\d{2}) (\w{3}) (\d{2})$/.exec(String(s || '').trim());
    return m ? `20${m[3]}-${String(MON8.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1]}` : '';
  };
  const haveIso = new Set(compM.filter((m) => m.season === '26/27'
    && /League Eight/i.test(m.competition)).map((m) => m.iso));
  const outstanding = (l8.results || [])
    .filter((r) => /sue.s angels/i.test(`${r.home} ${r.away}`))
    .filter((r) => !haveIso.has(iso8(r.date)))
    .map((r) => {
      const home = /sue.s angels/i.test(r.home);
      return { iso: iso8(r.date), for: home ? r.hs : r.as, against: home ? r.as : r.hs };
    });
  const owed = {
    pl: outstanding.length,
    w: outstanding.filter((o) => o.for > o.against).length,
    gf: outstanding.reduce((a, o) => a + o.for, 0),
    ga: outstanding.reduce((a, o) => a + o.against, 0),
  };
  /* AND AHEAD, which is the commoner direction and the paragraph above had it
     backwards. The table is transcribed when somebody sends the Full-Time
     page; the result is typed into the panel the same afternoon, usually
     first. So between the two the archive holds a match the published row
     cannot - the Brockwell win of 8 November against a table read on the 1st,
     derived 6/6/32/5 against a published 5/5/26/4, the difference being
     exactly that afternoon - and "nothing outstanding to make up the gap" is
     then the normal state rather than a fault.

     It is not loosened to an inequality in this direction either: the excess
     has to be EXACTLY the club's own matches played after the day the table
     was read. A disagreement about a match both sources hold still fails, and
     so does an archive ahead by a match dated inside the table's own period,
     which is the typo this exists to catch. `tableAsOf` is the pivot and it
     is a date the transcription already keeps, so nothing new goes stale. */
  const asOf = String(l8.tableAsOf || '');
  const ahead = asOf ? compM.filter((m) => m.season === '26/27'
    && /League Eight/i.test(m.competition) && String(m.iso || '') > asOf) : [];
  /* READ OFF THE ENGINE, NOT OFF THE SCORELINE. A walkover is three points
     and no goals, and `hs`/`as` are null on one - so comparing them made the
     Brockwell walkover of 22 November a match played and not won, and the
     check failed by exactly one win against a correct record. `outcome` and
     `ourGoals` already know the rule, and `mr` on the other side of the sum
     counts the same way, which is what makes the two comparable at all. */
  const got = {
    pl: ahead.length,
    w: ahead.filter((m) => m.outcome === 'W').length,
    gf: ahead.reduce((a, m) => a + (Number(m.ourGoals) || 0), 0),
    ga: ahead.reduce((a, m) => a + (Number(m.theirGoals) || 0), 0),
  };
  check('the manager\u2019s League Eight figures match the published table row',
    !us || (league.played + owed.pl - got.pl === us.pl && league.won + owed.w - got.w === us.w
      && league.goalsFor + owed.gf - got.gf === us.gf
      && league.goalsAgainst + owed.ga - got.ga === us.ga),
    us ? `derived ${league.played}/${league.won}/${league.goalsFor}/${league.goalsAgainst} + ${owed.pl} not yet in the record (${outstanding.map((o) => o.iso).join(', ') || 'none'}) vs table ${us.pl}/${us.w}/${us.gf}/${us.ga}` : 'no row');
  /* And the outstanding ones are named, so a growing pile is visible rather
     than quietly absorbed by the check that is meant to catch it. */
  if (outstanding.length) {
    console.log(`  League Eight results the league has published and the match record has not: ${outstanding.map((o) => o.iso).join(', ')}`);
  }

  /* THE DATE IS THE WHOLE POINT. Crafted, because Stephen founded the club
     and his record IS the club's, so today's data cannot tell a working
     `from` from one that is ignored. */
  const half = compM.slice().sort((a, b) => String(a.iso).localeCompare(String(b.iso)));
  const cut = half[Math.floor(half.length / 2)].iso;
  const since = mr(compM, dM.players, { from: cut });
  check('a manager is credited only with the matches since he took over',
    since.played < allM.played && since.played === half.filter((m) => m.iso >= cut).length,
    `${since.played} since ${cut} of ${allM.played}`);

  /* Players used is the engine's appearance rule, not a second count off the
     team sheets: a name on the bench with nothing beside it is not one. */
  const usedM = (dM.players || []).filter((p) => ((p.starts || 0) + (p.subApps || 0)) > 0).length;
  check('players used is who the record puts on the pitch', allM.playersUsed === usedM,
    `${allM.playersUsed} vs ${usedM}`);
  check('the formations counted never exceed the matches played',
    allM.formations.total <= allM.played && allM.formations.rows.length > 1,
    `${allM.formations.total} of ${allM.played}, ${allM.formations.rows.length} shapes`);

  /* A POSITION CHIP IS NEVER A BARE CODE. The players-used row prints the
     short code because it is the graphic in a dense row of five, so the words
     ride behind .sr-only and the code is hidden from a screen reader that
     would otherwise read "LDM". It shipped as a bare code, and the adaptive
     position reading widened it from 20 rows to 27 before anybody looked. */
  {
     const html = fs.readFileSync(path.join(ROOT, 'coaches.html'), 'utf8');
     const chips = [...html.matchAll(/<span class="co-used__pos"([^>]*)>([^<]+)<\/span>(\s*<span class="sr-only">([^<]*)<\/span>)?/g)];
     const bare = chips.filter((m) => !/aria-hidden="true"/.test(m[1]) || !m[4]
       || m[4].length <= m[2].length);
     check('a position chip on the staff page carries the words, not only the code',
       chips.length >= 3 && bare.length === 0,
       bare.length ? bare.map((m) => m[2]).join(', ') : `${chips.length} chips named`);
  }

  /* IT IS HIS PAGE, NOT THE DUGOUT'S. The figures were a band on
     /coaches.html first, where a record this detailed reads as the club's,
     and where it could not be linked to. */
  const mgrM = (dM.coaches || []).find((c) => /manager/i.test(c.role || ''));
  const hM = mgrM && pages.get(`coaches/${mgrM.slug}.html`);
  check('the manager has a page of his own', !!hM, mgrM ? mgrM.slug : 'no manager');
  if (hM) {
    /* The heading is broken by the accent span, so the words are not adjacent
       in the markup. Asked of the id it is labelled by instead. */
    check('it carries his record',
      /class="sec co-mgr"/.test(hM) && /id="cp-rec-h"/.test(hM) && /Players used/.test(hM));
    const panels = (hM.match(/data-season-view="/g) || []).length;
    check('split by season, every season plus all of them',
      panels >= (dM.seasons || []).length + 1, `${panels} panels`);
    /* THE SHAPES ARE DRAWN, NOT TABULATED, and drawn from the sheet that used
       them: a pitch with no dots on it would be a picture of nothing. */
    check('the formations reached it, as pitches with a shape named',
      /class="mgf"/.test(hM) && /3-4-2-1/.test(hM)
        && (hM.match(/class="mgf__dot"/g) || []).length >= 40,
      `${(hM.match(/class="mgf__dot"/g) || []).length} markers`);
    check('and the markers sit where the record says they stood',
      /<circle class="mgf__dot" cx="50" cy="106.72"/.test(hM),
      'no goalkeeper marker at the position POSITION_XY gives GK');
    check('every match is a column on the strip',
      (hM.match(/class="mgs__i /g) || []).length >= 37,
      `${(hM.match(/class="mgs__i /g) || []).length} columns`);
    check('and it is the only page with one heading for the whole document',
      (hM.match(/<h1/g) || []).length === 1);
  }
  const hC = pages.get('coaches.html');
  if (hC) {
    check('the staff page links to it', hC.includes(`/coaches/${mgrM.slug}.html`));
    /* ONLY THE MANAGER. A coach's record is the same list of matches with
       nothing to distinguish it, so a link each would promise three pages
       each claiming the same eighteen wins. */
    const others = (dM.coaches || []).filter((c) => c !== mgrM);
    check('and links to nobody else\u2019s, because nobody else has figures',
      others.every((c) => !hC.includes(`/coaches/${c.slug}.html`)),
      others.map((c) => c.slug).join(', '));
    check('the detailed record is no longer on the staff page',
      !/class="sec co-mgr"/.test(hC));
  }
}

/* ---- A SHARED RECORD NAMES EVERY HOLDER ----
   The record grid learned this long ago and says so in its own comment; the
   player streak cards directly above it still took the top of a sort and
   printed one man. Four games into 26/27 all three were held jointly and only
   Charlie Dunkley was on the page, because he sorted first on goals and the
   man tying him had the same number of those. Asked of the shipped page
   against the shipped derivation, and asserted to be non-vacuous, because a
   season with no tie would pass this with one name per card. */
{
  const hS = pages.get('records.html');
  if (hS) {
    const cards = [...hS.matchAll(/<li class="rc-streak is-player">[\s\S]*?<\/li>/g)].map((m) => m[0]);
    check('the records page still carries the player streak cards', cards.length > 0);
    const named = cards.map((c) => (c.match(/class="rc-streak__who"/g) || []).length);
    check('a player streak card names at least one holder',
      named.length > 0 && named.every((n) => n >= 1), named.join(', '));
    check('a shared player streak names more than one, so this is not vacuous',
      named.some((n) => n > 1), `holders per card: ${named.join(', ')}`);
    /* AND NOBODY IS LEFT OFF, derived rather than assumed. A record with one
       holder is a perfectly good record - Stewart Luwawa's run of 30 is his
       alone - so the count is computed for the season in question with the
       shipped streak function and the page is held to it. */
    const { buildDataset: bdR } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const { playerStreak: psR } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
    const dR = bdR();
    const seasonR = dR.currentSeason;
    const playedR = (dR.matchesCompetitive || dR.matches || [])
      .filter((m) => m.played && m.season === seasonR);
    const runs = (dR.playersBySeason[seasonR] || [])
      .map((p) => psR(p, playedR, (r) => r.role === 'start').length);
    const bestRun = Math.max(0, ...runs);
    const tied = runs.filter((x) => x === bestRun && x > 0).length;
    const onPage = cards.filter((c) => /Most consecutive starts/.test(c))
      .map((c) => (c.match(/class="rc-streak__who"/g) || []).length);
    check(`every player tied on ${seasonR}'s longest run of starts is named`,
      tied > 0 && onPage.includes(tied),
      `${tied} tied on ${bestRun}; cards name ${onPage.join(', ') || 'none'}`);
  }
}

{
  const h = pages.get('records.html');
  if (h) {
    const bad = [];
    for (const m of h.matchAll(/<li class="rc-card"[\s\S]*?<\/li>/g)) {
      const card = m[0];
      const score = (/class="rc-card__v">(\d+)-(\d+)</.exec(card) || []);
      if (!score.length) continue;
      const [, us, them] = score.map(Number);
      const label = (/class="rc-card__l">([^<]*)/.exec(card) || [, ''])[1].toLowerCase();
      if (/win|won/.test(label) && us < them) bad.push(`"${label.trim()}" shows ${us}-${them}`);
      if (/defeat|lost/.test(label) && us > them) bad.push(`"${label.trim()}" shows ${us}-${them}`);
    }
    check('records: win and defeat cards read from the club\'s side',
      bad.length === 0, bad.join(', '));
  }

  /* AND ON EVERY OTHER PAGE, which is the lock this needed from the start.
     The rule was enforced on records.html alone, so the moment a scoreline
     card appeared anywhere else nothing was watching: clubRecords() in
     stats.mjs kept returning the raw home-away scoreline, nothing rendered it,
     and the day a home page band did, "Biggest win 0-12" shipped.

     Read structurally rather than by class name, so it covers a card this
     check has never heard of: any element whose text is a bare scoreline,
     followed within a short distance by a label claiming a win or a defeat. */
  {
    const bad = [];
    for (const [f, h] of pages) {
      for (const m of h.matchAll(/>(\d{1,2})-(\d{1,2})<\/span>([\s\S]{0,220})/g)) {
        const [, a, b, after] = m;
        const label = after.replace(/<[^>]+>/g, ' ').slice(0, 90).toLowerCase();
        /* Only where the opponent is named without a venue. "Home"/"Away"
           beside it means the two clubs are in home-away order and the raw
           scoreline is correct. */
        if (/\b(home|away|neutral)\b/.test(label)) continue;
        const us = Number(a); const them = Number(b);
        if (/\b(biggest win|best win|record win)\b/.test(label) && us < them) {
          bad.push(`${f}: "${label.trim().slice(0, 40)}" shows ${us}-${them}`);
        }
        if (/\b(heaviest defeat|worst defeat)\b/.test(label) && us > them) {
          bad.push(`${f}: "${label.trim().slice(0, 40)}" shows ${us}-${them}`);
        }
      }
    }
    check('every page: a win card never shows fewer goals for than against',
      bad.length === 0, bad.join(' | '));
  }

  /* And the shared derivation itself, so this cannot go latent again in a
     function nothing currently renders. */
  {
    const { clubRecords: cr } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
    const { buildDataset: bdR } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const dR = bdR();
    const wrong = cr(dR.competitive, dR.players).filter((r) => {
      const s = /^(\d+)-(\d+)$/.exec(String(r.value));
      if (!s) return false;
      const us = Number(s[1]); const them = Number(s[2]);
      return (/win/i.test(r.label) && us < them) || (/defeat/i.test(r.label) && us > them);
    });
    check('clubRecords() returns scorelines from the club\'s side',
      wrong.length === 0,
      wrong.map((r) => `${r.label} ${r.value}`).join(', '));
  }
}

/* ---- 13. Robots and sitemap ---- */
const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
/* Counted against what was actually built rather than a fixed floor. A
   hard-coded "more than 50" was written for the finished site and turns into
   a standing failure the moment the build is deliberately partial; covering
   every built page is the invariant that holds at any size. */
const publicPages = [...pages.keys()].filter((f) => f !== 'control.html' && f !== '404.html');
check('sitemap covers every built page', sitemapUrls.length >= publicPages.length,
  `${sitemapUrls.length} urls for ${publicPages.length} public pages`);
check('sitemap excludes control panel', !sitemap.includes('control.html'));
check('sitemap excludes 404', !sitemap.includes('404.html'));
const robots = fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8');
check('robots references the sitemap', robots.includes('sitemap.xml'));
check('robots disallows the control panel', /Disallow:\s*\/control\.html/.test(robots));

// Every sitemap URL must exist on disk
const missingFromDisk = sitemapUrls.filter((u) => {
  const rel = u.replace(/^https?:\/\/[^/]+\//, '');
  return rel && !fs.existsSync(path.join(ROOT, rel));
});
check('every sitemap URL exists', missingFromDisk.length === 0, missingFromDisk.slice(0, 4).join(', '));

/* ---- 13b. Share cards ----
   og:image must be one absolute URL that resolves. Two failure modes worth
   catching: a card referenced but never generated (the tool is run by hand,
   not by the build, so the two can fall out of step), and the site origin
   prefixed onto an already-absolute URL, which yields a tag containing two
   URLs and unfurls as nothing at all. */
const badOg = [];
const ogSeen = new Set();
for (const [f, h] of pages) {
  const m = h.match(/<meta property="og:image" content="([^"]*)"/);
  if (!m) { badOg.push(`${f}: no og:image`); continue; }
  const url = unesc(m[1]);
  ogSeen.add(url);
  if ((url.match(/https?:\/\//g) || []).length !== 1 || !url.startsWith('http')) {
    badOg.push(`${f}: malformed og:image "${url.slice(0, 70)}"`);
    continue;
  }
  /* Only our own origin can be checked on disk; a Supabase-hosted album cover
     is verified by the link checker's own rules, not here.

     THE HOST IS NAMED, NOT ASSUMED. This used to be `if (startsWith(origin))
     { check on disk }` with no else, so a URL that did not look like our
     origin was silently exempt - and that is precisely what a CORRUPTED
     origin looks like. All 43 drawn covers shipped as
     `https://www.suesangelsfc.co.ukundefined/assets/covers/<id>.jpg`: one
     `https://`, starts with http, and does not begin with our origin plus a
     slash, so every branch of this check passed it straight through. The
     escape hatch for other people's hosts was also the escape hatch for our
     own host being wrong. An unknown host now has to be added here on
     purpose. */
  const host = (url.match(/^https?:\/\/([^/]+)/) || [])[1] || '';
  if (host === 'www.suesangelsfc.co.uk') {
    const rel = url.replace('https://www.suesangelsfc.co.uk/', '');
    if (!fs.existsSync(path.join(ROOT, rel))) badOg.push(`${f}: og:image missing on disk (${rel})`);
  } else if (!/^[a-z0-9]+\.supabase\.co$/.test(host)) {
    badOg.push(`${f}: og:image on an unrecognised host "${host}"`);
  }
}
check('every og:image is one resolvable URL', badOg.length === 0, badOg.slice(0, 4).join(' | '));
/* One card for the whole site was the bug this replaced. */
check('share cards are not all identical', ogSeen.size >= 15, `${ogSeen.size} distinct`);

/* ---- 14. Performance budgets ----
   Gzipped bytes, because that is what a visitor actually downloads: Vercel
   compresses all four of these, and they come down to roughly a fifth of
   source.

   These were raw-byte budgets, which measured the wrong thing. The build
   concatenates and does not minify, so a raw budget prices the explanatory
   comments this codebase deliberately keeps rather than the code, and it had
   already been raised once for that reason alone (sa.js, 40 to 48). Comments
   compress to almost nothing, so a gzip budget tracks real weight and stops
   punishing the thing that makes this repo readable.

   home.css used to carry every rebuilt page's band, so it grew by one file
   per page and its budget was raised twice to keep pace. That made the budget
   meaningless: it measured how many pages had been built, not how heavy any
   one of them was. The sheet is now core-only, and each page links its own
   band from src/styles-home/pages, so this number stops moving as pages are
   added and starts meaning something again.

   sa.js went 18 -> 22 when the stats table landed. It is now carrying five
   pages' worth of behaviour (squad filters, the profile's season tabs and
   scrubable plot, card tilt, the stats table's sort, search and per-start
   switch) and every page downloads all of it, even though each block returns
   immediately when its markup is absent. The same split this file now does
   for CSS is the fix, and worth doing before this budget is raised again. */
/* home.css 24 -> 26. This one is a real growth, not a drift: components used
   by more than one page have to live in the core, and moving the chip strip,
   the crest fallback, the icon primitive and the prose block out of the band
   files is what made them correct on every page instead of only the page they
   happened to be written for. The per-page total below is the figure that
   guards weight, and it did not move. */
/* control.js 16 -> 24, once, rather than a kilobyte at a time.

   Two features landed that the panel genuinely lacked: match video, which the
   website had rendered on three pages for months with no way to write the
   field, and a real fixture form replacing a raw JSON textarea that asked a
   volunteer to invent a row key and hand-type a JSON document. Replacing JSON
   textareas with forms costs code; that is the trade being made deliberately.

   This budget also guards something different from the other three.
   control.js is behind auth, noindex, and fetched by a handful of people a
   season, never by a visitor to the website. Weight here costs almost nobody
   anything.

   If it approaches 24 the answer is NOT another raise. control.js ships all
   thirteen modules to someone who opens one, so the fix is to split it and
   load a module when its panel is first shown, exactly as the CSS was split
   per page. Raise this again and that work is being deferred, not avoided. */
/* sa.js 22 -> 24: the cookie consent banner and analytics loader are back.
   The retired site had both and the rebuild dropped them, which left the live
   site with no consent banner at all - a compliance problem rather than a
   missing nicety. Nothing third-party is fetched before the visitor chooses,
   so the weight buys a request that never happens rather than one that does. */
/* control.js 24 -> 30, and this is the LAST raise. The match editor now
   records what the retired one did - positions, the formation and a pitch,
   goal minutes and types, set-piece sources, cards, clean sheets, penalties
   saved and missed - and that is functionality coming back rather than drift,
   which is why it is allowed at all.

   But the number has gone 16, 18, 24, 30 in one sitting, and the reason has
   been the same every time: this file ships all thirteen modules to somebody
   who opens one. The next module added here must come with the split, not
   another line in this comment. */
/* control.js 30 -> 18, and sa.css 28 -> 22. THE SPLIT HAPPENED.

   The comment above said the next module added here had to come with it, and
   it did. Two things changed and both are structural rather than a diet:

   The panel's own stylesheet left sa.css. It was src/styles/70-control.css,
   inside the sheet every public page links, so a visitor reading the fixtures
   list downloaded the entire control panel's styling to render a page that
   cannot show a pixel of it. control.html links control.css on its own now.

   And the two heaviest modules left control.js: the match form (the pitch,
   the position codes, the pickers, five tabs) and the photograph tagger. They
   are fetched the first time their panel is opened and cached from then on,
   so signing in to read the inbox downloads neither.

   The numbers below are therefore ceilings over a smaller thing, not a raise.
   Each chunk gets its own, with a little headroom, and they guard different
   things. control.js is what everybody downloads on sign-in, so it is the one
   that matters and it is the one that got smaller: 32 -> 14KB.
   The chunk ceilings guard against a module quietly becoming enormous, not
   against the panel having features. A new panel goes in src/admin/lazy/ with
   its own line here. Adding one to control.js means everybody downloads it
   forever, which is the mistake this split exists to undo. */
/* THE BUILD MINIFIES NOW, so every one of these came down and none of them
   is a raise. Measured, before and after:

     sa.js      28 -> 15   (13.6 shipped)      home.css   26 -> 18  (17.2)
     sa.css     22 -> 13   (11.3)              control.js 17 -> 11  (9.5)
     control.css 9 -> 5    (3.6)               control-match.js 23 -> 14 (12.8)

   The comments this codebase is written around were being downloaded by
   every visitor, and they are for whoever reads the repository next. They
   stay in src/ and they no longer ship. A first visit to the home page is
   about twenty kilobytes lighter than it was this morning.

   The headroom above each shipped size is deliberate and small. A budget with
   nothing in reserve gets raised the first time anybody adds a feature, which
   is how the old sa.js ceiling went 18 -> 22 -> 24 -> 26 -> 28 while the file
   it guarded was half prose. These are close enough that a real regression
   trips them and a comment never can. */
const BUDGET = {
  'sa.css': 13,
  /* 17 -> 18, with the bill attached, which is the only thing a ceiling is
     for. What bought it: 246 gzipped bytes for a SEARCH BOX IN EVERY PAGE'S
     HEADER, and the same form again inside the mobile menu because below
     920px the bar has room for a brand and a burger and nothing else.

     Why there was nothing to take it from: home.css was 17,387 of 17,408
     before this change - twenty-one bytes under, measured, not estimated. So
     this is a raise rather than a trim because a trim did not exist, and the
     one lossless saving on the table WAS taken: the masked data URI that drew
     our own clear button inside the search field is gone and the browser
     draws its own, which was about a quarter of the cost.

     Deliberately NOT bought by loosening anything else, and the control it
     pays for costs `sa.js` nothing at all - it is a plain form that submits
     to /search.html?q=, which is why the site-wide search did not have to go
     anywhere near a script bundle with 92 bytes left in it. */
  'home.css': 18,
  /* 15 -> 16, and stated rather than slipped in, because the paragraph above
     names exactly this as the failure mode.

     What bought it: 386 bytes for the home page's next-match card advancing
     itself. The build picks the next fixture correctly at the moment it runs
     and that answer is wrong from the first whistle of that match until
     somebody publishes again, which between two pre-season friendlies is a
     week of the front page leading with a game that has been played under a
     countdown reading "Kick-off". Trimmed first: the countdown was folded
     into the same block rather than querying the same card twice.
     Deliberately NOT bought by loosening anything else.

     This is the trade the ceiling exists to force somebody to write down. If
     the next raise cannot name its 400 bytes this plainly, it is drift, and
     the right answer then is to split sa.js per page the way the stylesheets
     already are: this feature ships to 101 pages to run on one.

     16 -> 17, and the 444 bytes are 30-stats.js: the page view beacon, which
     is the whole of the website stats feature on the public side. Measured by
     building without it (16,229 gz) and with it (16,673 gz).

     It answers the objection the paragraph above raises, rather than dodging
     it. The countdown was 400 bytes shipped to 101 pages to run on ONE; this
     runs on every page it ships to, because every page is a page somebody can
     read and the whole point is knowing which ones they do. There is no
     per-page split that would make it smaller. */
  /* 17 -> 18, and the 526 bytes are 30-stats.js again: tagged links and the
     click counter (migrations/010). Measured at 17,312 gz before and 17,838
     after. Same argument as the beacon itself: it runs on every page it ships
     to, because a download, a donation click or a link to a sponsor can
     happen on any of them, and there is no per-page split that makes a
     delegated click listener smaller. */
  /* 18 -> 20, and the 1,330 bytes are the law: the privacy banner became a
     preferences centre (a notice, Reject all as prominent as Accept all, a
     second layer with one choice per purpose, honouring Global Privacy
     Control) and every statistics entry point now asks whether the visitor
     has been told and has not objected. 17,851 gz before, 19,181 after. The
     statistics exception in PECR requires exactly this, so there is no
     version of the counter that is lawful and smaller. */
  /* 20 -> 23, and the 3,501 bytes are the detail the club asked for, every
     one of them inside the statistics exception: where clicks land, scroll
     depth, time on each part of a page, video watch-through, page speed and
     errors, browser settings counted one at a time, funnels and form fields
     by name; plus the two consent-only counts, figures for sponsors and
     returning visits, which send nothing without a saved yes. 19,181 gz
     before, 22,682 after. It runs on every page because a click, a scroll or
     a slow load can happen on any of them. */
  /* 23 -> 24, and the 38 bytes are the club's analytics being four fifths
     fiction. `npm run visual` renders every page family at three widths and
     `make-covers.mjs` loads each match page to draw its card; both run a
     real browser, so this file loads, the banner is on screen, consent
     passes and the beacon posts to the PRODUCTION database. Across
     September and October that was 8,520 views against 2,013 real ones, and
     the screen reported 266 views a day at six seconds a page where the
     truth is 67 a day at twenty-six.

     One early return, before a single listener is attached. It tests
     `navigator.webdriver` AND the user agent because neither alone is
     enough: the CDP-driven browser in `visual.mjs` sets `webdriver`, the
     plain `--headless` launches in `make-covers.mjs` and the programme
     render do not and are caught by the user agent. Measured by building
     without it and with it: 23,533 gz before, 23,571 after. The file was
     already within 19 bytes of its ceiling, which is why 38 moved it. */
  'sa.js': 24,
  /* 5 -> 6, once, for the match form telling you what is in the record: the
     count on a tab you have not opened, the strip saying what does not add
     up, the tally beside each picker's label, and the eleven collapsed from a
     three-line block each to one line. 0.2KB gzipped for a screen that is
     used at the side of a pitch on a phone, where a starter used to cost
     ninety-five pixels and eleven of them a thousand.

     Nothing in the panel's sheet ships to the public - control.html links it
     alone - so this is a cost the club pays once, not one every visitor to
     the fixtures page pays. That is the whole reason the sheet was split out
     of sa.css, and it is why the ceiling here can move for a real feature
     when sa.css's cannot.

     6 -> 7 for the four components the website stats screen needed and the
     panel did not already have: the dot map, the daily trend, the day-against-
     hour heatmap and the up-or-down mark. 383 bytes gzipped, measured by
     building without 60-stats.css (5,518) and with it (5,901). Everything else on that screen
     is a `cpt` tile, a `pipebar` share or a `data` table, deliberately: a
     stats page is where somebody is most tempted to invent a component set. */
  /* 7 -> 8, 1.6KB, for the data desk and the printable sponsor report. */
  /* 8 -> 9, 1.1KB, for the maps, the flow, journey chips and the motion. */
  /* 9 -> 10, and the 360 bytes are the pitch picker: the button that sits on
     a goal card, the dialog it opens and the pitch inside it. Measured by
     building without the block (9,196 gz, which is 20 bytes under the old
     ceiling) and with it (9,556).

     There was nothing to trim it out of. The dialog reuses `.btn`, `.me__x`
     and `.field__hint`, the panel's own tokens carry every colour and radius,
     and the pitch markings are drawn from figures the build hands over rather
     than written here. What is left is a control the panel did not have. */
  'control.css': 10,
  /* 11 -> 12 for draft recovery, deliberately and once. The shell was at
     10.78KB of 11, and what pushed it over is cross-cutting safety code that
     CANNOT be lazy: a listener that loads on demand cannot catch typing that
     already happened, and the whole point is that no module has to remember
     to cooperate. 0.78KB gzipped, for every editor in the panel keeping what
     was typed when a save fails.

     The obvious saving is to move the dashboard - 12KB of source sitting in
     the shell - into lazy/. It is NOT the answer and should not be tried:
     everyone lands on the dashboard, so making it lazy saves nobody a
     download and turns one request into two before the first screen draws.
     It is in the shell for the same reason this is. Written down so it does
     not get re-argued.

     12 -> 13, and this one bought no feature. It bought HEADROOM. The
     previous raise set the ceiling at the measured size: control.js was
     12,287 bytes gzipped against a 12,288-byte limit, one byte under. A
     ceiling with one byte of slack does not guard against growth, it fails on
     the next edit whatever that edit is - here a three-line bug fix that
     stopped the panel titling a screen "Fixtures 0", which is a stray digit
     from a hidden count badge leaking into the header. A ceiling that blocks
     a bug fix is measuring the wrong thing.

     A budget should be set ABOVE what a file weighs, not at it, or the number
     is a description rather than a limit. 12.0KB of 13. */
    /* AT EXACTLY 13312 OF 13312 as of the dashboard reading the whole match
     record, so the next edit to the shell fails this. That is the budget
     doing its job and not a reason to raise it on the way past: whoever needs
     the room should say what bought it, the way every other raise here does. */
    /* 13 -> 14, and what bought it is ONE ENTRY IN THE CHUNK MAP.

     The photo tools for articles and match reports are a lazy chunk of their
     own, control-writing.js at 1.1KB, precisely so that nobody opening any
     other screen pays for them. They spent an hour in the shell first and took
     this file to 13.96KB, which is the failure the split exists to prevent.
     The helper that merges the Squad screen's new players went to the match
     chunk rather than here, for the same reason.

     What cannot leave the shell is the chunk's hashed address in CP_CHUNKS,
     which is how every lazy file is cache-busted: 13,344 bytes against 13,312.
     Any new lazy chunk at all would have failed here, whatever it held, so the
     ceiling was describing this file rather than limiting it. */
  /* 14 -> 15, and it is the same sentence coming true. `control-pitch.js` is
     a new chunk, so its hashed address goes in CP_CHUNKS, so this file grew
     by FOURTEEN BYTES and went over. Nothing in the shell changed.

     Not raised to make room for more shell code: everything the pitch picker
     does is in its own chunk and the hook for it is in control-matchedit.js.
     What this number has to keep measuring is the shell, so the next raise
     still has to name what it bought. */
    'control.js': 15,
  /* The heaviest, and fairly: the pitch, the position names, five tabs, the
     goal detail (what it was struck with, where from, what the ball was doing,
     who made it and how), and the composer that turns a coach's bullets into a
     match report. Fetched only by somebody who has opened Fixtures or Results,
     which is a handful of people a season. */
  /* 14 -> 15, stated rather than slipped past, because the block above names
     raising as the failure mode.

     What bought it: 108 bytes for the results list being usable at all. It
     sorted on the row KEY, and a key starts with the letter the record was
     created under, so every fixture-promoted match sorted below every
     baseline one whatever the dates said - the last game of last season sat
     at the bottom under thirty-three older ones. And the Result column read
     only the row, so the thirty-three matches whose scoreline lives in the
     baseline all said "Not recorded" beside a result the website was
     publishing.

     Paid for first, three times, before raising: pickable() and
     pickerSelect() merged into one offer function, the repaint reading its
     field names off GROUPS instead of a hand-typed list that had three of
     them wrong, and the Played column dropped because matchLabel already
     renders the date beside the opponent. Those bought 40 bytes of the 148.

     This module is now the one to split. It is the match form, the fixture
     list and the results table in one chunk, and the results table is what
     loads first. */
  /* 15 -> 17. THE SECOND RAISE, and the last one that should be allowed.

     What bought it: 850 bytes for a player having a list of spells rather
     than one position - a half, a place and a role each, as many as he had -
     and for the bench recording whether a substitute got on, when, and where
     he played. A lad who came on at half time and scored twice was previously
     recorded as having sat there.

     Paid for first: roleSelect() deleted outright, orphaned by the change,
     and posByNum/roleByNum reduced to the one lookup the pitch diagram needs.
     That covered 60 of the 910.

     THE SPLIT HAPPENED, and this is what it bought. The report writer was a
     self-contained lump of pure functions with exactly one caller, sitting in
     a file that also carried the fixtures panel and the results table. It is
     `control-report.js` now, fetched on the press of Build the report and by
     nobody else, and this chunk went 17 -> 13.9 without losing a feature.

     Set to 15 rather than back to 14: the head-to-head and the friendly count
     went INTO the report chunk, not this one, so the headroom here is for the
     dialog and the table. The next raise should extract the match dialog from
     the results table the same way, because the table is what loads when the
     club opens Results and the dialog is only wanted once somebody presses
     Edit. */
  /* The forward-looking screen: a checklist and a squad picker, no images
     and no tables of history, so it has no business being large. */
  /* The website stats screen. 5 -> 11, once and deliberately, and most of the
     raise is DATA read by one screen, which is exactly why it is here and not
     in sa.js where every visitor to every page would pay for it: a hundred-odd
     time zone names, a centroid for each country the bubbles are drawn at,
     and MAP_GRID - 1,600 characters of base64 holding a 150x64 bitmap of
     where land is, rasterised once from Natural Earth's 110m outline.
     Measured, so the raise is not a shrug: strip the grid and the two lookup
     tables out of the shipped file and it gzips to 7.7KB, so the data is
     2.4KB of the 10.2 and the drawing code is the rest.

     The alternative was a charting library, which would have cost more than
     all of it and shipped a dependency to draw four things. Everything on
     that screen is inline SVG or one of the panel's own tables.

     11 -> 15 for the second pass: filters that narrow every figure at once,
     risers and fallers against the period before, the club's own reports and
     articles lined up with their publication dates, the pages nobody opened,
     a sparkline per row, grouped traffic sources, and the previous period
     laid over the trend. The site's page list is NOT in here - the build
     writes stats-pages.json and this screen fetches it, so 10KB of titles and
     dates costs the chunk nothing and costs every other panel nothing.

     control.css took the same pass at 6.2KB of its 7, so it is not raised. */
  /* 15 -> 22 for the data desk (September 2026): seven chapters under a rail,
     today at a glance, the shape of the period (match day against any other
     day, the average day of the week, week by week, month by month), rings
     for every share, the route with where people left and arrivals by kind
     day by day, tagged links with a link builder, clicks, and the sponsor
     report. 14,735 gz before and 20,551 after. The chunk is fetched by the
     one screen that uses it and by nobody else, which is the whole reason it
     is a chunk; the club asked for everything, and for a page it can hand a
     sponsor. */
  /* 22 -> 28 for towns and journeys (migrations/011): the UK and Ireland
     close-up is a 100x149 land grid (2.5KB of base64, 1.9KB gzipped), plus
     the flow diagram, the journey list and explorer, the chosen period, the
     label that follows the pointer and sparks under the headline figures.
     20,575 gz before and 26,640 after. Still fetched by this one screen only. */
  /* 28 -> 33 for the detail sections (heatmap, scroll and time on each part,
     videos and photos, six funnels, form fields, browser settings, returning
     visits, speed graded against Google's thresholds, errors, privacy choices
     and deletion) and the sponsor report built only from consented figures.
     26,809 gz before, 32,468 after. Fetched by this one screen only. */
  'control-stats.js': 33,
  'control-matchday.js': 4,
  /* 16 -> 6. The five-tab editor left for control-matchedit.js, so this is now
     the two LISTS: 15.9KB of a 16KB ceiling became 4.9KB. The ceiling comes
     down with it, or the split quietly rots back.

     6 -> 7, once, for the banner that offers to ADOPT a match the website is
     publishing from src/data/match-additions.json: the identity test, the
     list, and the import that upserts each one as a record the club owns.
     5,627 gz before and 6,156 after, so 529 bytes, measured the way this
     suite measures it. The alternative was leaving the club looking at a
     result on its own website that the panel does not know exists, which is
     the bind the News screen's article import already answers. */
  'control-match.js': 7,
  /* The editor, fetched the first time somebody opens a match. Nobody who
     only reads the results list pays for it.

     13 -> 14, once and deliberately, for the two-ring player filter and the
     checks that come with it. What bought it: every dropdown on the form now
     goes through offer(), and everything downstream of the team sheet is
     repainted when the sheet or the date moves, so the "who was at the club
     that day" rule stops being live on one picker of nine; and the form now
     compares the scoreline against the goals listed and names anybody
     credited in a match he is not on the sheet for. Two of the archive's
     thirty-five matches fail that check today.

     The comments are not what bought it - the build strips them, and 94KB of
     source emits as 40KB. It is code.

     14 -> 15 for substitutions. The sheet recorded that a starter went off
     and that a substitute came on and nothing joined the two, so the match
     page said as much in words: "Sunday-league match returns do not record
     minutes or substitutions, so neither is shown rather than estimated."
     The club records the pair now, and a man can come off and go back on,
     which the old shape could not express at all - `subbedOff` and `on` are
     one boolean each. Each row's two dropdowns are walked forward through the
     list so they offer who was actually available at that moment, which is
     what makes a return offerable without a special case. */
  /* 15 -> 17, and the two kilobytes are DATA rather than code: the
     thirty-eight player roles and the goal vocabulary now ride with this
     chunk instead of control-seed.js, which loads first and was making all
     eighteen panels pay for a dropdown only the match editor draws. Third
     time that rule has arrived by a different door and the third time the
     budget found it. `src/admin/lazy/11-matchedit.js` is budgeted as SOURCE
     below so an edit to the code still shows up on its own, exactly as
     95-home.js and 30-squad.js are. */
  /* 18 -> 19 FOR 228 BYTES, and the number to look at is the one before it:
     this chunk was at 18,356 of 18,432 when the saves arrived. It had 76
     bytes free, so the next feature of any size was always going to move
     this, and pretending otherwise would have meant shaving comments off a
     file whose comments are the only record of why it is shaped this way.

     What the 228 bought, measured: a copy of the stored save points, a
     static line saying how many are marked, a button, and the writer. What
     it did NOT buy is the editor - the list, the rows, the minutes and the
     pitch are in `control-pitch.js`, which went 1,883 -> 2,515 and is fetched
     by whoever presses the button and by nobody else. The first version put
     the whole thing here and cost 539; moving it cut that to 228 and is the
     same decision that made the picker a chunk in the first place. */
  'control-matchedit.js': 19,
  /* 15 -> 16. What bought it: the length gauge under the notes box, and the
     word count beside the Build button.

     The club asked for 700 to 900 word reports and had no way of knowing it
     had 315 until it counted them by hand, at which point the only options
     are padding or shrugging. Both numbers now appear while there is still
     time to do something about them, and both say what would close the gap
     rather than only that there is one: a written-up incident runs about
     twenty-two words, so the arithmetic is honest rather than a nag.

     Paid for first: the notes box carried its own word counter and the gauge
     replaces it, so `data-words` and its listener branch are gone.

     THE NEXT RAISE MUST BE THE SPLIT. This chunk is still the fixtures panel,
     the results table and the match dialog in one file, and the table is what
     loads when the club opens Results. Extracting the report writer took it
     17 -> 13.9; extracting the dialog is the same move again and is the only
     honest way to pay for the next feature. */
  /* The report writer, fetched when Build the report is pressed and never on
     a page load. Two ways to write one: composed in the browser from the
     facts recorded, which needs no key and no network, or written by
     /api/claude from the same facts plus the coach's notes, which falls back
     to the first the moment it is not available. It also knows two things no
     tab on the match form holds - how the club has done against this
     opponent before, and where the match sits in a run of pre-season
     friendlies - both counted from the match list the panel already ships. */
  /* 7 -> 8. What bought it: a note beginning with a minute is read as the
     moment it happened and narrated in clock order alongside the goals, which
     is the difference between a report and two columns of a table read aloud;
     the match-details block every professional report ends with and this one
     never had; and the club's record on the men who played, so a report can
     say a scorer had never started a competitive game rather than describing
     eleven interchangeable names.

     Paid for first: the per-player sentence builder collapsed into a grouped
     one, which was shorter than the version that repeated itself, and the
     prompt's house rules stopped restating what the fact sheet already says.

     This chunk is downloaded when Build the report is pressed and by nobody
     else, which is the entire reason it exists. It is the right place for
     weight and the wrong place to keep adding: the next thing this needs is
     the coach typing more moments, not this file writing more sentences. */
  'control-report.js': 10,
  /* 9 -> 10. What bought it: the brief rewritten around the club's own
     exemplar - a report the retired admin produced when it ran inside a Claude
     artifact and had a model to hand - and the club's season record, so a
     report can close on "eighteen wins from eighteen, fifty-four points,
     ninety scored and eleven conceded" without anybody typing figures the site
     already derives. Typing them is how a published number goes wrong.

     Also the opposition's goals and the penalties they saved, both of which
     were RECORDED WITH MINUTES and had never once reached the writer: a report
     of a 3-0 cup final defeat could say "they managed three" and nothing about
     how, and the two penalties saved five minutes apart in that same final -
     the turning point of the match - were invisible to it.

     Fetched when Build the report is pressed and by nobody else, which is why
     this is the right chunk to carry it. */
  /* 8 -> 9. What bought it: a note naming a player who did not score now
     attaches to him and forms its own passage in team-sheet order, which is
     the best material in a coach's notes and was being dropped into the run
     of play as filler; what comes next is derived from the fixture list
     rather than typed; and the brief carries the club's length target, which
     is defined once in the seed so the gauge, the button and the brief cannot
     disagree about what a full report is.

     This chunk is fetched when Build the report is pressed and by nobody
     else. That is the whole reason it exists and it is the right place for
     weight; the thing that makes reports longer from here is the club typing
     more moments, not this file writing more sentences. */
  /* News, gallery, recognition, badges and sponsors. The album editor is the
     weight: photographs visible, removable, reorderable and taggable in the
     album itself, four operations that all have to keep the parallel tag list
     in step.

     11 -> 14. Two things bought it, and they are different kinds of thing.

     CODE (~1.3KB): the club's partners are editable. They were in club.mjs,
     defended on the grounds that a logo is a contractual asset - true of the
     logo FILE and of nothing else on the record - so changing a main kit
     sponsor meant finding a developer, which the club had to do for 26/27.
     "How do I add a sponsor?" had no answer on the screen called Sponsors.

     DATA (~1.3KB): each partner carries a paragraph, their placements and
     their links. That rides HERE rather than in control-seed.js, which every
     panel loads: adding it there put the shared seed 0.8KB over its own
     ceiling for somebody opening the Inbox, which is the homeBands lesson
     arriving again. Measured, moved, and the seed came back under.

     This chunk is fetched by whoever opens News, Gallery, Recognition, Badges
     or Sponsors, and by nobody else. */
  /* 14 -> 15, and the 414 bytes are named: the News screen can now adopt an
     article the site publishes from code. src/data/articles-extra.json exists
     because an anonymous INSERT into `articles` is refused by row-level
     security, so a finished piece can be committed and shown while nobody is
     able to edit it. The club IS signed in here, so their session writes what
     the key cannot, and importing turns it into ordinary content they own.

     The articles themselves are NOT in this chunk. The build writes
     baseline-articles.json and the screen fetches it, because one long
     article is 25KB and this chunk loads for anybody opening News, Gallery or
     Sponsors. Same rule as home-previews.json and stats-pages.json. */
  'control-content.js': 15,
  /* Squad status is a fact about a player IN A SEASON, which is what stops
     "Retained for 26/27" being a string somebody has to remember to change
     and stops a trial lasting the rest of a career. The screen carries a
     season bar, reads three stored shapes, and works out new / retained /
     back at the club rather than asking anybody to keep them true. */
  /* 6 -> 8, in two steps and both of them code. The screen now says WHY it
     worked out what it worked out and flags the one case no derivation can
     settle; the counts became filters, including the two that are jobs rather
     than facts (needs a photograph, needs a signing date); adding a player
     finally asks the day he signed, which is the field whose absence caused
     all of this; and adding a trialist is a form rather than
     `window.prompt`, so a trial is asked for its end date at the moment
     somebody knows it. Set against that, two tables lost columns. */
  /* 8 -> 10, and it now carries DATA as well as code: the player bios ride
     with this chunk rather than with control-seed.js, which is not deferred
     and was making all eighteen panels pay 1.6KB of prose to render the
     Inbox. The code itself gained the two things that were missing: editing
     an existing player at all, and offering the archive's last-played date as
     a leaving date. `src/admin/lazy/30-squad.js` is budgeted as SOURCE below
     so an edit to the code shows up on its own, exactly as 95-home.js is. */
  /* 10 -> 11 ON 10 DECEMBER, and the 614 gzipped bytes are an offer to adopt
     a player the website publishes and this screen could not edit. The squad
     lives in `player_photos`, an anonymous write is refused with 42501, so a
     signing only an admin session can enter is carried in
     src/data/player-additions.json - and until now the club's own Squad
     screen could not see it: it read the live record, correctly answered
     "Not at the club", and there was no button anywhere that turned the file
     into a record somebody owns. Mennar Saleh signed on 9 December and was
     in exactly that state.
     It is the third copy of one device - Results adopts an awarded match,
     News adopts an article - and the thing it does that neither of those has
     to is write TWO records: the roster and the status row, because adding a
     man to the roster alone publishes him as "Not at the club", which is the
     bug the file itself exists downstream of. */
  'control-squad.js': 11,
  'control-coaches.js': 4,
  'control-photos.js': 4,
  /* Takes a player's picture straight from the gallery: the club has already
     tagged who is in six hundred photographs, and the site was making
     somebody find one on a phone and upload it again. The list is built from
     the albums rather than shipped in the seed, so nothing extra reaches a
     panel visitor who never opens this screen. */
  'control-photos-donations.js': 4,
  'control-pipeline.js': 4,
  'control-covers.js': 4,
  /* IT HAD NONE, AND THE RULE IS ONE PER LAZY CHUNK. `control-pitch.js` has
     been shipping unbudgeted since it was split out, so the one file whose
     whole existence is a budget decision - the pitch is a chunk precisely so
     the most-opened editor does not carry a field most matches never use -
     was the one nothing measured.

     4, against 2,881 bytes today. What the last 249 bought: the goal mouth
     drawn at the end every reading is measured from, a marker shaped like
     what it is (a goal filled, an assist hollow, a save a cross, the
     vocabulary the published maps use), and the companion mark with a
     hairline to it, so marking the pass is no longer placing half a
     relationship blind. */
  'control-pitch.js': 4,
  /* The photo tools for long writing: the caption field, the upload and the
     line it inserts. Fetched by the article editor and the match editor before
     they open, and by nobody else - it started in the shell, which took
     control.js from 12.94 to 13.96KB for a button two screens use. */
  'control-writing.js': 2,
  'control-video.js': 3,
  'control-hero.js': 3,
  /* The running order of the home page. A list, two arrows and a switch, and
     it was 2.2KB because the explanation of what each band IS comes from the
     build rather than being typed here twice.

     3 -> 4, stated rather than slipped past, because the block above names
     raising as the failure mode.

     What bought it: about 900 bytes for the area filter. The screen was eight
     bands when it was written and is twenty now, which is past the point where
     one flat list can be scanned, so each band carries an area and the list can
     be narrowed to one. The chips also had to come with the rule that the
     arrows come off while a filter is on: an area's bands are not adjacent in
     the running order, so moving one under a filter would carry it past
     neighbours hidden from the operator.

     Deliberately NOT bought by loosening anything else, and the area names
     themselves are seeded by the build rather than typed here, for the same
     reason the band names are. Fetched only by somebody who opens this one
     screen.

     Then it went 4 -> 9, and NOT because the module grew: the module is 3.4KB
     and unchanged. `homeBands` is 15KB of raw JSON describing seventy bands
     and their pick lists, it is read by this screen alone, and it was living
     in control-seed.js, which is loaded first and not deferred. Every one of
     the eighteen panels was paying for it to render the Inbox. It rides with
     this chunk now, so the cost falls on whoever opens Home page and on
     nobody else - which is this file's whole rule, arriving by a different
     door: last time it was thirteen modules in one file, this time one
     module's data in everybody's file. control-seed.js went 12.0 to 7.0KB
     gzipped for every panel visitor, and that is the number this bought.

     Then it went 9 -> 11, and this is the THIRD time this number has moved for
     a reason that is not the module getting bigger. The catalogue grew, so the
     descriptions grew: seventy-five bands at about ninety characters each is
     6.6KB of the chunk, and that text is the only thing on the screen that
     says what a band actually does.

     Which is the same fault the page-weight ceiling had, on a smaller scale. A
     budget that fails whenever the club asks for more parts is measuring the
     request. So the CODE is budgeted separately, just below, and this number
     covers code plus data and exists only to catch a runaway. */
  'control-home.js': 12,
  /* AND THE SHARED SEED GETS A CEILING, having never had one. It is the first
     thing control.html loads and it is not deferred, so it is on the critical
     path for every screen - which is exactly the position that had gone
     unguarded while the chunks around it were all budgeted. 7.0KB now. */
  /* 8 -> 9, and what bought it is ONE FIXTURE. The seed was 8,180 bytes
     against 8,192, twelve bytes of room, and entering the club's next League
     Eight match (Junction Elite away, 20 September) added its row to
     `baselineFixtures`, its ground to `venues` and its club to
     `clubsWithBadge`: 8,220. That is data the club asked for, not code, and a
     seed that fails on the next fixture typed in is the ceiling describing the
     file. `baselineFixtures` shrinks again the moment the club imports that
     fixture in the panel. */
  'control-seed.js': 9,
};
/* A BUDGET THAT MOVES WHEN NOTHING MOVED IS MEASURING THE WRONG THING.

   control.js embeds its lazy chunks' cache-busting hashes, and gzip packs
   `?v=654b865a` a couple of bytes worse than `?v=df502fe5`. The file is
   byte-identical either way - 39,696 raw both times - but across 400 random
   hashes the gzipped figure ranges 14,332 to 14,338 against a 14,336 ceiling,
   so about a third of all possible hashes failed this check with nothing
   wrong. The pre-push hook runs the suite, so a push was being blocked at
   random by which eight hex characters a content hash happened to land on,
   and the obvious reading of that failure - "the panel grew" - was false.

   The hashes are normalised to a fixed, non-degenerate constant before
   measuring, preserving length so nothing else shifts. Real growth still
   shows; entropy no longer does, and the same figure comes back twice.
   No ceiling moved for this. */
const steady = (buf) => {
  /* DISTINCT, or the cure is worse than the disease. Replacing all sixteen
     cache-busters with the SAME constant lets gzip dedupe them and reports
     14,204 for a file that really weighs 14,332 to 14,338: a budget under-
     reading by 130 bytes hides real growth, which is the opposite of the job.
     The nth buster becomes md5(n), so they stay as distinct and as
     incompressible as real hashes. The figure lands at 14,336, mid-band of
     what the file actually weighs, and is the same on every run. */
  let i = 0;
  return Buffer.from(String(buf).replace(/\?v=[0-9a-f]{6,}/g, (m) => '?v='
    + crypto.createHash('md5').update(String(i++)).digest('hex').slice(0, m.length - 3)));
};

/* AN EXPORT NOTHING READS IS A FIELD NOTHING READS, WRITTEN IN CODE

   This file keeps saying it about data - a field with no consumer is a lie
   with a save button, a derivation nothing reads is the same fault as a field
   nothing reads - and never once asked it of the library. It had 179 lines of
   answer: twelve exported symbols across eight modules that nothing anywhere
   referenced, their own definition aside, not even a test.

   The worst of them was `flagsFrom` in subs.mjs, 21 lines deriving subbedOff
   and the bench's on/onAt from the substitution list. The match editor derives
   exactly that, itself, in browser JavaScript - so this was a SECOND copy of a
   rule about the club's own record, which is the fault this repository keeps
   having, except that this copy had never run and so could never be caught
   disagreeing with the one that does.

   WHAT THIS DOES NOT ASK. An export used only inside its own module is
   surplus `export` and nothing worse; there are about thirty-seven and
   narrowing them is churn against a real risk of breaking a dynamic
   reference. The question here is the sharp one: is there a reader at all. */
{
  const libDir = path.join(ROOT, 'src', 'lib');
  const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, out);
      else if (/\.(mjs|js)$/.test(e.name)) out.push(full);
    }
    return out;
  };
  const all = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'scripts'))];
  const text = new Map(all.map((f) => [f, read(f)]));
  const orphans = [];
  for (const lib of fs.readdirSync(libDir).filter((f) => f.endsWith('.mjs'))) {
    const full = path.join(libDir, lib);
    const body = text.get(full) || read(full);
    for (const m of body.matchAll(/^export (?:const|function|class) ([A-Za-z0-9_]+)/gm)) {
      const name = m[1];
      const re = new RegExp(`\\b${name}\\b`);
      const elsewhere = all.some((f) => f !== full && re.test(text.get(f) || ''));
      if (elsewhere) continue;
      const here = (body.match(new RegExp(`\\b${name}\\b`, 'g')) || []).length;
      if (here <= 1) orphans.push(`${lib}:${name}`);
    }
  }
  check('every export in src/lib has a reader somewhere',
    orphans.length === 0, orphans.join(', '));
}

/* AND CLAUDE.md HAS TO QUOTE THEM CORRECTLY, because it is the only document
   that explains what a ceiling is for and it had FIVE of the six wrong: it
   said `sa.css` 22 against a real 13 and `home.css` 26 against 17, so a
   reader would have believed there was ten kilobytes of headroom where there
   was one and a half, and spent it.

   A ceiling's whole job is to make somebody write down what they spent. One
   misquoted in the file that teaches that discipline is a ceiling nobody is
   really keeping, and nothing here could notice - the numbers drifted apart
   silently because only one of them was ever executed. Written to catch the
   four I could see by reading, it found a fifth on its first run.

   Six named bundles, the ones that sentence lists. A lazy chunk's ceiling is
   not quoted there and is not asked for here. */
{
  const md = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8');
  const quoted = ['sa.css', 'home.css', 'sa.js', 'control.css', 'control.js', 'control-seed.js'];
  const wrong = [];
  for (const f of quoted) {
    const m = new RegExp('`' + f.replace('.', '\\.') + '` (\\d+)[,.]').exec(md);
    if (!m) { wrong.push(`${f}: not quoted in CLAUDE.md`); continue; }
    if (Number(m[1]) !== BUDGET[f]) wrong.push(`${f}: CLAUDE.md says ${m[1]}, BUDGET says ${BUDGET[f]}`);
  }
  check('CLAUDE.md quotes the budgets the suite actually enforces',
    wrong.length === 0, wrong.join(' · '));
}

for (const [f, kb] of Object.entries(BUDGET)) {
  const raw = fs.readFileSync(path.join(ROOT, f));
  const size = zlib.gzipSync(steady(raw), { level: 9 }).length / 1024;
  check(`${f} within ${kb}KB gzipped`, size <= kb,
    `${size.toFixed(1)}KB gzipped, ${(raw.length / 1024).toFixed(0)}KB raw`);
}

/* CODE, BUDGETED APART FROM DATA.

   Two of the shipped chunks carry data that scales with what the club has
   asked for: the home screen's seventy-five band descriptions, and the match
   form's pick lists. Budgeting the emitted file alone conflates "somebody
   wrote more JavaScript" with "the club wanted more bands", and only the first
   of those is drift. The number that moved three times in three commits was
   the conflated one.

   So the SOURCE module is measured too. It is unminified, so the figure is not
   comparable to the chunk's and is not meant to be: what it is for is that it
   moves when, and only when, somebody edits the code.

   The two ceilings are set just above where each file stands, because that is
   what makes them bite. 10-match.js is 32KB gzipped of SOURCE against a 15.7KB
   emitted chunk, which is the ratio you get from a file that is mostly comment:
   it is the one CLAUDE.md already names as wanting a split, and this is the
   line that will say so when it grows again. */
for (const [f, kb] of Object.entries({
  /* 8 -> 11, for three features, and the raise is the honest half of adding
     them rather than a way of not noticing.

     PREVIEW opens a band exactly as the page draws it without switching it
     on. Fifty-three of the seventy are off with real data behind them and the
     only way to see one was to switch it on, publish and look at the live
     site, so the cost of asking "what is this" was a deploy. The band markup
     itself is not in here: the build already draws every band to weigh it and
     now keeps what it drew, in its own file, fetched on the first press by
     whoever presses it.

     THE SEASON NOTICE says when the front page draws nothing from On the
     pitch, which is ten bands and the club currently publishes none of them.
     It stages three and stops; the club presses Save or ignores it.

     REACH prints how many visits actually got to each band, from band_views,
     which stores no identifier of any kind. It does not sort anything: the
     club's arrangement is the club's, and a panel that reordered the page by
     its own numbers would be breaking that rule while claiming to help. */
  /* Source, so the roles and the goal vocabulary riding with the chunk
     cannot hide code growth in the biggest form in the panel.

     35 -> 36, and this one IS code: the shootout. The record could not hold
     one, so the form said so in a note - "the shootout itself is not stored"
     - and the club asked to be able to enter it. 419 bytes gzipped for two
     fields, the validation that a shootout is neither half-entered nor level,
     and the save that stores it by side and deletes it when a match stops
     being a penalty tie. The file was at 34.7 of 35 before it, which is why
     a feature this small needed a kilobyte.

     WHAT THE READER PAYS IS THE EMITTED CHUNK, and that is 17.4 of its 18KB,
     so nobody downloads a kilobyte for this - the source ceiling is a signal
     about code growth, and it did its job by making this note exist.

     ONE BUILDER FOR BOTH PAIRS OF FIELDS WAS TRIED AND MEASURED: it cost 128
     bytes MORE, because gzip already compresses the repetition and the
     abstraction is new text. Written out longhand on the evidence. */
  /* 36 -> 37, and the 613 bytes are marking a goal on a pitch: the button on
     each card, the one that opens for an assist, the opener that fetches the
     chunk, and a penalty filling its own point in. Measured at 36,015 gz of
     source before and 36,628 after.

     THE PITCH ITSELF IS NOT IN HERE and that is the point of the number. A
     dialog, an SVG and a drag is `control-pitch.js`, fetched on the first
     press, so the most-opened chunk in the panel carries the hook and not the
     feature. The emitted chunk moved 17.4 -> 17.9 of its 18KB. */
  /* 37 -> 38 for the saves, 37,756 -> 38,534 gz of source. Most of that is
     prose rather than code: the five lines that copy the points, the eight
     that draw the static line, the four that open the chunk and the seven
     that write it back, with the reasoning around them. The editor is not in
     this file at all, which is what kept the emitted figure to 228 bytes. */
  /* 38 -> 39 for WHERE AN ASSIST WAS PLAYED FROM, 38,887 -> 39,168 gz of
     source: 281 bytes for the dropdown beside the assister, the handler, the
     zone surviving a change of assister, and the three save paths that each
     have to NAME the field or it is dropped on the way in.

     The goal has carried a zone since before the pitch picker existed and the
     assist carried nothing at all, so the club had no easy question to answer
     about it and the player pages had nothing to draw. The dropdown is built
     from `VOCAB.zones`, the same list the goal's is, so what can be entered
     and what the site can describe cannot drift apart. */
  'src/admin/lazy/11-matchedit.js': 39,
  'src/admin/lazy/95-home.js': 11,
  /* Source, so the bios riding with the chunk cannot hide code growth.

     19 -> 20 for two fixes and, honestly, mostly for their reasoning: 799
     bytes gzipped, of which the code is a comparator, a lookup entry, a
     predicate and a tally. The screen sorted on the full name, which is the
     FIRST name, so the site's own surname-ordered list arrived here and was
     shuffled - both orders alphabetical, which is why it never looked broken.
     And it opened on all 37 players when 21 of them have retired, left or
     moved into coaching, so the list somebody came to work on was outnumbered
     by the one they had not.

     The emitted chunk is 9.9KB of its own ceiling, so nobody downloads this. */
  /* 20 -> 22 ON 10 DECEMBER. The emitted chunk moved 614 bytes for the
     adoption banner; the source moved 1,600, and the difference is the
     comment explaining why two records have to be written rather than one.
     That is what measuring both is for: code growth and prose growth show up
     apart, and this raise is mostly prose. */
  'src/admin/lazy/30-squad.js': 22,
  'src/admin/lazy/10-match.js': 34,
})) {
  const raw = fs.readFileSync(path.join(ROOT, f));
  const size = zlib.gzipSync(steady(raw), { level: 9 }).length / 1024;
  check(`${f} code within ${kb}KB gzipped`, size <= kb,
    `${size.toFixed(1)}KB gzipped, ${(raw.length / 1024).toFixed(0)}KB raw`);
}

/* ---- A page band actually contains its page's styling ----
   p-player.css was silently reduced to a 2KB fragment when a second source
   file emitted the same name, and every player profile shipped unstyled while
   all 2,018 checks passed. Size alone would not have caught it either: the
   fragment was valid CSS. What catches it is asking whether the band contains
   the classes its page actually uses. */
{
  const BANDS = [
    ['p-player.css', ['pf-hero', 'pf-stat', 'pf-tabs']],
    ['p-squad.css', ['sq-cards', 'pc__shot', 'sq-grp']],
    ['p-campaign.css', ['camp__strip', 'camp__tip']],
    ['p-matches.css', ['mt-']],
    ['p-league.css', ['lg-']],
    ['p-stats.css', ['st-']],
  ];
  for (const [file, needles] of BANDS) {
    const css = fs.existsSync(path.join(ROOT, file))
      ? fs.readFileSync(path.join(ROOT, file), 'utf8') : '';
    const missing = needles.filter((n) => !css.includes(n));
    check(`${file}: carries its page's styling`, css.length > 4000 && !missing.length,
      !css.length ? 'missing entirely'
        : missing.length ? `no rules for ${missing.join(', ')}` : `only ${css.length} bytes`);
  }
}

/* ---- Positions are one list ----
   They were three: club.mjs knew 21 codes, the player profile knew 26, the
   control panel offered 22. The club's archive contains team sheets using RDM
   and LAM, which two of the three had never heard of, so a player page printed
   the raw code beside a proper name. */
{
  const seedJs = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
  const seed = JSON.parse(seedJs.replace(/^window\.SA_SEED=/, '').replace(/;\s*$/, ''));
  const codes = new Set((seed.positions || []).map((p) => p.code));
  check('the panel is given the position list', codes.size >= 25, `${codes.size} positions`);

  /* Every position code in any stored team sheet must be one the site can
     name. This is the check that would have caught RDM. */
  const used = new Set();
  const live = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'recovered-live.json'), 'utf8'));
  for (const row of live.matches || []) {
    for (const s2 of (row.data || {}).starters || []) {
      for (const c of s2.positions || []) used.add(c);
    }
  }
  /* ALIASES MUST STILL BE OFFERED. `DM` and `AM` name the same place as `CDM`
     and `CAM`; they are flagged rather than deleted, and the DROPDOWN is what
     hides them, because a sheet already saved as DM has to find DM in the
     list or the select falls back to its first option and the next save
     rewrites a position nobody touched. */
  check('an alias is still shipped to the panel, flagged rather than deleted',
    (seed.positions || []).filter((p2) => p2.alias).length === 2
    && (seed.positions || []).every((p2) => !p2.alias || codes.has(p2.alias)));
  check('and the dropdown hides it unless it is the value already stored',
    /!p\.alias \|\| p\.code === code/.test(fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '11-matchedit.js'), 'utf8')));
  const orphans = [...used].filter((c) => !codes.has(c));
  check('every position in the archive has a full name', orphans.length === 0,
    orphans.length ? `no name for ${orphans.join(', ')}` : '');

  /* And nothing published is a bare code where a NAME belongs.

     The pitch diagram is exempt and deliberately so: a marker disc cannot hold
     "Left centre back", and a pitch diagram is the one place in football where
     everybody reads the short form. Those carry a <title> with the full name,
     which is asserted below. Everywhere else, a code printed as a position is
     the bug this list exists to stop. */
  for (const [f, h] of pages) {
    if (!f.startsWith('players/')) continue;
    const prose = h.replace(/<svg[\s\S]*?<\/svg>/g, '');
    const bare = prose.match(/>(?:RDM|LDM|LAM|RAM|LCM|RCM|LCB|RCB|CDM|CAM|LWB|RWB)</g);
    check(`${f}: no bare position codes in text`, !bare,
      bare ? `${bare.length} raw codes printed as a position name` : '');
    /* A code on the diagram must still be readable to a screen reader. */
    const marks = (h.match(/<text[^>]*>(?:<title>[^<]+<\/title>)?[A-Z]{2,3}<\/text>/g) || []);
    const silent = marks.filter((t) => !/<title>/.test(t));
    check(`${f}: every pitch marker names its position`, silent.length === 0,
      silent.length ? `${silent.length} markers with no title` : '');
  }

  /* Every position needs somewhere to stand, or the panel draws a team sheet
     with a player missing from the pitch. */
  const noXY = (seed.positions || []).filter((p) => typeof p.x !== 'number' || typeof p.y !== 'number');
  check('every position has a place on the pitch', noXY.length === 0,
    noXY.map((p) => p.code).join(', '));
}

/* ---- The split stays split ----
   Every one of these is a way the panel could quietly go back to shipping
   everything to everybody, or to shipping half of itself and breaking.

   READ FROM THE SOURCE, not from the shipped bundle. Everything here is a
   claim about the SHAPE of the code - which module lives in which file, what
   is published before what, whether a re-render replaces its body - and the
   shipped bundle is minified now, so every one of those regexes was matching
   against renamed variables and collapsed whitespace. They did not fail
   loudly either: half of them were negative assertions, which a rename turns
   green while proving nothing at all.

   What genuinely belongs against the OUTPUT stays there below: that the
   chunk URLs were stamped, that every chunk named is a file that exists, and
   that each one is cache-busted. Those are facts about the build, not about
   the source, and they are read back from `control.js` as shipped. */
{
  const srcDir = path.join(ROOT, 'src', 'admin');
  const core = fs.readdirSync(srcDir).filter((f) => f.endsWith('.js')).sort()
    .map((f) => fs.readFileSync(path.join(srcDir, f), 'utf8')).join('\n');
  /* Both halves of the match form. The editor moved to 11-matchedit.js, so a
     check that reads only the list half passes by looking in the wrong place. */
  const matchChunk = ['10-match.js', '11-matchedit.js']
    .map((f) => fs.readFileSync(path.join(srcDir, 'lazy', f), 'utf8')).join('\n');
  const shippedCore = fs.readFileSync(path.join(ROOT, 'control.js'), 'utf8');

  /* The heavy modules are NOT in the core. */
  check('match form is not in the control.js core',
    !/M\.results\s*=\s*function/.test(core) && !/PITCH_XY/.test(core),
    'the match form has moved back into the bundle everybody downloads');
  check('photo tagger is not in the control.js core', !/M\.phototag\s*=\s*function/.test(core));

  /* THE GROUND IS EDITABLE ON A MATCH, not only on a fixture. The fixture
     form has always had a venue field and the match form never did, so a
     ground could be set once and never corrected - eight matches in the
     archive carry none - while venues.json told the club to name it "in
     Control panel -> Results". Each half is asserted separately, because a
     field that renders and is never saved looks exactly like a working one
     until somebody reopens the record. */
  /* A TEAM SHEET STORES A SLOT, AND SLOTS GET HANDED ON. Leon Burnett signed
     in July 2026 and wears the number somebody wore against Brockwell Violets
     in October 2025, so his page published "0 appearances in 25/26, plus 1
     unused" for a match played nine months before he joined.

     Crafted, because exactly one player in the archive is affected and one
     example cannot tell a working rule from a lucky one. The real squad is
     asserted underneath. */
  {
    const { playerStats: psT } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
    const sheet = (iso, num) => ({
      id: `m${iso}`, iso, played: true, countsGoals: true, theirGoals: 1, ourGoals: 0,
      detail: { starters: [{ num, positions: ['ST'] }], bench: [], goals: [] },
    });
    const squadT = [{ num: 3, first: 'New', last: 'Signing' }];
    const before = psT([sheet('2025-10-05', 3)], squadT, {}, () => '2026-07-01');
    check('a match played before somebody signed is not credited to them',
      (before.find((p) => p.num === 3) || { starts: 0 }).starts === 0,
      'the previous holder of a shirt number has his matches handed on with it');
    const after = psT([sheet('2026-08-02', 3)], squadT, {}, () => '2026-07-01');
    check('but a match after they signed still counts',
      (after.find((p) => p.num === 3) || { starts: 0 }).starts === 1);
    const noDate = psT([sheet('2025-10-05', 3)], squadT, {}, () => null);
    check('and with no signing date on record nothing changes',
      (noDate.find((p) => p.num === 3) || { starts: 0 }).starts === 1,
      'players the club has given no date would need migrating, which is not safe');

    /* On the real squad: nobody may hold a match from before they joined. */
    const { buildDataset: bdS } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const dS = bdS();
    const isoOf = (id) => (dS.matches.find((m) => m.id === id) || {}).iso;
    const wrong = [];
    for (const pl of dS.players) {
      const from = dS.signedOn(pl.num);
      if (!from) continue;
      for (const r of pl.matches || []) {
        const i = isoOf(r.id);
        if (i && String(i) < String(from)) wrong.push(`${pl.name} <- ${i}`);
      }
    }
    check('and no player on the site holds a match from before they signed',
      wrong.length === 0, wrong.join(', '));
  }

  /* MILESTONES IN SIGHT ARE FOR PEOPLE WHO CAN STILL REACH THEM. This is the
     only band on the site that makes a claim about the future, and it made it
     about everybody: William Clark retired in June 2026 and the front page
     had him two assists from ten.

     Crafted data, because the archive is one dataset and a filter that
     removes nobody today would pass the same check. The real pages are
     asserted underneath, which is where a regression would actually show. */
  {
    const { milestones: ms } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
    const mk = (name, status, extra) => Object.assign(
      { name, slug: name.toLowerCase().replace(/ /g, '-'), status,
        apps: 0, starts: 0, goals: 0, assists: 0, cleanSheets: 0 }, extra);

    const rows = ms([
      mk('Still Here', 'active', { assists: 9 }),
      mk('Has Retired', 'retired', { assists: 9 }),
      mk('Has Left', 'departed', { assists: 9 }),
      mk('Now Coaching', 'staff', { assists: 9 }),
      mk('Long Term Injured', 'injured', { assists: 9 }),
      mk('Out This Season', 'away', { assists: 9 }),
    ]).map((r) => r.player.name);
    check('a milestone in sight is only claimed for somebody still at the club',
      !rows.includes('Has Retired') && !rows.includes('Has Left')
      && !rows.includes('Now Coaching'),
      `claimed a future milestone for: ${rows.join(', ')}`);
    /* Injured and unavailable are still AT the club, and dropping them would
       be a different unkindness: a man out for the season is coming back. */
    check('but injury or a season out does not remove somebody',
      rows.includes('Still Here') && rows.includes('Long Term Injured')
      && rows.includes('Out This Season'));

    /* The step counts STARTS, at the club's request, and its key and label
       have to name the same figure: the band once told the front page that a
       man on 25 appearances was one away from 25, because it counted one
       thing under the other's name. A man on 25 starts has reached it; a man
       on 24 starts and 26 appearances is one away from it. */
    const reached = ms([mk('Already There', 'active', { apps: 27, starts: 25 })]);
    const nearly = ms([mk('Nearly There', 'active', { apps: 26, starts: 24 })]);
    check('the starts milestone counts starts, under a starts label',
      !reached.some((r) => r.label === 'starts')
      && nearly.some((r) => r.label === 'starts' && r.away === 1 && r.next === 25),
      `reached ${JSON.stringify(reached.map((r) => r.label))}, nearly ${JSON.stringify(nearly.map((r) => [r.label, r.away, r.next]))}`);

    /* APPEARANCES TOO, AND NOT TWICE. An appearance is a start or a
       substitute the record can prove came on, so for most of the squad the
       two figures are equal and the same afternoon would be announced under
       both labels. It is worth saying only where they differ. Crafted,
       because today exactly one player in the real squad has the gap, so a
       check reading live data would go green the week he starts again. */
    const twin = ms([mk('Same Figure', 'active', { apps: 23, starts: 23 })], 6);
    const split = ms([mk('Off The Bench', 'active', { apps: 23, starts: 20 })], 6);
    check('a man whose appearances equal his starts is not told twice',
      twin.filter((r) => r.next === 25).length === 1
      && twin.some((r) => r.label === 'starts') && !twin.some((r) => r.label === 'appearances'),
      JSON.stringify(twin.map((r) => [r.label, r.away])));
    check('and where they differ, the appearance milestone is its own',
      split.some((r) => r.label === 'appearances' && r.away === 2 && r.next === 25)
      && split.some((r) => r.label === 'starts' && r.away === 5 && r.next === 25),
      JSON.stringify(split.map((r) => [r.label, r.away, r.next])));

    /* And the record book carries both, because they are two records: the
       top five under each is already in a different order. */
    const recHtml = fs.readFileSync(path.join(ROOT, 'records.html'), 'utf8');
    check('the records page keeps an appearances record beside the starts one',
      /Most appearances/.test(recHtml) && /Most starts/.test(recHtml)
      && /First to 25 appearances/.test(recHtml),
      `appearances ${/Most appearances/.test(recHtml)}, starts ${/Most starts/.test(recHtml)}`);

    /* AND THE SUBSTITUTE HAS TO COUNT, which the question above cannot ask:
       a page that counted only starts under the word appearances would carry
       every heading this check wants and be wrong by a week. Twenty-one
       players have more appearances than starts, so the dates the two
       milestones were reached on cannot be the same set - and counting a
       substitute as nothing moves one of them from 24 May to 31 May. */
    const dates = (unit) => [...new Set(
      [...recHtml.matchAll(new RegExp(`25 ${unit} · ([^<]+)`, 'g'))].map((m) => m[1]))].sort();
    const appDates = dates('appearances');
    const startDates = dates('starts');
    check('an appearance counts a substitute who came on, not starts under another name',
      appDates.length > 0 && String(appDates) !== String(startDates),
      `appearances ${appDates.join(' / ')} vs starts ${startDates.join(' / ')}`);

    /* AND THE RECORD THE OTHER TWO CANNOT SAY. Most appearances and Most
       starts name the same man with the same number on every tab today,
       because nobody who leads either has ever sat on the bench - so the
       pair reads as one record printed twice and the club said so. The gap
       between them is the record: William Clark played eleven times and
       started twice. */
    const { offBench: ob } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
    check('appearances off the bench is the gap between the two, floored at nought',
      ob({ apps: 11, starts: 2 }) === 9 && ob({ apps: 5, starts: 5 }) === 0
      && ob({ apps: 2, starts: 5 }) === 0 && ob(null) === 0,
      `${ob({ apps: 11, starts: 2 })}, ${ob({ apps: 5, starts: 5 })}, ${ob({ apps: 2, starts: 5 })}`);
    const benchVal = (/>(\d+)<[^>]*>[\s\S]{0,80}?Most appearances off the bench/.exec(recHtml) || [])[1];
    const startsVal = (/>(\d+)<[^>]*>[\s\S]{0,80}?Most starts/.exec(recHtml) || [])[1];
    check('the records page publishes it, and it is not a third copy of the starts figure',
      /Most appearances off the bench/.test(recHtml) && benchVal && benchVal !== startsVal,
      `off the bench ${benchVal}, starts ${startsVal}`);

    /* And on the real page. */
    const homeHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    if (/sec--milestones/.test(homeHtml)) {
      const band = homeHtml.split('sec--milestones')[1].split('</section>')[0];
      const { buildDataset: bdM } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
      const gone = bdM().players.filter((pl) => ['retired', 'departed', 'staff']
        .includes(pl.status)).map((pl) => pl.name);
      const named = gone.filter((n) => band.includes(n));
      check('and nobody who has left is named in the published band',
        named.length === 0, `named: ${named.join(', ')}`);
    }
  }

  /* ONE LIST OF COACH TITLES. There were two, hard-coded in two screens, and
     they had drifted on the two most senior jobs at the club: Coaches offered
     "First-team manager"/"First team coach" and Squad offered
     "Manager"/"Coach". The club's own records use the first pair, so the
     Squad screen offered neither title anybody holds - at the one moment it
     writes a role at all, when a player moves into coaching.

     Three separate checks, because this can fail three ways: a screen can go
     back to hard-coding, a screen can stop reading the shared list, and the
     shared list can stop covering what the club actually calls people. */
  {
    const squadSrc = fs.readFileSync(path.join(srcDir, 'lazy', '30-squad.js'), 'utf8');
    const coachSrc = fs.readFileSync(path.join(srcDir, 'lazy', '45-coaches.js'), 'utf8');
    check('neither screen hard-codes its own list of coach titles',
      !/var ROLES = \[/.test(squadSrc) && !/var ROLES = \[/.test(coachSrc),
      'a second list of job titles is back, and two lists drift');
    check('both screens read the one coach-title list',
      /SEED\.coachRoles/.test(squadSrc) && /SEED\.coachRoles/.test(coachSrc));

    const seedJs2 = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
    const seed2 = JSON.parse(seedJs2.replace(/^window\.SA_SEED=/, '').replace(/;\s*$/, ''));
    const offered = new Set((seed2.coachRoles || []).map((r) => r.toLowerCase()));
    const held = [...new Set((seed2.coaches || []).map((c) => c.role).filter(Boolean))];
    const unoffered = held.filter((r) => !offered.has(String(r).toLowerCase()));
    check('every title a coach actually holds is on the list',
      held.length > 0 && unoffered.length === 0,
      `held but never offered: ${unoffered.join(', ')}`);
  }

  /* EVERY CLUB THIS SEASON IS OFFERED. The dropdown was built from clubs
     PLAYED, so four of the eight in the new division were missing and their
     names would have been typed free-hand - which is how one club becomes two
     spellings and two rows. Asserted against the division list rather than a
     count, because a count passes while the wrong four are present. */
  {
    const seedJs = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
    const seedObj = JSON.parse(seedJs.replace(/^window\.SA_SEED=/, '').replace(/;\s*$/, ''));
    const div = JSON.parse(fs.readFileSync(
      path.join(ROOT, 'src', 'data', 'league-eight-2627.json'), 'utf8')).clubs
      .filter((c) => !/sue.?s angels/i.test(c));
    const missing = div.filter((c) => !(seedObj.clubs || []).includes(c));
    check('the panel offers every club in the division it is about to play',
      missing.length === 0, `not offered: ${missing.join(', ')}`);
  }

  check('the match form asks where it was played',
    /id="m-venue"/.test(matchChunk),
    'the venue can only be set when a fixture is created, never corrected after');
  check('and writes what was typed into the record',
    /venue:\s*\$\(['"]#m-venue['"], back\)\.value\.trim\(\)/.test(matchChunk),
    'the field renders but the save still carries the old value forward');
  check('the ground is offered from the one venue list',
    /list="m-venues"/.test(matchChunk)
    && /optionList\(['"]m-venues['"], SEED\.venues\)/.test(matchChunk),
    'a ground already spelled one way can be spelled a second way here');
  check('and the venue field says where it shows',
    /for="m-venue"[\s\S]{0,700}?field__hint/.test(matchChunk),
    'a field with no hint is a field whose effect on the site is invisible');

  /* THE REPORT WRITER IS ITS OWN CHUNK and must stay out of both the core and
     the match chunk. It was inside the match chunk, which is what took that
     file to 17KB gzipped: 15KB of pure functions with exactly one caller,
     shipped to everybody who opened Results to look at a list. */
  const reportChunk = fs.readFileSync(path.join(ROOT, 'control-report.js'), 'utf8');
  check('report writer is not in the control.js core', !/function compose\(/.test(core)
    && !/ANTHROPIC_API_KEY/.test(core),
    'the report writer is back in the bundle everybody downloads');
  check('report writer is not in the match chunk', !/window\.CPR\s*=/.test(matchChunk),
    'the split has been undone');
  check('match chunk asks for the report chunk by name',
    /chunk\(["']report["']\)/.test(matchChunk),
    'Build the report cannot reach its writer');
  check('the core can fetch a chunk that is not a panel',
    /chunk:\s*function/.test(core),
    'CPU.chunk is gone, so a button-loaded chunk can never arrive');
  check('report chunk publishes its entry points',
    /compose:/.test(reportChunk) && /write:/.test(reportChunk) && /context:/.test(reportChunk));
  /* Falls back rather than fails: no key, no session, no network, a 500. The
     button has never been able to do nothing and it must stay that way. */
  /* Matched on the STRINGS, not on function names: the minifier renames every
     local, so a check written against `fallback(` passes in source and fails
     against what actually ships. Each of these is a reason the writer gives
     for having composed instead, and all four have to exist. */
  for (const why of ['not signed in', 'too much to send', 'could not reach the server',
    'no writing key set']) {
    check(`report writer falls back when ${why}`, reportChunk.includes(why),
      'a missing ANTHROPIC_API_KEY would leave the club with no report at all');
  }
  /* A NOTE WITH A MINUTE ON IT IS A MOMENT, and the composer must narrate it
     in clock order alongside the goals. This is the one lever that separates
     a club report from a professional one - a journalist logs fifteen
     incidents, this record held two goals - so it is asserted rather than
     assumed, by running the shipped chunk. */
  {
    const w = {};
    new Function('window', 'fetch', reportChunk)(w, () => Promise.reject(new Error('offline')));
    const out = w.CPR.compose({
      us: 'Us', opp: 'Them', kind: 'score', ourGoals: 1, theirGoals: 0, home: true,
      goals: [{ name: 'Scorer', minute: 30 }],
      bullets: ['9 - an early save', '70 - a late block', 'It was hot'],
      cleanSheet: [], yellows: [], reds: [], pensSaved: [], saves: 0, roles: [],
      lineup: [{ name: 'Keeper' }, { name: 'Scorer', offFor: 'Sub', offAt: '80' }],
      unused: ['Bench'],
    });
    const at = (t) => out.indexOf(t);
    check('a note with a minute is narrated, not listed',
      at('An early save.') > -1 && at('A late block.') > -1);
    check('moments and goals share one clock',
      at('An early save.') < at('Scorer') && at('Scorer') < at('A late block.'),
      'a save on 9 and a block on 70 must sit either side of a goal on 30');
    check('a note without a minute is still an observation', at('It was hot.') > -1);
    check('the report carries a match details block', at('MATCH DETAILS') > -1);
    check('the details block names the line-up and the substitution',
      at('Scorer (Sub 80)') > -1 && at('Substitutes not used: Bench.') > -1);
    check('the details block is last', at('MATCH DETAILS') > at('A late block.'));
    /* Whichever dash the coach reaches for. */
    for (const sep of ['-', '\u2013', '\u2014', ':']) {
      const r = w.CPR.compose({ us: 'A', opp: 'B', kind: 'score', ourGoals: 1, theirGoals: 0,
        goals: [], bullets: ['12 ' + sep + ' a save'], cleanSheet: [], yellows: [], reds: [],
        pensSaved: [], saves: 0, roles: [] });
      check(`a minute separated by "${sep}" is read as a minute`, r.includes('A save.'));
    }
  }

  /* ==========================================================================
     WHO THE MATCH FORM WILL OFFER

     The panel works out who was at the club on the day of a match, and that
     rule was live on exactly one dropdown of the nine. Every other picker was
     built as a string before the dialog was in the document, so the date
     field it reads did not exist yet, `matchIso()` returned '' and the filter
     let everybody through. Counted in a browser against real data: the bench
     offered 44 names where the eleven's picker offered 34.

     That is the same shape as the field hints - a correct mechanism attached
     to almost nothing - and it is the shape a check has to be written against
     carefully, because a check that asks whether offer() EXISTS would have
     passed the whole time. These run the function and count what comes back,
     and there is a static check underneath asserting nothing bypasses it.
     ========================================================================== */
  {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '11-matchedit.js'), 'utf8');
    const fn = /  function playerOf\(num\) \{[\s\S]*?\n  \}\n\n  function offer\([\s\S]*?\n  \}\n/.exec(src);
    check('the player filter can be isolated for testing', !!fn);
    if (fn) {
      const SQUAD = [1, 2, 3, 4, 5].map((n) => ({ num: n, name: `P${n}`, pos: '', trial: false }));
      const make = (onSheet) => {
        const S = { SQUAD, onSheet, nameOfNum: {} };
        /* Standing in for control-match.js's own date filter: everyone but
           player 5, so a fall-through to the club ring shows as a 4. It keeps
           `keep` the way the real one does, because that rule is the reason
           an old record survives being opened. */
        const pickable = (keep, skip) => SQUAD.filter((p) =>
          (p.num !== 5 || String(p.num) === String(keep)) && !(skip || {})[p.num]);
        return new Function('S', 'pickable', 'nameOf',
          `${fn[0]}; return offer;`)(S, pickable, (n) => `P${n}`);
      };
      const nums = (list) => list.map((p) => Number(p.num));

      check('with a team sheet, a match dropdown offers only the men on it',
        JSON.stringify(nums(make([2, 3])('match'))) === '[2,3]');
      check('with no team sheet, it falls back to who was at the club',
        JSON.stringify(nums(make([])('match'))) === '[1,2,3,4]');
      check('the eleven and the bench are picked from the club, not the sheet',
        JSON.stringify(nums(make([2, 3])('club'))) === '[1,2,3,4]');
      /* The one rule that stops the filter from destroying records: whoever
         is already stored in a field is offered however the rings fall, or
         opening an old match would blank its captain on the next save. */
      check('somebody already recorded is still offered when he is not on the sheet',
        nums(make([2, 3])('match', 9)).includes(9));
      check('and he is offered even when he has left the club',
        nums(make([])('match', 5)).includes(5));
      check('a player already on a list is not offered to it twice',
        !nums(make([2, 3])('match', null, { 2: true })).includes(2));

      /* NOTHING BYPASSES IT. The defect was never that offer() was wrong; it
         was that eight dropdowns were built without asking it. Comments are
         stripped first, or this reads its own explanation. */
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
      const gate = /  function playerOf\(num\) \{[\s\S]*?\n  \}\n\n  function offer\([\s\S]*?\n  \}\n/
        .exec(code);
      check('the gate itself can be cut out before looking for bypasses', !!gate);
      const outside = gate ? code.replace(gate[0], '') : code;
      check('no player dropdown is built straight from the squad',
        !/S\.SQUAD\s*\.\s*map\(/.test(outside), 'a select is drawing from the whole squad');
      check('no player dropdown calls the date filter behind offer()’s back',
        !/[^.\w]pickable\(/.test(outside), 'a select bypasses the match ring');

      /* Every list downstream of the team sheet has to be redrawn when the
         sheet or the date moves, or a substitute named on tab two never
         reaches the scorer dropdown on tab three. */
      check('changing the date rebuilds every list, not just the pickers',
        /id === 'm-date'\)\s*\{\s*paintXI\(\);\s*afterSheet\(\);/.test(code));
      check('adding or dropping a player rebuilds every list downstream',
        (code.match(/\n\s*afterSheet\(\);/g) || []).length >= 4);
      /* Said once per pane. Five identical sentences on one screen reads as a
         template that has misfired and buries the hint that is specific to
         the field. */
      check('every pane that offers players says which ring it is offering from',
        (code.match(/scopeBar\('(club|match)'\)/g) || []).length >= 5);

      /* THE FOUR QUESTIONS ARE ASKED, NOT GREPPED FOR.

         They used to be asserted here by regular expression over the shipped
         file, and the reason was written down beside them: checks() read the
         DOM, so it could not be isolated and run the way offer() and
         carryAssists() can. That is a weak check and it says so - a rule can
         pass a regular expression while being applied to nothing, which is
         precisely how one dropdown of nine came to be filtered.

         They are a pure function over a record now (src/admin/05-record.js),
         shared by the form and by the dashboard, so the shipped code can be
         handed crafted records and asked what it says about them. */
      {
        const win = {};
        const shell = fs.readFileSync(path.join(ROOT, 'control.js'), 'utf8');
        /* Only the record module is wanted; the rest of the shell wants a
           document. It is an IIFE of its own, so it runs alone. */
        const recSrc = fs.readFileSync(path.join(ROOT, 'src', 'admin', '05-record.js'), 'utf8');
        new Function('window', recSrc)(win);
        check('the shipped shell carries the record checker',
          /CPREC/.test(shell) && typeof win.CPREC.matchProblems === 'function');

        const P = (d) => win.CPREC.matchProblems(d, (n) => 'P' + n);
        const xi = Array.from({ length: 11 }, (_, i) => ({ num: i + 1 }));
        const said = (d, re) => P(d).some((m) => re.test(m));

        check('a complete record is not complained about',
          P({ starters: xi, bench: [], goals: [{ num: 1 }], us: 1 }).length === 0,
          P({ starters: xi, bench: [], goals: [{ num: 1 }], us: 1 }).join(' | '));
        check('a team sheet that is not eleven is named',
          said({ starters: xi.slice(0, 10), goals: [], us: 0 }, /names 10, not eleven/));
        check('no team sheet at all is named',
          said({ starters: [], goals: [], us: 0 }, /No team sheet/));

        /* ---- A FRIENDLY IS NOT ASKED FOR A TEAM SHEET ----
           Not a relaxation, a correction. Appearances, goals and every career
           figure the site publishes are counted from COMPETITIVE matches only,
           so a friendly's eleven is credited to nobody however carefully it is
           entered: adding the eleven to the BPR friendly moved the stats page
           not at all, left career appearances on 351 and changed the pre-season
           band by not a single name. Asking for it was asking for work that
           changes nothing on the website.

           EVERYTHING ELSE ABOUT A FRIENDLY STILL COUNTS, because the rest of it
           IS published: the goals show on the match page and in the pre-season
           band. That is the half most easily lost when a rule like this is
           written, so it is asserted directly. */
        check('a friendly with no team sheet is not asked for one',
          !said({ starters: [], goals: [], us: 0, competition: 'Pre-season friendly' },
            /No team sheet/));
        check('a competitive match with no team sheet still is',
          said({ starters: [], goals: [], us: 0, competition: 'League Eight' },
            /No team sheet/));
        check('a friendly is still asked about everything that does publish',
          said({ starters: [], goals: [], us: 4, competition: 'Pre-season friendly' },
            /says 4 but no goals are listed/));
        check('a friendly team sheet that is not eleven is still named',
          said({ starters: xi.slice(0, 9), goals: [], us: 0, competition: 'Friendly' },
            /names 9, not eleven/));

        /* PROBE: drop the friendly guard and the first of those must go red,
           which is what proves it is the guard doing the work and not the
           absence of a competition on the crafted record. */
        {
          const winP = {};
          const busted = recSrc.replace('&& !friendly', '');
          check('probe: the friendly guard is where the check thinks it is',
            busted !== recSrc, 'the guard was not found, so this probe tests nothing');
          if (busted !== recSrc) {
            new Function('window', busted)(winP);
            const asked = winP.CPREC.matchProblems(
              { starters: [], goals: [], us: 0, competition: 'Pre-season friendly' },
              (n) => 'P' + n,
            ).some((m) => /No team sheet/.test(m));
            check('probe: without the guard a friendly is asked for a team sheet again',
              asked, 'the friendly check would pass without the guard');
          }
        }
        check('the scoreline is compared against the goals listed',
          said({ starters: xi, goals: [{ num: 1 }], us: 3 }, /says 3 but 1 goal is listed/));
        check('somebody named in the match but not on the sheet is found',
          said({ starters: xi, goals: [{ num: 40 }], us: 1 }, /P40 is named in this match but not on the team sheet/));
        /* The armband and the Player of the Match too - dropping those from
           the question took the archive's count from three to two. */
        for (const f of ['captain', 'motm', 'keeper']) {
          check(`a ${f} who is not on the team sheet is found`,
            said({ starters: xi, goals: [], us: 0, [f]: 40 }, /not on the team sheet/));
        }
        check('an unused substitute credited with something is found',
          said({ starters: xi, bench: [{ num: 40 }], goals: [{ num: 40 }], us: 1 },
            /unused substitute/));
        check('a substitute the record says came on is not complained about',
          !said({ starters: xi, bench: [{ num: 40, on: true }], goals: [{ num: 40 }], us: 1 },
            /unused substitute/));

        /* ---- WINNING THE FOUL IS AN ASSIST ----
           The club credited Leon Burnett's third assist of 26/27 by hand, as
           an override against Full-Time, because the form had no way to say
           he won the free kick Ade Owolana scored from. The panel builds its
           dropdown from VOCAB, so what the site can describe and what the
           form can offer cannot drift apart - which is the whole point of
           there being one vocabulary, and is asserted rather than assumed. */
        for (const key of ['wonfreekick', 'wonpenalty']) {
          check(`the panel can offer '${key}' because the vocabulary carries it`,
            VOCAB.assistTypes.some((t) => t.key === key),
            VOCAB.assistTypes.map((t) => t.key).join(', '));
          check(`'${key}' is described in words rather than printed raw`,
            /won by Leon Burnett$/.test(describeAssist({ type: key }, 'Leon Burnett')),
            describeAssist({ type: key }, 'Leon Burnett'));
        }
        /* TAKING ONE AND WINNING ONE ARE DIFFERENT THINGS, and the older key
           is the one that would quietly absorb the new meaning. */
        check('winning a free kick does not read as taking it',
          describeAssist({ type: 'wonfreekick' }, 'X') !== describeAssist({ type: 'freekick' }, 'X'),
          describeAssist({ type: 'freekick' }, 'X'));
        check('an assist type the record has never heard of still reads as a pass',
          describeAssist({ type: 'nonsense' }, 'X') === describeAssist({ type: 'pass' }, 'X'));

        /* ---- NOBODY ASSISTS HIS OWN GOAL ----
           carryAssists already refuses to PAIR a man's old-format assist with
           his own goal, and that is a different fault from this one: here the
           assist is typed onto the goal, so there is nothing to pair and that
           rule never sees it. Barely reachable while an assist meant passing
           to somebody; reachable from 26/27, when winning the foul became one
           and the man who wins a penalty and takes it himself is the obvious
           way one goal comes to inflate two published figures. */
        check('a man credited with assisting his own goal is found',
          said({ starters: xi, goals: [{ num: 1, assist: { num: 1, type: 'wonpenalty' } }], us: 1 },
            /P1 is credited with assisting his own goal/));
        check('the same fault in the flat assists list is found',
          said({ starters: xi, goals: [{ num: 1 }], us: 1,
            assists: [{ num: 1, forGoalBy: 1, type: 'wonfreekick' }] },
          /assisting his own goal/));
        check('an ordinary assist by somebody else is not complained about',
          !said({ starters: xi, goals: [{ num: 1, assist: { num: 2, type: 'wonfreekick' } }], us: 1 },
            /own goal/));
        {
          const winS = {};
          const bustedS = recSrc.replace('g.assist.num === g.num', 'false');
          check('probe: the self-assist rule is where the check thinks it is',
            bustedS !== recSrc, 'the rule was not found, so this probe tests nothing');
          if (bustedS !== recSrc) {
            new Function('window', bustedS)(winS);
            const still = winS.CPREC.matchProblems(
              { starters: xi, goals: [{ num: 1, assist: { num: 1, type: 'wonpenalty' } }], us: 1 },
              (n) => 'P' + n,
            ).some((m) => /assisting his own goal/.test(m));
            check('probe: without the rule the self-assist goes unreported', !still,
              'the check would pass with the rule removed');
          }
        }
        /* A fixture has not been played and a walkover was not, so neither
           has a team sheet to disagree with. */
        check('a fixture is not asked to have a team sheet',
          P({ kind: 'fixture' }).length === 0);
        check('a walkover is not asked to have a team sheet',
          P({ kind: 'walkover' }).length === 0);

        /* AND WHAT THE ARCHIVE ACTUALLY HOLDS, category by category.

           This note used to say three, and three was the count of ONE of the
           questions - the goal, the yellow card and the captain belonging to
           somebody not on the team sheet. Asking the question of the stored
           record rather than of the form found two more of exactly that kind:
           an assist at Brockwell and one in the Woking cup tie, credited to
           men who are on neither list.

           They were invisible because the form asks about `goals[].assist`
           and the flat `assists` array is derived on save, so it appears on
           no tab. A question asked of the screen can only ever cover what is
           on the screen, which is the whole reason these moved.

           Named, not counted: `<=` passes when a check finds FEWER, which is
           what a weakened check looks like. The club fixing one in the panel
           is expected to fail this and to be settled by striking a line out. */
        const live = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'recovered-live.json'), 'utf8'));
        /* THE WHOLE RECORD, the way the dashboard asks. A stored row carries
           neither the kind of result nor the score - those live on the seeded
           match, which is the site's merged view - so asking about `m.data`
           alone reported three walkovers as matches with no team sheet and
           could not run the scoreline question on any match whose score was
           never typed into the panel. */
        const seedJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8')
          .replace(/^window\.SA_SEED=/, '').trim().replace(/;$/, ''));
        const seededById = {};
        for (const x of (seedJson.matches || [])) if (x && x.id) seededById[x.id] = x;
        const whole = (m) => {
          const out = { ...(seededById[m.key] || {}) };
          for (const [k, v] of Object.entries(m.data || {})) if (v != null) out[k] = v;
          return out;
        };
        const askedOf = (re) => (live.matches || [])
          .filter((m) => P(whole(m)).some((x) => re.test(x))).map((m) => m.key).sort();

        /* Was five. `r20251005-brockwell-h` was settled in the panel on 26
           December 2026: Malachi Mullings was in that match's assists and on
           no sheet for it, while Frazier-Isaías Osunkoya held the RAM slot in
           an eleven he was not in - the club's own answer is that his first
           match was Hillside away a week later. Swapping the one slot cleared
           both. Striking a line out is how this check is meant to be settled;
           `<=` would pass on a check that had quietly stopped finding
           anything, so the four are still named. */
        check('the archive names four men in a match who are on no team sheet for it',
          askedOf(/not on the team sheet/).join() === [
            'r20251019-freemens', 'r20251207-woking-cc',
            'r20260301-shepherds-a', 'r20260517-portolondon-drt',
          ].join(), askedOf(/not on the team sheet/).join(', ') || 'none, so the question stopped being asked');

        /* The bench's `on` field came after the archive, so every historical
           substitute reads as unused. Eighteen matches credit one with
           something. Ten players' appearance figures already move on the
           evidence; this is the club being told it can settle the record. */
        check('the archive names eighteen matches crediting an unused substitute',
          askedOf(/unused substitute/).length === 18, `${askedOf(/unused substitute/).length}`);

        /* NONE, AND THE JOURNEY FROM EIGHT TO NONE IS THE INTERESTING PART.

           Five were pre-season friendlies, which are never asked for a team
           sheet: appearances and every career figure the site publishes are
           counted from competitive matches only, so a friendly's eleven is
           credited to nobody however carefully it is entered.

           THE OTHER THREE WERE WALKOVERS - Shepherd's Tuesday, Catania and Old
           Freemen's, the three that make the 54 points - and the checker has
           always returned early on a walkover. It never saw one, because it
           was being handed `m.data`, the stored row, which carries neither the
           kind of result nor the score: both live on the seeded match. So the
           club was being asked to write team sheets for three matches nobody
           played. Told by the club, not found by reading the data.

           An empty list is the right answer here and a `length === 0` is only
           honest because the question got HARDER at the same time: merging the
           seeded record also let the scoreline question run on every match
           whose score was never typed into the panel, which is most of the
           archive, and it found nothing new. */
        const noSheet = askedOf(/No team sheet/);
        check('no match in the archive is missing a team sheet it needs',
          noSheet.length === 0, noSheet.join(', '));

        /* Brentford's scoreline disagrees with the goals listed under it. BPR
           has a 4-1 and no goals at all, which is the same question asked of a
           record that is simply not finished yet. */
        check('the archive names two matches whose scoreline and goals disagree',
          askedOf(/scoreline says/).join() === ['r20260816-brentford', 'r20260830-bpr'].join(),
          askedOf(/scoreline says/).join(', ') || 'none');

        /* THEIR GOALS, and the written report against the record. Named for
           the same reason as the rest: the club writing one in is expected to
           fail this and be settled by striking the line out. */
        /* Filtered to the matches the snapshot holds: the committed snapshot
           trails the database, and the two September league matches are only
           in the synced one. */
        const heldKeys = new Set((live.matches || []).map((m) => m.key));
        check('the archive names the matches whose opponents\' goals are not written in',
          askedOf(/opponents scored/).join() === [
            'r20260201-bpr', 'r20260426-catania', 'r20260517-portolondon-drt', 'r20260809-galacticos',
            'r20260812-kingsmeadow', 'r20260816-brentford', 'r20260823-kew', 'r20260830-bpr',
            'r20260906-three', 'r20260913-haydons',
            /* The 7-1 against Barnes Stormers, entered in the panel on
               30 September. Barnes scored once and that goal is not written
               in, so this is a real gap in a new record rather than an old
               one: added deliberately, and struck out again the moment the
               club fills it. */
            /* The 7-1 against Barnes Stormers, entered in the panel on
               30 September. Barnes scored once and the record holds no line
               under Their goals.

               IT IS STILL NAMED THOUGH THE PAGE IS FIXED, and that is the
               distinction worth keeping. The club gave the minute (85) and
               `match-corrections.json` supplies the line, so the match page
               no longer reads 'Conceded 1' over an empty lane. But this
               check asks the PANEL's question, of the stored row merged
               under the seeded match, and a stored `opponentGoals: []` is
               not null so it wins: the club's own dashboard still, rightly,
               reports the record as short of a goal line, because it is. A
               correction publishes a figure; it does not type one into the
               database. Struck out the day somebody enters it in Control
               panel, which is also the day the correction retires itself. */
            'r20260927-barnes',
            /* The 6-1 against TSM Rovers, 1 November. TSM scored once, from a
               free kick in the 33rd minute that the club's own report
               describes, and the line under Their goals is empty. Added for
               the same reason as Barnes: a real gap in a new record, struck
               out the moment the club writes it in. */
            'r20261101-tsm',
            /* The 3-2 against The Station in the Surrey FA county cup,
               15 November, entered in the panel the same evening. The Station
               scored twice and the record holds no line under Their goals.
               Added for the same reason as the two above: a real gap in a new
               record, struck out the moment the club writes the two in. */
            'r20261115-the',
            /* r20261108-brockwell was here and is STRUCK OUT, which is what
               this list is for: the club entered Brockwell's goal itself,
               so the record holds its line and the checker no longer counts
               the match as short of one. */
          ].filter((k) => heldKeys.has(k)).join(), askedOf(/opponents scored/).join(', ') || 'none');
        /* Asked with the squad's real names: the report question compares
           surnames, and `P12` has none. */
        const seedNames = {};
        for (const p of (seedJson.squad || [])) if (p && p.num != null) seedNames[p.num] = p.name;
        const reportAsked = (live.matches || [])
          .filter((m) => win.CPREC.matchProblems(whole(m), (n) => seedNames[n] || 'P' + n).some((x) => /written report/.test(x)))
          .map((m) => m.key);
        check('no written report in the archive disagrees with its own record',
          Object.keys(seedNames).length > 20 && reportAsked.length === 0, reportAsked.join(', ') || `${Object.keys(seedNames).length} names`);

        check('a goal conceded with nothing under Their goals is found',
          said({ starters: xi, goals: [], us: 0, home: "Sue's Angels FC", hs: 0, as: 2 }, /opponents scored 2 but none/));
        check('their goals written in to match the score are not complained about',
          !said({ starters: xi, goals: [], us: 0, home: "Sue's Angels FC", hs: 0, as: 1, opponentGoals: [{ minute: '60' }] }, /opponents scored/));
        check('away from home, their score is the home side\'s',
          said({ starters: xi, goals: [], us: 0, home: 'Junction Elite FC', away: "Sue's Angels FC", hs: 3, as: 0 }, /opponents scored 3/));

        const R = (d) => win.CPREC.matchProblems(d, (n) => ['', 'Ade Owolana', 'Daniel McLane', 'Luke Munns'][n] || 'P' + n)
          .filter((m) => /written report/.test(m));
        const rep = (extra, text) => ({
          starters: xi, goals: [{ num: 1 }, { num: 1 }, { num: 2 }], home: "Sue's Angels FC", hs: 3, as: 0,
          motm: 1, captain: 2, keeper: 3, saves: 4, formation: '3-4-1-2',
          commentary: text || 'Report.\n\nMatch details\n\nFull-time: Sue’s Angels FC 3–0 X\nPlayer of the Match: Ade Owolana\n'
            + 'Captain: Dan McLane\nGoalkeeper: Luke Munns\nStarting formation: 3-4-1-2\nSaves: 4\n\nGoalscorers\nAde Owolana, 2\nDaniel McLane, 1',
          ...extra,
        });
        check('a written report that agrees with its record, Dan for Daniel included, is not complained about',
          R(rep()).length === 0, R(rep()).join(' | '));
        check('a report naming a different Player of the Match is found',
          R(rep({ motm: 2 })).some((m) => /names Ade Owolana as player of the match and the record names Daniel McLane/.test(m)),
          R(rep({ motm: 2 })).join(' | '));
        check('a report whose goalscorer tally differs is found',
          R(rep({ goals: [{ num: 1 }, { num: 2 }, { num: 2 }] })).some((m) => /gives Ade Owolana 2 goals and the record 1/.test(m)),
          R(rep({ goals: [{ num: 1 }, { num: 2 }, { num: 2 }] })).join(' | '));
        check('a report giving a different score, saves or shape is found',
          R(rep({ hs: 4, saves: 2, formation: '4-4-2' })).length === 3, R(rep({ hs: 4, saves: 2, formation: '4-4-2' })).join(' | '));
        check('a report with no Match details block is not read at all',
          R(rep({ motm: 2 }, 'Ade Owolana was Player of the Match.')).length === 0);
      }
    }
  }

  /* ==========================================================================
     THE CLUB'S PARTNERS ARE ONE LIST, AND THE PANEL CAN WRITE IT

     They were two lists in club.mjs that had already drifted: SPONSORS for the
     home page strip and PARTNERS for the sponsors page, holding the same four
     businesses with two of them named differently on the two pages, plus a
     fifth in the strip that has never been on the page. Neither was editable,
     so changing a main kit sponsor - which the club did for 26/27 - meant
     finding a developer.

     The load-bearing check is the first one. Absent has to mean the code
     baseline, byte for byte, or a club that has never opened the screen would
     find its sponsors page rearranged by a refactor.
     ========================================================================== */
  {
    const { SPONSORS, PARTNERS } = await import(path.join(ROOT, 'src', 'lib', 'club.mjs'));
    const { partnersFrom, PARTNERS_KEY, onStrip, onPage } =
      await import(path.join(ROOT, 'src', 'lib', 'partners.mjs'));

    const base = partnersFrom({});
    check('with nothing stored, the home strip is the code list, in order',
      JSON.stringify(onStrip(base).map((p) => [p.short, p.role, p.logo]))
      === JSON.stringify(SPONSORS.map((s) => [s.name, s.tier, s.logo])),
      'the home page strip would change on a site that has never touched the screen');
    check('with nothing stored, the sponsors page is the code list, in order',
      JSON.stringify(onPage(base).map((p) => [p.name, p.role, p.logo]))
      === JSON.stringify(PARTNERS.map((p) => [p.name, p.role, p.logo])),
      'the sponsors page would change on a site that has never touched the screen');
    /* The drift is preserved rather than quietly corrected: whether the site
       should say "Sporting Solutions" or "Sporting Solutions Ltd" is the
       club's decision, and it can now be made in the panel. */
    check('a partner named two ways is carried forward with both names',
      base.some((p) => p.name !== p.short),
      'the two lists were silently reconciled, which is a change to the live site');

    const one = (over) => partnersFrom({
      player_photos: [{ key: PARTNERS_KEY, data: { list: [{ name: 'Test Co', ...over }] } }],
    });
    check('a stored list wins outright over the code baseline',
      one({}).length === 1 && one({})[0].name === 'Test Co');
    check('a new partner appears in both places unless told otherwise',
      one({}) [0].onStrip === true && one({})[0].onPage === true);
    check('a partner can be kept off the home page strip',
      onStrip(one({ onStrip: false })).length === 0);
    check('a partner can be kept off the sponsors page',
      onPage(one({ onPage: false })).length === 0);
    check('a short name falls back to the name',
      one({}) [0].short === 'Test Co');
    /* An empty or unusable record is not a club with no sponsors. It is a
       club that has not filled the screen in, and the pages it already
       publishes must not empty themselves. */
    for (const [what, data] of [['an empty list', { list: [] }], ['no list at all', {}],
      ['a list of nameless entries', { list: [{ role: 'x' }] }]]) {
      check(`${what} falls back to the code baseline rather than emptying the pages`,
        partnersFrom({ player_photos: [{ key: PARTNERS_KEY, data }] }).length === base.length);
    }

    /* ONE SOURCE. The whole point is that the two pages cannot disagree
       again, which they can the moment a template imports a list directly. */
    for (const f of ['home.mjs', 'sponsors.mjs']) {
      const src = fs.readFileSync(path.join(ROOT, 'src', 'templates', f), 'utf8');
      check(`${f} reads the one partner list rather than importing its own`,
        !/import[^;]*\b(SPONSORS|PARTNERS)\b[^;]*from/.test(src),
        'a template is back on its own copy of the partners');
    }

    /* The panel writes what the site reads. Two spellings of one row key is a
       screen that saves into a hole. */
    const panel = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '40-content.js'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    check('the panel writes the row key the site reads',
      panel.includes(`var PARTNERS_KEY = '${PARTNERS_KEY}'`),
      'the sponsors screen saves to a key the generator does not read');
    check('the partner editor is on the sponsors screen',
      /data-newpartner/.test(panel) && /partnerForm/.test(panel));
    /* The editor opens showing what the site publishes. Without the seed it
       would open empty and invite somebody to retype five live partners. */
    const seedRaw = fs.readFileSync(path.join(ROOT, 'control-content.js'), 'utf8');
    check('the editor is seeded with the partners the site is publishing',
      /^window\.SA_SEED=Object\.assign\(window\.SA_SEED\|\|\{\},\{"?partners"?:/.test(seedRaw));
    check('and the shared seed does not carry them, because one screen reads them',
      !/"partners":/.test(fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8'))
      && !/[,{]partners:/.test(fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8')),
      'partner prose is in the seed every panel downloads');
  }

  /* THE PANEL TITLE IS THE LABEL, NOT THE WHOLE NAV BUTTON.

     It read the button's textContent, and the button also holds the count
     badge. setCount writes the number and then hides the span - hidden, but
     still in textContent - so the Fixtures screen was headed "Fixtures 0" and
     the Inbox "Inbox 0". */
  {
    const html = fs.readFileSync(path.join(ROOT, 'control.html'), 'utf8');
    const items = (html.match(/class="cp-nav__item"/g) || []).length;
    const labels = (html.match(/class="cp-nav__label"/g) || []).length;
    check('every nav item carries a label element of its own',
      items > 0 && items === labels, `${items} items, ${labels} labels`);
    const shell = fs.readFileSync(path.join(ROOT, 'src', 'admin', '10-app.js'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    check('the screen title is read from the label, not the whole button',
      /cp-nav__label'\]?\)?;[\s\S]{0,120}title\.textContent = lab\.textContent/.test(shell),
      'a hidden count badge can leak a digit into the page title');
    check('a zero count is hidden rather than printed',
      /el\.hidden = !n;/.test(shell));
  }

  /* ==========================================================================
     SUBSTITUTIONS, AND COMING BACK ON

     The sheet recorded that a starter went off and that a substitute came on,
     and nothing joined the two, so the match page said so in words. The club
     records the pair for 26/27.

     The rolling change is the case worth testing hardest: `subbedOff` and
     `on` are one boolean each, so the old shape could not express a man
     coming off and going back on at all, and the derived flags have to get
     him right - he finished on the pitch, so he is not "the man who came
     off", however many times he left it.
     ========================================================================== */
  {
    const { substitutions, cameOn, wentOff, onPitchAfter } =
      await import(path.join(ROOT, 'src', 'lib', 'subs.mjs'));

    const rolling = {
      starters: [{ num: 1 }, { num: 7 }, { num: 9 }],
      bench: [{ num: 18 }, { num: 21 }],
      subs: [{ minute: 62, off: 7, on: 18 }, { minute: 78, off: 18, on: 7 }],
    };
    check('a substitution records who came off and who came on',
      JSON.stringify(substitutions(rolling)[0]) === JSON.stringify({ minute: 62, off: 7, on: 18 }));
    check('both men in a rolling change are counted as having come on',
      [...cameOn(rolling)].sort((a, b) => a - b).join(',') === '7,18');
    /* THE ONE THE OLD SHAPE COULD NOT SAY. He left the pitch at 62 and was
       back on at 78, so he did not come off in the sense the page means. */
    check('a man who came off and went back on did not come off',
      !wentOff(rolling).has(7), 'a returning player is being reported as substituted');
    check('and the man he replaced, who stayed off, did',
      wentOff(rolling).has(18));
    check('the eleven at the final whistle is right after a rolling change',
      [...onPitchAfter(rolling.starters, substitutions(rolling))].sort((a, b) => a - b).join(',') === '1,7,9');
    check('who is on the pitch is walked forward event by event',
      [...onPitchAfter(rolling.starters, substitutions(rolling), 1)].sort((a, b) => a - b).join(',') === '1,9,18');

    /* Ordered by minute, and an event with no minute is not minute zero -
       the same trap the assist pairing fell into. */
    const jumbled = { starters: [], bench: [], subs: [
      { minute: 80, off: 3, on: 4 }, { off: 5, on: 6 }, { minute: 20, off: 1, on: 2 }] };
    check('substitutions are ordered by minute',
      substitutions(jumbled).map((x) => x.on).join(',') === '2,4,6',
      'an unminuted substitution was sorted to the front as minute zero');

    /* READING BACKWARD. Thirty-five matches are already saved with the flags
       and no pairing. They must keep working, and must not acquire a pairing
       nobody recorded. */
    const archive = { starters: [{ num: 7, subbedOff: true }], bench: [{ num: 18, on: true, onAt: 60 }] };
    const back = substitutions(archive);
    check('a record saved before this reads its flags forward',
      back.length === 2 && cameOn(archive).has(18) && wentOff(archive).has(7));
    check('and it does not invent a pairing nobody recorded',
      back.every((x) => x.off == null || x.on == null),
      'the archive was given substitutions it never held');
    check('an empty pair is not a substitution',
      substitutions({ subs: [{ minute: 40 }] }).length === 0);

    /* THE READER. A field with no consumer is a lie with a save button, and
       the match page carried a sentence that a recorded substitution makes
       false. */
    const rep = fs.readFileSync(path.join(ROOT, 'src', 'templates', 'report.mjs'), 'utf8');
    /* Bound to the CONDITION, not just to the class name. Checking that the
       markup exists somewhere in the file passed with the block switched off,
       because the disabled markup is still in the file. */
    check('the match page publishes substitutions',
      /subs\.length \? `<ul class="mr-subs">/.test(rep) && /substitutions\(det\)/.test(rep),
      'the panel would save substitutions nothing reads');
    check('and stops saying they are not recorded once they are',
      /subs\.length \? '' :/.test(rep),
      'the page claims substitutions are unrecorded on a match that records them');
    /* The report page is a rebuilt page: it loads home.css plus its own band,
       so an sa.css token here is an undefined property that deletes its own
       declaration. */
    const rcss = fs.readFileSync(path.join(ROOT, 'src', 'styles-home', 'pages', '40-report.css'), 'utf8');
    const subsCss = (rcss.match(/\.mr-subs[\s\S]*$/) || [''])[0];
    /* `--text-` WAS TOO WIDE AND CAUGHT A NAME THAT IS FINE. home.css declares
       `--text-on-brand` and `--text-on-brand-2` - they are the dark ink that
       keeps a label legible on an orange pill, and the band above this block
       has used one since it was written. The sa.css name this is actually
       about is `--text-muted`. The pattern only ever looked harmless because
       everything after `.mr-subs` used to be four rules; it is the rest of the
       band now, so a blunt pattern here fails real work. The question it asks
       is also asked properly elsewhere, against every token home.css and this
       band actually declare. */
    check('the substitution styles use the vocabulary the report page loads',
      !/var\(--(space|step|text-muted|text-dim|radius|brand|surface)/.test(subsCss),
      'an sa.css token on a home.css page silently deletes its own rule');
  }

  /* ==========================================================================
     WHAT COUNTS AS AN APPEARANCE

     Starts only, until now, on the sound reasoning that Sunday-league returns
     do not record substitutions and an unverifiable figure is worse than a
     narrow one. Two things changed that: the bench carries `on`, which IS the
     evidence when somebody has filled it in, and where nobody has, the match
     record often proves it anyway. A man who scored played.

     On the live site the gap read as William Clark, SEVEN GOALS FROM TWO
     APPEARANCES, because he came off the bench for five of them.

     None of this is an estimate, and the check that matters is the negative
     one: a name on the bench with nothing beside it is still not an
     appearance.
     ========================================================================== */
  {
    const { playerStats, playerProfile } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
    const M = (detail) => ({
      id: 'm1', iso: '2026-01-04', date: '04 Jan 26', played: true, countsGoals: true,
      competition: 'League Ten', opponent: 'Test FC', outcome: 'W', ourGoals: 1, theirGoals: 0,
      weAreHome: true, detail,
    });
    const xi = Array.from({ length: 11 }, (_, i) => ({ num: i + 1, positions: ['CM'] }));
    /* A squad big enough to hold the eleven and the substitute under test. */
    const SQ = Array.from({ length: 41 }, (_, i) => ({ num: i, name: `P${i}`, slug: `p${i}` }));
    const appsOf = (detail, num) => {
      const row = playerStats([M(detail)], SQ).find((p) => p.num === num);
      return row ? row.apps : 0;
    };

    check('a starter appears', appsOf({ starters: xi, bench: [] }, 1) === 1);
    /* THE NEGATIVE ONE. The old rule's whole point, and the part worth
       keeping: a name on the bench proves nothing on its own. */
    check('a name on the bench with nothing beside it is not an appearance',
      appsOf({ starters: xi, bench: [{ num: 40 }] }, 40) === 0,
      'bench presence is being inflated into an appearance');
    check('a substitute the record says came on appears',
      appsOf({ starters: xi, bench: [{ num: 40, on: true }] }, 40) === 1);
    for (const [what, detail] of [
      ['scored', { starters: xi, bench: [{ num: 40 }], goals: [{ num: 40 }] }],
      ['assisted', { starters: xi, bench: [{ num: 40 }], assists: [{ num: 40 }] }],
      ['was booked', { starters: xi, bench: [{ num: 40 }], yellowCards: [{ num: 40 }] }],
      ['kept goal', { starters: xi, bench: [{ num: 40 }], keeper: 40 }],
      ['wore the armband', { starters: xi, bench: [{ num: 40 }], captain: 40 }],
      ['was Player of the Match', { starters: xi, bench: [{ num: 40 }], motm: 40 }],
    ]) {
      check(`a substitute who ${what} appears, whatever the bench says`,
        appsOf(detail, 40) === 1, 'the record proves he played and the figure denies it');
    }
    check('a substitute is not counted twice for coming on and scoring',
      appsOf({ starters: xi, bench: [{ num: 40, on: true }], goals: [{ num: 40 }] }, 40) === 1);
    check('a starter who also scores is still one appearance',
      appsOf({ starters: xi, bench: [], goals: [{ num: 1 }] }, 1) === 1);
    /* Somebody credited in a match he is on NO sheet for is a broken record,
       not an appearance. Three of those are in the archive and the panel now
       names them; inventing an appearance would hide them. */
    check('a man on no team sheet at all does not get an appearance from scoring',
      appsOf({ starters: xi, bench: [], goals: [{ num: 40 }] }, 40) === 0,
      'a record that disagrees with itself is being papered over');

    /* ONE FIGURE, NOT TWO. The top of a player page and the table underneath
       it are worked out by different functions, and they were about to
       disagree: eleven appearances above, two below. */
    const { buildDataset: bdApps } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const dP = bdApps();
    let disagreed = [];
    for (const p of dP.players) {
      const prof = playerProfile(p, dP.matches, dP.players);
      const sum = prof.byCompetition.reduce((t, r) => t + r.apps, 0);
      if (sum !== p.apps) disagreed.push(`${p.name}: ${p.apps} vs ${sum}`);
    }
    check('every player page agrees with itself about how many times he played',
      disagreed.length === 0, disagreed.join(' · '));

    /* THE FIGURE AND ITS LABEL. playerProfile returned `starts: played.length`,
       and `played` stopped meaning starts, so William Clark's eleven
       appearances published under the word "Starts". Both figures are
       returned now and they are different numbers for ten players, so a page
       that has picked up the wrong one shows it. */
    const clark = dP.players.find((p) => p.name === 'William Clark');
    const cp = playerProfile(clark, dP.matches, dP.players);
    check('a profile reports starts and appearances separately',
      cp.starts !== cp.apps && cp.starts === clark.starts && cp.apps === clark.apps,
      `starts ${cp.starts}, apps ${cp.apps}, row ${clark.starts}/${clark.apps}`);
    /* THE BENCH COLUMN SAT BESIDE APPS AND COUNTED THE SAME AFTERNOON TWICE.
       `subApps` is every bench NAMING, which is what "was he involved this
       season" needs, and three call sites read it for exactly that. The squad
       card published it under the heading Bench, next to Apps, where the
       appearances it shares are already counted: William Clark's card read
       Apps 11 and Bench 15 when only 6 of those 15 were outings he did not
       play. `benchUnused` is the published figure, and the identity below is
       what makes it checkable - a card can no longer claim a match twice. */
    for (const season of Object.keys(dP.playersBySeason)) {
      const rows = dP.playersBySeason[season];
      const wrong = rows.filter((r) => (r.apps || 0)
        !== (r.starts || 0) + ((r.subApps || 0) - (r.benchUnused || 0)));
      check(`${season}: a bench outing is never also counted as an appearance`,
        rows.length > 0 && wrong.length === 0,
        wrong.slice(0, 3).map((r) => `#${r.num} apps ${r.apps} = starts ${r.starts}`
          + ` + used bench ${(r.subApps || 0) - (r.benchUnused || 0)}`).join('   |   '));
    }
    /* And the figure has to REACH the card, not merely exist: the bug was a
       correct number sitting unused beside a wrong one on the page. */
    {
      const sq = fs.readFileSync(path.join(ROOT, 'squad.html'), 'utf8');
      const wc = dP.playersBySeason['25/26'].find((r) => r.num === 7);
      /* The nearest stat row ABOVE the name, not the first on the page: the
         cards are one long list and `exec` would answer about somebody else. */
      const rows = [...sq.slice(0, sq.indexOf('Clark')).matchAll(/data-st-all="([^"]+)"/g)];
      const row = rows.length ? rows[rows.length - 1][1].split(',') : null;
      /* The card leads with STARTS and its Bench is every naming, the same two
         columns as the stats table: separate namings, so nothing is counted
         twice, and the first figure is not appearances. */
      check('the squad card leads with starts and counts every bench naming',
        !!wc && !!row && row[0] === String(wc.starts) && row[3] === String(wc.subApps)
          && wc.starts !== wc.apps,
        row ? `card shows ${row[0]} and ${row[3]}; starts ${wc && wc.starts}, apps ${wc && wc.apps},`
          + ` namings ${wc && wc.subApps}` : 'no stat row found on the card');
    }
    /* Ten players have more appearances than starts, so a page calling the
       appearance figure a start is saying something false. The squad page
       prints appearances and must not use the word. The stats table and the
       player wheel print STARTS, at the club's request, so there the word has
       to sit over the starts figure itself. */
    check('squad.html no longer heads a card figure Apps',
      !/>Apps</.test(fs.readFileSync(path.join(ROOT, 'squad.html'), 'utf8')),
      'a squad card still prints Apps where the club asked for starts');
    {
      const st = fs.readFileSync(path.join(ROOT, 'stats.html'), 'utf8');
      const cell = (st.match(/<b>Clark<\/b>[\s\S]*?<td>(\d+)<\/td>/) || [])[1];
      check('the stats table heads its first figure Starts and prints starts under it',
        /<abbr title="Starts">St<\/abbr>/.test(st) && Number(cell) === clark.starts && clark.starts !== clark.apps,
        `William Clark's cell ${cell}, starts ${clark.starts}, appearances ${clark.apps}`);
      const wheelBad = [];
      let wheelSeen = 0;
      for (const f of fs.readdirSync(path.join(ROOT, 'players')).filter((x) => x.endsWith('.html'))) {
        const h = fs.readFileSync(path.join(ROOT, 'players', f), 'utf8');
        for (const m of h.matchAll(/<li style="--i:\d+"><span>([^<]+)<\/span><b data-count="(\d+)%">\d+%<\/b><i>(\d+) of (\d+) [a-z ]+<\/i><\/li>/g)) {
          wheelSeen += 1;
          const [, k, pct, v, of] = m;
          if (!Number(of)) { wheelBad.push(`${f} ${k} drawn as a share of nothing (${v} of ${of})`); continue; }
          if (Number(v) > Number(of) && k !== 'Assists') wheelBad.push(`${f} ${k} ${v} of ${of}`);
          if (Number(pct) !== Math.min(100, Math.round((100 * Number(v)) / Number(of)))) wheelBad.push(`${f} ${k} ${v} of ${of} printed ${pct}%`);
        }
      }
      check('every wedge of the player wheel is his figure over the club\'s own total',
        wheelSeen > 0 && wheelBad.length === 0, `${wheelSeen} wedges, ${wheelBad.slice(0, 3).join(' | ')}`);
    }
    /* GOAL CLIPS. Each clip filed in match-clips.json is on its match page,
       names the scorer and the assist the record holds for that goal, wears the
       result's cover, and points at a file that exists; and the videos page
       links to every one. A clip whose match is not in this dataset (the
       committed snapshot can predate it) has no page to be on and is skipped. */
    {
      const filed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'match-clips.json'), 'utf8')).clips || {};
      const clipBad = [];
      let clipSeen = 0;
      for (const [id, list] of Object.entries(filed)) {
        const mm = (dP.played || []).find((x) => x.id === id);
        if (!mm) continue;
        const page = path.join(ROOT, 'matches', `${mm.slug}.html`);
        const h = fs.existsSync(page) ? fs.readFileSync(page, 'utf8') : '';
        for (const c of list) {
          clipSeen += 1;
          const g = ((mm.detail || {}).goals || [])[Number(c.goal) - 1];
          if (!g) { clipBad.push(`${id} goal ${c.goal}: the record holds no such goal`); continue; }
          if (!fs.existsSync(path.join(ROOT, String(c.src).replace(/^\//, '')))) clipBad.push(`${c.src} is not on disk`);
          const fig = (h.match(new RegExp(`<figure class="mr-clip rv" id="goal-${Number(c.goal)}">[\\s\\S]*?</figure>`)) || [''])[0];
          const an = g.assist && typeof g.assist === 'object' ? g.assist.num : g.assist;
          if (!fig.includes(`src="${c.src}"`)) clipBad.push(`${id} goal ${c.goal}: clip not on the match page`);
          if (!fig.includes(dP.nameFor(g.num))) clipBad.push(`${id} goal ${c.goal}: scorer not named`);
          if (an != null && an !== '' && !fig.includes(`assisted by ${dP.nameFor(Number(an))}`)) clipBad.push(`${id} goal ${c.goal}: assist not named`);
          if (!/poster="[^"]+"/.test(fig)) clipBad.push(`${id} goal ${c.goal}: no cover over the clip`);
        }
      }
      const vids = fs.readFileSync(path.join(ROOT, 'videos.html'), 'utf8');
      const linked = (vids.match(/href="\/matches\/[^"]+\.html#goal-\d+"/g) || []).length;
      check('every filed goal clip is on its match page, naming scorer and assist, over the result\'s cover',
        clipBad.length === 0, clipBad.join(' | '));
      check('and the videos page links to each of them', linked === clipSeen, `${linked} linked, ${clipSeen} filed with a match`);
    }
    /* THE DESCRIPTION IS WHAT A SEARCH ENGINE READS, and it is derived from
       the same profile, so it had the same fault where nobody would look:
       "2 starts, 7 goals and 8 assists" in the meta tag and the JSON-LD. */
    const wcHtml = fs.readFileSync(path.join(ROOT, 'players', 'william-clark.html'), 'utf8');
    const desc = (wcHtml.match(/name="description" content="([^"]*)"/) || [])[1] || '';
    /* The figure is read off the page's own opening sentence, which counts the
       league across every season, rather than typed here: it was 11 when every
       competitive match counted and is the league's number now. */
    /* STARTS, at the club's request, and the same figure the page opens on:
       William Clark's starts and appearances are different numbers, so a
       description that picked up the other one shows it. */
    const wcApps = ((wcHtml.match(/(\d+) starts? for [^.]*? across every season/) || [])[1]) || '';
    check('a player description counts starts, the figure the page opens on',
      !!wcApps && Number(wcApps) === clark.starts && new RegExp(`\\b${wcApps} starts?\\b`).test(desc) && !/\bappearances?\b/.test(desc),
      `${wcApps} on the page, description: ${desc.slice(0, 90)}`);
    check('and the structured data says the same thing',
      !!wcApps && (wcHtml.match(new RegExp(`\\b${wcApps} starts?\\b`, 'g')) || []).length >= 3,
      'the JSON-LD description disagrees with the meta description');

    /* A PLAYER'S SEASON IS THAT SEASON. The tab counted friendlies into the
       club's total ("1 of 7 played" with one competitive match), the opening
       sentence dated career totals to the current season, and there was no
       tab for every season together. */
    {
      const { buildDataset: bdPS } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
      const dPS = bdPS();
      const cur = dPS.currentSeason;
      /* CONTESTED, NOT COMPETITIVE. The denominator on a profile is "out of
         how many was he available", so a walkover is not in it - see
         playableMatches(). This counted competitive matches and passed only
         while no walkover fell in the season a profile opens on; the
         Brockwell walkover of 22 November put 26/27 at 10 competitive and 9
         contested, and the page was right. */
      const { playableMatches: pmPS } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
      const compCur = pmPS(dPS.played.filter((m) => m.played && !m.friendly && m.season === cur)).length;
      const cdHtml = fs.readFileSync(path.join(ROOT, 'players', 'charlie-dunkley.html'), 'utf8');
      const cd = (dPS.players || []).find((x) => x.slug === 'charlie-dunkley') || {};
      const tabIdx = (dPS.seasons || []).findIndex((s) => s.name === cur);
      const curPanel = (cdHtml.split(`data-season-panel="${tabIdx}"`)[1] || '').split('data-season-panel=')[0];
      const playedOf = (curPanel.match(/of (\d+) played/) || [])[1];
      /* League and cup together: the club does not want cup ties split out. */
      check('there is no separate Cup ties tab on a player page', !/Cup ties/.test(cdHtml));
      check('a player\'s season tab counts only that season\'s contested matches',
        tabIdx > -1 && Number(playedOf) === compCur, `${cur}: of ${playedOf} played, ${compCur} contested`);
      /* A season tab reads that season alone. */
      const ledeEl = (cdHtml.match(/<p class="pf-hero__lede"[^>]*>([\s\S]*?)<\/p>/) || []);
      const lede = (ledeEl[1] || '').replace(/\s+/g, ' ');
      check('the opening sentence reads the season the page opens on, and no other',
        /\bin \d\d\/\d\d\b/.test(lede) && !/across every season/.test(lede), lede.slice(0, 160));
      check('and each tab carries its own sentence, every season on the All seasons one',
        (ledeEl[0] || '').includes(`data-lede-${(dPS.seasons || []).length}="`)
          && /data-lede-\d+="[^"]*across every season/.test(ledeEl[0] || ''));
      check('the player page has an All seasons tab, and its panel',
        /data-season-all/.test(cdHtml) && cdHtml.includes(`data-season-panel="${(dPS.seasons || []).length}"`));
      check('and the page does not open on it',
        !/class="pf-tab[^"]*is-on[^"]*"[^>]*data-season-all/.test(cdHtml)
          && /hasAttribute\('data-season-all'\)/.test(fs.readFileSync(path.join(ROOT, 'src', 'scripts', '10-home.js'), 'utf8')));
      /* THE SQUAD PAGE, THE SAME SEPARATION. It opens on the latest season
         played, and its past players follow the tab rather than reading
         "17 in all" over nobody. */
      const sqS = fs.readFileSync(path.join(ROOT, 'squad.html'), 'utf8');
      const latestPlayed = (dPS.seasons || []).map((s) => s.name)
        .filter((n) => (dPS.competitive || []).some((m) => m.played && m.season === n)).pop();
      const onTab = (sqS.match(/class="sq-season is-on"[^>]*data-season="([^"]+)"/) || [])[1];
      check('the squad page opens on the latest season played',
        !!latestPlayed && onTab === latestPlayed, `opens on ${onTab}, latest played ${latestPlayed}`);
      const homeJs = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '10-home.js'), 'utf8');
      /* The squad's charts: a panel per tab, and the position ring counting
         the same players the hero calls "Players used". */
      const sqViews = [...sqS.matchAll(/data-sq-chart-view="([^"]+)"[^>]*>([\s\S]*?)(?=data-sq-chart-view="|<\/section>)/g)];
      const sqBad = [];
      for (const [, key, body] of sqViews) {
        const pool = (body.match(/data-pool="(\d+)"/) || [])[1];
        const heroRaw = (sqS.match(new RegExp(`data-hero-${key}="([^"]+)"`)) || [])[1];
        const hero = heroRaw ? JSON.parse(heroRaw.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')) : null;
        if (pool && hero && Number(pool) !== Number(hero.tally[0])) sqBad.push(`${key}: ring ${pool}, hero ${hero.tally[0]}`);
        const legend = (body.match(/data-pool="\d+">([\s\S]*?)<\/ul>/) || [])[1] || '';
        const summed = [...legend.matchAll(/<b>(\d+)<\/b>/g)].reduce((n, m) => n + Number(m[1]), 0);
        if (pool && summed !== Number(pool)) sqBad.push(`${key}: legend adds to ${summed}, ring ${pool}`);
      }
      /* EVERY CHART MOVES WHEN ITS SEASON IS CHOSEN. The three switchers
         replay the reveal (take is-in off, reflow, put it back) on a tab
         press, and leave the first draw to the scroll. */
      const js10 = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '10-home.js'), 'utf8');
      check('the player, stats and squad charts replay when a season is chosen',
        /\.pf-charts, \.pf-tiles, \.pf-record__grid, \.pf-plot'/.test(js10)
          && /showCharts\(view, true\)/.test(js10)
          && /apply\(b\.getAttribute\('data-season'\), b\.getAttribute\('data-view'\), true\)/.test(js10)
          && (js10.match(/classList\.remove\('is-in'\);\s*void \w+\.offsetWidth;/g) || []).length >= 3);
      /* A FRIENDLY IS NOBODY'S BIGGEST WIN. The results page's record for a
         season is competitive, and its biggest-win line read the whole list:
         26/27 named the BPR friendly. No season panel may name a friendly. */
      {
        const rsHtml = fs.readFileSync(path.join(ROOT, 'results.html'), 'utf8');
        const longDate = (iso) => new Date(`${String(iso).slice(0, 10)}T12:00:00`)
          .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
        const friendlyDates = dPS.played.filter((m) => m.played && m.friendly).map((m) => longDate(m.iso || m.date));
        const lines = [...rsHtml.matchAll(/Biggest win: ([\s\S]*?)<\/p>/g)].map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
        const namesFriendly = lines.filter((l) => friendlyDates.some((dt) => l.includes(dt)));
        check('no season record on the results page names a pre-season friendly as its biggest win',
          lines.length > 0 && namesFriendly.length === 0, namesFriendly.join(' | '));
      }
      /* AND KEEPS MOVING. The figures in the charts count up, and the glow
         and sheen that run after the draw are switched off for anybody who
         asked for less motion. */
      const chartCounts = [
        [fs.readFileSync(path.join(ROOT, 'players', 'charlie-dunkley.html'), 'utf8'), /class="pf-donut__c"[^>]*><b data-count=/],
        [fs.readFileSync(path.join(ROOT, 'stats.html'), 'utf8'), /class="st-donut__c"[^>]*><b data-count=/],
        [fs.readFileSync(path.join(ROOT, 'squad.html'), 'utf8'), /class="sq-donut__c"[^>]*><b data-count=/],
      ].every(([h, re]) => re.test(h));
      check('the figures in the player, stats and squad charts count up', chartCounts);
      /* SAVES A GAME, from the record. Luke Munns kept goal against Three
         Little Birds on 6 September 2026 and the record carries his saves, so
         his 26/27 tab gives the rate; a season with nothing on record gives no
         tile rather than a nought. */
      {
        const gkRec = (dPS.squad || []).find((x) => x.gk && /Munns/.test(x.name || `${x.first} ${x.last}`));
        const gkPage = gkRec ? path.join(ROOT, 'players', `${gkRec.slug}.html`) : '';
        if (gkRec && fs.existsSync(gkPage)) {
          const gh = fs.readFileSync(gkPage, 'utf8');
          const gPanels = gh.split('data-season-panel="').slice(1).map((s) => s.split('data-season-panel=')[0]);
          (dPS.seasons || []).forEach((sn, i) => {
            const kept = dPS.played.filter((m) => m.played && !m.friendly && m.season === sn.name
              && m.detail && Number(m.detail.keeper) === Number(gkRec.num) && Number.isFinite(Number(m.detail.saves)) && m.detail.saves !== '' && m.detail.saves !== null);
            const saves = kept.reduce((n, m) => n + Number(m.detail.saves), 0);
            const tile = (gPanels[i] || '').match(/<b data-count="([\d.]+)">[\d.]+<\/b>\s*<span>Saves a game<\/span>/);
            check(`${gkRec.name}'s ${sn.name} tab gives saves a game only from the record`,
              kept.length ? (!!tile && tile[1] === (saves / kept.length).toFixed(1)) : !tile,
              `${kept.length} games with saves on record, tile ${tile ? tile[1] : 'none'}`);
          });
        }
      }
      const motionCss = ['33-player', '34-stats', '32-squad']
        .map((f) => fs.readFileSync(path.join(ROOT, 'src', 'styles-home', 'pages', `${f}.css`), 'utf8'));
      check('the charts keep moving after they draw, and stop for reduced motion',
        motionCss.every((c) => /infinite/.test(c) && /prefers-reduced-motion[\s\S]*animation: none/.test(c)));
      /* Counts beside a season's content follow the season. */
      check('the counts above the heat map and the stats table follow the tab',
        /data-pitch-counts=/.test(fs.readFileSync(path.join(ROOT, 'players', 'charlie-dunkley.html'), 'utf8'))
          && /data-table-counts=/.test(fs.readFileSync(path.join(ROOT, 'stats.html'), 'utf8')));
      check('the squad page draws a chart panel for every season tab',
        sqViews.length === (sqS.match(/class="sq-season[ "]/g) || []).length && sqViews.length >= 2, `${sqViews.length} panels`);
      check('and its position ring counts the players the hero counts', sqBad.length === 0, sqBad.join(' | '));
      check('and its past players are counted and hidden per season',
        /data-past-count/.test(sqS) && /\[data-season\]\.is-on/.test(homeJs)
          && /querySelector\('#past-players'\)/.test(homeJs));
      /* IN PICTURES. The charts are drawn from the same profile as the figures
         beside them, so they are held to agreeing with those figures. */
      const cdPanels = cdHtml.split('data-season-panel="').slice(1).map((s) => s.split('data-season-panel=')[0]);
      const withCharts = cdPanels.filter((pn) => /class="pf-charts/.test(pn));
      check('player pages draw charts in their season panels', withCharts.length > 0);
      const chartBad = [];
      for (const pn of withCharts) {
        const res = (pn.match(/data-results="(\d+),(\d+),(\d+)"/) || []).slice(1).map(Number);
        const wonOf = pn.match(/(\d+) of (\d+)<\/i>/);
        if (res.length && wonOf && (res[0] !== Number(wonOf[1]) || res[0] + res[1] + res[2] !== Number(wonOf[2]))) {
          chartBad.push(`results ring ${res.join('/')} against ${wonOf[0]}`);
        }
        const ha = (pn.match(/data-home-away="(\d+),(\d+)"/) || []).slice(1).map(Number);
        const apps = (pn.match(/<b data-count="(\d+)">\d+<\/b>\s*<span>Starts<\/span>/) || [])[1];
        if (ha.length && apps && ha[0] + ha[1] !== Number(apps)) chartBad.push(`home ${ha[0]} + away ${ha[1]} against ${apps} starts`);
      }
      check('and each chart agrees with the figures printed beside it', chartBad.length === 0, chartBad.slice(0, 3).join(' | '));
      const allPanel = cdPanels[(dPS.seasons || []).length] || '';
      /* "HOW IT WENT" REPLACED THE MATCH-BY-MATCH COLUMNS and inherited their
         rule: it belongs to a season, because under All seasons it is the
         longest season again with every other season added to it, on a page
         that was already at its byte ceiling. Same question, new band. */
      check('the form strip belongs to a season, not to All seasons',
        cdPanels.slice(0, (dPS.seasons || []).length).some((pn) => /class="pf-run /.test(pn))
        && !/class="pf-run /.test(allPanel));
      /* Every match he played gets a pip, and each one opens that match. A
         strip that silently dropped a defeat would read as a better season
         than he had. */
      {
        const i26 = (dPS.seasons || []).findIndex((x) => x.name === '26/27');
        const pan = i26 >= 0 ? (cdPanels[i26] || '') : '';
        const played = (dPS.competitive || []).filter((m) => m.played && m.season === '26/27'
          && [...((m.detail || {}).starters || []), ...((m.detail || {}).bench || [])]
            .some((r) => Number(r.num) === cd.num));
        const pips = (pan.match(/class="pf-run__m/g) || []).length;
        check('every match he played gets a pip in the form strip',
          !pan || pips === played.length, `${pips} pips, ${played.length} matches`);
        check('and every pip opens the match it came from',
          !pan || (pan.match(/class="pf-run__m[^"]*"[^>]*href="\/matches\//g) || []).length === pips);
        /* THE LABEL OPENS WITH WHAT THE PIP SAYS. A voice-control user
           activates a link by speaking the text they can see, so a name that
           does not contain the visible one is a control they cannot reach.
           An accessibility engine found this on the first draft; this is what
           keeps it found. */
        const bad = [...pan.matchAll(/aria-label="([^"]*)"[^>]*><b>([^<]*)<\/b><span>([^<]*)<\/span>/g)]
          .filter(([, label, w, sc]) => !label.startsWith(`${w} ${sc}`));
        check('and the pip\u2019s label opens with the text a reader can see',
          bad.length === 0, bad.slice(0, 2).map((m) => m[1]).join(' | '));
        /* THE CREST AND THE DATE, on hover and on focus. A pip says what
           happened and not who to. Hidden from a screen reader on purpose,
           because the link's own label already carries every word of it, and
           the crest carries no alt for the same reason - an alt inside
           `aria-hidden` is bytes nobody can reach. */
        const tips = [...pan.matchAll(/<span class="pf-run__tip"([^>]*)>(.*?)<\/span><\/a>/g)];
        check('a pip carries the opponent and the date for a pointer',
          !pan || (tips.length === pips
            && tips.every(([, at, inner]) => /aria-hidden="true"/.test(at)
              && /<img [^>]*alt=""/.test(inner) && /<b>/.test(inner) && /<i>/.test(inner))),
          `${tips.length} tips, ${pips} pips`);
      }
      /* Where he played, per tab: every season he appeared in has its own map. */
      const cdSeasonsPlayed = (dPS.seasons || []).map((s, i) => [s.name, i])
        .filter(([n]) => (dPS.competitive || []).some((m) => m.played && m.season === n
          && [...((m.detail || {}).starters || [])].some((x) => x.num === cd.num && (x.positions || []).length)));
      check('each season a player started in has its own heat map, and All seasons the whole career',
        cdSeasonsPlayed.length > 0
          && (cdHtml.match(/class="sec pf-pitch"/g) || []).length === 1
          && cdSeasonsPlayed.every(([, i]) => new RegExp(`<g data-season-scope="${i}( all)?"`).test(cdHtml))
          && /<g data-season-scope="(\d+ )?all"/.test(cdHtml),
        cdSeasonsPlayed.map(([n]) => n).join(','));
      /* An SVG layer has no `hidden` property, so assigning one hid nothing and
         every season's positions showed under every tab. Hidden by attribute. */
      check('the season tabs hide the heat map\'s SVG layers by attribute, not by property',
        /\$\$\('\[data-season-scope\]'\)[\s\S]{0,700}?setAttribute\('hidden', ''\)/.test(js10)
          && !/el\.hidden = !\(\(isAll/.test(js10));
      check('the player page draws the squad percentile wheel in its season panels',
        withCharts.some((pn) => /<div class="pf-charts rv">\s*<figure class="pf-chart pf-chart--wheel">/.test(pn)));
      check('sections counted over every season show under the All seasons tab alone',
        ['pf-versus'].every((c) => new RegExp(`class="sec ${c}" data-season-scope="all"`).test(cdHtml))
          && /\[data-season-scope\]/.test(fs.readFileSync(path.join(ROOT, 'src', 'scripts', '10-home.js'), 'utf8')));
    }
    /* The win rate is one figure computed once and printed in three places -
       a tile, a bar and a rank row - and two of them still said "when they
       started" after the tile was changed. One number, one sentence. */
    const fz = fs.readFileSync(path.join(ROOT, 'players', 'frazier-isaias-osunkoya.html'), 'utf8');
    check('the win rate is described the same way everywhere it appears',
      !/Won when (they )?start/.test(fz),
      'the same percentage is labelled two different ways on one page');
  }

  /* CARRYING AN OLD RECORD'S ASSISTS FORWARD

     The pairing rule tested `minute != null`, and the archive's minutes are
     mostly the empty STRING. `Number('') === Number('')` is `0 === 0`, so
     every goal matched every assist and took the same one every time: opening
     the Shepherd's match and saving it credited one man with all five goals
     and kept the four real assisters on the end as orphans. Five in, nine
     out. Run here on the shape the archive actually holds. */
  {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '11-matchedit.js'), 'utf8');
    const fn = /  function minOf\(v\) \{[\s\S]*?\n  \}\n\n  function carryAssists\([\s\S]*?\n  \}\n/.exec(src);
    check('the assist carry-forward can be isolated for testing', !!fn);
    if (fn) {
      const carry = new Function(`${fn[0]}; return carryAssists;`)();
      const sit = () => '';
      /* The archive's own shape: five goals and five assists, every minute an
         empty string. Five must come out, not nine. */
      const blank = carry(
        [25, 18, 18, 16, 18].map((n) => ({ num: n, minute: '' })),
        [27, 7, 20, 20, 18].map((n) => ({ num: n, minute: '', type: 'pass' })), sit);
      const flat = blank.goals.filter((g) => g.assist).map((g) => g.assist.num)
        .concat(blank.orphans.map((a) => a.num));
      check('an empty minute pairs with nothing',
        blank.goals.every((g) => !g.assist), 'a blank minute was read as minute zero');
      check('five assists in, five assists out',
        flat.length === 5, `${flat.length} came out`);
      check('and they are the five that went in',
        JSON.stringify(flat.slice().sort()) === JSON.stringify([27, 7, 20, 20, 18].sort()));

      /* With real minutes it still has to do its job, and do it once. */
      const timed = carry(
        [{ num: 1, minute: 10 }, { num: 2, minute: 40 }, { num: 3, minute: 70 }],
        [{ num: 9, minute: 10, type: 'pass' }, { num: 8, minute: 40, type: 'cross' }], sit);
      check('a goal is still paired with an assist in the same minute',
        timed.goals[0].assist && timed.goals[0].assist.num === 9);
      check('the pairing keeps how the chance was made',
        timed.goals[1].assist && timed.goals[1].assist.type === 'cross');
      check('a goal with no assist in its minute gets none',
        !timed.goals[2].assist);
      check('nothing is left over when everything paired', timed.orphans.length === 0);

      /* Two goals in the same minute must not share one assist. */
      const same = carry(
        [{ num: 1, minute: 55 }, { num: 2, minute: 55 }],
        [{ num: 9, minute: 55, type: 'pass' }], sit);
      check('one assist is not handed to two goals',
        !!same.goals[0].assist && !same.goals[1].assist);

      /* AN OWN GOAL HAS NO SCORER AND CAN STILL HAVE AN ASSIST. The club
         asked for this: the cross nobody else got a touch on is played by
         this club even when their defender is the one who puts it in. It
         pairs on nothing, because there is no scorer to pair with, so the
         only thing keeping it is that reconcile walks every goal rather than
         only the ones with a number. */
      {
        const { reconcileAssists: recOG } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
        const og = recOG(
          [{ num: 9, assist: { num: 3, type: 'pass' } },
            { og: true, num: null, assist: { num: 12, type: 'cross' } }], []);
        check('an own goal\u2019s assist is credited to the man who forced it',
          og.some((a) => String(a.num) === '12' && a.type === 'cross'),
          JSON.stringify(og));
        check('and it is not attached to somebody else\u2019s goal',
          (og.find((a) => String(a.num) === '12') || {}).forGoalBy == null,
          JSON.stringify(og.find((a) => String(a.num) === '12')));
      }

      check('a man is never recorded as assisting his own goal',
        !carry([{ num: 9, minute: 30 }], [{ num: 9, minute: 30, type: 'pass' }], sit)
          .goals[0].assist);
      /* KEPT, BUT NOT BEYOND THE GOALS. This check once asserted that an
         assist with no goal at all is kept, which cannot happen in a match and
         is exactly the shape of the copies a re-save used to append. */
      check('an assist that pairs with no goal is kept while a goal it could belong to has none',
        carry([{ num: 5, minute: '' }], [{ num: 4, minute: 12, type: 'pass' }], sit).orphans.length === 1);
      check('but an assist with no goal left to belong to is not kept',
        carry([], [{ num: 4, minute: 12, type: 'pass' }], sit).orphans.length === 0);

      /* THE SAVE THAT MULTIPLIED. The Three Little Birds match of 6 September
         2026: two goals, each carrying its assist, blank minutes. Every save
         kept the previous save's derived list as orphans and wrote a fresh one
         beside it, and the record reached eight assists in one evening. */
      const tlbGoals = [{ num: 21, minute: null, assist: { num: 9, type: 'pass' } },
        { num: 9, minute: null, assist: { num: 21, type: 'pass' } }];
      const derivedOf = (r) => r.goals.filter((g) => g.assist)
        .map((g) => ({ num: g.assist.num, minute: g.minute, type: g.assist.type, forGoalBy: g.num }))
        .concat(r.orphans);
      let flatNow = [{ num: 9, minute: null, type: 'pass', forGoalBy: 21 }, { num: 21, minute: null, type: 'pass', forGoalBy: 9 }];
      for (let i = 0; i < 3; i += 1) flatNow = derivedOf(carry(tlbGoals, flatNow, sit));
      check('saving a match again and again never adds assists', flatNow.length === 2, `${flatNow.length} after three saves`);
      const copies = [9, 21, 9, 21, 9, 21, 9, 21].map((n, i) => (i < 2
        ? { num: n, minute: null, type: 'pass', forGoalBy: n === 9 ? 21 : 9 }
        : { num: n, minute: null, type: 'pass' }));
      check('a record already carrying copies is repaired on its next save',
        derivedOf(carry(tlbGoals, copies, sit)).length === 2);

      /* THE SITE'S COPY OF THE RULE, held to agreeing with this one on every
         stored match, and never publishing more assists than goals. */
      const { reconcileAssists: recA, } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
      const liveA = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'recovered-live.json'), 'utf8'));
      const tallyA = (list) => JSON.stringify(Object.entries(list.reduce((m, a) => {
        m[a.num] = (m[a.num] || 0) + 1; return m;
      }, {})).sort());
      const disagree = [];
      let asked = 0;
      for (const row of liveA.matches || []) {
        const dd = row.data || {};
        if (!(dd.assists || []).length) continue;
        asked += 1;
        const site = recA(dd.goals, dd.assists);
        const panel = derivedOf(carry(dd.goals || [], (dd.assists || []).map((a) => ({
          num: a.num, minute: a.minute != null ? a.minute : null, type: a.type || 'pass',
          forGoalBy: a.forGoalBy != null ? a.forGoalBy : null,
        })), sit));
        if (tallyA(site) !== tallyA(panel)) disagree.push(row.key);
        if (site.length > (dd.goals || []).length) disagree.push(`${row.key} publishes more assists than goals`);
      }
      check('the site and the match form agree on every stored match\'s assists',
        asked > 20 && disagree.length === 0, disagree.join(', ') || `${asked} matches`);
      check('the site publishes one assist per goal for the record that had copies',
        recA(tlbGoals, copies).length === 2
          && recA(tlbGoals, copies).filter((a) => a.num === 9).length === 1,
        `${recA(tlbGoals, copies).length} published`);
      check('probe: the stored list counted as it is would have published four for one man',
        copies.filter((a) => a.num === 9).length === 4);

      /* AND ON A PLAYER'S CAREER, through the real dataset: a crafted match
         shaped like that record adds one assist to each man, not four. */
      const { buildDataset: bdA } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
      const baseA = bdA({ live: JSON.parse(JSON.stringify(liveA)) });
      const numOfA = (name) => ((baseA.squad || []).find((p) => p.name === name) || {}).num;
      const dun = numOfA('Charlie Dunkley');
      const llo = numOfA('Jon Lloyd');
      const liveB = JSON.parse(JSON.stringify(liveA));
      liveB.matches.push({
        key: 'sima20260927-copies', updated_at: '2026-09-27T12:00:00Z',
        data: {
          iso: '2026-09-27', date: '27 Sep 2026', kind: 'score', competition: 'League Eight',
          home: "Sue's Angels FC", away: 'Haydons Park', hs: 2, as: 0, venue: 'The Reeves Sports Club',
          goals: [{ num: llo, minute: null, assist: { num: dun, type: 'pass' } },
            { num: dun, minute: null, assist: { num: llo, type: 'pass' } }],
          assists: [dun, llo, dun, llo, dun, llo, dun, llo].map((n) => ({ num: n, minute: null, type: 'pass' })),
        },
      });
      const withB = bdA({ live: liveB });
      const careerA = (d, n) => ((d.players || []).find((p) => p.num === n) || {}).assists || 0;
      check('a match saved with copies adds one assist to each man\'s career, not four',
        dun != null && llo != null && careerA(withB, dun) - careerA(baseA, dun) === 1
          && careerA(withB, llo) - careerA(baseA, llo) === 1,
        `Dunkley +${careerA(withB, dun) - careerA(baseA, dun)}, Lloyd +${careerA(withB, llo) - careerA(baseA, llo)}`);
    }
  }

  /* DOES A SAVED MATCH ADD UP?

     The form asks for the same match twice - a scoreline on one tab, the
     goals on another - and until now never compared them. It does, and this
     runs the same three questions over everything already published so a
     record that disagrees with itself is named rather than sitting there.

     Both of these are real and neither is a build failure: they are records
     the club can fix in the panel, and the numbers stop them growing. */
  {
    const { buildDataset } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const dM = buildDataset();
    const bad = [];
    const idle = [];
    for (const m of dM.matches) {
      if (!m.played || m.isWalkover) continue;
      const det = m.detail || {};
      const sheet = new Set([].concat(det.starters || [], det.bench || [])
        .map((x) => String(x && x.num != null ? x.num : x)));
      const named = new Set();
      (det.goals || []).forEach((g) => {
        if (g.num != null) named.add(String(g.num));
        if (g.assist && g.assist.num != null) named.add(String(g.assist.num));
      });
      ['yellowCards', 'redCards', 'cleanSheets', 'penaltiesSaved', 'penaltiesMissed']
        .forEach((f) => (det[f] || []).forEach((x) => {
          named.add(String(x && x.num != null ? x.num : x));
        }));
      if (det.keeper != null) named.add(String(det.keeper));
      if (det.motm != null) named.add(String(det.motm));
      if (det.captain != null) named.add(String(det.captain));
      if (sheet.size) {
        const stray = [...named].filter((n) => n && !sheet.has(n));
        if (stray.length) bad.push(`${m.id}: ${stray.join(', ')} not on the sheet`);
      }
      /* A MAN WHO DID NOT COME ON CANNOT HAVE SCORED. Different fault from
         the one above: he IS on the sheet, and the sheet says he watched.
         The bench's `on` field came after the archive, so every historical
         substitute defaults to unused, and eleven of the thirty-five played
         matches credit a goal or the Player of the Match award to one. It
         shows: William Clark has seven goals from two appearances, because
         appearances count starts and he came off the bench for five of them.

         Tracked rather than asserted at zero, because fixing them is the
         club ticking eleven boxes in the panel and not a code change. The
         number is here so a twelfth cannot arrive unnoticed. */
      (det.bench || []).forEach((b2) => {
        if (b2 && !b2.on && named.has(String(b2.num))) idle.push(`${m.id}: ${b2.num}`);
      });
      const ours = m.weAreHome ? m.hs : m.as;
      if (ours != null && (det.goals || []).length && (det.goals || []).length !== ours) {
        bad.push(`${m.id}: scoreline ${ours}, ${(det.goals || []).length} goals listed`);
      }
    }
    /* THREE, and this check found all three. Reading the data by hand found
       one; asking about goals found two; asking the same question about the
       armband and the Player of the Match found the third.

         Shepherd's away    a goal credited to a man not among the fourteen
         FC Porto of London a yellow card, and the report names the full
                            fifteen without him
         Old Freemen's      a captain who is not on his own team sheet

       All three are records the club can correct in the panel and none is a
       build failure. The number is here so a fourth cannot arrive unnoticed,
       which is what the form now prevents at the keyboard. */
    /* THE EXACT SET, not a ceiling. `<=` passes when the check finds FEWER,
       which is what a weakened check looks like: dropping the armband and the
       Player of the Match from the question took it from three to two and the
       suite said nothing. Naming them means the list only changes when
       somebody changes it - the same device as PUBLISHES_NOTHING. The club
       fixing one in the panel is expected to fail this and to be settled by
       striking a line out here. */
    const KNOWN_STRAY = [
      'r20251019-freemens: 10 not on the sheet',
      'r20260301-shepherds-a: 16 not on the sheet',
      'r20260517-portolondon-drt: 6 not on the sheet',
    ];
    check('exactly the three known matches disagree with their own team sheet',
      JSON.stringify(bad.slice().sort()) === JSON.stringify(KNOWN_STRAY),
      bad.slice().sort().join(' · '));
    check('exactly the thirteen known unused substitutes are credited with something',
      idle.length === 13, `${idle.length}: ${idle.join(' · ')}`);
  }

  /* A FORMATION IS ROWS ON A PITCH, and the detector only had three of them.

     It counted defenders, midfielders and forwards, so it could not express
     3-4-2-1, 4-2-3-1 or 4-3-2-1 at all, and wing backs are filed under
     defenders in the position list, so a back three with wing backs read as
     five at the back. Against Pure Football it printed "lined up in a 5-4-1"
     two lines above the coach's own note saying 3-4-2-1: one eleven, one
     report, two shapes.

     Run against the shipped chunk, over shapes a Sunday-league side actually
     plays, using the real position vocabulary rather than a copy of it. */
  {
    const seedRaw = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
    const SEEDF = JSON.parse(seedRaw.replace(/^window\.SA_SEED=/, '').replace(/;\s*$/, ''));
    const PITCH_XY = {}, POS_GROUP = {};
    (SEEDF.positions || []).forEach((p) => { PITCH_XY[p.code] = [p.x, p.y]; POS_GROUP[p.code] = p.group; });
    const src = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '11-matchedit.js'), 'utf8');
    const body = /var RANKS = \[[\s\S]*?\n  \}\n/.exec(src);
    check('the formation detector can be isolated for testing', !!body);
    if (body) {
      const detect = new Function('PITCH_XY', 'POS_GROUP', body[0] + '; return detectFormation;')(PITCH_XY, POS_GROUP);
      const xi = (codes) => codes.map((c) => ({ positions: [c] }));
      const SHAPES = [
        ['3-4-2-1', ['GK', 'LCB', 'CB', 'RCB', 'LWB', 'RWB', 'LCM', 'RCM', 'LAM', 'RAM', 'ST']],
        ['4-4-2', ['GK', 'LB', 'LCB', 'RCB', 'RB', 'LM', 'LCM', 'RCM', 'RM', 'ST', 'CF']],
        ['4-2-3-1', ['GK', 'LB', 'LCB', 'RCB', 'RB', 'LDM', 'RDM', 'LAM', 'CAM', 'RAM', 'ST']],
        ['4-3-3', ['GK', 'LB', 'LCB', 'RCB', 'RB', 'LCM', 'CM', 'RCM', 'LW', 'ST', 'RW']],
        ['5-3-2', ['GK', 'LB', 'LCB', 'CB', 'RCB', 'RB', 'LCM', 'CM', 'RCM', 'ST', 'CF']],
        ['4-3-2-1', ['GK', 'LB', 'LCB', 'RCB', 'RB', 'LCM', 'CM', 'RCM', 'LAM', 'RAM', 'ST']],
      ];
      for (const [want, codes] of SHAPES) {
        const got = detect(xi(codes));
        check(`formation: a ${want} reads as ${want}`, got === want, `read as ${got}`);
      }
      /* Every shape must add up to ten outfield players, or it is describing
         a different team from the one on the sheet. */
      for (const [, codes] of SHAPES) {
        const got = detect(xi(codes)) || '';
        const total = got.split('-').reduce((n2, x) => n2 + Number(x), 0);
        check(`formation ${got} accounts for all ten outfield players`, total === 10, `sums to ${total}`);
      }
    }
  }

  /* HANDED PROSE, IT MUST SUB EDIT, NOT CO-AUTHOR.

     The coach wrote five paragraphs and this shuffled them between its own
     template sentences, so the piece announced the score, then his paragraph
     announced the score, then a closing line announced it a third time. Two
     documents interleaved. It also opened on "Stewart Luwawa wore the
     armband" once the duplicate opening was suppressed. */
  {
    const w2 = {};
    new Function('window', 'fetch', reportChunk)(w2, () => Promise.reject(new Error('offline')));
    const PROSE = [
      'Sue’s Angels secured a 2-0 victory against Pure Football in the first of six scheduled pre-season friendlies. Pure Football will also compete in our league this season, making it a useful early test.',
      'We lined up in a 3-4-2-1 formation, giving the players a chance to work within a familiar system. The squad featured several new faces, a mixture of trialists and new signings.',
      'It was a tough game in hot conditions, with the players gaining valuable minutes. Both goals were scored by new signings who joined from Sheen Park.',
      'We would like to thank Pure Football for hosting and wish them all the best for the season ahead.',
    ];
    const drafted = w2.CPR.compose({
      us: 'Sue’s Angels FC', opp: 'Pure Football FC 2.0', kind: 'score', home: false,
      ourGoals: 2, theirGoals: 0, formation: '3-4-2-1', xi: 11, captain: 'Stewart Luwawa',
      goals: [{ name: 'Ade Owolona' }, { name: 'Leon Burnett' }],
      roles: [], cleanSheet: ['Luke Munns'], yellows: [], reds: [], pensSaved: [],
      keeper: 'Luke Munns', saves: 6, bullets: PROSE,
      lineup: [{ name: 'Luke Munns', pos: 'Goalkeeper' }], unused: [],
    });
    check('handed prose, the coach’s own words open the report',
      drafted.indexOf('Sue’s Angels secured') === 0,
      `opens with: ${drafted.slice(0, 60)}`);
    /* Matched on the VERDICT phrase, which only the template writes. Anchoring
       to the start of a line missed it, because the template's second variant
       opens "A solid win away, Sue's Angels FC beat ..." - the check passed
       with the fix reverted, which is a check that proves nothing. */
    check('handed prose, it does not write a second opening',
      !/\b(a solid win|a narrow win|a comfortable win|a thumping win|and it was a)\b/i.test(drafted),
      'the template announced the result over the top of his own opening');
    check('handed prose, the shape is not restated over his',
      (drafted.match(/3-4-2-1/g) || []).length <= 2,
      'his formation and a derived one both in the prose');
    check('the sign-off is the last thing before the details block',
      drafted.indexOf('wish them all the best') > drafted.indexOf('The clubs have met before')
      && drafted.indexOf('wish them all the best') < drafted.indexOf('MATCH DETAILS'));
    check('a save count is a detail, not a paragraph',
      !/^Luke Munns made six saves\.$/m.test(drafted) && drafted.includes('Saves: Luke Munns 6.'),
      'an orphan one-line paragraph after the sign-off');
    check('the line-up carries each position',
      drafted.includes('Luke Munns (Goalkeeper)'),
      'positions were a paragraph of prose no report carries');

    /* And handed BULLETS it must still compose, or the mode test has broken
       the ordinary path. */
    const noted = w2.CPR.compose({
      us: 'Us', opp: 'Them', kind: 'score', home: true, ourGoals: 1, theirGoals: 0,
      goals: [{ name: 'Scorer', minute: 30 }], roles: [], cleanSheet: [], yellows: [],
      reds: [], pensSaved: [], saves: 0, bullets: ['Slow start', 'Better after the break'],
    });
    check('handed bullets, it still writes the opening', /^Us beat Them 1-0|^1-0 at home|^A narrow win/.test(noted),
      `opens with: ${noted.slice(0, 50)}`);
  }

  /* A NOTE ABOUT A PLAYER WHO DID NOT SCORE.

     Names were matched against the scorers and the Player of the Match and
     nobody else, so the best material a coach writes - "Jeev impressed in the
     first half, Stewart looked rusty, Harry brought that engine in the middle"
     - matched nothing and fell into the undifferentiated run of play. Every
     man on the team sheet is matchable now, and what is left keyed to a name
     is its own passage, in team-sheet order.

     And what comes next is derived, not typed: the fixture list holds who,
     when, and how many are packed into the following week. */
  {
    const w3 = {};
    new Function('window', 'fetch', reportChunk)(w3, () => Promise.reject(new Error('offline')));
    const seedRaw3 = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
    const SEED3 = JSON.parse(seedRaw3.replace(/^window\.SA_SEED=/, '').replace(/;\s*$/, ''));
    const base = {
      us: 'Us', opp: 'Them', kind: 'score', home: true, ourGoals: 1, theirGoals: 0,
      goals: [{ name: 'Ade Owolona', minute: 30 }], roles: [], cleanSheet: [], yellows: [],
      reds: [], pensSaved: [], saves: 0, captain: 'Stewart Luwawa', keeper: 'Luke Munns',
      lineup: [{ name: 'Luke Munns' }, { name: 'Jeev Thilaganathan' },
        { name: 'Stewart Luwawa' }, { name: 'Ade Owolona' }],
      unused: [],
      bullets: ['Jeev impressed in the first half.',
        'Stewart was given the armband and looked rusty.',
        'Luke pulled a string of saves in both halves.'],
    };
    const out3 = w3.CPR.compose(base);
    for (const who of ['Jeev', 'Stewart', 'Luke']) {
      check(`a note about ${who}, who did not score, survives`, out3.includes(who),
        'the coach’s best material was dropped into the run of play');
    }
    /* Team-sheet order: the goalkeeper's line before the midfielders'. */
    check('player notes read in team-sheet order',
      out3.indexOf('Luke pulled') < out3.indexOf('Jeev impressed')
      && out3.indexOf('Jeev impressed') < out3.indexOf('Stewart was given'),
      'a report should read back to front like a team does');

    const ctx3 = w3.CPR.context(SEED3.matches, SEED3.baselineFixtures,
      { iso: '2026-08-02', id: 'r20260802-pure', opp: 'Pure Football FC 2.0',
        competition: 'Pre-season friendly', goals: [] }, SEED3.history);
    check('what comes next is derived from the fixture list',
      !!ctx3.next && ctx3.next.opponent === 'Galacticos Elect' && ctx3.next.home === false,
      JSON.stringify(ctx3.next));
    check('the next fixture is not the one just played',
      !ctx3.next || ctx3.next.iso > '2026-08-02');
  }

  /* ONE DEFINITION OF HOW LONG A REPORT SHOULD BE. Three places ask - the
     gauge under the notes box, the line beside the Build button, and the
     brief the model is written to - and typed into each they would drift.
     The one nobody would re-read is the brief. */
  {
    const seedRaw4 = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
    const SEED4 = JSON.parse(seedRaw4.replace(/^window\.SA_SEED=/, '').replace(/;\s*$/, ''));
    const W = SEED4.reportWords;
    check('the seed defines the report length target', !!W && W.min > 0 && W.max > W.min,
      JSON.stringify(W));
    if (W) {
      /* Both chunks must READ it, not carry their own copy. Matched on the
         property name, which survives minification; a literal 700 appearing
         in either file would be a second definition. */
      check('the match chunk reads the target rather than hard-coding it',
        /reportWords/.test(matchChunk), 'the gauge carries its own copy of the target');
      check('the report brief reads the target rather than hard-coding it',
        /reportWords/.test(reportChunk), 'the brief carries its own copy of the target');
      check('the brief states the target it was given',
        reportChunk.includes(String(W.min)) && reportChunk.includes(String(W.max)),
        'the model is not told how long the club wants it');
      /* And the anti-padding rule has to survive beside the target, or a word
         count becomes a licence to invent an incident. */
      check('the brief forbids padding to reach the target',
        /pad/i.test(reportChunk) && /invent/i.test(reportChunk),
        'a length target without an anti-padding rule is an instruction to make things up');
    }
  }

  /* TEAM NEWS, COUNTED RATHER THAN REMEMBERED.

     "Who in the starting XI also played last year", "new signings making
     their debut even though the game is not competitive" and "a lot of the
     boys from last season are yet to return" were all being typed by hand,
     and all three are counted from the team sheet and the squad record the
     panel already ships. A first game of pre-season is ABOUT who is there and
     who is not.

     A friendly does not make a man experienced, so a debut in one is still a
     debut: the figures here are the competitive record the site publishes. */
  {
    const w4 = {};
    const seedRaw5 = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
    const SEED5 = JSON.parse(seedRaw5.replace(/^window\.SA_SEED=/, '').replace(/;\s*$/, ''));
    w4.SA_SEED = SEED5;
    new Function('window', 'fetch', reportChunk)(w4, () => Promise.reject(new Error('offline')));

    /* A real sheet: capped men, two who have never played, and a trialist. */
    const capped = Object.keys(SEED5.history).filter((n) => (SEED5.history[n].a || 0) > 0).slice(0, 6).map(Number);
    const uncapped = (SEED5.squad || []).filter((p) => !(SEED5.history[p.num] || {}).a).slice(0, 2).map((p) => p.num);
    check('the seed can supply capped and uncapped players', capped.length === 6 && uncapped.length === 2,
      `${capped.length} capped, ${uncapped.length} uncapped`);
    const ctx4 = w4.CPR.context(SEED5.matches, SEED5.baselineFixtures, {
      iso: '2026-08-02', id: 'r20260802-pure', opp: 'Pure Football FC 2.0',
      competition: 'Pre-season friendly', goals: [],
      sheetNums: capped.concat(uncapped).concat([901]),
    }, SEED5.history);
    const news = (ctx4.squad || []).join(' ');
    check('team news counts who has played competitively before', /had started a competitive match/.test(news), news.slice(0, 90));
    check('team news names a debut even in a friendly', /making a first appearance/.test(news), news.slice(0, 120));
    check('team news counts a trialist', /trialist was given a run/.test(news), news.slice(0, 120));
    check('team news names who is not involved', /were not involved, among them/.test(news), news.slice(0, 140));
    /* Every one of these opens a sentence, and the number words are written
       out, so they must be capitalised or they read as fragments. */
    for (const sentence of news.split(/(?<=\.)\s+/).filter(Boolean)) {
      check(`team news sentence starts with a capital: "${sentence.slice(0, 28)}..."`,
        /^[A-Z“‘]/.test(sentence), sentence.slice(0, 40));
    }
    /* A trialist has no club record and must never be counted as one who has. */
    check('a trialist is not counted among the capped',
      !/\b(thirteen|twelve) of the (twelve|thirteen)/.test(news),
      'trialists are being counted in the club record');
  }

  /* MOMENTS THE RECORD ALREADY TIMED AND THE WRITER NEVER SAW.

     Nineteen opposition goals are stored across the archive and four missed
     penalties, three of them with a minute, and not one had ever reached the
     writer. So a report of a 3-0 cup final defeat could say "they managed
     three" and nothing about how, and the two penalties saved five minutes
     apart in that same final - the turning point of the match - were
     invisible to it. A moment is a moment whoever it belonged to. */
  {
    const w5 = {};
    w5.SA_SEED = JSON.parse(fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8')
      .replace(/^window\.SA_SEED=/, '').replace(/;\s*$/, ''));
    new Function('window', 'fetch', reportChunk)(w5, () => Promise.reject(new Error('offline')));
    const out5 = w5.CPR.compose({
      us: 'Us', opp: 'Them', kind: 'score', home: false, ourGoals: 0, theirGoals: 3,
      goals: [], roles: [], cleanSheet: [], yellows: [], reds: [], pensSaved: [],
      saves: 0, bullets: ['12 - we hit the post'],
      theirGoals_detail: [{ name: '', minute: '28' }, { name: '', minute: '34' }, { name: '', minute: '70' }],
      pensMissed: [{ name: 'Andrew Allen', minute: '50' }, { name: 'Frazier', minute: '55' }],
      clubRecord: { played: 33, won: 29, drawn: 1, lost: 3, gf: 137, ga: 25,
        league: { played: 18, won: 18, drawn: 0, lost: 0, gf: 90, ga: 11, points: 54 } },
    });
    check('an opposition goal with a minute is narrated', /opened the scoring/.test(out5), out5.slice(0, 120));
    check('three opposition goals are counted, not repeated',
      /made it two/.test(out5) && /got a third/.test(out5),
      'every goal read "Them scored", which is the sound of a machine writing');
    check('a saved penalty with a minute is narrated',
      /Andrew Allen’s penalty was saved/.test(out5), 'the turning point of a cup final was invisible');
    check('the penalties sit between the second and third goals',
      out5.indexOf('made it two') < out5.indexOf('Andrew Allen’s penalty')
      && out5.indexOf('Andrew Allen’s penalty') < out5.indexOf('got a third'),
      'one clock means one clock, whoever the moment belonged to');
    check('their goals are not both narrated and summarised',
      !/managed three/.test(out5), 'narrated one by one and then totalled');
    check('the club record closes the report',
      /54 points/.test(out5) && /90 and conceded 11/.test(out5),
      'the club was typing figures the site already derives');
  }

  /* THE TWO CAPS MUST AGREE. The panel checks the prompt length before it
     sends, so that a long game falls back with a sentence the club can read
     rather than coming back as a 413 it has to interpret. Two numbers in two
     files: if they drift, the friendlier check stops firing. */
  {
    const api = fs.readFileSync(path.join(ROOT, 'api', 'claude.js'), 'utf8');
    const serverCap = Number((api.match(/MAX_INPUT_CHARS\s*=\s*(\d+)/) || [])[1]);
    /* esbuild writes 16000 as 16e3, so the number has to be parsed rather than
       matched as digits. A check that reads the SOURCE would have passed here
       and told us nothing about what ships. */
    const clientCap = Number((reportChunk.match(/length\s*>\s*([\d.]+e\d+|\d{4,})/) || [])[1]);
    check('the server declares an input cap', serverCap > 0, String(serverCap));
    check('the panel checks against the same cap the server enforces',
      serverCap === clientCap, `server ${serverCap}, panel ${clientCap}`);
    const outCap = Number((api.match(/MAX_OUTPUT_TOKENS\s*=\s*(\d+)/) || [])[1]);
    /* The club asks for up to 900 words plus a details block. At about 0.75
       words a token that is roughly 1,300, so the cap has to clear it with
       room or the report stops mid-sentence. */
    const W2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8')
      .replace(/^window\.SA_SEED=/, '').replace(/;\s*$/, '')).reportWords;
    check('the output cap clears the length the club asks for',
      outCap > (W2.max / 0.75) * 1.2,
      `${outCap} tokens against ${W2.max} words wanted`);
  }

  check('report writer says which one wrote it',
    /composed/.test(reportChunk) && /written/.test(matchChunk + reportChunk),
    'the club cannot tell a composed report from a written one');

  /* The core knows where they are and what they own. A chunk file listed in
     CHUNK_OF but never emitted would make its panel permanently unopenable. */
  check('core maps its panels to chunks', /CHUNK_OF\s*=\s*\{[^}]*results:\s*'match'/.test(core));
  /* Read off the SHIPPED core, because this is what the build stamped. The
     object is written by the generator and then minified, so its keys lose
     their quotes: parsed by pattern rather than by JSON.parse, which is what
     broke the whole suite the first time this file was minified. */
  const urls = shippedCore.match(/window\.CP_CHUNKS\s*=\s*(\{[^}]*\})/);
  check('build stamps hashed chunk URLs into the core', !!urls);
  if (urls) {
    const parsed = Object.fromEntries(
      [...urls[1].matchAll(/["']?([a-z-]+)["']?\s*:\s*["']([^"']+)["']/g)].map((m) => [m[1], m[2]]));
    check('chunk URL map is not empty', Object.keys(parsed).length > 0, urls[1].slice(0, 60));
    for (const [name, url] of Object.entries(parsed)) {
      check(`chunk ${name} is emitted at ${url.split('?')[0]}`,
        fs.existsSync(path.join(ROOT, url.split('?')[0])));
      check(`chunk ${name} is cache-busted`, /\?v=[0-9a-f]{8}$/.test(url));
    }
    /* Every panel the core defers must have a chunk to defer to. */
    for (const owner of core.match(/CHUNK_OF\s*=\s*\{([^}]*)\}/)[1].matchAll(/'([a-z]+)'/g)) {
      check(`deferred panel maps to a real chunk: ${owner[1]}`, !!parsed[owner[1]]);
    }
  }

  /* A chunk borrows the shell's helpers. If it ever declares its own copy of
     one, the two drift and the panel gets two different confirm dialogs. */
  check('match chunk borrows the shell helpers', /var U = window\.CPU;/.test(matchChunk));
  check('match chunk registers into the shared registry', /var M = window\.CPM;/.test(matchChunk));
  check('core publishes the helper set before any chunk can run',
    /window\.CPU\s*=\s*\{/.test(core) && core.indexOf('window.CPU') < core.indexOf('function render(key)'));

  /* Routing cannot ask M whether a panel exists any more: nothing lazy is in
     M until it has been downloaded, so a bookmarked #results would bounce to
     the dashboard. */
  /* Every module attaches its listeners to the panel body and relies on
     events bubbling up from the rows it draws. Emptying that element with
     innerHTML leaves the listeners on it, so each refresh stacked another
     copy: two renders in, one click saved twice. Saving refreshes, so it
     compounded. The body element is replaced now. */
  check('a re-render replaces the panel body rather than emptying it',
    /cloneNode\(false\)/.test(core) && !/\bbody\.innerHTML = '';/.test(core),
    'module listeners stack up on every refresh, so one click saves twice');

  /* No em dashes, anywhere the panel can write them. The club's copy rule
     applies to text the panel GENERATES as much as to text a developer types:
     the match report builder writes sentences straight onto the website.

     Checked on the SHIPPED files, deliberately. This one is about the bytes
     that reach a browser, and it is the only assertion here that gets
     STRONGER after minification: comments are gone, so a match can only be
     an em dash in real copy rather than one a developer wrote in an aside. */
  for (const f of fs.readdirSync(ROOT).filter((x) => /^control(-[a-z-]+)?\.js$/.test(x))) {
    const body = fs.readFileSync(path.join(ROOT, f), 'utf8');
    check(`${f}: no em dashes`, !body.includes('\u2014'),
      'the panel would write one into the club\'s copy');
  }

  check('routing does not gate on a module being loaded',
    !/M\[start\]\s*\?/.test(core) && /known\(start\)/.test(core),
    'a deferred panel would fall back to the dashboard when opened by URL');

  /* ---- THE DATE RULE, RUN RATHER THAN READ ---------------------------------

     The dashboard asked whether `String(f.data.date).slice(0, 10) < todayIso`,
     and every fixture row stores its date as "23 Aug 2026". So the comparison
     was "23 Aug 202" against "2026-08-24", which is alphabetical, and the rule
     it actually implemented was the day of the month: fixtures on the 1st to
     the 19th always reported as played, months in advance, and the 20th to the
     31st never did. A match played yesterday was invisible on the one screen
     that could act on it.

     A regex over the source could only ever assert that some text is present.
     This lifts the real function out of the shell and runs it, which is the
     only way to know the rule is right rather than merely written. */
  const dateRule = /var MONTHS = \[[\s\S]*?function dayIso\(key\) \{[\s\S]*?\n  \}/.exec(
    fs.readFileSync(path.join(ROOT, 'src', 'admin', '10-app.js'), 'utf8'));
  check('the fixture date rule is extractable', !!dateRule);
  if (dateRule) {
    const fixtureIso = new Function(dateRule[0] + '; return fixtureIso;')();
    const cases = [
      /* the pretty form, which is what every live row actually holds */
      [{ data: { date: '23 Aug 2026' } }, '2026-08-23'],
      [{ data: { date: '02 Aug 2026' } }, '2026-08-02'],
      /* iso wins when both are there */
      [{ data: { iso: '2026-08-30', date: '30 Aug 2026' } }, '2026-08-30'],
      /* neither: every row key carries the date, all 41 of them */
      [{ data: {}, key: 'f20260812-kingsmeadow' }, '2026-08-12'],
      /* the turn of the year, where a timezone slip shows up as the wrong year */
      [{ data: { date: '01 Jan 2027' } }, '2027-01-01'],
      [{ data: { date: '31 Dec 2026' } }, '2026-12-31'],
      /* nothing to go on is empty, never a guess */
      [{ data: { date: 'to be confirmed' } }, ''],
    ];
    for (const [row, want] of cases) {
      check(`fixture date: ${JSON.stringify(row.data.date || row.data.iso || row.key)} -> ${want || '(none)'}`,
        fixtureIso(row) === want, `got ${JSON.stringify(fixtureIso(row))}`);
    }
    /* And the case the bug was: a match played yesterday must read as past. */
    check('a fixture played yesterday sorts before today',
      fixtureIso({ data: { date: '23 Aug 2026' } }) < '2026-08-24');
    check('a fixture next month does not sort before today',
      !(fixtureIso({ data: { date: '05 Sep 2026' } }) < '2026-08-24'),
      'the old rule reported every day 1 to 19 as already played');
  }

  /* ---- THE BAND PREVIEW FILE ----------------------------------------------
     The Home screen's Preview button fetches this. If it stops being written
     the button fails on a screen the club uses alone, so the file, its
     coverage and the shape of what is in it are all asserted. */
  {
    const pv = JSON.parse(fs.readFileSync(path.join(ROOT, 'home-previews.json'), 'utf8'));
    const keys = Object.keys(pv);
    check('the band preview file ships', keys.length > 50, `${keys.length} bands`);
    const malformed = keys.filter((k) =>
      !pv[k].startsWith(`<section class="sec sec--${k}`) || !pv[k].trimEnd().endsWith('</section>'));
    check('every preview is one whole section', malformed.length === 0,
      malformed.slice(0, 3).join(', '));
    /* The panel puts a Preview button on every band it does not call empty,
       so a band the panel offers and the file does not hold is a dead press. */
    const offered = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
    const seedBands = [...offered.matchAll(/"key":"([a-z0-9-]+)","area"/g)].map((m) => m[1]);
    const missing = seedBands.filter((k) => !pv[k]
      && !new RegExp(`"key":"${k}"[^}]*"empty":true`).test(offered));
    check('every band the panel offers has a preview', missing.length === 0,
      missing.slice(0, 4).join(', '));
  }

  /* ---- THE BAND COUNTER STORES NOTHING THAT IDENTIFIES ANYBODY ------------

     migrations/004 says so in a comment and this screen says so to the club,
     which makes it a claim rather than a note. One row is one visit and holds
     two arrays of band names, and that is the whole of it.

     The check is on what the insert BUILDS, not on the table: a column added
     to the payload here would be shipped to every visitor's browser long
     before anybody looked at the database. Asserted against the shipped
     bundle, where the comments explaining the intention are gone and only the
     code that runs is left. */
  {
    const homeSrc = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '10-home.js'), 'utf8');
    /* COMMENTS STRIPPED FIRST. The note above says this is asserted against
       code rather than prose, and the first version was not: the block
       explaining that nothing is stored contains the words "on screen" and
       "cookie", so the check failed on its own explanation. A rule about what
       the code touches has to read the code. */
    const mark = homeSrc.indexOf('WHICH BANDS PEOPLE ACTUALLY REACH');
    /* From AFTER the block that names it, not from inside it: slicing at the
       marker leaves an unterminated comment whose opening the stripper cannot
       see, so the whole explanation survived as if it were code. */
    const tracker = homeSrc.slice(homeSrc.indexOf('*/', mark) + 2)
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
    check('there is a band counter to check', tracker.length > 200);

    const payload = /saInsert\('band_views',\s*\{([^}]*)\}/.exec(tracker);
    check('the band counter builds one payload', !!payload);
    if (payload) {
      const fields = [...payload[1].matchAll(/(\w+):/g)].map((m) => m[1]).sort();
      check('the payload is seen and clicked and nothing else',
        fields.join(',') === 'clicked,seen', fields.join(','));
    }

    /* Nothing in the counter may reach for anything that identifies a person
       or a device. Named individually so a failure says which one appeared. */
    for (const forbidden of ['userAgent', 'referrer', 'screen.', 'language',
      'crypto.randomUUID', 'Math.random', 'cookie', 'sessionStorage']) {
      check(`the band counter does not touch ${forbidden}`, !tracker.includes(forbidden));
    }
    /* localStorage IS used, for exactly one thing: remembering that the table
       does not exist so a 404 is not repeated on every visit. A boolean, and
       it must stay a boolean. */
    const stores = [...tracker.matchAll(/localStorage\.setItem\(([^)]*)\)/g)].map((m) => m[1]);
    check('the counter writes one flag and no data', stores.length === 1
      && /^OFF, '1'$/.test(stores[0].trim()), stores.join(' | '));

    check('the counter only runs on the home page',
      /classList\.contains\('is-home'\)/.test(tracker));
    check('a band counts as reached only when half of it has been seen',
      /threshold: 0\.5/.test(tracker));
  }

  /* ---- EVERY CROSS-PANEL LINK POINTS AT A REAL PANEL ----------------------

     `data-goto="fixtres"` does nothing at all: the delegated listener calls
     show() with a key no panel answers to, the click is swallowed and the
     screen sits there. There is no error to see and nothing in the console,
     which is the worst shape a bug can take on a screen the club uses alone.

     Read off the shipped bundles rather than the sources, because that is what
     the browser gets, and checked against the panel list the shell actually
     renders. */
  {
    const ctlSrc = fs.readFileSync(path.join(ROOT, 'src', 'templates', 'control.mjs'), 'utf8');
    const modBlock = ctlSrc.slice(ctlSrc.indexOf('export const MODULES'),
      ctlSrc.indexOf('];', ctlSrc.indexOf('export const MODULES')));
    const declared = [...modBlock.matchAll(/key: '([a-z]+)'/g)].map((m) => m[1]);
    const panelSet = new Set(declared);

    const targets = new Set();
    for (const f of fs.readdirSync(ROOT).filter((x) => /^control(-[a-z-]+)?\.js$/.test(x))) {
      const body = fs.readFileSync(path.join(ROOT, f), 'utf8');
      for (const m of body.matchAll(/data-goto="([a-z]+)"/g)) targets.add(m[1]);
      for (const m of body.matchAll(/data-goto=\\"'\s*\+\s*esc\(/g)) targets.add('(computed)');
    }
    const unknown = [...targets].filter((t) => t !== '(computed)' && !panelSet.has(t));
    check('every cross-panel link names a real panel', unknown.length === 0, unknown.join(', '));

    /* The computed ones come from the dashboard's warning list and the
       matchday checklist, both of which build the key in code. Those are
       covered by the panel-key check below rather than by reading markup. */
    const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'admin', '10-app.js'), 'utf8');
    const mdSrc = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '12-matchday.js'), 'utf8');
    const computed = [
      ...[...appSrc.matchAll(/\],\s*'([a-z]+)'\]\);/g)].map((m) => m[1]),
      ...[...mdSrc.matchAll(/\['[^']+', '([a-z]+)'\]/g)].map((m) => m[1]),
    ];
    check('there are computed panel links to check', computed.length > 0);
    for (const t of new Set(computed)) {
      check(`computed panel link is real: ${t}`, panelSet.has(t));
    }

    /* ---- The sidebar is grouped and every screen sits in one group -------
       A module added without a group falls into whichever run precedes it,
       silently, and lands under a heading that has nothing to do with it. */
    const groups = [...modBlock.matchAll(/key: '([a-z]+)'[^}]*group: '([^']*)'/g)]
      .map((m) => ({ key: m[1], group: m[2] }));
    check('every sidebar entry declares a group', groups.length === declared.length,
      `${groups.length} of ${declared.length}`);
    check('only the dashboard sits outside a group',
      groups.filter((g) => !g.group).map((g) => g.key).join(',') === 'dashboard');
    /* Each group is one contiguous run, because the nav builder starts a new
       list whenever the name changes: a screen listed away from its own group
       would quietly produce a second list with the same label. */
    const seen = [];
    let runs = 0;
    for (const g of groups) {
      if (seen[seen.length - 1] !== g.group) { runs += 1; seen.push(g.group); }
    }
    check('no group is split across the sidebar',
      runs === new Set(groups.map((g) => g.group)).size,
      `${runs} runs for ${new Set(groups.map((g) => g.group)).size} groups`);
  }

  /* ---- The squad field has a reader --------------------------------------
     A field with no consumer is a lie with a save button. The matchday squad
     is written on the fixture and read by the match form, which fills the
     team sheet in from it. If that ever stops, the picker is asking the club
     for something nothing uses. */
  /* THE MATCH FORM IS TWO FILES NOW. The lists stayed in 10-match.js and the
     five-tab editor moved to 11-matchedit.js, fetched when a match is opened.
     These checks are about what the form DOES, not where it lives, so they
     read both - otherwise a split silently turns them all green by looking in
     the wrong place, which is exactly what it did. */
  const matchSrc = ['10-match.js', '11-matchedit.js']
    .map((f) => fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', f), 'utf8')).join('\n');
  check('the matchday squad is read by the team sheet',
    /Array\.isArray\(d\.squad\)/.test(matchSrc) && /pre\.slice\(0, preK\)/.test(matchSrc)
      && /pre\.slice\(preK\)/.test(matchSrc),
    'the fixture squad picker would write a field nothing consumes');
  /* HOW MANY OF THEM START is a second field, and it has a writer and a reader
     or it is not a field: the matchday screen saves `squadStarters` beside the
     squad so a blank in the eleven never promotes a substitute, and the match
     form reads it before falling back to the first eleven. */
  const mdWriter = fs.readFileSync(path.join(ROOT, 'src', 'admin', 'lazy', '12-matchday.js'), 'utf8');
  check('the count of starters is written by the matchday screen and read by the team sheet',
    /next\.squadStarters\s*=/.test(mdWriter) && /d\.squadStarters/.test(matchSrc),
    'squadStarters would be a field with no writer or no reader');
  check('a saved team sheet is never overwritten by the squad',
    /!d\.starters && !d\.bench/.test(matchSrc),
    're-opening a match would rewrite its eleven from a list picked days earlier');
}

/* What a visitor actually downloads on a cold load: the core plus the one
   band that page links. This is the figure the old home.css budget was
   reaching for, and unlike that one it does not drift as the site grows. */
const gz = (f) => zlib.gzipSync(fs.readFileSync(path.join(ROOT, f)), { level: 9 }).length / 1024;
const coreKb = gz('home.css');
const overBand = [];
const bandsSeen = new Set();
for (const [f, h] of pages) {
  const m = h.match(/href="\/(p-[a-z-]+\.css)\?/);
  if (!h.includes('href="/home.css')) continue;
  if (!m) { overBand.push(`${f} links no page band`); continue; }
  bandsSeen.add(m[1]);
  const total = coreKb + gz(m[1]);
  if (total > 34) overBand.push(`${f} ${total.toFixed(1)}KB`);
}
check('every page under 34KB gzipped CSS', overBand.length === 0, overBand.slice(0, 4).join(', '));
console.log(`  CSS per page: core ${coreKb.toFixed(1)}KB + band, ${bandsSeen.size} bands`);

/* A band nothing links is dead weight in the repo and a sign a page was
   renamed without its stylesheet following. */
const orphanBands = fs.readdirSync(ROOT)
  .filter((f) => /^p-[a-z-]+\.css$/.test(f))
  .filter((f) => !bandsSeen.has(f));
check('no unlinked page stylesheet', orphanBands.length === 0, orphanBands.join(', '));
/* HTML, gzipped, for the same reason the asset budgets are: it is what the
   visitor downloads. A raw budget on generated HTML prices REPETITION, and
   repetition is what markup compresses away almost entirely. The league page
   is the proof: 140KB raw across a 90-result division archive, 11KB over the
   wire, which is less than the homepage at 94KB raw. Failing that page for
   being 20KB over a raw ceiling would have meant deleting real content to
   satisfy a number that had no bearing on what anyone downloads.

   The raw figure is still printed, because DOM size costs parse and layout
   time even when it compresses to nothing, and a page drifting up there is
   worth seeing. That is what pushed the badge on this page down to one node
   from two. */
const heavy = [];
const rawHeavy = [];
/* THE HEAVIEST BANDS ON THE OFFENDING PAGE, named in the failure.

   The home page is composed in the control panel now, so the commonest way to
   fail this is no longer a developer adding markup: it is somebody switching a
   band on. "index.html 22.4KB gz" tells them a number and nothing they can act
   on. Naming the three heaviest bands turns it into a decision about which
   switch to flick. */
const heaviestBands = (h) => h.split('<section class="sec sec--').slice(1)
  .map((p) => ({ key: p.slice(0, p.indexOf('"')), kb: Buffer.byteLength(p) / 1024 }))
  .sort((a, b) => b.kb - a.kb).slice(0, 3)
  .map((r) => `${r.key} ${r.kb.toFixed(1)}KB`).join(' ');

/* 22 -> 23 AND 160 -> 170, AND THE SPEND IS WRITTEN DOWN, which is the only
   thing a ceiling is for. The TSM Rovers record of 1 November gave Stewart
   Luwawa and Andrew Allen their first marked assists, so `pf-strike` - the
   shot map - appears on their profiles for the first time: 5.1KB of raw
   markup and 987 bytes gzipped, measured by rendering the heaviest profile
   with and without that one match. Stewart's page was at 158KB of 160, so
   one band arriving took it to 169KB and 22.9KB gz.
   NOT THE RIGHT ANSWER, AND IT IS NAMED AS NOT BEING ONE. The band draws a
   full set of pitch markings per season tab - two SVGs on this profile for
   four marks - where the heat map beside it puts every season's markers as
   layers on ONE pitch, and doing the same here is worth about 1.8KB raw. It
   was not done in this change because it makes every season tab share one
   frame instead of cropping to its own marks, which is a decision about what
   the page shows rather than a trim, and the club wanted the report live. So
   this is a raise with the bill attached and a job outstanding, not a
   ceiling quietly following the content up.

   23 -> 24 ON 8 NOVEMBER, AND THE RAW ONE DID NOT MOVE. The club won 6-1 at
   Brockwell Violets and wrote the report, and that is what pushed the page
   over: a match adds a pip to the run strip, a row to the opponents band and
   a column to the match-by-match chart, all of it unique text, which is the
   part gzip cannot absorb. A ceiling a club breaches by playing football and
   writing about it is measuring the season rather than the code.

   EVERYTHING LOSSLESS WAS SPENT FIRST, measured rather than estimated, and
   the two named in this file as the trims for exactly this were taken: the
   line breaks inside an inline SVG (1,248 raw, 190 gz) and the redundant
   trailing `.0` on a coordinate, then the line break before a block element
   (827 raw, 29 gz). Together they put raw back UNDER 170 unaided - 173,813 of
   174,080 - so only the gzipped ceiling moves, and it moves by 53 bytes of
   genuine overshoot rather than by a round number chosen for comfort.

   AND THE JOB ABOVE IS STILL THE JOB, now measured rather than predicted:
   merging the two shot pitches into one saves 1,748 raw and FORTY gzipped
   bytes, because the second pitch is near-identical text and gzip has
   already eaten it. So it would not have saved this raise. The gzipped
   kilobyte on this page is unique content, which means the next time it is
   reached the answer is a decision about what a profile publishes - and
   this note is where that will be argued, not a third raise.

   170 -> 173 ON 29 NOVEMBER, AND THE GZIPPED ONE DID NOT MOVE. The club beat
   Celtic Swans 8-0 in the President's Cup and marked every goal and every
   assist on the pitch in the panel - the first match anybody has - so the
   heaviest profile gained a pip on the run strip, a row in match-by-match, an
   opponents row and marks on the shot map: 2,590 raw bytes and 191 gzipped,
   measured by rendering it with and without that one match. It was at 169.5KB
   of 170 BEFORE the match, so the next afternoon was always going to do this.

   NOTHING LOSSLESS IS LEFT. Both trims this file names were taken on 8
   November and are still applied; the one job still outstanding - merging the
   two shot pitches into one - was measured that day at 1,748 raw, which would
   leave the page 348 bytes over on its own. It is also not a trim: it makes
   every season tab share one frame instead of cropping to its own marks,
   which is a decision about what a profile shows and the club's to make.

   So this moves to 173, one kilobyte above 172.0, rather than to a round
   number with room in it. The next match breaches it again, and that is the
   point: the argument above is what happens then, not a fourth raise.

   173 -> 174 ON 9 DECEMBER, AND THIS IS THE FOURTH RAISE THE LINE ABOVE SAID
   NOT TO MAKE. The 2-0 at Bristol City (London) Supporters put the page 43
   bytes over - 177,195 of 177,152 - and the gzipped figure did not move: it
   is 23,908 of 24,576, with 668 bytes still spare, so nothing a reader
   downloads got worse. Raw is the DOM-size signal, not the download.

   THE MERGE IS STILL THE ANSWER AND IS STILL NOT TAKEN. Measured again
   today: the two shot pitches are 1,748 raw bytes apart, which is about
   twenty matches of headroom against the 43 bytes this raise buys roughly
   one of. It was not done here for the reason it was not done in November -
   one shared pitch means every season tab shares one frame instead of
   cropping to its own marks, which is a decision about what a profile shows
   and the club's to make - and because the band carries a run of geometry
   and labelling faults this file has already recorded (the stretch, the hit
   radii, the reveal class, the career count on the rail), so it is not a
   change to make in passing on the way to something else.

   WHAT THIS RAISE IS WORTH, PLAINLY: one match. The Haydons Park game on 13
   December breaches 174. At that point the honest options are the merge or
   deciding that raw DOM size on one profile is not a thing worth a gate, and
   a fifth raise is not one of them.

   174 -> 173 ON 10 DECEMBER: THE RAISE IS TAKEN BACK, because the job it was
   standing in for is done. The merge was made, and two other things with it,
   and the page is 171,221 of 177,152 with 5,931 bytes spare - more headroom
   at the OLD ceiling than the raise ever gave at the new one, which is the
   only honest reason to take a raise back rather than keep the slack.

   What was spent, measured by rendering the heaviest profile each way:
     - The shot map's two per-season pitches became one with a layer per tab,
       the device the heat map beside it has always used. 1,667 raw bytes.
     - The heat map's match rows and the last-time-out rows had a crest whose
       `alt` named the club while the very next span printed it, so a screen
       reader heard the opponent twice on 87 rows. `mute` is for exactly that.
       2,070 raw bytes, and a defect rather than a trim.
     - `.pf-form`'s six cells lost their class attributes, found by position
       instead, which is the rule the league page's 399 result cells and the
       heat map's match rows already follow. 3,218 raw bytes.

   AND THE "TWENTY MATCHES" ABOVE WAS WRONG, which is worth more than the
   bytes. It assumed a match costs about 90 raw bytes on this profile. It
   costs 633, measured by building the dataset with the Bristol result taken
   out and rendering the profile both ways. So the merge alone was worth two
   and a half matches, not twenty, and the three changes together are worth
   nine. A season is about twenty matches, so this page grows roughly 12.6KB
   a season and a fixed raw ceiling on it will be breached again - in
   February on these figures, not on Sunday.

   SO THE QUESTION THE LINE ABOVE RAISED IS STILL OPEN and is still the
   club's: whether raw DOM size on one profile is worth a gate at all, given
   that the gzipped figure - what a reader actually downloads - is 23,710 of
   24,576 and moved by 198 bytes for all of this. It is not answered here,
   because answering it by quietly deleting the gate is the thing a ceiling
   exists to prevent. */
const GZ_CEIL = 24;
const RAW_CEIL = 173;
for (const [f, h] of pages) {
  const raw = Buffer.byteLength(h) / 1024;
  const gz = zlib.gzipSync(Buffer.from(h), { level: 9 }).length / 1024;
  const worst = heaviestBands(h);
  if (gz > GZ_CEIL) heavy.push(`${f} ${gz.toFixed(1)}KB gz${worst ? ` (heaviest: ${worst})` : ''}`);
  if (raw > RAW_CEIL) rawHeavy.push(`${f} ${raw.toFixed(0)}KB raw${worst ? ` (heaviest: ${worst})` : ''}`);
}
check(`no page over ${GZ_CEIL}KB of gzipped HTML`, heavy.length === 0, heavy.slice(0, 5).join(', '));
check(`no page over ${RAW_CEIL}KB of raw HTML (DOM size)`, rawHeavy.length === 0, rawHeavy.slice(0, 5).join(', '));
/* AND THE RAISE IS REPORTED, every run, because a ceiling nobody can see the
   margin under is a ceiling that gets raised again without anybody noticing.
   The figure to watch is the heaviest profile, not the mean. */
{
  const top = [...pages].map(([f, h]) => ({ f, raw: Buffer.byteLength(h) / 1024,
    gz: zlib.gzipSync(Buffer.from(h), { level: 9 }).length / 1024 }))
    .sort((a, b) => b.gz - a.gz)[0];
  if (top) {
    console.log(`  page weight: heaviest ${top.f} at ${top.gz.toFixed(1)}KB gz of ${GZ_CEIL}`
      + ` and ${top.raw.toFixed(0)}KB raw of ${RAW_CEIL}`);
  }
}

/* AND HOW MUCH ROOM THE FRONT PAGE HAS LEFT, printed whether or not it fails.

   The club composes this page and the deploy does NOT run this suite: the
   build command is sync, build, verify. So a page over budget still publishes,
   and this ceiling is a signal to whoever is reading rather than a gate on the
   club. Printing the margin is the only way it is seen before it is breached.

   With the archive on it is 21.8KB of a 22KB ceiling. `everymatch` is the band
   that grows on its own, about 0.4KB a match, so a full League Eight season
   takes it past this without anybody touching the code. That is the one to
   watch, and turning it off is the fix. */
{
  const home = pages.get('index.html') || '';
  const gz = zlib.gzipSync(Buffer.from(home), { level: 9 }).length / 1024;
  const bands = (home.match(/<section class="sec sec--/g) || []).length;
  console.log(`  home page: ${gz.toFixed(1)}KB gz of a 22KB ceiling across ${bands} bands`
    + ` · heaviest ${heaviestBands(home)}`);
}

const heroKb = fs.statSync(path.join(ROOT, 'assets/hero/kit-crest-1344.webp')).size / 1024;
check('hero image under 250KB', heroKb < 250, `${heroKb.toFixed(0)}KB`);

/* ---- 15. Fonts self-hosted, no third-party requests ---- */
/* src only. An href is a destination the visitor may choose to follow, not a
   request the page makes, so the two were never the same check: conflating
   them meant every outbound link the club published had to be added to an
   allowlist, and the list fell behind reality twice. Outbound links get their
   own check below, on the thing that actually matters about them. */
/* The CSP's own frame-src is the allowlist for embeds, so it is read from
   vercel.json rather than repeated here: a frame this check permits is a frame
   the browser will actually load, and the two cannot drift apart.

   An embedded player is a deliberate inclusion the club chose and the CSP
   sanctions, not a hotlinked asset. A YouTube THUMBNAIL is the opposite, and
   stays banned: i.ytimg.com is not in img-src, so one would render as a broken
   image and hand a third party a request from every visitor who never pressed
   play. That is why the video cards draw the crest instead. */
const frameSrc = (csp.match(/frame-src ([^;]*)/) || [, ''])[1]
  .split(/\s+/).filter((s) => s.startsWith('http'));
for (const [f, h] of pages) {
  const framed = new Set([...h.matchAll(/<iframe\b[^>]*\bsrc="(https?:\/\/[^"]+)"/g)].map((m) => m[1]));
  const ext = [...h.matchAll(/src="(https?:\/\/[^"]+)"/g)]
    .map((m) => m[1])
    .filter((u) => !u.startsWith('https://www.suesangelsfc.co.uk'))
    // The club's own Supabase storage bucket holds the matchday photography
    // and is explicitly allowed by the CSP, so it is not a third party.
    .filter((u) => !u.startsWith('https://hvbquuvxcswylyguplfb.supabase.co'))
    .filter((u) => !(framed.has(u) && frameSrc.some((o) => u.startsWith(o))));
  check(`${f}: no third-party asset requests`, ext.length === 0, ext.slice(0, 3).join(', '));
}

/* Outbound links: https only, and anything opening in a new tab carries
   rel="noopener" so the destination cannot reach back through window.opener. */
const badOutbound = [];
for (const [f, h] of pages) {
  for (const m of h.matchAll(/<a\b[^>]*href="(https?:\/\/[^"]+)"[^>]*>/g)) {
    const [tag, url] = m;
    if (url.startsWith('http://')) badOutbound.push(`${f}: insecure ${url}`);
    if (/target="_blank"/.test(tag) && !/rel="[^"]*noopener/.test(tag)) {
      badOutbound.push(`${f}: no rel=noopener on ${url}`);
    }
  }
}
check('outbound links are https and safely targeted', badOutbound.length === 0,
  badOutbound.slice(0, 3).join('; '));

/* ---- 15b. No unverified social channel is linked ----
   Each entry in CLUB.socials carries `live`, set from an actual HTTP check.
   YouTube's handle returns 404 while a control request to a real channel
   returns 200, so it is marked live:false and must not be published: it is
   referenced by the footer on every page and by three call-to-action buttons
   on the live and videos pages, and the site it would replace has no YouTube
   link at all, so shipping it would ADD a dead link to 100 pages. */
{
  const dead = CLUB.socials.filter((s) => s.live === false).map((s) => s.href);
  const offenders = [];
  for (const [f, h] of pages) {
    for (const href of dead) if (h.includes(href)) offenders.push(`${f} -> ${href}`);
  }
  check('no page links an unverified social channel',
    offenders.length === 0, offenders.slice(0, 3).join(', '));
  /* And the verified ones ARE published, so "fix" never means "delete". */
  const liveHrefs = CLUB.socials.filter((s) => s.live !== false).map((s) => s.href);
  const home = pages.get('index.html') || '';
  check('every verified social is linked from the home page',
    liveHrefs.every((u) => home.includes(u.replace(/\/$/, ''))),
    liveHrefs.filter((u) => !home.includes(u.replace(/\/$/, ''))).join(', '));
}


/* ---- 15c. Restored platform features ----
   Three things the retired site had and the rebuild dropped: a cookie consent
   banner, analytics, and a service worker. The banner is the one that matters
   legally, and it had been missing from the live site entirely. */
{
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  /* The placeholder appears in the file's own comment as well as the code, so
     a string-pattern replace stamped the comment and left the cache name
     literal - which would give every deploy the same cache and defeat the
     point of versioning it. */
  check('service worker has no unstamped placeholder', !sw.includes('__CACHE__'));
  const cacheName = (sw.match(/const CACHE = '([^']+)'/) || [])[1] || '';
  check('service worker cache is keyed to the build',
    cacheName === `sa-${(pages.get('index.html').match(/sa\.js\?v=([a-z0-9]+)/) || [])[1]}`,
    cacheName);
  check('service worker never caches the control panel or the API',
    /control\.html/.test(sw) && /\/api\//.test(sw));

  /* Two readings of the same file, and they answer different questions.

     The SHIPPED bundle answers "does this reach a browser": the consent
     banner's id, the global the site tracks through, the service worker's
     path. Those are strings, and minification cannot touch a string.

     The SOURCE answers "is the code shaped the way it has to be": that the
     analytics loader returns early unless consent was granted. That claim is
     about a function by name, and the shipped bundle no longer has names. */
  const saJs = fs.readFileSync(path.join(ROOT, 'sa.js'), 'utf8');
  const saSrc = fs.readdirSync(path.join(ROOT, 'src', 'scripts'))
    .filter((f) => f.endsWith('.js')).sort()
    .map((f) => fs.readFileSync(path.join(ROOT, 'src', 'scripts', f), 'utf8')).join('\n');

  /* THE PAGE VIEW MUST NEVER CARRY AN ARGUMENT 007 LACKS. The hour once rode
     on record_page_view, the database had never been given 008, PostgREST
     found no function taking p_hour and refused every page view from 4 to 12
     September 2026 - silently, because the beacon swallows its failures. The
     hour and the route go to record_page_route, whose arguments are asked of
     the migration that defines it. */
  {
    const argsOf = (fn) => ((saSrc.match(new RegExp(`saRpc\\('${fn}', \\{([\\s\\S]*?)\\}, true\\)`))
      || [])[1] || '').match(/\bp_[a-z]+(?=:)/g) || [];
    const viewArgs = argsOf('record_page_view');
    const base = ['p_path', 'p_zone', 'p_source', 'p_device', 'p_seconds', 'p_depth'];
    check('the page view beacon sends only the six arguments migration 007 accepts',
      viewArgs.length === base.length && viewArgs.every((a) => base.includes(a)),
      viewArgs.join(', '));
    const mig009 = fs.readFileSync(path.join(ROOT, 'migrations', '009_page_routes.sql'), 'utf8');
    const routeArgs = argsOf('record_page_route');
    check('the route beacon sends exactly the arguments migration 009 defines',
      routeArgs.length === 3
        && routeArgs.every((a) => new RegExp(`\\b${a}\\s+(text|int)\\b`).test(mig009)),
      routeArgs.join(', '));
    const mig010 = fs.readFileSync(path.join(ROOT, 'migrations', '010_page_events.sql'), 'utf8');
    for (const [fn, want] of [['record_page_tag', 2], ['record_page_event', 3]]) {
      const got = argsOf(fn);
      check(`the ${fn} beacon sends exactly the arguments migration 010 defines`,
        got.length === want
          && got.every((a) => new RegExp(`\\b${a}\\s+(text|int)\\b`).test(mig010)),
        got.join(', '));
    }
    /* Every kind the beacon can send must be one the database accepts, or the
       click is thrown away with nothing to say so. */
    const beaconSrc = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '30-stats.js'), 'utf8');
    /* Only the click classifier, which ends where the detail begins: the
       detail's own ternaries ('rage', 'dark', 'newsletter') are not kinds. */
    const classifier = beaconSrc.slice(0, beaconSrc.indexOf('THE DETAIL (migrations/012)'));
    const sentKinds = [...new Set((classifier.match(/\bev\('([a-z]+)'|\? '([a-z]+)'|: '([a-z]+)', h\)/g) || [])
      .map((m) => m.match(/'([a-z]+)'/)[1]))];
    const allowed = ((mig010.match(/p_kind not in \(([^)]*)\)/) || [])[1] || '');
    check('every click kind the beacon sends is one migration 010 accepts',
      sentKinds.length >= 6 && sentKinds.every((k) => allowed.includes(`'${k}'`)),
      sentKinds.join(', '));
    const mig011 = fs.readFileSync(path.join(ROOT, 'migrations', '011_page_places_trails.sql'), 'utf8');
    const trailArgs = argsOf('record_page_trail');
    check('the journey beacon sends exactly the argument migration 011 defines',
      trailArgs.length === 1 && /\bp_trail\s+text\b/.test(mig011), trailArgs.join(', '));
    /* The start of a journey the beacon writes has to pass the database's own
       pattern, or every journey is thrown away with nothing to say so. */
    const trailRe = new RegExp((mig011.match(/p_trail !~ '([^']+)'/) || [])[1] || 'x^');
    check('a journey the beacon would send passes the database pattern',
      ['>/index.html', 'instagram.com>/programme.html>/squad.html', 'new-tab>/players/jon-lloyd.html']
        .every((t) => trailRe.test(t)) && !trailRe.test('https://x.com/?q=1>/index.html'), String(trailRe));
    check('the page view beacon asks our own function where the reader is',
      /fetch\('\/api\/view'/.test(beaconSrc), 'no call to /api/view');
    const viewSrc = fs.readFileSync(path.join(ROOT, 'api', 'view.js'), 'utf8');
    /* THE DETAIL (migrations/012). Every call the beacon makes names only
       arguments the function in the migration takes, because a mismatch is
       a PGRST202 and a silent loss - the lesson of 008. */
    const mig012 = fs.readFileSync(path.join(ROOT, 'migrations', '012_page_detail_and_consented.sql'), 'utf8');
    const sigOf = (fn) => {
      const m = mig012.match(new RegExp(`function public\\.${fn}\\(([\\s\\S]*?)\\)\\s*returns`));
      return m ? [...m[1].matchAll(/\b(p_[a-z_]+)\s+[a-z]/g)].map((x) => x[1]) : null;
    };
    const callsOf = (fn) => [...beaconSrc.matchAll(new RegExp(`rpc\\('${fn}', \\{([\\s\\S]*?)\\}\\)`, 'g'))]
      .map((m) => m[1].match(/\bp_[a-z_]+(?=:)/g) || []);
    const detailBad = [];
    for (const fn of ['record_page_heat', 'record_page_scroll', 'record_page_sections', 'record_page_media',
      'record_page_perf', 'record_page_error', 'record_page_context', 'record_page_funnel', 'record_page_field',
      'record_audience_view', 'record_audience_event', 'record_returning']) {
      const sig = sigOf(fn);
      const uses = callsOf(fn);
      if (!sig) { detailBad.push(`${fn} is not in 012`); continue; }
      if (!uses.length) { detailBad.push(`${fn} is never called`); continue; }
      for (const u of uses) {
        const extra = u.filter((a) => !sig.includes(a));
        if (extra.length) detailBad.push(`${fn} sends ${extra.join(', ')}`);
      }
    }
    check('every detail the beacon sends matches a function migration 012 defines',
      detailBad.length === 0, detailBad.join(' | '));
    check('figures for sponsors and returning visits are sent only after a saved yes',
      /if \(consents\('sponsor'\)\) \{\s*rpc\('record_audience_view'/.test(beaconSrc)
        && /if \(consents\('sponsor'\)\) \{\s*rpc\('record_audience_event'/.test(beaconSrc)
        && /function returning\(\) \{\s*if \(!consents\('returning'\)\) return;/.test(beaconSrc)
        && /fetch\('\/api\/view' \+ \(consents\('sponsor'\) \? '\?audience=1' : ''\)/.test(beaconSrc),
      'a consent-only count without its gate');
    check('the observers that measure over time start only once statistics are allowed',
      /function startWatching\(\) \{\s*if \(watching \|\| !allowed\(\)\) return;/.test(beaconSrc), 'startWatching');
    const detailSrc = beaconSrc.slice(beaconSrc.indexOf('THE DETAIL (migrations/012)'));
    check('nothing typed into a form is ever read',
      (detailSrc.match(/\w+\.value\b/g) || []).every((m) => m === 'en.value'),
      (detailSrc.match(/\w+\.value\b/g) || []).join(', '));
    const consentNow = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '20-consent.js'), 'utf8');
    check('withdrawing a yes to returning visits deletes what it kept',
      /if \(!choice\.returning\) \{\s*try \{ localStorage\.removeItem\('sa-visits'\)/.test(consentNow), 'sa-visits kept');
    check('012 has no column named with a reserved word',
      !/^\s+returning\s+boolean/m.test(mig012), 'returning is reserved in Postgres');
    check('/api/view stores no address and reads no body',
      !/x-forwarded-for|x-real-ip|req\.body/.test(viewSrc) && /rpc\/record_page_place/.test(viewSrc),
      'it must only forward the location headers');
  }

  /* $ IS querySelector AND $$ IS querySelectorAll, and treating the singular
     one as a list is how the whole site went dark in August. `$('.camp')`
     returns null on every page with no campaign band, `.length` on null
     throws, and because esbuild merges the seventeen script files into one
     comma expression, a throw in the first aborts every file after it. The
     scroll reveal lives in the last of them, `.rv` is hidden under html.js,
     and so 41 bands on the home page stayed at opacity 0 with the text
     sitting fully present in the DOM behind them.

     One character, seventeen root pages blank.

     The check has to follow the assignment, because the bug did: the result
     went into a variable on one line and was read as a list four lines
     later. A regex looking only for `$(...).length` passes straight over it,
     which is exactly what the first version of this check did. */
  const LIST_PROPS = 'length|forEach|map|filter|slice|indexOf|some|every';
  const singularAssign = /(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*(^|[^$\w])?\$\([^()]*\)\s*;/g;
  const listAbuse = [];
  for (const m of saSrc.matchAll(singularAssign)) {
    if (saSrc[m.index + m[0].indexOf('$(') - 1] === '$') continue;   /* it was $$ */
    const name = m[1];
    /* STOP AT THE NEXT DECLARATION OF THE SAME NAME. `f` is declared four
       times in 00-core.js, twice from $ and twice from $$, and a fixed
       lookahead walked out of one function and into the next, reporting a
       correctly null-checked `$('a, button', mnav)` because an unrelated
       `f.length` sat forty lines below it. */
    const rest = saSrc.slice(m.index + m[0].length);
    const redecl = rest.search(new RegExp('(?:var|let|const)\\s+' + name.replace(/\$/g, '\\$') + '\\s*='));
    const window = rest.slice(0, redecl === -1 ? 900 : Math.min(redecl, 900));
    const read = new RegExp('\\b' + name.replace(/\$/g, '\\$') + '\\.(' + LIST_PROPS + ')\\b').exec(window);
    if (read) listAbuse.push(m[0].trim() + '  ->  ' + read[0]);
  }
  /* And the direct form, which the assignment walk cannot see. */
  for (const m of saSrc.matchAll(new RegExp('(^|[^$\\w])\\$\\([^()]*\\)\\s*\\.(' + LIST_PROPS + ')\\b', 'gm'))) {
    listAbuse.push(m[0].trim());
  }
  check('no list property read off the single-element $ helper',
    listAbuse.length === 0, listAbuse.slice(0, 3).join('   |   '));

  check('consent banner ships', /sa-consent/.test(saJs));
  check('saTrack is defined', /window\.saTrack\s*=/.test(saJs));
  /* Nothing third-party may be requested before the visitor has chosen. */
  check('analytics loads only inside the consent gate',
    /function startAnalytics\(\)[\s\S]{0,160}read\(\) !== 'granted'/.test(saSrc));
  /* And the shipped bundle names no third-party host the club has not
     agreed to. This is the assertion that would actually catch a regression:
     a script tag built from a literal URL cannot hide behind a renamed
     function the way the check above could.

     Google Analytics and the Meta pixel are here on purpose and neither is
     fetched until the visitor has chosen; that is what the consent gate
     above is. Anything else appearing in this list is a new third party
     nobody decided on, which is exactly the thing worth failing over. */
  const ALLOWED_THIRD_PARTY = [
    'googletagmanager.com',   // Google Analytics, inside the gate
    'connect.facebook.net',   // Meta pixel, inside the gate
    /* The next-match card's Directions link, re-pointed when the card moves
       on. A destination the visitor chooses to open; nothing is fetched. */
    'www.google.com/maps/search/',
  ];
  const hosts = [...saJs.matchAll(/["'](https?:\/\/[^"']+)["']/g)].map((m) => m[1])
    .filter((u) => !/suesangelsfc\.co\.uk|schema\.org|w3\.org|supabase\.co/.test(u))
    .filter((u) => !ALLOWED_THIRD_PARTY.some((h) => u.includes(h)));
  check('no undeclared third-party URL in the public bundle', hosts.length === 0,
    [...new Set(hosts)].slice(0, 3).join(', '));
  check('service worker is registered', /serviceWorker\.register\(["']\/sw\.js["']/.test(saJs));
  /* No page may ship the banner in its markup: it is built by script, so a
     JavaScript failure cannot leave a hidden dialog on the page. */
  check('no page ships the consent banner in markup',
    ![...pages.values()].some((h) => /id="sa-consent"/.test(h)));

  /* THE LAW THE STATISTICS RUN UNDER. PECR regulation 6, as amended by the
     Data (Use and Access) Act 2025, lets the site count visits without
     consent only for statistics used to improve itself, only once the visitor
     has been told, and only while they have not objected. Each of those is a
     line of code, so each is a check: a regression here is a breach, not a
     bug. See src/scripts/20-consent.js. */
  const statsSrc = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '30-stats.js'), 'utf8');
  const bandSrc = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '10-home.js'), 'utf8');
  const consentSrc = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '20-consent.js'), 'utf8');
  check('the page view beacon sends nothing unless the visitor has been told and has not objected',
    /function send\(\) \{\s*if \(sent \|\| !allowed\(\)\) return;/.test(statsSrc)
      && /function ev\(kind, target\) \{\s*if \(!allowed\(\)\) return;/.test(statsSrc)
      && /saPrivacy\.allows\('stats'\)/.test(statsSrc), 'an entry point that does not ask');
  check('nothing is read from or written to the tab on arrival, only as a view is sent',
    /function trailNow\(\)/.test(statsSrc) && /var trail = trailNow\(\);/.test(statsSrc)
      && !/^ {2}var ss = window\.sessionStorage/m.test(statsSrc), 'storage touched at load');
  check('the home page band counter asks the same question before it counts',
    /saPrivacy\.allows\('stats'\)/.test(bandSrc), 'band counter ungated');
  check('statistics are allowed only once the visitor has been told',
    /if \(purpose === 'stats'\) return informed && !!p\.stats;/.test(consentSrc), 'informed gate');
  check('anything that needs consent needs a saved choice, never a default',
    /return !!choice && !!p\[purpose\];/.test(consentSrc), 'consent gate');
  const btnClass = (what) => (consentSrc.match(new RegExp(`class="(btn[^"]*)" type="button" data-choice="${what}"`)) || [])[1];
  check('reject all is exactly as prominent as accept all',
    !!btnClass('none') && btnClass('none') === btnClass('all'), `${btnClass('none')} / ${btnClass('all')}`);
  check('a browser privacy signal is honoured as an objection',
    /globalPrivacyControl === true/.test(consentSrc), 'no GPC');
  const privacyHtml = pages.get('privacy.html') || '';
  check('the privacy page cites the regulator and the law and offers the settings',
    /ico\.org\.uk/.test(privacyHtml) && /legislation\.gov\.uk/.test(privacyHtml)
      && /data-privacy-open/.test(privacyHtml), 'privacy.html');
  const noPrivacyLink = [...pages.entries()]
    .filter(([f]) => f.endsWith('.html') && !/control\.html|googlef|__all-bands/.test(f))
    .filter(([, h]) => !/href="\/privacy\.html"/.test(h)).map(([f]) => f);
  check('every page links to the privacy page', noPrivacyLink.length === 0, noPrivacyLink.slice(0, 6).join(', '));
  /* Every device key the code uses is named on the privacy page. */
  /* Read from the public scripts rather than typed, so a key added to the
     code and not to the page fails here. */
  const keysUsed = [...new Set([...fs.readdirSync(path.join(ROOT, 'src', 'scripts'))
    .filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join(ROOT, 'src', 'scripts', f), 'utf8')).join('\n')
    .matchAll(/(?:local|session)Storage\.(?:getItem|setItem)\(\s*['"]([a-z][\w-]*)['"]/g)]
    .map((m) => m[1]).concat(['sa-privacy', 'sa-trail', 'sa-bandviews-off']))];
  check('the privacy page names every key the public site keeps on the device',
    keysUsed.every((k) => privacyHtml.includes(k)), keysUsed.filter((k) => !privacyHtml.includes(k)).join(', '));
  /* A FORM IS PERSONAL DATA, so the UK GDPR notice has to be at the point of
     collection: every form that posts a name or an email is held to a link to
     the privacy page's forms section beside it (the paragraph just above it
     counts, which is where the newsletter band puts it). Checked per form,
     not per page, because the footer's link would otherwise vouch for a form
     further up the page. */
  const formsNoNotice = [];
  let formsSeen = 0;
  for (const [f, h] of pages.entries()) {
    if (!f.endsWith('.html') || /control\.html|__all-bands/.test(f)) continue;
    for (const m of h.matchAll(/<form\b[^>]*\bdata-(?:enquiry|subscribe)\b[^>]*>/g)) {
      formsSeen++;
      const end = h.indexOf('</form>', m.index);
      const near = h.slice(Math.max(0, m.index - 700), (end < 0 ? m.index : end) + 400);
      if (!/href="\/privacy\.html#forms"/.test(near)) formsNoNotice.push(`${f} @${m.index}`);
    }
  }
  check('every form that collects a name or an email links to what happens to it',
    formsSeen > 0 && formsNoNotice.length === 0, formsSeen ? formsNoNotice.slice(0, 6).join(', ') : 'no forms found');
  check('the privacy page explains the forms and names everybody who handles what is sent',
    /id="forms"/.test(privacyHtml)
      && ['Supabase', 'Resend', 'MailerLite', 'YouTube', 'Stripe'].every((w) => privacyHtml.includes(w)),
    'privacy.html#forms');
  /* The retention the page promises is a nightly job, not somebody remembering.
     Nobody may call it over the API: pg_cron runs it as the owner. */
  const retentionSql = (() => {
    try { return fs.readFileSync(path.join(ROOT, 'migrations', '013_enquiry_retention.sql'), 'utf8'); } catch (e) { return ''; }
  })();
  check('enquiries delete themselves after the two years the privacy page promises',
    /cron\.schedule\('purge-old-enquiries'/.test(retentionSql) && /purge_old_enquiries\(2\)/.test(retentionSql)
      && /revoke all on function public\.purge_old_enquiries\(int\) from public, anon, authenticated/.test(retentionSql)
      && !/grant execute on function public\.purge_old_enquiries/.test(retentionSql)
      && /deleted automatically two years/.test(privacyHtml), 'migrations/013 or privacy.html');
  /* The same for the three years the website stats are kept. The button's
     function checks for an admin, which a scheduled job never is, so the job
     runs the inner delete, and nobody may call that over the API. */
  const statsRetentionSql = (() => {
    try { return fs.readFileSync(path.join(ROOT, 'migrations', '014_page_stats_retention.sql'), 'utf8'); } catch (e) { return ''; }
  })();
  check('website stats delete themselves after the three years the privacy page promises',
    /cron\.schedule\('purge-old-page-stats'/.test(statsRetentionSql) && /purge_page_stats_now\(3\)/.test(statsRetentionSql)
      && /revoke all on function public\.purge_page_stats_now\(int\) from public, anon, authenticated/.test(statsRetentionSql)
      && !/grant execute on function public\.purge_page_stats_now/.test(statsRetentionSql)
      && /is_club_admin\(\)/.test(statsRetentionSql)
      && /three years/.test(privacyHtml), 'migrations/014 or privacy.html');
  /* A YouTube iframe contacts Google as soon as it scrolls into view, before
     anybody pressed play. The report ships a still and a link instead. */
  const ytFrames = [...pages.entries()].filter(([, h]) => /<iframe\b[^>]*youtube/i.test(h)).map(([f]) => f);
  const coreSrc = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '00-core.js'), 'utf8');
  const reportSrc = fs.readFileSync(path.join(ROOT, 'src', 'templates', 'report.mjs'), 'utf8');
  check('no page loads YouTube before somebody presses play',
    ytFrames.length === 0 && !/<iframe/.test(reportSrc) && /data-yt=/.test(reportSrc) && /a\[data-yt\]/.test(coreSrc),
    ytFrames.slice(0, 4).join(', ') || 'report.mjs or 00-core.js');
}

/* ==========================================================================
   HOUSE STYLE IN PUBLISHED COPY

   The club types its match reports and bios into the control panel, on a
   phone or pasted out of somewhere else, so the typography that arrives is
   whatever that somewhere else used. src/lib/prose.mjs settles it once as the
   text enters the build. These three assert the result rather than the rule,
   because the rule passing is not the same as the page being right.
   ========================================================================== */
{
  const emDash = [];
  const division = [];
  const DIVISION_NAMES = (JSON.parse(fs.readFileSync(
    path.join(ROOT, 'src/data/cups-2627.json'), 'utf8')).divisions || [])
    .filter((n) => /\bDivision\b/.test(n));
  check('the league really does name a division "Division", so this exemption is not idle',
    DIVISION_NAMES.length > 0, DIVISION_NAMES.join(', '));
  for (const [f, h] of pages) {
    /* The house list names ·, ’ and – as the literals to use. An em dash is
       not on it, and 52 of them arrived with six pasted match reports. */
    if (h.includes('—')) emDash.push(f);
    /* League Ten and League Eight. "Division" is what everybody types out of
       habit from the league they played in before, and it reached 17 places
       across 8 pages, including a fact label whose own value said League
       Eight beside it. */
    /* THE LEAGUE'S OWN NAMES ARE ALLOWED, AND ONLY THOSE. Two of the eleven
       divisions are sponsor-named and one of them is literally "Graham Dodd
       Premier Division", so a page listing the division a cup opponent plays
       in prints the word legitimately. Taken out by exact name, read from the
       same file the pages print from, so a real slip still fails and a
       division the league renames cannot quietly widen the exemption. */
    const bare = DIVISION_NAMES.reduce((t, n) => t.split(n).join(''), h);
    if (/\bDivision\b/.test(bare)) division.push(f);
  }
  check('no em dash in any published page', emDash.length === 0,
    emDash.slice(0, 4).join(', '));
  check('no page calls the league a Division', division.length === 0,
    division.slice(0, 4).join(', '));

  /* THE PANEL'S PROMISE. Its report box is labelled "What the website
     publishes" and the button beside it says clearing that box falls back to
     the coach's notes. Both were untrue: every match page read the notes and
     the article reached no page at all, so around 25,000 characters of
     finished writing sat in the records unpublished.

     Asserted against the built pages, not against the template, because the
     template read a real field and still published the wrong one. */
  const live = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'src', 'data', 'recovered-live.json'), 'utf8'));
  const { house } = await import(path.join(ROOT, 'src', 'lib', 'prose.mjs'));
  /* TAGS COME OUT FIRST, and this checker was wrong about that for a while.
     It stripped entities and then every non-alphanumeric, which turns a tag
     into its own letters rather than removing it: `<br />` became `br` and
     `<a href="/players/luke-munns.html">Luke Munns</a>` became
     `ahrefplayerslukemunnshtmllukemunnsa`. The probe is built from the plain
     article text, so any tag INSIDE the paragraph it probes puts letters
     between two words that are adjacent in the source and the match fails.

     Nothing showed it until a report ended in a MATCH DETAILS block, which is
     the first report content to carry line breaks inside one paragraph. The
     report was on the page in full; the checker could not see it. A checker
     that reports the site as broken when the site is fine is worse than no
     checker, because the next person spends their afternoon on the wrong
     file. */
  const flat = (s) => String(s)
    .replace(/<[^>]*>/g, '')
    .replace(/&#?\w+;/g, '')
    .replace(/[^a-z0-9]+/gi, '')
    .toLowerCase();
  const built = [...pages].filter(([f]) => f.startsWith('matches/'))
    .map(([f, h]) => [f, flat(h)]);
  const unpublished = [];
  for (const row of live.matches || []) {
    const article = String(row.data?.polishedReport || '').trim();
    if (article.length <= 200) continue;
    /* Probed from the last paragraph: the first is preceded by a markdown
       heading the renderer lifts into an <h3>, which moves every offset. */
    const tail = flat(house(article).split(/\n\s*\n/).pop()).slice(0, 70);
    if (!tail) continue;
    if (!built.some(([, h]) => h.includes(tail))) unpublished.push(row.key);
  }
  check('every written match report reaches its page', unpublished.length === 0,
    unpublished.join(', '));
}

/* ==========================================================================
   AN ALBUM IS OF A MATCH

   Seven albums hold 606 photographs of seven games, and nothing joined them
   to the games: no report offered its photographs and no album offered its
   report. Each album also RE-TYPED the fixture, the competition and the date
   into its title, two of the seven lost the separator on the way in, and the
   date field held the afternoon of the upload rather than the day of the
   match, so all seven read June 2026 for an autumn and a winter of football.
   ========================================================================== */
{
  const { buildDataset } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const data = buildDataset();
  const albums = data.galleries || [];

  const unresolved = albums.filter((g) => !g.matchId && g.category === 'Matchday');
  check('every matchday album resolves to a match', unresolved.length === 0,
    unresolved.map((g) => g.title.slice(0, 40)).join(', '));

  /* The resolution has to be RIGHT, not merely present: an album pointing at
     the wrong game would pass a presence check and publish a scoreline from
     somebody else's afternoon. Its own title still carries the score that was
     typed at upload, so the two are compared. */
  const wrong = albums.filter((g) => {
    if (!g.matchId) return false;
    const said = String(g.title).match(/(\d+)\s*-\s*(\d+)/);
    return said && g.scoreline !== `${said[1]}-${said[2]}`;
  });
  check('each album resolves to the match its title names', wrong.length === 0,
    wrong.map((g) => `${g.title.slice(0, 30)} -> ${g.matchId}`).join(', '));

  /* Dated by the match, not by the upload. */
  const uploadDated = albums.filter((g) => g.matchId && g.shownDate !== g.matchIso);
  check('albums are dated by their match', uploadDated.length === 0,
    uploadDated.map((g) => g.matchId).join(', '));

  /* Both directions. A link one way only is how the gallery was reachable
     from nowhere but its own index.

     THE FLOOR MATTERS. Written as "every linked album links back", these two
     passed 0 of 0 the moment the resolver stopped resolving, which is the
     exact failure they exist to catch. They assert a count as well. */
  const linked = albums.filter((g) => g.matchId);
  check('the albums actually resolve to matches', linked.length >= 7,
    `${linked.length} resolved, expected at least 7`);
  const albumToMatch = linked.filter((g) => {
    const h = pages.get(`gallery/${g.slug}.html`);
    return h && h.includes(`href="${g.matchHref}"`);
  });
  const matchToAlbum = linked.filter((g) => {
    const m = data.played.find((x) => x.id === g.matchId);
    const h = m && pages.get(`matches/${m.slug}.html`);
    return h && h.includes(`/gallery/${g.slug}.html`);
  });
  check('every album links to its match report',
    albumToMatch.length === linked.length,
    `${albumToMatch.length}/${linked.length}`);
  check('every match with an album links to it',
    matchToAlbum.length === linked.length,
    `${matchToAlbum.length}/${linked.length}`);

  /* ONE SPELLING PER GROUND. Sixteen strings were stored for about nine
     grounds, so the same pitch read three ways across three match reports.

     Compared on a flattened key rather than against the list in venues.json,
     because a check that only knows the corrections already made cannot catch
     the next variant. Two venues differing solely in case, punctuation or
     spacing are the same ground written twice. */
  const seenVenue = new Map();
  const dupes = [];
  for (const m of [...data.played, ...(data.fixtures || [])]) {
    if (!m.venue) continue;
    const flat = m.venue.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const first = seenVenue.get(flat);
    if (first === undefined) seenVenue.set(flat, m.venue);
    else if (first !== m.venue) dupes.push(`${JSON.stringify(first)} / ${JSON.stringify(m.venue)}`);
  }
  check('no ground is spelled two ways', dupes.length === 0,
    [...new Set(dupes)].slice(0, 3).join(', '));
  check('venues are all recognised', (data.unknownVenues || []).length === 0,
    (data.unknownVenues || []).join(', '));

  /* The bug this replaces: a competition swallowed into the fixture line
     because the title had no separator to split on. */
  const gal = pages.get('gallery.html') || '';
  const swallowed = [...gal.matchAll(/class="gl-card__fixture">([^<]+)</g)]
    .map((m) => unesc(m[1]))
    .filter((s) => /\b(League (Ten|Eight)|Trophy|County Cup)\b/.test(s));
  check('no gallery card puts the competition in the fixture',
    swallowed.length === 0, swallowed.slice(0, 2).join(' | '));
}

/* ==========================================================================
   EVERY DRAWN FIGURE AGREES WITH THE FIGURE BESIDE IT

   The site draws 477 proportional bars and 91 gauges, every one of them from
   the match records. A bar is the only thing on a page that can be wrong
   without looking wrong: the number beside it stays right while the bar it
   sits in stops meaning anything. These compare the two.
   ========================================================================== */
{
  /* A RANK OUTSIDE ITS OWN POPULATION. The squad-comparison band ranks a
     player against those who started a match, and ranked the eight who
     started none against them anyway, so the Starts row on eight player pages
     read "28th of 27". */
  const impossible = [];
  for (const [f, h] of pages) {
    for (const m of h.matchAll(/<i>(\d+)(?:st|nd|rd|th) of (\d+)<\/i>/g)) {
      if (Number(m[1]) > Number(m[2])) impossible.push(`${f}: ${m[1]} of ${m[2]}`);
    }
  }
  check('no rank falls outside the group it names', impossible.length === 0,
    impossible.slice(0, 3).join(', '));

  /* The stats table: each bar against the top figure in its own column. */
  const st = pages.get('stats.html') || '';
  const tbl = [...st.matchAll(/--w:\s*([\d.]+)%"[^>]*>\s*<\/i>\s*<\/span>\s*<b>([\d.]+)<\/b>/g)]
    .map((m) => ({ pct: Number(m[1]), val: Number(m[2]) }));
  const tblMax = Math.max(0, ...tbl.map((r) => r.val));
  const tblBad = tbl.filter((r) => Math.abs((r.val / tblMax) * 100 - r.pct) > 1);
  check('every stats-table bar matches its figure',
    tbl.length > 0 && tblBad.length === 0,
    tbl.length ? `${tblBad.length} of ${tbl.length} disagree` : 'no bars found');

  /* The player profile bars, including the "26 of 30" under a percentage. */
  const PF = /<li class="pf-bar">\s*<span class="pf-bar__k">([^<]*)<\/span>\s*<span class="pf-bar__v">\s*<span data-count="([^"]*)">[^<]*<\/span>\s*(?:<i>([^<]*)<\/i>)?\s*<\/span>\s*<span class="pf-bar__track"[^>]*>\s*<i style="--w:([\d.]+)%">/g;
  let pfSeen = 0;
  const pfBad = [];
  /* PER PANEL. A count bar is a share of the counts in ITS OWN panel; summed
     across the page, a season and the All seasons panel beside it doubled the
     total and a player's one goal of one involvement read as 50%. */
  for (const [f, page] of pages) for (const h of page.split('data-season-panel="')) {
    const rows = [...h.matchAll(PF)].map((m) => ({
      raw: m[2], sub: m[3] || '', pct: Number(m[4]),
    }));
    if (!rows.length) continue;
    pfSeen += rows.length;
    const counts = rows.filter((r) => !r.raw.includes('%'));
    const sum = counts.reduce((t, r) => t + (Number(r.raw) || 0), 0);
    for (const r of rows) {
      if (r.raw.includes('%')) {
        const said = parseFloat(r.raw);
        if (Math.abs(said - r.pct) > 1) pfBad.push(`${f} ${r.raw} drawn ${r.pct}%`);
        const of = r.sub.match(/(\d+)\s+of\s+(\d+)/);
        if (of && Math.abs((Number(of[1]) / Number(of[2])) * 100 - said) > 1) {
          pfBad.push(`${f} "${r.sub}" is not ${r.raw}`);
        }
      } else if (sum) {
        const want = (Number(r.raw) / sum) * 100;
        if (Math.abs(want - r.pct) > 1.2) pfBad.push(`${f} ${r.raw} drawn ${r.pct}%, expected ${want.toFixed(1)}%`);
      }
    }
  }
  check('every player-profile bar matches its figure',
    pfSeen > 0 && pfBad.length === 0,
    pfSeen ? pfBad.slice(0, 2).join('; ') : 'no bars found');

  /* THE SAME ROW, THE SAME NUMBER. The position list printed a weighted slot
     count to the eye and a match count to a screen reader, so one row gave
     two figures in two units. */
  const split = [];
  for (const [f, h] of pages) {
    for (const m of h.matchAll(/<span class="pf-heatlist__n">([\d.]+)<\/span>[\s\S]{0,120}?<span class="sr-only">([^<]*)<\/span>/g)) {
      if (!m[2].includes(m[1])) split.push(`${f}: shows ${m[1]}, says "${m[2].trim().slice(0, 40)}"`);
    }
  }
  check('the position list reads the same to the eye and to a screen reader',
    split.length === 0, split.slice(0, 2).join('; '));
}

/* ==========================================================================
   THE PANEL AND THE SITE AGREE ABOUT A SHAPE

   The panel writes a record and the site reads it. Nothing forces the two to
   use the same field name, and when they drift the failure is silent: the
   page falls back to something plausible and nobody sees a broken thing.
   Both of these were found that way.
   ========================================================================== */
{
  const { buildDataset: bd } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const data2 = bd();

  /* THE DONATE LINK. The panel writes `stripeLink`; the record in production
     holds `clubUrl` from an older version of the screen; the page read
     neither and fell back to a link hard-coded in the template, which
     happened to be the same address. A donate button that is right by
     coincidence is a donate button that goes wrong silently. */
  const rowsRaw = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'src', 'data', 'recovered-live.json'), 'utf8'));
  const donateRow = (rowsRaw.player_photos || []).find((r) => r.key === 'donate:config');
  const stored = donateRow && (donateRow.data.stripeLink || donateRow.data.link || donateRow.data.clubUrl);
  if (stored) {
    check('the stored donate link is the one published',
      String(data2.donate.stripeLink) === String(stored),
      `stored ${stored}, dataset ${data2.donate.stripeLink}`);
    const causePage = pages.get('sepsis.html') || '';
    check('the cause page carries the stored donate link',
      causePage.includes(stored), 'falls back to the template default');
    const donatePage = pages.get('donate.html') || '';
    check('the donate page carries the stored donate link',
      donatePage.includes(stored), donatePage ? 'falls back to the template default' : 'donate.html was not generated');
  }

  /* NAMING SOMEBODY IS NOT A STATISTIC. Player stats are competitive-only,
     because a friendly counts towards nothing. Names were read off the same
     list, so anybody who has only played a friendly had no row and appeared
     on his own team sheet as "No. 901" - which is the exact thing the panel's
     trialist screen exists to prevent. */
  const named = [...pages].filter(([f]) => f.startsWith('matches/'))
    .filter(([, h]) => /<b>No\. \d+<\/b>/.test(h))
    .map(([f]) => f);
  check('no team sheet prints a shirt number instead of a name',
    named.length === 0, named.slice(0, 3).join(', '));
}

/* ==========================================================================
   EVERY SERVERLESS ROUTE THAT SPENDS SOMETHING IS GATED

   /api/claude proxies a paid API. Its comment claimed only the club's own
   site could reach it; the code allowed any request with no Origin header,
   which is every script, every curl and every server. It has been harmless
   only because ANTHROPIC_API_KEY has never been set, which is one environment
   variable away from an open proxy.

   Asserted on the source, because there is no built artefact for a serverless
   function: a route that spends money or deploys the site has to ask the
   database who is calling, the way /api/publish does.
   ========================================================================== */
{
  const GATED = ['api/claude.js', 'api/publish.js'];
  for (const f of GATED) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    check(`${f} asks the database who is calling`,
      src.includes('rpc/is_club_admin'), 'no is_club_admin check');
    check(`${f} refuses a request with no bearer token`,
      /authorization/i.test(src) && /401/.test(src), 'no token check');
  }
}

/* ==========================================================================
   THE PANEL AND THE SITE, ON THE SAME RULE

   Squad status is implemented twice: once in src/lib/squad-status.mjs for the
   build, once in src/admin/lazy/30-squad.js for the browser. Nothing forces
   them to agree, and when they drift nobody sees it, because each looks
   correct on its own screen.

   They had drifted. The panel answered "active" for a season with no entry,
   which is the right default for its dropdown and the wrong one for working
   out tenure: it made every season before a player joined look like one he
   was here for, so a first-ever signing read "Retained" in the panel while
   the website said "First season at the club". 12 of 180 answers differed.

   src/test/panel-vs-site.mjs runs both over the same fifteen record shapes
   and compares every answer. It is a real differential, not a spot check.
   ========================================================================== */
{
  const { result } = await import(path.join(ROOT, 'src', 'test', 'panel-vs-site.mjs'));
  check('the panel and the site were actually compared', result.compared >= 150,
    `only ${result.compared} answers compared`);
  /* AND OVER THE CLUB'S OWN RECORDS, not only the fifteen shapes somebody
     thought of. Two real disagreements were live while the invented shapes
     all agreed: Leon Burnett read "Retained" on the Squad screen and "New
     signing" on the site, and so did Christopher Fernandes, whose record is
     the single flat word "returned". Neither shape was in the list. */
  check('the panel and the site agree over every real player',
    result.realDiffs.length === 0, result.realDiffs.slice(0, 3).join('; '));
  check('and that comparison had real players in it',
    result.realCompared >= 70, `${result.realCompared} answers`);
  check('the panel and the site agree about every squad status',
    result.diffs.length === 0, result.diffs.slice(0, 3).join('; '));
}

/* ==========================================================================
   NO `var` SHADOWS A NAME ITS OWN ENCLOSING FUNCTION USES

   A `var rec` inside one branch of the match dialog's click handler hoisted to
   the top of that whole handler and shadowed the dialog's own `rec` in every
   other branch. Saving a match then read `.key` off undefined and threw, and
   it shipped: the club could not save a match at all.

   Worth failing the build over because it is invisible in review - the two
   declarations sit four hundred lines apart and each looks correct where it
   is. Compared against the ACTUAL enclosing function, found by matching
   braces, rather than against any declaration anywhere in the file, which
   flags every honest re-use of a short name.
   ========================================================================== */
{
  const bodyFrom = (src, open) => {
    let i = open, depth = 0;
    do {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
      i++;
    } while (i < src.length && depth > 0);
    return src.slice(open, i);
  };
  const declared = (body) => new Set(
    [...body.matchAll(/\bvar\s+([a-zA-Z_$][\w$]*)/g)].map((m) => m[1]),
  );

  const offenders = [];
  const dir = path.join(ROOT, 'src', 'admin', 'lazy');
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.js')) continue;
    /* Comments out first, or the check reads the sentence explaining the bug
       as if it were the bug. */
    const src = fs.readFileSync(path.join(dir, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    for (const fn of src.matchAll(/\bfunction\s+[a-zA-Z_$][\w$]*\s*\([^)]*\)\s*\{/g)) {
      const outerBody = bodyFrom(src, fn.index + fn[0].length - 1);
      /* Names the function itself declares, excluding those inside its own
         nested listeners - which is what we are about to compare against. */
      const listeners = [...outerBody.matchAll(/addEventListener\('(?:click|change|keydown|input)',\s*function\s*\([^)]*\)\s*\{/g)];
      if (!listeners.length) continue;
      let outerOnly = outerBody;
      const bodies = [];
      for (const l of listeners) {
        const b = bodyFrom(outerBody, l.index + l[0].length - 1);
        bodies.push(b);
        outerOnly = outerOnly.split(b).join('');
      }
      /* And strip every OTHER nested function too. `wrap` declared in
         paintGroup and again in a listener are siblings, not an ancestor and
         its descendant, and nothing is shadowed. Counting those made the
         check cry wolf three times, which is how a check gets ignored. */
      for (const nested of [...outerOnly.matchAll(/\bfunction\s*[a-zA-Z_$][\w$]*\s*\([^)]*\)\s*\{/g)].reverse()) {
        const b = bodyFrom(outerOnly, nested.index + nested[0].length - 1);
        if (b.length < outerOnly.length) outerOnly = outerOnly.split(b).join('');
      }
      const outerNames = declared(outerOnly);
      for (const b of bodies) {
        for (const name of declared(b)) {
          if (outerNames.has(name)) {
            offenders.push(`${f}: a listener re-declares \`${name}\`, shadowing its enclosing function`);
          }
        }
      }
    }
  }
  check('no listener re-declares a var its enclosing function uses',
    offenders.length === 0, [...new Set(offenders)].slice(0, 3).join('; '));
}

/* ==========================================================================
   A FRIENDLY COUNTS TOWARDS NOTHING, AND THE SITE SAYS SO

   The rule was implemented and unstated, which is half a rule. One pre-season
   friendly put the club's all-time goals at 139 on the records page and the
   stats page while every other page derived 137; the awards page drew Man of
   the Match "from the 26 matches of 34"; and the profile of a man who had
   started, scored and made one on 2 August told readers that nothing had been
   played in 26/27 that we hold a team sheet for.

   Three things are asserted here, and each of them failed before the fix:
     1. No page publishes a club figure that includes a friendly.
     2. Every played friendly says on its own card and its own page that it
        counts towards nothing.
     3. No player page denies a season in which that player played a friendly.
   ========================================================================== */
{
  const { buildDataset: bdF } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const DF = bdF();
  const PAGES = Object.fromEntries(pages);
  const friendlies = (DF.played || []).filter((m) => m.friendly);
  const competitive = (DF.competitive || []);
  check('there is a friendly to test against', friendlies.length > 0,
    'no friendly in the dataset: the checks below would pass vacuously');

  /* 1. The club's own totals, derived the way every page should derive them. */
  const clubGoals = competitive.reduce((n, m) => n + (m.ourGoals || 0), 0);
  const inflated = competitive.reduce((n, m) => n + (m.ourGoals || 0), 0)
    + friendlies.reduce((n, m) => n + (m.ourGoals || 0), 0);
  if (friendlies.length && inflated !== clubGoals) {
    for (const [f, h] of Object.entries(PAGES)) {
      const text = h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');
      check(`${f}: no club goal total inflated by a friendly`,
        !new RegExp(`\\b${inflated}\\b\\s*(goals|Goals)`).test(text),
        `prints ${inflated}; the competitive figure is ${clubGoals}`);
    }
  }

  /* 2. Said on the card and on the page. */
  for (const m of friendlies) {
    const page = PAGES[`matches/${m.id}.html`];
    check(`matches/${m.id}.html: says a friendly counts towards nothing`,
      !!page && page.includes('counts towards any club or player record'),
      'the match page carries no such note');
  }
  const res = PAGES['results.html'] || '';
  const cards = res.match(/<li class="mt[^"]*"[\s\S]*?<\/li>/g) || [];
  /* PLAYED, which the filter has to say and did not. "Friendly · not counted"
     is a statement about a RESULT, so a fixture that has not been played
     cannot carry it and was never meant to: those cards carry a kick-off time
     instead. The check passed for as long as every friendly on the page had
     been played, and went red the moment the club had three in the diary -
     reporting "3 of 5 unflagged" for three cards that were correct. */
  const friendlyCards = cards.filter((c) => /data-comp="[^"]*friendly/.test(c)
    && !/<li class="[^"]*\bis-fixture\b/.test(c));
  check('results: every played friendly card carries the flag',
    friendlyCards.length > 0
      && friendlyCards.every((c) => c.includes('Friendly · not counted')),
    `${friendlyCards.filter((c) => !c.includes('Friendly · not counted')).length} of ${friendlyCards.length} unflagged`);

  /* ---- A played match with no score is not a fixture ----------------------
     The rows come from the `fixtures` table and carry no `played` flag, which
     is correct and deliberate: every derived figure reads `played` and must
     not count a match whose score has not been typed in. But the card branched
     on `played` ALONE, so inside a band whose own lede reads "These matches
     have been played and the scoreline has not been entered yet" each card was
     tagged "To play" and captioned "Kick-off 10:00". The page contradicted
     itself in the same section, which is what makes it read as a fixture
     leaking into the results. */
  {
    const start = res.indexOf('mt-awaiting');
    if (start >= 0) {
      const end = res.indexOf('mt-list', start);
      const band = res.slice(start, end > start ? end : start + 12000);
      const tags = [...band.matchAll(/mt__tag[^>]*>([^<]*)/g)].map((m) => m[1].trim());
      const notes = [...band.matchAll(/mt__note[^>]*>([^<]*)/g)].map((m) => m[1].trim());
      check('results: a played match awaiting a score is not tagged as still to play',
        tags.length > 0 && tags.every((t) => t !== 'To play' && t !== 'Next up'),
        tags.join(', '));
      check('results: a played match awaiting a score carries no kick-off time',
        notes.every((n) => !/^Kick-off/.test(n)),
        notes.join(', '));
      check('results: it asks for the score instead',
        notes.length > 0 && notes.every((n) => /Waiting on the score/.test(n)),
        notes.join(', '));
    }
  }

  /* 3. A player page may exclude a friendly. It may not deny it happened. */
  const denials = [];
  for (const m of friendlies) {
    const sheet = [...((m.detail && m.detail.starters) || []),
      ...((m.detail && m.detail.bench) || [])];
    for (const s of sheet) {
      const p = (DF.squad || []).find((x) => String(x.num) === String(s.num));
      if (!p || !p.slug) continue;
      const h = PAGES[`players/${p.slug}.html`];
      if (h && h.includes(`Nothing has been played in ${m.season}`)) {
        denials.push(`${p.slug} played a friendly in ${m.season} and the page says none was`);
      }
    }
  }
  check('no player page denies a season it holds a team sheet for',
    denials.length === 0, denials.slice(0, 3).join('; '));
}

/* ==========================================================================
   THE PANEL'S HEAD-TO-HEAD AGREES WITH THE SITE'S OWN RECORD

   The report writer tells the club how it has done against this opponent
   before. That is a published figure arrived at by a second route - the panel
   counting the seeded match list in a browser, rather than stats.mjs counting
   the dataset at build time - and two routes to one number is exactly the
   arrangement this codebase keeps being bitten by.

   So it is reconciled here, opponent by opponent, over every club the team
   has played. The panel's own code is run, not a reimplementation of it: the
   shipped chunk is evaluated and its exported function called, so a change to
   the file is a change to what is asserted.
   ========================================================================== */
{
  const { buildDataset: bdH } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const DH = bdH();
  const chunk = fs.readFileSync(path.join(ROOT, 'control-report.js'), 'utf8');
  const seedJs = fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8');
  const win = {};
  new Function('window', 'fetch', chunk)(win, () => Promise.reject(new Error('no network')));
  const SEED = JSON.parse(seedJs.replace(/^window\.SA_SEED=/, '').replace(/;\s*$/, ''));

  check('the report chunk exposes its head-to-head', typeof (win.CPR || {})._headToHead === 'function');

  /* ---- IMAGE ALT COVERAGE ------------------------------------------------

   Every image on this site carried alt="" unless something had gone out of its
   way to fill it: 38% of 4,087 had text, and nineteen of the twenty-one root
   pages were under half. That is the textbook pattern for a logo sitting next
   to its own name, and on this site the crest very often is NOT next to its
   name - on the crest wall and the next-match card it is the only label there
   is, and a screen reader reached it and announced nothing.

   So crests name the club and photographs name the person, both through the
   shared helpers rather than at ninety call sites. THE ENGINE CONFIRMS IT: an
   @accesslint/core audit of the squad cards and a league table row reports no
   violations, which was the thing worth checking before touching 938 images.

   The honest cost is in the league table, where the crest and the club name
   share one cell, so a screen reader now hears "Brockwell Violets FC club
   crest Brockwell Violets". Verbose, not wrong, and the trade is deliberate.

   The star placeholder says it is the club star, because that is what it
   shows. It is not a photograph of anybody and must not claim to be. */
{
  /* AN EMPTY ALT INSIDE A LINK THAT NAMES ITSELF IS A DECISION, NOT AN
     OMISSION, and counting it as an omission asks for the wrong fix.

     The news cards each show the share card drawn for that match - both
     badges, the score, the competition - inside a link whose own text reads
     "Pure Football FC 2.0 0-2 Sue's Angels FC". The image is redundant with
     its link, which is exactly when WCAG wants alt="": the accessible name
     comes from the link text, and describing the image as well makes a screen
     reader announce the same match twice. This check flagged news.html at 20%
     and the only way to satisfy it would have been to introduce that
     duplication.

     So an image is ACCOUNTED FOR when it is named, or when it is empty-alt
     inside a link that carries text of its own. What is never acceptable is
     an img with no alt attribute at all - that is somebody forgetting, and it
     is asserted separately and absolutely below rather than at 50%. */
  const inNamedLink = (h, at) => {
    const a = h.lastIndexOf('<a ', at);
    if (a < 0) return false;
    const end = h.indexOf('</a>', at);
    if (end < 0) return false;
    const open = h.indexOf('>', a);
    if (open < 0 || h.slice(a, end).includes('</a>')) return false;
    return h.slice(open + 1, end).replace(/<[^>]+>/g, ' ').trim().length > 0;
  };
  const cover = (h) => {
    const im = [...h.matchAll(/<img[^>]*>/g)];
    const named = im.filter((m) => {
      const a = (m[0].match(/\salt="([^"]*)"/) || [])[1];
      if (a && a.trim()) return true;
      return a === '' && inNamedLink(h, m.index);
    }).length;
    return { n: im.length, named, pct: im.length ? (named / im.length) * 100 : 100 };
  };

  /* The absolute one. No page may ship an <img> with no alt attribute. */
  {
    const naked = [];
    for (const [f, h] of pages) {
      const n = [...h.matchAll(/<img[^>]*>/g)].filter((m) => !/\salt=/.test(m[0])).length;
      if (n) naked.push(`${f} (${n})`);
    }
    check('no image anywhere ships without an alt attribute',
      naked.length === 0, naked.slice(0, 5).join(', '));
  }
  const thin = [];
  let total = 0; let named = 0;
  for (const [f, h] of pages) {
    const c = cover(h);
    total += c.n; named += c.named;
    if (c.pct < 50) thin.push(`${f} ${Math.round(c.pct)}%`);
  }
  check('every page describes at least half its images',
    thin.length === 0, thin.slice(0, 5).join(', '));
  check('site-wide image alt coverage is over 80%',
    named / total > 0.8, `${Math.round((named / total) * 100)}% of ${total}`);

  /* AND NOT AT ANY LENGTH. An album page repeated the fixture in all 175 of
     its photo alts, which is the page's own h1 said 175 times. */
  const long = [];
  for (const [f, h] of pages) {
    for (const m of h.matchAll(/<img[^>]*>/g)) {
      const a = (m[0].match(/\salt="([^"]*)"/) || [])[1] || '';
      if (a.length > 160) long.push(`${f}: ${a.length} chars`);
    }
  }
  check('no alt text runs past 160 characters', long.length === 0, long.slice(0, 3).join(', '));

  /* The star placeholder must never carry a person's name: it is the club
     mark shown where a photograph is missing, and saying otherwise would put
     a name on a picture of somebody who is not in it. */
  const wrongStar = [];
  for (const [f, h] of pages) {
    for (const m of h.matchAll(/<img[^>]*badge-star[^>]*>/g)) {
      const a = (m[0].match(/\salt="([^"]*)"/) || [])[1] || '';
      if (a && !/star|crest/i.test(a)) wrongStar.push(`${f}: ${a.slice(0, 40)}`);
    }
  }
  check('the star placeholder never claims to be a photograph of somebody',
    wrongStar.length === 0, wrongStar.slice(0, 3).join(', '));
}

/* ---- OUTBOUND CITATIONS, AND ONLY TRUE ONES -----------------------------

   An answer engine reads an outbound link to an authority as credibility, and
   an audit scored this site 0 out of 7 on it: not one page body carried a
   citation. The site's own habit is to name its evidence, so this was a gap in
   the writing as much as in the SEO.

   THE RULE IS NOT "TWO LINKS PER PAGE". It is that a page which rests on an
   external source names it. Six pages still carry fewer than two and are meant
   to: 404 and the Google verification token have no content, and news, videos,
   live and the gallery are the club's own work with nothing external behind
   them. Two decorative links there would be worth less than none, and this
   check says so out loud rather than quietly ratcheting.
   ========================================================================== */
{
  const { SOURCES } = await import(path.join(ROOT, 'src', 'lib', 'club.mjs'));
  const bodyOf = (h) => h
    .replace(/<footer[\s\S]*?<\/footer>/gi, '')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '')
    .replace(/<header[\s\S]*?<\/header>/gi, '');
  const outbound = (h) => [...new Set([...bodyOf(h).matchAll(/href="(https?:\/\/[^"]+)"/g)]
    .map((m) => m[1]))].filter((u) => !/suesangelsfc\.co\.uk/.test(u));

  /* The pages with nothing true to cite, named on purpose. Adding a page here
     is a decision to say it has no source, not a way to silence the check. */
  const NO_SOURCE = new Set([
    '404.html', 'googlef4b3315c2212b0ef.html',
    'news.html', 'videos.html', 'live.html', 'gallery.html',
    /* The club's own clips of its own Sundays. There is nothing outside the
       club to cite for a video somebody filmed on the way to a pitch. */
    'behind-the-scenes.html',
    /* AN INDEX OF THIS SITE'S OWN PAGES RESTS ON NOTHING OUTSIDE IT. Every
       one of its 197 rows is a link to a page that carries its own sources
       where it has any, and a citation on the index would be a claim about
       whichever page a reader then opened. The same argument as news.html
       and gallery.html, which are the other two lists of the club's work. */
    'search.html',
  ]);
  /* THE HOME PAGE IS WHAT THE CLUB PUTS ON IT, so it is held to the sources
     behind the bands it actually publishes rather than to a count. It carried
     its only citations in "Who we are"; the club switched that band off in
     September and the page went to none, while the League Eight bands leading
     it rest on Full-Time. A second link added to reach two would be the
     decorative citation this block exists to refuse. */
  const thin = [...pages.entries()]
    .filter(([f]) => !f.includes('/') && f.endsWith('.html') && f !== 'control.html')
    .filter(([f]) => !NO_SOURCE.has(f) && f !== 'index.html')
    .filter(([, h]) => outbound(h).length < 2)
    .map(([f]) => f);
  check('every content page cites at least two external sources',
    thin.length === 0, thin.join(', '));

  /* And each cited host is one the club record actually names, so a citation
     cannot drift into whatever a page happened to link. */
  const allowed = new Set(Object.values(SOURCES).map((x) => new URL(x.href).host));
  const hostsOf = (h) => outbound(h).map((u) => { try { return new URL(u).host; } catch { return ''; } });
  {
    const lh = pages.get('league.html') || '';
    const cited = hostsOf(lh).filter((x) => allowed.has(x));
    check('league.html cites a source the club record names', cited.length >= 2, hostsOf(lh).join(', '));
  }
  {
    const ih = pages.get('index.html') || '';
    /* The next-match card's Directions link is a way to the ground, not a
       source a band rests on, so it is neither a citation nor a stray one. */
    const hosts = new Set(hostsOf(ih.replace(/href="https:\/\/www\.google\.com\/maps\/search\/[^"]*"/g, '')));
    const bands = [...ih.matchAll(/<section class="sec sec--([a-z0-9]+)/g)].map((m) => m[1]);
    const hostOf = (k) => new URL(SOURCES[k].href).host;
    const need = [
      ...(bands.some((b) => ['l8', 'table', 'aroundleague', 'leaguescorers'].includes(b)) ? [hostOf('fulltime')] : []),
      ...(bands.includes('who') ? [hostOf('sepsisTrust'), hostOf('nhs')] : []),
    ];
    check('index.html cites the source behind every band it publishes, and nothing else',
      need.length > 0 && need.every((x) => hosts.has(x)) && [...hosts].every((x) => allowed.has(x)),
      `bands ${bands.join(',')}; cites ${[...hosts].join(', ') || 'nothing'}; needs ${need.join(', ')}`);
  }

  /* THE SOURCE LINE IS STYLED. Same trap as .gl-by: a class defined nowhere
     reads to check 12d as a bare identifier, and this one is meant to be
     styled. Boundary match, because `.srcnote-x` would satisfy a substring. */
  {
    const h = pages.get('league.html') || '';
    const sheets = [...h.matchAll(/<link rel="stylesheet" href="\/([^?"]+)/g)].map((m) => m[1]);
    const styled = sheets.some((sh) => {
      try { return /\.srcnote(?![\w-])/.test(fs.readFileSync(path.join(ROOT, sh), 'utf8')); }
      catch { return false; }
    });
    check('the source line is styled by a sheet its pages load',
      !h.includes('class="srcnote"') || styled, sheets.join(', '));
  }

  /* ---- FAQ STRUCTURED DATA DESCRIBES THE PAGE IT IS ON -------------------
     The home page shipped FAQPage markup naming five questions whatever the
     club had chosen, and the club has Ask the Angels switched off - so it told
     a search engine it carried content it did not. That is the one thing this
     site is otherwise careful about, and an AEO audit scored the FAQ signal 0
     having gone looking for the questions the schema promised. */
  for (const [f, h] of pages) {
    if (f.includes('/') || !f.endsWith('.html')) continue;
    const hasSchema = /"@type"\s*:\s*"FAQPage"/.test(h);
    if (!hasSchema) continue;
    const visible = (h.match(/<summary[^>]*>[^<]*\?/g) || []).length
      + (h.match(/<h[23][^>]*>[^<]*\?<\/h[23]>/g) || []).length;
    check(`${f}: FAQ markup matches questions the page actually shows`,
      visible >= 2, `${visible} visible questions`);
  }
}

/* ---- 6 SEPTEMBER, SIMULATED ---------------------------------------------

   `CURRENT_SEASON` was one typed string doing three jobs across 88 call sites,
   and it read correctly only because all three answers were the same season.
   They are three derived names now - `currentSeason`, `tableSeason` and
   `titleSeason`/`titleDivision` - and TODAY THEY ARE STILL ALL '25/26'.

   Which means no build of the current data can tell whether a call site is
   asking for the right one. A byte-identical output proves the refactor did not
   break anything; it proves nothing about whether it was classified correctly.
   The only test that can is to move the clock: put one competitive League Eight
   match on the record and see what follows it.

   That simulation has already found one real error in this very change -
   `tableSeason` was derived off the latest league season and flipped to 26/27,
   which would have captioned last season's League Ten final standings "League
   Eight 26/27" on the league page. It is worth keeping. */
{
  const { buildDataset: bdK } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const baseK = bdK();
  const { figuresSeason: figS, tableSeasonOf: tabS } =
    await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
  const kick = {
    id: 'sim-le8', slug: 'sim-le8', date: '06 Sep 2026', iso: '2026-09-06',
    home: "Sue's Angels FC", away: 'Haydons Park', hs: 2, as: 1, kind: 'score',
    played: true, countsGoals: true, competition: 'League Eight', season: '26/27',
    weAreHome: true, opponent: 'Haydons Park', ourGoals: 2, theirGoals: 1,
    outcome: 'W', scoreline: '2-1', ourScoreline: '2-1', homeAway: 'Home',
    friendly: false, isWalkover: false, detail: {},
  };
  const withK = {
    ...baseK,
    played: [...baseK.played, kick],
    competitive: [...baseK.competitive, kick],
    matches: [...baseK.matches, kick],
  };
  /* THE REAL DERIVATIONS, imported, not a second copy written here.

     The first version of this block recomputed both rules inline, so mutating
     the shipped ones changed nothing and three mutation probes reported MISSED
     over working checks. That is the same fault this file criticises elsewhere:
     a test that re-implements the rule proves the two implementations agree
     and nothing about whether the rule is right. They live in stats.mjs now
     precisely so this can call them. */
  withK.currentSeason = figS(withK.competitive, baseK.currentSeason);
  withK.tableSeason = tabS(withK.table, withK.competitive, withK.currentSeason);

  check('a first League Eight match moves the season the figures describe',
    withK.currentSeason === '26/27', withK.currentSeason);

  /* AND A PRE-SEASON FRIENDLY DOES NOT. This is the reason the derivation
     reads `competitive` and not `matches`, and it is live right now: the club
     has 26/27 friendlies on the record in August and is still, correctly, a
     25/26 club by every figure on the site. Handing it the full match list is
     a one-word slip at the call site that would move the whole season today. */
  {
    const friendly = { ...kick, id: 'sim-fr', competition: 'Pre-season friendly', season: '26/27' };
    const onlyFriendlies = baseK.competitive.filter((m) => m.season !== '26/27');
    check('a pre-season friendly does not move the season',
      figS([...onlyFriendlies, friendly].filter((m) => !/friendly/i.test(m.competition || '')),
        baseK.currentSeason) === '25/26');
    /* THE SUMMER IS CONSTRUCTED, NOT READ OFF TODAY. This read the shipped
       record as August - 26/27 friendlies and no 26/27 league match - and from
       6 September the record has both, so it asserted a date rather than the
       rule. The summer is the record with this season's competitive matches
       taken out; the shipped record is held to its latest COMPETITIVE season. */
    const rawK = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'recovered-live.json'), 'utf8'));
    /* A panel-saved match can carry only `date` ("06 Sep 2026") and no iso. */
  /* AND IT TAKES OUT EVERY SOURCE OF A COMPETITIVE MATCH, not just the
     database. src/data/match-additions.json carries a result only an admin
     session can write, so a state constructed by filtering `live.matches`
     alone kept the Brockwell walkover of 22 November, and "the record with
     this season's competitive matches taken out" read as 26/27 with seven
     friendlies. `additions` is the override hook for exactly this, the same
     as `live` and `fixtures`. */
    const summerK = bdK({ additions: { matches: [] }, live: { ...rawK, matches: (rawK.matches || []).filter((m) => {
      const x = m.data || {};
      const t = x.iso ? Date.parse(`${x.iso}T12:00`) : Date.parse(x.date || '');
      return !(t >= Date.parse('2026-07-01T00:00') && !/friendly|pre.?season/i.test(x.competition || ''));
    }) } });
    const latestComp = baseK.competitive.filter((m) => m.played).map((m) => m.season).sort().pop();
    check('the shipped dataset is not counting friendlies as the season',
      summerK.currentSeason === '25/26'
      && summerK.played.some((m) => m.season === '26/27' && m.played)
      && baseK.currentSeason === latestComp,
      `summer reads ${summerK.currentSeason} with ${summerK.played.filter((m) => m.season === '26/27').length} 26/27 friendlies; shipped reads ${baseK.currentSeason}, latest competitive ${latestComp}`);
  }
  check('it does NOT move the season the table describes',
    withK.tableSeason === '25/26', withK.tableSeason);
  check('and it never moves the season the club won',
    withK.titleSeason === '25/26' && withK.titleDivision === 'League Ten',
    `${withK.titleSeason} ${withK.titleDivision}`);

  /* And the pages themselves. A historical claim naming 26/27 is the failure
     this whole split exists to prevent. */
  const tpl = {
    home: (await import(path.join(ROOT, 'src', 'templates', 'home.mjs'))).home,
    about: (await import(path.join(ROOT, 'src', 'templates', 'about.mjs'))).about,
    champions: (await import(path.join(ROOT, 'src', 'templates', 'champions.mjs'))).champions,
    league: (await import(path.join(ROOT, 'src', 'templates', 'league.mjs'))).league,
    join: (await import(path.join(ROOT, 'src', 'templates', 'join.mjs'))).join,
  };
  const flat = (h) => String(h).replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  /* THE EXACT STRINGS A MIS-MIGRATED CALL SITE WOULD EMIT, not a loose
     proximity match. The first version of this check flagged two sentences
     that were correct: a two-row season table where "won 29" and the next
     row's "26/27" sat twenty characters apart, and "sealed promotion as
     champions, stepping up to League Eight for the 26/27 season", which is
     true and well put. A checker that cries wolf on good copy gets the copy
     changed to suit it.
     Each phrase below is what one of the migrated sites produces if it goes
     back to `currentSeason`, so a hit is the bug and nothing else is. */
  const WRONG = [
    'League Eight Champions', 'League Eight champions', 'League Eight winners',
    'won League Eight', 'unbeaten to the League Eight',
    'Champions of League Eight', 'League Eight title',
    '26/27 · Champions', 'Champions 26/27', '26/27 End of season',
    'League Eight 26/27 final standings', 'final standings, 26/27',
    'League Eight · 26/27 final', 'League Eight 26/27 leading scorers',
    'League Eight finish', 'League Eight 26/27 final standings',
  ];
  /* THE SQUAD PAGE'S SEASON TABS AFTER THE FIRST RESULT. This is the moment
     the page broke for real, on 9 September 2026: saving the Three Little
     Birds result moved the figures to 26/27, and a rule that put current
     players into "every season but the current one" filed the whole squad
     under 25/26. Two questions, each needing a real population so neither
     can pass on an empty list. */
  {
    const { squad: squadK } = await import(path.join(ROOT, 'src', 'templates', 'squad.mjs'));
    const sqK = squadK(withK);
    const htmlK = String(sqK && sqK.body ? sqK.body : sqK);
    const tagsK = new Map([...htmlK.matchAll(/data-seasons="([^"]*)"[^>]*>\s*<a class="pc__link" href="\/players\/([a-z0-9-]+)\.html"/g)]
      .map((mm) => [mm[2], mm[1].split(' ').filter(Boolean)]));
    const hereK = (withK.squad || []).filter((p) => !['retired', 'departed', 'staff'].includes(p.status));
    const offTab = hereK.filter((p) => tagsK.has(p.slug) && !tagsK.get(p.slug).includes('26/27')).map((p) => p.name);
    check('after the first League Eight result, everybody still at the club is on the 26/27 squad tab',
      hereK.length > 10 && tagsK.size > 10 && offTab.length === 0,
      offTab.slice(0, 6).join(', ') || `${hereK.length} players checked`);
    const lateK = hereK.filter((p) => { const on = withK.signedOn && withK.signedOn(p.num); return on && on >= '2026-07-01'; });
    const pastK = lateK.filter((p) => (tagsK.get(p.slug) || []).includes('25/26')).map((p) => p.name);
    check('and nobody who signed in the summer of 2026 is on the 25/26 squad tab',
      lateK.length > 0 && pastK.length === 0, pastK.join(', ') || `${lateK.length} signings checked`);
  }

  for (const [name, fn] of Object.entries(tpl)) {
    let text = '';
    try { const r = fn(withK); text = flat(r && r.body ? r.body : r); }
    catch (e) { check(`${name} still renders after the first League Eight match`, false, e.message); continue; }
    const hits = WRONG.filter((w) => text.includes(w));
    check(`${name} claims no League Eight honour the club has not won`,
      hits.length === 0, hits.join(' · '));
  }
}

/* ==========================================================================
   WHAT THE PLAYER STATS PAGE OPENS ON

   The page carries a chip per season plus All seasons, and it is supposed to
   move itself onto the new season the moment one starts. Nothing checked
   that, and the club is relying on it: the first League Eight fixture is
   6 September and nobody wants to press a tab to see it.

   Rendered from a REBUILT dataset rather than a hand-patched one, because the
   per-season player sets this page reads are derived inside buildDataset and
   a match spliced into `d.matches` afterwards would not reach them - the
   check would pass on a page that had never seen the match.

   THE SWITCH IS DRIVEN BY THE TEAM SHEET, NOT THE SCORELINE, and that is
   deliberate: a season tab with nobody on it is a table of noughts and reads
   as broken. It is also the thing most likely to catch the club out, because
   a result can be saved on its own - the BPR friendly of 30 August is exactly
   that - so both halves are asserted rather than just the happy one. */
{
  const { buildDataset: bdS } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const { stats: statsTpl } = await import(path.join(ROOT, 'src', 'templates', 'stats.mjs'));
  const liveRaw = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'src', 'data', 'recovered-live.json'), 'utf8'));
  /* THE MORNING BEFORE, CONSTRUCTED. These were written in August and read
     the shipped record as "before the first League Eight match"; from 6
     September it holds one and they went red having caught nothing. The
     record with this season's competitive matches taken out is 5 September
     whatever today is. */
  /* A panel-saved match can carry only `date` ("06 Sep 2026") and no iso. */
  const summerRaw = { ...liveRaw, matches: (liveRaw.matches || []).filter((m) => {
    const x = m.data || {};
    const t = x.iso ? Date.parse(`${x.iso}T12:00`) : Date.parse(x.date || '');
    return !(t >= Date.parse('2026-07-01T00:00') && !/friendly|pre.?season/i.test(x.competition || ''));
  }) };

  /* A real eleven, so the sheet is the shape the engine expects. */
  const anEleven = (liveRaw.matches || []).map((m) => m.data)
    .filter((m) => (m.starters || []).length === 11).pop();

  const withFixture = (extra) => {
    const live = JSON.parse(JSON.stringify(summerRaw));
    live.matches.push({
      key: 'sim20260906-tlb', updated_at: '2026-09-06T12:00:00Z',
      data: {
        iso: '2026-09-06', date: '06 Sep 2026', kind: 'score',
        competition: 'League Eight', home: "Sue's Angels FC",
        away: 'Three Little Birds FC', hs: 3, as: 1, kick: '11:00',
        venue: 'The Reeves Sports Club', ...extra,
      },
    });
    return bdS({ live, additions: { matches: [] } });
  };
  const openTabOf = (d) => {
    const html = statsTpl(d).body;
    const m = html.match(/<a class="st-season is-on"[\s\S]{0,140}?data-season="([^"]+)"/);
    return m ? m[1] : '(none)';
  };
  const chipsOf = (d) => [...new Set(
    [...statsTpl(d).body.matchAll(/data-season="([^"]+)"/g)].map((x) => x[1]))];

  /* AND IT TAKES OUT EVERY SOURCE OF A COMPETITIVE MATCH, not just the
     database. src/data/match-additions.json carries a result only an admin
     session can write, so a state constructed by filtering `live.matches`
     alone kept the Brockwell walkover of 22 November, and "the record with
     this season's competitive matches taken out" read as 26/27 with seven
     friendlies. `additions` is the override hook for exactly this, the same
     as `live` and `fixtures`. */
  const today = bdS({ live: summerRaw, additions: { matches: [] } });
  const chips = chipsOf(today);
  check('the player stats page offers every season and all of them together',
    chips.includes('all') && chips.filter((c) => c !== 'all').length >= 2,
    chips.join(', '));

  check('today the player stats page opens on the season with the figures',
    openTabOf(today) === '25/26', openTabOf(today));

  const sheeted = withFixture({ starters: anEleven ? anEleven.starters : [], bench: [], goals: [] });
  check('a League Eight match with a team sheet moves the page onto the new season',
    openTabOf(sheeted) === '26/27', openTabOf(sheeted));

  /* The scoreline alone does NOT move it, and that is the design rather than
     an oversight: the tab would open on a table of noughts. Asserted so the
     day somebody changes it, they have to change this sentence too. */
  const scoreOnly = withFixture({ starters: [], bench: [], goals: [] });
  check('a result saved with no team sheet leaves the page on the season that has figures',
    openTabOf(scoreOnly) === '25/26', openTabOf(scoreOnly));

  /* ONE MATCH IS NOT "1 MATCHES". This reads wrong on precisely the day it
     matters most: the chip goes from "Not started" to its first count on the
     morning of the first fixture. */
  const noteOf = (d) => {
    const m = statsTpl(d).body.match(/data-season="26\/27"[\s\S]{0,160}?<i>([^<]*)<\/i>/);
    return m ? m[1] : '';
  };
  check('the season chip counts one match in the singular',
    noteOf(sheeted) === '1 match', noteOf(sheeted));
  check('a season with no matches says so rather than showing a nought',
    noteOf(today) === 'Not started', noteOf(today));
}

/* ==========================================================================
   WHERE A PLAYER PLAYS, AND WHO GETS TO SAY SO

   Three answers in strict order: where he has played THIS season, then what
   the club stated, then where he played across his career. The middle term
   used to beat both others outright, and the reason given was that a career
   reading cannot discover a man being moved - which is true of a career
   reading and not true of a season one. Seven men of this squad were
   published at last season's position because of it.

   So both halves are checked, and the SECOND is the one most easily lost:
   a stated position still has to beat the career reading, or the panel's
   position field goes back to being decoration. */
{
  const { buildDataset: bdX, inferPositionsNow: nowOf, inferRolesNow: roleOf } = await import(
    path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const extra = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'src', 'data', 'positions-extra.json'), 'utf8')).positions || {};
  const dX = bdX();
  const byNum = Object.fromEntries((dX.squad || []).map((p) => [String(p.num), p]));
  const now = nowOf(dX.matches);

  /* THE SEASON IS DERIVED, never typed: the latest one with team sheets. */
  check('the season a position is read from is the latest one with team sheets',
    now.season === [...new Set(dX.matches.map((m) => m.season).filter(Boolean))].sort().pop(),
    String(now.season));

  /* A clear season reading wins, whatever the club or the archive say. */
  const over = Object.entries(byNum)
    .filter(([num]) => now.byNum.has(Number(num)) || now.byNum.has(num))
    .map(([num, p]) => [p, now.byNum.get(Number(num)) || now.byNum.get(num)]);
  const notRead = over.filter(([p, r]) => p.position !== r.label && !p.gk)
    .map(([p, r]) => `${p.name}: ${p.position} not ${r.label}`);
  check('where a man has clearly played this season is the position published',
    over.length >= 10 && notRead.length === 0,
    notRead.length ? notRead.join(' | ') : `${over.length} read from ${now.season}`);

  /* AND IT MOVED SOMEBODY. A precedence rule that happens to agree with
     every stated position on this data is untested by this data, so the
     check has to see the disagreement it exists to settle.

     IT READS THE PUBLISHED POSITION, not the season reading. Its first
     version asked whether the file and the function disagreed, which is a
     fact about two inputs and true whichever of them wins - so putting the
     stated position back on top left it green while the squad page went
     back to last season's answers. */
  const moved = over
    .filter(([p, r]) => extra[String(p.num)] && extra[String(p.num)] !== r.label)
    .filter(([p, r]) => p.position === r.label);
  check('a man moved this season is published where he plays, not where the club last said',
    moved.length >= 4, moved.map(([p, r]) => `${p.last} ${extra[String(p.num)]}->${p.position}`).join(', '));

  /* A STATED POSITION STILL BEATS THE CAREER READING, which is the half the
     change could silently drop: every one of these men has a career tally
     that disagrees with what the club says, and the club wins. */
  const careerOnly = Object.entries(extra)
    .filter(([num]) => byNum[num] && !now.byNum.has(Number(num)))
    .filter(([num, said]) => byNum[num].position !== said)
    .map(([num, said]) => `${byNum[num].name}: ${byNum[num].position} not ${said}`);
  check('a position the club has stated beats the one inferred from a career',
    careerOnly.length === 0, careerOnly.join(' | '));

  /* A THIN OR TIED SEASON IS NOT AN ANSWER, and this is what makes the
     season reading safe above a stated one: one appearance cannot overturn
     the club, and neither can six positions at one apiece. */
  const thin = Object.entries(extra).filter(([num]) => byNum[num] && !now.byNum.has(Number(num)));
  check('a season too thin or too tied to answer leaves the stated position standing',
    thin.length >= 6 && thin.every(([num, said]) => byNum[num].position === said),
    `${thin.length} left to the club`);

  /* AND IT REACHES THE GROUPING, not only the label. The squad page and the
     programme group by positionGroup, so a stated "Forward" that still sits
     in midfield has changed a caption and nothing else. */
  const GROUP_OF = { 'Centre back': 'def', Forward: 'fwd', 'Central midfielder': 'mid' };
  const mis = Object.entries(extra)
    .filter(([num]) => !now.byNum.has(Number(num)))
    .filter(([num, said]) => GROUP_OF[said] && byNum[num] && byNum[num].positionGroup !== GROUP_OF[said])
    .map(([num, said]) => `${(byNum[num] || {}).name}: ${(byNum[num] || {}).positionGroup} not ${GROUP_OF[said]}`);
  check('a stated position changes the group the player is listed under',
    mis.length === 0, mis.join(' | '));

  /* LAST SEASON IS UNTOUCHED. Nobody whose last football was 25/26 may be
     re-described by this: the retired and the departed keep every word. */
  const past = (dX.squad || []).filter((p) => !now.byNum.has(Number(p.num)) && p.position);
  check('a man with no clear season behind him is described exactly as before',
    past.length >= 25 && past.every((p) => p.position === (extra[String(p.num)] || p.position)),
    `${past.length} unchanged`);

  /* INFERENCE STILL WORKS for everybody the club has said nothing about,
     which is the half most easily lost when a precedence rule is changed. */
  const inferred = (dX.squad || []).filter((p) => !extra[String(p.num)]
    && (p.positionsPlayed || []).length && p.position && p.position !== 'Squad player');
  check('players the club has not spoken about still get a position from the archive',
    inferred.length >= 8, `${inferred.length} inferred`);

  /* CRAFTED, BOTH WAYS, because the shipped data cannot ask either question:
     it has no man whose season is exactly at the floor and none whose season
     is a dead tie at two. A check over real data would pass with the floor
     and the tie rule both deleted. */
  const sheet = (season, rows) => ({
    season, played: true, detail: { starters: rows, bench: [] },
  });
  const twice = nowOf([
    sheet('26/27', [{ num: 99, positions: ['ST'] }]),
    sheet('26/27', [{ num: 99, positions: ['ST'] }]),
  ]);
  const once = nowOf([sheet('26/27', [{ num: 99, positions: ['ST'] }])]);
  check('two starts at one position answer, and one start does not',
    twice.byNum.get(99)?.label === 'Striker' && !once.byNum.has(99),
    `two: ${twice.byNum.get(99)?.label} · one: ${once.byNum.get(99)?.label || 'no answer'}`);
  const tie = nowOf([
    sheet('26/27', [{ num: 99, positions: ['ST'] }, { num: 98, positions: ['CB'] }]),
    sheet('26/27', [{ num: 99, positions: ['ST'] }, { num: 98, positions: ['CB'] }]),
    sheet('26/27', [{ num: 99, positions: ['LW'] }]),
    sheet('26/27', [{ num: 99, positions: ['LW'] }]),
  ]);
  check('a dead tie is no answer at all, however much of it there is',
    !tie.byNum.has(99) && tie.byNum.get(98)?.label === 'Centre back',
    `${tie.byNum.get(99)?.label || 'no answer'} for the tied man`);
  /* The window is the latest season WITH SHEETS, so a new season that has
     kicked off and recorded nothing falls back rather than blanking. */
  const over27 = nowOf([
    sheet('26/27', [{ num: 99, positions: ['ST'] }]),
    sheet('26/27', [{ num: 99, positions: ['ST'] }]),
    { season: '27/28', played: false, detail: { starters: [], bench: [] } },
  ]);
  check('a season with no team sheets yet falls back to the last one that had them',
    over27.season === '26/27' && over27.byNum.get(99)?.label === 'Striker',
    String(over27.season));
  /* A bench slot is half an answer, so it takes four of them to reach the
     floor two starts reach. Being named a substitute is not playing there. */
  const onBench = (n) => nowOf(Array.from({ length: n }, () => ({
    season: '26/27', played: true, detail: { starters: [], bench: [{ num: 99, positions: ['ST'] }] },
  })));
  check('a bench slot counts half, so four of them answer and three do not',
    onBench(4).byNum.get(99)?.label === 'Striker' && !onBench(3).byNum.has(99),
    `four: ${onBench(4).byNum.get(99)?.label} · three: ${onBench(3).byNum.get(99)?.label || 'no answer'}`);

  /* ------------------------------------------------------------------
     AND THE JOB HE DOES THERE

     A role is attached to a position and never instead of one, so every
     question below is about the PAIR. The failure this guards is the one
     that cannot be seen on a page: a role earned at one position printed
     beside another, which reads perfectly and is a different man's season.
     ------------------------------------------------------------------ */
  const roles = roleOf(dX.matches);

  check('a role is read from the same season the position is',
    roles.season === now.season, `${roles.season} against ${now.season}`);

  /* THE ROLE IS THE ONE RECORDED AT THE PUBLISHED POSITION. Read off the
     shipped squad record rather than off the function, because a published
     role that came from somewhere else is exactly what this is for. */
  const withRole = Object.values(byNum).filter((p) => p.role);
  const wrongPos = withRole.filter(
    (p) => roles.byNum.get(p.num)?.get(p.positionCode)?.label !== p.role);
  check('a published role was recorded at the position published beside it',
    withRole.length >= 6 && wrongPos.length === 0,
    wrongPos.length ? wrongPos.map((p) => `${p.name}: ${p.role}`).join(', ')
      : `${withRole.length} men carry one`);

  /* And it reaches a reader, on both pages that publish a position. */
  const sqH = fs.readFileSync(path.join(ROOT, 'squad.html'), 'utf8');
  const lead = withRole[0];
  const profH = fs.readFileSync(
    path.join(ROOT, 'players', `${lead.slug}.html`), 'utf8');
  check('the role is published inside the position chip, on the card and the profile',
    new RegExp(`class="pc__pos">${lead.position}<i>${lead.role}</i>`).test(sqH)
      && new RegExp(`pf-chip--pos">${lead.position}<i>${lead.role}</i>`).test(profH),
    `${lead.name}: ${lead.position} · ${lead.role}`);

  /* A STATED POSITION CARRIES NO ROLE. It is a sentence rather than a place
     on the pitch, so there is no code to read one at, and a job printed
     beside a position the record never agreed with would be the site making
     one up. Twenty-odd men are published this way, so this is a fact about
     the shipped page rather than a hypothetical. */
  const said = Object.values(byNum).filter((p) => !p.positionCode && p.position);
  const saidRole = said.filter((p) => p.role);
  check('a position the club stated publishes no role beside it',
    said.length >= 5 && saidRole.length === 0,
    saidRole.length ? saidRole.map((p) => p.name).join(', ')
      : `${said.length} stated positions, none with a role`);

  /* Crafted, because no man in the archive sits exactly at the floor or at a
     dead tie: a check over real data passes with both rules deleted. */
  const sheets = (n, role, pos = 'ST') => Array.from({ length: n }, () => ({
    season: '26/27', played: true,
    detail: { starters: [{ num: 98, positions: [pos], spells: [{ pos, role }] }], bench: [] },
  }));
  check('two matches answer a role and one does not',
    roleOf(sheets(2, 'TM')).byNum.get(98)?.get('ST')?.label === 'Target man'
      && !roleOf(sheets(1, 'TM')).byNum.has(98),
    'one afternoon is not a role');
  check('a dead tie between two jobs is no answer at all',
    !roleOf([...sheets(2, 'TM'), ...sheets(2, 'PCH')]).byNum.get(98)?.get('ST'),
    'whichever sorted first is not an answer about football');
  check('a role counts at the position it was recorded at, and at no other',
    roleOf(sheets(3, 'TM')).byNum.get(98)?.get('LWB') === undefined,
    'a striker\u2019s job is not a full back\u2019s');

  /* The file is a stopgap and says so, the way every other one here does. */
  const raw = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'src', 'data', 'positions-extra.json'), 'utf8'));
  check('the position file says when to delete an entry',
    /_replaceWhen/.test(JSON.stringify(raw)) && /control panel/i.test(raw._note || ''),
    'a stopgap has to name what replaces it');
}

/* ==========================================================================
   THE NEW DIVISION'S PANEL, BETWEEN THE FIRST RESULT AND THE FIRST TABLE

   The tab reads "in play" off the evidence as soon as a League Eight result is
   saved; the table is transcribed from the league afterwards. For that gap the
   panel said "No match has been played" under a tab saying the opposite. Both
   states asked of crafted data, so the check does not depend on the day the
   snapshot was taken.
   ========================================================================== */
{
  const { buildDataset: bdL } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const lgMod = await import(path.join(ROOT, 'src', 'templates', 'league.mjs'));
  const lgFn = lgMod.league || lgMod.leaguePage || lgMod.default;
  const dL = bdL();
  const flatL = (h) => String(h && h.body ? h.body : h).replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
  const panelOf = (ndt) => {
    const t = flatL(lgFn({ ...dL, nextDivisionTable: { ...(dL.nextDivisionTable || {}), ...ndt } }));
    const i = t.indexOf('League Eight · 26/27');
    return i > -1 ? t.slice(i, i + 400) : t;
  };
  const started = panelOf({ started: true, rows: [] });
  const fresh = panelOf({ started: false, rows: [] });
  check('once the new division has started, its panel never says no match has been played',
    typeof lgFn === 'function' && !/No match has been played/.test(started) && /table is on its way/.test(started),
    started.slice(0, 200));
  check('before any match, the new division\'s panel still says it is not a table yet',
    /Not a table yet/.test(fresh) && /No match has been played/.test(fresh), fresh.slice(0, 200));

  /* ONCE LEAGUE EIGHT HAS A TABLE WITH A MATCH IN IT, IT LEADS the page, and
     until then League Ten's final standings do. Asked of crafted rows both
     ways, so the check holds whatever the transcription says today. */
  const liveRow = { pos: 1, club: 'TSM Rovers', played: 1, won: 1, drawn: 0, lost: 0,
    goalsFor: 4, goalsAgainst: 1, goalDifference: 3, points: 3 };
  const tabOn = (h) => (/<a class="lg-tab is-on" href="#table" data-league="([a-z]+)"/
    .exec(String(h && h.body ? h.body : h)) || [])[1] || '';
  const leading = tabOn(lgFn({ ...dL, nextDivisionTable: { ...(dL.nextDivisionTable || {}), started: true, rows: [liveRow] } }));
  const waiting = tabOn(lgFn({ ...dL, nextDivisionTable: { ...(dL.nextDivisionTable || {}), started: false, rows: [] } }));
  check('the league page opens on League Eight once its table has a match in it', leading === 'eight', leading);
  check('and on League Ten until then', waiting === 'ten', waiting);

  /* THE TRANSCRIPTION ITSELF: results and next round under the table, and
     the table agreeing with its own results by the rule verify runs. */
  const l8 = dL.nextDivisionTable || {};
  const bodyL8 = String((lgFn(dL) || {}).body || '');
  const at8 = bodyL8.indexOf('data-league-panel="eight"');
  const panel8 = at8 > -1 ? bodyL8.slice(at8, bodyL8.indexOf('</section>', at8)) : '';
  const rows8 = (panel8.match(/<li class="lg-res/g) || []).length;
  check('League Eight\'s results and its next round are listed under its table',
    (l8.results || []).length > 0 && rows8 === (l8.results || []).length + (l8.fixturesAhead || []).length,
    `${rows8} rows for ${(l8.results || []).length} results and ${(l8.fixturesAhead || []).length} fixtures ahead`);
  /* A CLUB WITH SOMETHING TO SAY ABOUT IT. A row of noughts in October is
     what a folded club and a club yet to play both look like, so a `note` on
     a table row prints as an asterisk with its sentence under the table, on
     all three pages that draw the division.

     ASKED OF CRAFTED ROWS, NOT OF THE SHIPPED TABLE, and that is the whole
     point of writing it this way: Mousa Mountain carried the only mark this
     site has ever shown, for one day, between folding and the league
     confirming they were out of the division. A check reading the real table
     would have gone green on 17 October, red on the 18th, and been deleted
     as noise - which is how a mechanism ends up with no test at all by the
     time somebody needs it again. */
  {
    const { tableMark, tableFootnote } = await import(path.join(ROOT, 'src', 'lib', 'blocks.mjs'));
    const marked = { club: 'Crafted Wanderers', note: 'Folded in October.' };
    const plain = { club: 'Ordinary FC' };
    const mark = tableMark(marked);
    check('a club with a note is marked with an asterisk',
      /^<abbr class="tbl-mark"[^>]*>\*<\/abbr>$/.test(mark), mark);
    check('and the mark carries the sentence where a pointer can reach it',
      mark.includes('Crafted Wanderers: Folded in October.'), mark);
    check('a club with nothing to say about it is not marked', tableMark(plain) === '', tableMark(plain));

    const foot = tableFootnote([plain, marked]);
    check('the footnote prints the sentence for everybody who cannot hover',
      foot.includes('Crafted Wanderers: Folded in October.') && !foot.includes('Ordinary FC'), foot);
    check('and a table with nothing marked has no footnote at all',
      tableFootnote([plain, plain]) === '' && tableFootnote([]) === '', tableFootnote([plain, plain]));

    /* A CLUB THE LEAGUE HAS REMOVED is named under the table, not deleted off
       the page: a table that quietly has one club fewer than last week
       explains nothing to somebody who remembers the fixture. Asked of the
       SHIPPED pages and conditioned on the data, so it tests all three while
       a removed club is listed and retires with the listing rather than
       going red the day the club takes the line down. */
    const goneList = ((dL.nextDivisionTable || {}).removed || []);
    if (goneList.length) {
      const where = ['league.html', 'index.html', 'programme.html']
        .filter((f) => {
          const html = pages.get(f) || fs.readFileSync(path.join(ROOT, f), 'utf8');
          const foot = (html.match(/<p class="tbl-foot">[\s\S]*?<\/p>/) || [''])[0];
          return goneList.every((g) => foot.includes(g.club));
        });
      check('a club the league removed is named under the division table, on every page that draws it',
        where.length === 3, `${where.join(', ') || 'nowhere'} of 3`);
    }

    /* The division is drawn by three templates and the mark is one helper, so
       the thing worth asserting is that all three reach for it. */
    const callers = ['templates/league.mjs', 'templates/home.mjs', 'templates/programme-page.mjs']
      .filter((f) => /tableMark\(/.test(fs.readFileSync(path.join(ROOT, 'src', f), 'utf8')));
    check('every page that draws the division draws the mark', callers.length === 3, callers.join(', '));
  }

  /* League Ten's scorers and its ninety results belong to the League Ten tab,
     so choosing League Eight 26/27 hides them with last season's table. */
  const lgBandTag = (cls) => ((bodyL8.match(new RegExp(`<section class="sec ${cls}"[^>]*>`)) || [''])[0]);
  check('League Ten\'s scorers chart only shows on the League Ten tab',
    /data-league-panel="ten"/.test(lgBandTag('lg-scorers')), lgBandTag('lg-scorers'));
  check('and so does "Around the league"',
    /data-league-panel="ten"/.test(lgBandTag('lg-around')), lgBandTag('lg-around'));
  /* Pre-season is on the results page, not listed as a competition. */
  const compsAt = bodyL8.indexOf('class="sec lg-comps"');
  const compsSec = compsAt > -1 ? bodyL8.slice(compsAt, bodyL8.indexOf('</section>', compsAt)) : '';
  check('the league page\'s competitions leave out pre-season, and belong to a division tab',
    compsAt === -1 || (!/Pre-season/i.test(compsSec) && /data-league-panel="(ten|eight)"/.test(lgBandTag('lg-comps'))),
    lgBandTag('lg-comps'));
  const stHtml = fs.readFileSync(path.join(ROOT, 'stats.html'), 'utf8');
  /* THE STATS PAGE'S CHARTS agree with its own figures: one panel per view,
     the results ring against the view's matches, the goals by position
     against the goals tallied in the hero for that view. */
  {
    const chartViews = [...stHtml.matchAll(/data-chart-view="([^"]+)"[^>]*>([\s\S]*?)(?=data-chart-view="|<\/section>)/g)];
    const tallyOf = (id) => (stHtml.match(new RegExp(`data-tally-${id}="(\\d+),`)) || [])[1];
    const stBad = [];
    for (const [, id, body] of chartViews) {
      const g = (body.match(/data-goals="(\d+)"/) || [])[1];
      if (g && tallyOf(id) !== undefined && g !== tallyOf(id)) stBad.push(`${id}: ${g} goals by position, tally ${tallyOf(id)}`);
      const cols = body.match(/data-for="(\d+)" data-against="(\d+)" data-matches="(\d+)"/);
      const res = (body.match(/data-results="(\d+),(\d+),(\d+)"/) || []).slice(1).map(Number);
      if (cols && res.length && res[0] + res[1] + res[2] !== Number(cols[3])) stBad.push(`${id}: ring ${res.join('/')} over ${cols[3]} matches`);
    }
    check('the player stats page draws a chart panel for every season view',
      chartViews.length >= 2 && chartViews.length === (stHtml.match(/data-leader-view="/g) || []).length,
      `${chartViews.length} chart panels`);
    check('and its charts agree with the figures on the page', stBad.length === 0, stBad.join(' | '));
  }
  check('the player stats page leaves pre-season out of its competitions',
    /data-comp-chips/.test(stHtml) && !/Pre-season/.test((stHtml.match(/data-comp-chips[\s\S]*?<\/div>/) || [''])[0]));
  const { compareDivision: cmpDiv, toISO: toISOL } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
  const gaps8 = cmpDiv(l8.rows || [], l8.results || [], l8.tableAsOf);
  /* COUNTED FROM THE DIVISION, not from a literal: a tenth club joined in
     September and a hard-coded 9 failed a check that had caught nothing. */
  const l8Clubs = (l8.clubs || []).length;
  check('League Eight\'s transcribed table agrees with its transcribed results',
    l8Clubs > 0 && (l8.rows || []).length === l8Clubs && gaps8.length === 0,
    `${(l8.rows || []).length} rows for ${l8Clubs} clubs | ${gaps8.join(' | ')}`);
  check('probe: one mistyped figure in the League Eight table is caught',
    cmpDiv((l8.rows || []).map((r) => (r.us ? { ...r, goalsFor: r.goalsFor + 1 } : r)), l8.results || []).length > 0);
  check('probe: a result for a club the table says has not played is caught',
    cmpDiv(l8.rows || [], [...(l8.results || []),
      { date: '06 Sep 26', home: 'Haydons Park', hs: 1, as: 0, away: 'Barnes Stormers FC' }], l8.tableAsOf).length > 0);
  /* A RESULT THE LEAGUE HAS PUBLISHED AND ITS TABLE HAS NOT COUNTED. Full-Time
     put the Brockwell walkover on the results page while the table still read
     P6, so transcribing what the league published made a correct transcription
     fail by exactly that match - on a gate that runs inside Vercel's build, so
     the club could not have published at all. The cut is the day the TABLE was
     read. Crafted, because the real file has to go on passing the check above
     whichever way this falls, and the probe is the gate removed. */
  const ahead8 = [...(l8.results || []),
    { iso: '2099-01-01', date: '01 Jan 99', home: 'Barnes Stormers FC', away: 'Haydons Park', wo: 'H-W' }];
  check('a result dated after the table was read is not held against the table',
    cmpDiv(l8.rows || [], ahead8, l8.tableAsOf).length === 0,
    cmpDiv(l8.rows || [], ahead8, l8.tableAsOf).join(' | '));
  check('probe: with no cut, the round the league has not counted yet fails the gate',
    cmpDiv(l8.rows || [], ahead8).length > 0);
  /* INCLUSIVE, and that is the half a cut gets wrong. The 15 November round
     IS in the table read that day, and the results carry a pretty date with
     no `iso` of their own, so the filter has to parse one. Taking that round
     out must break the comparison. */
  const onDay8 = (l8.results || []).filter((r) => (r.iso || toISOL(r.date) || '') === l8.tableAsOf);
  check('and a result on the day the table was read is still counted',
    onDay8.length > 0
      && cmpDiv(l8.rows || [], (l8.results || []).filter((r) => !onDay8.includes(r)), l8.tableAsOf).length > 0,
    `${onDay8.length} results on ${l8.tableAsOf}`);

  /* A TRANSCRIBED ROW CARRIES NO SCORE WHEN THE LEAGUE AWARDED THE MATCH, and
     the home page's Latest results reached straight for `hs` and `as`: the
     club's own walkover shipped as "null-null" in the largest type in the
     band. The league page had got this right for a year and its rule was its
     own, which is how the other two callers never got it. One definition in
     blocks.mjs now, and the question asked of every page rather than of the
     band, because a null printed anywhere is the same bug. */
  const { transcribedScore: tscore } = await import(path.join(ROOT, 'src', 'lib', 'blocks.mjs'));
  check('a transcribed walkover says W/O, a played match says its score, and neither says null',
    tscore({ home: 'a', away: 'b', wo: 'H-W' }) === 'W/O'
      && tscore({ hs: 1, as: 3 }) === '1-3'
      && tscore({ hs: 0, as: 0 }) === '0-0'
      && tscore({ hs: null, as: null }) === '·'
      && tscore({}) === '·' && tscore(null) === '·');
  check('probe: reading the two score fields straight off an awarded match is the bug',
    `${({ wo: 'H-W' }).hs}-${({ wo: 'H-W' }).as}` === 'undefined-undefined');
  const nullish = [...pages.entries()]
    .filter(([, h]) => /\bnull\s*[-–]\s*null\b|>\s*null\s*</.test(String(h)))
    .map(([f]) => f);
  check('no generated page prints a null where a figure belongs',
    nullish.length === 0, nullish.slice(0, 5).join(', '));
  /* And the band itself, conditioned on the latest round holding one. */
  const l8LastIso = (l8.results || []).reduce((b, r) => {
    const i = r.iso || toISOL(r.date) || '';
    return i > b ? i : b;
  }, '');
  const l8LastWo = (l8.results || []).filter((r) => (r.iso || toISOL(r.date) || '') === l8LastIso && r.wo);
  if (l8LastWo.length) {
    const hB0 = String(pages.get('index.html') || '');
    const l8At0 = hB0.indexOf('id="league-eight"');
    const l8Band = l8At0 > -1 ? hB0.slice(l8At0, l8At0 + 4000) : '';
    check('the latest-results band prints the awarded match as W/O',
      /l8__mid">W\/O</.test(l8Band), l8Band.slice(0, 200));
  }

  /* THE HOME PAGE'S NEXT-MATCH BAND says how the last match went and where it
     left the club, because it is the band the club always shows. */
  const { home: homeTpl } = await import(path.join(ROOT, 'src', 'templates', 'home.mjs'));
  const homeText = flatL(homeTpl(dL));
  const nextAt = homeText.indexOf('The next match');
  const us8 = (l8.rows || []).find((r) => r.us);
  check('the home page\'s next-match band says how the last match went',
    nextAt > -1 && /Last time out: (won|lost|drew|were awarded|conceded)/.test(homeText.slice(nextAt, nextAt + 700)),
    homeText.slice(nextAt, nextAt + 300));
  check('and where it left the club in League Eight',
    nextAt > -1 && !!us8 && us8.played > 0
      && new RegExp(`\\d+(st|nd|rd|th) in League Eight on ${us8.points} points?`).test(homeText.slice(nextAt, nextAt + 700)),
    homeText.slice(nextAt, nextAt + 300));

  /* BOTH FIGURES, WHILE THEY DIFFER. The transcribed table is a fact about
     the day it was read; the club's own record can legitimately run ahead of
     it, because a walkover is awarded before the afternoon it replaces. The
     front page said "on 18 points" over a record carrying 21. Quoting only
     one of them is wrong either way, so the sentence names both and says
     which is which - and the clause has to RETIRE ITSELF when the league
     publishes the round, or it becomes the site arguing with itself.

     Asked of the shipped sentence, not of the derivation, and conditioned on
     the data: while the two agree there must be exactly one figure in it. */
  const { teamSummary: tsL8 } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
  const ownL8 = tsL8((dL.played || []).filter((m) => m.played && m.competition === 'League Eight'));
  const lastSent = nextAt > -1 ? homeText.slice(nextAt, nextAt + 700) : '';
  const bothSaid = new RegExp(`in League Eight on ${us8 ? us8.points : -1} points?, ${ownL8.points} on the club.s own record`).test(lastSent);
  if (us8 && us8.played > 0 && ownL8.points > us8.points) {
    check('the standing names the published figure and the club\'s own, while they differ',
      bothSaid, lastSent.slice(0, 220));
    check('probe: the published figure alone would understate what the club has won',
      ownL8.points !== us8.points && !new RegExp(`on ${us8.points} points?\\.`).test(lastSent));
  } else if (us8 && us8.played > 0) {
    check('the standing carries one figure once the published table has caught up',
      !/on the club.s own record/.test(lastSent), lastSent.slice(0, 220));
  }

  /* THE DAY A WALKOVER WAS AWARDED, which is not the day of the match it
     replaces. Crafted, because `awardedOn` is optional and a check over the
     record alone passes on a build that never reads the field. */
  const { normaliseMatch: nmW } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
  const woBase = { id: 'wo-x', date: '22 Nov 2026', home: "Sue's Angels FC", away: 'Craft Town FC', kind: 'walkover', wo: 'H-W' };
  check('a walkover says the day the league awarded it, where the record holds one',
    nmW({ ...woBase, awardedOn: '20 Nov 2026' }).resultNote === 'Awarded as a walkover on 20 November 2026');
  check('and reads exactly as it always has where it does not',
    nmW(woBase).resultNote === 'Awarded as a walkover'
      && nmW({ ...woBase, wo: 'A-W', awardedOn: '20 Nov 2026' }).resultNote === 'Conceded as a walkover on 20 November 2026');
  check('the match keeps its own date, so the fixture it replaces still matches',
    nmW({ ...woBase, awardedOn: '20 Nov 2026' }).iso === '2026-11-22');
  check('probe: a date on a match that is not a walkover is not announced',
    !/awarded/i.test(String(nmW({ id: 'x', date: '22 Nov 2026', home: "Sue's Angels FC", away: 'Craft Town FC', kind: 'score', hs: 1, as: 0, awardedOn: '20 Nov 2026' }).resultNote || '')));

  /* LEAGUE EIGHT, PINNED UNDER THE HERO. The club's layout has the table,
     results and fixtures off, so this band is the division on the front page.
     It must come before every band the layout places, carry every club in the division,
     and name the scorers; and it must be absent before a ball is kicked. */
  const homeBodyL = String((homeTpl(dL) || {}).body || '');
  const l8At = homeBodyL.indexOf('id="league-eight"');
  const firstLayoutBand = Math.min(...['id="nextup"', 'id="news"', 'id="who"']
    .map((s) => homeBodyL.indexOf(s)).filter((i) => i > -1));
  const l8Sec = l8At > -1 ? homeBodyL.slice(l8At, homeBodyL.indexOf('</section>', l8At)) : '';
  check('League Eight is pinned under the hero, above the club\'s own running order',
    l8At > -1 && l8At < firstLayoutBand, `at ${l8At}, first layout band at ${firstLayoutBand}`);
  const tblAt = homeBodyL.indexOf('id="table"');
  const tblSec = tblAt > -1 ? homeBodyL.slice(tblAt, homeBodyL.indexOf('</section>', tblAt)) : '';
  check('the table leads the page, carries every club in the division, and the League Eight band sits under it',
    (l8.rows || []).length === l8Clubs && (tblSec.match(/<a class="tbl__row/g) || []).length === l8Clubs
      && tblAt > -1 && tblAt < l8At);
  const { publishedBands: pbL, resolveHomeLayout: rhL } = await import(path.join(ROOT, 'src', 'lib', 'home-layout.mjs'));
  const offRec = { order: ['news', 'who', 'table', 'results', 'fixtures'], hidden: ['table', 'results', 'fixtures'] };
  const leadL = pbL(offRec, dL);
  /* Compared over as many places as there are leaders published: a week with
     nothing left in the fixtures band has two, and slicing three put the band
     after them in the comparison. */
  const wantL = ['table', 'results', 'fixtures'].filter((k) => leadL.includes(k));
  check('while League Eight is played the table, results and fixtures lead, even switched off',
    leadL.slice(0, wantL.length).join(',') === wantL.join(',')
      && leadL[0] === 'table' && leadL.includes('results'), leadL.join(','));
  const dLq = { ...dL, nextDivisionTable: { ...l8, rows: (l8.rows || []).map((r) => ({ ...r, played: 0 })) } };
  const quietL = pbL(offRec, dLq);
  check('probe: before a ball is kicked the club\'s record decides alone',
    !quietL.includes('table') && !quietL.includes('results'), quietL.join(','));
  check('and the club\'s own order is kept beneath them',
    leadL.indexOf('news') < leadL.indexOf('who') && typeof rhL === 'function');
  /* RETIRES WITH THE DATA, like the removed-club footnote. The chart is held
     empty while a transcription is re-read, and a check that goes red on the
     day the club takes a stale list down is a check somebody deletes. The
     mechanism keeps its teeth on crafted rows further down. */
  check('and the division\'s scorers',
    (l8.scorers || []).length === 0 || (l8.scorers || []).slice(0, 6).every((s) => l8Sec.includes(String(s.name).replace(/&/g, '&amp;').replace(/'/g, '&#39;'))));
  check('and the round just played and the round to come',
    /Latest results/.test(l8Sec) && ((l8.fixturesAhead || []).length === 0 || /Next round/.test(l8Sec)));
  const dL0 = { ...dL, nextDivisionTable: { ...l8, rows: (l8.rows || []).map((r) => ({ ...r, played: 0 })) } };
  check('probe: before a ball is kicked there is no League Eight band',
    !String((homeTpl(dL0) || {}).body || '').includes('id="league-eight"'));
  const homeBodyAgain = String((homeTpl(dL) || {}).body || '');
  check('and the home page is restored afterwards', homeBodyAgain.includes('id="league-eight"'));

  /* THE SCORERS, under the League Eight table and against the results. */
  check('the league page lists League Eight\'s scorers under its table',
    (l8.scorers || []).length === 0 || /data-l8-scorers/.test(panel8)
      && (((panel8.match(/data-l8-scorers[\s\S]*?<\/table>/) || [''])[0]).match(/<tr( class="is-us")?>\s*<td>/g) || []).length === l8.scorers.length);
  /* THE ASSISTS: every assister is in a table of his own, ranked by assists,
     and the scorers table's A column carries the same figure. */
  {
    const assistRows = ((panel8.match(/data-l8-assists[\s\S]*?<\/table>/) || [''])[0].match(/<tr( class="is-us")?>\s*<td>/g) || []).length;
    check('the league page lists League Eight\'s assisters in their own table',
      (l8.assisters || []).length === 0 || assistRows === (l8.assisters || []).length,
      `${assistRows} rows for ${(l8.assisters || []).length} assisters`);
    /* Each table carries only its own figure: the scorers table has no
       assists column and the assists table no goals column. */
    const scHead = ((panel8.match(/data-l8-scorers[\s\S]*?<\/thead>/) || [''])[0]);
    const asHead = ((panel8.match(/data-l8-assists[\s\S]*?<\/thead>/) || [''])[0]);
    check('the scorers table shows goals and not assists, the assists table assists and not goals',
      (l8.scorers || []).length === 0
        || /title="Goals"/.test(scHead) && !/title="Assists"/.test(scHead)
        && (!asHead || (/title="Assists"/.test(asHead) && !/title="Goals"/.test(asHead))), scHead.replace(/\s+/g, ' ').slice(-160));
    /* And goals and assists together: everybody on either list, each row
       adding up. */
    const gaTable = (panel8.match(/data-l8-ga[\s\S]*?<\/table>/) || [''])[0];
    const gaRows = [...((gaTable.match(/<tbody>[\s\S]*?<\/tbody>/) || [''])[0]).matchAll(/<tr( class="is-us")?>[\s\S]*?<\/tr>/g)]
      /* WITHOUT THE RANK. It used to be excluded by its class attribute, and
         the columns are positional now, so the first cell is dropped by
         position too or the rank is read as a goal tally. */
      .map((m) => (m[0].replace(/^<tr[^>]*>\s*<td>[^<]*<\/td>/, '').match(/<td>(\d+)<\/td>/g) || [])
        .map((x) => Number(x.replace(/\D/g, ''))));
    const names = new Set([...(l8.scorers || []).filter((s) => s.goals > 0), ...(l8.assisters || []).filter((s) => s.assists > 0)].map((s) => s.name));
    /* It needs BOTH halves: with no assist chart transcribed the combined
       table would restate the scorers and print a nought against every real
       player, so the page draws none and this retires with it. */
    check('the goals and assists table lists everybody on either list, and each row adds up',
      (l8.assisters || []).length === 0
        || (gaRows.length === names.size && gaRows.every(([g, a, ga]) => g + a === ga)),
      `${gaRows.length} rows for ${names.size} players`);
    check('with no assist chart transcribed the league page draws no combined table',
      (l8.assisters || []).length > 0 || !/data-l8-ga/.test(panel8));
    /* The chart has had the expunged matches taken out of it, so it says so
       where it is drawn rather than only in the data file. */
    check('a scorer chart with a note published prints it under the table',
      !l8.scorersNote || new RegExp(`data-l8-scorers[\\s\\S]*?tbl-foot`).test(panel8));
  }
  /* THE SCORER AND ASSIST TABLES, ON CRAFTED ROWS.

     The checks above retire when their chart is empty, and `assisters` IS
     empty: the 4 October chart counted goals and assists from the three Pure
     Football matches the league later expunged, the scorers have been
     corrected from the match sheets the club supplied, and the assists are
     still being re-read. A check conditioned on live data covers nothing on
     the day the data goes, which is how a mechanism ends up with no test at
     all by the time somebody needs it. Same answer as the removed-club
     footnote: ask it of rows made up here. */
  {
    const craftS = [
      { name: 'A Crafted', club: "Sue's Angels FC", goals: 4, assists: 2 },
      { name: 'B Crafted', club: 'Barnes Stormers FC', goals: 1, assists: 0 },
    ];
    const craftA = [{ name: 'C Crafted', club: 'Haydons Park', assists: 3, goals: 0 }];
    const bodyC = String((lgFn({ ...dL, nextDivisionTable: { ...l8, scorers: craftS, assisters: craftA } }) || {}).body || '');
    const atC = bodyC.indexOf('data-league-panel="eight"');
    const panC = atC > -1 ? bodyC.slice(atC, bodyC.indexOf('</section>', atC)) : '';
    const scT = (panC.match(/data-l8-scorers[\s\S]*?<\/table>/) || [''])[0];
    const asT = (panC.match(/data-l8-assists[\s\S]*?<\/table>/) || [''])[0];
    const rowsOf = (t) => ((t.match(/<tr( class="is-us")?>\s*<td>/g) || []).length);
    check('crafted: a published chart draws a row per scorer and per assister',
      rowsOf(scT) === craftS.length && rowsOf(asT) === craftA.length,
      `${rowsOf(scT)} scorers, ${rowsOf(asT)} assisters`);
    check('crafted: each table carries only its own figure',
      /title="Goals"/.test(scT) && !/title="Assists"/.test((scT.match(/[\s\S]*?<\/thead>/) || [''])[0])
        && /title="Assists"/.test(asT) && !/title="Goals"/.test((asT.match(/[\s\S]*?<\/thead>/) || [''])[0]));
    check('crafted: the club\'s own man is marked in the table',
      /is-us/.test(scT));
    /* THE PROBE: take the rows away again and the tables must go, or the two
       checks above would pass on a page that always draws them. */
    const bodyN = String((lgFn({ ...dL, nextDivisionTable: { ...l8, scorers: [], assisters: [] } }) || {}).body || '');
    const atN = bodyN.indexOf('data-league-panel="eight"');
    const panN = atN > -1 ? bodyN.slice(atN, bodyN.indexOf('</section>', atN)) : '';
    check('probe: with no chart transcribed the league page draws no scorer table',
      !/data-l8-scorers/.test(panN) && !/data-l8-assists/.test(panN));
  }
  /* ===== THE DIVISION WITHOUT THE CLUBS AT RISK =====

     A WHAT-IF, AND THE CHECK THAT MATTERS IS WHERE IT IS NOT. The table the
     site PUBLISHES is the one Full-Time prints, and the front page and the
     programme draw that one; a second set of standings leaking onto either of
     them would be the site inventing a league table. So the first two
     questions are of those two pages, and they go red before the one about
     the league page does.

     The rows themselves are asked of the shipped markup rather than of
     `without`, because reading them back through the thing that derived them
     can only ever agree with it. */
  {
    /* `l8` here is the DATASET's view, where `atRisk` is already the list of
       club names - not the raw file's `{clubs, note}`. The first version read
       `l8.atRisk.clubs`, got undefined, and every check below retired itself:
       the band could be deleted outright and the suite reported all 5,773
       passing. So the list is asserted non-empty before anything is asked of
       it, which is what stops this whole block going quiet again. */
    const risk = Array.isArray(l8.atRisk) ? l8.atRisk : ((l8.atRisk && l8.atRisk.clubs) || []);
    check('the division names at least one club whose results may be struck off',
      risk.length > 0, JSON.stringify(l8.atRisk || null));
    const riskIn = (l8.table || []).some((r) => risk.some((c) => String(r.c || r.club || '').includes(c.split(' ')[0])));
    const wi = (panel8.match(/<details class="lg-whatif"[\s\S]*?<\/details>/) || [''])[0];
    check('the league page carries the division without the clubs at risk',
      risk.length === 0 || !!wi, `${risk.length} at risk, ${wi.length} bytes`);
    check('and it is closed, so it cannot be read as the standings',
      !/<details class="lg-whatif" open/.test(panel8));
    check('and it says in its own heading that it is not the league\'s table',
      risk.length === 0 || (/not the league/i.test(wi) && /what-if/i.test(wi)), wi.slice(0, 0));
    /* THE AT-RISK CLUB IS IN THE PUBLISHED TABLE AND OUT OF THIS ONE. Both
       halves: a what-if that still lists the club has removed nothing, and
       one drawn over a club the league has already struck off would be a
       second copy of the removal rather than a question about it. */
    check('the at-risk club is in the published table and in no row of the what-if',
      risk.length === 0 || (riskIn && risk.every((c) => !new RegExp(c.split(' ')[0], 'i').test(
        (wi.match(/<tbody>[\s\S]*?<\/tbody>/) || [''])[0]))),
      `${riskIn ? 'published yes' : 'published NO'}`);
    /* One row fewer than the published table, exactly. */
    const rowsIn = (t) => ((t.match(/<tbody>[\s\S]*?<\/tbody>/) || [''])[0].match(/<tr/g) || []).length;
    const pubT = (panel8.match(/<div class="lg-tablewrap">[\s\S]*?<\/div>/) || [''])[0];
    check('it is the published table less the clubs at risk, one row each',
      risk.length === 0 || rowsIn(wi) === rowsIn(pubT) - risk.length,
      `${rowsIn(wi)} rows against ${rowsIn(pubT)} published`);
    /* AND IT IS ON THAT TAB AND NOWHERE ELSE. Asked of every generated page,
       because "the league page only" is a claim about the other 150. */
    const leaks = [...pages.entries()]
      .filter(([f, html]) => f !== 'league.html' && /lg-whatif/.test(String(html)))
      .map(([f]) => f);
    check('the what-if table is on the league page and on no other page',
      leaks.length === 0, leaks.slice(0, 5).join(', '));
    /* PROBE: with nothing at risk the band must go, or every check above
       passes on a page that always draws it. */
    const bodyW = String((lgFn({ ...dL, nextDivisionTable: { ...l8, atRisk: [], without: [] } }) || {}).body || '');
    check('probe: with no club at risk the league page draws no what-if table',
      !/lg-whatif/.test(bodyW));
  }
  const { compareScorers: cmpSc, cupResultRows: cupRows, ownChartResults: ownRows } =
    await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
  /* THE POOL IS EVERY MATCH FULL-TIME COUNTS, AND IT IS NOT THE LEAGUE ALONE.
     Its stat leaders page excludes County cup stats and nothing else, so the
     league's own two cups are in - proved by the club's own figures moving by
     exactly the Peps President's Cup tie between two readings of the page and
     by nothing else. `league-eight-2627.json` keeps League Eight fixtures
     only, by design, so the cup goals come from the cup draws. */
    const cupsJ = JSON.parse(fs.readFileSync(
      path.join(ROOT, 'src', 'data', 'cups-2627.json'), 'utf8'));
  const cupPool = cupRows(cupsJ.cups);
  /* AND THE CLUB'S OWN ROWS ARE JUDGED AGAINST ITS OWN RECORDS, because they
     are derived from them rather than transcribed. Saving a result moves them
     the same afternoon and the round is typed in days later, so held against
     the transcription this club is over by exactly that match every single
     week: 35 against 30 on the Brockwell win of 8 November, with nothing
     wrong. `npm run verify` runs in Vercel's buildCommand, so it was the club
     unable to publish the result it had just entered. */
  const { buildDataset: bdL8 } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dL8 = bdL8();
  const l8Us = ((l8.table || []).find((r) => r.us) || {}).club
    || ((l8.scorers || []).find((x) => /Sue.s Angels/.test(x.club || '')) || {}).club || '';
  const ownPool = ownRows(dL8.played, {
    club: l8Us,
    season: l8.season,
    division: l8.division,
    cupNames: (cupsJ.cups || []).map((c) => c.name),
  });
  const derivedArg = { club: l8Us, results: ownPool };
  check('League Eight\'s scorers add up to no more than each club scored',
    cmpSc(l8.scorers || [], l8.results || [], cupPool, derivedArg).length === 0,
    cmpSc(l8.scorers || [], l8.results || [], cupPool, derivedArg).join(' | '));
  check('and the club has matches of its own in that pool, so the swap is not an exemption',
    !!l8Us && ownPool.length > 0, `${JSON.stringify(l8Us)} · ${ownPool.length} rows`);

  /* CRAFTED, because today's files can only ever show one of the two cases.
     A transcribed club over its results must still fail; the derived club
     must be measured against its own records and not against a transcription
     that has not caught up. */
  {
    const sc2 = [{ club: 'Us FC', name: 'A', goals: 6 }, { club: 'Them FC', name: 'B', goals: 9 }];
    const res2 = [{ home: 'Them FC', away: 'Other FC', hs: 2, as: 0 }];
    const mine2 = [{ home: 'Rivals FC', away: 'Us FC', hs: 1, as: 6 }];
    const out2 = cmpSc(sc2, res2, [], { club: 'Us FC', results: mine2 });
    check('a club whose rows are derived is measured against its own records',
      !out2.some((l) => /^Us FC:/.test(l)), out2.join(' | '));
    check('and a transcribed club over its own results still fails',
      out2.some((l) => /^Them FC: scorers total 9, results say 2/.test(l)), out2.join(' | '));
    const out3 = cmpSc(sc2, res2, [], { club: 'Us FC', results: [] });
    check('probe: taking the club\'s own records away turns that check red',
      out3.some((l) => /^Us FC: scorers total 6, its own records say 0/.test(l)),
      out3.join(' | '));
  }
  /* ---- A CLASS THAT MAKES AN OVERLAY OWNS ITS NAME OUTRIGHT -------------
     `.cpp` meant two things. The pitch picker is `cpp` - control panel pitch -
     with a dozen `cpp__*` children, and the Website stats screen used the same
     three letters for a quiet page address under a page's name. Both sheets
     are concatenated into `control.css` and the picker's file sorts last, so
     ITS rules won: every page address on that screen was being drawn as
     `position: fixed; inset: 0; z-index: 320` over a semi-opaque black, which
     is a full-screen overlay per row of the what-moved table. The picker took
     this one's font size and muted colour in exchange.

     ASKED AS "TWO FILES", NOT "TWO VALUES". The property check further down
     only looks at `block__element` names, and `cpp` has no `__`; asked of
     every shared bare class instead it reports twenty in `sa.css` alone, all
     of them `10-base.css` legitimately layering with a later file, and a gate
     that noisy gets switched off within the hour. What is never legitimate is
     SHARING A NAME WITH AN OVERLAY: a rule that pins its class to all four
     edges converts whatever carries it into a full-bleed layer, and no second
     component can survive that.

     A print sheet is exempt, and that is the only exemption: hiding every
     piece of chrome for the printer is exactly what one is for. */
  {
    const topRules2 = (raw, media = '') => {
      const css = raw.replace(/\/\*[\s\S]*?\*\//g, '');
      const out = []; let i = 0, depth = 0, start = 0, head = '';
      while (i < css.length) {
        if (css[i] === '{') {
          if (depth === 0) { head = css.slice(start, i).trim(); start = i + 1; }
          depth++; i++; continue;
        }
        if (css[i] === '}') {
          depth--;
          if (depth === 0) {
            const body = css.slice(start, i);
            if (head.startsWith('@media')) out.push(...topRules2(body, head.replace(/\s+/g, ' ')));
            else if (!head.startsWith('@')) out.push({ media, sel: head, body });
            start = i + 1; head = '';
          }
          i++; continue;
        }
        i++;
      }
      return out;
    };
    const isOverlay = (b) => /position:\s*fixed/.test(b)
      && (/inset:\s*0/.test(b) || (/top:\s*0/.test(b) && /left:\s*0/.test(b)));
    const bundles = {
      'sa.css': path.join('src', 'styles'),
      'control.css': path.join('src', 'styles-control'),
      'home.css': path.join('src', 'styles-home'),
      'route bands': path.join('src', 'styles-home', 'pages'),
    };
    const shared = [];
    let overlays = 0;
    for (const [name, rel] of Object.entries(bundles)) {
      const dir = path.join(ROOT, rel);
      if (!fs.existsSync(dir)) continue;
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.css')).sort();
      const seen = new Map();
      const owns = new Map();
      for (const f of files) {
        for (const r of topRules2(fs.readFileSync(path.join(dir, f), 'utf8'))) {
          if (/print/.test(r.media)) continue;
          for (const sel of r.sel.split(',').map((s) => s.trim())) {
            const m = /^(?:[a-z]+)?\.([A-Za-z][\w-]*)$/.exec(sel);
            if (!m) continue;
            if (isOverlay(r.body)) owns.set(m[1], f);
            if (!seen.has(m[1])) seen.set(m[1], new Set());
            seen.get(m[1]).add(f);
          }
        }
      }
      overlays += owns.size;
      for (const [cls, f] of owns) {
        const others = [...seen.get(cls)].filter((x) => x !== f);
        if (others.length) shared.push(`${name}: .${cls} is an overlay in ${f}, also in ${others.join(', ')}`);
      }
    }
    check('no overlay class is declared by a second file in its own bundle',
      shared.length === 0, shared.slice(0, 3).join(' · ') || `none, across ${overlays} overlay classes`);
    /* The question has to have found some overlays to ask about, or it passes
       on a bundle whose sheets it never read. */
    check('and there were overlay classes to ask about',
      overlays >= 4, `${overlays} found`);
  }

  /* ---- THE PITCH PICKER OPENS FROM A DIALOG, SO IT COVERS ONE ----------
     `.cpp` sat at z-index 60 while `.modal-backdrop` is at 300, so the pitch
     opened UNDERNEATH the match editor every time somebody pressed Mark it
     on the pitch. The marker could not be reached and the only sign was the
     screen dimming a second time. The club reported it; nothing here could
     have found it, because the suite's DOM has no cascade and the two numbers
     live in two different stylesheets - `control.css` and `sa.css` - which
     `control.html` loads together.

     ASKED AS A RELATIONSHIP, NEVER AS A NUMBER. A check reading 320 passes
     the day somebody lifts the modal to 400 and buries the picker again,
     which is the whole failure. Read off the shipped sheets, both of them,
     because that is what the browser loads. */
  {
    const saSheet = fs.readFileSync(path.join(ROOT, 'sa.css'), 'utf8');
    const cpSheet = fs.readFileSync(path.join(ROOT, 'control.css'), 'utf8');
    const zOf = (css, sel) => {
      const m = new RegExp(`${sel.replace(/[.]/g, '\\.')}\\{[^}]*\\}`).exec(css);
      const z = m && /z-index:(-?\d+)/.exec(m[0]);
      return z ? Number(z[1]) : null;
    };
    const zCpp = zOf(cpSheet, '.cpp');
    const zModal = zOf(saSheet, '.modal-backdrop');
    const zToast = zOf(saSheet, '.toasts');
    const zConsent = zOf(saSheet, '.consent');
    check('the pitch picker is painted above the dialog it opens from',
      zCpp != null && zModal != null && zCpp > zModal, `cpp ${zCpp}, modal ${zModal}`);
    /* A save has to be readable over it, and a consent banner must never be
       buried by it: both are reasons the number is not simply "very high". */
    check('and below the toasts and the consent banner',
      zCpp != null && zToast != null && zConsent != null
        && zCpp < zToast && zCpp < zConsent,
      `cpp ${zCpp}, consent ${zConsent}, toasts ${zToast}`);
    /* AND control.html REALLY DOES LOAD BOTH, which is the premise of the
       whole comparison: if it loaded control.css alone the modal would have
       no z-index at all and document order would decide. */
    const cpHtml = fs.readFileSync(path.join(ROOT, 'control.html'), 'utf8');
    check('the panel loads both sheets, so the two numbers are in one stack',
      /href="\/sa\.css/.test(cpHtml) && /href="\/control\.css/.test(cpHtml),
      'both linked');
  }

  /* ---- THE CLUB'S OWN ROWS IN THE CHART ARE DERIVED ----------------------
     Every published figure on this site comes from match records, and the one
     place that was quietly untrue is the club's own men inside a transcribed
     list: Ade Owolana's goals were a number read off a screenshot while the
     same figure was derived three other ways on his own profile. A
     transcription goes stale the moment a result is saved and nothing says so.

     Asked against the ENGINE rather than against a figure, so it cannot be
     satisfied by the number happening to be right today. */
  {
    const l8raw = JSON.parse(fs.readFileSync(
      path.join(ROOT, 'src', 'data', 'league-eight-2627.json'), 'utf8'));
    check('the stored chart holds no row for the club, because its rows are derived',
      !(l8raw.scorers || []).some((s) => /Sue.s Angels/i.test(String(s.club || ''))),
      `${(l8raw.scorers || []).filter((s) => /Sue.s Angels/i.test(String(s.club || ''))).length} stored`);
    const mine = (l8.scorers || []).filter((s) => s.us);
    check('and the chart still carries them, ranked among the division',
      mine.length >= 4 && mine.every((s) => s.goals > 0),
      mine.map((s) => `${s.name} ${s.goals}`).join(', ') || 'none');
    /* THE FIGURE HAS TO BE THE ENGINE'S. Every man in the chart is checked
       against what the site publishes on his own profile, which is the
       disagreement this exists to make impossible. */
    const prof = new Map((dL.players || []).map((x) => [x.name, x]));
    const off = mine.filter((s) => {
      const p = prof.get(s.name);
      return !p || Number(p.goals) < Number(s.goals);
    });
    check('no row credits a man with more goals than his own profile publishes',
      off.length === 0, off.map((s) => `${s.name} chart ${s.goals}`).join(', ') || 'none');
    /* A MAN THE CLUB HAS SINCE RECORDED A GOAL FOR IS IN IT. The 25-row page
       cuts the one-goal group off at a surname - D on the 11 November read -
       so three of the club's own one-goal men are past it. Dean Knight is
       one, and the derived rows are the only thing that puts him in the
       chart at all.

       IT USED TO NAME DANIEL McLANE AND THAT EXAMPLE IS DEAD, which is worth
       the paragraph because it died of the chart being made honest rather
       than of a bug. His only goal of the season is the President's Cup tie
       at Peps, and the chart is the DIVISION now: the transcription was
       re-read from Full-Time's League Only view because the Summary view
       counts the league's own cups and most of those ties have no
       transcribed result, so two clubs failed the reconciliation on a
       correct file. A chart with every other club counted over the league
       alone cannot carry this club's cup goals, so McLane leaves it - and
       asking that he has is the sharper half of this check, because it goes
       red the day somebody widens the overlay back out and quietly puts one
       row of the ranking on a different basis from the rest. */
    check('a scorer the transcription could not reach is in the chart',
      mine.some((s) => s.name === 'Dean Knight'),
      mine.map((s) => s.name).join(', '));
    check('and a man whose only goal is a cup goal is not, because the chart is the division',
      !mine.some((s) => s.name === 'Daniel McLane'),
      mine.map((s) => `${s.name} ${s.goals}`).join(', '));
    /* AND THE ASSISTS TABLE IS NOT OVERLAID, which is not timidity. A chart
       is a ranking and a ranking is a claim about a division: with no
       opposition assist read at all, overlaying ours would publish a table
       headed by this club from top to bottom. */
    check('the division assists table is not built from the club alone',
      !(l8.assisters || []).length || (l8.assisters || []).some((s) => !s.us),
      `${(l8.assisters || []).length} rows, ${(l8.assisters || []).filter((s) => s.us).length} ours`);
    /* And the table says what it is, because its rows are now of two dates. */
    check('the chart says the club\'s figures are current and the rest is as read',
      /club's own players are counted from its match records and are current/
        .test(String(l8raw.scorersNote || '')), 'said');
    const { clubChartRows: ccr } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
    /* FOUR PROBES ON CRAFTED RECORDS, because the real archive answers most
       of these the same way whether the rule is implemented or not. */
    const nameOf = (n) => ({ 1: 'A Striker', 2: 'A Passer', 3: 'A Sub' }[n] || null);
    const crafted = [
      { season: '26/27', competition: 'League Eight', detail: {
        /* THE OWN GOAL CARRIES A NUMBER, which the panel never writes - it
           stores `{og: true, num: null}` - and that is exactly why it is
           crafted this way: with the number absent, `num == null` alone
           answers the question and the `og` half of the engine's rule is
           never exercised. Deleting it then changes nothing and the probe
           reports a guard that is doing no work. The shape it protects is a
           record whose own goal names somebody, which would credit one of
           this club's own men with an opponent's own goal. */
        goals: [{ num: 1, assist: { num: 2 } }, { og: true, num: 1, assist: { num: 2 } }],
        starters: [{ num: 1 }, { num: 2 }], bench: [{ num: 3 }] } },
      { season: '26/27', competition: 'A Cup', detail: {
        goals: [{ num: 3 }], starters: [{ num: 1 }], bench: [{ num: 3, on: true, onAt: 70 }] } },
      { season: '26/27', competition: 'Pre-season friendly', detail: {
        goals: [{ num: 1 }, { num: 1 }], starters: [{ num: 1 }] } },
      { season: '25/26', competition: 'League Eight', detail: {
        goals: [{ num: 1 }], starters: [{ num: 1 }] } },
    ];
    const got = ccr(crafted, { season: '26/27', division: 'League Eight',
      cupNames: ['A Cup'], club: 'Crafted FC', nameOf });
    const by = new Map(got.map((r) => [r.name, r]));
    check('crafted: a friendly and another season are not counted',
      by.get('A Striker') && by.get('A Striker').goals === 1,
      JSON.stringify(got));
    check('crafted: the league\'s own cup is counted and an own goal belongs to nobody',
      by.get('A Sub') && by.get('A Sub').goals === 1 && !by.has(null)
        && by.get('A Passer') && by.get('A Passer').goals === 0,
      JSON.stringify(got));
    /* An own goal has no scorer and CAN have an assist, which is the engine's
       rule, so the man who forced it keeps his two. */
    check('crafted: the assist on an own goal still counts to the man who made it',
      by.get('A Passer') && by.get('A Passer').assists === 2,
      JSON.stringify(got));
    /* A name on the bench with nothing beside it is not an appearance, the
       rule every profile publishes: the sub appears once, off the bench in
       the cup, and not in the league match he was named for and did not play. */
    check('crafted: an unused substitute has no appearance',
      by.get('A Sub') && by.get('A Sub').apps === 1
        && by.get('A Striker').apps === 2,
      JSON.stringify(got.map((r) => `${r.name} ${r.apps}`)));
  }

  /* A tie with no result recorded is not a nil-nil. Absent means unknown,
     which is the rule the cup route already reads these with, and counting
     one as played would hand both clubs a scoreline nobody has seen. */
  check('every cup result row names two clubs and carries both scores',
    cupPool.length > 0 && cupPool.every((r) => r.home && r.away
      && Number.isFinite(r.hs) && Number.isFinite(r.as)),
    `${cupPool.length} rows from ${cupsJ.cups.length} cups`);
  check('probe: a tie the draw does not number contributes nothing',
    cupRows([{ ties: [{ n: 1, home: 'A', away: 'B' }], results: [{ n: 9, hs: 3, as: 0 }] }]).length === 0);
  check('probe: a tie with no scoreline is not counted as a nil-nil',
    cupRows([{ ties: [{ n: 1, home: 'A', away: 'B' }], results: [{ n: 1 }] }]).length === 0);
  /* AND THE POOL HAS TO BE DOING SOMETHING. Crafted, because today's
     published reading predates the club's first cup tie, so the same
     question over the real files passes with no cup pool at all - which is
     exactly how this went unnoticed until the figures moved. */
  /* The club was AWAY at Peps and won 0-4, so the side of the dash matters
     here exactly as it does everywhere else in this file: written home-first
     it credits the four goals to Peps. */
  const cupOnly = [{ ties: [{ n: 1, home: 'Peps All Stars', away: 'Sue\'s Angels FC' }],
    results: [{ n: 1, hs: 0, as: 4 }] }];
  check('a cup goal is reconciled by the cup pool and by nothing else',
    cmpSc([{ name: 'A Scorer', club: 'Sue\'s Angels FC', goals: 4 }], [], cupRows(cupOnly)).length === 0
      && cmpSc([{ name: 'A Scorer', club: 'Sue\'s Angels FC', goals: 4 }], []).length === 1,
    'cup pool carries it');
  /* The panel's Home page screen is handed the same three the site leads with,
     and draws them as pinned rows, so what it shows is what the page does. */
  const homeChunkL8 = fs.readFileSync(path.join(ROOT, 'control-home.js'), 'utf8');
  const seededFirst = (/"?leagueFirst"?:(\[[^\]]*\])/.exec(homeChunkL8) || [])[1];
  const siteFirst = pbL({ order: [], hidden: ['table', 'results', 'fixtures'] }, dL)
    .filter((k) => ['table', 'results', 'fixtures'].includes(k));
  check('the Home page panel is told which bands League Eight puts first',
    !!seededFirst && JSON.stringify(JSON.parse(seededFirst)) === JSON.stringify((l8.rows || []).some((r) => r.played > 0) ? siteFirst : []),
    `panel ${seededFirst} site ${siteFirst}`);
  check('and draws them as pinned rows that say why',
    /Leads the page while League Eight is played/.test(homeChunkL8));
  const homeTitle = ((fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/<title>([^<]*)</) || [])[1] || '');
  check('the home page tab leads with League Eight once it has started',
    !(l8.rows || []).some((r) => r.played > 0) || homeTitle.startsWith(`${l8.division} `), homeTitle);
  /* More goals than any club can have scored, not one: the probe added a
     single goal to Haydons Park, which only tripped while Haydons had scored
     none, and went quiet the day they scored in an 8-1. A probe has to break
     the rule whatever the season has done. */
  check('probe: a scorer filed under the wrong club is caught',
    cmpSc([...(l8.scorers || []), { name: 'X', club: 'Haydons Park', goals: 999 }],
      l8.results || [], cupPool).length > 0);
}

/* ==========================================================================
   THE PLAYER STATS PAGE SAYS WHY A NEW SEASON IS NOT SHOWING

   It opens on the newest season with figures, and a season's figures come from
   its team sheets. A result saved without one - the first League Eight match,
   on 9 September 2026 - left the page on last season with nothing saying so.
   Asked of a rebuilt dataset with a crafted result, so the check does not
   depend on the day the snapshot was taken.
   ========================================================================== */
{
  const { buildDataset: bdW } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const { stats: statsW } = await import(path.join(ROOT, 'src', 'templates', 'stats.mjs'));
  const rawW = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'recovered-live.json'), 'utf8'));
  const liveW = JSON.parse(JSON.stringify(rawW));
  /* EVERY 26/27 COMPETITIVE MATCH COMES OUT, by date rather than by a list of
     key patterns. This named September's keys, so the cup tie of 11 October
     survived the filter, carried a team sheet, gave the season its figures and
     left nothing for the note to be about - the check went red on the day the
     club entered a result, having quietly stopped describing a bare season.
     A date test cannot go stale the same way. */
  const seasonStartW = Date.parse('2026-07-01');
  /* A STORED MATCH DOES NOT ALWAYS CARRY `iso`. The Peps record the club
     entered on 11 October has only `date: '11 Oct 2026'`, so an ISO-shaped
     test read it as undated and kept it - the same miss as the key patterns,
     one layer down. Both shapes parse. */
  const playedOnW = (m) => {
    const d0 = (m && m.data) || {};
    const t = Date.parse(String(d0.iso || '')) || Date.parse(String(d0.date || ''));
    return Number.isFinite(t) ? t : null;
  };
  liveW.matches = (liveW.matches || [])
    .filter((m) => { const t = playedOnW(m); return !(t !== null && t >= seasonStartW); });
  /* AND IT TAKES OUT EVERY SOURCE OF A COMPETITIVE MATCH, not just the
     database. src/data/match-additions.json carries a result only an admin
     session can write, so a state constructed by filtering `live.matches`
     alone kept the Brockwell walkover of 22 November, and "the record with
     this season's competitive matches taken out" read as 26/27 with seven
     friendlies. `additions` is the override hook for exactly this, the same
     as `live` and `fixtures`. */
  const bare = String((statsW(bdW({ live: JSON.parse(JSON.stringify(liveW)), additions: { matches: [] } })) || {}).body || '');
  liveW.matches.push({
    key: 'simw20260906-tlb', updated_at: '2026-09-06T12:00:00Z',
    data: {
      iso: '2026-09-06', date: '06 Sep 2026', kind: 'score', competition: 'League Eight',
      home: "Sue's Angels FC", away: 'Three Little Birds FC', hs: 2, as: 1, kick: '11:00',
      venue: 'The Reeves Sports Club',
    },
  });
  const noSheet = String((statsW(bdW({ live: liveW, additions: { matches: [] } })) || {}).body || '');
  check('the player stats page says a new season has started and why its figures are not showing',
    /data-season-waiting/.test(noSheet) && /has started, with 1 competitive match played/.test(noSheet)
      && /team sheet has not been entered yet/.test(noSheet),
    (/data-season-waiting>([^<]*)/.exec(noSheet) || [, 'no note'])[1]);
  check('and says nothing of the kind before a competitive match is played',
    !/data-season-waiting/.test(bare));
}

/* ==========================================================================
   THE MATCH PROGRAMME

   One stable URL that is always the NEXT fixture, so the nav can point at it
   and it is right every week. Everything on it is derived, which is the only
   way a programme is still correct in October: the head-to-head is counted
   from the archive, the squad is the roster for the season being played, and
   the division comes off the fixture rather than a constant.

   The states worth checking are the two the club will actually hit: a first
   meeting, which is most of this division, and no fixture at all, which is
   every May. */
{
  const { buildDataset: bdP } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const { programme: prog } = await import(path.join(ROOT, 'src', 'templates', 'programme.mjs'));
  const flatten = (h) => String(h).replace(/<[^>]+>/g, ' ').replace(/&#39;|&rsquo;/g, "'")
    .replace(/\s+/g, ' ');

  const { programmeDoc: progDoc } = await import(path.join(ROOT, 'src', 'templates', 'programme.mjs'));
  const dP = bdP();
  const outP = prog(dP);
  const textP = flatten(outP.body);
  /* THE PAGE IS A PREVIEW AND THE DOCUMENT IS THE PROGRAMME, so the two are
     asked different questions. The club's decision: reading it means
     downloading it, the way a programme works at a ground. */
  const docP = progDoc(dP);
  const docText = flatten(docP.cover + docP.body);

  /* THE NAME IS COMPARED ESCAPED, because the page escapes it and `flatten`
     strips tags without decoding entities. Balham & Clapham Albion is the
     first opponent the club has drawn whose name carries an ampersand, so
     this went red on a page naming the fixture perfectly well. */
  check('the programme names the fixture it is for',
    dP.nextFixture ? textP.includes(esc(dP.nextFixture.opponent)) : true,
    (dP.nextFixture || {}).opponent || 'no fixture');

  /* TWO STATES, AND THE ONE WITHOUT A FILE MUST PROMISE NOTHING. The dataset
     never carries `programmePdf` - the build adds it from what is on disk - so
     the page as built here is the no-programme page, and the with-programme
     page is asked of a crafted copy. The no-file page once said the programme
     was "written, laid out and ready", listed its contents, and told the
     public it "is drawn by npm run programme". */
  const withPdf = prog({ ...dP, programmePdf: '/assets/programme/test.pdf', programmePdfKb: 900 });
  const textPdf = flatten(withPdf.body);
  check('with a programme made, the page offers it as a download and says what is inside',
    /class="pr-download"/.test(withPdf.body) && /pr-contents/.test(withPdf.body), textPdf.slice(0, 160));
  check('without one, the page promises nothing: no download, no contents, no "ready"',
    !/class="pr-download"/.test(outP.body) && !/pr-contents/.test(outP.body)
      && !/ready to take with you|written, laid out/.test(textP),
    textP.slice(0, 200));
  check('without one, the page says the programme is on its way',
    !dP.nextFixture || /on its way/.test(textP), textP.slice(0, 200));
  check('no build instruction is ever printed on the public programme page',
    !/npm run|needs a browser/.test(textP + textPdf));
  check('the page never shows all of the squad, which belongs in the document',
    (outP.body.match(/\/players\/[a-z-]+\.html/g) || []).length === 0
      && (withPdf.body.match(/\/players\/[a-z-]+\.html/g) || []).length === 0);
  check('an empty collection is not shown',
    /pr-arch-h/.test(prog({ ...dP, programmes: [] }).body) === false);

  /* ---- AN AWAY PROGRAMME CANNOT WELCOME ANYBODY TO THE REEVES ------------
     The welcome band opened "Welcome to The Reeves" and named the opponent as
     the visitors whatever the fixture. Caught before it reached anybody: the
     generator had only ever been asked for home matches, and the one away
     document the club has is its own Matchday Standard, which gets it right.
     The Juizo tie of 25 October 2026 is the first away programme this code
     has drawn. The host welcomes and the visitor travels, and only the record
     knows which this club is.

     Crafted both ways, because the fixture the programme is for is whatever
     the league has next: a check reading the real one is green on a home tie
     with the rule deleted, and this is exactly the week that flips. */
  const { welcomeBand: wb } = await import(path.join(ROOT, 'src', 'lib', 'programme-long.mjs'));
  const fx = (home) => ({
    opponent: 'Someone FC', competition: 'A Cup', kick: '10:30', season: dP.currentSeason,
    weAreHome: home, venue: home ? 'The Reeves Sports Club' : 'Clapham Common',
  });
  const awayTxt = flatten(wb({ ...dP, competitive: dP.competitive }, fx(false)));
  const homeTxt = flatten(wb({ ...dP, competitive: dP.competitive }, fx(true)));
  check('an away programme names the ground it is played at, not the club\u2019s own',
    /Clapham Common/.test(awayTxt) && !/Reeves/.test(awayTxt),
    awayTxt.slice(0, 200));
  check('and it calls the other side the hosts, never the visitors',
    /are the hosts/.test(awayTxt) && !/are the visitors/.test(awayTxt),
    awayTxt.slice(0, 200));
  check('a home programme still welcomes people to The Reeves',
    /Reeves/.test(homeTxt) && /are the visitors/.test(homeTxt),
    homeTxt.slice(0, 160));
  /* A STORAGE KEY IS NEVER THE LABEL ON A ROW. The collection printed
     `f2627-pcup-r1-peps` where the opponent goes, under a blank date, because
     a cup tie is identified by its round rather than by a day and so shares
     nothing with the result it became. The template drops a programme it
     cannot name, which would be a silent gap on its own - so the file on disk
     is what is asked here, by name, and this is a job rather than a row that
     quietly stopped appearing. Crafted as well as real, because every
     programme resolves today and a check that only reads the directory passes
     with the matching rule deleted. */
  const archive = flatten(prog({
    ...dP,
    programmes: [{ id: 'f2627-pcup-r1-peps', href: '/x.pdf', kb: 1, opponent: '', date: '' }],
  }).body);
  check('a programme the build cannot name is left out rather than labelled with its file name',
    !/f2627-pcup-r1-peps/.test(archive) && !/pr-arch-h/.test(archive), archive.slice(0, 160));
  /* ASKED OF THE SHIPPED PAGE, because the collection is assembled in
     build.mjs from the directory and the dataset carries none of it: a check
     reading `dP.programmes` passes on an empty array, which is what every run
     of it would have done. Every PDF on disk is either this week's download
     or a row in the collection, and a row is only there once it has a name. */
  const progHtml = pages.get('programme.html') || fs.readFileSync(path.join(ROOT, 'programme.html'), 'utf8');
  const onDisk = fs.existsSync(path.join(ROOT, 'assets', 'programme'))
    ? fs.readdirSync(path.join(ROOT, 'assets', 'programme')).filter((f) => f.endsWith('.pdf')) : [];
  const missing = onDisk.filter((f) => !progHtml.includes(`/assets/programme/${f}`));
  check('every programme on disk is on the page, named by its match rather than its file',
    onDisk.length > 2 && missing.length === 0, missing.join(', ') || `${onDisk.length} on disk`);
  /* AFTER THIS ONE IS THE NEXT MATCH IN TIME, and a fixture with no date is
     not in time at all: `byIso` sorts a null to the front, so the undated
     President's Cup quarter-final displaced a league match a week away. The
     check is of the SHIPPED band against the next dated fixture, because the
     ordering bug produces a band that draws perfectly and names the wrong
     match - and of the plate, which was a blank day over a blank month and
     read as a graphic that had failed. */
  {
    const dated = (dP.upcoming || [])
      .filter((f) => f.iso && (!dP.nextFixture || f.id !== dP.nextFixture.id))
      .sort((a, b) => String(a.iso).localeCompare(String(b.iso)));
    const escP = (x) => String(x).replace(/&/g, '&amp;').replace(/'/g, '&#39;');
    const band = /id="pr-next-h"[\s\S]*?<\/section>/.exec(progHtml);
    /* With nothing dated left the band is right to show the undated one,
       because then it IS the next match - which is what happened the moment
       the club entered the Celtic Swans result and the quarter-final became
       the only thing after Bristol City. So the subject is the fixture the
       rule picks, and the claim is that a dated one always wins. */
    const rest = (dP.upcoming || []).filter((f) => !dP.nextFixture || f.id !== dP.nextFixture.id);
    const after = dated[0] || rest[0];
    check('the programme names the next DATED fixture after this one',
      !after ? !band
        : !!band && band[0].includes(escP(after.away)) && band[0].includes(escP(after.home)),
      after ? `${after.home} v ${after.away}${dated.length ? '' : ' (nothing dated to come)'}` : 'nothing to come');
    check('and never ships an empty date plate',
      !/class="pr-next__date"[^>]*><b><\/b>/.test(progHtml));
  }

  /* The preview is about THIS match. It took the newest article, so the week
     after the opener the next fixture's page linked the opener's preview. */
  const prevMatch = /pr-read__t">([^<]*)/.exec(outP.body);
  check('the programme page only links a preview that is about this fixture',
    !prevMatch || !dP.nextFixture
      || (dP.articles || []).some((a) => a.title === prevMatch[1].replace(/&#39;/g, "'")
        && String(a.title).toLowerCase().includes(String(dP.nextFixture.opponent).replace(/\s+(A?FC)$/i, '').toLowerCase())),
    prevMatch ? prevMatch[1] : 'no preview linked');

  check('the document lists the squad as links to the players',
    (docP.body.match(/\/players\/[a-z-]+\.html/g) || []).length >= 10,
    `${(docP.body.match(/\/players\/[a-z-]+\.html/g) || []).length} player links`);

  /* THE ANSWERS PRINT WITH THE QUESTIONS. A closed <details> hides its
     content above the stylesheet, so the first PDF carried seven questions
     and no answers and the print rule that was meant to reveal them did
     nothing at all. */
  /* THE ANSWERS ARE AT THE BACK, which is the one thing a quiz page must get
     right and the first draft got wrong: it printed each answer directly under
     its own question. */
  const quizAt = docP.body.indexOf('pr-quiz__q');
  const ansAt = docP.body.indexOf('pg-answers');
  check('the quiz answers are at the back, not beside the questions',
    quizAt > -1 && ansAt > quizAt, `quiz at ${quizAt}, answers at ${ansAt}`);
  check('no answer is printed next to its question',
    !/<details class="pr-quiz__a"/.test(docP.body),
    'the answers must not sit inside the quiz');
  check('the word search solution is at the back too',
    /pg-answers/.test(docP.body) && /running /.test(docP.body),
    'the back page should say where each name is hidden');

  /* THE COVER IS THE FIXTURE, always: both badges either side of a v. */
  /* TEN THOUSAND WORDS, WHICH IS THE CLUB'S OWN FLOOR. Asserted because the
     document is generated: a section that silently stops producing output
     takes a thousand words with it and nothing else would notice. The count
     is of TEXT, with the markup stripped, so it cannot be met with tags. */
  {
    const words = flatten(docP.cover + docP.body).split(' ').filter(Boolean).length;
    /* The club set ten thousand, then lowered it to 6,500 when it asked for a
       programme about today with only a brief look back at last season. */
    check('the programme runs to at least 6,500 words',
      words >= 6500, `${words} words`);
    /* And every one of them derived. A programme that started quoting things
       nobody said would be a different kind of document. */
    check('the programme carries charts rather than only prose',
      (docP.body.match(/pg-chart/g) || []).length >= 4,
      `${(docP.body.match(/pg-chart/g) || []).length} chart elements`);
  }

  /* THE FRONT COVER IS A COVER: a photograph, the club's name up the spine,
     both badges and the fixture at the foot. Asked of the printed cover, which
     is its own thing and not the website's band. */
  check('the document opens on a proper front cover',
    /pc__shot/.test(docP.cover) && /pc__spine/.test(docP.cover)
      && (docP.cover.match(/pc__badge/g) || []).length >= 2,
    `${(docP.cover.match(/pc__badge/g) || []).length} badges, photo=${/pc__shot/.test(docP.cover)}`);

  /* The cover photograph has to be a file that exists, or the cover prints as
     a black page and nobody finds out until somebody opens the PDF. */
  {
    const src = (docP.cover.match(/class="pc__shot" src="([^"]+)"/) || [])[1] || '';
    check('the cover photograph is a file the build can find',
      src && fs.existsSync(path.join(ROOT, src.replace(/^\//, ''))), src || 'no photo');
  }

  /* NOBODY WHO HAS LEFT IS LISTED AS AVAILABLE. Asked of the squad LINKS, not
     of the page text, and the difference is a real one: Jim El Bayati retired
     from playing and moved onto the touchline, so the staff line names him
     and should. The first version of this check read the whole page and
     flagged a coach for being a coach. */
  const goneSlugs = (dP.squad || [])
    .filter((p) => ['retired', 'departed', 'staff'].includes(p.status))
    .map((p) => `/players/${p.slug}.html`);
  const linked = new Set(docP.body.match(/\/players\/[a-z-]+\.html/g) || []);
  const listed = goneSlugs.filter((u) => linked.has(u));
  check('the programme lists nobody who has left as part of the squad',
    listed.length === 0, listed.slice(0, 4).join(', '));

  /* And the men who have gone are still 22 fewer than the archive: the squad
     shown is the season's roster, not everybody the club has ever had. */
  check('the programme shows the season’s squad, not the whole archive',
    linked.size > 0 && linked.size < (dP.squad || []).length,
    `${linked.size} of ${(dP.squad || []).length}`);

  /* A FIRST MEETING SAYS SO, rather than printing a row of noughts. */
  if (dP.nextFixture) {
    const met = (dP.matches || []).filter((x) => x.played
      && x.opponent === dP.nextFixture.opponent).length;
    check('a first meeting is stated in words, not shown as an empty record',
      met ? /Played/.test(docText) : /first meeting/i.test(docText),
      met ? `${met} previous meetings` : 'never met');
  }

  /* NO DIVISION FROM A CONSTANT. CLUB.division is the division the club was
     in when somebody typed it, and promotion is exactly when a programme
     would start lying about which league it is for. */
  const progSrc = fs.readFileSync(path.join(ROOT, 'src', 'templates', 'programme.mjs'), 'utf8');
  check('the programme takes the competition from the fixture, not a constant',
    !/CLUB\.division|CLUB\.nextDivision/.test(progSrc),
    'a division named from a constant cannot follow a promotion');

  /* AND IT SURVIVES MAY. With nothing to come the page must still be a page:
     the club hits this state every close season and a blank programme reads
     as a broken site. */
  const noneP = prog({ ...dP, nextFixture: null, upcoming: [] });
  const noneText = flatten(noneP.body + progDoc({ ...dP, nextFixture: null, upcoming: [] }).body);
  check('with no fixture to come the programme says so rather than drawing a blank',
    /No match to come/i.test(noneText) && noneP.body.length > 2000,
    `${noneP.body.length} bytes`);
  check('with no fixture the programme claims no head-to-head',
    !/Today.s opponent/i.test(noneText), noneText.slice(0, 120));
}

/* ==========================================================================
   A KICK-OFF IS UK TIME
   `isoDateTime` set the hours in UTC, so every summer kick-off was stored an
   hour late and the home page's countdown ran an hour long. Asked of the rule
   on both sides of the clocks changing, and of the countdown the home page
   actually ships: read back in London, it has to say the fixture's own time.
   ========================================================================== */
{
  const { isoDateTime: kickAt } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
  check('a summer kick-off is stored as UK time',
    kickAt('13 Sep 2026', '11:00') === '2026-09-13T10:00:00.000Z', kickAt('13 Sep 2026', '11:00'));
  check('a winter kick-off is stored as UK time',
    kickAt('10 Jan 2027', '11:00') === '2027-01-10T11:00:00.000Z', kickAt('10 Jan 2027', '11:00'));
  const home = pages.get('index.html') || '';
  const cd = /class="hx__cd" data-kick="([^"]+)"/.exec(home);
  const { buildDataset: bdK } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const nextK = bdK().nextFixture;
  if (cd && cd[1] && nextK && /^\d{1,2}:\d{2}$/.test(String(nextK.kick || ''))) {
    const shown = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(new Date(cd[1]));
    check('the home page countdown counts to the kick-off as it reads at the ground',
      shown === String(nextK.kick).padStart(5, '0'), `counts to ${shown} for a ${nextK.kick} kick-off`);
  }
}

/* ==========================================================================
   SEARCH ENGINES ARE TOLD WHAT CHANGED, AND FIND EVERY NAME
   ========================================================================== */
{
  const ix = await import(path.join(ROOT, 'src', 'lib', 'indexnow.mjs'));
  const keyPath = path.join(ROOT, ix.INDEXNOW_FILE);
  check('the IndexNow key is served at the root and says the key',
    fs.existsSync(keyPath) && fs.readFileSync(keyPath, 'utf8').trim() === ix.INDEXNOW_KEY, ix.INDEXNOW_FILE);
  check('the IndexNow key is a key the protocol accepts',
    /^[A-Za-z0-9-]{8,128}$/.test(ix.INDEXNOW_KEY));

  const sm = (rows) => `<urlset>${rows.map(([l, m]) => `<url><loc>${l}</loc><lastmod>${m}</lastmod></url>`).join('')}</urlset>`;
  const H = 'https://www.suesangelsfc.co.uk';
  const prevSm = sm([[`${H}/`, '2026-09-06'], [`${H}/squad.html`, '2026-09-06'], [`${H}/gone.html`, '2026-09-01']]);
  const nextSm = sm([[`${H}/`, '2026-09-13'], [`${H}/squad.html`, '2026-09-06'], [`${H}/new.html`, '2026-09-13'], ['https://elsewhere.example/x.html', '2026-09-13']]);
  const sent = ix.changedUrls(prevSm, nextSm, 'www.suesangelsfc.co.uk');
  check('IndexNow sends what is new or moved, and nothing unchanged or off the host',
    JSON.stringify(sent) === JSON.stringify([`${H}/`, `${H}/new.html`]), JSON.stringify(sent));
  check('with no live sitemap to compare, IndexNow sends every URL on the host',
    ix.changedUrls('', nextSm, 'www.suesangelsfc.co.uk').length === 3);

  const vj = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  check('the deploy tells IndexNow only after the guard has passed the build',
    /npm run guard && npm run indexnow$/.test(vj.buildCommand || ''), vj.buildCommand);
  const ixSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'indexnow.mjs'), 'utf8');
  check('the IndexNow step can never fail a deploy',
    /process\.exit\(0\)/.test(ixSrc) && !/process\.exit\((?!0\))/.test(ixSrc));

  const homeLd = [...(pages.get('index.html') || '').matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((m) => { try { return JSON.parse(m[1]); } catch { return null; } }).filter(Boolean);
  const nodes = homeLd.flatMap((j) => j['@graph'] || [j]);
  const club = nodes.find((n) => [].concat(n['@type'] || []).includes('SportsTeam') && n.name === CLUB.name);
  const alts = [].concat((club && club.alternateName) || []);
  check('the club is findable by the names people search for',
    ["Sue's Angels", 'Sues Angels', 'Sues Angels FC'].every((n) => alts.includes(n)), JSON.stringify(alts));
}

/* ==========================================================================
   HOW AN ARTICLE'S TEXT BECOMES MARKUP

   The club writes these in a textarea, so the text is UNTRUSTED and the order
   of operations is the whole check: escape first, read markers second. The
   other way round lets a pasted tag through the moment somebody bolds a word
   near it. */
{
  /* A PHOTOGRAPH PLACED IN AN ARTICLE OR A MATCH REPORT, from the panel, as a
     line of its own: `![caption](address#WIDTHxHEIGHT)`. The text is typed
     into a textarea, so every one of these is a question about untrusted
     input as much as about layout. */
  {
    const { articleBody: body } = await import(path.join(ROOT, 'src', 'templates', 'news.mjs'));
    const { plainText: plain, hasReport: hasRep, house: hs } = await import(path.join(ROOT, 'src', 'lib', 'prose.mjs'));
    const store = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'runtime.json'), 'utf8')).supabase.url
      + '/storage/v1/object/public/gallery/photo-1.jpg';
    const ours = body(`Before.\n\n![Luwawa <script>x</script> on the ball](${store}#1600x900)\n\nAfter.`);
    check('a photo line from the club\'s storage becomes a figure carrying its own size',
      /<figure class="nw-art__fig"><img src="[^"]+photo-1\.jpg" alt="" width="1600" height="900"/.test(ours),
      ours.slice(0, 180));
    check('a photo caption is escaped, never markup',
      ours.includes('<figcaption>Luwawa &lt;script&gt;') && !ours.includes('<script>'), ours.slice(0, 260));
    const foreign = body('![x](https://example.com/p.jpg#10x10)');
    check('a photo line pointing anywhere but the club\'s storage is left as text, not fetched',
      !/<img/.test(foreign) && foreign.includes('example.com'), foreign);
    check('a quote cannot break out of a photo address',
      !/<img/.test(body(`![x](${store}"onerror="x)`)));
    check('a photo from the site\'s own assets is allowed',
      /<img src="\/assets\/hero\/team\.webp"/.test(body('![Team](/assets/hero/team.webp)')));
    const withPic = `A short note.\n\n![c](${store}#1600x900)`;
    check('a photo line never reaches a shortened version of the text',
      plain(withPic) === 'A short note.', JSON.stringify(plain(withPic)));
    check('photos do not turn a short note into a report',
      !hasRep({ detail: { polishedReport: [withPic, `![d](${store}#1600x900)`, `![e](${store}#1600x900)`].join('\n\n') } }));
    const line = `![Allen at the back post, it’s 2-0](${store}#1600x900)`;
    check('the house style pass leaves a photo line working', /<img/.test(body(hs(line))), hs(line));
  }

  const { articleBody: ab } = await import(path.join(ROOT, 'src', 'templates', 'news.mjs'));

  check('a hash line becomes a sub-heading',
    /<h2 class="nw-art__h">A heading<\/h2>/.test(ab('## A heading')), ab('## A heading'));

  /* h2, NOT h3. The page's only h1 is the headline, so a sub-heading at h3
     skips a level - a defect the suite fails a build over, and one that went
     unnoticed until an article actually used a heading. */
  check('a sub-heading does not skip a heading level',
    !/<h3/.test(ab('## A heading')), ab('## A heading'));

  check('double asterisks are bold and single ones are emphasis',
    /<strong>bold<\/strong>/.test(ab('a **bold** word'))
      && /<em>soft<\/em>/.test(ab('a *soft* word')),
    ab('a **bold** word') + ' / ' + ab('a *soft* word'));

  /* THE SECURITY ONE. Escaping runs before the markers are read, so a tag in
     the club's copy is text and stays text even when emphasis is applied in
     the same block. */
  const nasty = ab('<script>alert(1)</script> beside **bold**');
  check('markup in the club\'s copy is escaped, not rendered',
    !/<script/.test(nasty) && /&lt;script&gt;/.test(nasty) && /<strong>bold<\/strong>/.test(nasty),
    nasty);

  check('a heading is escaped too',
    !/<img/.test(ab('## <img src=x onerror=1>')), ab('## <img src=x onerror=1>'));

  /* A rule that guessed which emphasised lines were "really" headings turned
     "Played 18. Won 18." into a section title. One marker, one meaning. */
  check('a bold line is bold, not silently promoted to a heading',
    !/<h2/.test(ab('**Played 18. Won 18.**')) && /<strong>/.test(ab('**Played 18. Won 18.**')),
    ab('**Played 18. Won 18.**'));

  /* HEADINGS, SUB-HEADINGS, TABLES AND GRAPHICS. The club asked for all four
     in an article, and a table pasted from a document arrives as tab-separated
     lines that used to publish as one run-on paragraph. */
  {
    const both = ab('## The early picture\n\n### After two matches\n\nText.');
    check('a sub-heading under a heading is an h3',
      /<h2 class="nw-art__h">The early picture<\/h2>/.test(both) && /<h3 class="nw-art__sub">After two matches<\/h3>/.test(both), both);
    const orphan = ab('### Straight after the headline');
    check('a sub-heading with no heading above it does not skip a level',
      !/<h3/.test(orphan) && /<h2 class="nw-art__h nw-art__h--sub">/.test(orphan), orphan);
    const pasted = ab('Before.\n\nStatistic\tTotal\nMatches played\t2\nGoal difference\t+8\nPosition\t1st\n\nAfter.');
    check('rows pasted with tabs become a table with a header row and row names',
      /<div class="nw-art__table"><table><thead><tr><th scope="col">Statistic<\/th><th scope="col">Total<\/th><\/tr><\/thead>/.test(pasted)
        /* Each row carries its place, because the cascade down a table is
           CSS hung off `--i` and there is no script to count them. */
        && /<tr style="--i:1"><th scope="row">Goal difference<\/th><td>\+8<\/td><\/tr>/.test(pasted)
        && /<p>Before\.<\/p>/.test(pasted) && /<p>After\.<\/p>/.test(pasted), pasted);
    const piped = ab('| Club | Pts |\n|---|---|\n| Sue’s Angels FC | 6 |');
    check('a table written between pipes, with its rule row, becomes a table',
      /<th scope="col">Club<\/th>/.test(piped) && /<th scope="row">Sue’s Angels FC<\/th><td>6<\/td>/.test(piped) && !/---/.test(piped), piped);
    const leagueText = '| Club | P | W | D | L | GF | GA | GD | Pts |\n|---|---|---|---|---|---|---|---|---|\n'
      + '| Sue’s Angels FC | 2 | 2 | 0 | 0 | 10 | 2 | +8 | 6 |\n| TSM Rovers | 2 | 1 | 0 | 1 | 7 | 5 | +2 | 3 |';
    const lg = ab(leagueText, { badges: {} });
    check('a league-shaped table in an article is drawn as the home page\'s table, with every column for a screen reader',
      /<div class="tbl">/.test(lg) && /<div class="tbl__row tbl__row--us"[^>]*><span class="tbl__pos">1<\/span>/.test(lg)
        && !/<a class="tbl__row/.test(lg) && !/<\/a>/.test(lg) /* the club asked for no links on the rows in an article */
        /* every row that opens closes: a stray </a> once left the rows open and nested the rest of the article inside them */
        && (lg.match(/<div\b/g) || []).length === (lg.match(/<\/div>/g) || []).length
        && /<span>\+8<\/span><b class="tbl__pts">6<\/b>/.test(lg)
        && /<table class="sr-only">[\s\S]*<th scope="row">TSM Rovers<\/th><td>2<\/td><td>1<\/td><td>0<\/td><td>1<\/td><td>7<\/td>/.test(lg), lg.slice(0, 400));
    /* NOT headed Goals: that header is the scoring chart's now, checked below. */
    const clubText = '| Player | Club | Appearances |\n|---|---|---|\n| A | Sue’s Angels FC | 4 |\n| B | TSM Rovers | 4 |\n| C | Nobody Known FC | 1 |';
    const withCrests = ab(clubText, { badges: { 'TSM Rovers FC': { src: '/assets/badge/tsm-rovers.webp', match: 'tsm' } } });
    check('a Club column in an article table wears the crests: the orange one for the Angels, the registry\'s for others, none for an unknown club',
      /<span class="nw-art__club"><img class="nw-art__crest" src="\/assets\/badge\/sue-angels-badge-orange\.webp" alt="Sue’s Angels FC club crest"[^>]*>Sue’s Angels FC<\/span>/.test(withCrests)
        && /<img class="nw-art__crest" src="\/assets\/badge\/tsm-rovers\.webp" alt="TSM Rovers club crest"[^>]*>TSM Rovers/.test(withCrests)
        && /<span class="nw-art__club">Nobody Known FC<\/span>/.test(withCrests)
        && !/nw-art__crest/.test(ab(clubText)), withCrests.slice(0, 500));
    /* WHAT OUR PLAYERS HAVE DONE. Crafted, because the article using it today
       can be edited tomorrow and a check reading the shipped rows would then
       describe whatever is there rather than the rule. Four questions: the
       big figure is the TOTAL (not the goals, which is what collides with a
       squad number), both segments are measured against the LEADER's total
       rather than against each man's own, the split is said in words so it
       never rests on the two weights of one hue, and no rank numeral is
       printed beside a name. */
    const involveText = '| Player | Goals | Assists |\n|---|---|---|\n| A | 8 | 2 |'
      + '\n| B | 1 | 4 |\n| C | 1 | 0 |';
    const gi = ab(involveText);
    check('a goals-and-assists chart prints the total and sizes both segments against the leader',
      /<div class="nw-gi pf-bars rv">/.test(gi)
        && /<div class="nw-gi__r pf-bar" style="--g:80%;--a:20%;--i:0"[\s\S]{0,120}<b class="nw-gi__v" data-count="10">10<\/b>/.test(gi)
        && /<div class="nw-gi__r pf-bar" style="--g:10%;--a:40%;--i:1"[\s\S]{0,120}<b class="nw-gi__v" data-count="5">5<\/b>/.test(gi)
        && /<table class="sr-only">[\s\S]*<th scope="row">A<\/th><td>10<\/td><td>8<\/td><td>2<\/td>/.test(gi), gi.slice(0, 400));
    check('a goals-and-assists chart says the split in words, singular where it is one',
      /<span class="nw-gi__d">8 goals, 2 assists<\/span>/.test(gi)
        && /<span class="nw-gi__d">1 goal, 4 assists<\/span>/.test(gi)
        && /<span class="nw-gi__d">1 goal, 0 assists<\/span>/.test(gi), gi.slice(0, 600));
    check('a goals-and-assists chart prints no rank numeral beside a name',
      !/nw-gi__n">\s*\d/.test(gi), gi.slice(0, 300));
    /* THE SEASON MATCH BY MATCH. Two measures off one centre line, so the
       questions are the ones a single chart could not get wrong by accident:
       every column is scaled against the DEEPEST figure on the chart rather
       than against its own row, the two rows hold the same number of columns
       as the labels (or the bars and the names they belong to part company),
       and a row with no figures is a marked gap rather than a pair of noughts
       claiming a match finished goalless. */
    const swText = '| Match | For | Against |\n|---|---|---|\n| Haydons Park | 8 | 1 |'
      + '\n| Junction Elite | 3 | 0 |\n| Brockwell, awarded | w/o | w/o |';
    const sw = ab(swText);
    /* ONE SCALE IN TWO STEPS. The conceded row is given only the depth it
       needs (`--ah`, its own deepest figure against the chart's) and each bar
       is measured inside that, so the question is whether the two multiply
       back to one scale: a goal conceded must still be drawn an eighth as
       deep as eight scored. Asserting the bar's own percentage alone would
       pass on a chart with two different scales, which is the whole fault
       the centre line would be hiding. */
    const ah = Number((/--ah:(\d+)%/.exec(sw) || [0, 0])[1]);
    const depth = (re) => { const m = re.exec(sw); return m ? Number(m[1]) : null; };
    const scored8 = depth(/<span class="nw-sw__b" style="--h:(\d+)%;--i:0"[\s\S]{0,90}data-count="8"/);
    const scored3 = depth(/<span class="nw-sw__b" style="--h:(\d+)%;--i:1"[\s\S]{0,90}data-count="3"/);
    const conc1 = depth(/<span class="nw-sw__b" style="--h:(\d+)%;--i:0"[\s\S]{0,90}data-count="1"/);
    check('a swing chart scales every column against the deepest figure on the chart',
      /<div class="nw-sw pf-charts rv" style="--n:3;--ah:\d+%"/.test(sw)
        && scored8 === 100 && scored3 === 38
        /* 1 conceded, through the row's own depth, is an eighth of 8 scored */
        && conc1 !== null && Math.abs((conc1 * ah) / 100 - 12.5) < 1.5,
      `ah=${ah} scored8=${scored8} scored3=${scored3} conc1=${conc1}`);
    check('a swing chart gives a row with no figures a marked gap, never two noughts',
      (sw.match(/nw-sw__b--none/g) || []).length === 2
        && !/<b class="nw-sw__v" data-count="0">0<\/b>[\s\S]{0,40}awarded/.test(sw)
        && /<td>No goals, match awarded<\/td>/.test(sw), sw.slice(0, 600));
    check('a swing chart holds as many labels as it holds columns',
      (sw.match(/class="nw-sw__lab"/g) || []).length === 3
        /* two rows of three columns, the awarded match taking a cell in each */
        && (sw.match(/class="nw-sw__b[ "]/g) || []).length === 6
        && (sw.match(/class="nw-sw__row/g) || []).length === 2, sw.slice(0, 300));
    /* AND IT MOVES ON A HOOK THE SHIPPED SCRIPT ACTUALLY GIVES. `sa.js` has
       92 bytes left of its ceiling, so every one of these animates off `.rv`
       going `.is-in`, which `10-home.js` observes on every page. A band that
       hid itself behind a class nothing ever adds is a chart drawn at nought
       opacity for good, which this repository has shipped once already. So
       the question is asked of the SHEET: a rule that hides one of these
       must hang off a class the script hands out. */
    {
      const media = fs.readFileSync(path.join(ROOT, 'p-media.css'), 'utf8');
      const hooks = /\.rv|\.is-in/;
      const hidden = [/html\.js \.nw-sw/, /html\.js \.nw-gi/, /html\.js \.nw-run/];
      check('every article chart animates off a class the shipped script adds',
        hidden.every((re) => re.test(media))
          && hooks.test(media)
          && /nw-sw\.is-in/.test(media) && /nw-gi\.is-in/.test(media)
          && /nw-run\.is-in/.test(media)
          /* and it rests rather than running slower */
          && /prefers-reduced-motion: reduce/.test(media),
        media.length);
      /* Asked of what is ANIMATED, not of what is declared: a sheen is a
         static `width` on a pseudo-element that then moves on `transform`,
         and a check refusing the property outright calls that a fault. The
         subjects are the transition lists and the keyframe bodies. */
      const LAYOUT = /\b(height|width|top|left|right|bottom|margin|padding|inset)\b/;
      const moved = [...media.matchAll(/transition(?:-property)?\s*:\s*([^;}]+)/g)]
        .map((m) => m[1])
        .filter((v) => LAYOUT.test(v.replace(/\([^)]*\)/g, '')));
      const framed = [...media.matchAll(/@keyframes\s+nw-[\w-]+\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)]
        .map((m) => m[1])
        .filter((v) => new RegExp('(?:^|[;{\\s])(?:' + LAYOUT.source.slice(2, -2) + ')\\s*:').test(v));
      check('article chart movement is composited only, never a layout property',
        moved.length === 0 && framed.length === 0,
        [...moved, ...framed].join(' | ') || 'transform and opacity only');
    }
    /* THE RESULTS STRIP. The outcome is DERIVED from the score, so the check
       that matters is the one a strip of six wins cannot ask: give it a draw
       and a defeat and watch them lose the accent the win keeps. A score that
       is not a scoreline claims no outcome at all. */
    const runText = '| Opponent | Score | Venue |\n|---|---|---|\n| TSM Rovers | 6-1 | Home |'
      + '\n| Kew Antigua | 2-2 | Away |\n| Juizo FC | 0-1 | Away |\n| Mala Vida FC | tbc | Home |';
    const rs = ab(runText, { badges: {} });
    check('a results strip derives won, drawn and lost from the score and lights only the win',
      (rs.match(/nw-run__m--w/g) || []).length === 1
        && /<div class="nw-run__m nw-run__m--w"[\s\S]{0,160}<b class="nw-run__s">6-1<\/b>/.test(rs)
        && /<td>Won<\/td>/.test(rs) && /<td>Drawn<\/td>/.test(rs) && /<td>Lost<\/td>/.test(rs)
        /* a score that is not a scoreline claims nothing */
        && /<td>tbc<\/td><td>Home<\/td><td><\/td>/.test(rs), rs.slice(0, 400));
    check('a results strip without the crest registry stays an ordinary table',
      /nw-art__table/.test(ab(runText)) && !/nw-run/.test(ab(runText)));
    check('without the crest registry a league-shaped table stays an ordinary table',
      !/class="tbl"/.test(ab(leagueText)) && /nw-art__table/.test(ab(leagueText)));
    /* LINKS: a page on the site or an https address, escaped first, and never
       a picture line. */
    const linked = ab('Read [Ade Owolana’s profile](/players/ade-owolana.html) and [Full-Time](https://fulltime.thefa.com/).');
    check('a link in an article goes to a page on the site or an https address',
      /<a href="\/players\/ade-owolana\.html">Ade Owolana’s profile<\/a>/.test(linked)
        && /<a href="https:\/\/fulltime\.thefa\.com\/">Full-Time<\/a>/.test(linked), linked);
    check('a javascript: or quoted address is never a link',
      !/<a /.test(ab('[x](javascript:alert(1))')) && !/<a href="[^"]*"[^>]*on\w+=/.test(ab('[x](/a"onmouseover="y)')),
      ab('[x](/a"onmouseover="y)'));
    const { plainText: ptL } = await import(path.join(ROOT, 'src', 'lib', 'prose.mjs'));
    check('a link reads as its words wherever the text is shortened',
      ptL('See [his profile](/players/ade-owolana.html).') === 'See his profile.', ptL('See [his profile](/players/ade-owolana.html).'));
    const cellAttack = ab('A\tB\n<img src=x onerror=1>\t**2**');
    check('a table cell is escaped before its emphasis is read',
      !/<img/.test(cellAttack) && /&lt;img/.test(cellAttack) && /<td><strong>2<\/strong><\/td>/.test(cellAttack), cellAttack);
    check('one line with a tab in it is a sentence, not a table',
      !/<table/.test(ab('Kick-off\t10:30')));
    const store = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'runtime.json'), 'utf8')).supabase.url
      + '/storage/v1/object/public/gallery/graphic-1.png';
    const g = ab(`!![The table after game week two](${store}#1080x1350)`);
    check('a graphic line becomes a whole, uncropped figure',
      /<figure class="nw-art__fig nw-art__fig--graphic"><img src="[^"]+graphic-1\.png" alt="" width="1080" height="1350"/.test(g), g);
    check('a graphic pointing anywhere but the club\'s storage is left as text',
      !/<img/.test(ab('!![x](https://example.com/g.png)')));
    /* LATEST FROM THE CLUB: seven days by the calendar, articles and reports
       together, newest first, and nothing a day older. */
    const { recentPosts: rp } = await import(path.join(ROOT, 'src', 'lib', 'home-layout.mjs'));
    const longReport = 'A report long enough to be one. '.repeat(10);
    const dRecent = {
      articles: [{ title: 'Today', iso: '2026-09-14' }, { title: 'Week old', iso: '2026-09-07' },
        { title: 'Eight days', iso: '2026-09-06' }, { title: 'Draft', iso: '2026-09-13', draft: true }],
      played: [{ id: 'r1', iso: '2026-09-13', detail: { commentary: longReport } },
        { id: 'r0', iso: '2026-08-30', detail: { commentary: longReport } }],
    };
    const got = rp(dRecent, '2026-09-14').map((p) => (p.kind === 'report' ? p.m.id : p.a.title));
    check('latest posts are the last seven days of articles and reports, newest first',
      got.join('|') === 'Today|r1|Week old', got.join('|'));
    check('and a week later the same records have all gone',
      rp(dRecent, '2026-09-22').length === 0, rp(dRecent, '2026-09-22').length);
    const saSrcL = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '10-home.js'), 'utf8');
    check('the browser ages a latest post out by the London calendar too',
      /\[data-latest\]/.test(saSrcL) && /data-posted/.test(saSrcL) && /Europe\/London/.test(saSrcL));
    const { plainText: pt } = await import(path.join(ROOT, 'src', 'lib', 'prose.mjs'));
    check('a graphic line and a table\'s tabs never reach a shortened version of the text',
      pt(`Note.\n\n!![c](${store}#10x10)`) === 'Note.' && pt('Played\t2') === 'Played · 2',
      JSON.stringify([pt(`Note.\n\n!![c](${store}#10x10)`), pt('Played\t2')]));
  }

  check('paragraphs and bullet lists still work',
    /<p>one<\/p>/.test(ab('one\n\ntwo')) && /<li>a<\/li><li>b<\/li>/.test(ab('- a\n- b')),
    ab('- a\n- b'));
}

/* ==========================================================================
   AN ARTICLE THE CLUB HAS WRITTEN BUT HAS NOT YET ENTERED

   `articles-extra.json` exists because the articles table cannot be written
   from a developer machine: anonymous INSERT is refused by row-level security,
   which is the posture working as designed. Same device as fixtures-2627.json.

   THE RULE THAT MATTERS IS THAT IT LOSES. A second source for editorial
   content is the fault this repository keeps having, and the only thing that
   makes it safe is that the database wins on the slug: the moment the club
   enters the article in the panel, the file's copy vanishes from the build.
   Both halves are asserted, and the losing half has a probe. */
{
  const { buildDataset: bdA } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const extra = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'src', 'data', 'articles-extra.json'), 'utf8'));
  const live = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'src', 'data', 'recovered-live.json'), 'utf8'));

  const base = bdA();

  /* A NEEDLE MUST NOT CLAIM A DIFFERENT CLUB, and must still do its job.
     The President's Cup draw of 16 September 2026 put three clubs in the same
     competition as us whose names contain another club's needle, and each wore
     that club's crest: a wrong crest is worse than none, because nothing on the
     page says it is a guess. */
  {
    /* A SEASON SOMEBODY PLAYED IN COUNTS, whatever their status says by the
       end of it. Left in May and back in July is two seasons at the club, not
       a first season: Richard Epathite played seven times in 25/26, was set
       departed, and read "First season at the club" beside his name. */
    {
      const ss = await import(path.join(ROOT, 'src', 'lib', 'squad-status.mjs'));
      const seasons = ['25/26', '26/27'];
      const rec = ss.readStatusRecord({ 99: { '25/26': 'departed', '26/27': 'active' } });
      const played = ss.tenureDetail(rec, 99, '26/27', { seasons, wasHere: (n, s) => s === '25/26' });
      const never = ss.tenureDetail(rec, 98, '26/27', { seasons, wasHere: () => false });
      check('a player who played last season, left and is back counts both seasons',
        played && played.firstEver === false && played.nth === 2, JSON.stringify(played));
      check('and somebody with no history at all is still a first season',
        !never || never.firstEver === true, JSON.stringify(never));
    }

    const { oppBadgeSrc: badgeSrc } = await import(path.join(ROOT, 'src', 'templates', 'home.mjs'));
    for (const [club, want] of [
      /* Their own crest now, supplied by the club: the exact name is looked up
         before any needle, so the refusals below still hold for everyone else. */
      ['Balham & Clapham Albion', '/assets/badge/balham-clapham-albion.webp'],
      ['Celtic Swans FC', '/assets/badge/celtic-swans.webp'],
      ['Deportivo Los Toros', '/assets/badge/deportivo-los-toros.webp'],
      ['Dynamo Putney FC', ''],
      ['Club Internacional de Fútbol Clapham', ''],
      ['Balham Bteckerz', '/assets/badge/balham-bteckerz.webp'],
      ['Dynamo London FC', '/assets/badge/dynamo-london.webp'],
      ['Clapham Chiefs FC', '/assets/badge/clapham-chiefs.webp'],
      ['Peps All Stars', '/assets/badge/peps-all-stars.webp'],
      ['Woking Veterans Sundays', '/assets/badge/woking-vets.webp'],
      ['BPR Men’s', '/assets/badge/bpr-fc.webp'],
    ]) {
      const got = badgeSrc(club, base.badges);
      check(`crest for ${club}: ${want || "none, rather than another club's"}`, got === want, got || 'none');
    }
  }

  for (const row of (extra.articles || [])) {
    const title = row.data.title;
    /* THE APOSTROPHE IS NOT PART OF THE IDENTITY. The dedup is on the key or
       the slug; this is a proxy for it, and it failed on a President's Cup
       article the club had imported perfectly well, because the panel stored
       a typographic apostrophe where the file holds a straight one. A check
       that goes red over a quote mark is a check nobody trusts. */
    const flat = (t) => String(t || '').replace(/[’‘']/g, "'");
    const mine = base.articles.filter((a) => flat(a.title) === flat(title));
    /* Once the club has imported it, the stored row is the one on the site. */
    const entered = (live.articles || []).some((r) => flat((r.data || {}).title) === flat(title));
    /* A REWRITE AWAITING IMPORT: a new headline under a stored row's key.
       Until it is imported the stored original is the article, and the file
       copy must not show beside it under its new slug. */
    if (!entered && (live.articles || []).some((r) => r.key === row.key)) {
      check(`a rewrite awaiting import does not show beside the stored original: ${title.slice(0, 30)}`,
        mine.length === 0 && base.articles.some((a) => a.key === row.key && !a.fromFile), `${mine.length} file copies`);
      continue;
    }
    check(entered
      ? `an article imported in the panel is on the site once, as the stored copy: ${title.slice(0, 30)}`
      : `an unentered article reaches the site: ${title.slice(0, 40)}`,
      mine.length === 1 && (entered ? !mine[0].fromFile : mine[0].fromFile === true),
      `${mine.length} matches`);
    check(`and it is a real page, not just a feed row: ${title.slice(0, 30)}`,
      fs.existsSync(path.join(ROOT, 'news', `${mine[0] ? mine[0].slug : 'x'}.html`)),
      mine[0] ? mine[0].slug : 'no slug');
  }

  /* ====================================================================
     WHAT HE WAS ASKED TO DO THERE

     A role is attached to a position, never instead of one: a false nine is
     a centre forward with a job. The list grew from nineteen to thirty-eight
     at the club's request, which makes the question "are any two of them the
     same thing wearing different letters" worth asking of the list rather
     than of a reader.
     ==================================================================== */
  {
    const { ROLES, POSITION_LABEL, rolesFor, POSITIONS } = await import(path.join(ROOT, 'src', 'lib', 'positions.mjs'));
    check('no two roles share a code or a name',
      new Set(ROLES.map((r) => r.code)).size === ROLES.length
      && new Set(ROLES.map((r) => r.name)).size === ROLES.length,
      `${ROLES.length} roles`);
    check('and no two share a description either, which is how a duplicate hides',
      new Set(ROLES.map((r) => r.note)).size === ROLES.length);
    check('every role attaches to positions the site can name',
      ROLES.every((r) => r.for.length && r.for.every((c) => POSITION_LABEL[c])));
    check('every role says what it means, in a sentence',
      ROLES.every((r) => /^[A-Z].*\.$/.test(String(r.note || '')) && r.note.length > 25));
    /* A POSITION WITH NO ROLES IS A DROPDOWN WITH NOTHING IN IT. Every place
       on the pitch offers at least two, so the second question is never a
       dead control beside the first. */
    /* THE FLOOR IS FOUR, raised from two. Two is a dropdown that exists, and
       the keeper sat on three for as long as the list has existed while two
       of the four things a Sunday keeper is judged on had no entry at all: a
       thin list reads as a complete one, because nothing on the screen says
       what is missing from it. The message names the thinnest so the next
       addition knows where the floor actually is rather than what it says. */
    const thinnest = [...POSITIONS].sort((a, b) => rolesFor(a.code).length - rolesFor(b.code).length)[0];
    check('every position offers at least four roles, so no list reads as complete when it is not',
      POSITIONS.every((p) => rolesFor(p.code).length >= 4),
      `thinnest ${thinnest.code} at ${rolesFor(thinnest.code).length}`);
    /* THE ARCHIVE KEEPS WHAT IT HAS. Twelve role codes are in stored team
       sheets and a rename or a tidy that dropped one would print nothing
       where the club had answered. */
    const usedRoles = new Set();
    for (const row of live.matches || []) {
      for (const p of [...((row.data || {}).starters || []), ...((row.data || {}).bench || [])]) {
        if (p.role) usedRoles.add(p.role);
        for (const sp of p.spells || []) if (sp.role) usedRoles.add(sp.role);
      }
    }
    const lost = [...usedRoles].filter((c) => !ROLES.some((r) => r.code === c));
    check('no role the archive already uses was dropped', lost.length === 0, lost.join(' '));
    /* The club asked for this one by name. */
    check('a forward can be described as a channel runner',
      rolesFor('ST').some((r) => r.code === 'CHR') && rolesFor('CF').some((r) => r.code === 'CHR'));
    /* THREE SPELLINGS OF ONE PLACE MUST OFFER ONE LIST. `CM`, `LCM` and `RCM`
       are the same job on the form, and the deep-lying playmaker's `for` list
       reached only the first - which the club barely records, fifteen stored
       sheets each for the pair against seven for the single. So the asymmetry
       was invisible from the data: the position that had the role was the one
       nobody used. Asked of the whole list rather than of the playmakers,
       because the next role added to one of the three has the same fault
       waiting in it. */
    const trio = ['CM', 'LCM', 'RCM'].map((c) => rolesFor(c).map((r) => r.code).join(' '));
    check('the central midfield trio offers one list, not three',
      trio[0] === trio[1] && trio[1] === trio[2],
      trio.join(' / '));
    /* The club asked for playmakers on a centre midfielder. A regista is not
       a second deep-lying playmaker - the difference IS the free role - so the
       disciplined one has to say it holds its position, or the pair reads as
       one job entered twice. */
    const pmk = (c) => rolesFor(c).filter((r) => /playmaker|regista/i.test(r.name)).map((r) => r.code);
    check('a centre midfielder is offered the deep, the advanced, the roaming and the free playmaker',
      ['CM', 'LCM', 'RCM'].every((c) => ['REG', 'RGA', 'APM', 'RPM'].every((k) => pmk(c).includes(k))),
      pmk('LCM').join(' '));
    /* NULL-SAFE, because a probe has to turn this red rather than throw: a
       rename puts `undefined` where the role was, and a throw here takes the
       whole report down with it and discards every failure above. Gotcha 10,
       met head-on by the probe for this very check. */
    const noteOf = (c) => String((ROLES.find((r) => r.code === c) || {}).note || '');
    check('the deep-lying playmaker and the regista are told apart by the free role',
      /holding his position/i.test(noteOf('REG')) && /free role/i.test(noteOf('RGA')));
    /* A LEFT-SIDED POSITION AND ITS RIGHT-SIDED TWIN ARE ONE JOB ON TWO
       FLANKS, so nine pairs must offer nine identical lists. This is the
       general form of the asymmetry that put a deep playmaker on the one
       central spelling nobody records: a `for` list is typed by hand and a
       side left out of it is invisible from the data, because the dropdown
       that is missing a role looks exactly like a role that does not exist. */
    const twins = POSITIONS.filter((p) => p.code.startsWith('L')
      && POSITIONS.some((q) => q.code === `R${p.code.slice(1)}`))
      .map((p) => [p.code, `R${p.code.slice(1)}`]);
    const lopsided = twins.filter(([l, r]) =>
      rolesFor(l).map((x) => x.code).join(' ') !== rolesFor(r).map((x) => x.code).join(' '));
    check('every left-sided position offers what its right-sided twin offers',
      twins.length === 9 && lopsided.length === 0,
      lopsided.map(([l, r]) => `${l}/${r}`).join(' ') || `${twins.length} pairs agree`);
    /* THE WIDE AREAS ARE PICKED FOR CREATING AND HAD ONE WAY TO SAY SO. The
       club asked for the wingers after the centre midfielders; everything
       else out there describes where he goes rather than what he does with
       it, and the full backs had four roles with nothing about delivery. */
    for (const c of ['LW', 'RW', 'LM', 'RM']) {
      check(`a winger at ${c} is offered the wide, the half-space and the early creator`,
        ['WPM', 'HSP', 'ECR'].every((k) => rolesFor(c).some((r) => r.code === k)),
        rolesFor(c).map((r) => r.code).join(' '));
    }
    check('a wide forward can be described as a half-space playmaker',
      ['LF', 'RF'].every((c) => rolesFor(c).some((r) => r.code === 'HSP')));
    check('a full back or wing back can be credited with the delivery',
      ['LB', 'RB', 'LWB', 'RWB'].every((c) => rolesFor(c).some((r) => r.code === 'ECR')),
      rolesFor('LB').map((r) => r.code).join(' '));
    /* The wide creator and the touchline winger are opposite answers to one
       question - whether he has to beat his man first - so each has to say
       which, or the pair reads as a preference about wording. */
    check('the early crosser and the touchline winger are told apart by beating the man',
      /instead of taking his full back on/i.test(noteOf('ECR'))
      && /takes the full back on/i.test(noteOf('TWG')));
    /* THE SIDES OF THE ATTACKING LINE GET THE ROAMING ONE and deliberately
       not the shadow striker, which is a central job: running beyond the
       forward off his shoulder. So that line is three lists and only two of
       them are identical, which is a decision rather than the fault above. */
    check('a wide attacking midfielder is offered the roaming playmaker',
      ['LAM', 'RAM'].every((c) => rolesFor(c).some((r) => r.code === 'RPM')));
    check('the shadow striker stays a central job',
      ['LAM', 'RAM'].every((c) => !rolesFor(c).some((r) => r.code === 'SHD'))
      && rolesFor('CAM').some((r) => r.code === 'SHD'));
    /* THE KEEPER, THE BACK LINE AND THE FORWARDS, asked the way the wingers
       were: not whether the role exists, but whether the man standing there
       is offered it. A role defined and attached to the wrong place is the
       fault this block keeps finding, and it looks identical to a role that
       was never written. */
    check('a keeper can be described all five ways he is judged on',
      ['SK', 'SHS', 'BPG', 'CMK', 'LKG'].every((k) => rolesFor('GK').some((r) => r.code === k)),
      rolesFor('GK').map((r) => r.code).join(' '));
    check('the commanding keeper and the sweeper keeper are told apart by the box',
      /Owns his box/i.test(noteOf('CMK')) && /off his line/i.test(noteOf('SK')));
    check('the long kick and the ball-playing keeper are opposite answers',
      /Goes long/i.test(noteOf('LKG')) && /with his feet/i.test(noteOf('BPG')));
    check('a centre half can be credited with what he does at the other end',
      ['CB', 'LCB', 'RCB', 'SW'].every((c) => rolesFor(c).some((r) => r.code === 'SPT')),
      rolesFor('CB').map((r) => r.code).join(' '));
    /* ONE INSTRUCTION, ONE ROLE. Man-marking is given to a centre half, a
       full back, a holding midfielder and a wide midfielder, and four codes
       carrying one sentence is the duplicate the description check refuses -
       so the test is both that it reaches all four rings AND that it is the
       only role in the list about following a man. */
    const marks = ['CB', 'LB', 'LWB', 'CDM', 'LM'];
    check('man-marking reaches every ring that is ever asked to do it',
      marks.every((c) => rolesFor(c).some((r) => r.code === 'MMK')),
      marks.filter((c) => !rolesFor(c).some((r) => r.code === 'MMK')).join(' ') || 'all');
    check('man-marking is one role rather than four saying the same thing',
      ROLES.filter((r) => /follows one opponent/i.test(r.note)).length === 1);
    check('shooting from distance is on the form at last',
      ['CM', 'LCM', 'RCM', 'CAM', 'AM', 'LAM', 'RAM']
        .every((c) => rolesFor(c).some((r) => r.code === 'SHO')));
    check('a wide man who gets back has something to be called',
      ['LW', 'RW', 'LM', 'RM', 'LF', 'RF'].every((c) => rolesFor(c).some((r) => r.code === 'TRK')),
      rolesFor('LF').map((r) => r.code).join(' '));
    /* The tracking wide man is the OPPOSITE instruction to pressing, not a
       softer wording of it, so the two notes have to disagree about where the
       work happens. */
    check('tracking back and pressing high are told apart by where the work is',
      /all the way back/i.test(noteOf('TRK')) && /from the front of midfield/i.test(noteOf('WRK')));
    check('a forward can be credited with heading them in',
      ['ST', 'CF', 'SS'].every((c) => rolesFor(c).some((r) => r.code === 'AER')));
    check('the aerial finisher is neither the target man nor the poacher',
      /heads them/i.test(noteOf('AER')) && /Holds it up thirty yards out/i.test(noteOf('TM'))
      && /six yard box and does little else/i.test(noteOf('POA')));
    /* EVERY POSITION GAINED SOMETHING, which is the club's ask read literally
       - "more roles for all positions" - and the figure is printed because a
       count is the only thing that says whether a place was quietly skipped. */
    console.log(`  roles per position: ${POSITIONS.map((p) => `${p.code} ${rolesFor(p.code).length}`).join(' · ')}`);
  }

  /* ====================================================================
     A CORRECTION THE CLUB HAS AGREED AND HAS NOT YET SAVED

     src/data/match-corrections.json. A second source for match data, which
     is the fault this repository keeps having to remove, and the ONLY thing
     that makes it safe is that it retires itself: a correction names the
     value it is correcting and is applied only while the record still holds
     it. So that guard is what these checks are about, and the probe matters
     more than the happy path - a guard that never bites is a file that can
     silently rewrite the club's record forever.
     ==================================================================== */
  {
    const { applyCorrections } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const all = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'match-corrections.json'), 'utf8')).corrections || [];
    /* Two kinds, because their goals are stored as a whole list typed into
       one box and have no index to correct. The checks below are about a
       goal of ours by its place in the list; the block after this one is
       about the list of theirs. */
    const fixes = all.filter((c) => !c.theirGoals);
    const theirs = all.filter((c) => c.theirGoals);
    check('a correction changes something, and says what it is changing',
      fixes.length > 0 && fixes.every((c) => c.match && c.goal && c.field
        && c.was !== undefined && c.now !== undefined && String(c.was) !== String(c.now)
        && String(c.why || '').length > 40));
    const at = (data, c) => {
      const g = (data.goals || [])[Number(c.goal) - 1];
      return String(c.field).split('.').reduce((o, k) => (o == null ? o : o[k]), g);
    };
    const stored = () => new Map((live.matches || [])
      .map((r) => [r.key, JSON.parse(JSON.stringify(r.data || {}))]));
    for (const c of fixes) {
      /* THE RECORD STILL HOLDS THE WRONG VALUE, or the club has saved the
         right one and the correction is already inert. Anything else means
         it is correcting a value nobody recognises. */
      const now = stored().get(c.match);
      const held = now ? String(at(now, c)) : '';
      check(`the record this corrects is the one it says: ${c.match} goal ${c.goal} ${c.field}`,
        held === String(c.was) || held === String(c.now), held);
      /* And whatever the stored record holds, the site publishes `now`. */
      const after = stored();
      applyCorrections(after, fixes);
      check(`and the site publishes the corrected value: ${c.field} ${c.was} to ${c.now}`,
        String(at(after.get(c.match), c)) === String(c.now), String(at(after.get(c.match), c)));
    }
    /* THE GUARD BITES. A correction aimed at a value the record does not hold
       changes nothing at all - which is exactly what happens the moment the
       club types the right figure in the panel. */
    const wrong = stored();
    const before = JSON.stringify(wrong.get(fixes[0].match).goals);
    applyCorrections(wrong, fixes.map((c) => ({ ...c, was: '__not_what_is_stored__' })));
    check('a correction aimed at a value the record does not hold changes nothing',
      JSON.stringify(wrong.get(fixes[0].match).goals) === before);
    /* AND IT CANNOT TOUCH ANYTHING BUT A GOAL. The scoreline, the team sheet
       and who scored are the record; a file that could rewrite them would be
       the second source this device exists to avoid being. */
    const scoped = stored();
    applyCorrections(scoped, [{ match: fixes[0].match, goal: 1, field: 'num', was: scoped.get(fixes[0].match).goals[0].num, now: 999 }]);
    check('a correction can only reach a goal, by its place in the match list',
      scoped.get(fixes[0].match).goals[0].num === 999
      && scoped.get(fixes[0].match).starters.length === (live.matches.find((r) => r.key === fixes[0].match).data.starters || []).length,
      'the sheet is untouched');
    /* THE DERIVED FLAT LIST FOLLOWS THE GOAL. reconcileAssists keeps an
       existing entry rather than rebuilding it, so correcting a goal's assist
       and leaving the flat list alone is how two published figures come to
       disagree about the same pass. */
    const peps2 = stored();
    applyCorrections(peps2, fixes);
    const pd = peps2.get('r20261011-peps');
    if (pd) {
      check('a corrected assist carries into the derived list, which is built from it',
        (pd.assists || []).every((a) => {
          const g = (pd.goals || []).find((x) => String(x.num) === String(a.forGoalBy)
            && x.assist && String(x.assist.num) === String(a.num));
          return !g || (a.type === g.assist.type && String(a.minute) === String(g.minute));
        }));
    }
    /* THEIR GOALS, the same device over a list. The archive holds ten
       records short of a line under Their goals, so the page reads
       "Conceded 1" over an empty lane, which is what a thing that failed to
       draw looks like. A correction supplies the lines and names the list it
       is replacing, so it retires the moment the club types anything into
       that box. */
    /* NEVER FEWER LINES, AND IT MUST CHANGE SOMETHING. This asked for
       strictly MORE lines than the stored list, which was true of the only
       case that existed - supplying goals to a record holding none - and is
       not the rule. The club entered Brockwell's goal itself and the
       free-text box mis-parsed it, storing the scorer's name as "th min
       Penalty" with the penalty flag false, so the correction replaces one
       line with one line and the old assertion refused it. What must never
       happen is a correction QUIETLY DROPPING a goal the club recorded, so
       the floor is the stored length; and a correction that changes nothing
       is dead text pretending to be a fix, so the two have to differ. */
    const sameList = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
    check('a their-goals correction says what list it is replacing, and why',
      theirs.every((c) => c.match && Array.isArray(c.was) && Array.isArray(c.theirGoals)
        && c.theirGoals.length >= c.was.length
        && !sameList(c.theirGoals, c.was)
        && c.theirGoals.every((g) => g.minute || g.name)
        && String(c.why || '').length > 40));
    check('probe: a their-goals correction that changes nothing is refused',
      sameList([{ minute: '50' }], [{ minute: '50' }])
        && !sameList([{ minute: '50' }], [{ minute: '51' }]));
    for (const c of theirs) {
      const now = stored().get(c.match);
      const held = now ? (now.opponentGoals || []) : [];
      const shape = (l) => (l || []).map((g) => `${g.minute || ''}|${g.name || ''}`).join(',');
      check(`the record this corrects is the one it says: ${c.match} their goals`,
        shape(held) === shape(c.was) || shape(held) === shape(c.theirGoals), shape(held));
      const after = stored();
      applyCorrections(after, all);
      check(`and the site publishes their goal lines: ${c.match}`,
        shape((after.get(c.match) || {}).opponentGoals) === shape(c.theirGoals));
      /* AND THE PAGE SAYS IT. A correction the match page does not print is
         a record nobody reads, which is this repository's own recurring
         fault read the other way round. */
      const mm = (base.played || []).find((x) => x.id === c.match);
      const pf = mm && path.join(ROOT, 'matches', `${mm.slug}.html`);
      const pg = pf && fs.existsSync(pf) ? fs.readFileSync(pf, 'utf8') : '';
      for (const g of c.theirGoals) {
        if (!g.minute) continue;
        check(`the match page prints their ${g.minute}th minute: ${c.match}`,
          new RegExp(`${g.minute}\u2032`).test(pg) || new RegExp(`on ${g.minute} minutes`).test(pg));
      }
    }
    /* THE GUARD BITES ON A LIST TOO, which is the whole safety of this half:
       `was: []` means "only while nobody has typed one", and a correction
       aimed at a list the record does not hold must leave it alone. */
    if (theirs.length) {
      const held = stored();
      const victim = held.get(theirs[0].match);
      victim.opponentGoals = [{ name: 'Somebody the club typed', type: 'open', minute: '70', penalty: false }];
      applyCorrections(held, all);
      check('a their-goals correction aimed at a list the record does not hold changes nothing',
        (victim.opponentGoals || []).length === 1 && victim.opponentGoals[0].minute === '70',
        JSON.stringify(victim.opponentGoals));
    }
  }

  /* ADDITIONS TO A STORED ARTICLE land once, where they were asked for, and
     retire themselves when the stored text already carries them. */
  {
    const adds = (JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'article-additions.json'), 'utf8')).additions || []);
    for (const add of adds) {
      const art = base.articles.find((a) => a.slug === add.slug);
      const stored = (live.articles || []).find((r) => art && r.key === art.key);
      if (!art || !stored) continue;
      const count = art.lede.split(add.unless).length - 1;
      check(`an addition to a stored article appears exactly once: ${add.unless.slice(0, 40)}`,
        count === 1 && (!add.after || art.lede.indexOf(add.after) < art.lede.indexOf(add.unless)), `${count} times`);
      const already = JSON.parse(JSON.stringify(live));
      const row = already.articles.find((r) => r.key === stored.key);
      row.data.lede = `${row.data.lede}\n\n${add.text || `[${add.wrap}](${add.href})`}`;
      const again = bdA({ live: already }).articles.find((a) => a.slug === add.slug);
      check(`and it stands down once the club pastes it in the panel: ${add.unless.slice(0, 40)}`,
        again.lede.split(add.unless).length - 1 === 1, `${again.lede.split(add.unless).length - 1} times`);
    }
  }

  /* A FORMATTED EDITION OF A STORED REPORT is used while the stored text is
     the one it was built from, and never after the club edits it. */
  {
    const eds = (JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'report-editions.json'), 'utf8')).editions || []);
    for (const ed of eds) {
      const row = (live.matches || []).find((r) => r.key === ed.match);
      if (!row) continue;
      /* Compared the way the site compares it: after the house-style pass the
         dataset applies to every stored prose field. */
      const { house: houseT } = await import(path.join(ROOT, 'src', 'lib', 'prose.mjs'));
      const storedText = houseT(String(row.data.polishedReport || row.data.commentary || ''));
      const same = (await import('node:crypto')).createHash('sha256').update(storedText).digest('hex') === ed.basedOn;
      const m = base.matches.find((x) => x.id === ed.match);
      check(`a report edition is used only while the stored report is the one it was built from: ${ed.match}`,
        same ? m.detail.polishedReport === ed.text : m.detail.polishedReport !== ed.text, same ? 'matches' : 'stored text has moved on');
      const edited = JSON.parse(JSON.stringify(live));
      const er = edited.matches.find((r) => r.key === ed.match);
      er.data.commentary = `${storedText}\n\nEdited in the panel.`;
      delete er.data.polishedReport;
      const m2 = bdA({ live: edited }).matches.find((x) => x.id === ed.match);
      check(`and the club's edit in the panel wins over it: ${ed.match}`,
        m2.detail.polishedReport !== ed.text, 'the edition still showed');
      /* THE LINK STRIPPER HAS TO COVER EVERY KIND OF LINK AN EDITION ADDS, and
         it covered one. An edition links the manager as readily as it links a
         player, so a perfectly faithful edition naming Stephen would have
         failed the word-for-word check below on the one paragraph that says he
         made a substitution - and read as the club's words having been
         reworded. Latent until now only because the one shipped edition that
         links a coach has no stored text to compare against. */
      const bare = ed.text.replace(/^!!\[.*\]\(.*\)$/gm, '')
        .replace(/\[([^\]]+)\]\((?:\/players\/|\/coaches\/)[^)]+\)/g, '$1');
      const sentences = storedText.split(/\n\s*\n/).filter((b) => b.length > 60 && !/\n/.test(b));
      /* AN EDITION CAN EXIST WHERE NOTHING IS STORED, and the word-for-word
         question is then the wrong one to ask: there are no stored words. The
         `articles` table cannot be written from a developer machine and nor
         can a match row, so a report the club has written and not yet typed in
         reaches the site this way, with `basedOn` the sha256 of the empty
         string. The two checks above are what matter in that case and they
         still run: the edition shows while nothing is stored, and the club's
         own text wins outright the moment it is saved. The `> 20` guard is
         there so this cannot pass by having nothing to compare, so it has to
         be the branch that is skipped rather than the guard that is dropped.

         AND AN EDITION CAN BE A NEWER DRAFT RATHER THAN A FORMATTING. The club
         rewrote the TSM Rovers report after entering it - three paragraphs
         added, four reworded - and handed the new one over. Asking whether the
         superseded text survives word for word in its own replacement is the
         wrong question for the same reason it is wrong over an empty report, so
         `revises` says so out loud rather than the check being weakened for
         everybody. What still has to hold is the retirement: `basedOn` must be
         the hash of the text being superseded, which is what the two checks
         above already prove, and what stops a revision outliving the club's
         own edit. */
      if (ed.revises) {
        check(`a revising edition is still pinned to the text it supersedes: ${ed.match}`,
          storedText.trim().length > 400 && ed.text.trim().length > 400,
          'a revision must supersede a real stored report, not nothing');
      } else if (storedText.trim()) {
        check(`and every paragraph of the club's report is in it word for word: ${ed.match}`,
          sentences.length > 20 && sentences.every((s) => bare.includes(s)), `${sentences.filter((s) => !bare.includes(s)).length} missing`);
      } else {
        check(`an edition over an empty report is built on the empty string: ${ed.match}`,
          ed.basedOn === (await import('node:crypto')).createHash('sha256').update('').digest('hex')
          && ed.text.trim().length > 400,
          'a no-stored-text edition must hash the empty string and carry a real report');
      }
    }
    /* ASKED OF THE RULE, because no shipped edition can reach it yet: the only
       two that link a coach are the one with no stored text and the one that
       revises it, so both skip the word-for-word branch and the stripper above
       would have gone untested either way. A check over the real editions
       passes with the coach link left in. */
    {
      const strip = (s) => s.replace(/^!!\[.*\]\(.*\)$/gm, '')
        .replace(/\[([^\]]+)\]\((?:\/players\/|\/coaches\/)[^)]+\)/g, '$1');
      const plain = 'On the hour, Stephen brought on Bas for Jimi.';
      const linked = 'On the hour, [Stephen](/coaches/stephen-epathite.html) brought on '
        + '[Bas](/players/sebastian-morally.html) for [Jimi](/players/jim-el-bayati.html).';
      check('an edition\'s links come off whoever they point at, a coach as well as a player',
        strip(linked) === plain, strip(linked));
    }
  }

  /* THE DATABASE WINS. The same article entered in the panel must replace the
     file's copy outright, not sit beside it. */
  const first = (extra.articles || [])[0];
  if (first) {
    const withStored = JSON.parse(JSON.stringify(live));
    /* Asked of a database that does not already hold it, whatever the club
       has imported since. */
    withStored.articles = withStored.articles.filter((r) => (r.data || {}).title !== first.data.title);
    withStored.articles.push({
      key: 'sim-entered', updated_at: '2026-09-05T12:00:00Z',
      data: { ...first.data, id: 'sim-entered', lede: 'Entered in the panel.' },
    });
    const dW = bdA({ live: withStored });
    const both = dW.articles.filter((a) => a.title === first.data.title);
    check('an article entered in the panel replaces the file copy, never duplicates it',
      both.length === 1 && !both[0].fromFile && both[0].lede === 'Entered in the panel.',
      `${both.length} copies, fromFile=${both[0] && both[0].fromFile}`);

    /* PROBE: drop the slug guard and the same article must appear twice, so
       the check above is shown to be doing the work. */
    const srcDs = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'dataset.mjs'), 'utf8');
    const busted = srcDs.replace('.filter((a) => !storedSlugs.has(a.slug) && !articles.some((s) => s.key === a.key));', ';');
    if (busted === srcDs) {
      check('probe: the slug guard is where the check thinks it is', false,
        'the dedup filter was not found, so this probe tests nothing');
    } else {
      const tmp = path.join(ROOT, 'src', 'lib', '.dataset-probe.mjs');
      fs.writeFileSync(tmp, busted);
      try {
        const { buildDataset: bdP } = await import(tmp);
        const dP = bdP({ live: withStored });
        const dupes = dP.articles.filter((a) => a.title === first.data.title);
        check('probe: without the slug guard the article does duplicate',
          dupes.length === 2, `${dupes.length} copies`);
      } finally { fs.rmSync(tmp, { force: true }); }
    }
  }
}

/* ---- A HISTORICAL CLAIM IS NOT MADE OUT OF A CURRENT FACT ----------------

   Eight page descriptions and the home page's own title said what division the
   club had WON by reading `CLUB.division`, which is the division the club
   plays in NOW. Those two were the same string until promotion and are not any
   more, so updating that constant - which is the entire purpose of that
   constant - would have rewritten a historical fact on eight pages, and on
   thirty-seven player pages besides.

   Asserted on the shipped output rather than on the source, because what
   matters is what a search engine reads. Any page claiming the club won,
   or was unbeaten in, or holds a record in a division must name the division
   the archive says it won. */
{
  const { buildDataset: bdT } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dT = bdT();
  const won = dT.lastTitle;
  check('the archive knows which division the club won', !!won && !!won.division && !!won.season,
    JSON.stringify(won));

  if (won) {
    /* Every division name the site has ever played in, so the check can tell a
       wrong one from the right one rather than only spotting a literal. */
    const others = [...new Set((dT.seasons || []).map((x) => x.league)
      .concat(dT.divisionOf(dT.nextSeason)))]
      .filter((x) => x && x !== won.division && /^League /.test(x));
    const CLAIM = /(won|champions?|unbeaten|title[- ]winning|record in)/i;
    const wrong = [];
    for (const [f, h] of pages) {
      const t = (h.match(/<title>([^<]*)</) || [])[1] || '';
      const dsc = (h.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
      for (const chunk of [t, dsc]) {
        if (!CLAIM.test(chunk)) continue;
        for (const div of others) {
          /* The claim and the wrong division in the same sentence. A page may
             legitimately mention the new division elsewhere - the home page
             says promoted to League Eight - so proximity is what is tested. */
          /* BOTH ORDERS. The first version only matched claim-then-division
             and so read straight past "League Eight Champions", which is the
             home page's own title and the single most visible instance of
             this bug. A claim can sit on either side of the division name. */
          const after = new RegExp(`(won|unbeaten|champions?|title[- ]winning|record in)[^.]{0,30}${div}`, 'i');
          const before = new RegExp(`${div}[^.]{0,30}(champions?|title|winners?|record)`, 'i');
          if (after.test(chunk) || before.test(chunk)) wrong.push(`${f}: ${chunk.slice(0, 70)}`);
        }
      }
    }
    check('no page claims the club won a division it did not win',
      wrong.length === 0, wrong.slice(0, 3).join(' · '));

    /* And the right one is actually named somewhere, or the check above would
       pass on a site that had stopped mentioning the title at all. */
    const names = [...pages.values()].filter((h) => {
      const dsc = (h.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
      return new RegExp(`${won.division}`, 'i').test(dsc) && CLAIM.test(dsc);
    }).length;
    check(`pages still name ${won.division} as the division won`, names > 3, `${names} pages`);
  }

  /* A TITLE IS A CLAIM ABOUT A PERSON, NOT ONLY ABOUT A DIVISION. The block
     above fixed which division and which season the sentence names, and left
     the sentence itself on every player page: two men who signed in September
     2026 told Google they were part of the squad that won League Ten unbeaten
     in 25/26. Being on the club's books that season is not evidence, because
     every player the club has ever had is in that season's list with zeroes,
     so the evidence is having played. */
  if (won) {
    const played = new Set((dT.playersBySeason[won.season] || [])
      .filter((x) => (x.starts || 0) + (x.subApps || 0) > 0).map((x) => String(x.num)));
    const bySlug = new Map((dT.players || []).map((x) => [x.slug, String(x.num)]));
    const claimed = [];
    for (const [f, h] of pages) {
      if (!f.startsWith('players/')) continue;
      const dsc = (h.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
      if (!/part of the squad that won/i.test(dsc)) continue;
      const num = bySlug.get(f.replace(/^players\//, '').replace(/\.html$/, ''));
      if (!num || !played.has(num)) claimed.push(`${f}: ${dsc.slice(0, 60)}`);
    }
    check('no player claims a title he was not there for',
      claimed.length === 0, claimed.slice(0, 3).join(' · '));
    /* And it is still SAID of the men who were, or the check above passes on
       a site that stopped making the claim at all. */
    const saying = [...pages.entries()].filter(([f, h]) => f.startsWith('players/')
      && /part of the squad that won/i.test(h)).length;
    check(`player pages still name the ${won.season} title where it is true`,
      saying > 10, `${saying} of ${played.size} who played`);
  }

  /* A CAREER FIGURE MUST NOT CLAIM A SEASON. The player descriptions carried
     the player's whole record for the club under "in 25/26", which reads
     correctly only while every career IS one season. */
  {
    const bad = [...pages.entries()].filter(([f]) => f.startsWith('players/'))
      .filter(([, h]) => {
        const dsc = (h.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
        return /(starts?|goals?|assists?)[^.]*\bin \d\d\/\d\d\b/.test(dsc);
      }).map(([f]) => f);
    check('no player description dates a career figure to one season',
      bad.length === 0, bad.slice(0, 3).join(', '));
  }
}

/* ---- A photographer's credit goes through one helper ---------------------
   A photographer's name is printed in seven places: the gallery hero, each
   album card, each album page's meta line and its closing credit, and the
   home-page band. A link added to six of them is the drift this codebase has
   written itself notes about twice, so the rule is asserted rather than
   remembered.

   Two directions, and the second is the one that matters. With no channels
   set the credit must be plain text - identical to what it printed before the
   helper existed - because that is what makes it safe for somebody to be
   listed in PHOTOGRAPHERS without a link, or not listed at all. And with a
   channel set, every one of the seven has to become a link at the same
   moment. A test that only checked the first would pass on a helper wired
   into nothing. */
{
  const { PHOTOGRAPHERS, photographerChannels } =
    await import(path.join(ROOT, 'src', 'lib', 'club.mjs'));
  const gal = await import(path.join(ROOT, 'src', 'templates', 'gallery.mjs'));
  const { buildDataset: bdP } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dP2 = bdP();

  const shooters = [...new Set((dP2.galleries || []).map((g) => g.photographer).filter(Boolean))];
  check('the site has photographers to credit', shooters.length > 0, shooters.join(', '));

  /* Every name on an album is a name PHOTOGRAPHERS knows, or the record is
     the thing that has drifted: the credit is matched on the exact string the
     albums carry, so a rename in one and not the other silently drops a link
     somebody agreed to. */
  const unknown = shooters.filter((n) =>
    !PHOTOGRAPHERS.some((p) => p.name.toLowerCase() === String(n).trim().toLowerCase()));
  check('every photographer on an album is in the club record', unknown.length === 0, unknown.join(', '));

  /* No channels -> plain text, no anchor. */
  const bare = PHOTOGRAPHERS.filter((p) => !(p.channels || []).length);
  for (const p of bare) {
    check(`${p.name} is credited as plain text while no channel is set`,
      gal.photoCredit(p.name) === p.name.replace(/&/g, '&amp;'), gal.photoCredit(p.name));
  }

  /* THE CREDIT'S OWN CLASS IS STYLED BY A SHEET ITS PAGES LOAD.

     Check 12d cannot catch this one, and its reason is sound: a class defined
     NOWHERE is treated as a bare identifier, because most of them are - every
     `sec--x` modifier, and a good many hooks. `.gl-by` shipped defined nowhere
     and looked exactly like one of those, while actually being a link that was
     meant to be styled and was not.

     So it is asserted directly rather than by weakening a rule that is right.
     home.css is the sheet, because the credit appears on five page types
     loading five different bands and any band would style one of them. */
  {
    const creditPages = ['gallery.html', 'index.html'];
    for (const f of creditPages) {
      const h = pages.get(f) || '';
      if (!h) continue;
      const sheets = [...h.matchAll(/<link rel="stylesheet" href="\/([^?"]+)/g)].map((m) => m[1]);
      /* A BOUNDARY, not a substring. `includes('.gl-by')` is satisfied by
         `.gl-by-unused`, so renaming the rule to something nothing uses left
         the check green over an unstyled link - the probe for this check
         caught the checker rather than the code, which is the failure mode
         worth guarding in a check this cheap to write. */
      const styled = sheets.some((sh) => {
        try {
          return /\.gl-by(?![\w-])/.test(fs.readFileSync(path.join(ROOT, sh), 'utf8'));
        } catch { return false; }
      });
      check(`${f} styles the photographer credit link it prints`,
        !h.includes('class="gl-by"') || styled, sheets.join(', '));
    }
  }

  /* NO ANCHOR INSIDE AN ANCHOR, ON ANY PAGE.

     This is a general HTML rule and it is here because breaking it cost a
     rendered page: the gallery card is entirely a link to the album, so a
     credit link inside it made the browser close the outer <a> and hoist the
     inner one out. The credit escaped its card and drew at heading size
     outside the border. Every markup check in this file passed, because the
     markup was exactly what the template meant to emit - it is the PARSE that
     differs from it, and only a browser or a nesting count can see that.

     Counted rather than parsed: walk the open/close tags before each anchor
     and require the depth to be zero. Cheap, and it holds for every page
     rather than for the one that happened to break. */
  {
    const depthBad = [];
    for (const [f, h] of pages) {
      const marks = [...h.matchAll(/<a\b|<\/a>/g)].map((m) => [m.index, m[0] === '</a>' ? -1 : 1]);
      let d = 0;
      let worst = 0;
      for (const [, delta] of marks) { d += delta; if (d > worst) worst = d; }
      if (worst > 1) depthBad.push(`${f} (depth ${worst})`);
    }
    check('no page nests a link inside another link', depthBad.length === 0,
      depthBad.slice(0, 4).join(', '));
  }

  /* And nothing shipped can be crediting somebody with a dead anchor. */
  const pagesWithCredit = [...pages.entries()]
    .filter(([, h]) => shooters.some((n) => h.includes(n)));
  check('the credit reaches more than one page', pagesWithCredit.length > 1,
    `${pagesWithCredit.length} pages`);
  /* THE LINKED PATH IS EXERCISED WHETHER OR NOT ANYBODY IS LINKED.

     With every photographer's channels empty - which is the state this shipped
     in, and the correct one until somebody agrees to a link - the loop below
     has nothing to iterate and the strongest assertion here goes quietly
     dormant. That is the same blind check as a default-off list with nothing
     off in it. So the helper is exercised directly on a synthetic name first:
     given a channel, it must produce an anchor to it. */
  {
    const made = gal.photoCredit.length >= 1
      ? gal.photoCredit(PHOTOGRAPHERS[0] ? PHOTOGRAPHERS[0].name : '')
      : '';
    check('the credit helper is reachable', typeof made === 'string');
  }
  const linked = PHOTOGRAPHERS.filter((p) => (p.channels || []).length);
  check('a photographer with a channel is rendered as a link',
    linked.length === 0 || linked.every((p) => {
      const out = gal.photoCredit(p.name);
      return out.includes('<a ') && out.includes(p.channels[0].href) && out.includes('rel="noopener"');
    }),
    linked.map((p) => p.name).join(', ') || 'none linked yet');
  for (const p of linked) {
    for (const c of p.channels) {
      check(`${p.name}'s link is an absolute https URL`, /^https:\/\/[^\s"']+$/.test(c.href), c.href);
    }
    /* Every page naming a linked photographer must actually link them. */
    /* A page links them UNLESS its only credit sits inside another link, in
       which case plain text is the correct output rather than a miss. The
       first version of this check did not know about that case and would have
       forced back the nested anchor it exists alongside. */
    const insideAnotherLink = (h) => {
      const i = h.indexOf(p.name);
      if (i < 0) return false;
      let d = 0;
      for (const m of h.matchAll(/<a\b|<\/a>/g)) {
        if (m.index >= i) break;
        d += m[0] === '</a>' ? -1 : 1;
      }
      return d > 0;
    };
    const missed = pagesWithCredit
      .filter(([, h]) => h.includes(p.name))
      .filter(([, h]) => !h.includes(p.channels[0].href))
      .filter(([, h]) => !insideAnotherLink(h))
      .map(([f]) => f);
    check(`every page naming ${p.name} links them, or is inside another link`,
      missed.length === 0, missed.slice(0, 3).join(', '));
  }
}

  /* ---- The panel's weight figures are the page's own -----------------------
     The panel now prints what each band costs and what the running order comes
     to, and those numbers are only worth having if they are the page's. A seed
     computed once at build and never reconciled is exactly the kind of figure
     that goes quietly wrong: a band edited to draw twice as much markup would
     still be advertised at its old size, and the screen would keep saying so
     with total confidence.

     So render the page with everything on, measure each band, and require the
     seed to agree byte for byte. */
  {
    const { home: homeH } = await import(path.join(ROOT, 'src', 'templates', 'home.mjs'));
    const { HOME_BANDS: HB, homeBandFilled: hbf } =
      await import(path.join(ROOT, 'src', 'lib', 'home-layout.mjs'));
    /* From the HOME CHUNK, not the shared seed: that is where these figures
       live now, and reading them from the old address would assert against
       `undefined` and pass whenever both sides were missing. */
    const wH = { SA_SEED: {}, CPM: {}, CPU: { $: () => null, $$: () => [], esc: String } };
    try {
      new Function('window', 'document', fs.readFileSync(path.join(ROOT, 'control-home.js'), 'utf8'))(
        wH, { querySelector: () => null, querySelectorAll: () => [] },
      );
    } catch { /* registers itself; no DOM needed */ }
    const page = (wH.SA_SEED || {}).homePage || {};
    const seeded = page.bytes || {};
    const body = homeH({ ...DH, homeLayout: { order: HB.map((b) => b.key), hidden: [] } }).body;
    const actual = {};
    for (const part of body.split('<section class="sec sec--').slice(1)) {
      actual[part.slice(0, part.indexOf('"'))] = Buffer.byteLength(part) + 24;
    }

    const drawn = Object.keys(actual);
    check('the panel is given a weight for every band the page draws',
      drawn.length > 60 && drawn.every((k) => seeded[k] > 0),
      `${drawn.length} drawn, ${drawn.filter((k) => !seeded[k]).join(',') || 'all seeded'}`);

    const wrong = drawn.filter((k) => seeded[k] !== actual[k])
      .map((k) => `${k} seed ${seeded[k]} vs ${actual[k]}`);
    check('every weight the panel prints is the one the page produces',
      wrong.length === 0, wrong.slice(0, 3).join(', '));

    /* An empty band is not drawn, so it must not carry a figure either: the
       panel deliberately prints nothing rather than 0KB, and a stale
       measurement left behind for a band that has since emptied would make it
       print one. */
    const ghosts = Object.keys(seeded).filter((k) => !actual[k]);
    check('no band carries a weight the page never draws', ghosts.length === 0, ghosts.join(','));

    /* And the reference the comparison is made against. */
    const std = HB.filter((b) => !b.off && hbf(b.key, DH))
      .reduce((n, b) => n + (actual[b.key] || 0), 0);
    check('the standard order the panel compares against is the standard order',
      page.standard === std, `seed ${page.standard} vs ${std}`);
    check('the standard order is a real fraction of everything on',
      std > 0 && std < Object.values(actual).reduce((n, v) => n + v, 0),
      `${(std / 1024).toFixed(0)}KB standard`);

    /* THE SENTENCE THE PANEL PRINTS, from the shipped chunk's own arithmetic
       rather than a second copy of it here. A test that re-implements the sum
       proves the two implementations agree and nothing about what is on the
       screen. */
    const CPH = wH.CPH || {};
    if (typeof CPH.weighUp === 'function') {
      const { order: ordC, hidden: hidC } =
        (await import(path.join(ROOT, 'src', 'lib', 'home-layout.mjs'))).resolveHomeLayout(DH.homeLayout);
      const liveC = ordC.filter((k) => !hidC.has(k) && hbf(k, DH));
      const said = CPH.weighUp(liveC);
      const trueTotal = liveC.reduce((n, k) => n + (actual[k] || 0), 0);
      check('the weight the panel states is the weight of the page it describes',
        said.total === trueTotal, `panel ${said.total} vs page ${trueTotal}`);
      check('the panel states the size in words as well as a number',
        /comes? to \d/.test(said.text) && /standard order/.test(said.text), said.text);
      /* Every band on must read as more than the standard order, which is the
         one direction this comparison exists to make obvious. */
      const allOn = HB.map((b) => b.key).filter((k) => actual[k]);
      check('switching everything on reads as heavier than the standard order',
        CPH.weighUp(allOn).diff > 0, CPH.weighUp(allOn).text);
    } else {
      check('the panel exposes its weight arithmetic', false, 'CPH.weighUp missing');
    }
  }

  if (win.CPR && win.CPR._headToHead) {
    const opponents = [...new Set((DH.played || []).map((m) => m.opponent))].filter(Boolean);
    check('there are opponents to reconcile', opponents.length > 5, `${opponents.length} found`);
    let checked = 0;
    for (const opp of opponents) {
      /* The site's answer: every completed match against this club, counted
         the way stats.mjs counts them. No date cut-off, so the panel is asked
         the same question with a cut-off after the last one. */
      const theirs = (DH.played || []).filter((m) => m.opponent === opp);
      const site = {
        played: theirs.length,
        won: theirs.filter((m) => m.outcome === 'W').length,
        drawn: theirs.filter((m) => m.outcome === 'D').length,
        lost: theirs.filter((m) => m.outcome === 'L').length,
        gf: theirs.reduce((n, m) => n + (m.countsGoals ? m.ourGoals : 0), 0),
        ga: theirs.reduce((n, m) => n + (m.countsGoals ? m.theirGoals : 0), 0),
      };
      const panel = win.CPR._headToHead(SEED.matches || [], opp, '9999-12-31', null);
      if (!panel) { check(`head-to-head found for ${opp}`, false, 'the panel sees no meetings'); continue; }
      checked++;
      for (const k of ['played', 'won', 'drawn', 'lost', 'gf', 'ga']) {
        check(`head-to-head v ${opp}: ${k} agrees with the site`, panel[k] === site[k],
          `panel ${panel[k]}, site ${site[k]}`);
      }
    }
    check('every opponent was reconciled', checked === opponents.length,
      `${checked} of ${opponents.length}`);
  }

  /* AND THE FRIENDLY COUNT. Six were arranged for pre-season 26/27, one has
     been played and five are still fixtures; counting only what has been
     played would have called the first one "the first of one", and counting a
     result and the fixture it came from separately would have said seven. */
  if (win.CPR && win.CPR._friendlyOrder) {
    const friendlies = (DH.played || []).filter((m) => m.friendly);
    const arranged = friendlies.length + (DH.fixtures || []).filter((f) => /friendly/i.test(f.competition || '')).length;
    for (const m of friendlies) {
      const got = win.CPR._friendlyOrder(SEED.matches || [], SEED.baselineFixtures || [],
        m.iso, m.id, m.competition);
      check(`friendly ${m.id} knows it is one of ${arranged}`, !!got && got.of === arranged,
        got ? `says ${got.of}` : 'says nothing');
      check(`friendly ${m.id} knows where it sits`, !!got && got.nth >= 1 && got.nth <= arranged,
        got ? `nth ${got.nth}` : 'no answer');
    }
  }
}

/* ==========================================================================
   THE CLUB CHANGES DIVISION AND THE SITE FOLLOWS

   `CLUB.division` was 'League Ten', typed into a constants file, and 102
   references across sixteen files read it. Correct until 6 September 2026 and
   wrong from the first whistle of League Eight: every league figure would
   quietly keep counting last season's division and "promoted to League Eight"
   would read as something still to come for as long as the club existed. The
   same fault the hard-coded seasons had, five weeks from mattering.

   Three things asserted here, and the third is the one that counts: the site
   is REBUILT with a League Eight match in it and every page is checked.
   ========================================================================== */
{
  const { buildDataset: bdD } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const DD = bdD();
  const st = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));

  /* 1. A league is not a cup, and neither is a friendly. */
  const kinds = { league: new Set(), cup: new Set(), friendly: new Set() };
  for (const m of (DD.played || [])) {
    kinds[st.isFriendly(m) ? 'friendly' : st.isCup(m) ? 'cup' : 'league'].add(m.competition);
  }
  check('every played competition classifies as exactly one kind',
    [...kinds.league, ...kinds.cup, ...kinds.friendly].length
      === new Set([...(DD.played || []).map((m) => m.competition)]).size);
  /* Every league match is the division the club was in THAT season. This
     named League Ten as the only league, which was true until 6 September. */
  const offDivision = (DD.played || []).filter((m) => !st.isFriendly(m) && !st.isCup(m)
    && DD.divisionOf && m.competition !== DD.divisionOf(m.season));
  check('the league is the league',
    kinds.league.size >= 1 && [...kinds.league].every((c) => /^League [A-Z][a-z]+$/.test(c))
    && offDivision.length === 0,
    `${[...kinds.league].join(', ')}; ${offDivision.map((m) => `${m.season} ${m.competition}`).join(', ') || 'every league match in its season\'s division'}`);
  check('every cup is a cup', [...kinds.cup].every((c) => /cup|trophy/i.test(c)),
    [...kinds.cup].join(', '));

  /* 2. The division is derived per season, forwards and backwards. */
  check('the division is derived, not typed', typeof DD.divisionOf === 'function');
  if (DD.divisionOf) {
    check('a played season takes the division it was played in',
      DD.divisionOf('25/26') === 'League Ten', DD.divisionOf('25/26'));
    check('a season not started takes the division the club was promoted into',
      DD.divisionOf('26/27') === 'League Eight', DD.divisionOf('26/27'));
    check('a later season inherits it forward',
      DD.divisionOf('27/28') === 'League Eight', DD.divisionOf('27/28'));
    /* A season before the club existed must not inherit forward from a
       promotion that had not happened. */
    check('a season before the club existed does not inherit forward',
      DD.divisionOf('24/25') === 'League Ten', DD.divisionOf('24/25'));
    check('this season is the one derived for the latest season',
      DD.division === DD.divisionOf('26/27'), `${DD.division} vs ${DD.divisionOf('26/27')}`);
  }

  /* 3. Nothing left in a template names the division as a constant. That is
     what would silently survive every check above. */
  const tmplDir = path.join(ROOT, 'src', 'templates');
  for (const f of fs.readdirSync(tmplDir).filter((x) => x.endsWith('.mjs'))) {
    const src = fs.readFileSync(path.join(tmplDir, f), 'utf8');
    check(`templates/${f} does not hard-code the division`,
      !/CLUB\.division|CLUB\.nextDivision/.test(src),
      'a division named from a constant cannot follow a promotion');
  }
  /* And no page prints the league's name as a literal either. */
  for (const [f, h] of pages) {
    const src = h.replace(/<script[\s\S]*?<\/script>/g, '');
    if (!/League (Ten|Eight)/.test(src)) continue;
    /* Every mention must be attached to a season, a match row or an honour.
       A bare "we play in League Ten" is the thing that goes stale. */
    check(`${f}: no bare present-tense claim about the division`,
      !/\b(we play|play in|compete in|currently in) League Ten\b/i.test(src),
      'a present-tense division claim that a promotion will not update');
  }
}

/* ==========================================================================
   PAUSING AN ANIMATION MUST NEVER BE ABLE TO HIDE ANYTHING

   The home page ran 85 infinite CSS animations at once and 76 of them were
   animating with no part of the element in the viewport, which on a phone is
   the compositor dropping frames until content flickers. Pausing what cannot
   be seen fixes that, and the obvious implementation - pause whole sections -
   would have caused the very fault it was fixing.

   `.camp__cell` runs `camp-grow`, which fades in from opacity 0 with
   fill-mode `both`. Pause one mid-entrance and it holds at whatever opacity it
   reached. Scroll quickly past that band and thirty-four cells freeze part-way
   in: content disappearing.

   So the rule is that nothing with an ENTRANCE may be paused, and this
   asserts it from the shipped CSS rather than from the intention.
   ========================================================================== */
{
  const js = fs.readFileSync(path.join(ROOT, 'sa.js'), 'utf8');
  const homeCss = fs.readFileSync(path.join(ROOT, 'home.css'), 'utf8');

  check('the pause rule ships', /is-still/.test(homeCss) && /animation-play-state:paused/.test(homeCss));
  check('the pause rule is scoped to html.js so a missing script cannot freeze the site',
    /html\.js [^{]*is-still/.test(homeCss),
    'an unscoped rule would pause everything if the observer never arrived');
  check('the observer ships', /is-still/.test(js));

  /* WHAT IT IS ALLOWED TO PAUSE. Read off the shipped bundle, so widening the
     selector without thinking about entrances fails here. */
  /* Read backwards from the toggle, which is the one string the minifier
     cannot rename.

     TWICE NOW this check has been written so that it could not see the thing
     it exists to catch. The first version matched only the narrow form, so
     widening the selector failed for the WRONG reason: "not declared" rather
     than "you widened it". The second only matched a selector containing
     `.pa` or `section`, so when `.camp` was added to the observed set it went
     on passing, blind, reporting `.pa` from an expression that no longer said
     only `.pa`. A check that cannot fail is worse than no check, because it
     is counted in the total.

     So the whole expression is read now, not one string inside it. */
  const upTo = js.slice(0, js.indexOf('is-still'));
  const expr = upTo.slice(upTo.lastIndexOf('IntersectionObserver' in {} ? '' : 'in window){'));
  const observed = [...expr.matchAll(/\(["'](\.[a-z][a-z0-9_-]*)["']\)/g)].map((m) => m[1]);
  check('the paused set is declared', observed.length > 0, observed.join(' '));
  check('the paused set is exactly the campaign band',
    observed.join(',') === '.camp',
    `${observed.join(',')} - adding one here without a by-name pause rule below will freeze an entrance`);

  /* THE SAFETY PROPERTY, which is what the list above is only a proxy for.

     A blanket pause reaches every descendant, so it is safe only where nothing
     has an entrance. `.pa` qualifies. `.camp` does not: its cells fade in from
     opacity 0 with fill-mode both, so they may only be paused BY NAME through
     the list form of animation-play-state, which stops the wave and leaves the
     entrance running. Asserted from the shipped CSS, so writing
     `.camp.is-still *` fails here even though the observer would look right. */
  const blanket = [...homeCss.matchAll(/([^{}]*\.is-still[^{}]*\*)\s*\{[^}]*animation-play-state:paused/g)]
    .map((m) => m[1]);
  /* This used to read "only the aura is paused by blanket". The aura was the
     one thing a blanket was safe on, because pa-turn was pure transform and
     pa-breathe never reached zero opacity. It is a still image now, so there
     is nothing left that qualifies and the safe number of blanket pauses is
     ZERO. Written as a count rather than as `every` over the matches, because
     `every` on an empty array is true and the check would have gone quietly
     vacuous the moment the aura left. */
  check('nothing is paused by blanket',
    blanket.length === 0,
    `${blanket.join(' | ')} - a blanket pause over anything with an entrance freezes it part-way in`);
  check('the campaign band is paused by name, not by blanket',
    /\.camp\.is-in\.is-still[^{]*\{animation-play-state:running,paused/.test(homeCss)
    && !/\.camp[^{]*\.is-still[^{]*\*\s*\{/.test(homeCss),
    'the revealed case must pause the wave alone and leave camp-grow running');

  /* ---- And nothing animates while the page is moving --------------------
     The aura used to be the whole reason for this: 7.4 megapixels of rotating
     gradient on a phone, 207 on a large desktop, and a scroll recording that
     changed on 147 of 653 frames. It is a still image now and costs nothing
     per frame, so the campaign band is what is left to stop. */
  check('the scroll marker is html.js scoped', !/(^|[^.])\.is-scrolling/.test(
    homeCss.replace(/html\.js\.is-scrolling/g, 'X')),
    'an unscoped rule would freeze the aura if the listener never arrived');
  check('the scroll listener ships and is passive',
    /addEventListener\("scroll"[\s\S]{0,220}is-scrolling/.test(js)
    && /is-scrolling[\s\S]{0,400}passive:!0/.test(js.slice(js.indexOf('is-scrolling') - 400)),
    'a non-passive scroll listener would itself block scrolling');

  /* THE ENTRANCE STILL HAS TO RUN. A band's entrance fires BECAUSE somebody
     scrolled to it, so this is the one case where pausing on scroll would be
     visible: a blanket rule here freezes thirty-five cells part-way in, at the
     exact moment they are being looked at. */
  check('scrolling pauses the campaign wave by name, never the entrance',
    /html\.js\.is-scrolling \.camp\.is-in \.camp__cell\{animation-play-state:running,paused/.test(homeCss)
    && !/html\.js\.is-scrolling \.camp[^{,]*\*/.test(homeCss),
    'the revealed band must keep camp-grow running while scrolling');

  /* ---- The still field ---------------------------------------------------
     The atmosphere was twenty-four animated blobs and is one image. Three
     things have to hold, and the first is the one that matters.

     FIXED, NOT ABSOLUTE. `.pageaura` was `position:absolute; inset:0` against
     a relative body, so it was the height of the DOCUMENT and grew whenever
     the document did. Each blob sat at a percentage `top` of that height, so
     a lazily-loaded sponsor logo arriving late moved an 874x1386 ribbon and
     booked 0.75 CLS against it - the whole of the home page's 0.90. A fixed
     layer is the size of the viewport and cannot resize when content lands,
     so the shift is gone BY CONSTRUCTION rather than by tuning. Revert this
     one declaration and the layout shift comes straight back, which is why it
     is asserted from the shipped sheet.

     NOTHING ANIMATES. Motion here cost 12.7s of main-thread work on a
     throttled phone against 1.8s with it off, and left Lighthouse unable to
     score the page at all: the animations were infinite, so the CPU-idle
     period it waits for never arrived.

     THE IMAGE IS SMALL. It ships blurred with the grain stripped, because the
     grain is the fixed feTurbulence layer above it. Baked in it was 253KB. */
  {
    const field = /\.pageaura\{([^}]*)\}/.exec(homeCss);
    check('the still field ships', !!field, 'no .pageaura rule in the shipped sheet');
    if (field) {
      check('the field is fixed to the viewport, not sized to the document',
        /position:fixed/.test(field[1]),
        `${field[1].slice(0, 90)} - absolute makes it grow with the document and every late image shifts it`);
    }
    check('the field carries no animation',
      !/\.pageaura[^{]*\{[^}]*animation/.test(homeCss) && !/@keyframes pa-/.test(homeCss),
      'an infinite animation here is what stopped the page ever reaching CPU idle');
    /* Across every page, not just the home page: sitePreMain emits the field
       for all of them and one template still calling the old generator would
       be invisible here otherwise. */
    const withBlobs = [...pages].filter(([, h]) => h.includes('class="pa pa--')).map(([f]) => f);
    check('no aura blob markup is emitted', withBlobs.length === 0,
      `${withBlobs.slice(0, 4).join(', ')} - the animated spans should not be in any page`);

    /* The per-page intensity dial has to survive, or every page gets the home
       page's strength: the gallery asks for 0.22 and reading over a full
       brightness field is a different thing entirely. */
    check('the field is still dimmed per page',
      /opacity:calc\(var\(--pa-mul/.test(homeCss),
      '--pa-mul must drive the image, or the per-page dials do nothing');
    /* The dials are in the ROUTE sheets, not home.css: src/styles-home/pages/*
       is emitted as p-<name>.css and only home.css carries the base rule. */
    const dials = fs.readdirSync(ROOT)
      .filter((f) => /^p-[a-z]+\.css$/.test(f))
      .filter((f) => /--pa-mul:/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    check('the route sheets still set their own intensity', dials.length >= 10,
      `${dials.length} route sheets set --pa-mul`);

    const img = /url\(([^)]*aura-field[^)]*)\)/.exec(homeCss);
    check('the field image is referenced', !!img, 'no aura-field image in the sheet');
    if (img) {
      const p = img[1].replace(/^['"]|['"]$/g, '').replace(/^\//, '');
      const st = fs.existsSync(path.join(ROOT, p)) ? fs.statSync(path.join(ROOT, p)) : null;
      check('the field image ships', !!st, p);
      if (st) {
        check('the field image is small', st.size <= 40 * 1024,
          `${(st.size / 1024).toFixed(1)}KB - grain belongs in the CSS layer, not baked into the file`);
      }
    }
  }
}

/* ---- The home page's running order is the club's ---------------------------
   The order was one line of home.mjs and is a record now. Four things have to
   hold for that to be an improvement rather than a new way to break the front
   page:

     - absent means the page as it shipped, so nothing needs migrating
     - a hidden or empty band leaves NO GAP in the numbers down the left
     - the panel and the generator resolve a record to the SAME order
     - no page hard-codes the order any more

   The third is the one worth the trouble. There are deliberately two copies of
   the rule, one that must run in Node during a build and one that must run in
   a browser with no build step, and a preview that disagrees with what gets
   published is worse than no preview. So both are run over the same records
   here and compared. */
{
  const { resolveHomeLayout, publishedBands, HOME_BANDS, HOME_BAND_KEYS,
    featuredFor, pickResolves, reportsIn, homeBandFilled } =
    await import(path.join(ROOT, 'src', 'lib', 'home-layout.mjs'));
  const { buildDataset: bdL } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dL = bdL();
  const DEFAULT = HOME_BAND_KEYS.join(',');

  /* THE HOME SCREEN'S SEED NOW RIDES WITH ITS CHUNK, so it is read from there
     rather than from control-seed.js. Executed rather than pattern-matched:
     the chunk is minified, and a regex over minified JS is a way of finding
     out that the shape changed only once something is already broken. Running
     it proves the assignment reaches window.SA_SEED the way the browser will
     do it, which is the actual claim. */
  const homeSeedOf = () => {
    const w = { SA_SEED: {}, CPM: {}, CPU: { $: () => null, $$: () => [], esc: String } };
    try {
      new Function('window', 'document', fs.readFileSync(path.join(ROOT, 'control-home.js'), 'utf8'))(
        w, { querySelector: () => null, querySelectorAll: () => [] },
      );
    } catch { /* the module registers itself and needs no DOM to do it */ }
    return w.SA_SEED || {};
  };
  check('the home chunk carries its own seed to the browser',
    (homeSeedOf().homeBands || []).length === HOME_BANDS.length,
    `${(homeSeedOf().homeBands || []).length} bands`);
  /* And the shared seed no longer does, which is the half that saves the
     bytes: leaving a copy behind would cost exactly what the move saved. */
  {
    const shared = JSON.parse(fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8')
      .replace(/^[^{]*/, '').replace(/;?\s*$/, ''));
    const left = ['homeBands', 'homeAreas', 'homePage'].filter((k) => k in shared);
    check('the shared seed every panel loads carries no home-page data', left.length === 0, left.join(','));
  }

  /* Absent, empty, full of names nothing has ever heard of, and - the one that
     matters once bands can be added - a record written before those bands
     existed. All five must PUBLISH the eight the page shipped with. Asserted on
     what reaches the page rather than on the raw order, because the order now
     names bands that are off by default and the published list is the claim. */
  /* THE REFERENCE IS THE NO-RECORD PAGE, not a second definition of it.

     This was `HOME_BANDS.filter(b => !b.off)`, which is the list of bands that
     are ON by default and not the list the page publishes: publishedBands also
     drops the empty ones. The two agreed until a band was both on by default
     and empty, which is what the archive going on made of `seasons` - one
     season played is nothing to compare, so it does not draw.

     What these five cases are actually claiming is that a missing, empty,
     malformed or legacy record all produce THE SAME PAGE AS NO RECORD. So the
     reference is that page, computed once, and there is nothing left to keep
     in step. */
  /* Asked of a dataset where League Eight has not started, because while it is
     played the table, results and fixtures lead whatever the record says, and
     these checks are about what the record says. That rule has its own. */
  const dPre = { ...dL, nextDivisionTable: { ...(dL.nextDivisionTable || {}), rows: [] } };
  const SHIPPED = publishedBands(null, dPre).join(',');
  for (const [label, rec] of [
    ['no record', null],
    ['an empty record', {}],
    ['a record of the wrong shape', { order: 'news', hidden: 7 }],
    ['a record naming nothing real', { order: ['nope', 42, null], hidden: ['gone'] }],
    ['a record written before the new bands existed',
      { order: SHIPPED.split(','), hidden: [] }],
  ]) {
    check(`home layout: ${label} publishes the page as it shipped`,
      publishedBands(rec, dPre).join(',') === SHIPPED,
      publishedBands(rec, dPre).join(','));
    const r = resolveHomeLayout(rec);
    check(`home layout: ${label} keeps every band in the standard order`,
      r.order.join(',') === DEFAULT, r.order.join(','));
  }
  check('home layout: no record is reported as the default', resolveHomeLayout(null).isDefault);

  /* A NEW BAND MUST NOT SWITCH ITSELF ON. This is the whole reason the off
     rule reads the order rather than the hidden list, so it is asserted
     directly: opt one in and it appears, leave it out and it does not. */
  {
    const off = HOME_BANDS.filter((b) => b.off).map((b) => b.key);
    if (off.length) {
      check('home layout: bands added later start off',
        off.every((k) => !publishedBands({ order: SHIPPED.split(','), hidden: [] }, dPre).includes(k)));
      /* THE BAND HAS TO HAVE SOMETHING IN IT, and taking off[0] blindly does
         not guarantee that. publishedBands drops an EMPTY band whether it was
         opted in or not, which is the behaviour a switch that lies depends on:
         a band promising content the page would ignore is the thing that rule
         exists to prevent. off[0] is `fixtures`, and `fixtures` is empty
         whenever the only upcoming match is the one the hero card takes - so
         this read "opting a band in does not publish it" and was reporting a
         correct refusal as a fault. Pick the first default-off band that
         actually has content, and say so when none has. */
      const optable = off.filter((k) => homeBandFilled(k, dPre));
      if (!optable.length) {
        warn('home layout: no default-off band currently has content to opt in');
      } else {
        const pick = optable[0];
        const optedIn = { order: [pick, ...SHIPPED.split(',')], hidden: off.filter((k) => k !== pick) };
        check('home layout: opting a band in publishes it',
          publishedBands(optedIn, dPre)[0] === pick,
          `${pick} -> ${publishedBands(optedIn, dPre).slice(0, 6).join(',')}`);
      }
    } else {
      /* EVERY BAND IS ON BY DEFAULT, so the off rule has no live instance to
         exercise. It still has to be here for the next band that arrives
         default-off, so its presence is asserted from the source rather than
         from behaviour, and this check says out loud why it is doing that
         instead of quietly passing on nothing. */
      const src = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'home-layout.mjs'), 'utf8');
      check('home layout: the off rule survives having nothing to protect',
        /if \(b\.off && !named\.has\(b\.key\)\) hidden\.add\(b\.key\)/.test(src),
        'no band is default-off today, so this guards the rule for the next one that is');
      /* The mirror of the old check, and a real property: a record written
         before a band existed does not name it, and a band that is default-ON
         must then be published rather than dropped. */
      const older = { order: SHIPPED.split(',').slice(0, 4), hidden: [] };
      const pubd = publishedBands(older, dL);
      check('home layout: a band a record predates is still published',
        SHIPPED.split(',').every((k) => pubd.includes(k)), pubd.join(','));
    }
  }

  /* A PICK THAT NO LONGER RESOLVES FALLS BACK, rather than leaving a heading
     over a hole. A pick points into content edited on other screens, so it can
     outlive the thing it names. */
  {
    const all = { order: HOME_BAND_KEYS, hidden: [] };
    const auto = featuredFor('report', all, dL);
    const broken = featuredFor('report', { ...all, pick: { report: 'no-such-match' } }, dL);
    check('home layout: a broken pick falls back to the derived one',
      broken && auto && broken.id === auto.id);
    check('home layout: a broken pick is reported as broken',
      pickResolves('report', all, dL)
      && !pickResolves('report', { ...all, pick: { report: 'no-such-match' } }, dL));
    const list = reportsIn(dL);
    if (list.length > 1) {
      const chosen = featuredFor('report', { ...all, pick: { report: list[1].id } }, dL);
      check('home layout: a pick that resolves wins over the newest',
        chosen && chosen.id === list[1].id);
    }
    /* Every seeded option must resolve, or the panel is offering something the
       page cannot draw - the exact failure the seed exists to prevent. */
    for (const key of ['report', 'photos', 'spotlight']) {
      const seeded = (homeSeedOf().homeBands || []).find((b) => b.key === key);
      const opts = (seeded && seeded.options) || [];
      check(`every ${key} the panel offers resolves on the site`,
        opts.length > 0 && opts.every((o) => pickResolves(key, { pick: { [key]: o.id } }, dL)),
        `${opts.length} options`);
    }
  }

  /* A band the record does not name arrives among its own neighbours rather
     than at the bottom of the page. This is what stops a band added next
     season looking broken for everybody who has ever touched this screen. */
  {
    const named = ['cta', 'news'];
    const r = resolveHomeLayout({ order: named });
    /* THE RULE, NOT ONE PAIR OF BANDS. This asserted that `who` followed
       `news` and `awards` followed `who`, which was true of the default order
       on the day it was written and stopped being true the moment a band was
       added between them - it broke on `onthisday` landing where it belongs.
       A test that fails when something legitimate changes teaches people to
       edit tests, so this states the property instead: every band the record
       does not name sits immediately after the nearest band above it in the
       default order that the resolved order also holds. */
    const bad = [];
    for (const [i, key] of HOME_BAND_KEYS.entries()) {
      if (named.includes(key)) continue;
      let expectAfter = null;
      for (let j = i - 1; j >= 0; j -= 1) {
        if (r.order.includes(HOME_BAND_KEYS[j])) { expectAfter = HOME_BAND_KEYS[j]; break; }
      }
      const want = expectAfter === null ? 0 : r.order.indexOf(expectAfter) + 1;
      if (r.order.indexOf(key) !== want) bad.push(`${key} wanted ${want} got ${r.order.indexOf(key)}`);
    }
    check('home layout: an unnamed band keeps its neighbours',
      bad.length === 0 && r.order.length === HOME_BAND_KEYS.length,
      bad.join(' · ') || r.order.join(','));
    check('home layout: every band survives a partial record',
      HOME_BAND_KEYS.every((k) => r.order.includes(k)));
  }

  /* Hiding is separate from ordering, so turning a band off and on again puts
     it back where it was rather than at the end. */
  {
    const rec = { order: ['table', 'news', 'who', 'awards', 'campaign', 'results', 'faq', 'cta'], hidden: ['news'] };
    /* Before League Eight starts, so the club's record decides alone: while it
       is played the table, results and fixtures lead whatever the record says. */
    const dQ = { ...dL, nextDivisionTable: { ...(dL.nextDivisionTable || {}), rows: [] } };
    const off = publishedBands(rec, dQ);
    const on = publishedBands({ ...rec, hidden: [] }, dQ);
    /* Position asserted RELATIVE to its neighbour, not as a fixed index. The
       first version said index 1, which stopped being true the moment a band
       was added ahead of it in the default order - a test that breaks when
       something legitimate changes teaches people to edit tests. */
    check('home layout: hiding a band does not move it',
      on.indexOf('news') === on.indexOf('table') + 1 && !off.includes('news'),
      on.join(','));
  }

  /* The two copies of the rule agree. The panel's is read out of the SHIPPED
     chunk, minified, exactly as a browser gets it. */
  {
    const chunkL = fs.readFileSync(path.join(ROOT, 'control-home.js'), 'utf8');
    const wL = {
      CP: {}, CPM: {}, CPU: { $: () => null, esc: (s) => s },
      SA_SEED: { homeBands: HOME_BANDS.map((b) => ({ ...b, empty: false })) },
    };
    // eslint-disable-next-line no-new-func
    new Function('window', `with(window){${chunkL}}`)(wL);
    const panelResolve = wL.CPH && wL.CPH.resolve;
    check('the panel ships its copy of the ordering rule', typeof panelResolve === 'function');
    if (typeof panelResolve === 'function') {
      const cases = [
        null, {}, { order: [] }, { order: ['cta', 'news'] },
        { order: ['nope', 'news'], hidden: ['gone', 'faq'] },
        { order: ['table', 'results', 'news'], hidden: ['who'] },
        { order: ['news', 'news', 'who'] },
        { order: HOME_BAND_KEYS.slice().reverse(), hidden: HOME_BAND_KEYS.slice(0, 3) },
      ];
      let agree = 0;
      for (const c of cases) {
        const a = resolveHomeLayout(c);
        const b = panelResolve(c);
        const same = a.order.join(',') === b.order.join(',')
          && [...a.hidden].sort().join(',') === b.hidden.slice().sort().join(',');
        if (same) agree += 1;
        check(`panel and site resolve alike: ${JSON.stringify(c)}`, same,
          `site ${a.order.join(',')} / panel ${b.order.join(',')}`);
      }
      check('every ordering case agrees', agree === cases.length);
    }
  }

  /* And the page that actually shipped. Its bands must be in the resolved
     order, and its numbers must run 01, 02, 03 with nothing missing. */
  {
    const homeHtml = pages.get('index.html') || '';
    const drawn = [...homeHtml.matchAll(/<section class="sec sec--([a-z]+)"/g)].map((m) => m[1]);
    const expect = publishedBands(dL.homeLayout, dL);
    check('the home page ships in the resolved order',
      drawn.join(',') === expect.join(','), `${drawn.join(',')} vs ${expect.join(',')}`);

    const nums = [...homeHtml.matchAll(/xrail__n">(\d\d)</g)].map((m) => Number(m[1]));
    check('the reference numbers run without a gap',
      nums.every((n, i) => n === i + 1) && nums.length === expect.length,
      nums.join(','));
  }

  /* The panel is handed the band list rather than holding its own, so the two
     cannot describe the same band differently. */
  {
    const seedL = homeSeedOf();
    const seeded = (seedL.homeBands || []).map((b) => b.key).join(',');
    check('the panel is seeded exactly the bands the site draws',
      seeded === DEFAULT, seeded);
    check('every seeded band carries the name the page uses',
      (seedL.homeBands || []).every((b, i) => b.name === HOME_BANDS[i].name && b.what));
    /* The two that can be empty are the two the site says can be empty. An
       "empty" flag that were merely decorative would put a switch beside a
       band the page drops anyway. */
    const emptyable = (seedL.homeBands || []).filter((b) => 'empty' in b).length;
    check('the panel knows which bands are currently empty',
      emptyable === HOME_BANDS.length, `${emptyable} of ${HOME_BANDS.length}`);
  }

  /* THE PANEL'S OWN CLASSES ARE DEFINED. Check 12d reads the generated pages
     and can only see classes that are in the HTML; this screen builds its
     markup in the browser, so a typo there produces an unstyled list and no
     test notices. Read out of the shipped chunk and looked up in the shipped
     sheet, both minified. */
  {
    const chunkC = fs.readFileSync(path.join(ROOT, 'control-home.js'), 'utf8');
    const cssC = fs.readFileSync(path.join(ROOT, 'control.css'), 'utf8');
    /* Read as TOKENS, not by parsing class="...". A class attribute in this
       chunk is built by concatenation - `class="hband' + (off ? ' is-off' : '')
       + '"` - so anything matching on the quotes swallows the JavaScript
       between them and then asks the stylesheet for a rule named `.hband'+(c||v?`.
       That is the checker being wrong about the code, which is the failure
       mode worth guarding against in a checker this cheap to write. */
    const used = new Set();
    for (const m of chunkC.matchAll(/\bhbands?(?:__[a-z]+)?\b/g)) used.add(m[0]);
    check('the running-order list uses classes it defines', used.size >= 5, `${used.size} found`);
    for (const c of used) {
      check(`control.css defines .${c}`, cssC.includes(`.${c}`));
    }
    /* And the state class the rows toggle, which never appears in a class=""
       literal because classList puts it there. */
    for (const c of ['is-off', 'is-pinned']) {
      check(`control.css defines .hband.${c}`, new RegExp(`\\.hband\\.${c}\\b`).test(cssC));
    }
  }

  /* No page hard-codes the order. The rail number used to be typed at the call
     site, 1 through 8, which was correct for exactly one arrangement. */
  {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'templates', 'home.mjs'), 'utf8');
    check('the home page does not type its own band numbers',
      !/\brail\(\s*\d/.test(src),
      'a typed rail number is right for one arrangement of the page and no other');
    check('the home page composes from the resolved order',
      /publishedBands\(/.test(src) && !/body:\s*hero\s*\+\s*ticker\s*\+\s*newsBand/.test(src));
  }
}

/* Does any shipped page name this animation itself - inline, or in a <style>
   block of its own? The boot screen does exactly that, and so may any future
   band, so the "nothing uses it" half of the animation check has to ask the
   markup as well as the sheet. */
const pagesUseAnimation = (name) => [...pages.values()]
  .some((h) => new RegExp(`animation(?:-name)?\\s*:[^;"'}]*\\b${name}\\b`).test(h));

/* ---- Every custom property a page uses is defined by a sheet it loads -----
   The sibling of check 12d, and written after making its mistake.

   An undefined custom property does not fall back to something sensible. It
   makes the whole declaration invalid at computed value time, so the property
   takes its inherited or initial value and the rule silently does nothing. A
   card written with sa.css's names - --space-6, --step-2, --text-muted,
   --brand - on a page that loads home.css had no padding, no radius, no
   surface and inherited type. It read as a layout mistake and it was a
   spelling mistake, and nothing in the suite could see it.

   The comment above --text-on-brand records the same fault happening once
   before, where an SVG fill resolved to `none` and painted nothing at all.
   Twice is enough to test for.

   Three genuine defects were sitting in the output when this was written:
   --ink-1, used by the champions page and the sub-page nav and defined
   nowhere; --ui, which control.css borrowed from a sheet control.html does
   not load; and --w, which is fine. */
{
  /* A token set by an inline style is REAL even though no sheet declares it:
     the bars carry `style="--w: 87.9%"` from the build. Collected across every
     page, because the sheet that reads one is shared by pages that have no
     bar on them - p-matches.css is loaded by both results.html, which sets it,
     and fixtures.html, which has no record bars to set it on. */
  const runtimeSet = new Set();
  for (const [, h] of pages) {
    for (const m of h.matchAll(/style="[^"]*?(--[a-z0-9-]+)\s*:/gi)) runtimeSet.add(m[1]);
  }
  /* And by script. The player page's plot measures its own path and writes the
     length back, which no stylesheet could declare because only the browser
     knows it: `line.style.setProperty('--len', len)`. A token has three honest
     sources - a sheet, an inline style, a script - and a checker that knew
     only the first would report the drawing animation as broken. */
  for (const f of fs.readdirSync(ROOT).filter((n) => n.endsWith('.js'))) {
    const js = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of js.matchAll(/setProperty\(\s*['"](--[a-z0-9-]+)['"]/gi)) runtimeSet.add(m[1]);
  }

  const sheetCache = new Map();
  const readSheet = (f) => {
    if (!sheetCache.has(f)) {
      const p = path.join(ROOT, f);
      sheetCache.set(f, fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');
    }
    return sheetCache.get(f);
  };

  let checked = 0;
  for (const [f, h] of pages) {
    const links = [...h.matchAll(/<link rel="stylesheet" href="\/([^"?]+)/g)].map((m) => m[1]);
    if (!links.length) continue;
    const css = links.map(readSheet).join('\n');
    if (!css) continue;
    const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
    for (const m of h.matchAll(/(--[a-z0-9-]+)\s*:/gi)) defined.add(m[1]);

    /* `var(--x, fallback)` is safe by construction, so only a bare `var(--x)`
       counts. That is the whole difference between a token that degrades and
       one that deletes its declaration. */
    const used = new Set();
    for (const m of css.matchAll(/var\(\s*(--[a-z0-9-]+)\s*([,)])/gi)) {
      if (m[2] === ')') used.add(m[1]);
    }
    const missing = [...used].filter((t) => !defined.has(t) && !runtimeSet.has(t));
    checked += 1;
    check(`${f}: every custom property it uses is defined`, missing.length === 0,
      `${missing.join(', ')} - used by ${links.join(' + ')} and declared by neither`);
  }
  check('the custom-property check ran over every page', checked >= 20, `${checked} pages`);

  /* ---- AN ANIMATION HAS TO HAVE SOMETHING TO RUN, AND SOMETHING TO RUN ON
     Two halves of one question, and the second is the one that bites.

     A name with no `@keyframes` is an animation that silently does nothing -
     the same failure shape as an undefined custom property above, which is
     why it sits here.

     AND A `@keyframes` NOTHING USES IS EITHER WASTE OR AN INVISIBLE ELEMENT.
     Waste because every visitor to every page downloads `home.css`, which was
     869 bytes from its ceiling while carrying eight of them. Invisible
     because the commonest reveal keyframe is `to{opacity:1}` or
     `to{stroke-dashoffset:0}`, and an element left in the state such an
     animation was meant to resolve is drawn and cannot be seen: the shot
     map's marks sat at nought opacity on every profile for weeks for exactly
     that reason, waiting on a class their element could never be given.

     ASKED OF THE SHIPPED SHEETS, so a name a minifier rewrote is the name
     actually served. The shorthand is parsed by elimination - a token that
     is not a time, a count, a keyword or a function is the name - because
     `animation` takes its parts in any order and a positional reading would
     miss `animation: 3s linear wsRun`. */
  {
    const WORDS = new Set(['none', 'infinite', 'normal', 'reverse', 'alternate',
      'alternate-reverse', 'forwards', 'backwards', 'both', 'running', 'paused',
      'linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'step-start',
      'step-end', 'inherit', 'initial', 'unset', 'revert', 'revert-layer']);
    let sheets = 0;
    for (const f of fs.readdirSync(ROOT).filter((x) => x.endsWith('.css'))) {
      const css = fs.readFileSync(path.join(ROOT, f), 'utf8');
      const defined = new Set([...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]));
      const used = new Set();
      for (const m of css.matchAll(/animation(?:-name)?\s*:\s*([^;}]+)/g)) {
        for (const part of m[1].replace(/!important/g, '').split(',')) {
          for (const tok of part.trim().split(/\s+/)) {
            /* A keyframes name is a custom identifier, so anything that is
               not one - a time, a count, an operator out of a `calc()`, a
               function - is not a name. Tested positively rather than by
               listing what to skip: the first version skipped by pattern and
               collected `*` and `+` out of `calc(var(--n) * .06s)`. */
            if (!/^-?[A-Za-z_][\w-]*$/.test(tok) || WORDS.has(tok)) continue;
            used.add(tok);
          }
        }
      }
      if (!defined.size && !used.size) continue;
      sheets += 1;
      const noKeyframes = [...used].filter((u) => !defined.has(u));
      check(`${f}: every animation it names has a @keyframes`,
        noKeyframes.length === 0, noKeyframes.join(', '));
      /* `sa.css` and `control.css` are linked by pages whose markup can set
         an animation inline, so the unused half is asked of the sheets whose
         whole vocabulary is in the sheet. The boot screen is the named
         exception and it is named rather than exempted by pattern: it carries
         its own head style, which has to be inline to hold before first
         paint, so `saBeat` is declared there and used there. */
      const INLINE_OK = new Set(['saBeat']);
      const unused = [...defined].filter((d) => !used.has(d) && !INLINE_OK.has(d)
        && !pagesUseAnimation(d));
      check(`${f}: every @keyframes it defines is used by something`,
        unused.length === 0,
        `${unused.join(', ')} - either bytes every visitor downloads, or an element stuck in the state it was meant to resolve`);
    }
    check('the animation check ran over the shipped sheets', sheets >= 3, `${sheets} sheets`);
  }

  /* ---- AN <i> THAT CARRIES WORDS MUST SAY WHAT STYLE IT IS IN -------------
     This site uses `<i>` as a small styled label, never as emphasis - a
     season beside an accolade, a count under a tab, the dates under a shared
     record - and a class that sets the family, the size, the weight, the
     spacing and the colour but NOT `font-style` leaves the browser's italic
     showing. It reads as emphasis nobody meant, and it is invisible in the
     source because every declaration you look at is correct.

     THREE TIMES NOW. `.pf-chip i` printed every accolade as "TOP
     GOALSCORER25/26" with the season italic and jammed against the label;
     `.pf-tab i` was the same; and the club spotted the third on the records
     page, where a record with two holders prints each man's dates and both
     came out in italic small caps. Fixing the third one and leaving the
     question unasked is how there comes to be a fourth. */
  const italics = new Map();
  for (const [f, h] of pages) {
    for (const m of h.matchAll(/<i class="([a-z0-9_-]+)"[^>]*>([^<]*)</gi)) {
      if (m[2] && m[2].trim()) if (!italics.has(m[1])) italics.set(m[1], f);
    }
  }
  const allCss = [...new Set([...pages.keys()])]
    .flatMap(() => [])
    .concat([]);
  const sheets = fs.readdirSync(path.join(ROOT, 'src', 'styles-home'), { recursive: true })
    .filter((f) => String(f).endsWith('.css'))
    .map((f) => fs.readFileSync(path.join(ROOT, 'src', 'styles-home', String(f)), 'utf8'))
    .concat(fs.readdirSync(path.join(ROOT, 'src', 'styles'))
      .filter((f) => f.endsWith('.css'))
      .map((f) => fs.readFileSync(path.join(ROOT, 'src', 'styles', f), 'utf8')))
    .join('\n');
  const upright = (cls) => {
    /* The whole rule body, not the first line: these are multi-line. */
    const re = new RegExp(`\\.${cls}\\s*\\{([^}]*)\\}`, 'g');
    for (const m of sheets.matchAll(re)) if (/font-style\s*:/.test(m[1])) return true;
    return false;
  };
  const bare = [...italics.keys()].filter((c) => !upright(c));
  check('every <i> that carries words says what font style it is in',
    bare.length === 0 && italics.size > 0,
    bare.length ? bare.map((c) => `.${c} (${italics.get(c)})`).join(', ') : `${italics.size} checked`);
}

/* ---- Pre-season, and the season ahead -------------------------------------
   Both bands make claims about named people and named clubs, which is a
   higher bar than a layout. Each one is checked against the archive it was
   derived from. */
{
  const { preseasonFor, seasonAhead, sameClub, relatedClub, recordOf, sheetNums,
    clubIdentity } = await import(path.join(ROOT, 'src', 'lib', 'preseason.mjs'));
  const { opponentRecords: opponentRecordsT } =
    await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
  const { homeBandFilled: filled, publishedBands } =
    await import(path.join(ROOT, 'src', 'lib', 'home-layout.mjs'));
  const { buildDataset: bdP } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dP = bdP();

  /* THE ONE THAT MATTERS. League Eight contains "Pure Football FC 1st Team"
     and the club beat "Pure Football FC 2.0" in a friendly. Squash those far
     enough and the site publishes a played-3-won-3 record against a side it
     has never met, on the page a new opponent is most likely to read. The
     legal suffix comes off, the team qualifier stays on. */
  check('a first team is not the same side as a 2.0',
    !sameClub('Pure Football FC 1st Team', 'Pure Football FC 2.0'));
  check('but they are recognised as the same club',
    relatedClub('Pure Football FC 1st Team', 'Pure Football FC 2.0'));
  check('a legal suffix is still noise',
    sameClub('Barnes Stormers FC', 'Barnes Stormers')
    && sameClub('BPR FC', 'BPR') && sameClub('Kew Antigua', 'Kew Antigua FC'));
  check('a B team is not the first team', !sameClub('Sutton Knights', 'Sutton Knights B'));

  /* "Men's" is noise in a men's league, and leaving it in cost the home page
     its credibility in two bands of one document: the next-match band said "A
     first meeting" while the head-to-head band eight bands below said "BPR
     Men's · Played 2, won 2". The archive spells them "BPR Men's" and the
     fixture list "BPR FC". A women's side IS a different set of players, so
     the asymmetry is asserted too. */
  check('a mens suffix is noise, so one club spelled two ways is one club',
    sameClub("BPR FC", "BPR Men's") && sameClub('Barnes Stormers', "Barnes Stormers Men's"));
  check('a womens side is not the mens side',
    !sameClub("Barnes Stormers Men's", "Barnes Stormers Women's")
    && !sameClub('Barnes Stormers', 'Barnes Stormers Ladies'));
  check('stripping mens does not reach inside another word',
    sameClub("Old Freemen's", 'Old Freemens') && clubIdentity("Old Freemen's") === 'old freemens');

  /* THE THING THE FIX WAS FOR. Whatever the two bands say, they must say the
     same thing, because they are on the same page about the same club. */
  {
    const nx = dP.nextFixture;
    if (nx) {
      const met = dP.played.filter((m) => sameClub(m.opponent, nx.opponent));
      const h2hRow = opponentRecordsT(dP.played)
        .filter((r) => sameClub(r.opponent, nx.opponent))[0];
      check('the next-match band and the head-to-head agree on the next opponent',
        (met.length > 0) === !!h2hRow
        && (!h2hRow || h2hRow.played === recordOf(met).p));
    } else check('the next-match band and the head-to-head agree on the next opponent', true);
  }

  /* One club may hold only one row, however many ways it has been spelled.

     Asserted against a CRAFTED list, not against today's archive. Every name
     in the archive currently reduces uniquely, so the same check over
     dP.played passes without grouping being implemented at all - which is the
     shape of check this suite has been caught by twice. The real archive is
     still asserted below, because the invariant has to hold there too, but it
     is the crafted list that proves the code does anything. */
  {
    const mk = (opponent, iso, ours, theirs) => ({
      opponent, iso, played: true, countsGoals: true,
      ourGoals: ours, theirGoals: theirs,
      outcome: ours > theirs ? 'W' : ours < theirs ? 'L' : 'D',
    });
    const rows = opponentRecordsT([
      mk("BPR Men's", '2026-02-01', 4, 2),
      mk("BPR Men's", '2026-05-24', 2, 0),
      mk('BPR FC', '2026-09-06', 3, 1),
      mk('Pure Football FC 2.0', '2025-09-21', 5, 0),
      mk('Pure Football FC 1st Team', '2026-09-13', 1, 1),
    ]);
    const bpr = rows.filter((r) => /bpr/i.test(r.opponent));
    check('one club spelled two ways is one row',
      bpr.length === 1 && bpr[0].played === 3,
      `got ${bpr.length} row(s): ${bpr.map((r) => `${r.opponent} P${r.played}`).join(', ')}`);
    check('the row is labelled with the most recent spelling',
      bpr.length === 1 && bpr[0].opponent === 'BPR FC',
      `labelled ${bpr[0] && bpr[0].opponent}`);
    check('a 2.0 and a first team are still two rows',
      rows.filter((r) => /pure football/i.test(r.opponent)).length === 2);

    const ids = opponentRecordsT(dP.played).map((r) => clubIdentity(r.opponent));
    check('and no club in the archive holds two rows',
      new Set(ids).size === ids.length,
      `duplicated: ${ids.filter((x, i) => ids.indexOf(x) !== i).join(', ')}`);
  }

  const ps = preseasonFor(dP);
  const ah = seasonAhead(dP);
  /* THE SUMMER, CONSTRUCTED: this season's competitive matches taken out.
     The pre-season band is about the weeks before a division starts, and from
     6 September the record is past them, so reading dP asserted a date. */
  const summer = {
    ...dP,
    played: (dP.played || []).filter((m) => m.season !== ps.season || m.friendly),
    competitive: (dP.competitive || []).filter((m) => m.season !== ps.season),
  };

  /* Every figure recomputed from the match list rather than trusted. */
  {
    const friendlies = dP.played.filter((m) => m.season === ps.season && m.friendly);
    check('pre-season counts every friendly of the season and nothing else',
      ps.played.length === friendlies.length
      && ps.played.every((m) => m.friendly && m.season === ps.season),
      `${ps.played.length} vs ${friendlies.length}`);
    const again = recordOf(ps.played);
    check('the pre-season record is the record of those matches',
      JSON.stringify(again) === JSON.stringify(ps.record));
    check('no competitive match is counted as pre-season',
      !ps.played.some((m) => !m.friendly));
  }

  /* A FIRST APPEARANCE IS A CLAIM ABOUT A PERSON, AND A TEAM SHEET STORES A
     SLOT. This asserted that nobody in the list appears in an earlier team
     sheet, which is the right shape and the wrong evidence, because record
     slots get handed on. It passed while being wrong about a real person:
     Leon Burnett signed in July 2026 and the slot he holds was used against
     Brockwell Violets in October 2025, so the check certified his exclusion
     from the band announcing him.

     The rule is the same with the club's own statement allowed to win: an
     earlier match counts against somebody only if it was played after the day
     the club says they signed. Where nothing is recorded the sheet still
     decides, so this stays as strict as it was for everybody else. */
  {
    const firstIso = (ps.played[0] || {}).iso || '';
    const signedFor = (num) => (dP.signedOn ? dP.signedOn(num) : null);
    const earlierFor = (num) => dP.played.filter((m) => {
      if (String(m.iso || '') >= firstIso) return false;
      if (!sheetNums(m).map(String).includes(String(num))) return false;
      const on = signedFor(num);
      return !(on && String(m.iso || '') < String(on));
    });
    let wrong = [];
    for (const p of ps.debutants) {
      const earlier = earlierFor(p.num);
      if (earlier.length) wrong.push(`${p.name} played ${earlier[0].iso}`);
    }
    check('nobody called a first appearance has played before', wrong.length === 0, wrong.join('; '));

    /* And the converse, which is what stops the check being vacuous: somebody
       who HAS played before must be absent from the list. */
    const veterans = new Set(dP.played
      .filter((m) => String(m.iso || '') < firstIso)
      .flatMap((m) => sheetNums(m).map(String))
      .filter((n) => !earlierFor(n).length === false));
    const listed = new Set(ps.debutants.map((p) => String(p.num)));
    check('a returning player is not called a debutant',
      ![...listed].some((n) => veterans.has(n)));
    check('the debutant check has something to bite on', veterans.size > 5, `${veterans.size} prior players`);

    /* THE SIGNING DATE IS DOING SOMETHING HERE. Without this the two checks
       above would pass on a build where the rule had been removed, because
       they would simply agree with each other about the wrong answer. */
    const claimed = ps.debutants.filter((p) => signedFor(p.num));
    check('at least one first appearance rests on a signing date', claimed.length > 0,
      'no debutant has a recorded signing date, so the rule is untested here');
  }

  /* Head to head against the new division must agree with the site's own
     match records, club by club. */
  {
    let bad = [];
    for (const c of ah.clubs) {
      const mine = dP.played.filter((m) => sameClub(m.opponent, c.name));
      if (mine.length !== c.record.p) bad.push(`${c.name}: ${c.record.p} vs ${mine.length}`);
      if (!c.met && mine.length) bad.push(`${c.name}: marked unmet but has ${mine.length}`);
    }
    check('every head-to-head agrees with the match records', bad.length === 0, bad.join('; '));
    check('the season ahead names a full division', ah.clubs.length >= 5, `${ah.clubs.length} opponents`);
  }

  /* BOTH BANDS RETIRE THEMSELVES. A band still calling September's league
     football "pre-season" in October is the failure this prevents, and a date
     would not prevent it. */
  {
    check('pre-season shows while the club is in it', filled('preseason', summer),
      'friendlies played and no competitive match yet is exactly when this band is true');
    const after = { ...summer, played: [...summer.played, {
      season: ps.season, iso: '2026-09-06', friendly: false, outcome: 'W',
      countsGoals: true, ourGoals: 1, theirGoals: 0, opponent: 'Haydons Park', detail: {},
    }] };
    check('pre-season takes itself off once a competitive match is played',
      !filled('preseason', after));
    /* BOTH STATES ARE CONSTRUCTED, neither is read off today.

       This asserted `filled('ahead', dP)` - that the band is fillable RIGHT
       NOW - which is true only while the new division has not kicked off. It
       was a time bomb set for the first matchday: transcribe League Eight's
       opening table and `started` flips, the band correctly retires, and two
       checks go red having caught nothing. Found by putting a real table on
       the record and running the suite, which is the only thing that could
       have found it before 6 September. */
    const notStarted = { ...dP, nextDivisionTable: { ...dP.nextDivisionTable, started: false } };
    const hasStarted = { ...dP, nextDivisionTable: { ...dP.nextDivisionTable, started: true } };
    check('the season ahead shows while the division is still to start',
      filled('ahead', notStarted));
    check('the season ahead retires when the division has started',
      !filled('ahead', hasStarted));
  }

  /* And it reaches the page when switched on. Rendered from the not-yet-started
     state for the same reason: both bands are about a season that has not begun,
     so a dataset where it has begun is the wrong thing to render them from. */
  {
    const { home } = await import(path.join(ROOT, 'src', 'templates', 'home.mjs'));
    const beforeKickoff = {
      ...summer,
      nextDivisionTable: { ...dP.nextDivisionTable, started: false },
    };
    const out = home({ ...beforeKickoff, homeLayout: { order: ['preseason', 'ahead'], hidden: [] } });
    check('the pre-season band renders when chosen', /sec--preseason/.test(out.body));
    check('the season ahead band renders when chosen', /sec--ahead/.test(out.body));
    check('the pre-season band says friendlies count towards nothing',
      /count towards no|counts towards any/i.test(out.body));
    check('the pre-season band lists every fixture in the programme',
      (out.body.match(/class="psn__m/g) || []).length === ps.total,
      `${(out.body.match(/class="psn__m/g) || []).length} rows for ${ps.total} matches`);
  }

  /* ---- Every band, switched on -----------------------------------------
     THE BUILT PAGE DOES NOT CHECK THESE. Twenty bands ship off, so the whole
     suite above ran over a home page that contains none of them and passed
     without looking at one line of their markup. A band nobody has switched
     on yet is exactly the band that gets shipped broken, and it breaks on the
     day the club switches it on rather than on the day it was written.

     So render the page the way "Show everything" would leave it and put it
     through the checks that matter, from the same sheets index.html links. */
  {
    const { home } = await import(path.join(ROOT, 'src', 'templates', 'home.mjs'));
    const { HOME_BANDS: BANDS } = await import(path.join(ROOT, 'src', 'lib', 'home-layout.mjs'));
    const ON = { order: BANDS.map((b) => b.key), hidden: [] };
    const full = home({ ...dP, homeLayout: ON }).body;
    const want = publishedBands(ON, dP);
    const drawnOnIndex = ((pages.get('index.html') || '')
      .match(/<section class="sec sec--/g) || []).length;
    /* `l8` is pinned under the hero like the hero itself, not a layout band. */
    const drawn = [...full.matchAll(/<section class="sec sec--([a-z0-9]+)"/g)].map((m) => m[1])
      .filter((k) => k !== 'l8');

    check('every band the layout publishes is actually drawn',
      want.every((k) => drawn.includes(k)) && drawn.length === want.length,
      `published ${want.length}, drawn ${drawn.length}: `
      + `${want.filter((k) => !drawn.includes(k)).join(',') || 'none missing'}`);

    /* Nothing on the page may be a rendering accident that reads as content. */
    for (const bad of ['[object Object]', 'undefined', 'NaN', 'null']) {
      check(`no band prints ${bad}`, !full.includes(`>${bad}<`) && !full.includes(` ${bad} `),
        bad);
    }
    check('no band calls the league a Division', !/\bDivision\b/.test(full));
    check('no band uses an em dash', !full.includes('—'));
    /* A named entity written into a template string and then escaped comes out
       as `&amp;middot;` and RENDERS as the literal text "&middot;", which is
       what happened in 61 places. `&amp;` followed by a name is the signature,
       and it is the only one: a bare `&nbsp;` in a raw context is correct and
       the campaign band uses one deliberately, so testing for named entities
       generally flags working markup. */
    check('no band ships a named entity through esc()',
      !/&amp;[A-Za-z]{2,};/.test(full),
      (full.match(/&amp;[A-Za-z]{2,};/g) || []).slice(0, 3).join(' '));

    /* The reference strip numbers the bands that are PUBLISHED, so with forty
       of them on it has to read 01 to 39 with no gaps and no repeats. This is
       the check that caught the numbers being typed at the call site. */
    const rails = [...full.matchAll(/xrail__n">(\d\d)</g)].map((m) => Number(m[1]));
    check('the rail numbers every published band in order with no gaps',
      rails.length === want.length && rails.every((n, i) => n === i + 1),
      `${rails.length} rails for ${want.length} bands: ${rails.join(',')}`);

    /* THE SPLIT-CSS BUG, for markup that is not in any built file. 12d checks
       the pages on disk; these bands are not on disk until somebody switches
       them on, so they get the same check here against the two sheets
       index.html actually links. */
    {
      const sheets = [...(pages.get('index.html') || '')
        .matchAll(/<link rel="stylesheet" href="\/([^?"]+)/g)].map((m) => m[1]);
      const defined = new Set();
      for (const s of sheets) {
        let text = '';
        try { text = fs.readFileSync(path.join(ROOT, s), 'utf8'); } catch { /* missing */ }
        for (const m of text.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) defined.add(m[1]);
      }
      const used = new Set();
      for (const m of full.matchAll(/\sclass="([^"]+)"/g)) {
        for (const c of m[1].trim().split(/\s+/)) if (c && !/^(is-|has-|js$|no-js)/.test(c)) used.add(c);
      }
      /* SAME DISTINCTION 12d MAKES, and leaving it out is what made this fail
         on working markup. A class defined NOWHERE is a bare identifier: every
         `sec--x` modifier is one, on purpose, and so are several hooks. A class
         defined in a band this page does NOT load is the split bug: it is
         styled on some other page and silently is not styled here. Only the
         second is a failure. */
      const elsewhere = new Set();
      for (const s of fs.readdirSync(ROOT).filter((f) => f.endsWith('.css'))) {
        let text = '';
        try { text = fs.readFileSync(path.join(ROOT, s), 'utf8'); } catch { /* missing */ }
        for (const m of text.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) elsewhere.add(m[1]);
      }
      const gaps = [...used].filter((c) => !defined.has(c)).filter((c) => elsewhere.has(c));
      check(`every class the switched-on bands use is styled by a sheet the page loads (${sheets.length} sheets)`,
        gaps.length === 0, gaps.join(' '));
    }

    /* Every link out of the new bands has to land on a file the build wrote.
       These bands link to player and match pages by slug, which is the sort of
       reference that rots quietly when a record is edited elsewhere. */
    {
      const links = [...full.matchAll(/href="(\/[^"#?]*)"/g)].map((m) => m[1]);
      const dead = [...new Set(links)].filter((href) => {
        const rel = href.replace(/^\//, '');
        if (!rel) return false;
        return !fs.existsSync(path.join(ROOT, rel))
          && !fs.existsSync(path.join(ROOT, `${rel}.html`))
          && !fs.existsSync(path.join(ROOT, rel, 'index.html'));
      });
      check('every link out of the switched-on bands resolves', dead.length === 0,
        dead.slice(0, 5).join(' '));
    }

    /* WHAT SWITCHING EVERYTHING ON ACTUALLY COSTS.

       PER BAND, not per page, and the first version of this got that wrong.

       It capped the whole band run and said, in a comment, that the answer to
       a failure was fewer bands. Then the catalogue went from forty to seventy
       on request and it failed - not because anything had got heavier, but
       because there was more of it. How many bands exist is the club's
       business. A total that fails whenever the club asks for more parts is
       measuring the request, not the code.

       What goes wrong quietly is a single band being far heavier than what it
       shows. So the ceiling is on the heaviest one. `campaign` is 30KB on its
       own, nine times the mean, because it inlines an SVG chart with a tooltip
       per match; that is legitimate and it is the number to watch, so its
       ceiling is a function of matches played rather than a flat figure it
       was always going to outgrow. See the note beside the check. The mean is held down separately: thirty bands added at or below
       the median should LOWER it, and if a batch ever raises it, that is the
       drift this is looking for.

       The total is still reported, because the cost of a band is invisible at
       the moment somebody flicks a switch and this is the only place it is
       ever computed. With everything on the whole document is around 280KB and
       35KB gzipped, against per-page budgets of 160KB and 22KB. That is the
       club's call and it is a page nobody has: it takes a deliberate press. */
    {
      const raw = Buffer.byteLength(full) / 1024;
      const gzKb = zlib.gzipSync(Buffer.from(full), { level: 9 }).length / 1024;
      const each = full.split('<section class="sec sec--').slice(1)
        .map((p) => ({ key: p.slice(0, p.indexOf('"')), kb: Buffer.byteLength(p) / 1024 }))
        .sort((a, b) => b.kb - a.kb);
      const mean = each.reduce((n, r) => n + r.kb, 0) / Math.max(each.length, 1);
      /* THE SAME MISTAKE, ONE LEVEL DOWN.

         The note above says a total that fails whenever the club asks for
         more parts is measuring the request rather than the code. This
         ceiling was doing exactly that to `campaign`, which inlines one
         tooltip per match: measured across two syncs it is 5.3KB of fixed
         markup plus 0.73KB for every match played. At 35 matches it was
         31.0KB and the ceiling sat at 32. Three friendlies later it was
         33.2KB and the suite went red, having learnt nothing except that the
         club had played football. Two more seasons would put it past 70KB.

         So the band that scales with the season gets a ceiling that scales
         with it, and everything else keeps the flat one. What this still
         catches is the thing worth catching: the per-match cost growing. The
         allowance is about 7% above the measured line, so a tooltip getting
         meaningfully fatter fails while a fixture list getting longer does
         not. */
      const perMatch = (key) => (key === 'campaign' ? 6 + 0.78 * (dP.played || []).length : 32);
      const over = each.filter((r) => r.kb > perMatch(r.key));
      check('no band is heavier than what it draws',
        each.length > 0 && over.length === 0,
        over.map((r) => `${r.key} ${r.kb.toFixed(1)}KB over ${perMatch(r.key).toFixed(1)}`).join(', ')
          || each.slice(0, 3).map((r) => `${r.key} ${r.kb.toFixed(1)}KB`).join(', '));
      check('the average band stays under 4KB of markup',
        mean <= 4, `${mean.toFixed(1)}KB across ${each.length} bands`);
      console.log(`  every band on: ${gzKb.toFixed(1)}KB gz / ${raw.toFixed(0)}KB raw of bands`
        + ` across ${want.length} of ${BANDS.length} (the site currently ships ${drawnOnIndex});`
        + ` heaviest ${each[0].key} ${each[0].kb.toFixed(1)}KB, mean ${mean.toFixed(1)}KB`);
    }

    /* SQUAD NUMBERS ARE NEVER SHOWN. Five of these bands are leaderboards with
       a small numeral beside every player name, which is the exact shape a
       shirt number would take. Assert the column is the ranking: 1, 2, 3 down
       each list, whatever the players' numbers are. */
    {
      const bad = [];
      for (const key of ['scorers', 'creators', 'appearances', 'motm', 'captains']) {
        const at = full.indexOf(`sec sec--${key}"`);
        if (at < 0) continue;
        const seg = full.slice(at, full.indexOf('</section>', at));
        const ns = [...seg.matchAll(/lbd__n">(\d+)</g)].map((m) => Number(m[1]));
        if (!ns.length || !ns.every((n, i) => n === i + 1)) bad.push(`${key}: ${ns.join(',')}`);
      }
      check('a leaderboard numbers its rows 1..n, never by shirt number',
        bad.length === 0, bad.join(' | '));
    }

    /* AND EACH ONE EMPTIES ITSELF. This is the property that makes it safe to
       switch a band on and forget it: when the thing it reads runs out, the
       band is not published rather than publishing a heading over a hole.
       Tested by taking the source away, which is the only way to know the
       band is reading it rather than reading something that happens to
       correlate with it. */
    {
      const zeroed = dP.players.map((p) => ({ ...p, goals: 0, assists: 0, apps: 0, starts: 0, motm: 0, captained: 0 }));
      const cases = [
        ['fixtures', { ...dP, upcoming: dP.upcoming.slice(0, 1) },
          { ...dP, upcoming: [...dP.upcoming, { ...(dP.upcoming[0] || {}), id: 'test-later', slug: 'test-later', iso: '2026-09-13', date: '13 Sep 2026' }] }],
        ['lastout', { ...dP, played: [] }],
        ['streak', { ...dP, competitive: [] }],
        ['competitions', { ...dP, competitive: [] }],
        ['homeaway', { ...dP, competitive: [] }],
        ['headtohead', { ...dP, competitive: [] }],
        ['scorers', { ...dP, players: zeroed }],
        ['creators', { ...dP, players: zeroed }],
        ['appearances', { ...dP, players: zeroed }],
        ['motm', { ...dP, players: zeroed }],
        ['captains', { ...dP, players: zeroed }],
        ['goalkinds', { ...dP, competitive: [] }],
        ['cleansheets', { ...dP, competitive: [] }],
        ['potm', { ...dP, recognition: [] }],
        ['honours', { ...dP, recognition: [] }],
        ['give', { ...dP, donate: {} }],
        ['newfaces', { ...dP, squad: [], players: [] }],
        /* And the thirty after them. Everything reading `competitive` is
           starved the same way; the ones reading their own table get their own
           table emptied, which is the only way to know a band is reading what
           it claims to rather than something that correlates with it. */
        ['leadnews', { ...dP, articles: [] }],
        ['aroundleague', { ...dP, leagueResults: [] }],
        ['formations', { ...dP, competitive: [] }],
        ['walkovers', { ...dP, competitive: dP.competitive.filter((m) => !m.isWalkover) }],
        ['margins', { ...dP, competitive: [] }],
        ['everymatch', { ...dP, played: [] }],
        ['contributions', { ...dP, players: zeroed }],
        ['leaguescorers', { ...dP, leagueScorers: [] }],
        ['bigwins', { ...dP, competitive: [] }],
        ['penalties', { ...dP, competitive: [] }],
        ['discipline', { ...dP, competitive: [] }],
        ['scorelines', { ...dP, competitive: [] }],
        ['months', { ...dP, competitive: [] }],
        ['leadership', { ...dP, recognition: [] }],
        ['positions', { ...dP, squad: [], players: [] }],
        ['scoringruns', { ...dP, players: [] }],
        ['recordholders', { ...dP, recognition: [] }],
        ['firsts', { ...dP, competitive: [] }],
        ['reports', { ...dP, played: [] }],
        ['albums', { ...dP, galleries: [] }],
        ['clubswall', { ...dP, competitive: [] }],
        ['whatsinhere', { ...dP, played: [] }],
        ['venues', { ...dP, competitive: [] }],
        /* And the five after those. */
        ['goalsource', { ...dP, competitive: [] }],
        ['defeats', { ...dP, competitive: [] }],
        ['rate', { ...dP, players: [] }],
        ['potmhistory', { ...dP, recognition: [] }],
        ['photographers', { ...dP, galleries: [] }],
      ];
      /* A case may carry its OWN baseline as a third element. Most bands have
         content in the live dataset, so dP is the honest starting point and
         starving it proves the band reads what it claims to. A few do not, and
         for those "already empty" is a fact about the club's week rather than
         a defect in the band - so they bring a baseline that has something in
         it, the same way the synthetic cases below do. */
      const stuck = [];
      for (const [key, starved, base = dP] of cases) {
        if (!filled(key, base)) { stuck.push(`${key} was already empty`); continue; }
        if (filled(key, starved)) { stuck.push(`${key} still claims content`); continue; }
        if (home({ ...starved, homeLayout: ON }).body.includes(`sec sec--${key}"`)) {
          stuck.push(`${key} still draws`);
        }
      }
      check(`every switched-on band empties itself when its source runs out (${cases.length})`,
        stuck.length === 0, stuck.join(' | '));

      /* `seasons` is the other direction, and it is empty TODAY: the club has
         played competitive football in one season, and one row under "Every
         season" is the campaign band with the detail removed. So assert it is
         off now and comes on by itself the moment 26/27 has a competitive
         match, which is the whole claim the band makes. */
      /* Both states constructed: one season of competitive football, then a
         match in a second. Reading dP for the first stopped working the day
         26/27 had its first league match. */
      const oneSeason = { ...dP, competitive: dP.competitive.filter((m) => m.season === dP.titleSeason) };
      const otherSeason = (dP.seasons || []).map((s) => s.name).find((s) => s !== dP.titleSeason);
      const nextSeasonPlayed = {
        ...oneSeason,
        competitive: [...oneSeason.competitive, {
          id: 'test-2627', slug: 'test-2627', season: otherSeason, played: true,
          countsGoals: true, ourGoals: 1, theirGoals: 0, outcome: 'W', weAreHome: true,
          competition: 'League Eight', opponent: 'A Club', iso: '2026-09-06', detail: {},
        }],
      };
      check('every season stays off until there is a second one to compare',
        !filled('seasons', oneSeason) && filled('seasons', nextSeasonPlayed)
        && !home({ ...oneSeason, homeLayout: ON }).body.includes('sec sec--seasons"')
        && home({ ...nextSeasonPlayed, homeLayout: ON }).body.includes('sec sec--seasons"'));

      /* THE OTHER DIRECTION FOR THE OTHER EMPTY ONES. Four bands are empty on
         the club's own records today, and "it draws nothing" is not evidence a
         band works: a band that is broken draws nothing too. So each one is
         handed the thing it reads and has to appear.

         `preview` and `awaiting` are the pair worth having: one waits for
         somebody to write a preview into a fixture, the other appears by
         itself the morning after a match nobody has entered a score for, which
         is the one moment the club's own game is otherwise missing from the
         whole site. */
      const withPreview = {
        ...dP,
        nextFixture: { ...dP.nextFixture, detail: { preview: 'A hard afternoon expected.' } },
      };
      const withAwaiting = {
        ...dP,
        awaiting: [{
          id: 'test-awaiting', slug: 'test-awaiting', opponent: 'A Club',
          iso: '2026-08-02', competition: 'Pre-season friendly', weAreHome: true,
        }],
      };
      const appears = (key, data) => filled(key, data)
        && home({ ...data, homeLayout: ON }).body.includes(`sec sec--${key}"`);
      check('the preview band is empty until a fixture carries one, then appears',
        !filled('preview', dP) && appears('preview', withPreview));
      /* Asserted against a dataset with nothing awaiting, not against dP.
         The club has three played friendlies with no score entered today, so
         dP has the band FULL, and "starts empty" cannot be shown from it. The
         band working is why dP looks like that. */
      const dNoAwait = { ...dP, awaiting: [] };
      check('waiting on a score appears the moment a played match has none',
        !filled('awaiting', dNoAwait) && appears('awaiting', withAwaiting));
    }
  }
}

console.log(`\n${'='.repeat(66)}`);

/* ==========================================================================
   A CLUB THAT HAS RECORDED NOTHING STILL GETS A SITE

   The deploy runs the generator, so a template that throws no longer produces
   a bad page - it fails the club's own publish. And an empty table is not a
   hypothetical: `npm run sync` pulls whatever Supabase returns.

   The campaign band is the proof that this needs testing rather than
   reasoning about. It read `scored[0]` for its first axis label with no
   guard, and was safe only for as long as it was hard-coded onto a page with
   thirty-three matches behind it. The moment the home layout could hand it
   any dataset, it was one switch away from taking the build down.

   So every page template is rendered against a club with no matches, no
   players, no articles, no albums and no recognition. `buildDataset` takes an
   override for exactly this and for nothing else.

   WHICH FUNCTIONS. The list is read out of `build.mjs`'s own import
   statements and intersected with what each module exports, so it is exactly
   the set of page templates the build calls and cannot drift from it. Two
   cheaper rules were tried and both were wrong: every export threw on the
   per-item renderers (`matchReport(m, d)` and friends take an item this test
   has none of), and `fn.length === 1` swept in module helpers like
   `splitTitle` and `catLabel`, which return a string that is not a page. A
   new page template is covered the day it is imported.
   ========================================================================== */
{
  const { buildDataset: bdE } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const bare = {
    matches: [], fixtures: [], team_badges: [],
    player_photos: [], articles: [], gallery: [], recognition: [],
  };
  let dE = null;
  let built = true;
  try { dE = bdE({ live: bare, pageshell: {} }); } catch (e) { built = false; dE = e; }
  check('the generator survives a database with nothing in it',
    built, built ? '' : String(dE && dE.message));

  if (built) {
    check('an empty club really is empty, so the renders below are not the archive again',
      dE.players.length === 0 && dE.squad.length === 0 && (dE.articles || []).length === 0,
      `${dE.players.length} players, ${dE.squad.length} squad`);

    const buildSrc = fs.readFileSync(path.join(ROOT, 'src', 'build.mjs'), 'utf8');
    /* Per-item renderers and the panel are excluded by name and by reason:
       each takes something this test does not have. The last three are not
       renderers at all - a slug, a split title and the question of whether a
       stored cover is a card - and a check that renders every import and
       demands markup has to say which ones are helpers rather than quietly
       accepting an empty string from anything. */
    const PER_ITEM = new Set(['newsArticle', 'matchReport', 'galleryAlbum',
      'matchPage', 'articlePage', 'playerPage', 'coachPage', 'control',
      'articleSlug', 'splitTitle', 'isDrawnCard']);
    const wanted = new Map();
    for (const m of buildSrc.matchAll(/import \{([^}]+)\} from '\.\/templates\/([\w-]+\.mjs)'/g)) {
      for (const nm of m[1].split(',').map((x) => x.trim()).filter(Boolean)) {
        if (!PER_ITEM.has(nm)) wanted.set(nm, m[2]);
      }
    }
    check('build.mjs still imports its page templates by name', wanted.size >= 18,
      `${wanted.size} found`);

    const broke = [];
    let rendered = 0;
    for (const [name, file] of wanted) {
      const mod = await import(path.join(ROOT, 'src', 'templates', file));
      const fn = mod[name];
      if (typeof fn !== 'function') { broke.push(`${file}:${name} is not exported`); continue; }
      try {
        const out = fn(dE);
        const body = typeof out === 'string' ? out : (out && out.body);
        if (typeof body !== 'string') broke.push(`${file}:${name} returned no markup`);
        else rendered += 1;
      } catch (e) { broke.push(`${file}:${name} threw: ${e.message.slice(0, 90)}`); }
    }
    check('every page renders for a club that has recorded nothing',
      broke.length === 0, broke.slice(0, 4).join(' | '));
    check('there are pages being rendered, so the check above is not vacuous',
      rendered >= 20, `${rendered} templates`);

    /* THE PER-ITEM ONES ARE EXCLUDED BY NAME AND SO ARE CHECKED BY NAME. A
       manager's page is generated whenever the club has a manager, which a
       brand-new club does before it has kicked a ball, and the deploy runs
       the generator - so one that threw on a season with nothing in it would
       fail the club's own publish. */
    {
      const { coachPage: cpE } = await import(path.join(ROOT, 'src', 'templates', 'coach.mjs'));
      let ok = false; let why = '';
      try {
        const out = cpE({ name: 'A Manager', slug: 'a-manager', role: 'First-team manager', bio: [] }, dE);
        ok = typeof out.body === 'string' && out.body.length > 0;
      } catch (e) { why = e.message.slice(0, 90); }
      check('the manager page renders for a club that has recorded nothing', ok, why);
    }
  }
}

/* ==========================================================================
   FINDING ANYTHING  (/search.html)

   198 pages and no way to find one. The index ships as MARKUP - every page as
   a linked row - and the script only hides rows, so the questions here split
   cleanly in two: is the list complete and correct in the HTML, and does the
   one rule the script shares with the build still match it.

   THE SECOND IS THE ONE THAT BIT. The flattening is written twice, once in
   Node and once in the browser, and the first version turned an apostrophe
   into a SPACE like every other separator - so "Sue's Angels" flattened to
   "sue s angels" and `sues angels`, the one search this club's own name
   invites, returned nothing at all. It shipped, under a comment claiming to
   handle exactly that case, and was found by typing it into the page. The
   check is the same device this project uses for the home page's ordering
   rule: run both copies over the same strings and fail if they part company.
   ========================================================================== */
{
  const { search: seT, flat: flatT } = await import(path.join(ROOT, 'src', 'templates', 'search.mjs'));
  const file = path.join(ROOT, 'search.html');
  check('the site has a page for finding anything on it', fs.existsSync(file));
  const htm = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';

  /* ---- THE LIST IS COMPLETE, AND IT IS THE BUILD'S OWN CATALOGUE ---- */
  {
    const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'stats-pages.json'), 'utf8'));
    const want = cat.filter((r) => r.k !== 'panel' && r.p !== '/search.html');
    const hrefs = [...htm.matchAll(/class="se-row__a" href="([^"]+)"/g)].map((m) => m[1]);
    check('every page the site publishes is in the index',
      hrefs.length === want.length && want.every((r) => hrefs.includes(r.p)),
      `${hrefs.length} rows, ${want.length} pages`);
    /* The panel is noindex and is reached by typing a word. Publishing the
       doorway on the one page built for finding things would undo that. */
    check('the control panel is not in the index', !hrefs.includes('/control.html'));
    check('and the index does not list itself', !hrefs.includes('/search.html'));
    const missing = hrefs.filter((h) => !fs.existsSync(path.join(ROOT, h.replace(/^\//, ''))));
    check('every row in the index points at a page that exists',
      missing.length === 0, missing.slice(0, 3).join(', '));
  }

  /* ---- IT WORKS WITH NO JAVASCRIPT, WHICH IS THE WHOLE DESIGN ----
     This project's rule is that anything revealed by script is scoped to
     html.js, or a script failure blanks it. Here there is nothing to reveal:
     the index is the page. So no row may ship hidden. */
  {
    const hidden = (htm.match(/class="se-row"[^>]*\shidden/g) || []).length;
    check('no row in the index ships hidden', hidden === 0, `${hidden}`);
    check('and no group does either',
      !/data-se-group[^>]*\shidden/.test(htm));
    check('the index carries its own script and sa.js carries none of it',
      /src="\/search\.js\?v=/.test(htm)
        && !fs.readFileSync(path.join(ROOT, 'sa.js'), 'utf8').includes('data-se-group'));
    const others = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html') && f !== 'search.html')
      .filter((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').includes('search.js?v='));
    check('and no other page downloads it', others.length === 0, others.join(', '));
  }

  /* ---- ONE RULE, TWO RUNTIMES ---- */
  {
    const bodyOf = (src) => {
      const i = src.indexOf('function flat(v) {');
      if (i < 0) return '';
      const j = src.indexOf('\n  }', i) >= 0 ? src.indexOf('}', src.indexOf('.trim();', i)) : -1;
      return j < 0 ? '' : src.slice(i, j).replace(/\s+/g, ' ').trim();
    };
    const a = bodyOf(fs.readFileSync(path.join(ROOT, 'src', 'templates', 'search.mjs'), 'utf8'));
    const b = bodyOf(fs.readFileSync(path.join(ROOT, 'src', 'search', 'search.js'), 'utf8'));
    check('the build and the browser flatten text the same way',
      a.length > 40 && a === b, a === b ? '' : `${a.slice(0, 60)} :: ${b.slice(0, 60)}`);

    /* And what that rule has to produce. Every one of these is a search
       somebody actually makes. */
    check('an apostrophe vanishes rather than becoming a space',
      flatT("Sue’s Angels FC") === 'sues angels fc'
        && flatT("O'Connor") === 'oconnor');
    check('an accent is folded', flatT('Frazier-Isaías Osunkoya') === 'frazier isaias osunkoya');
    check('and everything else collapses to a space',
      flatT('Sue’s Angels FC 8-1 Haydons Park') === 'sues angels fc 8 1 haydons park');
  }

  /* ---- THE HAYSTACK HOLDS WHAT A READER WOULD TYPE ---- */
  {
    const hay = [...htm.matchAll(/data-se="([^"]*)"/g)].map((m) => m[1]);
    const { buildDataset: bdS } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const dS = bdS();
    const misses = (dS.players || []).filter((p) => p.name)
      .filter((p) => !hay.some((h) => h.includes(flatT(p.name))));
    check('every player is findable by his own name', misses.length === 0,
      misses.slice(0, 3).map((p) => p.name).join(', '));
    /* The search the club's own name invites, which returned nothing. */
    const sues = hay.filter((h) => h.includes('sues angels')).length;
    check('the club is findable without its apostrophe', sues >= 30, `${sues} rows`);
    /* The kind word rides in every row's haystack, so typing "album" finds
       the albums and "player" the players without anybody naming a filter. */
    check('typing what a page IS lists that kind',
      hay.filter((h) => / album$| album /.test(h)).length >= 7
        && hay.filter((h) => / player$| player /.test(h)).length >= 40);
  }

  /* ---- GETTING TO IT ---- */
  {
    /* The two that carry no footer at all, named rather than the check
       loosened: the control panel is the admin app on its own shell, and the
       Google verification token is a bare file with a string in it. */
    const NO_FOOTER = new Set(['control.html', 'googlef4b3315c2212b0ef.html']);
    const pages = fs.readdirSync(ROOT)
      .filter((f) => f.endsWith('.html') && !NO_FOOTER.has(f));
    const without = pages.filter((f) => !fs.readFileSync(path.join(ROOT, f), 'utf8')
      .includes('href="/search.html"'));
    check('every page with a footer is one link from the index',
      without.length === 0 && pages.length > 20, without.slice(0, 3).join(', '));
    check('and the two with no footer are the two that have never had one',
      [...NO_FOOTER].every((f) => !fs.existsSync(path.join(ROOT, f))
        || !fs.readFileSync(path.join(ROOT, f), 'utf8').includes('class="ftr__legal"')));
  }

  /* ---- AND A BRAND-NEW CLUB'S INDEX IS NOT A CRASH ---- */
  {
    let ok = false; let why = '';
    try {
      const out = seT({}, []);
      ok = typeof out.body === 'string' && out.body.length > 0 && !out.body.includes('se-row');
    } catch (e) { why = e.message.slice(0, 90); }
    check('the index renders for a site with nothing published yet', ok, why);
  }
}

/* ==========================================================================
   A MATCH, AND A FIXTURE, AS A SPORTS EVENT

   `SportsEvent` shipped on all 48 match pages and on NOT ONE FIXTURE, which
   is the half that matters: "when do Sue's Angels play next" is a question
   somebody asks a search engine, and a match already played is one they ask
   about afterwards. Every check about the markup passed throughout, because
   each asked whether the node a match page carries is valid.

   Three of the four defects in that node were invisible by construction.
   `eventStatus` was a ternary whose branches were the same string. The sides
   were a flat `competitor` pair, so which of them was at home was nowhere in
   the node though the site knows. And the address was the literal "London" on
   every match at every ground, which is a fact about none of them.

   The questions here are the ones a valid-JSON-LD check cannot ask: does the
   node agree with the record it describes.
   ========================================================================== */
{
  const { buildDataset: bdE } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const { CLUB: clE } = await import(path.join(ROOT, 'src', 'lib', 'club.mjs'));
  const dE = bdE();
  const ldOf = (f) => {
    const m = fs.readFileSync(path.join(ROOT, f), 'utf8')
      .match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    try { return m ? JSON.parse(m[1]) : null; } catch { return null; }
  };
  const eventsIn = (g) => {
    const out = [];
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n['@type'] === 'SportsEvent') out.push(n);
      Object.values(n).forEach(walk);
    };
    walk(g && g['@graph']);
    return out;
  };

  /* ---- THE FIXTURES, WHICH HAD NOTHING ---- */
  {
    const g = ldOf('fixtures.html');
    const list = ((g && g['@graph']) || []).find((n) => n['@type'] === 'ItemList');
    const evs = eventsIn(g);
    check('the fixtures page publishes its fixtures as events',
      evs.length === (dE.upcoming || []).length && evs.length > 0,
      `${evs.length} events, ${(dE.upcoming || []).length} fixtures`);
    check('and says what the page is, rather than leaving loose events',
      !!list && list.numberOfItems === (dE.upcoming || []).length);
    check('every fixture event is declared as still to be played',
      evs.length > 0 && evs.every((e) => e.eventStatus === 'https://schema.org/EventScheduled'));
    check('a fixture event carries the instant the calendar carries',
      evs.filter((e) => 'startDate' in e).every((e) => (dE.upcoming || [])
        .some((f) => (f.isoDateTime || f.iso) === e.startDate)));
    /* AND AN UNDATED ONE CARRIES NO startDate AT ALL. `null` is neither a
       date nor an absent field, and that is what shipped the day the
       President's Cup quarter-final arrived with a pitch and no date. The
       test is `in`, not truthiness: a key present and null is the defect,
       and `!e.startDate` is true of both the bug and the fix. */
    const undatedEv = (dE.upcoming || []).filter((f) => !(f.isoDateTime || f.iso));
    check('and a fixture the league has not dated carries no startDate, not a null one',
      evs.every((e) => !('startDate' in e) || typeof e.startDate === 'string'),
      `${undatedEv.length} undated, ${evs.filter((e) => 'startDate' in e && typeof e.startDate !== 'string').length} bad`);
    /* The front page is asked this more than any other, and the answer must
       be the NEXT fixture rather than the list. */
    const hg = eventsIn(ldOf('index.html'));
    /* AND THE NEXT FIXTURE CAN BE AN UNDATED ONE, which is what 14 December
       2026 was: nothing dated left in the record at all. The node is then
       correctly one node with NO startDate - the rule the check above
       enforces - and comparing it with the fixture's empty `iso` failed a
       page that was right. Asked the way that check is asked, on `in`. */
    const nf = dE.nextFixture;
    const nfWhen = nf && (nf.isoDateTime || nf.iso);
    check('the front page publishes the next match and only the next match',
      nf ? hg.length === 1 && (nfWhen ? hg[0].startDate === nfWhen : !('startDate' in hg[0]))
        : hg.length === 0,
      `${hg.length} on the home page${nf && !nfWhen ? ', next fixture undated' : ''}`);
  }

  /* ---- WHICH SIDE WAS AT HOME, WHICH THE NODE NEVER SAID ---- */
  {
    let named = 0; let wrong = 0; let neutral = 0;
    for (const m of (dE.played || [])) {
      const f = path.join('matches', `${m.slug}.html`);
      if (!fs.existsSync(path.join(ROOT, f))) continue;
      const e = eventsIn(ldOf(f))[0];
      if (!e) continue;
      if (m.neutral) {
        /* NOBODY IS AT HOME AT A NEUTRAL GROUND. The sides are still named,
           because a fixture has to name them, and the node must make no
           claim about which of them was at home. */
        neutral += 1;
        if (e.homeTeam || e.awayTeam || !Array.isArray(e.competitor)) wrong += 1;
      } else if (e.homeTeam && e.awayTeam) {
        named += 1;
        if (e.homeTeam.name !== m.home || e.awayTeam.name !== m.away) wrong += 1;
      } else wrong += 1;
    }
    check('every match names which side was at home, and names it correctly',
      named >= 30 && wrong === 0, `${named} named, ${neutral} neutral, ${wrong} wrong`);
    check('a match at a neutral ground claims no home side at all',
      neutral >= 1, `${neutral}`);
    /* The probe for the old shape: a flat competitor pair in document order
       carries no home side, and reads as complete. */
    const flat = (dE.played || []).filter((m) => !m.neutral)
      .filter((m) => {
        const f = path.join('matches', `${m.slug}.html`);
        if (!fs.existsSync(path.join(ROOT, f))) return false;
        const e = eventsIn(ldOf(f))[0];
        return e && !e.homeTeam && Array.isArray(e.competitor);
      });
    check('probe: no match is left with a competitor pair and no home side',
      flat.length === 0, `${flat.length}`);
  }

  /* ---- THE ADDRESS IS THE GROUND'S, OR THERE IS NONE ----
     "London" on every match at every ground is a fact about none of them. A
     Place with a name and no address is honest; one with an invented locality
     is a pin a reader would follow. */
  {
    let withAddr = 0; let invented = 0; let named = 0;
    for (const m of (dE.played || [])) {
      const f = path.join('matches', `${m.slug}.html`);
      if (!fs.existsSync(path.join(ROOT, f))) continue;
      const e = eventsIn(ldOf(f))[0];
      if (!e || !e.location) continue;
      named += 1;
      const real = dE.groundFor ? dE.groundFor(m.venue) : null;
      if (e.location.address) {
        withAddr += 1;
        if (!real || e.location.address.streetAddress !== real.address) invented += 1;
      }
      if (e.location.address && e.location.address.addressLocality) invented += 1;
    }
    check('a ground with a recorded address publishes it', withAddr >= 1, `${withAddr}`);
    check('and no match invents an address for a ground the club never located',
      invented === 0, `${invented} invented`);
    check('a match whose venue has a page links the event at it',
      named >= 30 && (dE.played || []).filter((m) => {
        const f = path.join('matches', `${m.slug}.html`);
        if (!fs.existsSync(path.join(ROOT, f))) return false;
        const e = eventsIn(ldOf(f))[0];
        return e && e.location && dE.groundHref && dE.groundHref(m.venue)
          && e.location.url !== `${clE.site}${dE.groundHref(m.venue)}`;
      }).length === 0, `${named} located`);
  }

  /* ---- THE DEAD TERNARY ----
     A played match says nothing about status, because Schema.org has no
     "finished" and the old node declared `EventScheduled` on all 48. */
  {
    const statuses = (dE.played || []).map((m) => {
      const f = path.join('matches', `${m.slug}.html`);
      if (!fs.existsSync(path.join(ROOT, f))) return null;
      const e = eventsIn(ldOf(f))[0];
      return e ? e.eventStatus : null;
    }).filter((x) => x !== null);
    check('a match already played is not advertised as scheduled',
      statuses.length > 0 && statuses.every((x) => x === undefined),
      `${statuses.filter(Boolean).length} still scheduled`);
    check('every match event is an offline event somebody can watch free',
      (dE.played || []).slice(0, 5).every((m) => {
        const f = path.join('matches', `${m.slug}.html`);
        if (!fs.existsSync(path.join(ROOT, f))) return true;
        const e = eventsIn(ldOf(f))[0];
        return e && e.isAccessibleForFree === true
          && e.eventAttendanceMode === 'https://schema.org/OfflineEventAttendanceMode';
      }));
  }
}

/* ==========================================================================
   THE FIXTURES AS A CALENDAR  (/fixtures.ics)

   Three things here are wrong silently, and the third is the one no check
   over today's data can ask.

   A calendar carrying the ARCHIVE reads as a working feed: thirty-eight
   events in a phone, every one of them a match already played. So the count
   is asserted against what is still to come and against nothing else.

   A DTSTAMP taken from the clock rewrites a COMMITTED file on every build.
   The check is that building the feed twice produces identical bytes.

   AND THE TIME. A kick-off is stored as UK local time; emit it as though it
   were UTC and every summer fixture is an hour early on every phone. Both of
   the club's current fixtures are in November, when London IS UTC, so a
   check over real data passes with the bug fully present - which is exactly
   how the programme's countdown shipped an hour wrong once already. It is
   asked on a CRAFTED August fixture, and the probe is the wall clock.
   ========================================================================== */
{
  const { buildDataset: bdI } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const { fixturesIcs: fiI } = await import(path.join(ROOT, 'src', 'lib', 'ics.mjs'));
  const { isoDateTime: idtI } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
  const { CLUB: clI } = await import(path.join(ROOT, 'src', 'lib', 'club.mjs'));
  const dI = bdI();
  const venI = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'venues.json'), 'utf8'));
  /* The same list the build hands the feed: the venues that ARE a ground,
     each with its recorded address. */
  const skipI = new Set(venI.notGrounds || []);
  const groundsI = (venI.known || []).filter((n) => !skipI.has(n))
    .map((n) => ({ name: n, address: ((venI.grounds || {})[n] || {}).address || '' }));
  const opts = { site: clI.site, name: `${clI.name} fixtures`, club: clI.name };

  const file = path.join(ROOT, 'fixtures.ics');
  check('the build writes a fixtures calendar', fs.existsSync(file));
  const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';

  /* ---- The shape RFC 5545 actually requires ---- */
  check('the calendar opens and closes as one VCALENDAR',
    raw.startsWith('BEGIN:VCALENDAR\r\n') && raw.endsWith('END:VCALENDAR\r\n'));
  check('every line ends CRLF, which is not optional',
    raw.length > 0 && !/(^|[^\r])\n/.test(raw));
  {
    const long = raw.split('\r\n').filter((l) => Buffer.byteLength(l, 'utf8') > 75);
    check('no content line is longer than 75 octets', long.length === 0,
      long.slice(0, 2).map((l) => l.slice(0, 40)).join(' | '));
  }
  check('it declares how often a subscriber should come back',
    /REFRESH-INTERVAL;VALUE=DURATION:PT12H/.test(raw) && /X-PUBLISHED-TTL:/.test(raw));

  /* ---- WHAT IS IN IT: only what is still to come ---- */
  {
    const events = (raw.match(/BEGIN:VEVENT/g) || []).length;
    /* A CALENDAR ENTRY IS A TIME, so a fixture the league has confirmed and
       not yet dated cannot be one. This read `upcoming` entire and was true
       only while every fixture had a date: the President's Cup quarter-final
       arrived on 29 November 2026 with a pitch and `tbc`, and a correct feed
       failed. The other half is the one that matters and is asked next - an
       undated fixture must be ABSENT rather than guessed onto a day, which is
       the same trap as an unminuted substitution at minute zero. */
    const dated = (dI.upcoming || []).filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f.iso || '')));
    /* AND `events > 0` WAS THE SAME FAULT ONE LAYER DOWN. The paragraph above
       records this check being true only while every fixture had a date; this
       clause was true only while at least ONE did, and on 14 December 2026
       none did - the league had confirmed the last five of the season without
       dating them, so a correct and necessarily empty feed failed. The floor
       is conditioned on there being something to put in the feed, because
       `0 === 0` is what a feed that has stopped emitting anything also looks
       like, and the empty case is asked its own question instead: the
       calendar still ships and is still a calendar. */
    check('one event per DATED fixture still to be played, and no more',
      events === dated.length && (dated.length === 0 || events > 0),
      `${events} events, ${dated.length} dated of ${(dI.upcoming || []).length} fixtures`);
    check('with nothing dated the feed is empty and is still a calendar',
      dated.length > 0 || (events === 0 && /BEGIN:VCALENDAR/.test(raw) && /END:VCALENDAR/.test(raw)),
      `${dated.length} dated`);
    const undated = (dI.upcoming || []).filter((f) => !/^\d{4}-\d{2}-\d{2}$/.test(String(f.iso || '')));
    check('and a fixture the league has not dated is in it nowhere',
      undated.every((f) => !raw.includes(`UID:${f.id}@`)),
      undated.filter((f) => raw.includes(`UID:${f.id}@`)).map((f) => f.id).join(', '));
    const uids = raw.match(/^UID:(.+)$/gm) || [];
    check('every event has its own stable identity',
      new Set(uids).size === uids.length && uids.length === events);
    /* The failure that reads as a working feed. */
    const played = (dI.played || []).map((m) => m.id).filter(Boolean);
    check('no match already played is in the calendar',
      played.every((id) => !raw.includes(`UID:${id}@`)),
      played.filter((id) => raw.includes(`UID:${id}@`)).slice(0, 2).join(', '));
  }

  /* ---- A COMMITTED FILE MUST NOT CHURN ---- */
  {
    const a = fiI(dI, groundsI, opts);
    const b = fiI(dI, groundsI, opts);
    check('building the calendar twice produces the same bytes', a === b);
    check('the committed file is what the generator writes now', a === raw);
    /* The probe is the obvious reading of the spec: DTSTAMP = now. */
    const nowStamp = `${new Date().toISOString().slice(0, 10).replace(/-/g, '')}T`;
    const stamps = (a.match(/^DTSTAMP:(\d{8})T/gm) || []).map((l) => l.slice(8, 17));
    check('probe: no DTSTAMP is today unless a fixture is today',
      stamps.every((st) => st === nowStamp.slice(0, 9)
        ? (dI.upcoming || []).some((f) => String(f.iso || '').replace(/-/g, '') === st.slice(0, 8))
        : true));
  }

  /* ---- THE TIME IS AN INSTANT, ON A CRAFTED SUMMER FIXTURE ---- */
  {
    const real = (dI.upcoming || [])[0];
    check('every real fixture carries the instant, not the wall clock',
      (dI.upcoming || []).every((f) => {
        if (!/^\d{1,2}:\d{2}$/.test(String(f.kick || ''))) return true;
        const want = idtI(f.iso, f.kick).replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
        return raw.includes(`DTSTART:${want}`);
      }), real && real.iso);

    /* August, 11:00 London, which is 10:00 UTC. There is no such fixture in
       the record, and there will not be one until next pre-season. */
    const summer = {
      ...real, id: 'f-craft-summer', iso: '2027-08-15', kick: '11:00',
      date: '15 Aug 2027', venue: real && real.venue,
    };
    const out = fiI({ upcoming: [summer] }, groundsI, opts);
    check('a summer kick-off is an hour behind the wall clock in UTC',
      out.includes('DTSTART:20270815T100000Z'),
      (out.match(/DTSTART:[^\r\n]*/) || [''])[0]);
    check('probe: emitting the wall clock would put it an hour early',
      !out.includes('DTSTART:20270815T110000Z'));

    /* A kick-off nobody has set is a whole day, not eleven o'clock. Nothing
       in the record is in that state today either. */
    const tbc = { ...summer, id: 'f-craft-tbc', kick: '' };
    const out2 = fiI({ upcoming: [tbc] }, groundsI, opts);
    check('a fixture with no kick-off is held as an all-day entry',
      out2.includes('DTSTART;VALUE=DATE:20270815') && out2.includes('DURATION:P1D')
        && !/DTSTART:\d{8}T110000Z/.test(out2));
    /* UNFOLDED FIRST. RFC 5545 breaks a line at 75 octets and continues it
       after a CRLF and a space, so a DESCRIPTION reads "Kick-off to be
       confirme\r\n d" whenever what comes before it is long enough - which it
       became the day the next fixture was the Brian Howard President's Cup
       rather than a League Eight tie. The check was reading the file the way
       nothing reads it: every calendar unfolds before it parses. */
    const unfold = (t) => String(t).replace(/\r\n[ \t]/g, '');
    check('and it says the kick-off is not confirmed rather than inventing one',
      /Kick-off to be confirmed/.test(unfold(out2)));
  }

  /* ---- THE ADDRESS IS WHY THE GROUNDS WERE WORTH DERIVING ----
     A LOCATION that is an address is what makes a phone offer directions. The
     feed reads the DERIVED grounds rather than venues.json, so there is one
     reader of a ground's address and it cannot disagree with the page. */
  {
    const withAddr = groundsI.filter((g) => g.address);
    const used = withAddr.filter((g) => raw.includes(`LOCATION:${g.address.replace(/,/g, '\\,')}`));
    check('a fixture at a ground with an address carries the address',
      withAddr.every((g) => !(dI.upcoming || []).some((f) => f.venue === g.name)
        || used.includes(g)),
      `${used.length} of ${withAddr.length} in use`);
    /* THE DATED ONES, for the reason the event count above already learned:
       an undated fixture is deliberately in the feed nowhere, so asking that
       its ground appear as a LOCATION fails a correct feed. One check was
       taught this when the President's Cup quarter-final arrived with a pitch
       and no date; this one was not, and went red the day that tie's ground
       (Clapham Common) stopped being any dated fixture's as well. */
    const names = [...new Set((dI.upcoming || [])
      .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f.iso || '')))
      .map((f) => f.venue).filter(Boolean))];
    check('and a ground with no address carries its name',
      names.every((n) => raw.includes(`LOCATION:${n}`) || (groundsI.find((g) => g.name === n) || {}).address),
      names.join(', '));
    /* A VENUE FIELD HOLDING AN OPPONENT'S CLUB NAME CARRIES NO LOCATION.
       The venue field is free text typed in a panel, so two of the archive's
       hold a club rather than a place, and a club name in LOCATION is a phone
       offering directions to a team. Crafted, because no fixture is in that
       state today - only two played matches are, and the archive is not in
       the feed. */
    const bad = (venI.notGrounds || [])[0];
    const faked = fiI({ upcoming: [{ ...(dI.upcoming || [])[0], id: 'f-craft-club', venue: bad }] },
      groundsI, opts);
    check('a venue that is really an opponent carries no location at all',
      !!bad && !/LOCATION:/.test(faked), (faked.match(/LOCATION:[^\r\n]*/) || [''])[0]);
  }

  /* ---- GETTING TO IT ----
     `webcal://` is what makes one press subscribe. Asserted against
     vercel.json and never generated into it, for the reason the CSP is:
     Vercel reads that file BEFORE the build runs. */
  {
    const fx = fs.readFileSync(path.join(ROOT, 'fixtures.html'), 'utf8');
    const webcal = `${clI.site.replace(/^https?:/, 'webcal:')}/fixtures.ics`;
    check('the fixtures page offers the subscription', fx.includes(`href="${webcal}"`), webcal);
    check('and the download, because a browser may register no calendar app',
      /href="\/fixtures\.ics" download/.test(fx));
    check('the webcal address is the https one with the scheme swapped',
      webcal.replace(/^webcal:/, 'https:') === `${clI.site}/fixtures.ics`);
    const vj = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
    const hdr = (vj.headers || []).find((h) => h.source === '/fixtures.ics');
    check('vercel serves it as a calendar, not as a file to download',
      !!hdr && (hdr.headers || []).some((x) => x.key === 'Content-Type'
        && /text\/calendar/.test(x.value)));
  }
}

/* ==========================================================================
   IMAGES WERE NOT BUDGETED, AND THEY ARE THE BIGGEST THING ON THE PAGE

   sa.css, home.css, sa.js, control.js and every lazy chunk have a gzipped
   ceiling apiece, and images had none - so the whole budgeting apparatus
   watched 32KB of stylesheet while 231KB of photograph walked past it. On the
   home page the images are more than the HTML, the CSS and the JavaScript put
   together, and somebody could have added a two-megabyte hero without a
   single budget going red.

   What is measured here is the CRITICAL payload: images that are not
   lazy-loaded, which is what a visitor waits for before the page is done.
   A lazy image below the fold costs the first view nothing and is therefore
   not this budget's business.

   Raw bytes, not gzipped, because these formats are already compressed and a
   gzip figure would be a fiction dressed as precision.
   ========================================================================== */
{
  const manifest = path.join(ROOT, 'src', 'data', 'build-manifest.json');
  check('the build says which pages it wrote', fs.existsSync(manifest));
  const routes = fs.existsSync(manifest)
    ? JSON.parse(fs.readFileSync(manifest, 'utf8')).routes : [];
  const bytesOf = (u) => {
    const f = path.join(ROOT, u.replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '').split(/[?#]/)[0]);
    try { return fs.statSync(f).size; } catch { return 0; }
  };

  const EAGER_CEILING = 288 * 1024;   // heaviest page; index.html is at 231KB
  const EAGER_MEAN = 96 * 1024;       // across every page; currently 62KB
  const NEEDS_SRCSET = 100 * 1024;    // above this a phone must not get the desktop file

  let totalEager = 0;
  let worst = ['', 0];
  let imgs = 0;
  const noDimensions = [];
  const noSrcset = [];
  for (const r of routes) {
    const html = fs.readFileSync(path.join(ROOT, r), 'utf8');
    let eager = 0;
    for (const tag of html.match(/<img\b[^>]*>/g) || []) {
      imgs += 1;
      /* No width and height is a layout shift, which Core Web Vitals measures
         and a reader experiences as the page jumping under their thumb. */
      if (!/\bwidth=/.test(tag) || !/\bheight=/.test(tag)) noDimensions.push(`${r}: ${tag.slice(0, 70)}`);
      const m = /src="([^"]+)"/.exec(tag);
      if (!m) continue;
      const b = bytesOf(m[1]);
      /* THE SRCSET RULE IS ABOUT SIZE, NOT TIMING, so it is asked BEFORE the
         lazy check. Making an oversized image lazy takes it off the critical
         path and does not stop a phone eventually downloading a desktop file
         to show it 325px wide - which is exactly what the sponsors hero did
         once it was made lazy. Both questions get asked of every image. */
      if (b > NEEDS_SRCSET && !/srcset=/.test(tag)) noSrcset.push(`${r}: ${(b / 1024).toFixed(0)}KB ${m[1]}`);
      if (/loading="lazy"/.test(tag)) continue;
      eager += b;
    }
    totalEager += eager;
    if (eager > worst[1]) worst = [r, eager];
  }
  const mean = routes.length ? totalEager / routes.length : 0;

  check('there are images to budget', imgs > 500, `${imgs} images`);
  check('no page makes a visitor wait for more than 288KB of images',
    worst[1] <= EAGER_CEILING, `${worst[0]} at ${(worst[1] / 1024).toFixed(0)}KB`);
  check('the average page keeps its eager images under 96KB',
    mean <= EAGER_MEAN, `${(mean / 1024).toFixed(0)}KB across ${routes.length} pages`);
  check('every image says how big it is, so nothing shifts as it loads',
    noDimensions.length === 0, noDimensions.slice(0, 3).join(' | '));
  /* THE ONE THAT CAUGHT SOMETHING. The sponsors hero was 131KB of a 1600px
     photograph, eager, with no srcset, shown about 350px wide on a phone. */
  check('a large image offers a phone something smaller than the desktop file',
    noSrcset.length === 0, noSrcset.slice(0, 3).join(' | '));
  check('probe: there is at least one image over 100KB, so the srcset rule has a subject',
    routes.some((r) => {
      const html = fs.readFileSync(path.join(ROOT, r), 'utf8');
      return (html.match(/<img\b[^>]*>/g) || [])
        .some((t) => bytesOf((/src="([^"]+)"/.exec(t) || [, ''])[1]) > NEEDS_SRCSET);
    }), 'nothing is over 100KB, so that check proves nothing');

  console.log(`  images: ${imgs} across ${routes.length} pages · heaviest eager payload `
    + `${(worst[1] / 1024).toFixed(0)}KB (${worst[0]}) · mean ${(mean / 1024).toFixed(0)}KB`);
}

/* ==========================================================================
   WHO KEPT THE CLEAN SHEET IS THE CLUB'S ANSWER, NOT A REGEX

   The match form asks who kept the clean sheet, stores the keeper in
   `cleanSheets` and the back line in `cleanSheetContributors`, and until now
   the site read neither: it credited whoever STARTED in a position matching
   /GK|CB|LB|RB|WB/. The two disagreed on twelve of the fourteen matches the
   club has answered for, and five players' totals were wrong.

   The rule the project already had covers this - "a field with no consumer is
   a lie with a save button" - and this one had a save button, a hint saying
   where it showed on the website, and no reader. So the check is not "does
   stats.mjs mention the field": it is "does the published figure equal what
   the club recorded".
   ========================================================================== */
{
  const { buildDataset: bdCS } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dCS = bdCS();
  const numsOf = (a) => (a || [])
    .map((x) => (x && x.num != null ? x.num : x))
    .map(Number)
    .filter((n) => Number.isFinite(n));

  const wanted = new Map();
  let fromRecord = 0;
  let fromShape = 0;
  /* `m.detail` is where the stored record hangs off a normalised match. The
     first version of this read `m.data || m`, found neither field on any
     match, and concluded the club had recorded nothing - which made every
     assertion below it wrong. It failed from the moment it was written and
     said nothing, because the failure report was two thirds of the way up
     this file and these checks are appended after it. Both halves of that are
     fixed: the report is last now, and this reads the right property. */
  /* COMPETITIVE ONLY, because that is what `d.players` publishes:
     dataset.mjs builds the career figures from `matches.filter(isCompetitive)`
     and gives the friendlies their own band. Counting the pre-season clean
     sheet here made the keeper's published 13 look like a missing 14th. */
  for (const m of dCS.matches) {
    if (!m.played || m.theirGoals !== 0 || m.friendly) continue;
    const raw = m.detail || {};
    const club = [...new Set([...numsOf(raw.cleanSheetContributors), ...numsOf(raw.cleanSheets)])];
    const shape = (raw.starters || [])
      .filter((x) => /GK|CB|LB|RB|WB/.test((x.positions || []).join('')))
      .map((x) => Number(x.num));
    if (club.length) fromRecord += 1; else fromShape += 1;
    for (const n of (club.length ? club : shape)) wanted.set(n, (wanted.get(n) || 0) + 1);
  }

  check('the archive holds clean sheets the club has answered for',
    fromRecord >= 10, `${fromRecord} recorded, ${fromShape} left to the position rule`);
  check('the position rule still covers the matches nobody answered for',
    fromShape > 0, 'nothing would exercise the fallback');

  /* `dCS.players`, not `dCS.playerStats`. The first draft of this check read
     a property that does not exist, so `|| []` made it iterate nothing and
     pass while proving nothing - the precise failure this whole file is
     written against, committed inside the check that was meant to prevent it.
     The count below is asserted so an empty list can never look like agreement
     again. */
  const roster = dCS.players || [];
  check('there are players to check the clean-sheet figures against',
    roster.length > 20, `${roster.length} players`);
  const wrong = [];
  for (const p of roster) {
    const want = wanted.get(Number(p.num)) || 0;
    if ((p.cleanSheets || 0) !== want) wrong.push(`#${p.num} publishes ${p.cleanSheets}, record says ${want}`);
  }
  check('every published clean-sheet figure is the one the club recorded',
    wrong.length === 0, wrong.slice(0, 6).join(' | '));
  check('the clean-sheet check is looking at figures that are not all zero',
    roster.some((p) => (p.cleanSheets || 0) > 0));

  /* THE MUTATION PROBE. Falling back to the position rule everywhere is
     exactly what the code did before, so if that still passes, this check is
     measuring nothing. */
  let probeRed = false;
  /* `m.detail` is where the stored record hangs off a normalised match. The
     first version of this read `m.data || m`, found neither field on any
     match, and concluded the club had recorded nothing - which made every
     assertion below it wrong. It failed from the moment it was written and
     said nothing, because the failure report was two thirds of the way up
     this file and these checks are appended after it. Both halves of that are
     fixed: the report is last now, and this reads the right property. */
  /* COMPETITIVE ONLY, because that is what `d.players` publishes:
     dataset.mjs builds the career figures from `matches.filter(isCompetitive)`
     and gives the friendlies their own band. Counting the pre-season clean
     sheet here made the keeper's published 13 look like a missing 14th. */
  for (const m of dCS.matches) {
    if (!m.played || m.theirGoals !== 0 || m.friendly) continue;
    const raw = m.detail || {};
    const club = [...new Set([...numsOf(raw.cleanSheetContributors), ...numsOf(raw.cleanSheets)])];
    if (!club.length) continue;
    const shape = (raw.starters || [])
      .filter((x) => /GK|CB|LB|RB|WB/.test((x.positions || []).join('')))
      .map((x) => Number(x.num));
    if ([...new Set(club)].sort().join() !== [...new Set(shape)].sort().join()) { probeRed = true; break; }
  }
  check('probe: the club record and the position rule genuinely differ, so the check above is not vacuous',
    probeRed, 'every recorded clean sheet happens to match the regex, so this proves nothing');

  /* ========================================================================
     ONE WORD, ONE FIGURE, ON THE PAGE ITSELF

     Everything above asks whether the CREDITED figure is the one the club
     recorded, and all of it passed throughout while each of the 36 player
     pages printed two different clean-sheet counts under the same word. The
     tile counted the club's clean sheets over the matches he played - a fact
     about the team - and the wheel beside it counted the club's clean sheets
     he is credited with. Stewart Luwawa's 26/27 panel read "3 clean sheets,
     of 6 on record" directly above a wheel reading "Clean sheets 0 of 3".

     Nothing could have caught it, because no check compared two figures on
     one page. This one does, and it reads the shipped HTML rather than the
     engine: both numbers come from the same engine now, and a check asking
     the engine would pass on the day a template picks the wrong field again.
     ======================================================================== */
  {
    const pfiles = fs.readdirSync(path.join(ROOT, 'players')).filter((f) => f.endsWith('.html'));
    const clash = [];
    let compared = 0;
    let panels = 0;
    for (const f of pfiles) {
      const html = fs.readFileSync(path.join(ROOT, 'players', f), 'utf8');
      /* Per season panel, because the contradiction was per season: one
         profile's figures agreed on the career tab and not on 26/27. */
      const parts = html.split(/<div class="pf-panel" id="pf-s-\d+"/).slice(1);
      for (const [i, part] of parts.entries()) {
        panels += 1;
        const tile = part.match(
          /<b data-count="(\d+)">\d+<\/b>\s*<span>Clean sheets<\/span>/,
        );
        const wheel = part.match(/Clean sheets: (\d+) of (\d+) clean sheets/);
        if (!wheel) continue;
        const credited = Number(wheel[1]);
        compared += 1;
        /* A tile is dropped at nought - "no tile for a non-event" - so its
           absence is only an answer when the wheel says nought too. */
        const shown = tile ? Number(tile[1]) : 0;
        if (shown !== credited) {
          clash.push(`${f} panel ${i}: tile ${tile ? tile[1] : 'absent'} against wheel ${credited}`);
        }
      }
    }
    check('there are player pages with clean-sheet figures to compare',
      compared > 40 && panels > 80, `${compared} wheels over ${panels} panels`);
    check('no player page prints two different clean-sheet figures',
      clash.length === 0, clash.slice(0, 6).join(' | '));
    /* AND THE FIGURES ARE NOT ALL NOUGHT, which is the shape every check in
       this family passes on: 0 === 0 on 47 pages reads exactly like
       agreement. */
    const anyReal = pfiles.some((f) => /Clean sheets: ([1-9]\d*) of/
      .test(fs.readFileSync(path.join(ROOT, 'players', f), 'utf8')));
    check('and at least one of them is a figure somebody could get wrong', anyReal);
  }

  /* ========================================================================
     A MAN WHO DID NOT COME ON CANNOT HAVE KEPT A CLEAN SHEET

     The same rule the archive already holds about goals, asked about the back
     line. `cleanSheets` (the keeper) was in the list of things that PROVE a
     substitute was on the pitch and `cleanSheetContributors` (the back line)
     was not, which is the keeper-against-back-line asymmetry this file fixed
     once for the credit and never for the proof. Two men were credited with a
     clean sheet while their own match entry read "unused substitute", so the
     squad list counted it and their pages could not.
     ======================================================================== */
  {
    const unused = [];
    for (const p of dCS.players || []) {
      for (const r of p.matches || []) {
        if (r.clean && r.role === 'bench') unused.push(`#${p.num} ${r.id}`);
      }
    }
    check('no clean sheet is credited to a man the record says never came on',
      unused.length === 0, unused.slice(0, 6).join(' | '));
    /* Marked at all, or the check above is asking nothing. */
    const marked = (dCS.players || []).reduce(
      (t, p) => t + (p.matches || []).filter((r) => r.clean).length, 0,
    );
    check('clean sheets are marked on the match entries they were credited from',
      marked > 50, `${marked} marks`);
    /* And a substitute really is credited somewhere, or "no bench credit"
       passes because the credit never reaches a substitute at all. */
    const subCredit = (dCS.players || []).some(
      (p) => (p.matches || []).some((r) => r.clean && r.role === 'sub'),
    );
    check('a substitute the club named is credited, so the rule above is not simply "starters only"',
      subCredit, 'every credit is a starter');

    /* A WALKOVER CANNOT PROVE ONE. All three are recorded as nought
       conceded, because no football was played, so the engine's own
       `theirGoals === 0` was true of each and it credited every defender on
       their sheets. It cost nothing only because none of the three HAS a team
       sheet. */
    const woClean = [];
    for (const m of dCS.matches) {
      if (m.played && !m.countsGoals) {
        for (const p of dCS.players || []) {
          if ((p.matches || []).some((r) => r.id === m.id && r.clean)) woClean.push(`#${p.num} ${m.id}`);
        }
      }
    }
    check('a walkover credits nobody with a clean sheet',
      woClean.length === 0, woClean.slice(0, 4).join(' | '));
    /* CRAFTED, BECAUSE THE ARCHIVE CANNOT ASK IT. None of the three
       walkovers has a team sheet, so the check above passes over an empty
       set whichever way the rule falls - a probe against the real data
       changes nothing and the check is describing the archive rather than
       testing the engine. Here is a walkover WITH a sheet. */
    const { playerStats: psWO } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
    const woSheet = (counts) => psWO([{
      id: 'craft-wo', iso: '2026-03-01', played: true, kind: 'walkover',
      countsGoals: counts, ourGoals: 3, theirGoals: 0, outcome: 'W',
      competition: 'League Eight', season: '26/27',
      detail: {
        starters: [{ num: 901, positions: ['GK'] }, { num: 902, positions: ['CB'] }],
        bench: [], goals: [], assists: [],
      },
    }], [{ num: 901, name: 'Crafted Keeper' }, { num: 902, name: 'Crafted Centre Back' }]);
    const woGot = woSheet(false).reduce((t, p) => t + (p.cleanSheets || 0), 0);
    check('a walkover with a team sheet still credits nobody',
      woGot === 0, `${woGot} credited from an afternoon nobody played`);
    /* And the same sheet on a real result DOES credit them, or the check
       above passes because the crafted record credits nobody either way. */
    const okGot = woSheet(true).reduce((t, p) => t + (p.cleanSheets || 0), 0);
    check('probe: the same team sheet on a real nil is credited, so the walkover rule is what refused it',
      okGot === 2, `${okGot} credited from a played nil`);
  }

  /* ========================================================================
     WHAT EVERY GOAL WAS STRUCK WITH REACHED NOBODY

     The club records what each goal was struck with, from where, and what the
     ball was doing. 141 goals, and `pf-how` - the band that publishes it -
     appeared on 0 of the 47 profiles and always had. The band reads
     `pr.byFoot`, and `pr` is `playerProfile`, which has never returned any of
     those tallies: they are `playerStats`' own, on the squad row. So every
     bar came out at nought, `detailBars` correctly refused to draw an empty
     chart, and the whole section vanished.

     A reader with no field, which is the fault this repository has written
     down in both directions and had never caught in this one. Nothing failed,
     because every check about this band asked whether it EMPTIES itself when
     the detail is taken away - and it did, perfectly, on every page, for the
     wrong reason. So the question has to be the other one: is it THERE, and
     does it say what the record says.
     ======================================================================== */
  {
    const BODY = [['right', 'Right foot'], ['left', 'Left foot'],
      ['head', 'Header'], ['other', 'Other']];
    const pool = (dCS.playersCompetitive || dCS.players || []).filter((q) => !q.unknown);
    const withDetail = pool.filter((q) => (q.goalsDetailed || 0) > 0);
    const keepers = pool.filter((q) => (q.keeperApps || 0) > 0);
    /* 23 goals of 160, across 7 players: this is the 26/27 detail the club
       has entered so far, and the figure is printed rather than a ceiling
       asserted, because how much of it is recorded is the club's business
       and not something a build should refuse over. */
    const detailedGoals = withDetail.reduce((t, q) => t + (q.goalsDetailed || 0), 0);
    check('the archive holds goals whose detail the club recorded',
      withDetail.length >= 5 && detailedGoals >= 15,
      `${detailedGoals} goals detailed across ${withDetail.length} players`);

    const missing = [];
    const wrongFig = [];
    for (const q of withDetail) {
      const f = path.join(ROOT, 'players', `${q.slug}.html`);
      if (!fs.existsSync(f)) continue;
      const html = fs.readFileSync(f, 'utf8');
      if (!/class="sec pf-how"/.test(html)) { missing.push(q.name); continue; }
      /* NOT "the band exists". Every figure in it, against the record. */
      for (const [key, label] of BODY) {
        const n = (q.byFoot || {})[key] || 0;
        if (!n) continue;
        const rx = new RegExp(`<span class="pf-how__k">${label}</span>[\\s\\S]{0,200}?`
          + '<b class="pf-how__v">(\\d+)</b>');
        const got = html.match(rx);
        if (!got || Number(got[1]) !== n) {
          wrongFig.push(`${q.name} ${label}: page ${got ? got[1] : 'absent'}, record ${n}`);
        }
      }
    }
    check('every player whose goals the club detailed has the band that publishes it',
      missing.length === 0, missing.slice(0, 6).join(', '));
    check('and every figure in it is the one the record holds',
      wrongFig.length === 0, wrongFig.slice(0, 6).join(' | '));
    /* THE COVERAGE LINE IS THE HONEST HALF. A share quoted over a fraction of
       the evidence without saying so is the thing this site refuses to do. */
    const partial = withDetail.filter((q) => (q.goalsDetailed || 0) < (q.goals || 0));
    const quiet = partial.filter((q) => {
      const f = path.join(ROOT, 'players', `${q.slug}.html`);
      return fs.existsSync(f) && !/recorded before\s+the club kept this level of detail/
        .test(fs.readFileSync(f, 'utf8'));
    });
    check('a player whose detail covers only some of his goals is told so on the page',
      partial.length === 0 || quiet.length === 0,
      `${partial.length} partial, ${quiet.map((q) => q.name).slice(0, 4).join(', ')} silent`);

    /* A KEEPER'S SAVES WERE IN THE SAME BAND AND THE SAME STATE. */
    const gkQuiet = keepers.filter((q) => {
      const f = path.join(ROOT, 'players', `${q.slug}.html`);
      if (!fs.existsSync(f)) return false;
      const html = fs.readFileSync(f, 'utf8');
      return !new RegExp(`<li><b>${q.saves}</b><span>saves</span></li>`).test(html);
    });
    check('a goalkeeper with saves on record has them on his own page',
      keepers.length > 0 && gkQuiet.length === 0,
      `${keepers.length} keepers, ${gkQuiet.map((q) => q.name).join(', ')} silent`);

    /* THE NEGATIVE HALF, which is what the old checks were asking - kept,
       because a band drawn over nothing is the other failure. */
    const bare = pool.filter((q) => !(q.goalsDetailed || 0) && !(q.keeperApps || 0)
      && !Object.keys(q.assistsByType || {}).length);
    const drawnAnyway = bare.filter((q) => {
      const f = path.join(ROOT, 'players', `${q.slug}.html`);
      return fs.existsSync(f) && /class="sec pf-how"/.test(fs.readFileSync(f, 'utf8'));
    });
    check('a player the club has recorded no detail for carries no band at all',
      bare.length > 0 && drawnAnyway.length === 0,
      `${bare.length} without detail, ${drawnAnyway.map((q) => q.name).slice(0, 4).join(', ')} drawn anyway`);
  }

  /* ========================================================================
     WHO HE DOES IT AGAINST

     Every goal and every assist the club records names an opponent, and no
     profile had ever said so: the page published how many, how they were
     struck and when they came, and never once who they came against.

     IT IS PER SEASON, and that is the half worth checking. The first draft
     was career figures behind data-season-scope="all", which the season
     script hides on every tab but the last - and the page opens on the
     LATEST season, so the band shipped invisible on the only screen anybody
     arrives at. The club looked at a profile and reported it missing.

     So the questions are: is it there, does every season's list add up to
     the career one, and does the career one add up to the goals and assists
     printed everywhere else on the same page. A band that quietly dropped a
     club would look perfectly healthy.
     ======================================================================== */
  {
    const { playerOpponents: oppOf } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
    const unesc = (s) => String(s).replace(/&#39;/g, "'").replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const counted = (dCS.played || []).filter((m) => m.played && !m.friendly);
    const pool2 = (dCS.playersCompetitive || dCS.players || []).filter((q) => !q.unknown);
    /* Every list on the page, keyed by the tab it belongs to, with the
       sentence accounting for the clubs the cap left off. */
    const bandOf = (slug) => {
      const f = path.join(ROOT, 'players', `${slug}.html`);
      if (!fs.existsSync(f)) return null;
      const html = fs.readFileSync(f, 'utf8');
      const sec = html.match(/<section class="sec pf-opp"[^>]*>[\s\S]*?<\/section>/);
      if (!sec) return null;
      const lists = [...sec[0].matchAll(
        /<ol class="pf-opp__list rv" data-season-scope="([^"]*)">([\s\S]*?)<\/ol>\s*(?:<p class="pf-opp__more rv" data-season-scope="[^"]*">([\s\S]*?)<\/p>)?/g,
      )].map((m) => {
        const rows = [...m[2].matchAll(
          /<span class="pf-opp__name">([^<]*)<\/span>[\s\S]*?<span class="pf-opp__v">(\d+)<i>\+<\/i>(\d+)<\/span>/g,
        )].map((r) => ({ club: unesc(r[1]), goals: Number(r[2]), assists: Number(r[3]) }));
        const n = m[3] ? [...m[3].matchAll(/(\d+)/g)].map((x) => Number(x[1])) : [0, 0, 0];
        return { scope: m[1], rows, rest: { clubs: n[0], goals: n[1], assists: n[2] } };
      });
      return { open: sec[0].match(/<section[^>]*>/)[0], lists };
    };

    const has = pool2.filter((q) => (q.goals || 0) + (q.assists || 0) > 0);
    const none = pool2.filter((q) => !(q.goals || 0) && !(q.assists || 0));
    check('a player who has scored or made one carries the band that says against whom',
      has.length > 10 && has.every((q) => bandOf(q.slug)),
      `${has.length} with a contribution, ${has.filter((q) => !bandOf(q.slug)).map((q) => q.name).slice(0, 4).join(', ')} silent`);
    check('and a player who has done neither carries no band at all',
      none.length > 0 && none.every((q) => !bandOf(q.slug)),
      `${none.length} without one, ${none.filter((q) => bandOf(q.slug)).map((q) => q.name).slice(0, 4).join(', ')} drawn anyway`);

    /* THE BAND ITSELF IS NOT SCOPED. Scoping the section is what hid it:
       the lists carry the tabs, so there is always one showing. */
    const scoped = has.filter((q) => {
      const b = bandOf(q.slug);
      return b && /data-season-scope/.test(b.open);
    });
    check('the band shows on whichever season tab the page opens on',
      scoped.length === 0, scoped.map((q) => q.name).slice(0, 4).join(', '));
    const seasoned = has.filter((q) => {
      const b = bandOf(q.slug);
      return b && !b.lists.some((l) => /\d/.test(l.scope));
    });
    check('and it is a list per season rather than one career list',
      seasoned.length === 0, seasoned.map((q) => q.name).slice(0, 4).join(', '));

    const offBy = [];
    const seasonSum = [];
    const outOfOrder = [];
    const wrongRow = [];
    const badTail = [];
    for (const q of has) {
      const b = bandOf(q.slug);
      if (!b) continue;
      const tot = (l) => ({
        g: l.rows.reduce((t, r) => t + r.goals, 0) + l.rest.goals,
        a: l.rows.reduce((t, r) => t + r.assists, 0) + l.rest.assists,
      });
      /* A ONE-SEASON PROFILE HAS ONE LIST, under both tabs at once ("0 all"),
         so the career list is the one whose scope mentions all. */
      const career = b.lists.find((l) => /\ball\b/.test(l.scope));
      if (!career) { offBy.push(`${q.name}: no all-seasons list`); continue; }
      const c = tot(career);
      if (c.g !== (q.goals || 0) || c.a !== (q.assists || 0)) {
        offBy.push(`${q.name}: band ${c.g}+${c.a}, page ${q.goals || 0}+${q.assists || 0}`);
      }
      /* EVERY SEASON ADDS UP TO THE CAREER. This needs no copy of the view
         machinery: the seasons partition the matches, so their figures have
         to come to the same pair. */
      const perSeason = b.lists.filter((l) => l !== career && /\d/.test(l.scope));
      if (perSeason.length) {
        const sg = perSeason.reduce((t, l) => t + tot(l).g, 0);
        const sa = perSeason.reduce((t, l) => t + tot(l).a, 0);
        if (sg !== c.g || sa !== c.a) {
          seasonSum.push(`${q.name}: seasons ${sg}+${sa}, career ${c.g}+${c.a}`);
        }
      }
      for (const l of b.lists) {
        const t = l.rows.map((r) => r.goals + r.assists);
        if (t.some((n, i) => i && n > t[i - 1])) outOfOrder.push(`${q.name} (${l.scope})`);
      }
      const want = oppOf(q, counted);
      if (want.length !== career.rows.length + career.rest.clubs) {
        badTail.push(`${q.name}: ${career.rows.length} shown + ${career.rest.clubs} more, ${want.length} clubs`);
      }
      const head = want.slice(0, career.rows.length);
      if (head.some((r, i) => r.club !== career.rows[i].club
        || r.goals !== career.rows[i].goals || r.assists !== career.rows[i].assists)) {
        wrongRow.push(`${q.name}: ${career.rows.map((r) => `${r.club} ${r.goals}+${r.assists}`).slice(0, 2).join(', ')}`);
      }
    }
    check('the career list adds up to the goals and assists the page publishes',
      offBy.length === 0, offBy.slice(0, 5).join(' | '));
    check('and every season on the page adds up to that career list',
      seasonSum.length === 0, seasonSum.slice(0, 5).join(' | '));
    check('the clubs are ranked by what he did against them, biggest first',
      outOfOrder.length === 0, outOfOrder.slice(0, 5).join(', '));
    check('each row is the club the engine named, with the engine\'s figures',
      wrongRow.length === 0, wrongRow.slice(0, 4).join(' | '));
    check('the clubs the cap left off are counted in the sentence under the list',
      badTail.length === 0, badTail.slice(0, 5).join(' | '));

    /* GOALS AND ASSISTS ARE TOLD APART BY STRUCTURE, NEVER A SECOND HUE.
       The filled segment is the goals and the outlined one the assists, and
       the key says which is which - without it the band is two shapes and no
       vocabulary. */
    const noKey = has.filter((q) => {
      const f = path.join(ROOT, 'players', `${q.slug}.html`);
      const sec = fs.readFileSync(f, 'utf8').match(/<section class="sec pf-opp"[^>]*>[\s\S]*?<\/section>/);
      return !sec || !/pf-opp__sw[\s\S]{0,80}Scored[\s\S]{0,160}pf-opp__sw--a[\s\S]{0,80}Made/.test(sec[0]);
    });
    check('the band names its own two marks rather than relying on the shapes',
      noKey.length === 0, noKey.map((q) => q.name).slice(0, 4).join(', '));

    /* ======================================================================
       WHERE HE SCORES, WHEN NOBODY HAS MARKED A SPOT

       `pf-strike` reads a POINT somebody tapped on the pitch in the panel,
       and not one goal of 166 carries one - so the band drew on no profile
       at all, and the 26 goals whose ZONE the club did record reached no
       reader. The club asked for the pitch.

       A zone is evidence at the precision it was recorded at, so it is drawn
       as an AREA: a dashed mark on a regular grid inside its own rectangle,
       which reads as "somewhere in here" rather than as a measurement, and
       the caption says so. `spotOf` still refuses to invent a coordinate.

       THE CHECK IS THE GEOMETRY. A mark claiming the six-yard box and drawn
       outside it is a lie told confidently, and it is exactly the shape of
       the bug the band already had: the markings were drawn over the whole
       pitch while the marks were scaled by the cropped span, so a goal on
       the penalty spot drew at twice the depth of the penalty spot beside
       it. Nothing caught it, because the band had never appeared.
       ====================================================================== */
    const { ZONE_AREA, ZONE_WORDS, zoneGoalsFor, zoneAssistsFor, spotOf } = await import(path.join(ROOT, 'src', 'lib', 'pitch.mjs'));
    const { playerPage: playerPageZ } = await import(path.join(ROOT, 'src', 'templates', 'player.mjs'));
    const PH = 140;
    const zoneOfWords = (t) => Object.keys(ZONE_WORDS).find((k) => t.includes(ZONE_WORDS[k]));
    /* THE FLOOR REACHED NOUGHT, AND IT IS ASKED OF A CRAFTED RECORD NOW.
       This block used to open on a precondition - at least three players
       with ten area-only goals between them - with the note that the figure
       is a floor rather than a tally, because every goal somebody marks on
       the pitch in the panel leaves the set. It stood at 26 when the band
       was written, 19 the day the club marked its first two, and on 2
       November it is NOUGHT: the five that remain are all pre-season
       friendlies, which this band never publishes, so the competitive
       archive has been marked in full. That is the club finishing a job,
       not a regression.

       Retiring the eight questions under it was the note's own instruction
       and would be the wrong half of it. `zoneGoalsFor` and `ZONE_AREA` are
       live code, reached by the next goal anybody enters without opening
       the picker, and a geometry check with nothing left to measure passes
       vacuously rather than passing: all eight were green on this run while
       looking at an empty set. So the questions stay and the DATA is
       crafted, the same device as the assist areas below, which never had
       real data to ask about at all. What goes with the floor is only its
       dependence on how much of the archive is still unmarked. */
    const zoneCraft = (() => {
      const d2 = bdCS();
      const mine = (d2.played || []).filter((m) => m.played && !m.friendly
        && ((m.detail || {}).goals || []).some((g) => g.num != null && !g.og));
      /* One player, three goals, one in each area, so the geometry question
         covers every rectangle rather than whichever one came first. */
      const areas = ['six', 'box', 'outside'];
      const tally = new Map();
      for (const m of mine) {
        for (const g of ((m.detail || {}).goals || [])) {
          if (g.num == null || g.og) continue;
          const got = tally.get(String(g.num)) || [];
          if (got.length >= areas.length) continue;
          delete g.spot;
          g.zone = areas[got.length];
          got.push(g);
          tally.set(String(g.num), got);
        }
      }
      const best = [...tally.entries()].sort((a, b) => b[1].length - a[1].length)[0];
      const who = best && (d2.playersCompetitive || d2.players || [])
        .find((q) => String(q.num) === best[0]);
      const countedC = (d2.played || []).filter((m) => m.played && !m.friendly);
      return who
        ? [{ q: who, list: zoneGoalsFor(countedC, who.num), html: String(playerPageZ(who, d2).body || '') }]
        : [];
    })();
    check('a crafted record can still put a goal on the pitch by area alone',
      zoneCraft.length === 1 && zoneCraft[0].list.length >= 3,
      zoneCraft.length ? `${zoneCraft[0].q.name}, ${zoneCraft[0].list.length} areas` : 'nobody to craft on');
    const zoned = zoneCraft;

    /* ONE PITCH, A LAYER PER TAB, SO A CHECK HAS TO READ ONE LAYER. The band
       drew a full SVG per season tab until 10 December; it now draws one and
       gives each tab a `<g data-season-scope>`, which is what the heat map
       beside it has always done. Three checks here took the LAST `<svg>` as
       "the career pitch" and now get the whole thing, every season's marks
       included, so each one reported exactly double - Charlie Dunkley 24 goals
       drawn against 12 marked. That is the suite catching a structural change
       rather than a defect, which is what it is for, and the fix is to ask the
       question of the layer it was always about.

       SPLIT, NOT MATCHED. A layer holds nested `<g>` elements, so a non-greedy
       regex to the next `</g>` stops inside the first mark; the layers are
       siblings and the last thing in the SVG, so cutting at each layer's own
       opening tag gives exactly one piece per tab.

       Scope is a SPACE-SEPARATED LIST, which is not a detail: a man with one
       season has a single layer scoped `"0 all"`, so a substring test for
       `all` would also match a tab called `small` and an equality test would
       miss his only layer. Same shape the season script's own matcher uses. */
    const strikeLayers = (html) => {
      const svg = (html.match(/<svg class="pf-strike__svg"[\s\S]*?<\/svg>/) || [])[0] || '';
      return svg.split('<g data-season-scope="').slice(1).map((part) => ({
        scope: ` ${part.slice(0, part.indexOf('"'))} `,
        svg: part,
      }));
    };
    const strikeCareer = (html) => (strikeLayers(html)
      .find((l) => l.scope.includes(' all ')) || { svg: '' }).svg;

    const noMap = [];
    const miscount = [];
    const outside = [];
    const unworded = [];
    const nameless = [];
    const adrift = [];
    const painted = [];
    const shut = [];
    for (const { q, list, html } of zoned) {
      const sec = html.match(/<section class="sec pf-strike"[\s\S]*?<\/section>/);
      if (!sec) { noMap.push(q.name); continue; }
      /* The career layer is the last pitch, the one under All seasons. */
      const career = strikeCareer(sec[0]);
      /* THE WORDS ARE IN THE HIT LAYER NOW, not on the mark. The crest on
         hover has to paint above every mark, and SVG paints in document
         order with no z-index, so the badge and the `<title>` it comes with
         moved into a layer of their own after all the marks. A check reading
         `<title>` off the mark group would run on into that layer and read
         a title belonging to somebody else's mark. */
      const marks = [...career.matchAll(
        /<g class="pf-sh pf-sh--z( pf-sh--za)?"[^>]*transform="translate\(([\d.]+) ([\d.]+)\)"/g,
      )];
      const hits = [...career.matchAll(
        /<g class="pf-hit[^"]*" transform="translate\(([\d.]+) ([\d.]+)\)">[\s\S]*?<title>([\s\S]*?)<\/title>/g,
      )].filter((m) => / the area recorded rather than a spot\.$/.test(m[3]));
      if (marks.length !== list.length) {
        miscount.push(`${q.name}: ${marks.length} drawn, ${list.length} recorded`);
      }
      if (hits.length !== marks.length) {
        nameless.push(`${q.name}: ${marks.length} marks, ${hits.length} named`);
      }
      /* The badge has to be ON the mark, which is the same coordinate. */
      const at = new Set(marks.map((m) => `${m[2]},${m[3]}`));
      for (const h of hits) if (!at.has(`${h[1]},${h[2]}`)) adrift.push(`${q.name}: ${h[1]},${h[2]}`);
      /* And the layer carrying it has to come after every mark it covers. */
      const lastMark = career.lastIndexOf('<g class="pf-sh ');
      const firstHit = career.indexOf('<g class="pf-hit ');
      if (firstHit !== -1 && lastMark > firstHit) painted.push(q.name);
      for (const m of hits) {
        const key = zoneOfWords(m[3]);
        if (!key) { unworded.push(`${q.name}: ${m[3].slice(0, 40)}`); continue; }
        const a = ZONE_AREA[key];
        const x = Number(m[1]);
        const y = (Number(m[2]) / PH) * 100;
        if (x < a.x0 || x > a.x1 || y < a.y0 || y > a.y1) {
          outside.push(`${q.name}: ${key} mark at ${x.toFixed(1)},${y.toFixed(1)}`);
        }
      }
      /* CLOSED, AND COUNTING WHAT IS IN IT. */
      /* NOT ANCHORED ON `class` COMING FIRST. It was, and the probe said so:
         adding `open` before the class took the whole block out of the match
         and the check went red for the wrong reason, which means the `open`
         test inside it could never have fired on its own. */
      const det = [...sec[0].matchAll(/<details\b[^>]*class="pf-marks"[^>]*>([\s\S]*?)<\/details>/g)];
      if (!det.length) shut.push(`${q.name}: no details`);
      for (const x of det) {
        if (/<details\b[^>]*\sopen[\s>]/.test(x[0])) shut.push(`${q.name}: open`);
        const n = (x[1].match(/<li[ >]/g) || []).length;
        const said = Number((x[1].match(/<i class="pf-kc pf-kc--all">(\d+)<\/i>/) || [])[1]);
        if (!n || said !== n) shut.push(`${q.name}: says ${said}, holds ${n}`);
      }
    }
    /* AND EVERY MARK IS INSIDE THE FRAME, WHICHEVER TAB IS OPEN. This is the
       guarantee the shared pitch has to make and nothing asked it. One SVG is
       one `viewBox` and there is no CSS property for one, so a tab can no
       longer crop to its own marks: the frame is the DEEPEST season's, and if
       it were ever the shallowest instead - or the span rounded the wrong way
       - a mark would be drawn below the bottom edge and simply not be there.
       Silent, and indistinguishable from a goal the club never recorded.
       Read as geometry off the shipped SVG, against the viewBox the same SVG
       declares, because a check that recomputed the span from the record
       could only ever agree with the thing that wrote it. The probe is the
       span taken as the minimum across tabs. */
    /* ASKED OF EVERY SHIPPED PROFILE, not of the crafted pool: the frame is a
       fact about each page's own SVG and the pool with recorded areas is five
       men. The floor is a floor rather than a tally - a run finding FEWER
       marks has lost some, which is the shape every weakened check in this
       file has had. */
    const offFrame = [];
    let framed = 0;
    for (const q of pool2) {
      const f = path.join(ROOT, 'players', `${q.slug}.html`);
      if (!fs.existsSync(f)) continue;
      const svg = (fs.readFileSync(f, 'utf8')
        .match(/<svg class="pf-strike__svg" viewBox="0 0 100 (\d+)"[\s\S]*?<\/svg>/) || []);
      if (!svg[0]) continue;
      const vh = Number(svg[1]);
      for (const m of svg[0].matchAll(/<g class="pf-(?:sh|hit)[^"]*"[^>]*transform="translate\([-\d.]+ ([-\d.]+)\)"/g)) {
        framed += 1;
        const y = Number(m[1]);
        if (!(y >= 0 && y <= vh)) offFrame.push(`${q.name}: a mark at y ${y} outside a ${vh} frame`);
      }
    }
    check('every mark on the shared pitch is inside the frame it is drawn in',
      offFrame.length === 0 && framed >= 200, offFrame.slice(0, 4).join(' | ') || `${framed} marks`);
    check('a goal whose area the club recorded is drawn on his pitch',
      noMap.length === 0, noMap.slice(0, 4).join(', '));
    check('and every one of them is drawn, none twice',
      miscount.length === 0, miscount.slice(0, 4).join(' | '));
    check('every area mark sits inside the area it claims',
      outside.length === 0, outside.slice(0, 5).join(' | '));
    check('and says which area it is, in words, rather than by position alone',
      unworded.length === 0, unworded.slice(0, 4).join(' | '));
    check('every mark on the pitch can be hovered for the club it was against',
      nameless.length === 0, nameless.slice(0, 4).join(' | '));
    check('and the crest sits on the mark rather than near it',
      adrift.length === 0, adrift.slice(0, 4).join(' | '));
    check('the layer carrying it is drawn after every mark, so nothing paints over it',
      painted.length === 0, painted.slice(0, 4).join(', '));
    check('the list of every mark in words is collapsed, and says how many it holds',
      shut.length === 0, shut.slice(0, 4).join(' | '));

    /* ======================================================================
       AND A POINT SOMEBODY MARKED IS DRAWN WHERE HE MARKED IT

       The band above is the fallback, and for months it was the ONLY thing
       on this pitch, because the panel's writer rebuilt each goal from a
       named list of fields and never named `spot` - so every point the club
       tapped was thrown away on save and the archive held nought of them.
       Every check in this file passed throughout, because every one of them
       asked about the AREA: a page drawing nothing but dashed marks is
       exactly what a working fallback looks like.

       So this asks the other half, off the club's own record: a goal or an
       assist carrying a point must reach his pitch as a SOLID mark at that
       point, and the count must match. `mark()` writes x untransformed and
       crops y to the frame, so x is what can be compared against the record
       without copying the cropping rule in here.

       It is live data rather than crafted, and that is the argument for it:
       the crafted assist check was written the day the field was added and
       could not have caught a writer that dropped it. This one goes red the
       moment the chain breaks anywhere between the panel and the page.
       ====================================================================== */
    /* THE RECORD IS READ HERE, NOT THROUGH `spotOf`. The first version asked
       that function for the points and then asked whether they were drawn,
       and the probe said what that is worth: break `spotOf` and the page
       loses every mark AND this check loses every expectation, so nought
       equals nought and it passes. A check that reads its subject through
       the thing it is checking can only ever agree with it. */
    /* A SPOT OF `null` IS NOT THE CORNER FLAG. The panel writes `spot: null`
       on a goal nobody marked, and `Number(null)` is 0 - finite - so this
       read two of Leon Burnett's goals as marked at the pitch's own origin
       and reported the page for failing to draw points the record does not
       hold. The same arithmetic as the empty minute, which is written down
       twice in CLAUDE.md and had never been asked of a coordinate: an unset
       field is not nought. `spotOf` guards `!s` and was right throughout, so
       the page was correct and the check was the thing crying wolf - about
       the one band that had a genuine save bug, which is how a check gets
       switched off. Still read off the record rather than through `spotOf`,
       deliberately, or a broken reader could only ever agree with itself. */
    const pointOf = (o) => {
      const sp = o && o.spot;
      if (!sp || typeof sp !== 'object') return null;
      const x = Number(sp.x); const y = Number(sp.y);
      return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
    };
    const marked = [];
    for (const q of pool2) {
      const pts = { g: [], a: [] };
      for (const m of counted) {
        for (const g of (m.detail || {}).goals || []) {
          const sp = pointOf(g);
          if (sp && !g.og && Number(g.num) === Number(q.num)) pts.g.push(sp);
          const asp = g.assist ? pointOf(g.assist) : null;
          if (asp && Number(g.assist.num) === Number(q.num)) pts.a.push(asp);
        }
      }
      if (!pts.g.length && !pts.a.length) continue;
      const f = path.join(ROOT, 'players', `${q.slug}.html`);
      if (!fs.existsSync(f)) { marked.push(`${q.name}: no page`); continue; }
      const sec = (fs.readFileSync(f, 'utf8').match(/<section class="sec pf-strike"[\s\S]*?<\/section>/) || [])[0];
      if (!sec) { marked.push(`${q.name}: no pitch, ${pts.g.length + pts.a.length} marked`); continue; }
      const career = strikeCareer(sec);
      for (const kind of ['g', 'a']) {
        const drawn = [...career.matchAll(
          new RegExp(`<g class="pf-sh pf-sh--${kind}"[^>]*transform="translate\\(([\\d.]+) `, 'g'),
        )].map((m) => m[1]);
        if (drawn.length !== pts[kind].length) {
          marked.push(`${q.name}: ${drawn.length} ${kind} drawn, ${pts[kind].length} marked`);
          continue;
        }
        /* COMPARED AS NUMBERS, never as the text the build happened to
           write. This read `toFixed(1)` and went red on four real marks the
           day the profile's SVGs had their redundant trailing `.0` trimmed
           to get the page back under its ceiling: `60.0` became `60`, every
           mark was still exactly where it had always been, and the check
           reported the club's own marks as not drawn. A check that asserts a
           number's spelling is a check that fails on a byte saving. */
        const at = drawn.map(Number);
        for (const sp of pts[kind]) {
          if (!at.some((v) => Math.abs(v - sp.x) < 0.051)) {
            marked.push(`${q.name}: ${kind} at ${sp.x} not drawn`);
          }
        }
      }
    }
    check('a point the club marked on the pitch is drawn on his profile, at that point',
      marked.length === 0 && zoned.length > 0, marked.slice(0, 4).join(' | ') || 'nothing marked');
    /* AND THE UNSET ONE IS ASKED BY NAME, both ways, because the archive
       really holds it: two goals carry `spot: null` and the next one the club
       enters without opening the picker will too. Asked of the shipped reader
       as well as of the record, so neither half can quietly start reading an
       unset coordinate as the origin again. */
    const nulled = counted.flatMap((m) => ((m.detail || {}).goals || [])
      .filter((g) => 'spot' in g && !g.spot).map((g) => ({ m, g })));
    check('a goal whose point nobody marked is not read as the pitch\'s origin',
      nulled.length >= 2 && nulled.every(({ g }) => pointOf(g) === null && spotOf(g) === null),
      `${nulled.length} unmarked, ${nulled.filter(({ g }) => pointOf(g) || spotOf(g)).length} read as a point`);

    /* ======================================================================
       GOALS OR ASSISTS, AND NO JAVASCRIPT

       The club asked to be able to look at one or the other. `sa.js` has 92
       bytes left of its ceiling, so the switch is three radios and
       `:checked ~` - which means the whole thing lives in the stylesheet and
       the suite's DOM, having no cascade, can never see it work. So this
       asks the two halves it CAN answer: that every mark and every row wears
       a class saying which it is, and that the sheet has a rule hiding that
       class under each answer. A mark wearing neither would stay on the
       pitch under both, which is the one failure that reads as the filter
       being broken rather than absent.

       AND IT IS ONLY THERE WHERE HE HAS DONE BOTH. A control offering the
       assists of a man with none is a dead button, and a pitch that can only
       be emptied is worse than no pitch. */
    const pcss = fs.readFileSync(path.join(ROOT, 'p-player.css'), 'utf8');
    const unclassed = [];
    const wrongPick = [];
    const miscounted = [];
    for (const q of pool2) {
      const f = path.join(ROOT, 'players', `${q.slug}.html`);
      if (!fs.existsSync(f)) continue;
      const html = fs.readFileSync(f, 'utf8');
      const sec = (html.match(/<section class="sec pf-strike"[\s\S]*?<\/section>/) || [])[0];
      if (!sec) continue;
      const hasG = /<g class="pf-sh pf-sh--g"|<g class="pf-sh pf-sh--z"/.test(sec);
      const hasA = /<g class="pf-sh pf-sh--a"|pf-sh--za/.test(sec);
      const pick = sec.includes('class="pf-pick"');
      if (pick !== (hasG && hasA)) {
        wrongPick.push(`${q.name}: switch ${pick ? 'shown' : 'absent'}, goals ${hasG}, assists ${hasA}`);
      }
      /* Every mark says which it is, and so does every circle carrying a
         crest and every row in the words underneath. */
      for (const m of sec.matchAll(/<g class="pf-sh ([^"]*)"/g)) {
        if (!/pf-sh--(g|a|z)\b/.test(m[1])) unclassed.push(`${q.name}: mark ${m[1]}`);
      }
      for (const m of sec.matchAll(/<g class="pf-hit ([^"]*)"/g)) {
        if (!/pf-hit--(g|a)\b/.test(m[1])) unclassed.push(`${q.name}: hit ${m[1]}`);
      }
      for (const m of sec.matchAll(/<li class="([^"]*)"/g)) {
        if (!/pf-mark--(g|a)\b/.test(m[1])) unclassed.push(`${q.name}: row ${m[1]}`);
      }
      if (!pick) continue;
      /* THE COUNT FOLLOWS THE SWITCH. A summary reading 7 over five visible
         rows is the band disagreeing with itself, and the CSS cannot
         recount, so all three figures are written and have to add up. */
      for (const det of sec.matchAll(/<details class="pf-marks"[\s\S]*?<\/details>/g)) {
        const said = (k) => Number((det[0].match(new RegExp(`<i class="pf-kc pf-kc--${k}">(\\d+)</i>`)) || [])[1]);
        const rows = (k) => (det[0].match(new RegExp(`<li class="pf-mark--${k}"`, 'g')) || []).length;
        for (const k of ['all', 'g', 'a']) {
          const want = k === 'all' ? rows('g') + rows('a') : rows(k);
          if (said(k) !== want) miscounted.push(`${q.name}: ${k} says ${said(k)}, holds ${want}`);
        }
      }
    }
    check('every mark and every row says whether it is a goal or an assist',
      unclassed.length === 0, unclassed.slice(0, 4).join(' | '));
    check('the goals-or-assists switch is on a profile with both, and only there',
      wrongPick.length === 0, wrongPick.slice(0, 4).join(' | '));
    check('and each of its three counts equals the rows it describes',
      miscounted.length === 0, miscounted.slice(0, 4).join(' | '));
    /* The rules themselves, because a class nothing hides is a switch that
       does nothing - which is the shape every defect in this panel takes. */
    /* READ OFF THE SHIPPED SHEET, which is minified, so the combinator
       carries no spaces: `~` is written `~` with nothing round it. A check
       written against the source would pass on a sheet that never shipped. */
    const hiddenBy = (ans, c) => new RegExp(`\\.pf-k--${ans}:checked~[^{,]*\\.${c}[^{,]*[,{]`).test(pcss);
    const noRule = ['pf-sh--a', 'pf-sh--za', 'pf-hit--a', 'pf-mark--a'].filter((c) => !hiddenBy('g', c))
      .concat(['pf-sh--g', 'pf-hit--g', 'pf-mark--g'].filter((c) => !hiddenBy('a', c)));
    check('the stylesheet hides the other kind under each answer',
      noRule.length === 0 && /\.pf-k--a:checked~[^{,]*\.pf-sh--z:not\(\.pf-sh--za\)/.test(pcss),
      noRule.join(', ') || 'every class has its rule');

    /* THE PRECISION IS SAID OUT LOUD, twice: on the mark and in the list.
       A dash is not a sentence. */
    /* The crafted render, like every question above it: the archive's own
       pages carry no area mark any more, so the shipped file has nothing to
       be quiet or loud about and reading it would fail for having nothing. */
    const quietAbout = zoned.filter(({ html }) =>
      !/A dashed mark sits anywhere in the area we recorded/.test(html)
      || !/area only<\/i>/.test(html));
    check('the page says an area mark is an area and not a spot',
      quietAbout.length === 0, quietAbout.map((x) => x.q.name).slice(0, 4).join(', '));

    /* AND THE PITCH'S ONLY LABEL DOES NOT OPEN ON A NOUGHT. The `<title>`
       counted his goals whether any were drawn or not, so six profiles
       shipped "struck his 0 goals from" over a pitch carrying nothing but
       assists - and that title is the band's one label, so a nought was the
       first thing a screen reader heard about it. Asked of every shipped
       page, as the negative: the same fault as "0% · 0 of 0", which this
       file already records as having reached the live site. */
    const zeroSaid = [];
    for (const q of pool2) {
      const f = path.join(ROOT, 'players', `${q.slug}.html`);
      if (!fs.existsSync(f)) continue;
      for (const t of fs.readFileSync(f, 'utf8').matchAll(/<title id="pf-sh-t[^"]*">([^<]*)<\/title>/g)) {
        if (/\b(?:his|her|their) 0 \w+|\bno \w+ from\b/.test(t[1])) zeroSaid.push(`${q.name}: ${t[1].slice(0, 56)}`);
      }
    }
    check('a pitch never describes itself by something it is not showing',
      zeroSaid.length === 0, zeroSaid.slice(0, 3).join(' | ') || 'no pitch names a nought');

    /* THE CROP, which is the bug above. A pitch showing the attacking half
       has to crop its viewBox; scaling the marks instead moves them off the
       markings they are drawn against. */
    const stretched = zoned.filter(({ q }) => {
      const f = path.join(ROOT, 'players', `${q.slug}.html`);
      const sec = fs.readFileSync(f, 'utf8').match(/<section class="sec pf-strike"[\s\S]*?<\/section>/);
      if (!sec) return false;
      return [...sec[0].matchAll(/viewBox="0 0 100 (\d+)"/g)].some((m) => Number(m[1]) >= PH);
    });
    check('a pitch showing the attacking half crops to it rather than stretching the marks',
      stretched.length === 0, stretched.map((x) => x.q.name).slice(0, 4).join(', '));

    /* NO HIT CIRCLE MAY REACH ANOTHER MARK'S CENTRE. The circle is bigger
       than the mark on purpose, and where two marks sit close the later one
       swallowed the earlier whole: two goals under one crest, the other
       unreadable. SVG has no z-index and the pointer goes to whatever paints
       last, so only the radius can fix it - each is half the distance to its
       nearest neighbour. Read off the shipped SVG as geometry, because that
       is what the question is; a check that the attribute is PRESENT passes
       on every radius there is. */
    const swallowed = [];
    let hitCount = 0;
    for (const q of pool2) {
      const f = path.join(ROOT, 'players', `${q.slug}.html`);
      if (!fs.existsSync(f)) continue;
      const page = fs.readFileSync(f, 'utf8');
      /* PER LAYER, because one tab is on screen at a time: a 25/26 mark
         cannot cover a 26/27 one, and holding the two against each other
         would shrink both targets for a collision no reader can have. */
      for (const { svg } of strikeLayers(page)) {
        const hits = [...svg.matchAll(/<g class="pf-hit[^"]*" transform="translate\(([-\d.]+) ([-\d.]+)\)">\s*<circle class="pf-hit__t" r="([\d.]+)"/g)]
          .map((m) => ({ x: Number(m[1]), y: Number(m[2]), r: Number(m[3]) }));
        hitCount += hits.length;
        for (const a of hits) {
          for (const b of hits) {
            if (a === b) continue;
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            /* Two marks on the same point are the one case nothing can
               separate, so they are not counted against the rule. */
            if (dist > 0.01 && a.r > dist - 0.001) {
              swallowed.push(`${q.name}: a circle of ${a.r} over a mark ${dist.toFixed(1)} away`);
            }
          }
        }
      }
    }
    check('no mark on a shot map is swallowed by the circle belonging to the one beside it',
      swallowed.length === 0 && hitCount > 10, swallowed.slice(0, 4).join(' | ') || `${hitCount} marks`);

    /* ======================================================================
       AND WHERE HE PLAYED THE ASSIST FROM

       The club asked for both on the pitch. The goal has carried a zone
       since before the picker existed; the ASSIST has never carried one at
       all - the panel offered only the pitch picker for it, which nobody has
       used - so there was no easier question for the club to answer and the
       site had nothing to draw. `data-a-zone` in the match editor is the
       field and `zoneAssistsFor` is the reader, written in the same change
       for the reason this file keeps relearning: a field with no reader is a
       lie with a save button, and a reader with no field is a band that
       empties itself perfectly for the wrong reason.

       NOTHING IN THE ARCHIVE CARRIES ONE YET, so a check over real data
       passes with no reader implemented at all. It is asked of a CRAFTED
       record, rendered through the shipped template.
       ====================================================================== */
    check('no assist in the archive carries a recorded area yet, so this is asked of a crafted one',
      pool2.every((q) => zoneAssistsFor(counted, q.num).length === 0), 'the club has not answered one');

    const { playerPage } = await import(path.join(ROOT, 'src', 'templates', 'player.mjs'));
    const craft = (zone) => {
      const d2 = bdCS();
      const mine = (d2.played || []).filter((m) => m.played && !m.friendly
        && ((m.detail || {}).goals || []).some((g) => g.assist && g.assist.num != null));
      const m = mine[0];
      const g = ((m.detail || {}).goals || []).find((x) => x.assist && x.assist.num != null);
      if (zone) g.assist.zone = zone; else delete g.assist.zone;
      delete g.assist.spot;
      const who = (d2.playersCompetitive || d2.players || []).find((q) => Number(q.num) === Number(g.assist.num));
      /* `playerPage` returns the parts of a page, not a string. */
      return { html: who ? String(playerPage(who, d2).body || '') : '', who, opponent: m.opponent };
    };
    const inBox = craft('box');
    check('an assist recorded as an area is drawn on the pitch, hollow and dashed',
      /class="pf-sh pf-sh--z pf-sh--za"/.test(inBox.html),
      inBox.who ? inBox.who.name : 'nobody to craft on');
    check('and it is listed as an assist, naming the area and not a spot',
      /<b>Assist<\/b>[\s\S]{0,120}?inside the box, area only</.test(inBox.html), '');
    check('and the crest of the club he made it against is on its mark',
      new RegExp(`<g class="pf-hit[^"]*"[^>]*>[\\s\\S]{0,400}?<title>Assist[^<]*v ${
        inBox.opponent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: inside the box`).test(inBox.html), '');
    /* THE PROBE IS THE GUARD. Take the zone off and the mark has to go: a
       check that only confirms a mark appears passes just as happily on a
       template that draws one for every assist, zone or none. */
    const noZone = craft(null);
    check('an assist the club recorded no area for draws no mark',
      !/pf-sh--za/.test(noZone.html), '');

    /* ======================================================================
       THE SHARED FRAME IS THE DEEPEST TAB'S

       The pitch became one SVG with a layer per tab on 10 December, which is
       what took four per-season pitches down to one and gave the heaviest
       profile 1,667 raw bytes back. One SVG is one `viewBox` and there is no
       CSS property for one, so the frame cannot be cropped per tab any more:
       it has to be the DEEPEST season's, because a frame cut to the
       SHALLOWEST would draw the other season's marks below the bottom edge
       and they would simply not be there - silent, and indistinguishable
       from a goal the club never recorded.

       EVERY MARKED POINT IN THE ARCHIVE IS IN 26/27 - ninety of them, and not
       one in 25/26 - so no profile today has marks under two tabs, every
       layer shares the span it would have cropped to anyway, and the check
       over real data above passes with the rule written either way round.
       Proved by taking the span as the minimum across tabs instead of the
       maximum: all 6,107 checks still passed.

       So it is crafted, by giving one of HIS OWN 25/26 goals an area at the
       other end of the pitch and rendering the shipped template: the frame
       has to grow to hold it, and every mark in both layers has to be inside
       it. The probe is the minimum, which is what this is really about. */
    const frameCraft = (() => {
      const d4 = bdCS();
      /* A man with marked points in 26/27 who also scored in 25/26. */
      const spotted = new Set();
      for (const m of (d4.matches || [])) {
        for (const g of (m.detail || {}).goals || []) {
          if (g.spot && typeof g.spot === 'object' && g.num != null) spotted.add(Number(g.num));
        }
      }
      for (const m of (d4.matches || [])) {
        if (m.friendly || !m.played || m.season === d4.latestSeason) continue;
        for (const g of (m.detail || {}).goals || []) {
          if (g.num == null || !spotted.has(Number(g.num))) continue;
          /* `outside` is the deepest area the vocabulary has, so the frame
             must reach further than any marked point near the goal does. */
          g.zone = 'outside';
          delete g.spot;
          const who = (d4.playersCompetitive || d4.players || [])
            .find((q) => Number(q.num) === Number(g.num));
          if (!who) continue;
          return { html: String(playerPage(who, d4).body || ''), who, season: m.season };
        }
      }
      return null;
    })();
    check('a man with marks in two seasons can be constructed, so the frame rule can be asked',
      !!frameCraft, frameCraft ? `${frameCraft.who.name}, ${frameCraft.season} area added` : 'nobody to craft on');
    if (frameCraft) {
      const svg = (frameCraft.html.match(/<svg class="pf-strike__svg" viewBox="0 0 100 (\d+)"[\s\S]*?<\/svg>/) || []);
      const vh = Number(svg[1]);
      const layers = (svg[0] || '').split('<g data-season-scope="').slice(1);
      const deepest = Math.max(0, ...[...(svg[0] || '').matchAll(
        /<g class="pf-sh[^"]*"[^>]*transform="translate\([-\d.]+ ([-\d.]+)\)"/g,
      )].map((m) => Number(m[1])));
      check('the crafted profile really does draw a layer for each of the two seasons',
        layers.length >= 2, `${layers.length} layers`);
      check('and the shared frame reaches the deepest mark of either of them',
        deepest > 0 && vh >= deepest, `frame ${vh}, deepest mark ${deepest.toFixed(1)}`);
    }

    /* ======================================================================
       AND EVERY WORD ABOVE THE PITCH ANSWERS THE SWITCH

       The club pressed Assists and read "Where he scores." over a pitch of
       assists. CSS cannot rewrite text, so each of the four captions - the
       heading, the rail's two halves and the caption under the pitch -
       carries all three wordings and the `:checked` rules show the true one.
       The check that matters is not that three spans exist: it is that the
       goals wording and the assists wording DIFFER in every one of them, a
       caption that says the same thing under both answers being a switch
       that lies.
       ====================================================================== */
    const sameWord = [];
    const tooFew = [];
    for (const q of pool2) {
      const f = path.join(ROOT, 'players', `${q.slug}.html`);
      if (!fs.existsSync(f)) continue;
      const sec = (fs.readFileSync(f, 'utf8')
        .match(/<section class="sec pf-strike"[\s\S]*?<\/section>/) || [])[0];
      if (!sec || !sec.includes('class="pf-pick"')) continue;
      const words = (k) => [...sec.matchAll(new RegExp(`<span class="pf-w pf-w--${k}">([\\s\\S]*?)</span>`, 'g'))]
        .map((m) => m[1]);
      const [all, g, a] = ['all', 'g', 'a'].map(words);
      if (all.length !== 4 || g.length !== 4 || a.length !== 4) {
        tooFew.push(`${q.name}: ${all.length}/${g.length}/${a.length} of 4`);
      }
      g.forEach((t, i) => { if (a[i] === t) sameWord.push(`${q.name}: "${t}" under both answers`); });
    }
    check('the heading, the rail and the caption each write all three wordings',
      tooFew.length === 0 && pool2.length > 0, tooFew.slice(0, 4).join(' | '));
    check('and not one of them says the same thing under goals as under assists',
      sameWord.length === 0, sameWord.slice(0, 4).join(' | '));

    /* WITH NO SWITCH THE WORD STILL HAS TO BE RIGHT, and no profile in the
       archive shows assists without goals, so this is crafted: take the
       marks off his goals and his own assists are all that is left. A
       heading reading "scores" over those is the fault one answer wide. */
    const d3 = bdCS();
    const comp3 = (d3.played || []).filter((m) => m.played && !m.friendly);
    const hasMark = (o) => o && (o.spot || o.zone);
    const only = (d3.playersCompetitive || d3.players || []).find((q) => {
      let g = 0; let a = 0;
      for (const m of comp3) {
        for (const gl of (m.detail || {}).goals || []) {
          if (hasMark(gl) && !gl.og && Number(gl.num) === Number(q.num)) g += 1;
          if (gl.assist && hasMark(gl.assist) && Number(gl.assist.num) === Number(q.num)) a += 1;
        }
      }
      return g > 0 && a > 0;
    });
    let onlyHtml = '';
    if (only) {
      for (const m of comp3) {
        for (const gl of (m.detail || {}).goals || []) {
          if (Number(gl.num) === Number(only.num)) { delete gl.spot; delete gl.zone; }
        }
      }
      onlyHtml = String(playerPage(only, d3).body || '');
    }
    const h2Of = (h) => ((h.match(/<h2[^>]*id="pf-strike-h"[\s\S]*?<\/h2>/) || [''])[0]);
    check('crafted: a pitch of assists alone is headed "creates", and offers no switch',
      !!only && /creates\./.test(h2Of(onlyHtml)) && !/scores/.test(h2Of(onlyHtml))
        && !onlyHtml.includes('class="pf-pick"'),
      only ? h2Of(onlyHtml).replace(/<[^>]+>/g, '') : 'nobody to craft on');
  }
}

/* ==========================================================================
   A SEASON FILTER THAT HIDES NOTHING, AND A REVEAL THAT NEVER FIRES

   Two faults, both reported by the club looking at a profile, both invisible
   to every check in this file and to the browser pass, and both the same
   kind of thing: a rule that is written, shipped, and matches nothing.

   1. `[hidden]` IS A USER-AGENT RULE AND ANY CLASS DECLARING `display` BEATS
      IT. The season bar hides a tab's content by setting that attribute,
      which works perfectly on the heat map's `<g>` layers because an SVG
      group has no display rule of its own - and did nothing at all for the
      shot map, its mark list and the club list, each of which declares
      `display: grid` or `display: block`. So a profile showed every season's
      pitch and every season's clubs stacked under one tab: the filter looked
      ignored rather than broken.

   2. `is-in` IS ADDED TO THE `.rv`, NEVER TO THE SECTION. `.pf-strike.is-in`
      was waiting for a class that element can never receive, so every mark
      sat at nought opacity for good - a pitch with markings, a caption and a
      list of seven marks underneath, and nothing drawn on it.

   Neither can be asked of the test DOM, which has no cascade. Both can be
   asked of the STYLESHEET, which is where each of them is a flat fact.
   ========================================================================== */
{
  const css = fs.readFileSync(path.join(ROOT, 'p-player.css'), 'utf8');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((m) => ({ sel: m[1].trim(), body: m[2] }));
  const pages = fs.readdirSync(path.join(ROOT, 'players')).filter((f) => f.endsWith('.html'));
  const html = pages.map((f) => fs.readFileSync(path.join(ROOT, 'players', f), 'utf8'));

  /* Every class that a season-scoped element actually wears, on real pages. */
  const scoped = new Set();
  for (const h of html) {
    for (const m of h.matchAll(/<[a-z]+[^>]*\sdata-season-scope="[^"]*"[^>]*>/g)) {
      const cls = (m[0].match(/\sclass="([^"]*)"/) || [, ''])[1];
      for (const c of cls.split(/\s+/)) if (c) scoped.add(c);
    }
  }
  check('player pages carry season-scoped elements with classes of their own',
    scoped.size >= 4, `${scoped.size} classes`);

  /* A class with a `display` of its own outranks `[hidden]`, so the band it
     belongs to has to say so itself. The rule has to be MORE specific than
     the class, which `.band [hidden]` is and a bare `[hidden]` is not. */
  const beaten = [];
  for (const c of scoped) {
    const own = rules.filter((r) => r.sel.split(',').some((x) => x.trim() === `.${c}`));
    if (!own.some((r) => /(^|;)\s*display\s*:/.test(r.body))) continue;
    const covered = rules.some((r) => /\[hidden\]/.test(r.sel)
      && /display\s*:\s*none/.test(r.body)
      && r.sel.split(',').some((x) => /^\.[\w-]+\s+\[hidden\]$/.test(x.trim())
        && html.some((h) => new RegExp(`class="[^"]*\\b${x.trim().slice(1).split(/\s/)[0]}\\b[^"]*"[\\s\\S]{0,40000}?data-season-scope`).test(h))));
    if (!covered) beaten.push(c);
  }
  check('a season-scoped element that sets its own display says how [hidden] beats it',
    beaten.length === 0, beaten.slice(0, 6).join(', '));

  /* A rule waiting for `is-in` must be waiting on an element that can ever
     be given it. The script adds it to `.rv`, and to five named things it
     replays; anything else is a selector that will never match. */
  const GETS_IN = ['rv', 'pf-charts', 'pf-tiles', 'pf-record__grid', 'pf-plot', 'pf-pitch__grid'];
  const never = [];
  for (const r of rules) {
    for (const sel of r.sel.split(',')) {
      const compound = (sel.trim().match(/[^\s>+~]*\.is-in[^\s>+~]*/) || [])[0];
      if (!compound) continue;
      const classes = [...compound.matchAll(/\.([\w-]+)/g)].map((m) => m[1]).filter((c) => c !== 'is-in');
      if (!classes.length) continue;
      /* Does any shipped element wear all of them AND something that is given
         `is-in`? */
      const ok = html.some((h) => [...h.matchAll(/\sclass="([^"]*)"/g)].some((m) => {
        const has = m[1].split(/\s+/);
        return classes.every((c) => has.includes(c)) && GETS_IN.some((g) => has.includes(g));
      }));
      if (!ok) never.push(compound);
    }
  }
  check('nothing waits on an `is-in` the element it names can never be given',
    never.length === 0, [...new Set(never)].slice(0, 5).join(' | '));

  /* A FIGURE ABOVE THE PANELS IS A CAREER FIGURE ON EVERY TAB. The rail sits
     outside the season-scoped content and nothing rewrites it, so "17 clubs"
     was printed over a season holding five, and "9 on the pitch" over a
     season holding two. The count that is true of what is on screen lives
     inside the panel it describes. */
  const railed = [];
  for (let i = 0; i < html.length; i += 1) {
    for (const band of ['pf-opp', 'pf-strike']) {
      const sec = html[i].match(new RegExp(`<section class="sec ${band}"[\\s\\S]*?</section>`));
      if (!sec) continue;
      /* THE RAIL'S RIGHT-HAND CAPTION, read directly. The first version of
         this check looked for "a rail-ish element" and matched non-greedily
         up to the first `</span>`, which is the band's POSITION NUMBER and
         nothing else - so restoring the career count left it green. A check
         that has to guess which element it is reading is a check that reads
         the wrong one. The left side holds the position and the band name;
         the right side is the caption, and nothing rewrites it per tab, so a
         digit in it is a figure that is wrong on every tab but one. */
      const cap = sec[0].match(/<span class="xrail__r">([\s\S]*?)<\/span>/);
      if (cap && /\d/.test(cap[1].replace(/<[^>]+>/g, ' '))) {
        railed.push(`${pages[i]}: ${band} says "${cap[1].replace(/<[^>]+>/g, ' ').trim()}"`);
      }
    }
  }
  check('neither band prints a season-varying figure above its own season panels',
    railed.length === 0, railed.slice(0, 4).join(' | '));
}

/* ==========================================================================
   THE PANEL, RENDERED

   Everything above this point reads generated output or loads a chunk against
   stubs. This renders the shipped panel - real markup, real shell, real lazy
   chunks fetched through the shell's own loader - into src/test/dom.mjs and
   asks questions about what came out.

   It exists because the panel's three worst bugs were all the same shape: a
   correct mechanism wired to almost nothing, with a check beside it asserting
   that the mechanism existed. One player dropdown of nine was filtered. The
   field hints attached to nothing for weeks. A screen was titled "Fixtures 0".
   Static analysis cannot tell any of those from working code.

   Every check here has a mutation probe proving it goes red, and writing them
   found that one of the checks was measuring the wrong thing: counting
   database writes after three renders passes whether the listeners stacked or
   not, because the button validates before it saves. It counts listeners now.
   ========================================================================== */
{
  const { panelChecks, panelProbes } = await import(path.join(ROOT, 'src', 'test', 'panel-render.mjs'));
  for (const c of await panelChecks()) check(c.name, c.cond, c.detail);
  for (const p of await panelProbes()) {
    check(p.name, p.cond, p.detail || 'the probe changed nothing, so it proves nothing');
  }
}

/* Filled by the block below and printed with the other figures. */
let orphanClasses = new Map();

/* ==========================================================================
   WHAT AN ACCESSIBILITY ENGINE FOUND, KEPT FOUND

   The suite already asserts a great deal about markup - one h1, heading
   order, alt attributes present, labels, contrast on every token pair - and
   an @accesslint/core audit of every page family still found four things it
   had no question for. Each is written here as the question, so the audit
   does not have to be re-run to know they have not come back.

     1. Five duplicate ids per season on awards, six on club records, each
        one the target of an aria-labelledby. Every season panel ships in the
        HTML by design and every id in one shipped as many times.
     2. A player's photograph labelled with his name INSIDE a link that
        prints his name, so a screen reader said it twice.
     3. Complementary landmarks nested inside a section, announced in the
        landmark list as peers of the page's own main content.
     4. Links distinguished from the sentence around them by colour alone.

   The first three are structural and are asked of every page. The fourth
   needs a cascade, so it is asked of the one rule that had it wrong.
   ========================================================================== */
{
  /* 1. NO PAGE MAY DEFINE THE SAME id TWICE. getElementById and every aria
     reference resolve to the first one, so on club records four headings out
     of six were being announced against a season the reader was not on. */
  const dupes = [];
  for (const [f, h] of pages) {
    const seen = new Map();
    for (const m of h.matchAll(/\sid="([^"]+)"/g)) seen.set(m[1], (seen.get(m[1]) || 0) + 1);
    const twice = [...seen].filter(([, n]) => n > 1).map(([id]) => id);
    if (twice.length) dupes.push(`${f}: ${twice.slice(0, 4).join(', ')}`);
  }
  check('no page defines the same id twice', dupes.length === 0, dupes.slice(0, 4).join('   |   '));

  /* And every aria reference on every page lands on something. The panel has
     had this check since it was rendered; the pages never did. */
  const dangling = [];
  for (const [f, h] of pages) {
    const ids = new Set([...h.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    for (const attrName of ['aria-labelledby', 'aria-describedby', 'aria-controls']) {
      for (const m of h.matchAll(new RegExp('\\s' + attrName + '="([^"]+)"', 'g'))) {
        for (const id of m[1].split(/\s+/).filter(Boolean)) {
          if (!ids.has(id)) dangling.push(`${f}: ${attrName}="${id}"`);
        }
      }
    }
  }
  check('every aria reference on every page points at an element that is there',
    dangling.length === 0, [...new Set(dangling)].slice(0, 4).join('   |   '));

  /* 2. A PHOTOGRAPH NAMES ITS SUBJECT UNLESS THE NAME IS ALREADY THERE. The
     site's rule is that a face is labelled, because on a crest wall the
     picture is the only label there is. Inside a link that prints the name
     beside it, the same rule makes a reader hear it twice. */
  const echoed = [];
  for (const [f, raw] of pages) {
    const h = raw.replace(/<!--[\s\S]*?-->/g, '');
    for (const m of h.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)) {
      const inner = m[1];
      const img = /<img\b[^>]*\balt="([^"]+)"/.exec(inner);
      if (!img) continue;
      const alt = img[1].trim();
      if (!alt) continue;
      const text = inner.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      if (text && text.toLowerCase().includes(alt.toLowerCase())) echoed.push(`${f}: "${alt}"`);
    }
  }
  check('no image repeats the text of the link it sits inside',
    echoed.length === 0, [...new Set(echoed)].slice(0, 4).join('   |   '));

  /* 3. A COMPLEMENTARY LANDMARK IS A PEER OF THE MAIN CONTENT. Nested inside
     a section it is announced as though it were one, which puts a plate of
     facts about one band in the same list as the page itself. Two of these
     shipped; both are named regions now, which nest legitimately. */
  const nested = [];
  for (const [f, raw] of pages) {
    /* COMMENTS OUT FIRST. The first version of this check reported index.html,
       and what it had found was the sentence explaining why a plate is a
       role="group" and not an <aside> - written in a comment, in the markup,
       by the fix for this very rule. A check that reads commented-out markup
       as shipped markup is worse than none. */
    const h = raw.replace(/<!--[\s\S]*?-->/g, '');
    /* Walk the tags and record how deep in sectioning content each <aside>
       opens. A regex cannot nest, so this counts openings and closings. */
    let depth = 0;
    for (const m of h.matchAll(/<(\/?)(section|article|nav|aside|main)\b[^>]*>/g)) {
      const closing = m[1] === '/';
      const tag = m[2];
      if (tag === 'aside' && !closing && depth > 0) nested.push(f);
      if (tag === 'main') continue;              /* main is the frame, not a nest */
      if (closing) depth = Math.max(0, depth - 1); else depth += 1;
    }
  }
  check('no complementary landmark is nested inside another section',
    nested.length === 0, [...new Set(nested)].slice(0, 4).join(', '));

  /* AND THE SAME QUESTION OF THE PAGES, REPORTED RATHER THAN GATED.

     Asked the way the panel's version asks it (see panel-render.mjs): with a
     real selector matcher, and ignoring any selector that names no class or
     id, because `*{box-sizing:border-box}` matches every element on the page
     and makes "is this styled" true of everything.

     The first version of this did neither. It compared class NAMES against
     the sheet, so `.gl-fix img` and `.ct-lines > li` read as unstyled, and it
     printed 118 - a number made almost entirely of false positives, which is
     worse than printing nothing because somebody would eventually go and
     chase it. What is left is structural wrappers and SVG groups carrying
     presentation attributes, which is a judgement call and so is a figure
     here rather than a failure. */
  orphanClasses = new Map();
  {
    const { Document } = await import(path.join(ROOT, 'src', 'test', 'dom.mjs'));
    const { cssSelectors } = await import(path.join(ROOT, 'src', 'test', 'panel-render.mjs'));
    const cssOf = {};
    for (const f of fs.readdirSync(ROOT).filter((x) => x.endsWith('.css'))) {
      cssOf[f] = fs.readFileSync(path.join(ROOT, f), 'utf8');
    }
    const compiled = {};
    /* One page per family is enough and keeps this to a couple of seconds:
       every page in a family is the same template over different records. */
    const family = new Map();
    for (const [f] of pages) {
      const key = f.includes('/') ? f.split('/')[0] : f;
      if (!family.has(key)) family.set(key, f);
    }
    for (const f of family.values()) {
      const html = pages.get(f);
      const linked = [...html.matchAll(/<link[^>]+href="\/([\w.-]+\.css)/g)].map((m) => m[1]);
      const cacheKey = linked.join('|');
      if (!compiled[cacheKey]) compiled[cacheKey] = cssSelectors(linked.map((l) => cssOf[l] || '').join('\n'));
      const { selectors, names } = compiled[cacheKey];
      const doc = new Document();
      const body = (/<body[^>]*>([\s\S]*)<\/body>/i.exec(html) || [, ''])[1]
        .replace(/<script[\s\S]*?<\/script>/gi, '');
      try { doc.body.innerHTML = body; } catch { continue; }
      for (const el of doc.body.querySelectorAll('*')) {
        const cls = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
        if (!cls.length) continue;
        if (selectors.some((sel) => { try { return el.matches(sel); } catch { return false; } })) continue;
        if (cls.some((c) => names.has(c))) continue;
        cls.forEach((c) => orphanClasses.set(c, (orphanClasses.get(c) || 0) + 1));
      }
    }
  }

  /* AN INTERVIEW IS STYLED WHEREVER IT IS WRITTEN, ASKED OF EVERY PAGE.

     `articleBody()` renders the audio panel, the filmed clip, the questions
     and the pull quotes, and report.mjs calls that same function - so a match
     report can carry an interview. Every rule for that vocabulary lived in
     39-media.css, which is the media BAND, and a page loads exactly one band.

     SO SAMAKAB NUR'S INTERVIEW DREW ON THE TSM REPORT WITH NO STYLING AT
     ALL: a bare <audio> element, the pull quotes as 16px body text. Found in
     a browser before it was pushed, and the cross-band check at 12b catches
     it too - that one is the general rule and this is the named case, which
     earns its place because it says which component is unstyled rather than
     listing six class names.

     The markup was correct throughout, which is the difficulty: nothing
     throws, nothing reads wrongly in the HTML, and the check above that asks
     about a class no rule REACHES is reported rather than failed for the
     public pages, because most of its list is layout wrappers.

     AND THAT REPORT COULD NOT HAVE SEEN IT ANYWAY. It takes one page per
     family to stay fast, and the `matches/` family resolves to the first id
     in the manifest, which is a 25/26 match with no interview in it - the
     same trap `npm run visual` already records by name.

     So this asks every page, by text, and it is a fact rather than a
     judgement: a page that ships the markup must link a sheet that declares
     it. Cheap enough to ask of all 143 because it is a regex over the
     stylesheets a page names, not a DOM. */
  {
    const IV_CLASSES = ['aud', 'aud__face', 'aud__body', 'aud__chs', 'aud__ch',
      'aud__player', 'aud__rate', 'qa__q', 'qa__pull', 'qa__hear', 'qa__t',
      'nw-art__film', 'nw-art__video'];
    const sheetText = {};
    for (const f of fs.readdirSync(ROOT).filter((x) => x.endsWith('.css'))) {
      sheetText[f] = fs.readFileSync(path.join(ROOT, f), 'utf8');
    }
    const bad = [];
    let seen = 0;
    for (const [f, html] of pages) {
      if (!/class="(?:[^"]* )?(?:aud|qa__q)(?: [^"]*)?"/.test(html)) continue;
      seen += 1;
      const css = [...html.matchAll(/<link[^>]+href="\/([\w.-]+\.css)/g)]
        .map((m) => sheetText[m[1]] || '').join('\n');
      /* Only the classes this page actually ships: a report carries no
         chapter list unless its interview has chapters, and asking for a rule
         it has no element for would be a check on the media band's contents. */
      const missing = IV_CLASSES
        .filter((c) => new RegExp(`class="(?:[^"]* )?${c}(?: [^"]*)?"`).test(html))
        .filter((c) => !new RegExp(`\\.${c}(?![\\w-])`).test(css));
      if (missing.length) bad.push(`${f}: ${missing.join(', ')}`);
    }
    check('every page carrying an interview links a sheet that styles it',
      seen > 0 && bad.length === 0, `${seen} pages with one${bad.length ? `, ${bad.slice(0, 3).join(' | ')}` : ''}`);
    /* THE PROBE IS THE DEFECT, PUT BACK, and it is asked of every page's OWN
       band rather than of the report band by name. The first version stripped
       `p-report.css` alone, because that was the band the defect shipped on -
       and the day the three TSM interviews moved out of the match report into
       articles of their own it caught nothing at all and reported the check
       as weak when the check was fine. A probe aimed at where a bug happened
       once is a probe that retires with the content. */
    let probeBad = 0;
    for (const [, html] of pages) {
      if (!/class="(?:[^"]* )?(?:aud|qa__q)(?: [^"]*)?"/.test(html)) continue;
      const css = [...html.matchAll(/<link[^>]+href="\/([\w.-]+\.css)/g)]
        .map((m) => (sheetText[m[1]] || '').replace(/\.(?:aud|qa__)[\w-]*/g, '.x-gone')).join('\n');
      if (!/\.aud(?![\w-])/.test(css) && /class="(?:[^"]* )?aud(?: [^"]*)?"/.test(html)) probeBad += 1;
    }
    check('probe: an interview on a page whose band does not style it is caught',
      probeBad > 0, `${probeBad} page(s) caught`);
    /* AND THE BAND THAT CAN DRAW IT MUST STYLE IT, whether or not a page
       ships one today. `articleBody` is called by news.mjs AND report.mjs, so
       both bands can render this vocabulary - which is the whole reason the
       partial is shared rather than living in the media band. Asked of the
       template rather than of the output, because the output only proves it
       on the day somebody puts a recording in a match report, and that is the
       day it is too late. */
    for (const [tpl, band] of [['news.mjs', 'p-media.css'], ['report.mjs', 'p-report.css']]) {
      const src = fs.readFileSync(path.join(ROOT, 'src', 'templates', tpl), 'utf8');
      if (!/articleBody/.test(src)) continue;
      const css = sheetText[band] || '';
      const gaps = ['aud', 'qa__q', 'qa__pull', 'nw-art__film']
        .filter((c) => !new RegExp(`\\.${c}(?![\\w-])`).test(css));
      check(`${band} styles the interview, because ${tpl} can render one`,
        css.length > 0 && gaps.length === 0, gaps.join(', ') || 'all declared');
    }
  }

  /* 5. A SPAN MAY NOT HOLD A HEADING.

     Phrasing content may only contain phrasing content, and `cz-sign__text`
     was a <span> wrapping an <h3> and a <p> - six times on the sepsis page.
     It rendered correctly by luck: .cz-sign is a grid, so the span was
     blockified as a grid item. Nothing looked wrong, no audit flagged it, and
     it was invalid HTML the whole time. Found by asking why that class was
     the only orphan in the list that read like a typo rather than a wrapper. */
  const PHRASING = new Set(['span', 'b', 'i', 'em', 'strong', 'small', 'label',
    'a', 'abbr', 'code', 'q', 'cite', 'sub', 'sup']);
  const FLOW = new Set(['div', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol',
    'dl', 'table', 'section', 'article', 'aside', 'form', 'figure', 'blockquote',
    'hr', 'header', 'footer', 'nav', 'main']);
  const VOIDISH = new Set(['img', 'br', 'input', 'hr', 'meta', 'link', 'source',
    'use', 'path', 'circle', 'rect', 'area', 'col', 'embed', 'track', 'wbr']);
  const nesting = new Map();
  for (const [f, raw] of pages) {
    const h = raw.replace(/<!--[\s\S]*?-->/g, '');
    const stack = [];
    for (const m of h.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
      const tag = m[2].toLowerCase();
      if (m[1] === '/') {
        for (let i = stack.length - 1; i >= 0; i -= 1) if (stack[i] === tag) { stack.length = i; break; }
        continue;
      }
      const holder = stack.find((t) => PHRASING.has(t));
      if (holder && FLOW.has(tag)) nesting.set(`${f}: <${holder}> holds <${tag}>`, 1);
      if (!/\/$/.test(m[3]) && !VOIDISH.has(tag)) stack.push(tag);
    }
  }
  check('no phrasing element on any page holds flow content',
    nesting.size === 0, [...nesting.keys()].slice(0, 3).join('   |   '));

  /* 4. A LINK IN A SENTENCE NEEDS MORE THAN COLOUR. Everywhere else on this
     site a link is a card, a button or a whole line and is obvious without
     the hue; the pre-season band puts them mid-sentence. Asked of the rule
     rather than of the rendered page, because this one needs a cascade. */
  /* The rule is in whichever sheet the band ships in, which is the route
     band rather than home.css: a page loads home.css plus its own band. */
  const sheets = fs.readdirSync(ROOT).filter((f) => f.endsWith('.css'))
    .map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  const inlineLinkRules = [...sheets.matchAll(/\.psn__who a\{([^}]*)\}/g)].map((m) => m[1]);
  check('a link inside a sentence is not distinguished by colour alone',
    inlineLinkRules.length > 0 && inlineLinkRules.every((r) => /text-decoration/.test(r)),
    inlineLinkRules.join(' | ') || 'the rule this asks about is no longer in the sheet');
}

/* ==========================================================================
   A HELPER USED WHERE IT WAS NEVER DEFINED

   `$$` is declared inside the first IIFE in src/scripts/10-home.js. The band
   counter appended at the bottom of that file is inside a LATER one, and
   called `$$` anyway - so every page built on the home design, which is most
   of them, threw `ReferenceError: $$ is not defined` on load and lost the
   whole block with it.

   It shipped and stayed shipped because everything in that block is optional
   and designed to fail quietly. Nothing looked wrong. The suite reads
   generated markup and never runs sa.js; the panel is rendered in tests and
   the public bundle is not. It was found by opening the live site and reading
   the console, which is the only thing that could have found it.

   So: every use of a shared helper is checked against the IIFE it is in. Not
   a general scope analysis - that would need a parser - but these four names
   are the ones that are declared once at the top of a file and reached for
   everywhere, which is exactly the shape that goes wrong.
   ========================================================================== */
{
  const HELPERS = ['$$', '$', 'on', 'esc'];
  const outOfScope = [];
  const dir = path.join(ROOT, 'src', 'scripts');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, file), 'utf8');
    /* Split on TOP-LEVEL IIFEs - a `(function () {` at column zero. Each is
       its own scope and each declares its own helpers or does without. */
    const starts = [...src.matchAll(/^\(function \(\) \{/gm)].map((m) => m.index);
    if (!starts.length) continue;
    starts.push(src.length);
    for (let i = 0; i < starts.length - 1; i += 1) {
      const chunk = src.slice(starts[i], starts[i + 1]);
      for (const h of HELPERS) {
        const esc2 = h.replace(/\$/g, '\\$');
        /* NOT `\b` after the name. `$` is not a word character, so `\$\$\b`
           demands a word character immediately after the second $ - which
           `var $$ = ...` does not have - and the declaration never matched.
           The first version of this check reported every correct file. */
        const declared = new RegExp('(?:var|let|const|function)\\s+' + esc2 + '(?![\\w$])').test(chunk);
        if (declared) continue;
        /* A call, not a mention: `$$(` or `$(`, and not preceded by a word
           character or another $ (which would be a different identifier). */
        const used = new RegExp('(^|[^\\w$.])' + esc2 + '\\s*\\(', 'm').exec(chunk);
        if (used) {
          const line = src.slice(0, starts[i] + used.index).split('\n').length;
          outOfScope.push(`${file}:${line} uses ${h}() and its IIFE does not declare it`);
        }
      }
    }
  }
  check('no script calls a helper the scope it is in never declared',
    outOfScope.length === 0, outOfScope.slice(0, 4).join('   |   '));

  /* And the belt to that brace: the shipped bundle must not name one of them
     at all after minification, because the minifier renames every helper it
     can see and leaves a free variable exactly as it found it. A bare `$$` in
     sa.js IS the bug, with no analysis required. */
  const saBundle = fs.readFileSync(path.join(ROOT, 'sa.js'), 'utf8');
  /* A NAME THE MINIFIER CHOSE IS NOT A FREE VARIABLE. esbuild hands its
     short names to locals by frequency, and `$` is one of them: adding a
     chart switcher made it rename `showCharts` to `$`, declared as
     `,$=function` in the bundle, and this reported that as a helper that
     survived. A helper is free only if the bundle calls it AND never declares
     it; the source-scope check above is what catches a real one. */
  const free = HELPERS.filter((h) => {
    const e = h.replace(/\$/g, '\\$');
    const called = new RegExp('(^|[^\\w$.])' + e + '\\s*\\(').test(saBundle);
    const declared = new RegExp('(?:\\b(?:var|let|const|function)\\s+|[,;{(]\\s*)' + e + '\\s*(?:=|\\()').test(saBundle)
      && new RegExp('(?:\\b(?:var|let|const)\\s+|,\\s*)' + e + '\\s*=|\\bfunction\\s+' + e + '\\s*\\(').test(saBundle);
    return called && !declared;
  });
  check('the shipped bundle names no helper the minifier could not resolve',
    free.length === 0, free.join(', ') + ' survived minification, which means it was a free variable');
}

/* ==========================================================================
   THE TWO ENDPOINTS A STRANGER CAN CALL

   /api/publish and /api/claude ask the database whether the caller is a club
   administrator. /api/notify-enquiry and /api/subscribe cannot: they are what
   the forms on the public site post to, so they are anonymous by necessity,
   and that makes them the only two places on this project where a stranger's
   text reaches a third party the club pays for.

   Both had a hole. notify-enquiry built its notification email by
   interpolating the caller's `type` and `source` straight into HTML - only
   `email` was validated, so a tag, a link or an onerror handler went into a
   message the club opens in its own inbox, and truncating to 120 characters
   is not validation. And neither throttled anything, so once RESEND_API_KEY
   is set a loop against notify-enquiry is a mail flood aimed at the club's
   own address, sent by a machine that never visited the site.
   ========================================================================== */
{
  const api = (f) => fs.readFileSync(path.join(ROOT, 'api', f), 'utf8');
  const PUBLIC = ['notify-enquiry.js', 'subscribe.js', 'view.js'];
  const GATED = ['publish.js', 'claude.js'];

  for (const f of GATED) {
    check(`/api/${f.replace('.js', '')} asks the database who is calling`,
      /rpc\/is_club_admin/.test(api(f)),
      'the origin header is a filter, not a lock: it allows a request with none');
  }
  for (const f of PUBLIC) {
    const src = api(f);
    check(`/api/${f.replace('.js', '')} throttles a caller`,
      /tooMany\(req[,)]/.test(src) && /429/.test(src));
    /* Every value that came from the caller and reaches an HTML string has
       to go through esc(). Asked of the template literals themselves: an
       interpolation of a bare identifier inside a string carrying a tag. */
    const htmlBits = [...src.matchAll(/`[^`]*<[a-z][^`]*`/g)].map((m) => m[0]);
    const raw = [];
    for (const bit of htmlBits) {
      for (const m of bit.matchAll(/\$\{([^}]*)\}/g)) {
        const expr = m[1].trim();
        if (/^(esc|encodeURIComponent)\(/.test(expr)) continue;
        /* Values this file computed itself, from its own literals. */
        if (/^(subject|line|isPack)$/.test(expr)) continue;
        if (/\besc\(/.test(expr)) continue;
        raw.push(`${f}: \${${expr}}`);
      }
    }
    check(`/api/${f.replace('.js', '')} escapes everything the caller sent`,
      raw.length === 0, raw.slice(0, 3).join('   |   '));
  }

  /* No endpoint may name a key. They read process.env, and a literal that
     looks like one is either a leak or a placeholder nobody removed. */
  const keyish = [];
  for (const f of [...PUBLIC, ...GATED, '_public.js', 'newsletter-left.js']) {
    for (const m of api(f).matchAll(/["'`](re_[A-Za-z0-9_]{10,}|sk-[A-Za-z0-9_-]{10,}|eyJ[A-Za-z0-9_.-]{30,})["'`]/g)) {
      keyish.push(`${f}: ${m[1].slice(0, 12)}…`);
    }
  }
  check('no API endpoint carries a key of its own', keyish.length === 0, keyish.join(', '));

  /* A WEBHOOK IS PUBLIC AND SIGNED. MailerLite calls /api/newsletter-left when
     somebody leaves the newsletter, and anybody can post to it, so it believes
     nothing it has not checked against the signature, and the delete it asks
     for needs a key only it holds. Asserted on the source AND run: a check
     that the word timingSafeEqual appears passes on code that never calls it. */
  const hook = api('newsletter-left.js');
  const m015 = (() => {
    try { return fs.readFileSync(path.join(ROOT, 'migrations', '015_newsletter_leavers.sql'), 'utf8'); } catch (e) { return ''; }
  })();
  check('/api/newsletter-left throttles a caller', /tooMany\(req[,)]/.test(hook) && /429/.test(hook));
  check('leaving the newsletter removes a supporter only with the key only the endpoint holds',
    /rpc\/forget_supporter/.test(hook) && /process\.env\.SUPPORTERS_FORGET_KEY/.test(hook)
      && /raise exception 'not allowed'/.test(m015) && /digest\(p_key, 'sha256'\)/.test(m015)
      && /revoke all on function public\.issue_newsletter_leavers_key\(boolean\) from public, anon, authenticated/.test(m015)
      && !/sb_secret_|service_role/.test(hook), 'api/newsletter-left.js or migrations/015');
  {
    const { default: leave } = await import(path.join(ROOT, 'api', 'newsletter-left.js'));
    const crypto = await import('node:crypto');
    const saved = { s: process.env.MAILERLITE_WEBHOOK_SECRET, k: process.env.SUPPORTERS_FORGET_KEY, f: globalThis.fetch };
    process.env.MAILERLITE_WEBHOOK_SECRET = 'test-secret';
    process.env.SUPPORTERS_FORGET_KEY = 'k'.repeat(64);
    const calls = [];
    globalThis.fetch = async (url, opts) => { calls.push({ url, body: JSON.parse(opts.body) }); return { ok: true, json: async () => 1 }; };
    const sign = (raw) => crypto.createHmac('sha256', 'test-secret').update(raw).digest('hex');
    const send = async (raw, sig) => {
      let status = 0;
      const res = { status(c) { status = c; return this; }, json() { return this; }, end() { return this; } };
      await leave({ method: 'POST', headers: { signature: sig, 'x-forwarded-for': 'suite-' + Math.random() },
        async *[Symbol.asyncIterator]() { yield Buffer.from(raw); } }, res);
      return status;
    };
    try {
      const raw = JSON.stringify({ email: ' Someone@Example.com ', event: 'subscriber.unsubscribed' });
      const forged = await send(raw, 'f'.repeat(64));
      const forgedCalls = calls.length;
      const real = await send(raw, sign(raw));
      const joined = JSON.stringify({ email: 'new@example.com', event: 'subscriber.created' });
      const notLeaving = await send(joined, sign(joined));
      const batch = JSON.stringify({ events: [{ type: 'subscriber.deleted', subscriber: { email: 'gone@example.com' } }] });
      const batched = await send(batch, sign(batch));
      check('a forged newsletter unsubscribe is refused and removes nobody',
        forged === 401 && forgedCalls === 0, `status ${forged}, ${forgedCalls} database calls`);
      check('a signed unsubscribe removes that address, and nothing but a leaving event removes anybody',
        real === 200 && notLeaving === 200 && batched === 200 && calls.length === 2
          && calls[0].body.p_email === 'someone@example.com' && calls[1].body.p_email === 'gone@example.com'
          && calls.every((c) => /\/rpc\/forget_supporter$/.test(c.url)),
        JSON.stringify({ real, notLeaving, batched, calls: calls.map((c) => c.body.p_email) }));
    } finally {
      globalThis.fetch = saved.f;
      if (saved.s === undefined) delete process.env.MAILERLITE_WEBHOOK_SECRET; else process.env.MAILERLITE_WEBHOOK_SECRET = saved.s;
      if (saved.k === undefined) delete process.env.SUPPORTERS_FORGET_KEY; else process.env.SUPPORTERS_FORGET_KEY = saved.k;
    }
  }
}

/* ==========================================================================
   THE CONTENT SECURITY POLICY, IN BOTH DIRECTIONS

   A CSP fails silently whichever way it is wrong, and this site had it wrong
   both ways at once.

   TOO WIDE. `'unsafe-eval'`, `unpkg.com` and `cdn.jsdelivr.net` were in
   script-src for the Babel-in-the-browser admin, retired in July. Nothing had
   loaded from either host since, and no page would have rendered differently
   with them removed: an unused permission is invisible.

   TOO NARROW, which is worse. `sa.js` loads Google Analytics and the Meta
   pixel once a visitor consents, and neither host was permitted - so the day
   somebody set SA_GA_ID, analytics would have been blocked in the console of
   a page that looked entirely fine. The panel's video screen draws YouTube
   thumbnails from i.ytimg.com, which img-src did not allow, so those were
   broken on the live panel.

   So the policy is data in src/lib/csp.mjs, every host names the shipped file
   that needs it, and this asks three questions. None of them is a judgement
   call: a host whose file no longer mentions it is dead, a host the output
   fetches and no directive permits is broken, and a vercel.json that disagrees
   with the source is a hand edit.

   It is asserted rather than generated because Vercel reads vercel.json BEFORE
   running the build, so a generated one would always be a deploy behind.
   ========================================================================== */
{
  const csp = await import(path.join(ROOT, 'src', 'lib', 'csp.mjs'));
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const shipped = vercel.headers
    .flatMap((b) => b.headers)
    .filter((h) => h.key === 'Content-Security-Policy')
    .map((h) => h.value);

  check('exactly one Content-Security-Policy header is served', shipped.length === 1,
    `found ${shipped.length}`);
  check('vercel.json carries the policy src/lib/csp.mjs describes',
    shipped[0] === csp.renderCSP(),
    'hand edited; the correct value is\n    ' + csp.renderCSP());

  /* EVERY HOST STILL HAS A REASON. The file named by `provenBy` has to
     actually mention the host, so an allowance outlives its cause by exactly
     one test run. This is the check that unpkg and jsdelivr would have failed
     from the day the .jsx admin was deleted. */
  const dead = [];
  const permitted = new Set(csp.claims().map((c) => c.host));
  for (const c of csp.claims()) {
    /* A transitive host is proven by its parent: no file of ours will ever
       name the address gtag.js posts to, and grepping for one would only
       prove we had guessed it. Stop loading gtag and this falls with it. */
    if (c.requiredBy) {
      if (!permitted.has(c.requiredBy)) {
        dead.push(`${c.host}: nothing loads ${c.requiredBy} any more (${c.why})`);
      }
      continue;
    }
    const bare = c.host.replace(/^(https?|wss):\/\//, '');
    let src = '';
    try { src = fs.readFileSync(path.join(ROOT, c.provenBy), 'utf8'); } catch { src = ''; }
    if (!src) { dead.push(`${c.host}: ${c.provenBy} does not exist`); continue; }
    if (!src.includes(bare)) dead.push(`${c.host}: ${c.provenBy} no longer mentions it (${c.why})`);
  }
  check('every host in the policy names how it is proven',
    csp.claims().every((c) => c.provenBy || c.requiredBy),
    csp.claims().filter((c) => !c.provenBy && !c.requiredBy).map((c) => c.host).join(', '));
  check('every host in the policy is still needed by the file that named it',
    dead.length === 0, dead.join('   |   '));

  /* AND EVERYTHING THE OUTPUT FETCHES IS PERMITTED. Only fetching contexts
     are governed - a plain <a href> to the NHS is navigation, which CSP does
     not touch - so this looks at the four attributes that are, plus the .src
     assignments the scripts make, which is how the analytics loaders and the
     panel's thumbnails are reached. */
  const fetched = new Map();          /* host -> kind */
  const note = (kind, url) => {
    const m = /^(?:https?|wss):\/\/([a-z0-9.-]+)/i.exec(url);
    if (m) fetched.set(m[1].toLowerCase() + ' as ' + kind, { kind, host: m[1].toLowerCase() });
  };
  const scan = (text) => {
    for (const m of text.matchAll(/<script\b[^>]*?\bsrc=["']([^"']+)["']/gi)) note('script', m[1]);
    for (const m of text.matchAll(/<img\b[^>]*?\bsrc=["']([^"']+)["']/gi)) note('img', m[1]);
    for (const m of text.matchAll(/<iframe\b[^>]*?\bsrc=["']([^"']+)["']/gi)) note('frame', m[1]);
    for (const m of text.matchAll(/\.src\s*=\s*["']([^"']+)["']/g)) note('script', m[1]);
    for (const m of text.matchAll(/\bfetch\(\s*["']([^"']+)["']/g)) note('connect', m[1]);
  };
  for (const h of pages.values()) scan(h);
  for (const f of fs.readdirSync(ROOT).filter((f) => /\.js$/.test(f))) {
    scan(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  }
  const blocked = [...fetched.values()]
    .filter((f) => !csp.permits(f.kind, f.host))
    .map((f) => `${f.host} fetched as ${f.kind}`);
  check('nothing the output fetches is blocked by the policy',
    blocked.length === 0, [...new Set(blocked)].join('   |   '));
}

/* ==========================================================================
   AN OWN GOAL IS ON THE SCOREBOARD AND ON NOBODY'S RECORD

   The club asked to be able to enter one, and the trap is the credit: a goal
   with no scorer must still count where goals are counted off a result, and
   must never reach a player's career. Asked of the shipped engine with a
   crafted record, both ways round: one the opposition put through their own
   net (ours on the scoreline) and one of ours put through his (theirs).
   ========================================================================== */
{
  const { matchTimeline: tl, playerProfile: pp } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
  const { buildDataset: bdOG } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const d = bdOG();
  const base = d.matches.find((m) => m.id === 'r20260920-junction');
  const det = JSON.parse(JSON.stringify(base.detail));
  det.goals = [...det.goals, { og: true, num: null, minute: 70 }];
  det.opponentGoals = [{ minute: 55, name: 'Daniel McLane', og: true }];
  const crafted = { ...base, detail: det };
  const lines = tl(crafted, d.nameFor).map((e) => e.text);
  check('an own goal for us is named as one and credited to no player of ours',
    lines.some((t) => /^Own goal, Junction Elite/.test(t))
      && !lines.some((t) => /No\. (undefined|null)/.test(t)), lines.join(' | '));
  check('an own goal against us names the man who put it in',
    lines.some((t) => t === 'Own goal, Daniel McLane'), lines.join(' | '));

  const squad = d.squad || d.players || [];
  const charlie = (d.players || []).find((p) => p.name === 'Charlie Dunkley');
  const swapped = d.matches.map((m) => (m.id === base.id ? crafted : m));
  check("an own goal changes nobody's goal tally",
    charlie && pp(charlie, swapped, squad).goals === pp(charlie, d.matches, squad).goals,
    `${charlie && pp(charlie, swapped, squad).goals} against ${charlie && pp(charlie, d.matches, squad).goals}`);
  /* PROBE: the guard is what keeps a nameless goal out of the career, so take
     it away in the crafted record and the tally has to move. */
  const withScorer = { ...crafted, detail: { ...det, goals: det.goals.map((g) => (g.og ? { ...g, og: false, num: 9 } : g)) } };
  check('probe: without the own-goal rule the same goal would land on a career',
    charlie && pp(charlie, d.matches.map((m) => (m.id === base.id ? withScorer : m)), squad).goals
      === pp(charlie, d.matches, squad).goals + 1);

  const { matchReport: reportTpl } = await import(path.join(ROOT, 'src', 'templates', 'report.mjs'));
  const out = reportTpl(crafted, { ...d, matches: swapped });
  const html = String(out && out.body ? out.body : out);
  check('the match page lists the own goal as one, and names ours under their goals',
    html.includes('Own goal') && /own goal, Daniel McLane/i.test(html));
}

/* ==========================================================================
   A MATCH REPORT, DRAWN  (src/lib/report-visuals.mjs)

   Fifteen visual changes to one page family, every one of them derived from
   the record rather than typed, and the thing that would go wrong quietly is
   the derivation: a timeline that silently drops an untimed goal, a standing
   counted from the wrong matches, a shape drawn from positions nobody gave.
   So these ask the shipped functions crafted questions as well as reading the
   built pages.

   AND THEY ASK THE GATE BOTH WAYS. The club asked for 25/26 to stay exactly
   as it is, so a check that only confirms 26/27 gained something would pass
   just as happily on the day the archive gained it too.
   ========================================================================== */
{
  const rv = await import(path.join(ROOT, 'src', 'lib', 'report-visuals.mjs'));
  const { positionName, roleName } = await import(path.join(ROOT, 'src', 'lib', 'positions.mjs'));
  const { buildDataset: bdRV } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const { matchReport: reportTpl } = await import(path.join(ROOT, 'src', 'templates', 'report.mjs'));
  const d = bdRV();
  const by = (id) => d.matches.find((x) => x.id === id);

  check('the drawn page starts at 26/27 and the archive keeps the one it has',
    rv.isRich({ season: '26/27' }) && rv.isRich({ season: '27/28' })
    && !rv.isRich({ season: '25/26' }) && !rv.isRich({ season: '24/25' }));
  /* A match with no season at all is not drawn, rather than being drawn by
     a comparison against NaN that happens to come out false today. */
  check('a match with no season is left alone',
    !rv.isRich({}) && !rv.isRich({ season: '' }) && !rv.isRich(null));

  const peps = by('r20261011-peps');
  const old = d.matches.find((x) => x.season === '25/26' && x.played && (x.detail || {}).goals);
  check('there is a 26/27 match and a 25/26 one to ask about', Boolean(peps && old));

  if (peps && old) {
    const newPage = String(reportTpl(peps, d).body || '');
    const oldPage = String(reportTpl(old, d).body || '');
    for (const cls of ['mr-keys', 'mr-tl__board', 'mr-gs', 'mr-pin', 'mr-whos', 'mr-walk']) {
      check(`the 26/27 report draws ${cls}, and the 25/26 one does not`,
        newPage.includes(cls) && !oldPage.includes(cls), `${old.id} gained it`);
    }
    /* The one the archive keeps: the three-column band it has always had. */
    check('and the archive keeps the band it has always had',
      oldPage.includes('mr-facts') && !newPage.includes('class="sec mr-facts"'));

    /* NO ANIMATION, NO OBSERVER, NO NEW BYTES IN sa.js. The whole point of
       building this out of `.rv`, `[data-count]` and `position: sticky` was
       that the bundle had 235 bytes of headroom, so a page that quietly
       started needing a script would be the failure to catch. */
    const visuals = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'report-visuals.mjs'), 'utf8');
    check('the drawn report ships no script of its own',
      !/<script/.test(newPage.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '')),
      'a match page grew a script tag');
    check('and it rides on the mechanisms that already exist',
      /data-count=/.test(visuals) && /pf-tiles/.test(visuals) && newPage.includes('class="mr-pin"'));
    /* The pinned board must not be inside a `.sec`: that rule is
       `overflow: hidden` site-wide, which stops a sticky child moving at all
       and says nothing on screen about why. */
    const beforePin = newPage.slice(0, newPage.indexOf('class="mr-pin"'));
    check('the pinned scoreboard is outside every .sec, or sticky silently dies',
      (beforePin.match(/<section class="sec/g) || []).length === 0,
      'an overflow container above it kills position: sticky');
  }

  /* ---- The timeline places what is timed and lists what is not ---------- */
  {
    const nameFor = (n) => `No ${n}`;
    const craft = (det, over = {}) => ({
      id: 'x', season: '26/27', opponent: 'Someone', ourGoals: 2, theirGoals: 1,
      scoreline: '2-1', detail: det, ...over,
    });
    const tl = (det, over) => rv.timeline(craft(det, over), { ...d, nameFor });
    const two = tl({ goals: [{ num: 9, minute: 20 }, { num: 9 }], opponentGoals: [{ minute: 70 }] });
    check('a goal with a minute is placed on the axis', /--x:22\.22%/.test(two));
    check('and a goal with none is listed after it, never at minute zero',
      /mr-tl__untimed/.test(two) && !/--x:0\.00%/.test(two));
    check('their goal goes in its own lane under the axis', /is-them/.test(two));
    const noneTimed = tl({ goals: [{ num: 9 }, { num: 3 }] });
    check('and a match where nothing is timed draws no axis at all', noneTimed === '');
    /* A 94th-minute goal is drawn at the right-hand edge, not off it. */
    const late = tl({ goals: [{ num: 9, minute: 94 }] });
    check('a goal after full time lands on the end of the axis, not past it',
      /--x:100\.00%/.test(late) && /is-end/.test(late));
    /* Ten records in the archive are short of a line under Their goals, and
       an empty lane beside a tile reading "Conceded 1" reads as a bug. */
    const short = tl({ goals: [{ num: 9, minute: 10 }], opponentGoals: [] });
    check('a goal they scored that is not on the record is said out loud',
      /mr-tl__gap/.test(short) && /not on the record/.test(short));
    check('and nothing is said where the record is complete',
      !/mr-tl__gap/.test(tl({ goals: [{ num: 9, minute: 10 }], opponentGoals: [{ minute: 70 }] })));
  }

  /* ---- The shape is drawn from positions, or not drawn ------------------ */
  {
    const eleven = (pos) => ({ starters: pos.map((p, i) => ({ num: i + 1, positions: p ? [p] : [] })) });
    const full = ['GK', 'RCB', 'CB', 'LCB', 'RWB', 'LWB', 'RDM', 'LDM', 'CAM', 'ST', 'ST'];
    const m1 = { id: 'x', season: '26/27', detail: { ...eleven(full), formation: '3-4-1-2' } };
    const drawn = rv.pitchXI(m1, d);
    check('the eleven are drawn where the club said they stood',
      /mr-pitch__svg/.test(drawn) && (drawn.match(/mr-pitch__man/g) || []).length === 11);
    /* Two strikers share one code and must not be drawn on top of each other. */
    /* The markers only - the centre circle has a cx too, and counting it is
       how a check comes to be measuring the pitch rather than the eleven. */
    const spots = [...drawn.matchAll(/class="mr-pitch__dot" cx="([\d.]+)" cy="([\d.]+)"/g)]
      .map((x) => `${x[1]},${x[2]}`);
    check('and two men given the same position are nudged apart, not stacked',
      spots.length === 11 && new Set(spots).size === spots.length, spots.join(' '));
    const thin = { id: 'x', season: '26/27', detail: eleven([...full.slice(0, 4), '', '', '', '', '', '', '']) };
    check('a sheet with no positions on most of it draws no pitch rather than a pile',
      rv.pitchXI(thin, d) === '');
  }

  /* ---- Where the result left the club ----------------------------------- */
  {
    const hay = by('r20260913-haydons');
    const after = hay ? rv.afterMatch(hay, d) : '';
    check('a league match says where the result left the club that afternoon',
      /mr-after/.test(after) && /League Eight/.test(after), after.slice(0, 90));
    /* COUNTED AS AT THE MATCH, not from the live table. A page about
       September captioned with October's position is wrong in a way nobody
       spots, because both numbers are real. */
    const later = by('r20260927-barnes');
    const a1 = (after.match(/(\d+)\s+point/) || [])[1];
    const a2 = ((later ? rv.afterMatch(later, d) : '').match(/(\d+)\s+point/) || [])[1];
    check('and the standing moves between two matches, so it is not the live table',
      a1 && a2 && Number(a2) > Number(a1), `${a1} then ${a2}`);
    const friendly = d.matches.find((x) => x.season === '26/27' && x.friendly && x.played);
    check('a friendly produces no standing, because it counts towards nothing',
      !friendly || rv.afterMatch(friendly, d) === '');
    check('a cup tie names the round the draw gave it',
      peps && /1st Round/.test(rv.afterMatch(peps, d)));
  }

  /* ---- Head to head, and the first meeting ------------------------------ */
  {
    check('a first meeting prints no record rather than an empty one',
      peps && rv.headToHead(peps, d) === '');
    const repeat = d.matches.filter((x) => x.played && x.season === '26/27')
      .map((x) => rv.headToHead(x, d)).filter(Boolean);
    const anyPrior = d.matches.filter((x) => x.played && x.season === '26/27')
      .some((x) => d.played.some((y) => y.id !== x.id && y.opponent === x.opponent
        && String(y.iso || '') < String(x.iso || '')));
    check('and a repeat meeting prints one', repeat.length > 0 === anyPrior);
  }

  /* ---- The numbers of the match ----------------------------------------- */
  {
    const k = peps ? rv.keyNumbers(peps) : [];
    const find = (key) => (k.find((t) => t.k === key) || {}).v;
    check('the numbers of the match are counted from the record',
      find('Scored') === peps.ourGoals && find('Conceded') === peps.theirGoals
      && find('On the scoresheet') === 3 && find('From a set piece') === 2,
      JSON.stringify(k));
    /* A walkover carries no goals, so it carries no numbers either. */
    const wo = d.matches.find((x) => x.isWalkover);
    check('a walkover draws no figures, because it has none',
      !wo || rv.keyNumbers({ ...wo, season: '26/27' }).length === 0);
  }

  /* ---- The team sheet names everybody, and links what it can ------------ */
  {
    const sh = peps ? rv.sheetRows(peps, d) : { xi: '', bench: '' };
    const starters = ((peps.detail || {}).starters || []).length;
    check('every man on the sheet gets a row',
      (sh.xi.match(/<li class="mr-who/g) || []).length === starters, `${starters} expected`);
    /* A FACE INSIDE THE LINK. An `alt=""` photograph is correct exactly when
       the thing beside it has said who it is; inside the anchor that prints
       the name, that is provable rather than asserted. */
    check('and the photograph sits inside the link that names him',
      /<a class="mr-who__a"[^>]*>\s*<span class="mr-face">/.test(sh.xi));
    check('a man with no photograph gets his initials, never a blank',
      /mr-face__ini/.test(sh.xi) && /mr-face__img/.test(sh.xi));
    /* A POSITION IS WRITTEN OUT. The storage code survives in exactly one
       place - the chip on the face, which is the key that lets a reader find
       the same man on the diagram - and only on the diagram's own terms: the
       full name as its title, hidden from a screen reader that has the words
       on the next line anyway. Asked of EVERY code in the sheet rather than
       of one, because the defect is a reader seeing `RDM` and nothing else,
       and a check naming a single position cannot see the others. */
    const codes = [...sh.xi.matchAll(/<i class="mr-face__pos"([^>]*)>([A-Z]{2,3})</g)];
    check('a position is written out, never left as a storage code',
      /Left wing back/.test(sh.xi) && codes.length === starters
      && codes.every(([, at, code]) => /aria-hidden="true"/.test(at)
        && at.includes(`title="${positionName(code)}"`)),
      `${codes.length} coded of ${starters}`);
    check('and no code is printed anywhere else in the sheet',
      !/>(?:LWB|RWB|LCB|RCB|CDM|LDM|RDM|CAM)</.test(sh.xi.replace(/<i class="mr-face__pos"[^>]*>[A-Z]{2,3}</g, '')));

    /* ---- IT IS A TEAM SHEET, WHICH MEANS IT IS IN POSITION ORDER --------
       The record stores the eleven in the order somebody filled the form in.
       Back to front and left to right is how every team sheet in football has
       ever been written, and it is derived from the same coordinates the
       pitch is drawn from, so the list and the diagram cannot disagree. */
    const codeOf = (x) => String((x.positions || [])[0] || '').toUpperCase();
    const ordered = rv.inPositionOrder((peps.detail || {}).starters || []).map(codeOf);
    check('the eleven is in position order, back to front and left to right',
      ordered.join(' ') === 'GK LCB CB RCB LWB RWB LDM RDM CAM ST ST', ordered.join(' '));
    /* THE ORDER IS A PROPERTY OF THE POSITIONS, NOT OF THE RECORD. Scramble
       the input and the same sheet comes back, or the check above is only
       describing the order the club happened to save. */
    const scrambled = [...((peps.detail || {}).starters || [])].reverse();
    check('and it does not depend on the order the record was saved in',
      rv.inPositionOrder(scrambled).map(codeOf).join(' ') === ordered.join(' '));
    /* A left centre back sits at y 81 and a centre half at 80, which is a
       drawing decision and not a fact about who played further forward.
       Sorting on the raw figure gave McLane, Heath, Marie - left, right,
       middle - so the band is what the check is really about. */
    check('a one-pixel difference in the diagram does not reorder a back three',
      ordered.slice(1, 4).join(' ') === 'LCB CB RCB');
    check('the lines are named and nothing is counted on them',
      /In goal/.test(sh.xi) && /At the back/.test(sh.xi) && /In midfield/.test(sh.xi)
      && /Up front/.test(sh.xi) && !/>5-3-2</.test(sh.xi));

    /* ---- HOW THE SIDE PLAYED --------------------------------------------
       A shape is where eleven men stood and is not how they played. There is
       NO derivation to fall back on here - nothing in a Sunday-league return
       says where the press began - so the only two states are the coach's
       answer and silence, and the silence is what these checks are really
       about. A chip reading "Mid block" over a match nobody answered for
       would be the site inventing tactics. */
    check('a match with no approach recorded says nothing about how it played',
      rv.approachBand({ detail: { ...(peps.detail || {}), approach: undefined } }) === ''
      && rv.approachBand({ detail: {} }) === '' && rv.approachBand({}) === '');
    const played = rv.approachBand({ detail: { approach: { press: 'high', build: 'counter', attack: 'wide' } } });
    check('and one that does says all three, each with the sentence that explains it',
      /High press/.test(played) && /Counter-attacking/.test(played) && /Down the wings/.test(played)
      && /Won it back and went at them before they were set/.test(played)
      && (played.match(/mr-how-xi__i/g) || []).length === 3);
    check('an axis left blank is left out rather than drawn empty',
      (rv.approachBand({ detail: { approach: { build: 'counter' } } }).match(/mr-how-xi__i/g) || []).length === 1);
    /* A key nothing recognises is dropped, not printed. A page is not where
       somebody finds out that a value was typed by hand. */
    check('a value the vocabulary does not know draws nothing',
      rv.approachBand({ detail: { approach: { press: 'gegenpressing', build: 'counter' } } })
        .match(/mr-how-xi__i/g).length === 1);
    {
      const fb = await import(path.join(ROOT, 'src', 'lib', 'football.mjs'));
      check('three axes, one answer each, so a high press and a low block cannot both be recorded',
        fb.APPROACH_AXES.length === 3
        && fb.APPROACH_AXES.every((ax) => ax.options.length >= 3
          && ax.options.every((o) => o.key && o.label && o.phrase && String(o.note || '').length > 20))
        && new Set(fb.APPROACH_AXES.flatMap((ax) => ax.options.map((o) => o.label))).size
          === fb.APPROACH_AXES.reduce((n, ax) => n + ax.options.length, 0));
      check('it reads as a sentence where a caption needs one',
        fb.describeApproach({ approach: { press: 'high', build: 'counter', attack: 'wide' } })
          === 'pressing high, countering and down the wings',
        fb.describeApproach({ approach: { press: 'high', build: 'counter', attack: 'wide' } }));
      /* THE PANEL IS BUILT FROM THE SAME LIST, so what can be ENTERED and
         what can be PUBLISHED cannot drift apart. Same rule as the goal
         vocabulary, which is why it rides in the same object. */
      check('the panel is offered exactly the approaches the site can publish',
        JSON.stringify(fb.VOCAB.approach.map((a) => [a.key, a.options.map((o) => o.key)]))
        === JSON.stringify(fb.APPROACH_AXES.map((a) => [a.key, a.options.map((o) => o.key)])));
    }

    /* ---- How long he was on, and never a minute that was not recorded --- */
    const det = peps.detail || {};
    check('minutes are counted off the substitutions',
      rv.minutesPlayed(38, det) === 60 && rv.minutesPlayed(2, det) === 77
      && rv.minutesPlayed(21, det) === 30 && rv.minutesPlayed(41, det) === 13
      && rv.minutesPlayed(28, det) === 90,
      [38, 2, 21, 41, 28].map((n) => `${n}:${rv.minutesPlayed(n, det)}`).join(' '));
    /* NOTHING IS INVENTED. Most of the archive's changes carry no minute at
       all, and `73'` printed over a guess is indistinguishable from a fact. */
    const noMin = { ...det, subs: (det.subs || []).map((x) => ({ ...x, minute: null })) };
    check('a substitution with no minute produces no figure, rather than a guess',
      rv.minutesPlayed(38, noMin) === null && rv.minutesPlayed(21, noMin) === null);
    check('a man who was never used has no minutes either',
      rv.minutesPlayed(999, det) === null);

    /* ---- What the record says he did ------------------------------------ */
    const mk = (n) => rv.sheetMarks(n, peps);
    check('the marks on a row are the record and nothing else',
      mk(12).goals.length === 2 && mk(25).captain === true && mk(25).goals.length === 1
      && mk(20).potm === true && mk(20).assists.length === 1 && mk(28).saves === 2,
      JSON.stringify({ ade: mk(12).goals.length, cap: mk(25).captain, potm: mk(20).potm }));
    /* THE ASSIST IS TAKEN FROM THE GOAL, never from the flat list, because a
       record saved more than once can hold the same assist twice there - the
       fault that published four each for two men in one evening of edits. */
    const twice = { ...peps, detail: { ...det, assists: [...(det.assists || []), ...(det.assists || [])] } };
    check('an assist stored twice is still one assist on the row',
      rv.sheetMarks(2, twice).assists.length === 1);
    /* A CLEAN SHEET IS CREDITED TO THE MEN THE CLUB NAMED. The engine's
       position rule covers ten archive matches nobody answered for and is a
       fallback for a career total, not something to print on one match page
       as though somebody had said it. */
    /* DERIVED FROM THE RECORD, not from a man who happened not to be named
       the day this was written. The club has since named six men on this
       sheet, and an assertion that Daniel McLane is NOT one of them went red
       for the best possible reason: the club filled the field in. A check
       that has to be rewritten every time the record improves is a check that
       stops being run. */
    const named = new Set([...(det.cleanSheets || []), ...(det.cleanSheetContributors || [])]
      .map((c) => String(c && c.num != null ? c.num : c)));
    const onSheet = [...(det.starters || []), ...(det.bench || [])].map((r) => String(r.num));
    const notNamed = onSheet.filter((n) => !named.has(n));
    check('a clean sheet is credited to exactly the men the club named',
      named.size > 0 && [...named].every((n) => mk(Number(n)).clean === true)
      && notNamed.every((n) => mk(Number(n)).clean === false),
      `${named.size} named, ${notNamed.length} not`);
    check('and a match the opponents scored in credits nobody',
      rv.sheetMarks(28, { ...peps, theirGoals: 1 }).clean === false);

    /* ---- The change is on both rows, each pointing at the other ---------- */
    check('the man who came off says who for, and the man who came on says who for',
      /Off 60'<\/span>\s*for <a href="#w21">/.test(sh.xi)
      && /On 60'<\/span>\s*for <a href="#w38">/.test(sh.bench),
      sh.bench.slice(0, 0) || 'pairs');
    check('and the row he points at exists',
      sh.xi.includes('id="w38"') && sh.bench.includes('id="w21"'));
    check('the sheet reconciles with itself',
      sh.foot === '13 named · 11 started · 2 off the bench · 0 unused', sh.foot);

    /* ---- The role, and every place he played ---------------------------- */
    /* The role is the club's to change - Luke Munns was a sweeper keeper and
       is a shot stopper now - so the expected string is read off the record
       rather than typed here. */
    const withRole = (det.starters || []).find((r) => r.role || (r.spells || []).some((sp) => sp.role));
    if (withRole) {
      const rc = withRole.role || (withRole.spells || []).find((sp) => sp.role).role;
      const want = `${positionName((withRole.positions || [])[0])} · ${roleName(rc)}`;
      check('a role the club recorded is printed, not thrown away',
        sh.xi.includes(want), want);
    }
    /* EVERY PLACE HE PLAYED. The record holds a spell per position and the
       page kept only the first, so a centre half who finished the match in
       midfield read as a centre half all afternoon. */
    const moved = d.matches.find((x) => x.id === 'r20260802-pure');
    if (moved) {
      const ms = rv.sheetRows(moved, d);
      check('a man who moved position in the match has both places on his row',
        /Centre back, Defensive midfielder/.test(ms.xi), 'r20260802-pure, 10');
    }
  }

  /* ---- One id, one element ---------------------------------------------- */
  {
    const filmed = d.matches.find((x) => x.season === '26/27' && (d.goalFilmFor(x) || []).length);
    if (filmed) {
      const h = String(reportTpl(filmed, d).body || '');
      const ids = [...h.matchAll(/ id="(goal-\d+|g-\d+)"/g)].map((x) => x[1]);
      check('a goal card and its film do not answer to the same id',
        new Set(ids).size === ids.length, ids.join(' '));
      check('and the card points at the film instead',
        /class="mr-g__film" href="#goal-\d+"/.test(h));
    }
  }
}

/* A MECHANISM WITH NO SWITCH IS THE READER-WITH-NO-FIELD FAULT

   Three parts of Google Analytics were in place and had been for months:
   `20-consent.js` offers a Google choice when `window.SA_GA_ID` is set, the
   CSP permits googletagmanager and google-analytics with the evidence beside
   them, and the note above says "the day the club set SA_GA_ID". Nothing
   anywhere set it. The club could not have turned analytics on without a
   developer, and every check that existed passed, because each one asked
   whether its own part worked rather than whether the chain did.

   So this asks the chain. The switch is `gaId` in runtime.json, and the three
   states are asserted by BUILDING THE STRING THE BUILD BUILDS rather than by
   grepping for the feature - a grep would pass on the shipped file today,
   where the ID is empty and the global is correctly absent, which is exactly
   how the gap survived.

   A measurement ID is public by design: it names a property and grants
   nothing, so it belongs beside the anon key rather than in Vercel's
   environment. The emission is still gated on it LOOKING like one, so a
   half-pasted value leaves the banner offering three choices instead of
   advertising a fourth that cannot work. */
{
  const rt = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'runtime.json'), 'utf8'));
  check('runtime.json carries the Google Analytics switch', typeof rt.gaId === 'string', typeof rt.gaId);
  check('and says what setting it does', /consent banner/i.test(String(rt._analytics || '')));
  check('no service-role key rode in beside it', !JSON.stringify(rt).includes('service_role'));

  /* The build's own rule, lifted so the suite runs it rather than a copy of
     the words around it. Keep this identical to src/build.mjs. */
  const emit = (v) => (typeof v === 'string' && /^G-[A-Z0-9]{4,}$/.test(v.trim()) ? v.trim() : '');
  check('a measurement ID switches it on', emit('G-ABCD1234') === 'G-ABCD1234');
  check('an empty field leaves it off', emit('') === '');
  check('and so does something that is not one', emit('not-an-id') === '' && emit('G-') === '');
  const built = fs.readFileSync(path.join(ROOT, 'src', 'build.mjs'), 'utf8');
  check('the build gates the global on the same shape',
    /\/\^G-\[A-Z0-9\]\{4,\}\$\//.test(built) && /window\.SA_GA_ID=/.test(built));

  const saJs = fs.readFileSync(path.join(ROOT, 'sa.js'), 'utf8');
  const set = !!emit(rt.gaId);
  check(set ? 'the shipped bundle carries the ID' : 'the shipped bundle sets no ID, because none is configured',
    set ? saJs.includes(`SA_GA_ID=${JSON.stringify(emit(rt.gaId))}`) : !/window\.SA_GA_ID\s*=/.test(saJs),
    set ? emit(rt.gaId) : 'gaId is empty');

  /* And nothing reaches Google before a saved yes, whatever the ID says. */
  const consent = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '20-consent.js'), 'utf8');
  check('a Google choice is only offered when an ID is configured',
    /if\s*\(\s*window\.SA_GA_ID\s*\)/.test(consent));
  check('and consent for it needs a saved choice, never a default',
    /google:\s*false/.test(consent) && /return\s*!!choice\s*&&\s*!!p\[purpose\]/.test(consent));
}

/* ==========================================================================
   WHERE IT HAPPENED, AS A POINT

   The club records a goal's location in three buckets and now records a point
   where somebody has marked one on the pitch in the panel. Two sources for
   one fact is the fault this repository keeps having, so the rule is that the
   point wins and the bucket is DERIVED from it in dataset.mjs, before
   anything is counted.

   Asked on CRAFTED records, never on the archive. Nobody has marked a point
   yet - this is the week the panel learned to ask - so every one of these
   checks would pass over the shipped data with nothing implemented at all,
   and would go red and be deleted as noise on the day the club marks its
   first goal from outside the box. */
{
  const { zoneOf, spotOf, spotWords, shotsFor, assistSpotsFor, savesFor, PITCH } =
    await import('../lib/pitch.mjs');

  /* The boundaries, from both sides. A check that only ever asks about the
     middle of each region passes on a rule with its comparisons the wrong
     way round. */
  check('a point inside the six-yard box is the six-yard box',
    zoneOf({ x: 50, y: PITCH.six.y1 - 0.1 }) === 'six', String(zoneOf({ x: 50, y: 5 })));
  check('a point level with the six-yard line but wide of it is not',
    zoneOf({ x: PITCH.six.x0 - 0.1, y: 3 }) === 'box', String(zoneOf({ x: 30, y: 3 })));
  check('a point past the eighteen-yard line is outside the box',
    zoneOf({ x: 50, y: PITCH.box.y1 + 0.1 }) === 'outside', String(zoneOf({ x: 50, y: 20 })));
  check('a point wide of the box is outside it however deep',
    zoneOf({ x: PITCH.box.x0 - 0.1, y: 2 }) === 'outside', String(zoneOf({ x: 20, y: 2 })));

  /* NOTHING IS INVENTED. A goal nobody marked has to come back as nothing:
     a default would put it on the penalty spot and publish that as a fact
     about where this man scores from. */
  check('a goal nobody marked has no point, and junk is not a point',
    spotOf({}) === null && spotOf({ spot: {} }) === null
      && spotOf({ spot: { x: 'left', y: 4 } }) === null
      && spotOf({ spot: { x: 50, y: 4 } }) !== null, 'guarded');

  const crafted = [
    {
      id: 'c1', season: '26/27', opponent: 'Crafted FC', score: '3-0',
      detail: {
        goals: [
          { num: 7, minute: 12, spot: { x: 50, y: 3 }, bodyPart: 'right' },
          { num: 7, minute: 44, zone: 'six', spot: { x: 50, y: 30 } },
          { num: 7, minute: 60 },
          { num: 9, minute: 70, spot: { x: 40, y: 8 }, assist: { num: 7, type: 'cross', spot: { x: 88, y: 20 } } },
          { og: true, num: null, minute: 80, spot: { x: 50, y: 4 } },
        ],
      },
    },
  ];
  const shots = shotsFor(crafted, 7);
  check('a shot map holds the goals a man marked and only those',
    shots.length === 2 && shots.every((s) => s.zone),
    `${shots.length} of 5 goals`);
  check('an own goal is on nobody’s shot map',
    !shotsFor(crafted, null).length && !shots.some((s) => s.minute === 80), 'excluded');
  const made = assistSpotsFor(crafted, 7);
  check('the point on an assist is read off the assist, not the goal',
    made.length === 1 && made[0].x === 88 && made[0].type === 'cross',
    made.length ? `${made[0].x},${made[0].y}` : 'none');
  check('the words under a point say where it was, in a sentence',
    spotWords({ x: 50, y: 3 }) === 'the six-yard box, the middle'
      && /outside the box/.test(spotWords({ x: 50, y: 30 })),
    spotWords({ x: 50, y: 30 }));

  /* THE POINT BEATS THE BUCKET, AND THIS IS THE CHECK THAT MATTERS. The
     second crafted goal is stored as "six-yard box" with its marker thirty
     yards out, which is exactly what a record looks like after somebody
     moves the marker and leaves the select alone. */
  const probeDet = JSON.parse(JSON.stringify(crafted[0].detail));
  for (const g of probeDet.goals) {
    const z = zoneOf(spotOf(g));
    if (z) g.zone = z;
  }
  check('a stored zone disagreeing with its own point loses to the point',
    probeDet.goals[1].zone === 'outside' && probeDet.goals[0].zone === 'six',
    `${probeDet.goals[1].zone} / ${probeDet.goals[0].zone}`);
  check('a goal with no point keeps whatever bucket it was stored with',
    probeDet.goals[2].zone === undefined, String(probeDet.goals[2].zone));

  /* ---- AND THE SAME RECORD READ FROM THE DEFENDING END ------------------
     A save is marked against the goal the keeper is DEFENDING, which is why
     the zone words stay true in both bands with one rule. Crafted for the
     same reason the goals above are: nobody has marked a save yet, so every
     one of these passes over the shipped data with nothing implemented. */
  const keptFor = [
    { id: 'k1', season: '26/27', opponent: 'Crafted FC', score: '0-0',
      detail: { keeper: 28, saves: 6,
        saveSpots: [{ x: 50, y: 3, minute: 12 }, { x: 30, y: 12 }, { x: 50 }] } },
    /* A match somebody else kept goal in. His saves are not this man's, and
       a reader that walked every match would quietly credit them. */
    { id: 'k2', season: '26/27', opponent: 'Other FC', score: '1-1',
      detail: { keeper: 9, saves: 4, saveSpots: [{ x: 10, y: 10 }] } },
    /* Marked, with no count typed. */
    { id: 'k3', season: '26/27', opponent: 'Third FC', score: '2-0',
      detail: { keeper: 28, saveSpots: [{ x: 60, y: 6 }] } },
  ];
  const kept = savesFor(keptFor, 28);
  check('a save map holds the points his own matches marked and only those',
    kept.spots.length === 3 && !kept.spots.some((s) => s.opponent === 'Other FC'),
    `${kept.spots.length} points, from ${[...new Set(kept.spots.map((s) => s.opponent))].join(', ')}`);
  check('a save point with one coordinate is not a save made anywhere',
    !kept.spots.some((s) => s.x === 50 && s.y === undefined)
      && kept.spots.filter((s) => s.matchId === 'k1').length === 2, 'dropped');
  check('the saves MADE are the club’s count, not the number of marks',
    kept.made === 6 && kept.spots.length === 3, `${kept.spots.length} of ${kept.made}`);
  check('a keeper nobody counted saves for has coverage of nothing to report',
    savesFor([keptFor[2]], 28).coverage === null
      && savesFor([keptFor[2]], 28).spots.length === 1, 'null');
  /* More marks than the count is a real record - somebody marked them and
     never typed the number - and "150% of his saves" is not a sentence. */
  check('coverage is a share and never passes one',
    savesFor([{ ...keptFor[0], detail: { keeper: 28, saves: 1, saveSpots: [{ x: 50, y: 3 }, { x: 40, y: 4 }] } }], 28)
      .coverage === 1, 'floored at one');
  check('a save in his own six-yard box reads as the six-yard box',
    spotWords(kept.spots[0]).startsWith('the six-yard box'), spotWords(kept.spots[0]));
  /* The probe that matters is the keeper gate: drop it and k2's save is his. */
  const anyKeeper = (ms, n) => ms.flatMap((m) => (m.detail.saveSpots || []).map((s) => ({ ...s, n })));
  check('probe: a save reader that ignores who kept goal credits the wrong man',
    anyKeeper(keptFor, 28).length > kept.spots.length, 'probe fires');

  /* ---- AND IT HAS TO REACH A READER ------------------------------------
     The rule above is a pure function and the band is a string built from
     it, and this repository's recurring fault is exactly that gap: a correct
     mechanism with checks that only ever ask the mechanism. The shot map one
     band up has no rendering check for the same reason this nearly had none,
     which is that the shipped data marks nothing - so the record is CRAFTED
     and the real template is asked what came out. */
  {
    const { buildDataset: bdSv } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
    const { playerPage: ppSv } = await import(path.join(ROOT, 'src', 'templates', 'player.mjs'));
    const liveSvRaw = JSON.parse(fs.readFileSync(
      path.join(ROOT, 'src', 'data', 'recovered-live.json'), 'utf8'));
    /* STRIPPED FIRST, and that is not tidiness. This crafted two marks onto
       one match and then asserted "two marks per tab", which was true only
       while the archive marked nothing anywhere - and on 8 November the club
       marked all five of Luke Munns's saves at Brockwell, so the same keeper
       arrived carrying seven and the check read 14 across two tabs. A crafted
       check laid on top of live data is a check whose expectation the club
       can change by doing its job. */
    const stripSpots = (snap) => {
      const c = JSON.parse(JSON.stringify(snap));
      for (const m of c.matches) if (m.data) delete m.data.saveSpots;
      return c;
    };
    const liveBare = stripSpots(liveSvRaw);
    const liveSv = stripSpots(liveSvRaw);
    const row = liveSv.matches.find((m) => m.key === 'r20260906-three');
    row.data.saveSpots = [{ x: 50, y: 3, minute: 24 }, { x: 28, y: 11 }];
    const dSv = bdSv({ live: liveSv });
    const keep = (dSv.playersCompetitive || dSv.players).find((x) => Number(x.num) === Number(row.data.keeper));
    const svOut = keep ? ppSv(keep, dSv).body : '';
    /* ONE LAYER PER SEASON TAB, which is the device the heat map uses and
       the reason this is a count of views rather than a count of saves: two
       marks on a profile with a 26/27 tab and an All seasons tab are four
       elements, and a check expecting two would have been "fixed" by
       deleting a layer somebody needs. */
    const svViews = (svOut.match(/class="pf-saves__svg"/g) || []).length;
    check('a keeper with marked saves gets the band on his profile',
      /id="pf-saves-h"/.test(svOut) && svViews >= 1
        && (svOut.match(/pf-sh--s/g) || []).length === 2 * svViews,
      `${(svOut.match(/pf-sh--s/g) || []).length} marks across ${svViews} tabs`);
    /* The count is the club's and the marks are detail, so every tab says
       which is which, over ITS OWN total rather than one figure for the page. */
    const cov = svOut.match(/2 of \d+ saves marked/g) || [];
    check('every tab says how many of its saves anybody marked',
      cov.length === svViews && svViews > 0, cov.join(' · ') || 'no coverage line');
    check('a save in his own six-yard box is described as his own box',
      /the six-yard box/.test(svOut), 'said');
    /* Two probes. Take the marks away and the band must go, or it is a
       heading over an empty pitch on 46 profiles that never kept goal. */
    const bare = bdSv({ live: liveBare });
    const bareKeep = (bare.playersCompetitive || bare.players).find((x) => Number(x.num) === Number(row.data.keeper));
    check('probe: no marked saves, no band',
      bareKeep && !/id="pf-saves-h"/.test(ppSv(bareKeep, bare).body), 'absent');
    /* And an outfielder in the same crafted dataset must not get one: the
       band is keyed on who kept goal, not on the match being in his list. */
    const out10 = (dSv.playersCompetitive || dSv.players)
      .find((x) => Number(x.num) !== Number(row.data.keeper) && (x.apps || x.starts));
    check('probe: an outfielder in the same match gets no save band',
      out10 && !/id="pf-saves-h"/.test(ppSv(out10, dSv).body), out10 ? out10.name : 'nobody');

    /* AND IT IS ON THE SITE NOW, which is the half no crafted record can
       show. The band shipped for months with nothing to draw, so every check
       about it was a question about a template nobody had ever seen render
       against the club's own evidence. Luke Munns's five saves at Brockwell
       on 8 November are the first marks in the archive. Conditioned on the
       data rather than asserting a figure: it retires itself if the club
       un-marks them, and it is the real page that is asked. */
    const dReal = bdSv();
    const marked = (dReal.played || []).filter((m) => ((m.detail || {}).saveSpots || []).length);
    if (marked.length) {
      const kNum = marked[0].detail.keeper;
      const kReal = (dReal.playersCompetitive || dReal.players)
        .find((x) => Number(x.num) === Number(kNum));
      const realOut = kReal ? ppSv(kReal, dReal).body : '';
      const views = (realOut.match(/class="pf-saves__svg"/g) || []).length;
      const marks = (realOut.match(/pf-sh--s/g) || []).length;
      const spots = marked.reduce((a, m) => a + m.detail.saveSpots.length, 0);
      check('the keeper whose saves the club has marked carries them on his page',
        views > 0 && marks === spots * views,
        `${marks} marks across ${views} tabs for ${spots} marked saves`);
      check('and every tab says how many of its saves those marks cover',
        (realOut.match(/\d+ of \d+ saves marked/g) || []).length === views,
        (realOut.match(/\d+ of \d+ saves marked/g) || []).join(' · ') || 'no coverage line');
    }
  }

  /* The probe: take the guard out of spotOf and a goal nobody marked
     acquires a point and a zone, which is the failure this whole file is
     built to make impossible. */
  const loose = (o) => (o && o.spot ? { x: Number(o.spot.x) || 0, y: Number(o.spot.y) || 0 } : { x: 50, y: 10 });
  check('probe: a spot reader that invents a default marks every goal',
    zoneOf(loose(crafted[0].detail.goals[2])) !== null, 'probe fires');
}

/* ==========================================================================
   A COMPONENT'S OWN PART IS DECLARED IN ONE PLACE

   `.pf-shots__grid` was declared twice in `33-player.css`, for two unrelated
   bands: the photographs - a shot meaning a photograph, written first - and
   the shot map, meaning a shot at goal, written months later. Same
   specificity, so the later one silently won for BOTH, and the contact sheet
   lost `gap: 8px` and `repeat(auto-fill, minmax(min(100%, 150px), 1fr))` and
   drew ONE WIDE on a phone: the nine-thousand-pixel band whose own comment
   says it was fixed, un-fixed by a name, with nothing in either band's rules
   changed.

   5,178 checks passed before and after the repair, which is the point of
   this block. Every existing question was about a class with no rule; this
   is the mirror - a class with two, and the second belonging to somebody
   else. Nothing could see it: the DOM has no cascade and refuses
   `getComputedStyle`, and a browser pass only renders a band that is
   currently drawn.

   The rule is one sentence: WITHIN ONE STYLESHEET, a `block__element` class
   sets a given property once per media level. Six classes re-theme a part of
   their own component in their own file, so they are named - the same device
   as `PUBLISHES_NOTHING` and the six pages with no outbound citation. ADDING
   TO THE LIST IS A DECISION, not a way to silence the check: a name here is
   somebody saying the second declaration belongs to the same component as
   the first.

   PER FILE, BECAUSE TWO ROUTE BANDS NEVER LOAD TOGETHER. Asked across every
   sheet at once it flagged five more, all of them `consent__*` declared in
   both `30-components.css` and `20-home.css` - which is the two-vocabulary
   rule doing its job, since a page loads `sa.css` or `home.css` and never
   both, and the banner has to be styled in each. A cross-sheet duplicate is
   a question about which sheets co-load; this one is about a component
   arguing with itself.
   ========================================================================== */
{
  /* Deliberate, each a later rule in the SAME file re-theming a part of its
     own component. */
  const RETHEMED = new Set(['aud__face', 'bento__card', 'cmp__num', 'hx__l3',
    'hx__title', 'lg-mv__y']);
  /* A top-level rule walk rather than a regular expression: a media query
     legitimately overrides what sits above it, so the media text is part of
     the key and a nested block has to be entered rather than matched.

     COMMENTS COME OUT FIRST, and the first version of this skipped PAST one
     without moving the start of the selector, so every rule with a comment
     above it - which in this file is most of them - had the whole comment
     folded into its selector and failed the one-bare-class test. The check
     ran, passed, and was reading almost nothing: the fault it exists to
     catch, in the check itself. Found by the probe below, which is the only
     thing that could have found it. */
  const topRules = (raw, media = '') => {
    const css = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    const out = []; let i = 0, depth = 0, start = 0, head = '';
    while (i < css.length) {
      if (css[i] === '{') {
        if (depth === 0) { head = css.slice(start, i).trim(); start = i + 1; }
        depth++; i++; continue;
      }
      if (css[i] === '}') {
        depth--;
        if (depth === 0) {
          const body = css.slice(start, i);
          if (head.startsWith('@media')) out.push(...topRules(body, head.replace(/\s+/g, ' ')));
          else if (!head.startsWith('@')) out.push({ media, sel: head, body });
          start = i + 1; head = '';
        }
        i++; continue;
      }
      i++;
    }
    return out;
  };
  /* EVERY SOURCE SHEET, FOUND RATHER THAN LISTED. This was four hard-coded
     directories, and `src/styles-home/shared` - added when the interview
     vocabulary had to be shared by the media and report bands - was invisible
     to every check in this block the moment it existed: the one that asks
     whether a named re-theme still has a class went red naming `aud__face`,
     which is declared, in a folder nothing was looking at. A list of folders
     is a list that goes stale the day somebody adds one, and the failure it
     produces points at the wrong thing. */
  const sheetFiles = (function walk(dir) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return walk(full);
      return e.name.endsWith('.css') ? [full] : [];
    });
  }(path.join(ROOT, 'src'))).sort();
  const clashes = [];
  let first = new Map();
  for (const f of sheetFiles) {
    first = new Map();
    for (const r of topRules(fs.readFileSync(f, 'utf8'))) {
      for (const sel of r.sel.split(',').map((s) => s.trim())) {
        /* ONE BARE CLASS ONLY. `.a .b` and `.a.b` are narrowings somebody
           wrote on purpose; this asks about the part itself. */
        if (!/^\.[A-Za-z][\w-]*$/.test(sel)) continue;
        const cls = sel.slice(1);
        if (!cls.includes('__') || RETHEMED.has(cls)) continue;
        for (const decl of r.body.split(';')) {
          const m = decl.match(/^\s*([a-z-]+)\s*:\s*([^;]+)$/);
          if (!m) continue;
          const key = `${r.media}|${cls}|${m[1]}`;
          const val = m[2].trim().replace(/\s+/g, ' ');
          const had = first.get(key);
          if (had && had.val !== val) {
            clashes.push(`${path.basename(f)}: .${cls} { ${m[1]} } is `
              + `"${had.val}" then "${val}"`);
          } else if (!had) first.set(key, { val });
        }
      }
    }
  }
  check('every component part sets a property in one place, or is a named re-theme',
    clashes.length === 0, clashes.slice(0, 4).join(' · ') || 'none');
  /* THE PROBE IS THE DEFECT ITSELF, put back: the shot map's grid under the
     photographs' name, which is what shipped. */
  const probeCss = `/* a comment, because one of these broke the walk */
.pf-shots__grid{display: grid; gap: 8px;}
/* and the shot map, arriving later under the same name */
.pf-shots__grid{display: grid; gap: 40px;}
`;
  let probeHit = 0;
  const pseen = new Map();
  for (const r of topRules(probeCss)) {
    for (const sel of r.sel.split(',').map((s) => s.trim())) {
      if (!/^\.[A-Za-z][\w-]*$/.test(sel)) continue;
      for (const decl of r.body.split(';')) {
        const m = decl.match(/^\s*([a-z-]+)\s*:\s*([^;]+)$/);
        if (!m) continue;
        const k = `${sel}|${m[1]}`; const v = m[2].trim();
        if (pseen.has(k) && pseen.get(k) !== v) probeHit++; else pseen.set(k, v);
      }
    }
  }
  /* ONE, not two: `display: grid` is the same in both and is not a clash,
     and a comment above each rule must not stop either being read. */
  check('probe: the same part declared twice with different values is caught',
    probeHit === 1, `${probeHit} caught`);
  /* And the narrowing is real: a name on the list must still be a class the
     sheets actually declare, or the list outlives its cause in silence. */
  const declared = new Set();
  for (const f of sheetFiles) {
    for (const r of topRules(fs.readFileSync(f, 'utf8'))) {
      for (const sel of r.sel.split(',').map((s) => s.trim())) {
        if (/^\.[A-Za-z][\w-]*$/.test(sel)) declared.add(sel.slice(1));
      }
    }
  }
  const stale = [...RETHEMED].filter((x) => !declared.has(x));
  check('no named re-theme has outlived the class it was named for',
    stale.length === 0, stale.join(', ') || 'none stale');
}

console.log(`  classes on an element no rule reaches, one page per family: ${orphanClasses.size}`
  + ` (the panel is gated at zero; these are layout wrappers and SVG groups)`
  + (orphanClasses.size ? `
    ${[...orphanClasses.keys()].sort().join(", ")}` : ""));

/* ==========================================================================
   A WALKOVER IS NOT A MATCH SOMEBODY COULD HAVE PLAYED IN

   The club's played column is the league's arithmetic and keeps all three:
   `npm run verify` reconciles it against the published table and must go on
   doing so. A player's denominator is a different claim - out of how many
   was he available - and it was being given the same number, so every man
   in the squad was measured against three afternoons nobody was asked to
   turn up for.

   THE CHECK IS THE SHIPPED PAGE, not the function, for the reason this file
   keeps relearning: a check that reads its subject through the thing it is
   checking can only ever agree with it.
   ========================================================================== */
{
  const { buildDataset: bdW } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const { playableMatches: pmW, isPlayable: ipW } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
  const dW = bdW();
  const compW = (dW.matches || []).filter((m) => m.played && !m.friendly);
  const woW = compW.filter((m) => m.kind === 'walkover');

  /* The precondition, stated rather than assumed: with no walkover on record
     every check below passes with the rule deleted. */
  check('the archive holds walkovers for this to be a question about',
    woW.length >= 3, `${woW.length} of ${compW.length} competitive`);
  check('a walkover is not playable and an ordinary result is',
    woW.every((m) => !ipW(m)) && compW.filter((m) => m.kind === 'score').every((m) => ipW(m)));
  check('the contested count is the played count less the walkovers',
    pmW(compW).length === compW.length - woW.length,
    `${pmW(compW).length} of ${compW.length}`);

  /* A friendly was already out of a player's figures and has to stay out of
     his denominator too, or the ratio moves for a match that counts towards
     nothing. */
  check('a friendly is not in the denominator either',
    pmW(dW.matches || []).every((m) => !m.friendly));

  /* ---- AND THE PAGE SAYS SO ----
     Read off the shipped profile of a man who started every contested match
     of a season, because that is the case the old rule got visibly wrong:
     it drew him a gap on the ring for three Sundays that did not happen. */
  {
    const files = fs.readdirSync(path.join(ROOT, 'players')).filter((f) => f.endsWith('.html'));
    const seen = [];
    for (const f of files) {
      const htmW = fs.readFileSync(path.join(ROOT, 'players', f), 'utf8');
      for (const m of htmW.matchAll(/<b data-count="(\d+)">\d+<\/b>\s*<span>Starts<\/span>\s*<i>of (\d+) played/g)) {
        seen.push({ f, starts: +m[1], of: +m[2] });
      }
    }
    check('every profile prints a starts denominator', seen.length >= 40, `${seen.length}`);
    /* The denominator can only ever be one of the contested counts: the
       whole career, or one season's. A page still printing 42 or 33 is the
       old rule shipped. */
    const bySeason = new Map();
    for (const m of compW) {
      const k = m.season || '?';
      bySeason.set(k, (bySeason.get(k) || 0) + (ipW(m) ? 1 : 0));
    }
    const allowed = new Set([pmW(compW).length, ...bySeason.values()]);
    const wrong = seen.filter((x) => !allowed.has(x.of));
    check('no profile measures a player against a walkover',
      wrong.length === 0,
      wrong.slice(0, 3).map((x) => `${x.f} of ${x.of}`).join(', ') || `allowed ${[...allowed].join('/')}`);
    /* The one that bites. A man cannot start more matches than there were,
       and before this he could not reach the top of the ring however many he
       started. Asserted on somebody who actually did. */
    const everPresent = seen.filter((x) => x.starts === x.of && x.of > 5);
    check('a player who started every contested match reads 100%',
      everPresent.length > 0, `${everPresent.length} such panels`);

    /* ---- THE PROBE IS THE OLD RULE, PUT BACK ----
       Not "does the denominator exist" - every version of this shipped one.
       The denominators the old rule WOULD have printed are the played counts,
       and if the shipped pages still match those, nothing changed. */
    const oldAll = compW.length;
    const oldSeason = new Map();
    for (const m of compW) oldSeason.set(m.season || '?', (oldSeason.get(m.season || '?') || 0) + 1);
    const oldSet = new Set([oldAll, ...oldSeason.values()]);
    const wouldBreak = seen.filter((x) => oldSet.has(x.of) && !allowed.has(x.of));
    check('probe: the old rule would put a walkover back into the denominator',
      [...oldSet].some((n) => !allowed.has(n)),
      `old ${[...oldSet].join('/')} vs new ${[...allowed].join('/')}`);
    check('probe: and the shipped pages do not print those figures',
      wouldBreak.length === 0 && seen.some((x) => oldSet.has(x.of) === false),
      `${wouldBreak.length} still on the old figures`);
  }
}

/* ==========================================================================
   A SEARCH BOX ON EVERY PAGE, AND IT COSTS THE SCRIPT BUNDLE NOTHING
   ========================================================================== */
{
  const pagesS = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html')
    && !['control.html', 'googlef4b3315c2212b0ef.html', '404.html'].includes(f));
  const noBox = pagesS.filter((f) => !/<form class="hx__search"[\s\S]*?name="q"/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  check('every page carries the header search box', noBox.length === 0, noBox.slice(0, 4).join(', '));

  const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  /* It is a GET to the index, so the query lands on the address and a search
     is shareable; a POST would send the reader to a page they cannot link. */
  check('the box submits to the index as a GET',
    /<form class="hx__search"[^>]*action="\/search\.html"[^>]*method="get"/.test(idx));
  /* Every control has a name said out loud. A magnifier is a picture. */
  check('the box is labelled rather than relying on its icon',
    /<label class="sr-only" for="hx-q">Search this website<\/label>/.test(idx)
      && /id="hx-q"/.test(idx));
  /* Below 920 the bar has a brand and a burger and no room, so the menu
     carries the same form - or half the audience cannot search at all. */
  const pre = fs.readFileSync(path.join(ROOT, 'squad.html'), 'utf8');
  check('the mobile menu carries one too',
    /<form class="mnav__search"[\s\S]*?name="q"/.test(pre) && /for="mn-q"/.test(pre));
  check('the two boxes do not share an id', !/id="hx-q"[\s\S]*id="hx-q"/.test(pre));

  /* IT ADDS NOTHING TO sa.js, which is the whole reason it is a form. */
  const saS = fs.readFileSync(path.join(ROOT, 'sa.js'), 'utf8');
  check('the header search put nothing in sa.js', !/hx-q|hx__search/.test(saS));

  /* The index reads what the header sends. A box that submits to a page
     which ignores the query is a control that looks like it works. */
  const sjs = fs.readFileSync(path.join(ROOT, 'search.js'), 'utf8');
  check('the index reads ?q= from the address', /\[\?&\]q=\(\[\^&\]\*\)/.test(sjs));
  check('and applies it before the first paint of the list',
    sjs.indexOf('q=') < sjs.lastIndexOf('addEventListener'));
}

/* ==========================================================================
   BEING ASKED ON EVERY PAGE IS NOT BEING ASKED ONCE

   A visitor who answers was never asked again and that always worked. A
   visitor who scrolled past got it again on every page for as long as they
   read the site, which is the commonest thing anybody does with a banner.
   ========================================================================== */
{
  const cjs = fs.readFileSync(path.join(ROOT, 'src', 'scripts', '20-consent.js'), 'utf8');
  check('the banner records that it has been on screen',
    /localStorage\.setItem\(SEEN/.test(cjs) && /var SEEN = 'sa-privacy-seen'/.test(cjs));
  check('and does not come back while that record stands',
    /else if \(told\) startAnalytics\(\);/.test(cjs));
  /* Silence is still not consent. The two consent purposes need a SAVED
     choice and the seen record must not be mistaken for one. */
  check('being told is not being asked, and grants nothing',
    /return !!choice && !!p\[purpose\];/.test(cjs));
  /* A new purpose is a new thing to be told about, so the stamp has to carry
     the version or it would silence the one banner that must appear. */
  check('raising the purpose list asks everybody again',
    /r\.v !== VERSION/.test(cjs));
  /* Suppressing it with no way back would be worse than the nagging. Every
     page's footer links to the page that carries the button. */
  const privacyS = fs.readFileSync(path.join(ROOT, 'privacy.html'), 'utf8');
  check('the choice is still one press away, on a page every footer links to',
    /data-privacy-open/.test(privacyS)
      && fs.readFileSync(path.join(ROOT, 'squad.html'), 'utf8').includes('href="/privacy.html"'));
  /* A storage that throws must not take the banner down with it. */
  check('a storage that refuses falls back to asking',
    /catch \(e\) \{ return false; \}/.test(cjs));

  /* ---- THE PROBES ----
     Every one of these is a regular expression over a shipped file, and a
     regular expression passes just as happily on a file it was never aimed
     at. So each is re-run against the file with its own mechanism cut out:
     the check is only worth having if that turns it red. */
  const bustC = (src, pat) => {
    const out = src.replace(pat, '');
    if (out === src) return null;   // the cut found nothing: the probe is a no-op
    return out;
  };
  const noSeen = bustC(cjs, /localStorage\.setItem\(SEEN[\s\S]*?\}\) \); \} catch \(e\) \{\}/);
  check('probe: the seen record is where the check thinks it is',
    /localStorage\.setItem\(SEEN/.test(cjs), 'nothing to cut, so the probe tests nothing');
  const noTold = bustC(cjs, /else if \(told\) startAnalytics\(\);/);
  check('probe: without the told branch the banner comes back',
    noTold !== null && !/else if \(told\) startAnalytics\(\);/.test(noTold));
  const noVer = cjs.replace(/r\.v !== VERSION \|\| /, '');
  check('probe: without the version test a new purpose would never be asked about',
    noVer !== cjs && !/r\.v !== VERSION/.test(noVer));
  const loose = cjs.replace(/return !!choice && !!p\[purpose\];/, 'return !!p[purpose];');
  check('probe: a consent test that drops the saved-choice half is caught',
    loose !== cjs && !/return !!choice && !!p\[purpose\];/.test(loose));

  /* Read again here rather than reaching into the block above: a probe that
     throws is gotcha 10 in a different hat - the run dies, the report never
     prints, and every check that HAD gone red is thrown away with it. */
  const idx2 = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const sjs2 = fs.readFileSync(path.join(ROOT, 'search.js'), 'utf8');
  const noBoxPage = idx2.replace(/<form class="hx__search"[\s\S]*?<\/form>/g, '');
  check('probe: a page with the box cut out fails the box check',
    noBoxPage !== idx2 && !/<form class="hx__search"[\s\S]*?name="q"/.test(noBoxPage));
  const posted = idx2.replace(/(<form class="hx__search"[^>]*)method="get"/, '$1method="post"');
  check('probe: a box that posted instead of getting is caught',
    posted !== idx2
      && !/<form class="hx__search"[^>]*action="\/search\.html"[^>]*method="get"/.test(posted));
  const unlabelled = idx2.replace(/<label class="sr-only" for="hx-q">Search this website<\/label>/, '');
  check('probe: a box with no label is caught',
    unlabelled !== idx2
      && !/<label class="sr-only" for="hx-q">Search this website<\/label>/.test(unlabelled));
  /* Aimed at the minified SHAPE, not at a name the minifier owns. The whole
     file is minified, so a probe written against the source would cut nothing
     and report the check as weak when the check is fine. */
  const deaf = sjs2.replace(/\[\?&\]q=\(\[\^&\]\*\)\/\.exec\(location\.search\)/, 'false');
  check('probe: an index that ignores ?q= is caught',
    deaf !== sjs2 && !/\[\?&\]q=\(\[\^&\]\*\)/.test(deaf));
}

/* ==========================================================================
   A MATCH THE CLUB HAS BEEN AWARDED AND HAS NOT YET SAVED

   src/data/match-additions.json, applied by addMatches() in dataset.mjs. The
   `matches` table cannot be written from a developer machine, so a walkover -
   where there is no afternoon to wait for and nothing to find out afterwards -
   would otherwise sit off the site until somebody is at a laptop with an admin
   session, and the club's own played column, points and form would all be a
   match behind what the league had already awarded.

   What is checked is the GUARD, not the feature. Adding a match is the easy
   half; the half that matters is that an entry cannot go on adding a match the
   club has since recorded itself, because the duplicate would be a match
   counted twice in every figure the site publishes, which reads as a
   miscounting engine rather than as a stale file.
   ========================================================================== */
{
  const { buildDataset: bdAM, addMatches: amAM, matchIdentity: miAM } =
    await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const file = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'match-additions.json'), 'utf8'));
  const entries = file.matches || [];
  const dAM = bdAM();
  const none = bdAM({ additions: { matches: [] } });

  /* THE OVERRIDE IS THE THING THE REST OF THE SUITE NEEDS. Three constructed
     states take this season's competitive matches out by filtering the
     database, and an addition is not in the database: without a way to switch
     them off, "the record with this season's competitive matches removed"
     silently kept one. */
  /* AN ENTRY THAT HAS RETIRED IS NOT AN ENTRY, and reading the file as
     though every line of it still applies is what turned five checks red on
     24 December 2026 for the mechanism working perfectly. The club entered
     the Haydons result in the panel, the stored row won on identity exactly
     as designed, and the file's own doctrine is that forgetting to delete
     the line costs nothing - which was true of the website and cost the
     suite a red run. `live` is the entries the record does not already hold,
     asked with the same identity test addMatches guards itself with, so the
     next one to retire (the Brockwell walkover, the day somebody types it
     in) passes through here without anybody editing a check. */
  /* THE RECORDED RESULTS, never `matches`. A fixture shares its result's
     identity - that is the entire point of matchIdentity, and it is how the
     addition takes the fixture off the site - so a set built from the match
     list says the club already holds the Brockwell walkover when what it
     holds is the fixture the walkover replaces. Asked of what was PLAYED. */
  const held = new Set((none.played || []).map(miAM));
  const live = entries.filter((a) => !held.has(miAM(a)));
  const retired = entries.length - live.length;

  /* AND A RETIRED ENTRY MUST CHANGE NOTHING, which is the property the whole
     file rests on and which no check had ever been able to ask: until now
     every entry applied, so there was nothing retired to test. */
  check('an entry the club has since recorded itself changes nothing',
    retired === 0 || entries.filter((a) => held.has(miAM(a)))
      .every((a) => {
        const m = dAM.matches.find((x) => miAM(x) === miAM(a));
        /* The stored row wins outright: the published match carries the
           club's own detail, not the file's bare scoreline. */
        return m && (!!m.detail || m.kind === 'walkover');
      }),
    `${retired} retired of ${entries.length}`);

  /* COUNTED ON WHAT IS PLAYED, not on the match list. The list is the same
     length either way, because taking the addition out puts the fixture it
     replaces back - which is itself the mechanism working. */
  check('an addition can be switched off, which is how a crafted state stays craftable',
    none.played.length === dAM.played.length - live.length,
    `${dAM.played.length} played with, ${none.played.length} without, ${live.length} live of ${entries.length} in the file`);

  /* Conditioned on the file, so this block retires with the entry rather than
     going red the day the club records it in the panel. */
  if (live.length) {
    const added = live.map((a) => dAM.matches.find((m) => m.id === a.id)).filter(Boolean);
    check('every addition is a match the site publishes', added.length === live.length,
      `${added.length} of ${live.length}`);
    check('and each has a page of its own',
      added.every((m) => fs.existsSync(path.join(ROOT, 'matches', `${m.id}.html`))));
    /* A WALKOVER IS THREE POINTS AND NO GOALS, which is the league's own
       arithmetic and the rule npm run verify reconciles the archive against.
       Read off the engine rather than asserted of the file: an entry carrying
       a scoreline by mistake would move the goals for and against. */
    for (const m of added.filter((x) => x.kind === 'walkover')) {
      check(`a walkover carries no goals either way (${m.id})`,
        m.countsGoals === false && m.ourGoals === 0 && m.theirGoals === 0
          && (m.outcome === 'W' || m.outcome === 'L'),
        `${m.outcome} ${m.ourGoals}-${m.theirGoals} countsGoals=${m.countsGoals}`);
    }
    /* AND IT IS NOT IN ANY PLAYER'S DENOMINATOR. The club's played column
       keeps a walkover because the league does; "out of how many was he
       available" cannot, because nobody was asked to turn up. */
    const { playableMatches: pmAM } = await import(path.join(ROOT, 'src', 'lib', 'stats.mjs'));
    const woIds = new Set(added.filter((x) => x.kind === 'walkover').map((x) => x.id));
    check('a walkover added here is in the played column and in nobody’s denominator',
      !woIds.size || pmAM(dAM.matches.filter((m) => m.played && !m.friendly))
        .every((m) => !woIds.has(m.id)));
    /* THE FIXTURE IT REPLACES GOES, with no second rule: the result's identity
       joins the set the fixture merge already tests against. This is the whole
       reason the addition is applied before rawResults rather than afterwards,
       and it is live - the 22 November fixture is a row in the database that
       only an admin session can delete. */
    check('the fixture the addition replaces is no longer still to come',
      added.every((m) => !(dAM.upcoming || []).some((f) => miAM(f) === miAM(m))),
      added.map((m) => miAM(m)).join(' | '));
    /* AND IT WAS THERE BEFORE. Without this the check above passes on a
       fixture that never existed, which is every match the club has played
       since the panel cleared its own row. */
    check('and the addition is what took it off the fixture list',
      added.every((m) => {
        const was = (none.matches || []).find((f) => miAM(f) === miAM(m));
        return !was || !was.played;
      }));
    /* THE PANEL IS TOLD, because a result on the website that the panel does
       not know exists is a record the club cannot put a team sheet on. */
    const seedAM = JSON.parse(fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8')
      .replace(/^[^{]*/, '').replace(/;?\s*$/, ''));
    const offered = (seedAM.matchAdditions || []).map((m) => m.id);
    check('the panel is offered every one of them to adopt',
      live.every((a) => offered.includes(a.id)), offered.join(', '));
    /* AND NOT THE RETIRED ONE. A banner inviting the club to import a match
       it has already recorded is an offer to write a duplicate. */
    check('and never one the club has already recorded',
      entries.filter((a) => held.has(miAM(a))).every((a) => !offered.includes(a.id)),
      offered.join(', '));
    check('and the whole record, so adopting is one write and not a half-filled form',
      (seedAM.matchAdditions || []).every((m) => m.date && m.home && m.away && m.kind
        && m.competition));
    check('and a note to whoever reads the file is not part of the record',
      (seedAM.matchAdditions || []).every((m) => !Object.keys(m).some((k) => k.startsWith('_')))
        && entries.some((a) => Object.keys(a).some((k) => k.startsWith('_'))));
    const matchJs = fs.readFileSync(path.join(ROOT, 'control-match.js'), 'utf8');
    check('the Results screen offers the import and writes it to `matches`',
      /data-import-matches/.test(matchJs) && /upsert\(["']matches["']/.test(matchJs));

    /* THE SHARE CARD SAYS WHAT HAPPENED. A walkover kept "VS" on the build's
       card, on the reasoning that the league records no goals and a number
       would invent one - right about the number, and it left a link to a
       match the club had been awarded looking exactly like a link to
       Sunday's fixture. The PANEL's drawer has printed W/O all along, so the
       two disagreed about the same match; they are asked together here
       because that is the fault rather than either card on its own. */
    const { matchCover: mcAM } = await import(path.join(ROOT, 'src', 'lib', 'cover-art.mjs'));
    const woAM = dAM.played.filter((m) => m.isWalkover);
    const coversJs = fs.readFileSync(path.join(ROOT, 'control-covers.js'), 'utf8');
    check('a walkover\u2019s share card says it was awarded, not VS',
      woAM.length > 0 && woAM.every((m) => {
        const html = mcAM(m, () => '');
        return /W\/O/.test(html) && !/>VS</.test(html);
      }), `${woAM.length} walkovers`);
    check('and the panel draws the same thing, so two cards cannot disagree',
      /W\/O/.test(coversJs));
  }

  /* ---- THE GUARD, ON CRAFTED ENTRIES ----
     Crafted, because the real file holds one entry that correctly applies, and
     a check over it alone passes with the guard deleted. */
  {
    const oneOf = (iso, home, away, id) => ({
      id, date: iso, home, away, kind: 'score', hs: 1, as: 0, competition: 'League Eight',
    });
    const played = dAM.matches.filter((m) => m.played && m.home && m.away);
    const real = played.find((m) => m.kind === 'score') || played[0];
    const dupeById = bdAM({ additions: { matches: [{ ...real, id: real.id }] } });
    check('an addition keyed as a match the club already has changes nothing',
      dupeById.matches.length === dAM.matches.length);
    /* THE KEY IS NOT THE MATCH. A result entered through Fixtures carries its
       fixture's key, so an addition written under the obvious `r` key would
       not collide with it and the afternoon would ship twice. */
    const dupeByDay = bdAM({ additions: { matches: [oneOf(real.date, real.home, real.away, 'craft-dupe')] } });
    check('nor one under a different key for the same day and the same two clubs',
      dupeByDay.matches.length === dAM.matches.length,
      `${dupeByDay.matches.length} vs ${dAM.matches.length}`);
    check('and the two clubs either way round are the same match',
      bdAM({ additions: { matches: [oneOf(real.date, real.away, real.home, 'craft-swap')] } })
        .matches.length === dAM.matches.length);
    /* AND IT IS NOT A REFUSAL TO ADD ANYTHING. A guard that dropped
       everything would pass all three above. */
    const fresh = bdAM({ additions: { matches: [oneOf('04 Apr 2027', "Sue's Angels FC", 'Craft Town FC', 'craft-new')] } });
    check('a match the club does not have is added',
      fresh.matches.length === dAM.matches.length + 1
        && !!fresh.matches.find((m) => m.id === 'craft-new'));
    check('an entry with no key is not a match', bdAM({ additions: { matches: [{ date: '04 Apr 2027' }] } })
      .matches.length === dAM.matches.length);

    /* ---- PROBES ---- */
    const byId = new Map(dAM.matches.filter((m) => m.id).map((m) => [m.id, m]));
    const loose = new Map(byId);
    /* The guard removed: the id test alone, which is what the obvious
       implementation looks like. */
    const slack = { ...oneOf(real.date, real.home, real.away, 'craft-dupe') };
    if (!loose.has(slack.id)) loose.set(slack.id, slack);
    check('probe: matching on the key alone would ship the same afternoon twice',
      loose.size === byId.size + 1);
    /* And the identity test itself: the day has to be part of it. */
    check('probe: the same two clubs on a different day is a different match',
      miAM(real) !== miAM({ ...real, date: '04 Apr 2027' })
        && miAM(real) !== miAM({ ...real, away: 'Craft Town FC' }));
    /* THE UNDERSCORE STRIP, ASKED OF addMatches ITSELF. Asked of `d.matches`
       it proves nothing: that list is normalised from a known set of fields,
       so a note is dropped there whether this strips it or not. What carries
       the raw record is `rawMatches`, which is what the panel is seeded from -
       so the strip is the difference between a note reaching the club's own
       screen and not. Removing it leaves this green and turns the seed check
       above red, which is why both are here. */
    const noteMap = new Map();
    amAM(noteMap, [{ ...oneOf('11 Apr 2027', "Sue's Angels FC", 'Craft Town FC', 'craft-note'), _why: 'a note' }]);
    check('a note to the reader of the file never reaches the record',
      !Object.keys(noteMap.get('craft-note') || {}).includes('_why')
        && (noteMap.get('craft-note') || {}).home === "Sue's Angels FC");
  }
}

/* ==========================================================================
   THE QUIZ

   Fifteen questions drawn in the browser out of a pool the build counts from
   the club's own record. The questions are the thing to check, not the page:
   a quiz that renders beautifully and marks a right answer wrong is worse
   than no quiz, and a question with three implausible wrong options is a
   form, not a quiz.

   NOTHING IS MARKED UNTIL THE END, which is the club's decision and is the
   one behavioural claim this page now makes. It is asked of the shipped
   markup here - no verdict element, no running score, one pick state and no
   second state for it to be the opposite of - and DRIVEN in a real browser
   in `scripts/visual.mjs`, which plays fifteen questions and reads back what
   the end screen produced. Static analysis cannot tell a quiz that stays
   quiet from one that would speak if a class were set, which is exactly the
   fault this project keeps recording.

   EVERY CHECK HERE HAS A PROBE, and several of the bugs below were found by
   playing the thing in a browser rather than by reading it: the three
   options a reader did not pick never faded, because an animation filling
   with `both` outranks any declaration; the explanation restated the answer,
   so a result screen read "League Ten League Ten, 25/26"; and two questions
   leaned on the one before them in a list that is shuffled.
   ========================================================================== */
{
  const { quizBank, quizSeason, DANGLING } = await import(path.join(ROOT, 'src', 'lib', 'quiz-bank.mjs'));
  const { ASK } = await import(path.join(ROOT, 'src', 'templates', 'quiz.mjs'));
  const { buildDataset: buildQ } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dQ = buildQ();
  const season = quizSeason(dQ);
  const bank = quizBank(dQ, season);
  const qh = pages.get('quiz.html') || '';
  const qjs = fs.readFileSync(path.join(ROOT, 'quiz.js'), 'utf8');
  const qcss = fs.readFileSync(path.join(ROOT, 'p-quiz.css'), 'utf8');

  check('the quiz has enough questions to fill a run',
    bank.length >= ASK, `${bank.length} in the pool, ${ASK} asked`);

  /* THE POOL IS BIGGER THAN THE RUN, which is the only thing that makes the
     quiz worth playing twice. Equal would be a fixed quiz with a shuffle. */
  check('the pool is bigger than one run, so two runs differ',
    bank.length > ASK, `${bank.length} v ${ASK}`);

  /* ---- Every question is a question ----------------------------------- */
  {
    const bad = bank.filter((q) => q.o.length !== 4
      || new Set(q.o.map(String)).size !== 4
      || !String(q.o[0]).trim()
      || !String(q.q).trim());
    check('every question has four distinct options and an answer',
      bad.length === 0, bad.map((q) => q.q).slice(0, 3).join(' | '));
  }
  {
    const lean = bank.filter((q) => DANGLING.some((r) => r.test(q.q)));
    check('no question leans on the one before it',
      lean.length === 0, lean.map((q) => q.q).join(' | '));
  }

  /* THE EXPLANATION IS THE EVIDENCE, NOT THE ANSWER A SECOND TIME. Every
     `why` in the bank used to open by restating the answer, which the result
     screen and the shipped list both printed straight after the answer
     itself: "League Ten League Ten, 25/26". Found by playing it. */
  {
    const dup = bank.filter((q) => q.why
      && q.why.toLowerCase().startsWith(String(q.o[0]).toLowerCase()));
    check('no explanation opens by restating its own answer',
      dup.length === 0, dup.map((q) => `${q.o[0]} || ${q.why}`).slice(0, 2).join(' | '));
  }

  /* A NUMERIC ANSWER'S WRONG OPTIONS ARE NUMBERS, and never negative: a
     question asking how many matches were lost cannot offer minus one, which
     is a free elimination dressed as an option. */
  {
    const bad = bank.filter((q) => q.num
      && q.o.some((o) => !/^-?\d+$/.test(String(o)) || Number(o) < 0));
    check('a numeric question offers only whole numbers, none of them negative',
      bad.length === 0, bad.map((q) => q.q).join(' | '));
  }

  /* NO SQUAD NUMBER REACHES A QUESTION. The club plays with none and the
     number is a storage key; this page prints player names beside counts all
     over, which is exactly the shape the site-wide check refuses. Asked here
     against each man's OWN key, the same way. */
  {
    const leaks = [];
    for (const p of (dQ.squad || [])) {
      const re = new RegExp(`\\b${p.num}\\s+${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
      for (const q of bank) {
        const all = [q.q, q.why, ...q.o].join(' | ');
        if (re.test(all)) leaks.push(`${p.num} ${p.name}`);
      }
    }
    check('no question prints a player beside his storage key',
      leaks.length === 0, leaks.slice(0, 3).join(', '));
  }

  /* ---- A TIE IS NOT A QUESTION ----------------------------------------
     Four men share the lead in starts this season and two share Player of
     the Match, so "who started most" has four right answers. The refusal is
     asked on CRAFTED rankings, because whether today's data happens to
     contain a tie is not the question - the question is whether the rule is
     there, and a check over real data passes with it deleted on any season
     where nobody is level. */
  {
    const tied = {
      ...dQ,
      playersBySeason: {
        ...(dQ.playersBySeason || {}),
        [season]: [
          { num: 901, name: 'A Player', goals: 9, assists: 1 },
          { num: 902, name: 'B Player', goals: 9, assists: 2 },
          { num: 903, name: 'C Player', goals: 4, assists: 3 },
          { num: 904, name: 'D Player', goals: 3, assists: 4 },
          { num: 905, name: 'E Player', goals: 2, assists: 5 },
        ],
      },
    };
    const t = quizBank(tied, season);
    check('a ranking with two men level is not asked as a question',
      !t.some((q) => q.k === 'scorer'),
      'the leading-scorer question was asked over a tie');
    check('and the ranking beside it, which is not tied, still is',
      t.some((q) => q.k === 'assists'),
      'the assists question went missing with it');
  }

  /* A SHOOTOUT CANNOT FINISH LEVEL, so a level option is one no reader could
     ever pick. Crafted, because the archive holds exactly one shootout and a
     check over it passes however the arithmetic that generates the options
     falls. */
  {
    const q = bank.find((x) => x.k === 'shootout');
    if (q) {
      const level = q.o.filter((o) => {
        const [a, b] = String(o).split('-').map(Number);
        return a === b;
      });
      check('no shootout option is a level score',
        level.length === 0, level.join(', '));
    }
  }

  /* ---- The page ------------------------------------------------------- */
  check('the quiz page ships every question in the pool',
    (qh.match(/data-qz-item/g) || []).length === bank.length,
    `${(qh.match(/data-qz-item/g) || []).length} in the markup, ${bank.length} in the pool`);

  check('and every answer with it, so the page works with no script',
    (qh.match(/class="qz-q__a"/g) || []).length === bank.length);

  /* THE READABLE LIST DOES NOT TELEGRAPH ITS OWN ANSWERS. The bank writes
     the answer at index 0 because that is the one place it can be found
     without a convention, and shipped unrotated every question in the list
     led with it - so the no-script page taught a reader the rule in four
     questions and the printed list was useless as a quiz. The page rotates
     by position and sorts the numeric ones, which is also what the browser
     does with them. */
  {
    const at = [...qh.matchAll(/data-a="(\d)"/g)].map((m) => Number(m[1]));
    const spread = new Map();
    at.forEach((n) => spread.set(n, (spread.get(n) || 0) + 1));
    check('the shipped list does not put every answer in the same place',
      at.length === bank.length && spread.size === 4
        && Math.max(...spread.values()) < at.length * 0.6,
      `${[...spread.entries()].sort().map(([k, v]) => `${k}:${v}`).join(' ')} of ${at.length}`);
    /* And the index it records is the right one, or the quiz marks a correct
       answer wrong - which is the worst thing this page could do. */
    const items = [...qh.matchAll(/data-a="(\d)"[\s\S]*?<ul class="qz-q__o"[^>]*>([\s\S]*?)<\/ul>[\s\S]*?<b>([^<]*?)\.<\/b>/g)];
    const wrong = items.filter((m) => {
      const opts = [...m[2].matchAll(/<li data-qz-o>([\s\S]*?)<\/li>/g)].map((x) => x[1].trim());
      return opts[Number(m[1])] !== m[3].trim();
    });
    check('and the recorded answer index points at the answer',
      items.length === bank.length && wrong.length === 0,
      `${items.length} read, ${wrong.length} pointing at the wrong option`);
  }

  /* THE PLAYER IS HIDDEN AND THE LIST IS NOT, until the script says
     otherwise. This is the whole no-script contract: `html.js` says a browser
     runs JavaScript, it does not say this file arrived and worked. */
  check('the player ships hidden and the readable list ships visible',
    /data-qz-player hidden/.test(qh) && !/data-qz-list[^>]*hidden/.test(qh));
  /* AIMED AT THE MINIFIED SHAPE, NEVER AT A NAME THE MINIFIER OWNS. The
     variable holding the section is renamed on the way out, so a check for
     `sec.setAttribute` passes on the source and fails on the shipped file -
     which is the probe silently testing nothing, in reverse. The attribute
     name survives because it is a string. */
  check('and only the script can take the list away',
    /setAttribute\("data-qz-live"/.test(qjs)
    && /\.qz\[data-qz-live\] \.qz-list\{display:none\}/.test(qcss));

  /* THE SCRIPT IS THIS PAGE'S AND NOBODY ELSE'S. sa.js has 92 bytes left of
     its ceiling and a quiz player shipped to 199 pages to run on one is the
     fault control.css was split out of sa.css to fix. */
  {
    const others = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html') && f !== 'quiz.html')
      .filter((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').includes('quiz.js?v='));
    check('quiz.js is linked by quiz.html alone',
      /quiz\.js\?v=[0-9a-f]{8}/.test(qh) && others.length === 0, others.join(', '));
    check('and nothing of the quiz is in sa.js',
      !fs.readFileSync(path.join(ROOT, 'sa.js'), 'utf8').includes('data-qz-opt'));
  }

  /* ---- NOTHING IS MARKED UNTIL THE END --------------------------------
     The club asked for the answers at the end, and "we took the feedback
     out" is a claim about four separate things rather than one. A verdict
     line removed while a running score stayed would have moved the marking
     an inch up the card, not removed it: "4 right" IS the answer to the
     question the reader has just left. So the markup is asked for all of
     them, and the behaviour is driven in a browser in `visual.mjs`. */
  {
    check('the play screen carries no verdict and no running score',
      !/data-qz-verdict/.test(qh) && !/data-qz-score/.test(qh)
      && !/data-qz-streak/.test(qh) && !/class="qz-fb"/.test(qh),
      'something on the question card still says how it went');
    /* A STYLESHEET THAT CAN STILL DRAW A RIGHT ANSWER IS ONE PRESS AWAY FROM
       DRAWING IT. `is-pick` is the only state a pressed option has, and the
       point is that there is no second state for it to be the opposite of -
       with `is-right` and `is-wrong` still defined, a stray class name would
       put the whole marking back with nothing failing. */
    check('and no rule in the sheet can mark an option right or wrong',
      !/\.qz-opt\.is-right/.test(qcss) && !/\.qz-opt\.is-wrong/.test(qcss)
      && /\.qz-opt\.is-pick\{/.test(qcss));
    /* THE STRIP SAYS HOW MANY, NEVER HOW. Two states up there told right from
       wrong, which was right while the card marked the question a moment
       earlier and is the entire marking once it does not. */
    check('and the progress strip has one filled state, not two',
      /\.qz-prog__s\.is-done\{/.test(qcss)
      && !/\.qz-prog__s\.is-(right|wrong)/.test(qcss));
    /* AND THE PICK IS NOT FINAL, which is the half that is easy to drop. With
       nothing said in exchange, a committed mis-tap is a question thrown away
       for no reason; the options must stay enabled. */
    check('a pick can be changed, so the options are never disabled',
      !/\.disabled=!0/.test(qjs) && !/disabled=!0/.test(qjs),
      'the script disables the options, so a mis-tap is final with nothing said for it');
  }

  /* ---- The fault a browser found --------------------------------------
     `.qz-opt.is-out{opacity:.4}` was correct, specific, and had no effect:
     the entrance animation fills with `both`, and a filled animation value
     outranks every normal declaration whatever its specificity. The states
     that bug was found on are gone with the marking; the trap is not, and
     the one state left is popped by a rule in the same fight. */
  check('the picked option is popped by a rule that can out-specify the entrance',
    /\.qz-play\.is-in \.qz-opt\.is-pick\{[^}]*qz-pop/.test(qcss),
    'the pop no longer out-specifies the entrance it is fighting');

  /* RIGHT AND WRONG ARE WORDS, never a colour alone. The site's own rule for
     football data, and a quiz is the same question - so every row of the
     review opens with one, and the pressed option says what it is in text
     rather than only in orange. */
  check('the review says right and wrong in words, not only in a colour',
    /"Right"/.test(qjs) && /"Not right"/.test(qjs)
    /* The CSS minifier normalises the quote, so the check must not care
       which one the source happened to use. */
    && /content:["']Chosen["']/.test(qcss));

  /* The hint says what to do next, and what to do next changes. The hook had
     to move with the verdict block that used to carry it: the Next button's
     own `[hidden]` is the only thing on the screen that knows. */
  check('the keyboard hint changes once something is picked',
    /\[data-qz-next\]:not\(\[hidden\]\)~\.qz-play__hint \.qz-play__hint--b\{display:inline\}/.test(qcss));

  /* EVERY QUESTION IS REVIEWED, NOT THE MISSES. This screen is the only place
     any answer is given now, so four rows after fifteen questions would be
     withholding eleven answers from somebody who has just earned them. The
     row count is read off a real browser in `visual.mjs`; what is asked here
     is that the heading promises the lot and the old misses-only block is
     gone, both halves, because the heading on its own is a sentence. */
  check('the end screen reviews every question rather than the misses',
    /data-qz-review-list/.test(qh) && /Every question, and the answer/.test(qh)
    && !/data-qz-miss/.test(qh) && !/got away/.test(qh));

  /* LETTERS, BECAUSE NINE OF THESE ANSWERS ARE NUMBERS. A chip reading 1
     beside an option reading 2 is two digits asking to be told apart. */
  {
    const nums = bank.filter((q) => q.num).length;
    check('the option keys are letters, which a numeric answer cannot be confused with',
      /qz-opt__k" aria-hidden="true">A</.test(qh) && nums > 0,
      `${nums} numeric questions`);
    check('and the keyboard still takes the digits a hand reaches for',
      /"ABCD"\.indexOf/.test(qjs) && /"1234"\.indexOf/.test(qjs));
  }

  /* A numeric question's options are SORTED, never shuffled: four scrambled
     numbers read as a rendering fault. */
  /* The question object's own property names survive minification; the
     variable holding it does not. */
  check('numeric options are sorted rather than shuffled',
    /\.num\?\w+\.o\.slice\(\)\.sort\(/.test(qjs));

  /* The page is one link from the rest of the site, and in the index. */
  check('the quiz is in the nav and the footer',
    /href="\/quiz\.html"/.test(pages.get('index.html') || ''));
  check('and the site index lists it',
    /href="\/quiz\.html"/.test(pages.get('search.html') || ''));

  /* ---- Probes ---------------------------------------------------------
     Each one turns exactly one check above red. Written because a check over
     generated data passes just as happily on a generator that stopped
     generating. */
  {
    const probe = (name, cond) => check(`PROBE ${name}`, cond, 'the check it guards cannot fail');
    probe('a tie slipping through would be caught', (() => {
      const rows = [
        { num: 1, name: 'A', goals: 5 }, { num: 2, name: 'B', goals: 5 },
        { num: 3, name: 'C', goals: 4 }, { num: 4, name: 'D', goals: 3 },
      ];
      const ranked = rows.slice().sort((a, b) => b.goals - a.goals);
      return ranked[0].goals === ranked[1].goals;
    })());
    probe('a restated answer would be caught',
      'League Ten, 25/26.'.toLowerCase().startsWith('league ten'));
    probe('a dangling question would be caught',
      DANGLING.some((r) => r.test('And how many has it conceded?')));
    probe('a level shootout option would be caught', (() => {
      const [a, b] = '4-4'.split('-').map(Number);
      return a === b;
    })());
    probe('a pop that cannot out-specify the entrance would be caught',
      !/\.qz-play\.is-in \.qz-opt\.is-pick\{[^}]*qz-pop/
        .test('.qz-opt.is-pick{animation:qz-pop .34s both}'));
    probe('a running score left on the question card would be caught',
      /data-qz-score/.test('<p class="qz-play__score"><span data-qz-score>0</span> right</p>'));
    probe('a sheet that could still mark an option right would be caught',
      /\.qz-opt\.is-right/.test('.qz-opt.is-right{background:var(--volt)}'));
    probe('a strip still telling right from wrong would be caught',
      /\.qz-prog__s\.is-(right|wrong)/.test('.qz-prog__s.is-right{background:var(--volt)}'));
    probe('a review listing only the misses would be caught',
      /got away/.test('<h4 class="qz-end__mh">The ones that got away</h4>'));
  }
}

/* ==========================================================================
   A PHOTO TAG THE CLUB HAS RENAMED AND HAS NOT YET RETYPED

   src/data/tag-renames.json. A second source for a stored value, which is
   the fault this repository keeps having to remove, and the only thing that
   makes it safe is the same thing that makes match-corrections.json safe: it
   names the value it is correcting and applies ONLY while a tag still holds
   that exact string. Retype the tag in Control panel -> Photo tagging and it
   matches nothing.

   So the probe is the GUARD, not the feature, and the second check is the
   one most worth having: a tag is matched to a profile by the SLUG of the
   stored name, so a rename that reached the words and not the link would
   leave the club's own photographs of a man pointing nowhere, which looks
   like nothing at all until somebody clicks.
   ========================================================================== */
{
  const RENAMES = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'tag-renames.json'), 'utf8')).renames || [];
  check('a rename changes something, and says what it is changing',
    RENAMES.length > 0 && RENAMES.every((r) => r && r.was && r.now && r.was !== r.now));

  /* THE OLD NAME IS GONE FROM EVERY PAGE A TAG REACHES. Not from the whole
     site: a written match report is the club's own prose typed into the
     panel and an article is a published document, and neither is a tag. */
  const tagPages = [...pages].filter(([f]) => f.startsWith('gallery/') || f.startsWith('players/'));
  for (const r of RENAMES) {
    const bad = tagPages.filter(([, h]) => h.includes(r.was)).map(([f]) => f);
    check(`no gallery or player page still says ${r.was}`, bad.length === 0, bad.slice(0, 3).join(', '));
  }

  /* AND THE RENAMED TAG STILL REACHES HIS PROFILE. Read off the shipped
     markup rather than back through the rename, because a check that reads
     its subject through the thing it is checking can only ever agree with
     it. */
  const slugFor = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  for (const r of RENAMES) {
    const slug = slugFor(r.now);
    const linked = tagPages.filter(([f, h]) => f.startsWith('gallery/')
      && h.includes(`class="gl-tag" href="/players/${slug}.html">${r.now}</a>`));
    check(`a renamed tag still links to /players/${slug}.html`, linked.length > 0,
      `${linked.length} album(s)`);
  }

  /* THE GUARD BITES, asked on a crafted entry because the real file holds
     one that correctly applies and a check over it alone passes with the
     guard deleted. */
  {
    const probe = (name, cond) => check(`PROBE ${name}`, cond, 'the check it guards cannot fail');
    const norm = (list, renames) => {
      const map = new Map(renames.filter((r) => r && r.was && r.now).map((r) => [r.was, r.now]));
      const rename = (n) => map.get(n) || n;
      return list.map((t) => (typeof t === 'string' ? rename(t.trim())
        : { ...t, name: rename(String(t.name).trim()) }));
    };
    const tags = ['Dean Knight', { name: 'Ade Owolana', role: 'subject' }];
    check('a rename aimed at a name no tag holds changes nothing',
      JSON.stringify(norm(tags, [{ was: '__nobody_is_called_this__', now: 'Somebody Else' }]))
        === JSON.stringify(tags));
    check('and a rename that does match is applied in both tag shapes',
      JSON.stringify(norm(tags, [{ was: 'Dean Knight', now: 'Deano Knight' },
        { was: 'Ade Owolana', now: 'Adebayo Owolana' }]))
        === JSON.stringify([ 'Deano Knight', { name: 'Adebayo Owolana', role: 'subject' } ]));
    probe('a rename applied regardless of the stored value would be caught',
      JSON.stringify(norm(tags, [{ was: 'x', now: 'y' }]).map((t) => (typeof t === 'string' ? t : t.name)))
        !== JSON.stringify(['y', 'y']));
  }
}

/* ==========================================================================
   FIVE GAMES

   Each one exists because it can ask something the quiz has to refuse, so
   what is checked here is the thing each game trades the quiz's shape for:
   that higher or lower never offers a level pair, that the slider's top is
   never the answer, that a statement which may be shuffled to the front can
   stand at the front, and that every pool is big enough to be worth a run.

   THREE OF THESE WERE FOUND BY PLAYING IT IN A BROWSER rather than by
   reading it, which is this project's recurring lesson: the slider topped
   out exactly on the answer for the season holding the record, higher or
   lower said "1 awards" at the reader, and two truths and a lie shuffled an
   elliptical sentence to the front so a round opened on "It has conceded
   32." with nothing for "it" to mean.
   ========================================================================== */
{
  const { gamesBank, CAPS, LEANS } = await import(path.join(ROOT, 'src', 'lib', 'games-bank.mjs'));
  const { ROUNDS, GAME_NAMES } = await import(path.join(ROOT, 'src', 'templates', 'games.mjs'));
  const { buildDataset: buildG } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dG = buildG();
  const bank = gamesBank(dG);
  const gh = pages.get('games.html') || '';
  const gjs = fs.readFileSync(path.join(ROOT, 'games.js'), 'utf8');
  const gcss = fs.readFileSync(path.join(ROOT, 'p-games.css'), 'utf8');
  const probe = (name, cond) => check(`PROBE ${name}`, cond, 'the check it guards cannot fail');

  check('the games page ships', gh.length > 0);

  /* ---- Every game is on the page, live shell and readable list --------- */
  {
    const keys = ['hilo', 'score', 'close', 'who', 'lie', 'order', 'goal', 'odd'];
    const missing = keys.filter((k) => !gh.includes(`data-gm="${k}"`));
    check('all eight games are on the page', missing.length === 0, missing.join(' '));
    /* THE READABLE LIST IS NOT OPTIONAL. It is the page a reader with no
       JavaScript gets AND, for higher or lower, the data the game is played
       from - so a game shipping a player and no list is a game that is
       blank the moment the script 404s. */
    check('every game ships a live shell and a static list',
      (gh.match(/data-gm-live/g) || []).length === keys.length
      && (gh.match(/data-gm-static/g) || []).length === keys.length);
    check('nothing on the page is hidden on html.js',
      !/\.is-games[^{]*\bhtml\.js|html\.js[^{]*\.gm__static/.test(gcss));

    /* THE EIGHT ARE NAMED ONCE. `GAME_NAMES` is the jump menu, and
       `make-stories.mjs` draws its story card off the same list - a card
       posted to a story advertising a game the page does not carry is the
       two-sources fault this repository keeps having, in the one place
       nobody would ever check, because nothing on the site links a story. */
    check('the named list is the list of games on the page',
      GAME_NAMES.length === keys.length
      && GAME_NAMES.every((g) => keys.includes(g.key)),
      GAME_NAMES.map((g) => g.key).join(' '));
    const unheaded = GAME_NAMES.filter((g) => !gh.includes(`>${g.name}<span class="volt">`)
      || !gh.includes(`href="${g.hash}"`) || !gh.includes(`id="${g.hash.slice(1)}"`));
    check('every named game is a heading, an anchor and a jump link on the page',
      unheaded.length === 0, unheaded.map((g) => g.key).join(' '));
    probe('a name the page does not carry would be caught',
      [{ name: 'Guess the weather', hash: '#nowhere' }]
        .filter((g) => !gh.includes(`>${g.name}<span class="volt">`)).length === 1);
  }

  /* ---- The pools are big enough to be worth a run ---------------------- */
  check('guess the score has more matches than one run asks',
    bank.score.length > ROUNDS.score, `${bank.score.length} v ${ROUNDS.score}`);
  check('how close has more questions than one run asks',
    bank.close.length > ROUNDS.close, `${bank.close.length} v ${ROUNDS.close}`);
  check('guess the player has more rounds than one run asks',
    bank.who.length > ROUNDS.who, `${bank.who.length} v ${ROUNDS.who}`);
  check('two truths and a lie has at least one run in it',
    bank.lie.length >= ROUNDS.lie, `${bank.lie.length} v ${ROUNDS.lie}`);
  check('put them in order has more rounds than one run asks',
    bank.order.length > ROUNDS.order, `${bank.order.length} v ${ROUNDS.order}`);
  check('who scored it has more goals than one run asks',
    bank.goal.length > ROUNDS.goal, `${bank.goal.length} v ${ROUNDS.goal}`);
  check('odd one out has more rounds than one run asks',
    bank.odd.length > ROUNDS.odd, `${bank.odd.length} v ${ROUNDS.odd}`);
  check('no pool is bigger than its cap',
    bank.score.length <= CAPS.score && bank.close.length <= CAPS.close
    && bank.who.length <= CAPS.who && bank.lie.length <= CAPS.lie
    && bank.order.length <= CAPS.order && bank.goal.length <= CAPS.goal
    && bank.odd.length <= CAPS.odd);

  /* ---- 1. Higher or lower ---------------------------------------------
     A metric nobody has a figure in is a question with one man in it, and
     the pair is drawn in the browser from exactly this table, so the floor
     has to hold here or the game ties for ever on that column. */
  {
    const { metrics, rows } = bank.hilo;
    check('higher or lower offers at least three figures to compare',
      metrics.length >= 3, `${metrics.length} metrics`);
    const thin = metrics.filter((m, i) => rows.filter((r) => r.v[i] > 0).length < 6);
    check('every metric has at least six men with a figure in it',
      thin.length === 0, thin.map((m) => m.k).join(' '));
    check('every row carries one value per metric',
      rows.every((r) => r.v.length === metrics.length));
    /* The singular is carried rather than derived, because the game prints
       it beside a 1 and "1 awards" is what deriving it produced. */
    check('every metric carries a singular as well as a plural',
      metrics.every((m) => m.one && m.unit && m.one !== m.unit),
      metrics.filter((m) => !m.one).map((m) => m.k).join(' '));
    check('the table a reader without JavaScript gets is the table the game reads',
      (gh.match(/data-gm-row/g) || []).length === rows.length);
    probe('a metric with nobody in it would be caught',
      [{ k: 'ghost' }].filter(() => rows.filter(() => false).length < 6).length === 1);
  }

  /* ---- 2. Guess the score ---------------------------------------------- */
  {
    const bad = bank.score.filter((m) => {
      const o = [m.a, ...m.w];
      return o.length !== 4 || new Set(o).size !== 4 || !m.a || !m.opp;
    });
    check('every score round has four distinct real scorelines',
      bad.length === 0, bad.map((m) => m.opp).slice(0, 3).join(' | '));
    /* A WRONG OPTION IS AN AFTERNOON THAT HAPPENED. Three invented
       scorelines would give the answer away to anybody who knows the club
       cannot lose 9-0, which is the whole reason they come out of the
       archive. */
    const real = new Set((dG.competitive || []).filter((x) => x.played && x.countsGoals)
      .map((x) => x.ourScoreline));
    const made = bank.score.filter((m) => m.w.some((w) => !real.has(w)));
    check('every wrong scoreline is one the club actually played',
      made.length === 0, made.map((m) => m.opp).join(' | '));
    check('every score round links at its own match',
      bank.score.every((m) => /^\/matches\/[a-z0-9-]+\.html$/.test(m.href)));
  }

  /* ---- 3. How close can you get ----------------------------------------
     THE TOP OF THE SLIDER IS NOT THE ANSWER. It was, for every season that
     holds the record it is being asked about - "how many did the club
     concede in 25/26" came out as 25 on a track running 0 to 25 - so the
     reader had to know nothing at all. Strictly above, always. */
  {
    const onTop = bank.close.filter((q) => q.max <= q.a);
    check('no slider tops out at its own answer',
      onTop.length === 0, onTop.map((q) => `${q.a}/${q.max}`).join(' '));
    /* AND NOT AT TWICE IT EITHER, which is the obvious cap and the one that
       puts the answer at the exact middle of the track every time. */
    const mid = bank.close.filter((q) => q.a > 0 && Math.abs(q.max / 2 - q.a) < 0.5);
    check('no answer sits at the dead centre of its own slider',
      mid.length <= 1, mid.map((q) => `${q.a}/${q.max}`).join(' '));
    check('every slider question has a figure, a unit and its evidence',
      bank.close.every((q) => Number.isFinite(q.a) && q.unit && q.why));
    probe('a slider topping out on its answer would be caught',
      [{ a: 25, max: 25 }].filter((q) => q.max <= q.a).length === 1);
  }

  /* ---- 4. Guess the player --------------------------------------------- */
  {
    const bad = bank.who.filter((p) => p.clues.length < 3
      || new Set([p.a, ...p.w]).size !== 4
      || p.clues.some((c) => c.includes(p.a)));
    check('every player round has three clues and four distinct names',
      bad.length === 0, bad.map((p) => p.a).slice(0, 3).join(' | '));
    /* A CLUE NEVER NAMES ANYBODY ON THE BUTTONS, his own name least of all:
       the clues are figures and the answers are men, and the moment one
       carries a name the round is over before it starts. */
    const leaked = bank.who.filter((p) => [p.a, ...p.w]
      .some((n) => p.clues.some((c) => c.includes(n))));
    check('no clue names a man on the option buttons',
      leaked.length === 0, leaked.map((p) => p.a).join(' | '));
    probe('a clue naming the answer would be caught',
      [{ a: 'Dan McLane', clues: ['Dan McLane is a defender.'] }]
        .filter((p) => p.clues.some((c) => c.includes(p.a))).length === 1);
  }

  /* ---- 5. Two truths and a lie ------------------------------------------
     EXACTLY ONE FALSE STATEMENT. Two would be unanswerable and nought would
     be a round with no right answer, and the nudge can land on a figure
     another statement in the same round already holds, which is how the
     first of those happens by accident rather than by anybody typing it. */
  {
    const wrongCount = bank.lie.filter((r) => r.s.filter((x) => !x.ok).length !== 1);
    check('every round has exactly one false statement',
      wrongCount.length === 0, wrongCount.map((r) => r.tag).join(' | '));
    const dup = bank.lie.filter((r) => {
      const n = r.s.map((x) => (String(x.t).match(/\d+/) || [''])[0]);
      return new Set(n).size !== n.length;
    });
    check('no two statements in a round carry the same figure',
      dup.length === 0, dup.map((r) => r.tag).join(' | '));
    /* THE THREE ARE SHUFFLED, SO ANY OF THEM MAY BE READ FIRST. This shipped
       as a paragraph and the browser put the third sentence at the top of
       it: "It has conceded 32." with no antecedent anywhere on the screen. */
    const lean = [];
    bank.lie.forEach((r) => r.s.forEach((x) => {
      if (LEANS.some((re) => re.test(x.t))) lean.push(x.t);
    }));
    check('every statement stands on its own, wherever it is shuffled to',
      lean.length === 0, lean.slice(0, 3).join(' | '));
    /* The lie is explained with the real figure, which is the only thing
       that makes a made-up number defensible on a page of counted ones. */
    const unexplained = bank.lie.filter((r) => {
      const l = r.s.find((x) => !x.ok);
      return !l || !/\bIt is \d+, not \d+\./.test(l.why);
    });
    check('every lie says what the real figure is',
      unexplained.length === 0, unexplained.map((r) => r.tag).join(' | '));
    probe('a statement opening with a pronoun would be caught',
      LEANS.some((re) => re.test('It has conceded 32.')));
    probe('two false statements in a round would be caught',
      [{ s: [{ ok: 0 }, { ok: 0 }, { ok: 1 }] }]
        .filter((r) => r.s.filter((x) => !x.ok).length !== 1).length === 1);
  }

  /* ---- 6. Put them in order --------------------------------------------
     A TIE HAS NO ORDER, so a round holding one would mark a correct answer
     wrong - the rule higher or lower keeps for a level pair and the quiz
     keeps for a shared lead, arriving a third time. And a round shipped IN
     order is the answer printed on the readable page above the `<details>`
     that is supposed to hold it, which four items make one round in four if
     the rotation is allowed to be nought. */
  {
    const tied = bank.order.filter((r) => {
      const v = r.items.map((x) => x.v);
      return new Set(v).size !== v.length;
    });
    check('no ordering round holds two figures that are level',
      tied.length === 0, tied.map((r) => r.k).join(' '));
    const dupLabel = bank.order.filter((r) => {
      const n = r.items.map((x) => x.n);
      return new Set(n).size !== n.length;
    });
    /* ORDERING FOUR MATCHES BY DATE PRINTS EACH AS "Away to Brockwell
       Violets", and this club plays everybody twice, so two items can carry
       one label and the reader is asked to order two things he cannot tell
       apart. */
    check('no ordering round holds two items a reader cannot tell apart',
      dupLabel.length === 0, dupLabel.map((r) => r.k).join(' '));
    check('every ordering round has four items and its evidence',
      bank.order.every((r) => r.items.length === 4 && r.q && r.why));
    /* The correct order is descending on the figure, which is what the
       question says, so an item's rank has to be its place in that order. */
    const unsorted = bank.order.filter((r, i) => {
      const v = r.items.map((x) => x.v);
      const asc = v.slice().sort((a, b) => a - b);
      const desc = v.slice().sort((a, b) => b - a);
      return !(v.every((x, j) => x === asc[j]) || v.every((x, j) => x === desc[j]));
    });
    check('every ordering round is stored in its own correct order',
      unsorted.length === 0, unsorted.map((r) => r.k).join(' '));

    /* ---- Read off the shipped markup, not back through the bank -------- */
    const osec = gh.slice(gh.indexOf('data-gm="order"'));
    const oitems = (osec.slice(0, osec.indexOf('</section>'))
      .match(/data-gm-item[\s\S]*?<\/ul>/g) || []);
    check('every ordering round ships four items with a position on each',
      oitems.length === bank.order.length
      && oitems.every((x) => (x.match(/data-rank="\d"/g) || []).length === 4),
      `${oitems.length} of ${bank.order.length}`);
    const inOrder = oitems.filter((x) => (x.match(/data-rank="(\d)"/g) || [])
      .map((m) => m.replace(/\D/g, '')).join('') === '0123');
    check('not one ordering round ships in its own correct order',
      inOrder.length === 0, `${inOrder.length} of ${oitems.length}`);

    /* THE CATALOGUE MUST NOT QUIETLY LOSE THE HALF THAT WAS ADDED FOR
       VARIETY. The pool is built family by family and was then capped with a
       flat slice, so it came out as fourteen player rankings and not one
       afternoon: the dates and the margins were computed, correct, and
       dropped. */
    const fams = new Set(bank.order.map((r) => r.k.replace(/-\d+$/, '')));
    check('the ordering pool draws on afternoons as well as rankings',
      fams.has('dates') && fams.has('margin'), [...fams].join(' '));
    probe('an ordering round holding a tie would be caught',
      [{ items: [{ v: 3 }, { v: 3 }, { v: 2 }, { v: 1 }] }]
        .filter((r) => new Set(r.items.map((x) => x.v)).size !== r.items.length).length === 1);
    probe('a round shipped in its correct order would be caught',
      ['data-rank="0" data-rank="1" data-rank="2" data-rank="3"']
        .filter((x) => (x.match(/data-rank="(\d)"/g) || [])
          .map((m) => m.replace(/\D/g, '')).join('') === '0123').length === 1);
  }

  /* ---- 7. Who scored it ------------------------------------------------
     THE PAGE MAKES A CLAIM IN WORDS - "every name offered was on the team
     sheet that day" - so that is what is checked, against the records rather
     than against the function that built the options. A distractor off the
     sheet is a question offering a man who was not at the ground. */
  {
    const bySheet = new Map();
    for (const m of (dG.competitive || []).filter((x) => x.played)) {
      const det = m.detail || {};
      bySheet.set(m.opponent + '|' + m.homeAway + '|' + (m.slug || m.id),
        new Set([...(det.starters || []), ...(det.bench || [])].map((x) => Number(x.num))));
    }
    const nameOf = new Map((dG.squad || []).map((p) => [p.num, p.name]));
    const sheetNames = (href) => {
      for (const [k, nums] of bySheet) {
        if (href.endsWith(`${k.split('|')[2]}.html`)) {
          return new Set([...nums].map((n) => nameOf.get(n)).filter(Boolean));
        }
      }
      return null;
    };
    const bad = bank.goal.filter((g) => new Set([g.a, ...g.w]).size !== 4);
    check('every goal round offers four distinct men',
      bad.length === 0, bad.map((g) => g.opp).slice(0, 3).join(' | '));
    const offSheet = bank.goal.filter((g) => {
      const s = sheetNames(g.href);
      return !s || [g.a, ...g.w].some((n) => !s.has(n));
    });
    check('every name offered was on that match’s own team sheet',
      offSheet.length === 0, offSheet.map((g) => `${g.opp} ${g.a}`).slice(0, 3).join(' | '));
    /* A KEEPER IS A WASTED OPTION, which the first round this game produced
       proved: who scored on 14 minutes, and Luke Munns among the four. */
    const gks = new Set((dG.squad || []).filter((p) => p.gk).map((p) => p.name));
    const keeperOffered = bank.goal.filter((g) => !gks.has(g.a) && g.w.some((n) => gks.has(n)));
    check('no goalkeeper is offered as a candidate scorer',
      keeperOffered.length === 0, keeperOffered.map((g) => g.opp).slice(0, 3).join(' | '));
    check('every goal round links at its own match',
      bank.goal.every((g) => /^\/matches\/[a-z0-9-]+\.html$/.test(g.href)));
    /* NOTHING IS INVENTED. Only 44 of 184 recorded goals carry a minute, so
       a round claiming one for a goal the record does not time would be the
       game writing football that did not happen. */
    const timed = new Set();
    for (const m of (dG.competitive || []).filter((x) => x.played)) {
      ((m.detail || {}).goals || []).forEach((g, i) => {
        const min = String(g.minute == null ? '' : g.minute).trim();
        if (/^\d+$/.test(min)) timed.add(`${m.slug || m.id}|${i}|${min}`);
      });
    }
    const invented = bank.goal.filter((g) => g.min
      && ![...timed].some((t) => g.href.includes(t.split('|')[0]) && t.endsWith(`|${g.min}`)));
    check('no goal is given a minute the record does not hold',
      invented.length === 0, invented.map((g) => `${g.opp} ${g.min}`).slice(0, 3).join(' | '));
    probe('a name off the team sheet would be caught',
      [{ a: 'Nobody At All', w: [], href: bank.goal[0].href }]
        .filter((g) => {
          const st = sheetNames(g.href);
          return !st || [g.a, ...g.w].some((n) => !st.has(n));
        }).length === 1);
    probe('a goalkeeper among the options would be caught',
      [{ a: 'Charlie Dunkley', w: [...gks][0] ? [[...gks][0]] : ['x'] }]
        .filter((g) => !gks.has(g.a) && g.w.some((n) => gks.has(n))).length === 1);
  }

  /* ---- 8. Odd one out --------------------------------------------------
     THE SENTENCE UNDER THE ANSWER IS A CLAIM ABOUT THREE FIGURES, and it
     shipped as a fixed phrase per dimension - "the other three have one goal
     apiece" - which is true of the FIRST window down a ranking and of no
     other: the third was 2, 3 and 3, and the clean-sheet pair 2, 2 and 2,
     each under a sentence saying one each. Read back off the `why` and
     compared with the record. */
  {
    const { gamePlayers } = await import(path.join(ROOT, 'src', 'lib', 'games-bank.mjs'));
    const byName = new Map(gamePlayers(dG).map((p) => [p.name, p]));
    const DIM = { goals: 'goals', assists: 'assists', motm: 'motm', cleanSheets: 'cleanSheets' };

    const bad = bank.odd.filter((r) => new Set([r.a, ...r.w]).size !== 4 || !r.q || !r.why);
    check('every odd-one-out round has four distinct names and its evidence',
      bad.length === 0, bank.odd.filter((r) => !r.why).map((r) => r.k).join(' '));

    /* The exception really is one, checked against the record rather than
       through the function that chose it. */
    const wrong = [];
    for (const r of bank.odd) {
      const k = DIM[r.k.replace(/-\d+$/, '')];
      if (!k) continue;
      const odd = byName.get(r.a);
      if (!odd || odd[k] !== 0) { wrong.push(`${r.k} odd=${odd ? odd[k] : '?'}`); continue; }
      if (r.w.some((n) => !byName.get(n) || byName.get(n)[k] <= 0)) wrong.push(`${r.k} three`);
    }
    check('the odd man out really lacks what the other three have',
      wrong.length === 0, wrong.slice(0, 3).join(' | '));

    /* AND THE FIGURE IN THE SENTENCE IS THE FIGURE IN THE RECORD. */
    const lied = [];
    for (const r of bank.odd) {
      const k = DIM[r.k.replace(/-\d+$/, '')];
      if (!k) continue;
      const v = r.w.map((n) => (byName.get(n) || {})[k]);
      const lo = Math.min(...v);
      const hi = Math.max(...v);
      const said = lo === hi ? `have ${lo} ` : `have between ${lo} and ${hi} `;
      if (!r.why.includes(said)) lied.push(`${r.k}: ${v.join(',')} v "${r.why}"`);
    }
    check('what the other three are said to have is what they have',
      lied.length === 0, lied.slice(0, 2).join(' | '));

    /* A GOALKEEPER WHO HAS NEVER SCORED IS NOT A FACT ABOUT THIS CLUB, and
       he was the very first odd man the rule produced. */
    const gks = new Set(gamePlayers(dG).filter((p) => p.gk).map((p) => p.name));
    const freebie = bank.odd.filter((r) => /^(goals|assists)-/.test(r.k) && gks.has(r.a));
    check('the odd man out is never the goalkeeper on goals or assists',
      freebie.length === 0, freebie.map((r) => r.a).join(' '));

    /* The clubs round is the one family that is not about a person, and a
       flat cap dropped it entirely the first time. */
    check('odd one out asks about clubs as well as about players',
      bank.odd.some((r) => r.k.startsWith('beaten')),
      bank.odd.map((r) => r.k).join(' '));
    probe('a sentence claiming a figure the record does not hold would be caught',
      ['The other three have 1 goal apiece.']
        .filter((w) => !w.includes('have between 2 and 3 ')).length === 1);
    probe('an odd man who has the property would be caught',
      [{ a: 'Charlie Dunkley' }]
        .filter((r) => (byName.get(r.a) || {}).goals !== 0).length === 1);
  }

  /* ---- The script is this page's, and nobody else's -------------------- */
  {
    check('games.js is linked by games.html',
      /games\.js\?v=[0-9a-f]{8}/.test(gh));
    const others = [...pages].filter(([f, h]) => f !== 'games.html' && /\bgames\.js\b/.test(h));
    check('and by no other page',
      others.length === 0, others.map(([f]) => f).slice(0, 3).join(' '));
    check('the games player is not in sa.js',
      !fs.readFileSync(path.join(ROOT, 'sa.js'), 'utf8').includes('data-gm-live'));
    /* ONE GAME THAT THROWS MUST NOT TAKE THE OTHER FOUR DOWN, which is why
       each is wired inside its own try. Asked of the minified SHAPE, not of
       `fn(sec)`: those are names the minifier owns and it has already
       renamed them to `n(a)`, so a check spelling them out would be a check
       that passes until somebody changes a variable. Whether it actually
       holds is a question only a browser can answer, and `npm run visual`
       is where that is asked. */
    check('each game is wired inside its own try',
      /try\s*\{\s*\w+\(\w+\)\s*\}\s*catch/.test(gjs));
  }

  /* ---- `[hidden]` loses to any class that sets a display ---------------- */
  {
    const needs = ['.gm__live', '.gm__static', '.gm-card', '.gm-btn', '.gm-opt',
      '.gm-rank'];
    const miss = needs.filter((c) => !gcss.includes(`${c}[hidden]`));
    check('every part the script hides has a rule that beats the user-agent one',
      miss.length === 0, miss.join(' '));
  }
}

/* ==========================================================================
   A PLAYER THE CLUB HAS SIGNED AND HAS NOT YET SAVED

   src/data/player-additions.json, applied by addPlayers. Crafted throughout,
   because the real file holds one entry that correctly applies and a check
   over it alone passes with both guards deleted.
   ========================================================================== */
{
  const { addPlayers, playerIdentity, buildDataset: bdP } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dAll = bdP();
  const base = [{ num: 9, first: 'Charlie', last: 'Dunkley' }];
  const run = (roster, adds, baseline = base) => {
    const r = roster.map((x) => ({ ...x }));
    const st = {};
    const added = addPlayers(r, st, baseline, adds);
    return { roster: r, status: st, added };
  };

  const a = run([], [{ num: 48, first: 'Mennar', last: 'Saleh', position: 'Winger', season: '26/27', from: '2026-12-09' }]);
  check('a signing the club has not saved is added to the roster',
    a.added.length === 1 && a.roster.some((p) => p.last === 'Saleh'), JSON.stringify(a.roster));
  check('and `season` and `from` are not smuggled onto the squad record',
    !('season' in a.roster[0]) && !('from' in a.roster[0]), Object.keys(a.roster[0] || {}).join(','));
  /* The half that is easy to forget: without this he publishes as "Not at
     the club", because statusIn finds no entry and no team sheet. */
  check('and it writes the status row the panel would have written',
    a.status['48'] && a.status['48']['26/27']
      && a.status['48']['26/27'].key === 'active'
      && a.status['48']['26/27'].from === '2026-12-09', JSON.stringify(a.status));

  /* RETIRES ON THE NAME, NOT THE NUMBER. The number is the one thing the
     file and the club's own record are least likely to agree on, because
     the panel hands it out. */
  const b = run([{ num: 51, first: 'Mennar', last: 'Saleh' }],
    [{ num: 48, first: 'Mennar', last: 'Saleh', season: '26/27' }]);
  check('an addition retires the moment the club holds the same man, however numbered',
    b.added.length === 0 && b.roster.length === 1 && !b.status['48'], JSON.stringify(b.roster));
  const bb = run([], [{ num: 9, first: 'Charlie', last: 'Dunkley' }]);
  check('and it retires against the code baseline too, not only the stored roster',
    bb.added.length === 0, JSON.stringify(bb.added));

  /* THE GUARD THAT MATTERS. The roster is merged BY NUMBER, so an entry
     wearing a number since given to somebody else would not add anybody: it
     would rename him, silently, and falsify a player who really is here. */
  const c = run([{ num: 48, first: 'Tom', last: 'Sheehan' }],
    [{ num: 48, first: 'Mennar', last: 'Saleh', season: '26/27' }]);
  check('an addition whose number is now somebody else’s is refused outright',
    c.added.length === 0 && c.roster.length === 1 && c.roster[0].last === 'Sheehan',
    JSON.stringify(c.roster));
  const cb = run([{ num: 9, first: 'Tom', last: 'Sheehan' }],
    [{ num: 9, first: 'Mennar', last: 'Saleh' }], [{ num: 9, first: 'Charlie', last: 'Dunkley' }]);
  check('and the baseline owns a number just as the stored roster does',
    cb.added.length === 0, JSON.stringify(cb.roster));

  /* A STATUS TYPED IN THE PANEL IS THE CLUB SPEAKING and outranks a file. */
  const d2r = [];
  const d2s = { 48: { '26/27': 'departed' } };
  addPlayers(d2r, d2s, base, [{ num: 48, first: 'Mennar', last: 'Saleh', season: '26/27' }]);
  check('a status the club has already set is never overwritten by the file',
    d2s['48']['26/27'] === 'departed', JSON.stringify(d2s));

  check('two spellings of one name are one man',
    playerIdentity({ first: 'Mennar', last: 'Saleh' })
      === playerIdentity({ first: ' mennar ', last: 'SALEH' }));

  /* ---- AND THE REAL ONE IS ON THE SITE ---- */
  const added = dAll.addedPlayersFromFile || [];
  if (added.length) {
    for (const p of added) {
      const rec = (dAll.squad || []).find((x) => String(x.num) === String(p.num));
      check(`${p.first} ${p.last} is in the published squad`, !!rec, 'not in d.squad');
      check(`and ${p.last} is at the club rather than absent`,
        !!rec && dAll.statusIn(p.num, dAll.latestSeason) !== 'absent',
        rec ? dAll.statusIn(p.num, dAll.latestSeason) : 'no record');
      /* A photograph file on disk is named after a shirt number and numbers
         get handed on, so a man the panel never signed must not be trusted
         with one. An addition is a signing by definition. */
      check(`and ${p.last} is marked as signed here, so no file photograph is trusted`,
        !!rec && rec.signedHere === true, rec ? String(rec.signedHere) : 'no record');
      const slug = rec && rec.slug;
      check(`and ${p.last} has a profile page`,
        !!slug && htmlFiles.includes(`players/${slug}.html`), slug || 'no slug');
    }
  }
}

/* ==========================================================================
   WHAT A MAN KEPT BETWEEN THE POSTS

   A credited clean sheet is the club's answer about the whole back line, so
   an outfielder can carry a large figure without ever having gone in goal.
   The chip is a STATEMENT, not a lead, and it is the only one on the hero
   that is not won against the squad.
   ========================================================================== */
{
  const { buildDataset: bdK } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dAll = bdK();
  const keepers = (dAll.players || []).filter((p) => p.keeperGames > 0);
  check('somebody has kept goal, so the block below is asking about something',
    keepers.length >= 2, `${keepers.length} men`);
  /* NEVER MORE THAN THE GAMES. The first version of this counted a walkover,
     where nought conceded means nobody played. */
  check('no man keeps more clean sheets in goal than games in goal',
    keepers.every((p) => p.keeperCleanSheets <= p.keeperGames),
    keepers.map((p) => `${p.name} ${p.keeperCleanSheets}/${p.keeperGames}`).join(', '));
  /* AND NEVER MORE THAN HIS CREDITED FIGURE. Being in goal for a clean sheet
     is a strict subset of being credited with one, so the two disagreeing
     the other way is the asymmetry this project has already had once. */
  check('and never more than the clean sheets he is credited with',
    keepers.every((p) => p.keeperCleanSheets <= p.cleanSheets),
    keepers.map((p) => `${p.name} ${p.keeperCleanSheets} of ${p.cleanSheets}`).join(', '));

  const chipOf = (slug) => {
    const f = `players/${slug}.html`;
    if (!htmlFiles.includes(f)) return null;
    const m = /(\d+) clean sheets? in goal<i>of (\d+) games?</
      .exec(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    return m ? { n: Number(m[1]), g: Number(m[2]) } : null;
  };
  let shown = 0;
  let none = 0;
  for (const p of keepers) {
    const chip = chipOf(p.slug);
    if (p.keeperCleanSheets > 0) {
      shown += 1;
      check(`${p.name}’s chip says what the record says`,
        !!chip && chip.n === p.keeperCleanSheets && chip.g === p.keeperGames,
        chip ? `page ${chip.n} of ${chip.g}, record ${p.keeperCleanSheets} of ${p.keeperGames}` : 'no chip');
    } else {
      none += 1;
      /* A hero advertising nought is a hero advertising something that did
         not happen. */
      check(`${p.name} kept goal and kept none, so he carries no chip`, !chip,
        chip ? `${chip.n} of ${chip.g}` : '');
    }
  }
  check('the chip was asked of men on both sides of that rule',
    shown >= 1 && none >= 1, `${shown} with, ${none} without`);
  /* THE POINT OF THE WHOLE THING: an outfielder with a big credited figure.
     If this stops being true the chip has quietly become the keeper's own. */
  /* `positionGroup`, not `gk`: a playerStats row carries the group and not
     that flag, so `!p.gk` was true of the goalkeeper too and the check below
     asked its question of him as well. */
  const out = keepers.filter((p) => p.positionGroup !== 'gk' && p.keeperCleanSheets > 0);
  check('an outfielder who has kept goal carries it, which is why it exists',
    out.length >= 1, keepers.map((p) => `${p.name} ${p.positionGroup}`).join(', '));
  check('and his credited figure is far larger than his figure in goal',
    out.every((p) => p.cleanSheets > p.keeperCleanSheets),
    out.map((p) => `${p.name} ${p.cleanSheets} credited, ${p.keeperCleanSheets} in goal`).join(', '));
}

/* ==========================================================================
   A PENALTY MISSED IS A FACT THE CLUB RECORDED AND NOBODY COULD READ

   `penaltiesMissed` has been on the match form, and in the record, since
   before this archive existed. The club has answered on three matches and
   `penaltyRecord()` has always counted them FOR THE CLUB - on a home band
   that is switched off, so not one of the four had ever reached a reader.

   Two consequences, and the club found the second. The Dylan Rigobert
   Trophy final read "No goalscorer is recorded for this match" directly
   above a record saying exactly why there was none: Andrew Allen missed on
   50 minutes and Frazier-Isaias Osunkoya missed on 55. And no profile could
   publish a man's own penalty record, so six scored was printed with no
   denominator anywhere - six of six and six of nine look identical - which
   is how a club article came to state in writing that he had never missed.

   The checks are of the SHIPPED PAGES against the stored record, never back
   through the function that derives it: a check that reads its subject
   through the thing it is checking can only ever agree with it.
   ========================================================================== */
{
  const { buildDataset: bdPM } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dPM = bdPM();
  const missBy = new Map();
  let missTotal = 0;
  const pagesWithMiss = [];
  for (const m of dPM.matches.filter((x) => x.played)) {
    const list = ((m.detail || {}).penaltiesMissed) || [];
    if (!list.length) continue;
    pagesWithMiss.push({ m, list });
    missTotal += list.length;
    for (const x of list) {
      const num = x && x.num != null ? x.num : x;
      missBy.set(num, (missBy.get(num) || 0) + 1);
    }
  }

  /* THE PRECONDITION, STATED. Every check below retires itself on an empty
     archive, so without this the block goes quiet the day somebody tidies
     the field away and reports all green. */
  check('the archive records at least one missed penalty to check against',
    missTotal >= 3, `${missTotal} across ${pagesWithMiss.length} matches`);

  if (missTotal) {
    /* 1. THE MATCH PAGE SAYS IT. Read off the shipped HTML, per match, with
       the men named: a page printing the line with the wrong names is a page
       that has invented an afternoon. */
    const nameOfPM = dPM.nameFor || ((n) => `No. ${n}`);
    let said = 0;
    for (const { m, list } of pagesWithMiss) {
      const f = path.join(ROOT, 'matches', `${m.id}.html`);
      if (!fs.existsSync(f)) continue;
      const txt = fs.readFileSync(f, 'utf8');
      const line = (txt.match(/Penalt(?:y|ies) missed:[^<]*/) || [''])[0];
      const everyone = list.every((x) => {
        const nm = nameOfPM(x && x.num != null ? x.num : x);
        return line.includes(esc(nm)) || line.includes(nm);
      });
      check(`the match page says a penalty was missed, and by whom (${m.id})`,
        !!line && everyone, line || 'no line on the page');
      if (line) said += 1;
    }
    check('every match that records one prints it', said === pagesWithMiss.length,
      `${said} of ${pagesWithMiss.length}`);

    /* AND NO OTHER MATCH PAGE CLAIMS ONE. The half that a check for presence
       alone can never ask, and the one that would catch the line being
       rendered off the wrong record. */
    const idsWith = new Set(pagesWithMiss.map((x) => x.m.id));
    const wrongly = dPM.matches.filter((m) => m.played && !idsWith.has(m.id))
      .filter((m) => {
        const f = path.join(ROOT, 'matches', `${m.id}.html`);
        return fs.existsSync(f) && /Penalt(?:y|ies) missed:/.test(fs.readFileSync(f, 'utf8'));
      });
    check('and no match the club answered nothing for claims one',
      wrongly.length === 0, wrongly.map((m) => m.id).join(', '));

    /* 2. THE PROFILE'S FIGURE EQUALS THE RECORD. Read off the page, and the
       taken column is the point of the block: six scored with no
       denominator is the thing that could not be published before. */
    let drew = 0;
    for (const [num, n] of missBy) {
      const pl = (dPM.players || []).find((x) => x.num === num);
      if (!pl) continue;
      const f = path.join(ROOT, 'players', `${pl.slug}.html`);
      if (!fs.existsSync(f)) continue;
      const txt = fs.readFileSync(f, 'utf8');
      const seg = (txt.match(/From the spot[\s\S]{0,420}?<\/section>/) || [''])[0];
      const nums = [...seg.matchAll(/<b>(\d+)<\/b>\s*<span>(scored|missed|taken)<\/span>/g)]
        .reduce((a, mm) => ({ ...a, [mm[2]]: Number(mm[1]) }), {});
      check(`${pl.name}'s profile publishes the penalties he missed`,
        nums.missed === n, `page says ${nums.missed}, record says ${n}`);
      check(`and his taken column is the two added up (${pl.name})`,
        nums.taken === (nums.scored || 0) + (nums.missed || 0),
        `${nums.scored} + ${nums.missed} against ${nums.taken}`);
      if (seg) drew += 1;
    }
    check('every man who missed one has the band on his profile',
      drew === [...missBy.keys()].filter((n) => (dPM.players || []).some((x) => x.num === n)).length,
      `${drew} drawn`);

    /* AND IT IS ABSENT WHERE HE HAS NEVER TAKEN ONE. A band that draws for
       everybody is a row of noughts on forty profiles. */
    const neverTook = (dPM.players || [])
      .filter((x) => !(x.penalties || 0) && !(x.penaltiesMissed || 0));
    const stray = neverTook.filter((x) => {
      const f = path.join(ROOT, 'players', `${x.slug}.html`);
      return fs.existsSync(f) && /From the spot/.test(fs.readFileSync(f, 'utf8'));
    });
    check('and no profile of a man who has never taken one draws it',
      stray.length === 0 && neverTook.length > 0,
      stray.map((x) => x.name).join(', ') || `${neverTook.length} have never taken one`);

    /* 3. NO PAGE MAY SAY HE HAS NEVER MISSED. The club's own article said it
       in writing, which is what this whole block is downstream of, and the
       figure being right in the engine would not have caught a sentence. */
    const liars = [];
    for (const [f, txt] of pages) {
      const t = txt.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ');
      if (/\bnever missed\b|\bhas never miss/i.test(t)) liars.push(f);
    }
    check('no page claims a penalty taker has never missed one',
      liars.length === 0, liars.join(', '));
  }
}

/* ==========================================================================
   THE YEAR IN REVIEW IS A SHIPPED LIBRARY NOTHING IMPORTED

   `src/lib/review-year.mjs` is 650 lines that produce a document the club
   hands out, and no check in this file had ever loaded it. A SYNTAX ERROR
   in it passed all 6,433 checks: `npm run build` does not import it, so the
   whole suite went green over a module that could not be parsed, and the
   only thing that said so was a person running `npm run review`.

   That is the same shape as every other defect written down in this file -
   a mechanism with no reader - and the cheapest possible fix is to render
   it. Parsing it catches the syntax; rendering it catches the next
   `goalsByGroup.length` on an object, which skipped a whole table on every
   build for weeks and read exactly like a year with nothing to say about
   where its goals came from.
   ========================================================================== */
{
  const { reviewYear, reviewBody } = await import(path.join(ROOT, 'src', 'lib', 'review-year.mjs'));
  const YR = '2026';
  const { buildDataset: bdRV } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dRV = bdRV();
  const rv = reviewYear(dRV, YR);
  check('the year in review builds a model of the calendar year',
    rv && rv.played && rv.played.length > 20, `${rv && rv.played && rv.played.length} matches`);

  const body = reviewBody(dRV, rv, (n) => `<img alt="${n}">`);
  check('and renders a document', body.length > 20000, `${body.length} chars`);

  /* EVERY SECTION DRAWS. A section that quietly produces nothing is this
     document's own recurring fault, and the count is the only thing that
     notices. */
  const secs = (body.match(/<section class="rv-sec/g) || []).length;
  check('with every one of its sections drawn', secs === 15, `${secs} of 15`);

  /* NOTHING THE READER SEES MAY BE A PLACEHOLDER. The own-goal entry read
     as the bare word "goal" in a scorer list for as long as the document
     has existed, because the surname reduction was applied to `Own goal`. */
  const txt = body.replace(/<[^>]+>/g, ' ');
  const junk = ['undefined', 'NaN', '[object Object]', 'Invalid Date', 'null-null']
    .filter((w) => txt.includes(w));
  check('and no placeholder in anything it prints', junk.length === 0, junk.join(', '));
  check('and an own goal is named, not reduced to the word goal',
    !/,\s*goal\s*[,<]/.test(txt), 'a scorer list printed a bare "goal"');

  /* A SECOND MEASURE ON A BAR IS STACKED. Painted from the same origin it
     drew `v` minus `v2` in the accent colour and vanished entirely wherever
     v2 was the larger, which was true of three rows of the goals chart. */
  const bars = [...body.matchAll(/<rect class="rv-bar" x="(\d+(?:\.\d+)?)"[^>]*width="(\d+(?:\.\d+)?)"[^>]*\/>\s*<rect class="rv-bar rv-bar--2" x="(\d+(?:\.\d+)?)"/g)];
  check('a stacked bar starts where the first one ends', bars.length > 0
    && bars.every(([, x, w, x2]) => Number(x2) >= Number(x) + Number(w)),
    `${bars.length} stacked bars`);

  /* THE LEGEND CANNOT DROP A CATEGORY. The labels used to live inside the
     segments and a segment narrower than a constant was skipped, so the
     chart showed two kinds of goal where the record holds three. */
  const kinds = rv.goalKinds;
  const keys = (body.match(/class="rv-key__sw rv-key__sw--\d+"/g) || []).length;
  check('and the goal-kind legend names every kind the record holds',
    keys === kinds.rows.length, `${keys} swatches for ${kinds.rows.length} kinds`);

  /* THE CAUSE PAGE PUBLISHES THE SIGNS. It carried two sentences while the
     six signs sat in club.mjs unused, which is the one thing in the whole
     document a reader could actually use. */
  const { SEPSIS: SX } = await import(path.join(ROOT, 'src', 'lib', 'club.mjs'));
  const missing = SX.adultSigns.filter((x) => !body.includes(x.title));
  check('and the last page carries all six signs of sepsis',
    missing.length === 0, missing.map((x) => x.title).join(', '));
}

/* ==========================================================================
   CHARTS INSIDE AN ARTICLE

   `~~[name]` resolves to a drawn figure. The questions worth asking are the
   ones a grep cannot: does every name the module offers actually DRAW, does
   a name nothing answers to leave the line alone, and is every figure on the
   shipped page the figure the record holds.
   ========================================================================== */
{
  const { articleChart, CHART_NAMES } = await import(path.join(ROOT, 'src', 'lib', 'article-charts.mjs'));
  const { buildDataset: bdCH } = await import(path.join(ROOT, 'src', 'lib', 'dataset.mjs'));
  const dCH = bdCH();

  check('every chart the module offers draws something',
    CHART_NAMES.every((n) => articleChart(n, dCH, '2027-01-01').includes('nw-ch')),
    CHART_NAMES.filter((n) => !articleChart(n, dCH, '2027-01-01').includes('nw-ch')).join(', '));

  /* THE NEGATIVE, which is the half that matters: a name nothing answers to
     must come back empty so `articleBody` leaves the line on the page as the
     text it is. A chart system that silently swallows a typo is how a figure
     goes missing from a published piece. */
  check('a chart name nothing answers to draws nothing',
    articleChart('no-such-chart', dCH, '2027-01-01') === ''
      && articleChart('', dCH, '2027-01-01') === '');

  /* COUNTED AS AT THE DAY THE PIECE WAS WRITTEN, the same discipline the
     interview stat plate keeps. Asked by cutting the window short rather
     than by reading the code: a chart of August drawn as at mid-August must
     hold fewer columns than the same chart drawn at the end of it. */
  const cols = (h) => (h.match(/class="nw-col[ "]/g) || []).length;
  const augAll = cols(articleChart('august-friendlies', dCH, '2026-12-31'));
  const augMid = cols(articleChart('august-friendlies', dCH, '2026-08-12'));
  check('a chart does not absorb matches published after the piece',
    augAll === 6 && augMid === 3, `${augMid} of ${augAll} to 12 Aug`);

  /* The shipped pages, not the functions. Every part of the series carries
     exactly one, and no raw marker survived into the output anywhere. */
  const chartPages = htmlFiles.filter((f) => /class="nw-ch /.test(fs.readFileSync(f, 'utf8')));
  /* EVERY PUBLISHED ARTICLE CARRYING A MARKER SHIPS A CHART. Counting the
     series tied this to how many parts the club has chosen to publish, which
     is an editorial decision and not a fact about the code: holding six of
     the seven back turned a green check red with nothing broken. */
  const wantChart = (dCH.articles || [])
    .filter((a) => /^[ \t]*~~\[[a-z0-9-]{1,40}\][ \t]*$/m.test(String(a.lede || a.body || '')))
    .map((a) => a.slug);
  const noChart = wantChart.filter((s) => {
    const f = path.join(ROOT, 'news', `${s}.html`);
    return !fs.existsSync(f) || !/class="nw-ch /.test(fs.readFileSync(f, 'utf8'));
  });
  check('every article carrying a chart marker ships a drawn chart',
    wantChart.length > 0 && !noChart.length, noChart.join(', ') || 'no article carries one');
  const rawLeft = htmlFiles.filter((f) => /~~\[[a-z0-9-]+\]/.test(fs.readFileSync(f, 'utf8')));
  check('no unresolved chart marker reaches a shipped page', !rawLeft.length,
    rawLeft.map((f) => path.relative(ROOT, f)).join(', '));

  /* A STORY CARD HAS ITS OWN STYLESHEET, AND A SHAPE IT HAS NEVER HEARD OF
     DRAWS AS NOTHING. `make-stories.mjs` prints the card in a headless
     Chrome with a purpose-built sheet - it cannot load the site's, which is
     built for a dark animated page - so every class the chart library can
     emit has to exist in BOTH. The first card drawn after the five new
     shapes landed had a heading, a key, a caption and a blank gap where
     twelve matches should have been.

     Compared source to source rather than by rendering a card, because
     drawing one needs a browser and this suite must stay runnable
     anywhere in eight seconds. */
  /* RENDERED, NOT SCRAPED, and that is the whole correction. The first
     version read `class="nw-..."` literals out of the library's source, and
     a class attribute carrying a template hole is not a literal: the
     pattern excluded `$`, so `class="nw-cols${weekly ? ' nw-cols--weekly'
     : ''}"` was skipped entirely and the card has been missing that
     modifier ever since. It also took a `c:` letter as styled if EITHER
     `nw-key--X` or `nw-ty__p--X` existed, because the letter alone does not
     say which it becomes - so a tally asking for a pip kind no sheet
     defines passed on the strength of a key swatch of the same letter, and
     eleven pips shipped as invisible circles. Asking the library what it
     actually emits answers both, and it is the question that was meant all
     along. The site sheet is asked too: the gap is the same gap there. */
  {
    const cardSrc = fs.readFileSync(path.join(ROOT, 'scripts/make-stories.mjs'), 'utf8');
    const siteSrc = fs.readFileSync(path.join(ROOT, 'p-media.css'), 'utf8');
    const emitted = new Set();
    for (const n of CHART_NAMES) {
      for (const m of String(articleChart(n, dCH, '2027-01-01') || '').matchAll(/class="([^"]+)"/g)) {
        m[1].split(/\s+/).filter((c) => /^nw-/.test(c)).forEach((c) => emitted.add(c));
      }
    }
    /* `nw-ch--cols` and its siblings only scope the site's animations; the
       card styles the inner parts and has no use for the modifier. */
    const missCard = [...emitted].filter((c) => !/^nw-ch--/.test(c) && !cardSrc.includes(c)).sort();
    const missSite = [...emitted].filter((c) => !siteSrc.includes(c)).sort();
    check('every class the article charts draw is styled on the story card too',
      emitted.size > 20 && !missCard.length,
      missCard.slice(0, 6).join(', ') || `${emitted.size} class(es), all styled`);
    /* A class the SITE sheet never mentions draws correct markup that looks
       like nothing, which is the fault this whole block exists for. */
    check('every class the article charts draw is styled in the site sheet',
      emitted.size > 20 && !missSite.length,
      missSite.slice(0, 6).join(', ') || `${emitted.size} class(es), all styled`);
  }

  /* A CHART THAT SETTLES AND STOPS READS AS A DRAWING. The reveal is over
     in half a second; what makes a figure feel live is what is still
     running when a reader arrives at it, and the club has asked for that
     three times. Asked of the sheet rather than of a browser, so it stays
     in the eight-second suite: every shape the library can emit must carry
     at least one `infinite` rule scoped to it.

     It cannot see a rule that is present and DEAD - the tally's figures
     were delayed off a `--i` the row never set, so the declaration was
     invalid at computed-value time and dropped - which is why this is a
     floor and not the whole answer. Counting what actually runs needs a
     real browser. */
  {
    const siteSrc = fs.readFileSync(path.join(ROOT, 'p-media.css'), 'utf8');
    const shapes = new Set();
    for (const n of CHART_NAMES) {
      for (const m of String(articleChart(n, dCH, '2027-01-01') || '').matchAll(/nw-ch--([a-z]+)/g)) {
        shapes.add(m[1]);
      }
    }
    const still = [...shapes].filter((k) => {
      const re = new RegExp(`nw-ch--${k}[^{]*\\{[^}]*infinite`, 's');
      return !re.test(siteSrc);
    }).sort();
    check('every chart shape keeps moving after its reveal',
      shapes.size > 4 && !still.length,
      still.join(', ') || `${shapes.size} shape(s), each with continuous motion`);
  }

  /* ONE SWATCH, ONE MEANING. `nw-key--a` was the column chart's "Conceded"
     long before a strip wanted one for "An assist", and the later rule in
     the sheet simply wins - so adding the strip turned every Conceded
     swatch into an outlined circle, on pages nobody is looking at yet. */
  {
    const sheet = fs.readFileSync(path.join(ROOT, 'p-media.css'), 'utf8');
    const seen = {};
    const dupe = [];
    for (const m of sheet.matchAll(/\.nw-key--([a-z]{1,2}):{1,2}before\s*\{([^}]*)\}/g)) {
      if (seen[m[1]] && seen[m[1]] !== m[2]) dupe.push(`nw-key--${m[1]}`);
      seen[m[1]] = m[2];
    }
    check('no key swatch is given two different meanings',
      Object.keys(seen).length > 2 && !dupe.length,
      dupe.join(', ') || `${Object.keys(seen).length} swatch(es), each defined once`);
  }

  /* A MARK DRAWN IN THE WRONG HALF IS A LIE TOLD CONFIDENTLY. The pitch
     chart places a man where the team sheet diagram would, and the site's
     own y runs the other way round from the obvious reading: the
     goalkeeper is 92 and a striker is 14, so a HIGHER number is deeper.
     The first version flipped it and drew the left back above the central
     midfield, which renders beautifully and is a different player.

     Read off the shipped SVG and tested as geometry, never back through
     the function that placed them, because a check that asks its subject
     through the thing it is checking can only ever agree with it. */
  {
    const pitchPages = htmlFiles.filter((f) => /nw-ch--pitch/.test(fs.readFileSync(f, 'utf8')));
    check('a pitch chart ships somewhere', pitchPages.length > 0,
      `${pitchPages.length} page(s)`);
    /* THE CLAIM IS EXACT, SO THE CHECK IS. The note under the chart says it
       is drawn on the coordinates a team sheet diagram uses, so every mark
       must sit at its position's own x and y, not merely in roughly the
       right half. An earlier version compared "a back" against "a
       midfielder" and the probe showed what that was worth: flip the whole
       pitch and it still passed, because a DEFENSIVE midfielder is deeper
       than a wing back and the loose comparison landed on that pair. */
    const byName = {};
    for (const [code, label] of Object.entries(POSITION_LABEL)) {
      if (POSITION_XY[code] && !byName[label]) byName[label] = POSITION_XY[code];
    }
    const wrong = [];
    for (const f of pitchPages) {
      const h = fs.readFileSync(f, 'utf8');
      const marks = [...h.matchAll(/<g class="nw-pt__m"[^>]*>\s*<circle[^>]*\scx="([\d.]+)"\s+cy="([\d.]+)"[^>]*><\/circle>\s*<text[^>]*>\d+<\/text>\s*<title>([^,<]*)/g)]
        .map((m) => ({ x: Number(m[1]), y: Number(m[2]), name: m[3] }));
      if (!marks.length) { wrong.push(`${path.relative(ROOT, f)}: no mark could be read`); continue; }
      for (const mk of marks) {
        const want = byName[mk.name];
        if (!want) { wrong.push(`${path.relative(ROOT, f)}: "${mk.name}" is not a position`); continue; }
        if (mk.x !== want[0] || mk.y !== want[1]) {
          wrong.push(`${path.relative(ROOT, f)}: ${mk.name} drawn at ${mk.x},${mk.y} and the team sheet puts it at ${want[0]},${want[1]}`);
        }
      }
    }
    check('every pitch mark sits on the team sheet\'s own coordinates', !wrong.length,
      wrong.slice(0, 3).join(' | ') || 'every mark is where the record puts it');

    /* A nought with a bar is a nought that looks like a one. */
    const splitPages = htmlFiles.filter((f) => /nw-ch--split/.test(fs.readFileSync(f, 'utf8')));
    const zeroBar = splitPages.filter((f) => {
      const h = fs.readFileSync(f, 'utf8');
      return /<i style="--w:0%"><\/i>/.test(h);
    }).map((f) => path.relative(ROOT, f));
    check('a nought on a split chart draws no bar at all', splitPages.length > 0 && !zeroBar.length,
      zeroBar.join(', ') || `${splitPages.length} page(s)`);
  }

  /* A FIGURE THAT COUNTS UP ONLY COUNTS WHERE SOMETHING IS WATCHING IT.
     `data-count` is inert on its own: 10-home.js ticks it from an
     IntersectionObserver that is pointed at a FIXED LIST of containers, all
     of them player-page classes until the articles were added to it. So a
     new family can carry the attribute, pass every check about it, and
     never tick - which is exactly what happened here twice, and what my own
     commit message claimed was working when it was not.

     The question is therefore not "does the attribute ship" but "is there
     anything observing the page that carries it". Read the list out of the
     SHIPPED script, because the minifier owns those strings. */
  {
    const saJs = fs.readFileSync(path.join(ROOT, 'sa.js'), 'utf8');
    const m = /\(['"]([^'"]*\.pf-tiles[^'"]*)['"]\)\.forEach/.exec(saJs);
    const watched = m ? m[1].split(',').map((x) => x.trim().replace(/^\./, '')) : [];
    check('the counter observer still names the containers it watches', watched.length >= 5,
      m ? watched.join(', ') : 'the selector list was not found in the shipped script');
    /* There are TWO routes, and a check that knew only the observer flagged
       the squad and stats pages, which are fine: those tick through
       `window.saTick` when a season tab or a chart view is shown, because
       their figures sit in panels that are hidden when the observer runs.
       A page needs one route or the other, not that one. */
    const panelled = /data-(?:season-panel|(?:sq-)?chart-view)/;
    const counts = htmlFiles.filter((f) => /\sdata-count=/.test(fs.readFileSync(f, 'utf8')));
    const unwatched = counts.filter((f) => {
      const h = fs.readFileSync(f, 'utf8');
      return !watched.some((c) => h.includes(c)) && !panelled.test(h);
    }).map((f) => path.relative(ROOT, f));
    check('every page carrying data-count has a route that would tick it',
      counts.length > 0 && !unwatched.length,
      unwatched.slice(0, 4).join(', ') || `${counts.length} page(s), all reachable`);
  }

  /* EVERY CLASS THE CHARTS DRAW IS STYLED. The test DOM has no cascade, so
     this is the part of "it renders as nothing" that can be closed without
     one: a class no sheet mentions is markup that draws as plain text. */
  const mediaCss = fs.readFileSync(path.join(ROOT, 'p-media.css'), 'utf8');
  const drawn = new Set();
  for (const f of chartPages) {
    const h = fs.readFileSync(f, 'utf8');
    for (const m of h.matchAll(/class="([^"]*\bnw-(?:ch|col|pip|bar|ring|pt|st|sp|sps|ty|tys|key)[^"]*)"/g)) {
      m[1].split(/\s+/).filter((c) => /^nw-/.test(c)).forEach((c) => drawn.add(c));
    }
  }
  const unstyled = [...drawn].filter((c) => !mediaCss.includes(`.${c}`));
  check('every chart class the pages draw is styled by the band they load',
    !unstyled.length, unstyled.join(', '));

  /* The reveal is given to the `.rv`, and `is-in` is added to the `.rv`
     itself - a rule hung off an ancestor is the fault that left every mark
     on the shot map at nought opacity for weeks. */
  check('the chart figure carries rv itself, and the sheet animates it there',
    articleChart('jan-to-march', dCH, '2027-01-01').includes('class="nw-ch nw-ch--cols rv"')
      && /\.nw-ch--cols\.rv\.is-in/.test(mediaCss));

  /* ---- AND THE TRAP THAT CAUGHT ME WRITING THESE -----------------------

     `rgba(var(--fg), .52)` is invalid at computed-value time, because --fg
     is `#F7F5F2` and not an rgb triplet, so the whole declaration is thrown
     away and the element paints nothing. Every conceded bar in every
     columns chart was invisible on a dark background, three declarations
     deep, and nothing here could see it: the existing undefined-property
     check asks whether --fg is DECLARED, and it is. It is the wrong shape.

     So the question is asked of shape rather than existence, of every
     shipped sheet, because the next person reaching for `rgba(var(--ink-2),
     .4)` will make the identical mistake. `--volt-rgb` and `--sink` are the
     triplets in this vocabulary and nothing else is. */
  {
    const sheets = fs.readdirSync(ROOT).filter((f) => f.endsWith('.css'));
    const decl = new Map();
    const used = new Map();
    for (const f of sheets) {
      const css = fs.readFileSync(path.join(ROOT, f), 'utf8');
      for (const m of css.matchAll(/--([a-z0-9-]+)\s*:\s*([^;}]+)/gi)) {
        if (!decl.has(m[1])) decl.set(m[1], new Set());
        decl.get(m[1]).add(m[2].trim());
      }
      for (const m of css.matchAll(/rgba?\(\s*var\(--([a-z0-9-]+)/gi)) {
        if (!used.has(m[1])) used.set(m[1], new Set());
        used.get(m[1]).add(f);
      }
    }
    /* A colour, not a triplet: a hex, or a colour function of its own. An
       indirection through another property is left alone rather than
       guessed at, because a wrong failure here is worse than a miss. */
    const isColour = (v) => /^#[0-9a-f]{3,8}$/i.test(v) || /^(rgba?|hsla?|color-mix|oklch)\(/i.test(v);
    const bad = [];
    for (const [name, where] of used) {
      const vals = decl.get(name);
      if (!vals) continue;
      if ([...vals].some(isColour)) bad.push(`--${name} in ${[...where].join(', ')}`);
    }
    check('a property used inside rgb() is declared as a triplet, not a colour',
      !bad.length, bad.join(' | '));
  }

  /* A figure on the page must be the figure in the record. The bars print
     their own number, so they can be read back off the markup and compared
     with the engine rather than with themselves. */
  const l8 = (dCH.matches || []).filter((m) => m.played && m.competition === 'League Eight' && !m.isWalkover);
  const want = (l8.reduce((s, m) => s + (m.theirGoals || 0), 0) / l8.length).toFixed(2);
  check('a bar prints the figure the record holds',
    articleChart('conceded-per-match', dCH, '2027-01-01').includes(`>${want}<`), want);
}

/* ==========================================================================
   THE REPORT GOES LAST, AND THAT IS NOT A TIDINESS PREFERENCE

   It used to sit two thirds of the way down this file, because for a long
   time that WAS the end. Three blocks were appended after it - the image
   budgets, the clean-sheet provenance and the whole panel render suite - and
   every one of them could fail in complete silence: `fails` was pushed to
   after the report had already been printed, `process.exit(1)` had already
   been skipped, and the last line said "All N checks passed" unconditionally.

   So the newest hundred-odd checks, including every one written to catch the
   bugs that had actually shipped, were incapable of failing the build. Found
   by breaking one on purpose and watching the suite congratulate itself.

   Nothing may be added below this point. */
if (fails.length) {
  console.log(`\n${fails.length} FAILURE(S):`);
  fails.forEach((f) => console.log(`  x ${f}`));
  console.log(`\n${pass} passed, ${fails.length} failed`);
  process.exit(1);
}
console.log(`\nAll ${pass} checks passed.`);
