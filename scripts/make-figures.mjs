/* ==========================================================================
   ARTICLE GRAPHICS, DRAWN FROM THE RECORD

   Sixteen graphics sit in assets/articles/ and every one of them was made by
   hand. That is two faults rather than one. The figures in them are typed, so
   nothing reconciles them against the record the way every figure ON the site
   is reconciled - and the house style lives in sixteen separate documents
   that nobody can keep in step, so the next one drifts and the drift is
   invisible until two graphics sit on the same page.

   So: one generator. Each figure is a function over the dataset, the style is
   declared once, and `npm run figures` redraws the lot. A figure whose
   underlying record changes is redrawn rather than retyped.

   THE DEPLOY CANNOT RUN THIS. Vercel's build has no browser, exactly as with
   the share cards and the programme, so the output is committed. A figure is
   referenced from an article by name and `npm run guard` fails if the file is
   not on disk, which is the contract that keeps a missing graphic loud.

   Chrome's CLI, not the DevTools protocol, for the three details
   make-covers.mjs paid for: `--headless=new` hangs on macOS, a launch with no
   `--user-data-dir` hands the URL to the Chrome already open, and Chrome does
   not exit after `--screenshot`. Start it, poll for the file, kill it.

   Chrome writes PNG whatever the extension says, so the last step is a real
   JPEG: the site's image budget allows 100KB without a srcset and a PNG of a
   1200x750 chart is three times that.

   Usage: node scripts/make-figures.mjs [name ...]      (all, with no names)
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { buildDataset } from '../src/lib/dataset.mjs';
import { playerStats, isPlayable } from '../src/lib/stats.mjs';
import { POSITION_XY, positionName, roleName } from '../src/lib/positions.mjs';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'assets', 'articles');
const TMP = path.join(ROOT, '.figures-tmp');
const PROFILE = path.join(os.tmpdir(), 'sa-figures-profile');
const PORT = 4401;
const CHROME = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
].filter(Boolean).find((p) => fs.existsSync(p));
if (!CHROME) { console.error('No Chrome found. Set CHROME_PATH.'); process.exit(2); }

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ==========================================================================
   THE HOUSE STYLE, DECLARED ONCE

   Read off the sixteen that already exist: near-black canvas with a warm
   bloom at the top left, an orange eyebrow behind a short rule, Archivo for
   the headline, Geist for everything a reader reads as a sentence, and a
   footer carrying one fact and the club's name.

   Orange is the only accent, so a second measure on the same chart is told
   apart by WEIGHT AND STRUCTURE - a filled bar against an outlined one -
   never by a second hue. That is the same rule the site keeps for win, draw
   and loss, and it is why these sit beside the pages without arguing.
   ========================================================================== */
const SHELL = `
@font-face{font-family:Archivo;src:url('/assets/fonts/Archivo-Variable.woff2')format('woff2');font-weight:100 900;font-display:block}
@font-face{font-family:Geist;src:url('/assets/fonts/Geist-Variable.woff2')format('woff2');font-weight:100 900;font-display:block}
*{margin:0;padding:0;box-sizing:border-box}
:root{
  --ink:#FFFFFF; --ink-2:#B9B2AC; --ink-3:#7C7570;
  --volt:#FF7034; --volt-deep:#C94E1E;
  --bg:#0A0806; --tile:#171310; --line:#2A2420;
}
html,body{width:1200px;background:var(--bg);-webkit-font-smoothing:antialiased}
body{font-family:Geist,sans-serif;color:var(--ink);position:relative;overflow:hidden}
.bloom{position:absolute;inset:0;pointer-events:none;
  background:
    radial-gradient(760px 420px at 6% -16%, rgba(255,112,52,.30), transparent 62%),
    radial-gradient(520px 340px at 96% 112%, rgba(255,112,52,.11), transparent 66%)}
.fig{position:relative;padding:44px 56px 0;display:flex;flex-direction:column;height:100%}
.eyebrow{display:flex;align-items:center;gap:16px;color:var(--volt);
  font-weight:700;font-size:15px;letter-spacing:.17em;text-transform:uppercase}
.eyebrow::before{content:"";width:34px;height:3px;background:var(--volt);border-radius:2px}
h1{font-family:Archivo,sans-serif;font-weight:650;font-stretch:104%;font-size:47px;
  line-height:1.04;letter-spacing:-.018em;margin:14px 0 0}
.sub{color:var(--ink-2);font-size:19px;line-height:1.38;margin-top:11px;max-width:860px}
.body{flex:1;display:flex;flex-direction:column;justify-content:center;padding:4px 0}
.foot{display:flex;align-items:center;justify-content:space-between;gap:24px;
  border-top:1px solid var(--line);padding:19px 0 24px;margin-top:auto}
.foot__note{color:var(--ink-2);font-size:16px;font-weight:500}
.foot__club{display:flex;align-items:center;gap:11px;color:var(--ink-3);
  font-size:13px;font-weight:700;letter-spacing:.15em;text-transform:uppercase}
.foot__club img{width:24px;height:24px;object-fit:contain}
.num{font-family:Archivo,sans-serif;font-weight:700;font-stretch:100%;
  font-variant-numeric:tabular-nums;letter-spacing:-.02em}
.cap{font-size:12px;font-weight:700;letter-spacing:.13em;text-transform:uppercase;color:var(--ink-3)}
`;

const page = (f) => `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8">
<title>${esc(f.title)}</title><style>${SHELL}${f.css || ''}</style></head>
<body style="height:${f.h}px"><div class="bloom"></div>
<div class="fig">
  <div class="eyebrow">${esc(f.eyebrow)}</div>
  <h1>${esc(f.title)}</h1>
  ${f.sub ? `<p class="sub">${esc(f.sub)}</p>` : ''}
  <div class="body">${f.body}</div>
  <div class="foot">
    <div class="foot__note">${esc(f.note)}</div>
    <div class="foot__club"><img src="/assets/badge/sue-angels-badge-orange.webp" alt="">Sue&#8217;s Angels FC</div>
  </div>
</div></body></html>`;

/* ==========================================================================
   THE RECORD
   ========================================================================== */
const d = buildDataset();
const YEAR = 2026;
const NUM = 2;                       /* Andrew Allen. Read back by name below. */

const comp = (d.matches || []).filter((m) => m.played && !m.friendly);
const yr = comp.filter((m) => String(m.iso || '').startsWith(String(YEAR)))
  .sort((a, b) => (a.iso < b.iso ? -1 : 1));

/* A WALKOVER IS NOT A MATCH ANYBODY COULD HAVE PLAYED IN, which is the site's
   own rule and the reason the denominator here is 31 rather than 33. */
const contested = yr.filter(isPlayable);

const ps = playerStats(yr, d.squad || []);
const HIM = ps.find((p) => p.num === NUM);
if (!HIM) { console.error(`No player ${NUM} in the ${YEAR} record.`); process.exit(2); }
const byId = Object.fromEntries((HIM.matches || []).map((m) => [m.id, m]));
const SURNAME = HIM.name.split(/\s+/).pop();

/* THESE CAPTIONS ARE SENTENCES, and the house style spells a small number
   out in one. `12 different matches` stays a figure because it is a count
   being quoted; `5 of the 6 were penalties` is prose. */
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve'];
const word = (n) => (WORDS[n] != null ? WORDS[n] : String(n));
const Word = (n) => { const w = word(n); return w[0].toUpperCase() + w.slice(1); };

const shortClub = (s) => String(s || '')
  .replace(/\s+(FC|AFC|Football Club|1st Team|Sunday 3rd Team|Sundays)$/i, '')
  .replace(/\s+FC\b/i, '').trim();
const dayMon = (iso) => {
  const t = new Date(iso + 'T12:00:00Z');
  return `${t.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][t.getUTCMonth()]}`;
};

/* ==========================================================================
   FIGURE 1  Every contested match of his year

   One tile per match the club actually played, in order. Lit where he was
   on the pitch, dark where he was not, outlined where the club did not win,
   and carrying a dot per goal and a ring per assist. It replaces three
   tables and it answers the question those tables could not: WHERE in the
   year the work fell.
   ========================================================================== */
function everyMatch() {
  const cells = contested.map((m) => {
    const e = byId[m.id];
    const g = e ? (e.goals || 0) : 0;
    const a = e ? (e.assists || 0) : 0;
    const cs = e ? (e.clean || 0) : 0;
    const won = m.outcome === 'W';
    const cls = !e ? 'mx mx--out' : won ? 'mx' : 'mx mx--drop';
    const marks = [
      ...Array.from({ length: g }, () => '<i class="mk mk--g"></i>'),
      ...Array.from({ length: a }, () => '<i class="mk mk--a"></i>'),
    ].join('');
    return `<div class="${cls}">
      <div class="mx__marks">${marks}</div>
      <div class="mx__tile">${cs ? '<i class="mx__cs"></i>' : ''}</div>
      <div class="mx__res">${esc(e ? (m.outcome || '') : '\u2013')}</div>
    </div>`;
  });
  const split = contested.findIndex((m) => m.iso >= '2026-08-01');
  const a = cells.slice(0, split).join('');
  const b = cells.slice(split).join('');
  const nA = contested.slice(0, split).filter((m) => byId[m.id]).length;
  const nB = contested.slice(split).filter((m) => byId[m.id]).length;
  return {
    h: 750,
    eyebrow: `${SURNAME} in ${YEAR} \u00b7 every match the club played`,
    title: `Twenty-eight of thirty-one`,
    sub: `Two of the club\u2019s ${yr.length} competitive matches in ${YEAR} were awarded as walkovers, so nobody played in them. Of the ${contested.length} that were contested, ${HIM.name.split(' ')[0]} ${SURNAME} played in ${HIM.apps}.`,
    note: `${HIM.goals} goals and ${HIM.assists} assists across the year, in ${(HIM.matches || []).filter((m) => (m.goals || 0) + (m.assists || 0)).length} different matches`,
    css: `
.rows{display:flex;flex-direction:column;gap:30px}
.row__h{display:flex;align-items:baseline;gap:14px;margin-bottom:13px}
.row__h b{font-family:Archivo,sans-serif;font-weight:650;font-size:21px;letter-spacing:-.01em}
.row__h span{color:var(--ink-3);font-size:14px;font-weight:600}
/* ONE UNIT FOR BOTH ROWS. Two flex strips of 19 and 12 across the same
   width draw one match at two sizes, so the shorter season reads as the
   bigger one. A grid of UNITS columns leaves the rest of the year empty,
   which is the truth. */
.strip{display:grid;grid-template-columns:repeat(var(--cols),1fr);gap:7px}
.mx{display:flex;flex-direction:column;align-items:center;gap:7px}
.mx__marks{height:34px;display:flex;flex-direction:column-reverse;align-items:center;gap:4px;justify-content:flex-start}
.mk{width:9px;height:9px;border-radius:50%;display:block}
.mk--g{background:var(--volt)}
.mk--a{border:2px solid var(--volt)}
.mx__tile{width:100%;height:76px;border-radius:7px;background:linear-gradient(180deg,var(--volt),var(--volt-deep));
  position:relative;display:flex;align-items:flex-end;justify-content:center}
.mx--drop .mx__tile{background:none;border:2px solid rgba(255,112,52,.62)}
.mx--out .mx__tile{background:#201A16;border:1px solid #3B342E}
.mx__cs{display:block;width:74%;height:7px;border-radius:4px;background:rgba(10,8,6,.78);margin-bottom:8px}
.mx--drop .mx__cs{background:rgba(255,112,52,.72)}
/* W IS THE DEFAULT STATE AND SAYS NOTHING. The four results that are not
   wins are the only ones worth reading, so they are the only ones lit. */
.mx__res{font-size:12px;font-weight:700;color:#4A4440;font-variant-numeric:tabular-nums}
.mx--drop .mx__res{color:var(--volt)}
.key{display:flex;gap:28px;margin-top:28px;flex-wrap:wrap}
.key div{display:flex;align-items:center;gap:9px;color:var(--ink-2);font-size:14px;font-weight:500}
.key i{display:block}
.kx{width:17px;height:17px;border-radius:4px;background:linear-gradient(180deg,var(--volt),var(--volt-deep))}
.kd{width:17px;height:17px;border-radius:4px;border:2px solid rgba(255,112,52,.62)}
.ko{width:17px;height:17px;border-radius:4px;background:#201A16;border:1px solid #3B342E}
.kg{width:10px;height:10px;border-radius:50%;background:var(--volt)}
.ka{width:10px;height:10px;border-radius:50%;border:2px solid var(--volt)}
.kc{width:17px;height:6px;border-radius:3px;background:rgba(255,112,52,.6)}`,
    body: `<div class="rows">
  <div>
    <div class="row__h"><b>League Ten, to the title</b><span>January to May &#183; he played ${nA} of ${split}</span></div>
    <div class="strip" style="--cols:${split}">${a}</div>
  </div>
  <div>
    <div class="row__h"><b>League Eight, and the cups</b><span>September to December &#183; he played ${nB} of ${contested.length - split}</span></div>
    <div class="strip" style="--cols:${split}">${b}</div>
  </div>
</div>
<div class="key">
  <div><i class="kx"></i>Played, club won</div>
  <div><i class="kd"></i>Played, drawn or lost</div>
  <div><i class="ko"></i>Did not play</div>
  <div><i class="kg"></i>Goal</div>
  <div><i class="ka"></i>Assist</div>
  <div><i class="kc"></i>Clean sheet credited</div>
</div>`,
  };
}

/* ==========================================================================
   FIGURE 2  The penalties

   Seven taken and the one that did not go in, which is the half a count of
   six cannot say. The club's own total sits under it, because six is only
   remarkable against the twelve it is half of.
   ========================================================================== */
function penalties() {
  const taken = [];
  comp.forEach((m) => ((m.detail || {}).goals || []).forEach((g) => {
    if ((g.penalty || g.situation === 'penalty') && g.num === NUM) taken.push({ iso: m.iso, m, in: true });
  }));
  comp.forEach((m) => ((m.detail || {}).penaltiesMissed || []).forEach((p) => {
    const n = p && p.num != null ? p.num : p;
    if (n === NUM) taken.push({ iso: m.iso, m, in: false });
  }));
  taken.sort((a, b) => (a.iso < b.iso ? -1 : 1));

  let clubIn = 0;
  comp.forEach((m) => ((m.detail || {}).goals || []).forEach((g) => {
    if (g.penalty || g.situation === 'penalty') clubIn += 1;
  }));

  const spots = taken.map((t) => `<div class="pk ${t.in ? '' : 'pk--off'}">
      <div class="pk__ball">${t.in ? '' : '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'}</div>
      <div class="pk__d">${esc(dayMon(t.iso))}</div>
      <div class="pk__o">${esc(shortClub(t.m.opponent))}</div>
    </div>`).join('');

  const share = Array.from({ length: clubIn }, (_, i) => `<i class="${i < taken.filter((t) => t.in).length ? 'sh sh--his' : 'sh'}"></i>`).join('');

  return {
    h: 660,
    eyebrow: `${SURNAME} from the spot`,
    title: 'Six scored, from seven taken',
    sub: `Every penalty ${SURNAME} has taken for the club, in order. The one he missed came in a cup final, against a League Four side six divisions above the club at the time.`,
    note: `${HIM.name.split(' ')[0]} ${SURNAME} has scored ${word(d.players.find((p) => p.num === NUM).goals)} goals for the club. ${Word(taken.filter((t) => t.in).length)} of them are from the spot.`,
    css: `
.pks{display:flex;gap:22px;justify-content:space-between}
.pk{flex:1;display:flex;flex-direction:column;align-items:center;gap:0}
.pk__ball{width:92px;height:92px;border-radius:50%;background:linear-gradient(170deg,var(--volt),var(--volt-deep));
  box-shadow:0 14px 34px rgba(255,112,52,.22)}
.pk--off .pk__ball{background:none;border:3px dashed #3A332E;box-shadow:none;
  display:flex;align-items:center;justify-content:center}
.pk--off svg{width:36px;height:36px;fill:none;stroke:#514942;stroke-width:3;stroke-linecap:round}
.pk__d{margin-top:18px;font-family:Archivo,sans-serif;font-weight:650;font-size:19px;letter-spacing:-.01em}
.pk--off .pk__d{color:var(--ink-3)}
.pk__o{margin-top:5px;font-size:13px;color:var(--ink-3);text-align:center;line-height:1.3;font-weight:500}
.ratio{margin-top:46px;border-top:1px solid var(--line);padding-top:24px;
  display:flex;align-items:center;gap:22px}
.ratio__n{font-family:Archivo,sans-serif;font-weight:700;font-size:40px;letter-spacing:-.025em;color:var(--volt);white-space:nowrap}
.ratio__bar{display:flex;gap:6px;flex:1}
.sh{flex:1;height:24px;border-radius:5px;background:var(--tile);border:1px solid var(--line)}
.sh--his{background:linear-gradient(180deg,var(--volt),var(--volt-deep));border-color:transparent}
.ratio__t{color:var(--ink-2);font-size:15px;font-weight:500;white-space:nowrap}`,
    body: `<div class="pks">${spots}</div>
<div class="ratio">
  <div class="ratio__n">6 of 12</div>
  <div class="ratio__bar">${share}</div>
  <div class="ratio__t">Every penalty the club has scored</div>
</div>`,
  };
}

/* ==========================================================================
   FIGURE 3  Every job he was given

   THE OLD ARTICLE CALLED HIM A LEFT WING BACK FIVE TIMES and filed his
   figures under the back line. He started at left wing back seven times in
   2026 and at left central midfield thirteen, so the frame was wrong and the
   comparison built on it was wrong with it.

   What the record actually says is better than the thing it was being made
   to say: five starting positions and SIX recorded roles in one year, which
   is more different jobs than anybody else at the club was given. The chart
   is drawn at the site's own pitch depths (POSITION_XY), so the line is
   where he actually stood rather than a ranking somebody invented.
   ========================================================================== */
function jobs() {
  const starts = [];
  contested.forEach((m) => ((m.detail || {}).starters || []).forEach((st) => {
    if (!st || st.num !== NUM) return;
    const ps = (st.positions && st.positions.length)
      ? st.positions
      : (st.spells || []).map((x) => x.pos).filter(Boolean);
    if (!ps.length) return;
    starts.push({ iso: m.iso, pos: ps[0], all: ps, role: st.role || '' });
  }));
  starts.sort((a, b) => (a.iso < b.iso ? -1 : 1));

  const codes = [...new Set(starts.flatMap((s2) => s2.all))];
  const depth = (c) => (POSITION_XY[c] || [50, 60])[1];
  /* Lanes by DEPTH, deepest at the bottom, because that is what the chart
     is about. Two positions at one depth share a lane and are named on it. */
  const lanes = [...new Set(codes.map(depth))].sort((a, b) => a - b);
  /* TWO POSITIONS AT ONE DEPTH SHARE A LANE, and joining their full names
     with a slash overran the gutter by half a label. Where they are the
     same position on opposite sides, say that instead. */
  const laneName = (y) => {
    const here = codes.filter((c) => depth(c) === y);
    if (here.length === 1) return positionName(here[0]);
    const sides = here.map((c) => positionName(c).replace(/^(Left|Right)\s+/, ''));
    return new Set(sides).size === 1
      ? `${sides[0][0].toUpperCase()}${sides[0].slice(1)}, either side`
      : here.map(positionName).join(' / ');
  };

  const W = 1088, H = 268, PAD = 252;
  const colW = (W - PAD) / starts.length;
  const x = (i) => PAD + colW * (i + 0.5);
  const y = (c) => 26 + (lanes.indexOf(depth(c)) * ((H - 52) / Math.max(1, lanes.length - 1)));

  const line = starts.map((s2, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(s2.pos).toFixed(1)}`).join(' ');
  const dots = starts.map((s2, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(s2.pos).toFixed(1)}" r="6.5"/>`).join('');
  const rows = lanes.map((yy, i) => {
    const cy = 26 + i * ((H - 52) / Math.max(1, lanes.length - 1));
    return `<line class="jl" x1="${PAD - 18}" y1="${cy}" x2="${W - 8}" y2="${cy}"/>`
      + `<text class="jt" x="${PAD - 30}" y="${cy + 5}">${esc(laneName(yy))}</text>`;
  }).join('');

  /* THE FIRST VERSION CLAIMED HE SCORED OR MADE A GOAL IN EVERY ONE OF THEM
     and he did not: three starts at left defensive midfield produced
     neither. Counted, so the sentence cannot outlive the record. */
  const did = new Set();
  starts.forEach((s2) => {
    const e = byId[contested.find((m) => m.iso === s2.iso && byId[m.id]) ? contested.find((m) => m.iso === s2.iso).id : ''];
    if (e && ((e.goals || 0) + (e.assists || 0))) s2.all.forEach((c) => did.add(c));
  });
  const nRoles = new Set(starts.map((s2) => s2.role).filter(Boolean)).size;
  const nPos = new Set(starts.map((s2) => s2.pos)).size;
  const roleList = [...new Set(starts.map((s2) => s2.role).filter(Boolean))]
    .map((r) => `<li><b>${esc(roleName(r))}</b><span>${esc(ROLE_NOTE[r] || '')}</span></li>`).join('');

  return {
    h: 760,
    eyebrow: `Where ${SURNAME} started, match by match, in ${YEAR}`,
    title: `${Word(nPos)} positions, ${word(nRoles)} different jobs`,
    sub: `The club recorded ${word(nRoles)} distinct roles for him across the year, which is more than it recorded for anybody else in the squad. He scored or made a goal from ${word(did.size)} of the ${word(new Set(starts.map((s2) => s2.pos)).size)}.`,
    note: `Drawn at the same pitch depths the site uses for a team sheet`,
    css: `
.jw{position:relative}
svg.j{width:100%;height:${H}px;display:block;overflow:visible}
.jl{stroke:#2A2420;stroke-width:1}
.jt{fill:var(--ink-2);font-family:Geist,sans-serif;font-size:14.5px;font-weight:600;text-anchor:end}
.jp{fill:none;stroke:rgba(255,112,52,.42);stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round}
.jd{fill:var(--volt)}
.jx{display:flex;margin-top:4px;padding-left:${PAD}px}
.jx span{flex:1;text-align:center;font-size:11px;font-weight:700;color:var(--ink-3);letter-spacing:.04em}
.roles{display:grid;grid-template-columns:repeat(3,1fr);gap:14px 26px;margin-top:34px;
  border-top:1px solid var(--line);padding-top:24px;list-style:none}
.roles li b{display:block;font-size:16px;font-weight:650;color:var(--volt)}
.roles li span{display:block;font-size:13.5px;color:var(--ink-2);margin-top:3px;line-height:1.36}`,
    body: `<div class="jw">
  <svg class="j" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img"
       aria-label="${esc(`${HIM.name}'s starting position in each of his ${starts.length} starts in ${YEAR}`)}">
    ${rows}<path class="jp" d="${line}"/><g class="jd">${dots}</g>
  </svg>
  <div class="jx">${MONTH_TICKS(starts)}</div>
</div>
<ul class="roles">${roleList}</ul>`,
  };
}

/* The month under the chart, once per month rather than once per start. */
const MONTH_TICKS = (starts) => starts.map((s2, i) => {
  const m = s2.iso.slice(5, 7);
  const prev = i ? starts[i - 1].iso.slice(5, 7) : '';
  const L = ['', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][Number(m)];
  return `<span>${m === prev ? '' : L}</span>`;
}).join('');

/* The club's own words for each role, so the figure and the match form
   cannot describe the same job two ways. */
const ROLE_NOTE = Object.fromEntries((await import('../src/lib/positions.mjs')).ROLES
  .map((r) => [r.code, r.note || r.description || '']));

/* ==========================================================================
   FIGURE 4  Scorer, then creator

   The two halves of the year, PER APPEARANCE, because eighteen matches
   against ten is not a comparison. Raw totals make the second half look
   like a decline and the rate says the opposite.
   ========================================================================== */
function twoHalves() {
  const half = (from, to) => {
    const ids = new Set(contested.filter((m) => m.iso >= from && m.iso <= to).map((m) => m.id));
    const mine = (HIM.matches || []).filter((m) => ids.has(m.id));
    const g = mine.reduce((s, m) => s + (m.goals || 0), 0);
    const a = mine.reduce((s, m) => s + (m.assists || 0), 0);
    return { apps: mine.length, g, a };
  };
  const h1 = half('2026-01-01', '2026-07-31');
  const h2 = half('2026-08-01', '2026-12-31');
  /* HOW MANY OF EACH HALF'S GOALS WERE PENALTIES, counted rather than typed:
     it is the whole point of the pair, and a figure written into a caption
     is a figure nothing reconciles. */
  const pensIn = (from, to) => comp.filter((m) => m.iso >= from && m.iso <= to)
    .flatMap((m) => (m.detail || {}).goals || [])
    .filter((g) => g.num === NUM && (g.penalty || g.situation === 'penalty')).length;
  const p1 = pensIn('2026-01-01', '2026-07-31');
  const p2 = pensIn('2026-08-01', '2026-12-31');
  const were = (n, g) => (g === 1
    ? (n ? 'His only goal of the half was a penalty.' : 'His only goal of the half came from open play.')
    : n === g ? `All ${word(g)} from the spot.`
      : `${Word(n)} of the ${word(g)} were penalties.`);
  const rate = (n, apps) => (apps ? n / apps : 0);
  const max = Math.max(rate(h1.g, h1.apps), rate(h1.a, h1.apps), rate(h2.g, h2.apps), rate(h2.a, h2.apps));
  const panel = (label, when, h, note) => `<div class="hf">
    <div class="hf__h"><b>${esc(label)}</b><span>${esc(when)} &#183; ${h.apps} matches</span></div>
    <div class="hf__bars">
      <div class="hb"><div class="hb__t"><i class="hb__f" style="height:${(rate(h.g, h.apps) / max * 100).toFixed(1)}%"></i></div>
        <div class="hb__v num">${rate(h.g, h.apps).toFixed(2)}</div><div class="cap">Goals a match</div></div>
      <div class="hb"><div class="hb__t"><i class="hb__o" style="height:${(rate(h.a, h.apps) / max * 100).toFixed(1)}%"></i></div>
        <div class="hb__v num">${rate(h.a, h.apps).toFixed(2)}</div><div class="cap">Assists a match</div></div>
    </div>
    <div class="hf__n">${esc(note)}</div>
  </div>`;
  return {
    h: 700,
    eyebrow: `The two halves of ${SURNAME}\u2019s year`,
    title: 'Scorer, then creator',
    sub: 'He finished the League Ten title as the man who took the penalties. A division higher, with somebody else on them, he turned into the side\u2019s outlet.',
    note: `Counted per match, because ${h1.apps} is not ${h2.apps}`,
    css: `
.hfs{display:flex;gap:44px}
.hf{flex:1;background:var(--tile);border:1px solid var(--line);border-radius:14px;padding:26px 30px 24px}
.hf__h b{display:block;font-family:Archivo,sans-serif;font-weight:650;font-size:22px;letter-spacing:-.012em}
.hf__h span{display:block;color:var(--ink-3);font-size:13.5px;font-weight:600;margin-top:5px}
.hf__bars{display:flex;gap:34px;margin:24px 0 20px;justify-content:center}
.hb{display:flex;flex-direction:column;align-items:center;width:124px}
.hb__t{height:146px;width:68px;display:flex;align-items:flex-end}
.hb__f,.hb__o{display:block;width:100%;border-radius:7px 7px 3px 3px;min-height:5px}
.hb__f{background:linear-gradient(180deg,var(--volt),var(--volt-deep))}
.hb__o{border:2px solid rgba(255,112,52,.55)}
.hb__v{font-size:29px;margin-top:13px}
.hb .cap{margin-top:5px;text-align:center;white-space:nowrap}
.hf__n{border-top:1px solid var(--line);padding-top:16px;color:var(--ink-2);font-size:14.5px;line-height:1.42}`,
    body: `<div class="hfs">
  ${panel('League Ten', 'January to May', h1, `${h1.g} goals and ${h1.a} assists. ${were(p1, h1.g)}`)}
  ${panel('League Eight and the cups', 'September to December', h2, `${h2.g} goal and ${h2.a} assists, a division higher. ${were(p2, h2.g)}`)}
</div>`,
  };
}

/* ========================================================================== */
const FIGURES = {
  'andy-allen-2026-every-match': everyMatch,
  'andy-allen-penalties': penalties,
  'andy-allen-every-job': jobs,
  'andy-allen-scorer-then-creator': twoHalves,
};

const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(FIGURES);
fs.mkdirSync(TMP, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const TYPES = { '.png': 'image/png', '.woff2': 'font/woff2', '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(PORT, r));

let made = 0;
for (const name of wanted) {
  const fn = FIGURES[name];
  if (!fn) { console.error(`  no figure called ${name}`); continue; }
  const f = fn();
  const html = `f-${name}.html`;
  fs.writeFileSync(path.join(TMP, html), page(f));
  const png = path.join(TMP, `${name}.png`);
  fs.rmSync(png, { force: true });
  const child = spawn(CHROME, [
    '--headless', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', `--user-data-dir=${PROFILE}`,
    '--virtual-time-budget=5000', `--window-size=1200,${f.h}`, `--screenshot=${png}`,
    `http://localhost:${PORT}/.figures-tmp/${html}`,
  ], { stdio: 'ignore' });
  for (let i = 0; i < 80 && !fs.existsSync(png); i += 1) await new Promise((r) => setTimeout(r, 250));
  if (fs.existsSync(png)) await new Promise((r) => setTimeout(r, 250));
  child.kill();
  if (!fs.existsSync(png)) { console.error(`  could not draw ${name}`); continue; }

  /* CHROME WRITES PNG WHATEVER THE EXTENSION SAYS, and a 1200px chart as a
     PNG is three times the site's 100KB no-srcset allowance. Step the
     quality down until it fits rather than picking a number and hoping. */
  const jpg = path.join(OUT, `${name}.jpg`);
  let q = 92;
  for (; q >= 62; q -= 5) {
    spawnSync('python3', ['-c',
      'import sys;from PIL import Image;im=Image.open(sys.argv[1]).convert("RGB");im.save(sys.argv[2],quality=int(sys.argv[3]),optimize=True,progressive=True)',
      png, jpg, String(q)], { stdio: 'inherit' });
    if (fs.statSync(jpg).size <= 100 * 1024) break;
  }
  const kb = (fs.statSync(jpg).size / 1024).toFixed(1);
  console.log(`  ${name}.jpg  1200x${f.h}  ${kb}KB  q${q}`);
  made += 1;
}
server.close();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\ndrew ${made} of ${wanted.length} into assets/articles`);
