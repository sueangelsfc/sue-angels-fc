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
import { POSITION_XY, positionName } from './positions.mjs';
import { yearOfAward } from './review-year.mjs';
import { numWord } from './prose.mjs';

const cap = (t) => String(t).charAt(0).toUpperCase() + String(t).slice(1);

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
    + crestOf(r.club, r.badge, 'nw-pip__c')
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

/* ---- RING ----------------------------------------------------------------
   A share, drawn as an arc that sweeps round from twelve o'clock. The
   figure is printed in the middle, so a reader who cannot see the arc has
   the fact anyway, and the arc is stroked rather than filled because a
   stroke can be drawn ON by animating its dash offset and a wedge cannot. */
function ring(v, of, { heading, note, label }) {
  if (!of) return '';
  const pct = Math.max(0, Math.min(1, v / of));
  const C = 2 * Math.PI * 42;
  return `<figure class="nw-ch nw-ch--ring rv">`
    + `<figcaption class="nw-ch__h">${esc(heading)}</figcaption>`
    + `<div class="nw-ring">`
    + `<svg viewBox="0 0 100 100" aria-hidden="true">`
    + `<circle class="nw-ring__t" cx="50" cy="50" r="42"></circle>`
    + `<circle class="nw-ring__v" cx="50" cy="50" r="42"`
    + ` style="--c:${C.toFixed(1)};--o:${(C * (1 - pct)).toFixed(1)}"></circle>`
    + `</svg>`
    + `<span class="nw-ring__n"><b data-count="${attr(String(v))}">${esc(String(v))}</b>`
    + `<i>of ${esc(String(of))}</i></span></div>`
    + `<p class="nw-ch__k"><b>${esc(label)}</b> ${esc(note)}</p></figure>`;
}

/* ---- PITCH ---------------------------------------------------------------
   Where a man actually stood, on the coordinates the team sheet diagram is
   drawn from, so the picture and the record cannot disagree about where a
   left wing back is. A marker is sized by how often, and every one of them
   prints its own count rather than hiding it in a title. */
function pitchChart(marks, { heading, note }) {
  if (!marks.length) return '';
  const top = Math.max(...marks.map((m) => m.n));
  const dots = marks.map((m, i) => {
    const r = (5.5 + (m.n / top) * 7).toFixed(1);
    return `<g class="nw-pt__m" style="--i:${i}">`
      + `<circle cx="${m.x}" cy="${m.y}" r="${r}"></circle>`
      + `<text x="${m.x}" y="${m.y + 2.4}">${esc(String(m.n))}</text>`
      + `<title>${attr(`${m.name}, ${m.n} ${m.n === 1 ? 'start' : 'starts'}`)}</title></g>`;
  }).join('');
  const list = marks.map((m) => `<li><b>${esc(String(m.n))}</b> ${esc(m.name)}</li>`).join('');
  return `<figure class="nw-ch nw-ch--pitch rv">`
    + `<figcaption class="nw-ch__h">${esc(heading)}</figcaption>`
    + `<div class="nw-pt"><svg viewBox="0 0 100 104" role="img"`
    + ` aria-label="${attr(`${heading}. ${marks.map((m) => `${m.name}, ${m.n}`).join('. ')}.`)}">`
    + `<rect class="nw-pt__g" x="1" y="1" width="98" height="102" rx="2"></rect>`
    + `<path class="nw-pt__l" d="M1 52H99 M50 42a10 10 0 0 0 0 20a10 10 0 0 0 0-20`
    + ` M28 1h44v14H28Z M38 1h24v6H38Z M28 103h44V89H28Z M38 103h24v-6H38Z"></path>`
    + `${dots}</svg></div>`
    + `<ul class="nw-pt__k">${list}</ul>`
    + `<p class="nw-ch__k">${esc(note)}</p></figure>`;
}

/* ---- STRIP ---------------------------------------------------------------
   Every match of a run as one cell, so a season reads left to right at a
   glance: whether he was in it, and what he did in it. Being absent is a
   state the chart has to be able to draw, which is the whole reason this is
   not a bar chart of his returns. */
/* The club it was against, on the mark itself. A square box with
   object-fit, because a shield badge is taller than it is wide and a
   forced square would squash it. */
const crestOf = (club, src, cls) => (src
  ? `<img class="${cls}" src="${attr(src)}" alt="${attr(club)}" width="20" height="20"`
    + ' loading="lazy" decoding="async" />'
  : '');

const KEY_KINDS = new Set(['w', 'd', 'l', 'g', 'as', 'a', 'f', 'o']);

function strip(rows, { heading, note, keys }) {
  if (!rows.length) return '';
  const cells = rows.map((r, i) => {
    const marks = `${'<s></s>'.repeat(r.g || 0)}${'<u></u>'.repeat(r.a || 0)}`;
    return `<li class="nw-st__c${r.in ? '' : ' nw-st__c--out'}" style="--i:${i}"`
      + ` title="${attr(r.title)}"><span class="nw-st__m">${marks}</span>`
      + `<span class="nw-st__b nw-st__b--${r.out}">`
      + crestOf(r.club, r.badge, 'nw-st__c-crest')
      + '</span></li>';
  }).join('');
  (keys || []).forEach((k) => {
    if (!KEY_KINDS.has(k.c)) {
      throw new Error(`strip: no such key swatch '${k.c}'. `
        + `.nw-key--${k.c} is defined by no stylesheet, so the swatch would `
        + `draw blank. Use one of: ${[...KEY_KINDS].join(', ')}.`);
    }
  });
  const key = (keys || []).map((k) => `<li class="nw-key--${k.c}">${esc(k.t)}</li>`).join('');
  return `<figure class="nw-ch nw-ch--strip rv">`
    + `<figcaption class="nw-ch__h">${esc(heading)}</figcaption>`
    + (key ? `<ul class="nw-key">${key}</ul>` : '')
    + `<ol class="nw-st">${cells}</ol>`
    + `<p class="nw-ch__k">${esc(note)}</p></figure>`;
}

/* ---- SPLIT ---------------------------------------------------------------
   Two measures on one row, growing out from a line in the middle, which is
   the one shape that lets a reader see at a glance which of the two a man
   is. Told apart by fill against outline, never a second hue. */
function split(rows, { heading, note, left, right }) {
  if (!rows.length) return '';
  const top = Math.max(1, ...rows.map((r) => Math.max(r.l, r.r)));
  const side = (v) => (v > 0 ? `<i style="--w:${Math.round((v / top) * 100)}%"></i>` : '');
  /* THE FIGURE CARRIES ITS UNIT, SAID RATHER THAN SHOWN. A row of this chart
     is a bare numeral, a name and a second bare numeral, and where the name
     is a player's that is exactly the shape this site refuses to print: the
     suite caught "3 Leon Burnett", three goals beside the man who wears 3.
     The column headings say what each side is once, at the top, which a
     sighted reader carries down the rows and a screen reader does not. One
     clipped word per figure fixes both at once.
     OUTSIDE the <b>, never inside it: the counter writes textContent as it
     ticks, so a child of that element is wiped on the first frame. */
  const unit = (v, word, tail) => {
    const w = String(word || '').toLowerCase();
    return `<span class="sr-only"> ${esc(v === 1 ? w.replace(/s$/, '') : w)}${tail || ''}</span>`;
  };
  /* THE RIGHT-HAND FIGURE NEEDS A WORD IN FRONT OF IT, NOT ONLY BEHIND IT.
     The first version put the unit after both numbers, which breaks the
     left pairing ("1 goals Andrew Allen") and leaves the right one exactly
     as it was: "Andrew Allen 2", the man who wears 2. A unit after a
     numeral cannot separate that numeral from the name BEFORE it. "with"
     is what the row is saying anyway, so the line reads as a sentence. */
  const cells = rows.map((r, i) => `<div class="nw-sp" style="--i:${i}">`
    + `<span class="nw-sp__l">${side(r.l)}`
    + `<b data-count="${attr(String(r.l))}">${esc(String(r.l))}</b>${unit(r.l, left, ',')}</span>`
    + `<span class="nw-sp__k">${esc(r.k)}</span>`
    + `<span class="nw-sp__r"><span class="sr-only">with </span>${side(r.r)}`
    + `<b data-count="${attr(String(r.r))}">${esc(String(r.r))}</b>${unit(r.r, right)}</span></div>`).join('');
  return `<figure class="nw-ch nw-ch--split rv">`
    + `<figcaption class="nw-ch__h">${esc(heading)}</figcaption>`
    + `<div class="nw-sp__h"><span>${esc(left)}</span><span>${esc(right)}</span></div>`
    + `<div class="nw-sps">${cells}</div>`
    + `<p class="nw-ch__k">${esc(note)}</p></figure>`;
}

/* ---- TALLY ---------------------------------------------------------------
   A count small enough to draw one at a time. Seven penalties is seven
   shapes, not a bar of length seven: the reader can see the miss. */
const TALLY_KINDS = new Set(['f', 'o', 'd']);

function tally(groups, { heading, note, unit }) {
  if (!groups.length) return '';
  groups.forEach((g) => {
    if (!TALLY_KINDS.has(g.c)) {
      throw new Error(`tally: no such pip kind '${g.c}'. `
        + `.nw-ty__p--${g.c} is defined by no stylesheet, so the pips would `
        + `draw invisible. Use one of: ${[...TALLY_KINDS].join(', ')}.`);
    }
  });
  let n = 0;
  const rows = groups.map((g, gi) => {
    /* A PIP IS A THING, SO IT CAN BE A PERSON. Where the caller names them,
       each dot carries the man it stands for and the row prints the names
       underneath: nine dots say how many and nothing at all about who. */
    const who = Array.isArray(g.names) ? g.names : [];
    const pips = Array.from({ length: g.n }, (_, j) => (who[j]
      ? `<i style="--i:${n++}"><title>${attr(who[j])}</title></i>`
      : `<i style="--i:${n++}"></i>`)).join('');
    /* The count carries its unit, clipped. A bare numeral at the end of a row
       whose names are players is the squad-number shape this site refuses,
       and the suite caught exactly that on the split chart beside this one.
       Outside the <b>: the counter writes textContent and would wipe a child. */
    const u = unit ? `<span class="sr-only"> ${esc(unit)}</span>` : '';
    return `<div class="nw-ty" style="--i:${gi}"><span class="nw-ty__k">${esc(g.k)}</span>`
      + `<span class="nw-ty__p nw-ty__p--${g.c}">${pips}</span>`
      + `<b data-count="${attr(String(g.n))}">${esc(String(g.n))}</b>${u}`
      + (who.length ? `<span class="nw-ty__n">${esc(who.join(', '))}</span>` : '')
      + `</div>`;
  }).join('');
  return `<figure class="nw-ch nw-ch--tally rv">`
    + `<figcaption class="nw-ch__h">${esc(heading)}</figcaption>`
    + `<div class="nw-tys">${rows}</div>`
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
  club: m.opponent,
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

/* ---- the men, and the year ----------------------------------------------- */

const ANDY = 2;
const isFriendly = (m) => /friendly/i.test(String(m.competition || ''));
const compOf = (d, year, cut) => (d.matches || [])
  .filter((m) => m.played && String(m.iso || '').startsWith(year) && !isFriendly(m)
    && (!cut || String(m.iso || '') <= cut))
  .sort((a, b) => (a.iso < b.iso ? -1 : 1));

const onSheet = (m, num) => {
  const sh = m.detail || {};
  return (sh.starters || []).some((x) => x.num === num)
    || (sh.bench || []).some((x) => x.num === num);
};
const didIn = (m, num) => {
  const sh = m.detail || {};
  return {
    g: (sh.goals || []).filter((x) => x.num === num).length,
    a: (sh.assists || []).filter((x) => x.num === num).length,
  };
};

/* Every man who scored or made one in a window, biggest return first. */
function returns(list, d) {
  const by = {};
  const bump = (num, k) => {
    if (num == null) return;
    by[num] = by[num] || { g: 0, a: 0 };
    by[num][k] += 1;
  };
  list.forEach((m) => {
    const sh = m.detail || {};
    (sh.goals || []).forEach((x) => bump(x.og ? null : x.num, 'g'));
    (sh.assists || []).forEach((x) => bump(x.num, 'a'));
  });
  const name = {};
  (d.players || []).forEach((p) => { name[p.num] = p.name; });
  return Object.entries(by)
    .map(([num, v]) => ({ k: name[num] || `No. ${num}`, l: v.g, r: v.a }))
    .sort((x, y) => (y.l + y.r) - (x.l + x.r))
    .slice(0, 7);
}

/* ---- the named charts ---------------------------------------------------- */

const CHARTS = {

  /* ---- 2026, part one: January to March ---------------------------------- */

  'jan-to-march-run': (d, cut) => {
    const list = played(d, '2026-01-11', '2026-03-29', cut);
    return strip(list.map((m) => ({
      in: true,
      out: String(m.outcome || 'd').toLowerCase(),
      g: 0,
      a: 0,
      title: `${fmtDate(m.iso)} · ${m.isWalkover ? 'awarded' : m.ourScoreline} `
        + `${m.homeAway === 'Away' ? 'away to' : 'v'} ${m.opponent}`,
    })), {
      heading: 'Twelve matches, in the order they came',
      keys: [{ c: 'w', t: 'Won' }, { c: 'l', t: 'Lost' }],
      /* A strip has no height, so there is nothing for a walkover to be
         short in: that sentence was carried over from the column chart and
         described something the picture does not do. */
      note: 'One cell per match, left to right. The grey one is the 0-3 at '
        + 'home to Sheen Park Rangers, the only defeat in the three months. '
        + 'The walkover at Old Freemen\u2019s counts as a win.',
    });
  },

  'jan-to-march-swing': (d, cut) => {
    const list = played(d, '2026-01-11', '2026-03-29', cut).filter((m) => !m.isWalkover);
    const early = list.filter((m) => m.iso < '2026-03-01');
    const late = list.filter((m) => m.iso >= '2026-03-01');
    const avg = (l) => (l.length ? l.reduce((s, m) => s + (m.ourGoals || 0), 0) / l.length : 0);
    return bars([
      { k: 'January and February', v: avg(early), n: avg(early).toFixed(1) },
      { k: 'March', v: avg(late), n: avg(late).toFixed(1) },
    ], {
      heading: 'Goals a match, before March and during it',
      note: 'The same squad. Five cup and league ties in March brought half '
        + 'the goals a match that the opening two months did.',
    });
  },

  'jan-to-march-returns': (d, cut) => split(
    returns(played(d, '2026-01-11', '2026-03-29', cut), d), {
      heading: 'Who scored them, and who made them',
      left: 'Goals',
      right: 'Assists',
      note: 'The seven men with the most of either across the twelve. A filled '
        + 'bar is a goal and an outlined one an assist.',
    },
  ),

  'jan-to-march-clean': (d, cut) => {
    const list = played(d, '2026-01-11', '2026-03-29', cut).filter((m) => !m.isWalkover);
    const cs = list.filter((m) => (m.theirGoals || 0) === 0).length;
    return ring(cs, list.length, {
      heading: 'Afternoons the opposition never scored',
      label: `${cs} clean sheets.`,
      note: 'Of the eleven matches with football in them. The seven goals that '
        + 'did go in were spread across only four of them.',
    });
  },

  /* ---- 2026, part two: April and May ------------------------------------- */

  'apr-may-run': (d, cut, badge) => {
    const list = played(d, '2026-04-01', '2026-05-31', cut);
    return strip(list.map((m) => ({
      in: true,
      club: m.opponent,
      badge: badge(m.opponent),
      out: String(m.outcome || 'd').toLowerCase(),
      g: 0,
      a: 0,
      title: `${fmtDate(m.iso)} \u00b7 ${m.isWalkover ? 'awarded' : m.ourScoreline} `
        + `${m.homeAway === 'Away' ? 'away to' : m.neutral ? 'v' : 'v'} ${m.opponent}`,
    })), {
      heading: 'Eight matches, April and May',
      keys: [{ c: 'w', t: 'Won' }, { c: 'd', t: 'Drawn' }, { c: 'l', t: 'Lost' }],
      note: 'One cell per match, left to right. The title was won in the third '
        + 'of them. The last is the only one played at neither club\u2019s ground.',
    });
  },


  /* The cup run that reached a final, tie by tie. Two measures, so it is a
     split: the four rounds before the final are the whole argument for it. */
  'drt-run': (d, cut) => {
    const ties = (d.matches || [])
      .filter((m) => m.played && /Dylan Rigobert/i.test(m.competition || '')
        && (!cut || String(m.iso || '') <= cut))
      .sort((a, b) => (a.iso < b.iso ? -1 : 1));
    if (!ties.length) return '';
    const before = ties.slice(0, -1);
    const f = before.reduce((t, m) => t + (m.ourGoals || 0), 0);
    const a = before.reduce((t, m) => t + (m.theirGoals || 0), 0);
    return split(ties.map((m) => ({
      k: m.opponent, l: m.ourGoals || 0, r: m.theirGoals || 0,
    })), {
      heading: 'The cup run, tie by tie',
      left: 'Scored',
      right: 'Conceded',
      note: `${f} goals for ${a} against across the ${before.length} rounds before `
        + `the final, and ${before.filter((m) => (m.theirGoals || 0) === 0).length} `
        + 'of those were clean sheets. The last row is the final itself.',
    });
  },

  /* Eleven in the year, and one man has four of them. */
  'hat-tricks-2026': (d, cut) => {
    const nm = {};
    (d.players || []).forEach((pl) => { nm[pl.num] = pl.name; });
    const cnt = {};
    (d.matches || [])
      .filter((m) => m.played && String(m.iso || '').startsWith('2026')
        && (!cut || String(m.iso || '') <= cut))
      .forEach((m) => {
        const per = {};
        (((m.detail || {}).goals) || []).forEach((g) => {
          if (g.num != null && !g.og) per[g.num] = (per[g.num] || 0) + 1;
        });
        Object.entries(per).filter(([, n]) => n >= 3)
          .forEach(([k]) => { cnt[k] = (cnt[k] || 0) + 1; });
      });
    const rows = Object.entries(cnt)
      .map(([k, n]) => ({ k: nm[k] || `No. ${k}`, n, c: 'f' }))
      .sort((x, y) => y.n - x.n || (x.k < y.k ? -1 : 1));
    if (!rows.length) return '';
    const total = rows.reduce((t, r) => t + r.n, 0);
    return tally(rows, {
      heading: 'Hat-tricks in 2026',
      note: `${total} in the year, by ${rows.length} players. `
        + `${rows[0].k} struck ${rows[0].n} of them. Three came on one afternoon.`,
    });
  },

  /* ---- Andrew Allen, Player of the Year 2026 ------------------------------ */

  'andy-positions': (d, cut) => {
    const cnt = {};
    compOf(d, '2026', cut).forEach((m) => {
      const s = ((m.detail || {}).starters || []).find((x) => x.num === ANDY);
      if (s) (s.positions || []).forEach((p) => { cnt[p] = (cnt[p] || 0) + 1; });
    });
    const marks = Object.entries(cnt)
      .filter(([c]) => POSITION_XY[c])
      /* The site's own y runs from the goalkeeper at 92 to a striker at 14,
         so a higher number is DEEPER - and SVG y already grows downward.
         Taking it straight is what draws the side attacking upwards. The
         first version flipped it and put the left back above the midfield,
         which reads perfectly and is the wrong team. */
      .map(([c, n]) => ({ x: POSITION_XY[c][0], y: POSITION_XY[c][1], n, name: positionName(c) }))
      .sort((a, b) => b.n - a.n);
    return pitchChart(marks, {
      heading: 'Where he started, and how often',
      note: 'Drawn on the coordinates a team sheet diagram uses, so the picture '
        + 'and the record cannot disagree. Attacking upwards.',
    });
  },

  'andy-2026': (d, cut) => {
    const list = compOf(d, '2026', cut);
    const inIt = list.filter((m) => onSheet(m, ANDY)).length;
    return strip(list.map((m) => {
      const t = didIn(m, ANDY);
      const was = onSheet(m, ANDY);
      return {
        in: was,
        out: String(m.outcome || 'd').toLowerCase(),
        g: was ? t.g : 0,
        a: was ? t.a : 0,
        title: `${fmtDate(m.iso)} · ${m.isWalkover ? 'awarded' : m.ourScoreline} v ${m.opponent}`
          + (was ? `${t.g ? `, ${t.g} goal${t.g > 1 ? 's' : ''}` : ''}`
            + `${t.a ? `, ${t.a} assist${t.a > 1 ? 's' : ''}` : ''}` : ', not in the squad'),
      };
    }), {
      heading: `Every competitive match of 2026, and the ${inIt} he was in`,
      keys: [{ c: 'g', t: 'A goal' }, { c: 'as', t: 'An assist' }, { c: 'o', t: 'Not in the squad' }],
      note: 'One cell per match, in order. A faded cell is a match he missed; '
        + 'the marks above a cell are what he did in it.',
    });
  },

  'andy-pens': (d, cut) => {
    const list = compOf(d, '2026', cut);
    let his = 0; let miss = 0; let club = 0;
    list.forEach((m) => {
      const sh = m.detail || {};
      (sh.goals || []).forEach((g) => {
        if (!(g.penalty || g.type === 'pen')) return;
        club += 1;
        if (g.num === ANDY) his += 1;
      });
      (sh.penaltiesMissed || []).forEach((p) => {
        if ((p && p.num !== undefined ? p.num : p) === ANDY) miss += 1;
      });
    });
    return tally([
      { k: 'He scored', n: his, c: 'f' },
      { k: 'He missed', n: miss, c: 'o' },
      { k: 'The rest of the club scored', n: Math.max(0, club - his), c: 'd' },
    ], {
      heading: 'The club gives him the penalties',
      note: `${his} of the ${club} penalties Sue\u2019s Angels scored in 2026 were his, `
        + 'and one more was saved. Nobody else has taken more than two.',
    });
  },

  'andy-halves': (d, cut) => {
    const list = compOf(d, '2026', cut);
    const half = (f) => list.filter(f).reduce((s, m) => {
      const t = didIn(m, ANDY);
      return { g: s.g + t.g, a: s.a + t.a };
    }, { g: 0, a: 0 });
    const h1 = half((m) => m.iso < '2026-07-01');
    const h2 = half((m) => m.iso >= '2026-07-01');
    return split([
      { k: 'January to June', l: h1.g, r: h1.a },
      { k: 'July to December', l: h2.g, r: h2.a },
    ], {
      heading: 'Scorer in the spring, creator in the autumn',
      left: 'Goals',
      right: 'Assists',
      note: 'The same man and the same season. What the side asked of him '
        + 'changed when it went up a division.',
    });
  },
  'jan-to-march': (d, cut) => columns(weeks(d, '2026-01-11', '2026-03-29', cut), {
    heading: 'Every Sunday, 11 January to 29 March',
    note: 'Goals scored above the line, conceded below. The empty column is '
      + '15 February, the one free Sunday of the run. A walkover carries no '
      + 'goals either way.',
    weekly: true,
  }),

  'league-ten-run': (d, cut, badge) => pips(
    leagueOf(d, 'League Ten', cut).map(pipOf).map((r) => ({ ...r, badge: badge(r.club) })), {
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
      note: 'Five of the six away from home. The only one at The Reeves was '
        + 'the last of them.',
    },
  ),

  /* THE SQUAD THAT WENT UP, counted off the team sheets of the two
     divisions rather than off a roster: who actually played is the
     question, and a man registered and never used did not go anywhere. */
  'squad-into-league-eight': (d, cut) => {
    const men = (ms) => {
      const set = new Set();
      ms.forEach((m) => {
        const sh = m.detail || {};
        (sh.starters || []).forEach((x) => set.add(x.num));
        (sh.bench || []).forEach((x) => { if (x.on) set.add(x.num); });
      });
      return set;
    };
    const comp = (d.matches || []).filter((m) => m.played && !isFriendly(m)
      && (!cut || String(m.iso || '') <= cut));
    const ten = men(comp.filter((m) => /League Ten/.test(m.competition || '')));
    const eight = men(comp.filter((m) => /League Eight/.test(m.competition || '')));
    if (!eight.size) return '';
    const both = [...eight].filter((n) => ten.has(n)).length;
    const fresh = eight.size - both;
    const groups = [
      { k: 'Played in League Ten as well', n: both, c: 'f' },
      { k: 'New to the club in League Eight', n: fresh, c: 'o' },
    ].filter((g) => g.n > 0);
    return tally(groups, {
      heading: 'The squad that went up two divisions',
      note: `${eight.size} men have played a League Eight match. One pip is `
        + 'one man.',
    });
  },

  /* THE RUN SINCE THE LAST DEFEAT, anchored on the record rather than on a
     date somebody typed: find the most recent loss and take everything
     after it. Type the date in and the chart is wrong the week they lose. */
  'unbeaten-since': (d, cut, badge) => {
    const all = (d.matches || []).filter((m) => m.played && !isFriendly(m)
      && (!cut || String(m.iso || '') <= cut))
      .sort((a, b) => (a.iso < b.iso ? -1 : 1));
    let from = -1;
    all.forEach((m, i) => { if (m.outcome === 'L') from = i; });
    const run = all.slice(from + 1);
    if (run.length < 2) return '';
    const beaten = from >= 0 ? all[from] : null;
    return pips(run.map(pipOf).map((r) => ({ ...r, badge: badge(r.club) })), {
      heading: `${cap(numWord(run.length))} competitive matches without defeat`,
      note: beaten
        ? `Every match since ${fmtDate(beaten.iso)}, when ${beaten.opponent} `
          + `won ${beaten.scoreline}. A filled pip is a win, an outlined one a draw.`
        : 'A filled pip is a win, an outlined one a draw.',
    });
  },

  /* THE RUN THAT CLOSED THE YEAR, with the crests on. The column chart
     beside it carries the goals; this carries who they were against, and
     the awarded match draws as the one cell with no scoreline. */
  'nov-dec-run': (d, cut, badge) => pips(
    played(d, '2026-11-01', '2026-12-31', cut)
      .sort((x, y) => (x.iso < y.iso ? -1 : 1))
      .map(pipOf)
      .map((r) => ({ ...r, badge: badge(r.club) })), {
      heading: 'November and December, match by match',
      note: 'Seven played and seven won. The cell with no score is the match '
        + 'at The Reeves that Brockwell Violets could not field a team for.',
    },
  ),

  /* Who scored and who made them over the closing run. Same shape as the
     September piece's, for the same reason: a scorer list alone says the
     forwards did it on their own. */
  'nov-dec-returns': (d, cut) => {
    const ms = played(d, '2026-11-01', '2026-12-31', cut);
    const g = {}; const a2 = {};
    ms.forEach((m) => ((m.detail || {}).goals || []).forEach((x) => {
      if (!x.og && x.num != null) g[x.num] = (g[x.num] || 0) + 1;
      if (x.assist && x.assist.num != null) a2[x.assist.num] = (a2[x.assist.num] || 0) + 1;
    }));
    const name = {}; (d.players || []).forEach((pl) => { name[pl.num] = pl.name; });
    const rows = [...new Set([...Object.keys(g), ...Object.keys(a2)])]
      .map((n) => ({ k: name[n] || `No. ${n}`, l: g[n] || 0, r: a2[n] || 0 }))
      .filter((r) => r.l + r.r >= 3)
      .sort((x, y) => (y.l + y.r) - (x.l + x.r) || y.l - x.l);
    return split(rows, {
      heading: 'Goals and assists, November and December',
      left: 'Goals',
      right: 'Assists',
      note: 'Everyone with three or more between the two columns, across the '
        + 'thirty goals of the closing run.',
    });
  },

  'september-october': (d, cut) => columns(
    played(d, '2026-09-01', '2026-10-31', cut).map(rowOf), {
      heading: 'Six played, five won',
      note: 'Four league matches in September and two cup ties in October. '
        + 'The club did not play a league fixture in October at all.',
    },
  ),

  /* WHO MADE THEM, NOT ONLY WHO SCORED THEM. Part five's whole subject is a
     squad arriving in a new division, and a scorer list alone says one man
     did it. Dean Knight laid on six across the six matches and scored none
     of them, which no other chart on the piece can show: a split is the one
     shape where a man with nothing down one side still has a row. */
  'sept-oct-returns': (d, cut) => {
    const ms = played(d, '2026-09-01', '2026-10-31', cut);
    const g = {}; const a = {};
    ms.forEach((m) => ((m.detail || {}).goals || []).forEach((x) => {
      if (!x.og && x.num != null) g[x.num] = (g[x.num] || 0) + 1;
      if (x.assist && x.assist.num != null) a[x.assist.num] = (a[x.assist.num] || 0) + 1;
    }));
    const name = {}; (d.players || []).forEach((pl) => { name[pl.num] = pl.name; });
    const rows = [...new Set([...Object.keys(g), ...Object.keys(a)])]
      .map((n) => ({ k: name[n] || `No. ${n}`, l: g[n] || 0, r: a[n] || 0 }))
      .filter((r) => r.l + r.r >= 2)
      .sort((x, y) => (y.l + y.r) - (x.l + x.r) || y.l - x.l);
    return split(rows, {
      heading: 'Goals and assists, September and October',
      left: 'Goals',
      right: 'Assists',
      note: 'Everyone with two or more between the two columns. One goal in '
        + 'the 7-1 against Barnes Stormers is on nobody\u2019s record, so it '
        + 'is in the scoreline and in neither column here.',
    });
  },

  /* NINE MEN PLAYING THEIR FIRST COMPETITIVE MATCH IN FOUR WEEKS. Counted
     per person off each player's own match list rather than off the shirt
     numbers on a team sheet, because a number gets handed on and counting
     slots credits a debut to the wrong man. A tally rather than a bar: nine
     is small enough to draw one at a time, and the reader can see that the
     opening day carried as many as the other three put together. */
  'sept-debuts': (d, cut) => {
    const iso = {}; const opp = {};
    (d.matches || []).forEach((m) => { iso[m.id] = m.iso; opp[m.id] = m.opponent; });
    const first = {};
    (d.players || []).forEach((pl) => {
      const ms = (pl.matches || []).filter((x) => iso[x.id])
        .sort((x, y) => (iso[x.id] < iso[y.id] ? -1 : 1));
      if (ms.length) first[pl.num] = ms[0].id;
    });
    const want = played(d, '2026-09-01', '2026-09-30', cut)
      .filter((m) => !/friendly/i.test(String(m.competition || '')));
    /* SURNAME ORDER, off the record's own `last`, never by splitting the
       name on a space. Sorted on the full string it sorts by FIRST name,
       which still looks sorted and is the fault the squad screen already
       had: Ade, Leon, Liam, Robert reads as an order and is not the one
       this site uses anywhere else. */
    const who4 = {}; (d.players || []).forEach((pl) => {
      who4[pl.num] = { name: pl.name, key: `${pl.last || pl.name} ${pl.first || ''}` };
    });
    const groups = want.map((m) => {
      const who = Object.keys(first).filter((num) => first[num] === m.id)
        .map((num) => who4[num]).filter(Boolean)
        .sort((x, y) => x.key.localeCompare(y.key))
        .map((x) => x.name);
      return {
        /* The date alone as the label. Shortening a club name here would mean
           deciding that "Junction Elite FC Sunday 3rd Team" is "Junction
           Elite", which is a judgement about somebody else's name; the pips
           chart above carries the crests and the opponents in full. */
        k: fmtDate(m.iso).replace(/ \d{4}$/, ''),
        n: who.length,
        names: who,
        c: 'f',
      };
    }).filter((x) => x.n);
    if (!groups.length) return '';
    return tally(groups, {
      heading: 'First competitive appearances, September',
      unit: 'debuts',
      note: 'A squad two divisions higher than the one it won, with nine men '
        + 'in it who had never played a competitive match for the club.',
    });
  },

  /* THE SIX WITH THEIR CRESTS ON. The column chart beside it carries the
     goals; this carries who they were against and the shape of the run,
     which is the half a reader asks for first. */
  'sept-oct-run': (d, cut, badge) => pips(
    played(d, '2026-09-01', '2026-10-31', cut)
      .map(pipOf)
      .map((r) => ({ ...r, badge: badge(r.club) })), {
      heading: 'September and October, match by match',
      note: 'Four League Eight matches and two cup ties. The draw is the '
        + 'goalless tie at Juizo, lost on penalties.',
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

  /* 2026 RAN ACROSS TWO DIVISIONS, which is the whole subject of the piece
     this draws for. Deliberately not `every-league-match`: that one is the
     club's entire league record and would drag 2025 in with it. */
  'two-divisions-2026': (d, cut, badge) => pips(
    [...leagueOf(d, 'League Ten', cut), ...leagueOf(d, 'League Eight', cut)]
      .filter((m) => String(m.iso).startsWith('2026'))
      .sort((a, b) => (a.iso < b.iso ? -1 : 1))
      .map(pipOf)
      .map((r) => ({ ...r, badge: badge(r.club) })), {
      heading: 'Every league match of 2026, across both divisions',
      note: 'League Ten to the end of May, League Eight from September. A '
        + 'filled pip is a win. There are no others.',
    }),

  /* WHO WON WHAT IN 2026. The year an award belongs to is `yearOfAward`,
     shared with the year in review rather than decided again here.

     A Player of the Month carries a month and a season and no date, so its
     year is read off the two: August to December falls in the season's
     first year, January to July in its second. */
  'honours-2026': (d, cut, badge, year = '2026') => {
    const nm = {};
    (d.players || []).forEach((p) => { nm[p.num] = p.name; });
    const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
      'August', 'September', 'October', 'November', 'December'];
    const potmYear = (r) => {
      const i = MON.indexOf(String(r.month));
      const ends = Number(yearOfAward({ season: r.season }));
      return String(i >= 7 ? ends - 1 : ends);
    };
    const won = {};
    (d.recognition || []).forEach((r) => {
      let y = null;
      if (r.type === 'season_award' || r.type === 'trophy') y = yearOfAward(r);
      else if (r.type === 'potm') y = potmYear(r);
      if (y !== year) return;
      if (cut && r.awardedOn && String(r.awardedOn) > cut) return;
      const who = nm[r.playerId];
      if (who) won[who] = (won[who] || 0) + 1;
    });
    const rows = Object.entries(won)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([k, n]) => ({ k, n, c: 'f' }));
    return tally(rows, {
      heading: `Honours handed out in ${year}`,
      note: 'Seven end of season awards, the Players of the Month, and the '
        + 'calendar-year Player of the Year. One pip is one honour.',
    });
  },

  /* THE 2026 MEETINGS ONLY. An earlier version drew all five, which
     reached back to a League Ten home match in October 2025 and a cup tie
     that December. Both are real and neither belongs here: this article is
     the summer and the division above it, and a chart that wanders outside
     its own piece is answering a question nobody asked.

     Columns rather than pips, because the scorelines are the point and
     three pips reading W say less than three pairs of bars. */
  'brockwell-every-time': (d, cut) => columns(
    (d.matches || [])
      .filter((m) => m.played && /Brockwell/.test(m.opponent || '')
        && String(m.iso || '').startsWith('2026')
        && (!cut || String(m.iso || '') <= cut))
      .sort((a, b) => (a.iso < b.iso ? -1 : 1))
      .map(rowOf), {
      heading: 'Brockwell Violets in 2026',
      note: 'One in League Ten, two in League Eight. The awarded match '
        + "carries no goals either way, which is the league's own arithmetic.",
    }),

  /* THE WHOLE BACK LINE, not only the men who arrived in the summer. An
     earlier version drew the three new ones alone and it told half the
     story: Jim El Bayati retired in June, came back in September, and has
     been there for every clean sheet since. A chart that filters him out
     because he is not new cannot say that.

     Walkovers are out of both columns, because nobody turned up to keep a
     clean sheet in one. */
  'new-defenders-l8': (d, cut) => {
    const l8 = leagueOf(d, 'League Eight', cut).filter((m) => !m.isWalkover);
    const onFor = (num) => l8.filter((m) => {
      const t = m.detail || {};
      return (t.starters || []).some((x) => x.num === num)
        || (t.bench || []).some((x) => x.on && x.num === num);
    });
    const rows = (d.players || [])
      .filter((pl) => /back|defender/i.test(pl.position || ''))
      .map((pl) => {
        const on = onFor(pl.num);
        return { k: pl.name, l: on.length, r: on.filter((m) => (m.theirGoals || 0) === 0).length };
      })
      .filter((r) => r.l > 0)
      .sort((a, b) => b.l - a.l || b.r - a.r || a.k.localeCompare(b.k));
    return split(rows, {
      heading: 'The back line, in League Eight',
      left: 'Matches played',
      right: 'Clean sheets',
      note: 'Every defender with minutes in the division. Walkovers are left '
        + 'out of both columns, because nobody turned up to keep a clean '
        + 'sheet in one.',
    });
  },

  /* THE YEAR'S LEADERS, both columns at once. A scorer chart alone makes a
     season look like two forwards: Dean Knight laid on nineteen and scored
     none of them, and he is the top creator of the year. Counted off the
     flat `assists` list rather than off each goal, because that list is the
     reconciled one and carries the orphans an assist-on-the-goal misses. */
  'year-returns': (d, cut) => {
    const ms = played(d, '2026-01-01', '2026-12-31', cut)
      .filter((m) => !/friendly/i.test(String(m.competition || '')));
    const g = {}; const a2 = {};
    ms.forEach((m) => {
      ((m.detail || {}).goals || []).forEach((x) => {
        if (!x.og && x.num != null) g[x.num] = (g[x.num] || 0) + 1;
      });
      ((m.detail || {}).assists || []).forEach((x) => {
        if (x && x.num != null) a2[x.num] = (a2[x.num] || 0) + 1;
      });
    });
    const name = {}; (d.players || []).forEach((pl) => { name[pl.num] = pl.name; });
    const rows = [...new Set([...Object.keys(g), ...Object.keys(a2)])]
      .map((n) => ({ k: name[n] || `No. ${n}`, l: g[n] || 0, r: a2[n] || 0 }))
      .sort((x, y) => (y.l + y.r) - (x.l + x.r) || y.l - x.l)
      .slice(0, 8);
    return split(rows, {
      heading: 'Goals and assists in 2026',
      left: 'Goals',
      right: 'Assists',
      note: 'The eight men with most between the two columns, across the '
        + 'thirty-three competitive matches of the year.',
    });
  },

  /* A CLEAN SHEET IS CREDITED TO THE BACK LINE THE CLUB NAMES, not to the
     goalkeeper alone, which is why an outfielder can carry a large figure.
     Read off the club's own answer on each match rather than worked out a
     second way. */
  'year-clean-sheets': (d, cut) => {
    const ms = played(d, '2026-01-01', '2026-12-31', cut)
      .filter((m) => !/friendly/i.test(String(m.competition || '')));
    const cs = {};
    ms.forEach((m) => {
      const cr = [...(((m.detail || {}).cleanSheets) || []),
        ...(((m.detail || {}).cleanSheetContributors) || [])];
      cr.forEach((x) => {
        const n = (x && x.num != null) ? x.num : x;
        if (n != null) cs[n] = (cs[n] || 0) + 1;
      });
    });
    const name = {}; (d.players || []).forEach((pl) => { name[pl.num] = pl.name; });
    const rows = Object.entries(cs)
      .map(([n, v]) => ({ k: name[n] || `No. ${n}`, v, n: v }))
      .sort((x, y) => y.v - x.v)
      .slice(0, 6);
    if (!rows.length) return '';
    return bars(rows, {
      heading: 'Clean sheets credited in 2026',
      note: 'Fifteen of the thirty-one contested matches were shut out. A '
        + 'clean sheet is credited to the whole back line the club names, '
        + 'not to the goalkeeper on his own.',
    });
  },

  'every-league-match': (d, cut) => pips(
    [...leagueOf(d, 'League Ten', cut), ...leagueOf(d, 'League Eight', cut)].map(pipOf), {
      heading: 'Every league match the club has ever played',
      note: 'Two divisions, and not a point dropped in any of them.',
    },
  ),
};

export const CHART_NAMES = Object.keys(CHARTS);

export function articleChart(name, d, on, badgeFn) {
  const fn = CHARTS[String(name || '').trim()];
  if (!fn || !d) return '';
  const badge = typeof badgeFn === 'function' ? badgeFn : () => null;
  try { return fn(d, (on || '').slice(0, 10), badge) || ''; } catch { return ''; }
}
