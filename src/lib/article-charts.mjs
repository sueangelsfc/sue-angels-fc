/* ==========================================================================
   CHARTS INSIDE AN ARTICLE

   `~~[name]` on a line of its own in an article becomes a chart. The name
   resolves to a function here, the function derives everything from the
   dataset, and a name that resolves to nothing leaves the line on the page
   as the text it is, so the writer can see it did not work. That is the same
   rule `articleBody` already applies to a photograph whose address is not
   ours, and for the same reason: a silent no-op is how a figure goes missing
   from a published piece without anybody noticing.

   NOT ONE BYTE OF NEW JAVASCRIPT. `sa.js` had 92 bytes under its ceiling when
   the site-wide search box was added and it has not got roomier since. Every
   chart here is markup plus CSS: the reveal rides on `.rv`, which 10-home.js
   already watches on every page built on the home design (an article page
   carries `body.is-home`), and the motion is CSS animation gated behind
   `html.js` so a blocked script leaves a complete, readable chart rather than
   an empty box.

   THE FIGURES ARE PRINTED, NOT HIDDEN BEHIND A POINTER. Every column carries
   its own scoreline as text under it and every bar its own number, because a
   fact a reader can only reach by hovering is a fact a phone cannot reach at
   all. Hover and the `title` add emphasis and the opponent's name; they are
   not where the data lives.

   COUNTED AS AT THE DAY THE PIECE WAS WRITTEN, exactly as `statPlate` is. A
   chart in a piece published before a match must not quietly absorb that
   match: an article is a thing said on a day, and a figure that contradicts
   the sentence it was put there to support is worse than no figure.
   ========================================================================== */
import { esc, attr } from './html.mjs';
import { fmtDate } from './stats.mjs';

/* A Sunday-league fixture list is weekly, so a window of matches has SHAPE:
   the week nobody played is part of the story and a chart that silently
   closes the gap is drawing a different season. Slots are generated week by
   week and a week with no match is an empty slot rather than a missing one. */
const WEEK = 7 * 864e5;

const played = (d, from, to, cut) => (d.matches || [])
  .filter((m) => m.played
    && String(m.iso || '') >= from
    && String(m.iso || '') <= to
    && (!cut || String(m.iso || '') <= cut))
  .sort((a, b) => (a.iso < b.iso ? -1 : 1));

/* ---- COLUMNS -------------------------------------------------------------
   One column per match: goals scored above the line, conceded below. A
   walkover carries no goals either way, which is the league's own
   arithmetic, so it draws as neither and says so in its label rather than
   drawing as a nought that looks like a goalless afternoon. */
function columns(rows, { heading, note, weekly }) {
  if (!rows.length) return '';
  const top = Math.max(1, ...rows.map((r) => Math.max(r.f || 0, r.a || 0)));
  const cells = rows.map((r, i) => {
    if (r.blank) {
      return `<div class="nw-col nw-col--none" style="--i:${i}">`
        + `<span class="nw-col__s">${esc(r.label)}</span></div>`;
    }
    const fh = `${Math.round(((r.f || 0) / top) * 100)}%`;
    const ah = `${Math.round(((r.a || 0) / top) * 100)}%`;
    const inner = `<span class="nw-col__f" style="--h:${fh}"></span>`
      + `<span class="nw-col__a" style="--h:${ah}"></span>`;
    return `<div class="nw-col${r.wo ? ' nw-col--wo' : ''}" style="--i:${i}"`
      + ` title="${attr(r.title)}">${inner}`
      + `<span class="nw-col__s">${esc(r.score)}</span>`
      + `<span class="nw-col__d">${esc(r.label)}</span></div>`;
  }).join('');
  /* A LEGEND, NOT A LABEL INSIDE THE CHART. The year in review learned this
     the hard way: a label drawn inside its own bar is dropped the moment the
     bar is narrower than the word, and the chart then shows two categories
     where the record holds three. A legend always fits. Without it nothing
     on the picture says which half is which, and the sentence underneath is
     not where a reader looks. */
  const key = `<ul class="nw-key"><li class="nw-key--f">Scored</li>`
    + `<li class="nw-key--a">Conceded</li></ul>`;
  return `<figure class="nw-ch nw-ch--cols rv">`
    + `<figcaption class="nw-ch__h">${esc(heading)}</figcaption>${key}`
    + `<div class="nw-cols${weekly ? ' nw-cols--weekly' : ''}">${cells}</div>`
    + `<p class="nw-ch__k">${esc(note)}</p></figure>`;
}

/* ---- PIPS ----------------------------------------------------------------
   A result per match, told apart by weight and structure rather than by a
   second colour: orange is the only accent on this site and win, draw and
   loss are football data. A filled pip is a win, an outlined one a draw, a
   faded one a defeat. */
function pips(rows, { heading, note }) {
  if (!rows.length) return '';
  const cells = rows.map((r, i) => `<li class="nw-pip nw-pip--${r.out}"`
    + ` style="--i:${i}" title="${attr(r.title)}">`
    + `<b>${esc(r.out.toUpperCase())}</b><i>${esc(r.score)}</i></li>`).join('');
  return `<figure class="nw-ch nw-ch--pips rv">`
    + `<figcaption class="nw-ch__h">${esc(heading)}</figcaption>`
    + `<ol class="nw-pips">${cells}</ol>`
    + `<p class="nw-ch__k">${esc(note)}</p></figure>`;
}

/* ---- BARS ----------------------------------------------------------------
   A comparison of two or three figures that are not a time series. The bar
   is the picture and the number beside it is the fact, so a reader who
   cannot see the bar still has everything. */
function bars(rows, { heading, note }) {
  if (!rows.length) return '';
  const top = Math.max(...rows.map((r) => r.v));
  const cells = rows.map((r, i) => `<div class="nw-bar" style="--i:${i}">`
    + `<span class="nw-bar__k">${esc(r.k)}</span>`
    + `<span class="nw-bar__t"><span class="nw-bar__v"`
    + ` style="--w:${Math.round((r.v / top) * 100)}%"></span></span>`
    /* The site counts every chart figure up when it comes into view, and
       these were the one set that did not. `data-count` is all the hook
       takes: 10-home.js ticks anything carrying it. */
    + `<span class="nw-bar__n" data-count="${attr(String(r.n))}">${esc(r.n)}</span>`
    + `</div>`).join('');
  return `<figure class="nw-ch nw-ch--bars rv">`
    + `<figcaption class="nw-ch__h">${esc(heading)}</figcaption>`
    + `<div class="nw-bars">${cells}</div>`
    + `<p class="nw-ch__k">${esc(note)}</p></figure>`;
}

/* ---- the shared readers -------------------------------------------------- */

const rowOf = (m) => ({
  f: m.isWalkover ? 0 : (m.ourGoals || 0),
  a: m.isWalkover ? 0 : (m.theirGoals || 0),
  wo: !!m.isWalkover,
  score: m.isWalkover ? 'W/O' : String(m.ourScoreline || ''),
  label: fmtDate(m.iso).replace(/ \d{4}$/, ''),
  title: `${fmtDate(m.iso)} · ${m.isWalkover ? 'awarded' : m.ourScoreline} `
    + `${m.homeAway === 'Home' ? 'v' : m.homeAway === 'Away' ? 'away to' : 'v'} ${m.opponent}`,
});

const pipOf = (m) => ({
  out: String(m.outcome || 'd').toLowerCase(),
  score: m.isWalkover ? 'W/O' : String(m.ourScoreline || ''),
  title: `${fmtDate(m.iso)} · ${m.isWalkover ? 'awarded' : m.ourScoreline} v ${m.opponent}`,
});

/* A window of weeks, with the empty ones kept. */
function weeks(d, from, to, cut) {
  const got = played(d, from, to, cut);
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += WEEK) {
    const iso = new Date(t).toISOString().slice(0, 10);
    const on = got.filter((m) => m.iso === iso);
    if (!on.length) { out.push({ blank: true, label: fmtDate(iso).replace(/ \d{4}$/, '') }); continue; }
    /* 1 March 2026 is the only date in the club's entire record with two
       matches on it, one of them awarded. Both are kept: collapsing them
       would hide the walkover, which is three points. */
    on.forEach((m) => out.push(rowOf(m)));
  }
  return out;
}

const leagueOf = (d, comp, cut) => (d.matches || [])
  .filter((m) => m.played && m.competition === comp && (!cut || String(m.iso || '') <= cut))
  .sort((a, b) => (a.iso < b.iso ? -1 : 1));

const per = (list) => {
  const c = list.filter((m) => !m.isWalkover);
  const ga = c.reduce((s, m) => s + (m.theirGoals || 0), 0);
  return c.length ? ga / c.length : 0;
};

/* ---- the named charts ---------------------------------------------------- */

const CHARTS = {
  'jan-to-march': (d, cut) => columns(weeks(d, '2026-01-11', '2026-03-29', cut), {
    heading: 'Every Sunday, 11 January to 29 March',
    note: 'Goals scored above the line, conceded below. The empty column is '
      + '15 February, the one free Sunday of the run. A walkover carries no '
      + 'goals either way.',
    weekly: true,
  }),

  'league-ten-run': (d, cut) => pips(leagueOf(d, 'League Ten', cut).map(pipOf), {
    heading: 'Every League Ten match, in order',
    note: 'A filled pip is a win. There are no others.',
  }),

  'conceded-per-match': (d, cut) => {
    const all = leagueOf(d, 'League Ten', cut);
    const yr = all.filter((m) => String(m.iso).startsWith('2026'));
    const l8 = leagueOf(d, 'League Eight', cut);
    const rows = [
      { k: 'League Ten, 2026 only', v: per(yr) },
      { k: 'League Ten, whole season', v: per(all) },
      { k: 'League Eight, so far', v: per(l8) },
    ].filter((r) => r.v > 0).map((r) => ({ ...r, n: r.v.toFixed(2) }));
    return bars(rows, {
      heading: 'Goals conceded per match',
      note: 'Matches that were actually played, because a walkover carries no '
        + 'goals either way. A division higher, and the figure goes down.',
    });
  },

  'august-friendlies': (d, cut) => columns(
    played(d, '2026-08-01', '2026-08-31', cut).map(rowOf), {
      heading: 'Six friendlies, twelve scored and twelve conceded',
      note: 'None of it counts towards anything the site publishes. That is '
        + 'what pre-season is for.',
    },
  ),

  'september-october': (d, cut) => columns(
    played(d, '2026-09-01', '2026-10-31', cut).map(rowOf), {
      heading: 'The first six of League Eight',
      note: 'Four league matches in September and two cup ties in October. '
        + 'The club did not play a league fixture in October at all.',
    },
  ),

  'november-december': (d, cut) => columns(
    played(d, '2026-11-01', '2026-12-31', cut).map(rowOf), {
      heading: 'November and December, seven from seven',
      note: 'The flat column is the match at The Reeves that Brockwell '
        + 'Violets could not field a team for. It was awarded, so it carries '
        + 'three points and no goals.',
    },
  ),

  'every-league-match': (d, cut) => pips(
    [...leagueOf(d, 'League Ten', cut), ...leagueOf(d, 'League Eight', cut)].map(pipOf), {
      heading: 'Every league match the club has ever played',
      note: 'Two divisions, and not a point dropped in any of them.',
    },
  ),
};

export const CHART_NAMES = Object.keys(CHARTS);

export function articleChart(name, d, on) {
  const fn = CHARTS[String(name || '').trim()];
  if (!fn || !d) return '';
  try { return fn(d, (on || '').slice(0, 10)) || ''; } catch { return ''; }
}
