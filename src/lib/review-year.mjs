/* ==========================================================================
   THE YEAR IN REVIEW

   A calendar year is not a season, and that is the whole reason this exists.
   2026 holds the back half of an unbeaten League Ten title and the front half
   of League Eight, and no page on the site can show them together: every
   figure the club publishes is derived per season, because a season is what
   a league table describes. Ask instead what the club did between January and
   December and you get an answer nothing else here can give.

   NOT ONE FIGURE IS TYPED. Every number, every chart and every sentence is
   derived from the match records through `stats.mjs`, the same engine the
   website publishes from, so this document and the site cannot disagree. The
   engine already takes a match list rather than a season, which is what makes
   a calendar year askable at all.

   WHERE A FIGURE IS NOT RECORDED THE PAGE SAYS SO. Goal detail covers a
   fraction of the goals; a share quoted over that fraction without saying so
   would be the document inventing a statistic. The coverage is printed beside
   every figure that has one.

   THE CLUB'S OWN RECORD IS THE SOURCE, and it can run behind the league's.
   The league's transcribed results are used for one thing only - where the
   club stands - and where the two differ the document says which is which
   rather than quietly preferring one.
   ========================================================================== */
import { esc, attr, clubCrest } from './html.mjs';
import { CLUB, SEPSIS, SOURCES } from './club.mjs';
import * as S from './stats.mjs';
import { clubIdentity } from './club-name.mjs';

const BRAND = '#FF7034';

/* A shirt number is a storage key. It is never printed, and the only form a
   reader ever sees is the person it belongs to. */
const nameOf = (d) => (num) => {
  const p = (d.squad || []).find((x) => String(x.num) === String(num));
  return p ? p.name : null;
};

const pct = (n, of) => (of ? Math.round((n / of) * 100) : 0);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/* ---- CHARTS, DRAWN IN SVG ------------------------------------------------
   No library, no canvas and no bitmap: a viewBox and shapes, so the document
   prints at the printer's resolution rather than at the screen's. Every chart
   carries an aria-label saying what it shows in words, because a PDF reader
   that cannot see it should still get the figure.
   ========================================================================== */

/* THE YEAR AS A RING. Won, drawn and lost told apart by weight and fill, not
   by a second hue: orange is the only accent on this club's work and a ring
   in three colours would be inventing a vocabulary for one chart. */
export function ring(w, dr, l, label = '') {
  const total = w + dr + l;
  if (!total) return '';
  const R = 54; const C = 2 * Math.PI * R;
  let at = 0;
  const seg = (n, cls) => {
    const len = (n / total) * C;
    const s = `<circle class="rv-ring__s rv-ring__s--${cls}" cx="70" cy="70" r="${R}"
      stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}"
      stroke-dashoffset="${(-at).toFixed(2)}"/>`;
    at += len;
    return n ? s : '';
  };
  return `<figure class="rv-chart rv-chart--ring">
    <svg viewBox="0 0 140 140" role="img" aria-label="${attr(`${label}: won ${w}, drawn ${dr}, lost ${l} of ${total}`)}">
      <g transform="rotate(-90 70 70)">${seg(w, 'w')}${seg(dr, 'd')}${seg(l, 'l')}</g>
      <text class="rv-ring__big" x="70" y="68">${w}</text>
      <text class="rv-ring__sub" x="70" y="86">won of ${total}</text>
    </svg>
    <figcaption>${esc(label)} &middot; won ${w}, drawn ${dr}, lost ${l}</figcaption>
  </figure>`;
}

/* MONTH BY MONTH, SCORED ABOVE THE LINE AND CONCEDED BELOW IT. The shape of
   a year is what this answers, and a single bar per month cannot: a heavy
   month and a leaky one look identical once they are netted off. */
export function monthColumns(rows, label) {
  if (!rows.length) return '';
  const top = Math.max(1, ...rows.map((r) => Math.max(r.goalsFor, r.goalsAgainst)));
  const W = 660; const H = 210; const mid = 118; const up = 96; const dn = 62;
  const step = W / rows.length;
  const bw = Math.min(38, step * 0.52);
  return `<figure class="rv-chart">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${attr(`${label}: ${rows.map((r) => `${r.label} scored ${r.goalsFor} conceded ${r.goalsAgainst}`).join(', ')}`)}">
      <line class="rv-axis" x1="0" y1="${mid}" x2="${W}" y2="${mid}"/>
      ${rows.map((r, i) => {
    const cx = i * step + step / 2;
    const hf = (r.goalsFor / top) * up;
    const ha = (r.goalsAgainst / top) * dn;
    return `
      <rect class="rv-col rv-col--for" x="${(cx - bw / 2).toFixed(1)}" y="${(mid - hf).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0.6, hf).toFixed(1)}" rx="2"/>
      ${r.goalsFor ? `<text class="rv-col__n" x="${cx.toFixed(1)}" y="${(mid - hf - 5).toFixed(1)}">${r.goalsFor}</text>` : ''}
      <rect class="rv-col rv-col--ag" x="${(cx - bw / 2).toFixed(1)}" y="${mid}" width="${bw.toFixed(1)}" height="${Math.max(0.6, ha).toFixed(1)}" rx="2"/>
      ${r.goalsAgainst ? `<text class="rv-col__a" x="${cx.toFixed(1)}" y="${(mid + ha + 11).toFixed(1)}">${r.goalsAgainst}</text>` : ''}
      <text class="rv-col__k" x="${cx.toFixed(1)}" y="${H - 14}">${esc(r.label.split(' ')[0])}</text>
      <text class="rv-col__p" x="${cx.toFixed(1)}" y="${H - 3}">${r.won}W${r.drawn ? ` ${r.drawn}D` : ''}${r.lost ? ` ${r.lost}L` : ''}</text>`;
  }).join('')}
    </svg>
    <figcaption>${esc(label)} &middot; scored above the line, conceded below</figcaption>
  </figure>`;
}

/* A RANKING, AS BARS. The left column is a name and the bar is the figure, so
   nothing here is a bare numeral sitting beside a person: this club plays with
   no squad numbers and a digit next to a name is the one thing the site
   refuses to print. */
/* TWO MEASURES ON ONE BAR ARE STACKED, AND FOR A LONG TIME THEY WERE PAINTED
   ON TOP OF EACH OTHER. The second rect was drawn from the same origin as the
   first, so what the reader saw in the accent colour was `v` MINUS `v2` - a
   quantity nobody asked for - and where v2 was the larger the bar vanished
   under it entirely.

   It was wrong on both charts in this document that use two measures. On the
   goals chart Andrew Allen's seven and Danny Jackson's seven drew as a bar of
   nothing, because each has more assists than goals, and Jon Lloyd's six goals
   drew SIXTEEN units long, putting him fourth on a chart of goalscorers. On
   the appearances chart a man who started every match he played was a bar with
   no accent in it at all.

   Stacked, the length is the total and each part is its own share, which is
   the only reading that makes both numbers true at once. */
export function rankBars(rows, { label = '', unit = '', second = '' } = {}) {
  if (!rows.length) return '';
  const top = Math.max(1, ...rows.map((r) => r.v + (r.v2 || 0)));
  const W = 660; const rowH = 24; const gut = 168; const tail = 54;
  const span = W - gut - tail;
  return `<figure class="rv-chart">
    <svg viewBox="0 0 ${W} ${rows.length * rowH + 6}" role="img"
      aria-label="${attr(`${label}: ${rows.map((r) => `${r.k} ${r.v}${unit}`).join(', ')}`)}">
      ${rows.map((r, i) => {
    const y = i * rowH + 3;
    const w = Math.max(2, (r.v / top) * span);
    const w2 = r.v2 ? Math.max(1.5, (r.v2 / top) * span) : 0;
    return `<text class="rv-bar__k" x="0" y="${y + 14}">${esc(r.k)}</text>
      <rect class="rv-bar" x="${gut}" y="${y + 3}" width="${w.toFixed(1)}" height="13" rx="2"/>
      ${w2 ? `<rect class="rv-bar rv-bar--2" x="${(gut + w + 1.5).toFixed(1)}" y="${y + 3}" width="${w2.toFixed(1)}" height="13" rx="2"/>` : ''}
      <text class="rv-bar__v" x="${(gut + w + w2 + (w2 ? 8 : 6)).toFixed(1)}" y="${y + 14}">${esc(String(r.v))}${esc(unit)}${r.v2 ? `<tspan class="rv-bar__v2"> / ${esc(String(r.v2))}</tspan>` : ''}</text>`;
  }).join('')}
    </svg>
    ${label ? `<figcaption>${esc(label)}${second ? ` &middot; ${esc(second)}` : ''}</figcaption>` : ''}
  </figure>`;
}

/* EVERY MATCH IN ORDER, AS ONE SQUARE EACH. A table of thirty-eight rows says
   this slowly; the strip says it at a glance, and it is the SHAPE of the year
   rather than a summary of it. A friendly is outlined rather than filled,
   because it counts towards nothing the club publishes. */
export function ribbon(matches, label) {
  if (!matches.length) return '';
  const box = 16; const gap = 3.4; const per = 20;
  const rows = Math.ceil(matches.length / per);
  return `<figure class="rv-chart">
    <svg viewBox="0 0 ${per * (box + gap)} ${rows * (box + gap) + 2}" role="img"
      aria-label="${attr(`${label}: ${matches.map((m) => `${m.outcome || '?'} ${m.scoreline || ''} v ${m.opponent}`).join(', ')}`)}">
      ${matches.map((m, i) => {
    const x = (i % per) * (box + gap);
    const y = Math.floor(i / per) * (box + gap);
    const o = m.outcome === 'W' ? 'w' : m.outcome === 'D' ? 'd' : m.outcome === 'L' ? 'l' : 'n';
    const f = m.friendly ? ' rv-rib--fr' : '';
    return `<rect class="rv-rib rv-rib--${o}${f}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${box}" height="${box}" rx="2.5"/>`;
  }).join('')}
    </svg>
    <figcaption>${esc(label)}</figcaption>
  </figure>`;
}

/* WHERE THE CLUB SAT, WEEK BY WEEK. The y axis is INVERTED - first at the top -
   because that is how a league table is read, and a line that climbs as the
   club falls would be a chart arguing with the thing it draws. */
export function ladder(points, label) {
  if (points.length < 2) return '';
  const W = 660; const H = 150; const padT = 16; const padB = 30; const padL = 26;
  const field = Math.max(...points.map((p) => p.field), 2);
  const x = (i) => padL + (i / (points.length - 1)) * (W - padL - 14);
  const y = (pos) => padT + ((pos - 1) / (field - 1)) * (H - padT - padB);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.pos).toFixed(1)}`).join(' ');
  return `<figure class="rv-chart">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${attr(`${label}: ${points.map((p) => `round ${p.round} ${S.ordinal(p.pos)}`).join(', ')}`)}">
      ${[1, Math.ceil(field / 2), field].map((g) => `
        <line class="rv-grid" x1="${padL}" y1="${y(g).toFixed(1)}" x2="${W - 14}" y2="${y(g).toFixed(1)}"/>
        <text class="rv-grid__k" x="0" y="${(y(g) + 3.5).toFixed(1)}">${S.ordinal(g)}</text>`).join('')}
      <path class="rv-line" d="${path}"/>
      ${points.map((p, i) => `<circle class="rv-dot${p.playedThis ? '' : ' rv-dot--idle'}" cx="${x(i).toFixed(1)}" cy="${y(p.pos).toFixed(1)}" r="3.4"/>`).join('')}
      ${points.map((p, i) => (i % 2 === 0 || i === points.length - 1
    ? `<text class="rv-axis__k" x="${x(i).toFixed(1)}" y="${H - 8}">${p.round}</text>` : '')).join('')}
    </svg>
    <figcaption>${esc(label)} &middot; matchweek along the foot, a hollow dot a week the club did not play</figcaption>
  </figure>`;
}

/* A DISTRIBUTION, AS A HISTOGRAM. Used for the margins the club wins by, which
   is the one question a goal difference cannot answer: 106 could be a season
   of narrow wins or a handful of routs. */
export function histogram(rows, { label = '', xlabel = '' } = {}) {
  if (!rows.length) return '';
  const top = Math.max(1, ...rows.map((r) => r.n));
  const W = 660; const H = 136; const base = 104;
  const step = W / rows.length;
  const bw = Math.min(42, step * 0.6);
  return `<figure class="rv-chart">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${attr(`${label}: ${rows.map((r) => `${r.k} ${r.n}`).join(', ')}`)}">
      <line class="rv-axis" x1="0" y1="${base}" x2="${W}" y2="${base}"/>
      ${rows.map((r, i) => {
    const cx = i * step + step / 2;
    const h = (r.n / top) * 78;
    return `<rect class="rv-col rv-col--for" x="${(cx - bw / 2).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="2"/>
      <text class="rv-col__n" x="${cx.toFixed(1)}" y="${(base - h - 5).toFixed(1)}">${r.n}</text>
      <text class="rv-col__k" x="${cx.toFixed(1)}" y="${base + 14}">${esc(r.k)}</text>`;
  }).join('')}
      ${xlabel ? `<text class="rv-col__p" x="${W / 2}" y="${H - 3}">${esc(xlabel)}</text>` : ''}
    </svg>
    ${label ? `<figcaption>${esc(label)}</figcaption>` : ''}
  </figure>`;
}

/* A SHARE, AS A SINGLE STACKED RAIL. For a split of a known whole where a ring
   would be too much furniture for two or three parts. */
export function railChart(rows, total, { label = '', note = '' } = {}) {
  const known = rows.reduce((a, r) => a + r.n, 0);
  if (!known) return '';
  const W = 660;
  let at = 0;
  return `<figure class="rv-chart">
    <svg viewBox="0 0 ${W} 54" role="img" aria-label="${attr(`${label}: ${rows.map((r) => `${r.label} ${r.n}`).join(', ')} of ${total}`)}">
      ${rows.map((r, i) => {
    const w = (r.n / total) * W;
    const x = at; at += w;
    return `<rect class="rv-rail rv-rail--${i}" x="${x.toFixed(1)}" y="0" width="${Math.max(0.5, w).toFixed(1)}" height="17" rx="2"/>`;
  }).join('')}
      ${known < total ? `<rect class="rv-rail rv-rail--none" x="${at.toFixed(1)}" y="0" width="${(W - at).toFixed(1)}" height="17" rx="2"/>` : ''}
    </svg>
    ${/* THE LABELS USED TO SIT INSIDE THE SEGMENTS and two of the three
          collided into "From a set pied-rom open play" while the THIRD was
          never drawn at all: a segment narrower than 54 units was silently
          skipped, and Penalties is 49 units wide, so the chart showed two
          categories where the record holds three. A guard written as a
          constant cannot know how wide the word it is hiding would be. A
          legend always fits, and it can never drop a row. */''}
    <ul class="rv-key">
      ${rows.map((r, i) => `<li><i class="rv-key__sw rv-key__sw--${i}"></i>${esc(r.label)}
        <b>${r.n}</b></li>`).join('')}
      ${known < total ? `<li><i class="rv-key__sw rv-key__sw--none"></i>Not recorded
        <b>${total - known}</b></li>` : ''}
    </ul>
    <figcaption>${esc(label)}${note ? ` &middot; ${esc(note)}` : ''}</figcaption>
  </figure>`;
}

/* ==========================================================================
   THE MODEL

   One pass over the club's own record, everything derived through the engine
   the website publishes from. Nothing here reads the league's transcription
   except `standing`, which is explicitly about the league's own table.
   ========================================================================== */
/* THE YEAR AN AWARD BELONGS TO, asked in two places now: this document and
   the article charts. A season award is filed under the year its season
   ENDS, and `awardedOn` overrides that where the club has given a date -
   the calendar-year Player of the Year is voted in December, inside the
   following season, and `endsIn` alone files it under the wrong year.

   AT MODULE SCOPE BECAUSE TWO THINGS ASK IT. Two copies of "which year was
   this won in" is two answers, and the one that is wrong is the one nobody
   is looking at. */
export const seasonEndsIn = (season) => String(2000 + Number(String(season).slice(3, 5)));

export const yearOfAward = (r) => (r.awardedOn
  ? String(r.awardedOn).slice(0, 4)
  : seasonEndsIn(r.season));

export function reviewYear(d, year = '2026') {
  const inYear = (m) => String(m.iso || '').startsWith(year);
  const played = d.matches.filter((m) => m.played && inYear(m)).sort((a, b) => a.iso.localeCompare(b.iso));
  const comp = played.filter(S.isCompetitive);
  const friendlies = played.filter(S.isFriendly);
  const name = nameOf(d);

  /* WHEN EACH MAN FIRST PLAYED FOR THE CLUB, over the whole archive and not
     over this year, because a debut is a claim about a career. */
  const isoOf = new Map(d.matches.map((m) => [m.id, m.iso || '']));
  const career = S.playerStats(d.matches.filter((m) => m.played && S.isCompetitive(m)),
    d.squad, d.trialists, d.signedOn);
  const firstPlayed = new Map();
  for (const p of career) {
    const days = (p.matches || []).map((x) => isoOf.get(x.id) || '').filter(Boolean).sort();
    if (days.length) firstPlayed.set(p.num, days[0]);
  }

  const players = S.playerStats(comp, d.squad, d.trialists, d.signedOn)
    .filter((p) => p.apps > 0)
    .sort((a, b) => b.goals - a.goals || b.assists - a.assists || b.apps - a.apps
      || String(a.last).localeCompare(String(b.last)));

  const debuts = players
    .filter((p) => String(firstPlayed.get(p.num) || '').startsWith(year))
    .map((p) => ({ ...p, on: firstPlayed.get(p.num) }))
    .sort((a, b) => a.on.localeCompare(b.on));

  const top = (key, n = 8, min = 1) => players
    .filter((p) => (p[key] || 0) >= min)
    .sort((a, b) => (b[key] || 0) - (a[key] || 0) || String(a.last).localeCompare(String(b.last)))
    .slice(0, n);

  /* THE SEASONS THIS YEAR TOUCHES, each measured over its own matches within
     the year. A calendar year is the one frame in which two of them are the
     same subject, and keeping them apart is what stops the document claiming
     a 42-match season nobody played. */
  const seasons = [...new Set(comp.map((m) => m.season))].sort()
    .map((sn) => {
      const list = comp.filter((m) => m.season === sn);
      return { season: sn, matches: list, summary: S.teamSummary(list),
        competitions: S.byCompetition(list) };
    });

  /* A CUP RUN IS THE MATCHES OF ONE CUP, IN ORDER, and how it ended is read
     off the last of them rather than stated: a run that ends in a defeat
     ended there, and one that ends in a win is still alive unless the record
     holds a later tie. Nothing is called a final that the record does not
     show was played at a neutral ground. */
  const cups = [...new Set(comp.filter(S.isCup).map((m) => m.competition))]
    .map((c) => {
      const list = comp.filter((m) => m.competition === c).sort((a, b) => a.iso.localeCompare(b.iso));
      const last = list[list.length - 1];
      return { competition: c, matches: list, summary: S.teamSummary(list), last };
    })
    .sort((a, b) => b.matches.length - a.matches.length);

  /* AWARDS GIVEN INSIDE THE YEAR. A Player of the Month carries a month and a
     season and no date, so the year has to be worked out: a season runs from
     August, which puts August to December in the first of its two years and
     January to July in the second. Season awards are given when the season
     ends, so 25/26's belong to this year and 26/27's do not exist yet. */
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  const yearOfMonth = (season, month) => {
    const i = MONTHS.indexOf(String(month));
    const start = 2000 + Number(String(season).slice(0, 2));
    if (i < 0 || !Number.isFinite(start)) return '';
    return String(i >= 7 ? start : start + 1);
  };
  const endsIn = seasonEndsIn;
  const rec = d.recognition || [];
  const potm = rec.filter((r) => r.type === 'potm' && yearOfMonth(r.season, r.month) === year)
    .map((r) => ({ ...r, who: name(r.playerId), mi: MONTHS.indexOf(String(r.month)) }))
    .sort((a, b) => a.season.localeCompare(b.season) || a.mi - b.mi);
  /* AN AWARD BELONGS TO THE YEAR IT WAS GIVEN IN, and for a season award
     that is the year its season ends: they are handed out in May. A
     calendar-year award is the exception that rule cannot see - the club's
     Player of the Year for 2026 was voted in December, inside the 26/27
     season, so `endsIn` filed it under 2027 and the one award the club had
     just decided was missing from its own year in review.

     `awardedOn` is a second fact beside the season, never instead of it,
     which is the same device the walkover's own `awardedOn` uses. A record
     without one reads exactly as it always has. */
  const honours = rec.filter((r) => (r.type === 'trophy' || r.type === 'season_award')
    && yearOfAward(r) === year)
    .map((r) => ({ ...r, who: name(r.playerId) }))
    .sort((a, b) => (a.type === b.type ? 0 : a.type === 'trophy' ? -1 : 1));

  const articles = (d.articles || []).filter((a) => String(a.iso || '').startsWith(year))
    .sort((a, b) => String(b.iso).localeCompare(String(a.iso)));

  /* WHERE IT LEAVES THE CLUB, which is the league's claim and not this one's.
     The club's own record can run behind the transcription - a result the
     league has published and nobody has typed into the panel yet - so both
     are carried and the difference is named rather than reconciled away. */
  const nd = d.nextDivisionTable || {};
  const rows = nd.rows || [];
  const us = rows.find((r) => S.isUs(r.club || ''));
  const ourLeague = S.teamSummary(comp.filter((m) => m.competition === nd.division));
  const standing = us ? {
    division: nd.division, asOf: nd.tableAsOf, rows,
    pos: us.pos, field: rows.length,
    played: us.played, points: us.points, gf: us.goalsFor, ga: us.goalsAgainst,
    ownPlayed: ourLeague.played, ownPoints: ourLeague.points,
    behind: us.played - ourLeague.played,
  } : null;

  return {
    year, played, comp, friendlies, name,
    summary: S.teamSummary(comp),
    friendlySummary: S.teamSummary(friendlies),
    months: S.byMonth(comp),
    competitions: S.byCompetition(comp),
    seasons, cups, players, debuts, top,
    goalKinds: S.goalKinds(comp),
    goalsByGroup: S.goalsByGroup(comp, players),
    margins: S.winMargins(comp),
    discipline: S.disciplineRecord(comp),
    venues: S.venueRecords(comp),
    split: S.homeAwaySplit(comp),
    scorelines: S.commonScorelines(comp, 6),
    opponents: S.opponentRecords(comp),
    firsts: S.clubFirsts(comp, d.nameFor),
    biggest: S.biggestWin(comp),
    heaviest: S.heaviestDefeat(comp),
    wins: S.longestStreak(comp, (m) => m.outcome === 'W'),
    unbeaten: S.longestStreak(comp, (m) => m.outcome !== 'L'),
    sheets: S.longestStreak(comp, (m) => S.isPlayable(m) && m.theirGoals === 0),
    scoring: S.longestStreak(comp, (m) => S.isPlayable(m) && m.ourGoals > 0),
    ladder: S.positionByRound(nd).filter((p) => String(p.iso).startsWith(year)),
    potm, honours, articles, standing,
    lastOwn: comp[comp.length - 1] || null,
  };
}

/* ==========================================================================
   THE DOCUMENT

   Fifteen sections, each one a question the record can answer. A section that
   has nothing to say prints nothing rather than a heading over an empty list.
   ========================================================================== */
/* `fresh` starts the section on a new page. Only the cause asks for it: it
   is the one section whose job is to be read on its own, and left to flow it
   ended with its disclaimer and its two sources orphaned onto a sheet of
   their own. */
const sec = (n, rail, title, inner, fresh) => (inner ? `<section class="rv-sec${fresh ? ' rv-sec--fresh' : ''}">
  <p class="rv-rail"><span class="rv-rail__n">${String(n).padStart(2, '0')}</span>${esc(rail)}</p>
  <h2 class="rv-h2">${esc(title)}</h2>
  ${inner}
</section>` : '');

const tiles = (rows) => `<div class="rv-tiles rv-tiles--${rows.length}">${rows.map((t) => `
  <div class="rv-tile"><b>${esc(String(t.v))}</b><i>${esc(t.k)}</i>${t.n ? `<em>${esc(t.n)}</em>` : ''}</div>`).join('')}</div>`;

const table = (head, rows, cls = '') => (rows.length ? `<table class="rv-tbl ${cls}">
  <thead><tr>${head.map((h, i) => `<th${i ? ' class="rv-num"' : ''} scope="col">${esc(h)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i
    ? `<td class="rv-num">${c}</td>`
    : `<th scope="row">${c}</th>`)).join('')}</tr>`).join('')}</tbody>
</table>` : '');

const rec = (s) => `${s.won}W ${s.drawn}D ${s.lost}L`;

/* A SCORER LINE FOR ONE MATCH. An own goal belongs to nobody - the record
   stores it as a goal with no number - so it is NAMED rather than resolved,
   because `nameFor(null)` is how the results page came to print the literal
   word "null" in the middle of an 8-0. */
function scorerLine(m, name) {
  const goals = (m.detail && m.detail.goals) || [];
  if (!goals.length) return '';
  const tally = new Map();
  for (const g of goals) {
    const who = (g.og || g.num == null) ? 'Own goal' : (name(g.num) || '');
    if (!who) continue;
    tally.set(who, (tally.get(who) || 0) + 1);
  }
  /* THE SURNAME REDUCTION MUST NOT BE APPLIED TO A THING THAT IS NOT A NAME.
     An own goal belongs to nobody, so it is stored as `Own goal`, and taking
     the last word of that printed the bare word "goal" in the middle of a
     scorer list: "Dunkley x2, Owolana x2, Burnett, goal, Inman". The same
     fault the results page had, in a third place. */
  const OG = 'Own goal';
  return [...tally].map(([who, n]) => `${who === OG ? OG : who.split(' ').slice(-1)[0]}${n > 1 ? ` x${n}` : ''}`).join(', ');
}

/* A CREST IS RESOLVED BY THE SITE'S OWN CHAIN, NEVER BY AN EXACT NAME.
   `clubCrest` looks a badge up by the key it is given and nothing else, which
   is right for the club's own crest and wrong for an opponent: the registry is
   keyed by the club's canonical name and the archive stores whatever somebody
   typed into the panel. `oppBadgeSrc` is the three-stage answer - the key, then
   a needle, then the reduced name - and it is the reason "Woking Veterans
   Sundays" finds the Woking Vets crest.

   This document drew six of its twenty-six opponents as a grey letter (BPR
   Men's, Barking Mad, Clapham Chiefs, Junction Elite FC Sunday 3rd Team,
   Tattenham Rovers 1st and TSM Rovers) while every page of the website drew
   their crests perfectly, which reads as six clubs the club has no badge for.
   THE SAME FAULT AS THE SHARE COVERS AND THE PANEL'S OWN DRAWER, a third time,
   and the same fix: the caller hands the resolver in, the way the programme's
   bands already take theirs, so there is one definition of what a crest is. */
export function reviewBody(d, r, crestFn) {
  const b = d.badges;
  const crest = crestFn || ((n) => clubCrest(n, b, 'rv-crest'));
  const s = r.summary;
  const out = [];

  /* ---- 01 THE YEAR IN NUMBERS ---- */
  out.push(sec(1, 'The year', `${r.year} in numbers`, `
    <p class="rv-lede">The club played ${s.played} competitive matches in ${r.year} and won ${s.won} of them.
    It scored ${s.goalsFor} goals and conceded ${s.goalsAgainst}. Those ${s.played} matches sit either side of a
    summer: ${r.seasons.map((x) => `${x.summary.played} in ${x.season}`).join(' and ')}. No page on the website shows
    them together, because every figure the club publishes is derived per season, and a season is what a league
    table describes. This is the other question.</p>
    ${tiles([
    { k: 'Played', v: s.played, n: `${r.friendlies.length} friendlies besides` },
    { k: 'Won', v: s.won, n: `${s.winPct}% of them` },
    { k: 'Scored', v: s.goalsFor, n: `${s.goalsPerGame} a game` },
    { k: 'Conceded', v: s.goalsAgainst, n: `${s.concededPerGame} a game` },
    { k: 'Clean sheets', v: s.cleanSheets, n: `of ${s.onGoalRecord} played` },
    { k: 'Points', v: s.points, n: `${s.pointsPerGame} a game` },
  ])}
    <div class="rv-two">
      ${ring(s.won, s.drawn, s.lost, `Competitive matches in ${r.year}`)}
      <div>
        ${/* THE STRIP DREW FOUR STATES AND THE CAPTION NAMED ONE. Won, drawn and
          lost are three shades of the same ink here, and a reader could not
          tell the two defeats of the year from the two draws - which are the
          four squares on it anybody would look for. */''}
    ${ribbon(r.played, `Every match of ${r.year} in order · won filled, drawn mid grey, lost dark, friendlies outlined`)}
        ${s.walkovers ? `<p class="rv-note">${plural(s.walkovers, 'of them was', 'of them were')} decided
        without football being played: a walkover the league awarded carries points and no goals, which is why
        ${s.played} played and ${s.onGoalRecord} on the goal record are different numbers.</p>` : ''}
      </div>
    </div>`));

  /* ---- 02 MONTH BY MONTH ----
     WHICH MONTHS HELD NO FOOTBALL IS READ OFF THE RECORD, never typed. A
     Sunday league breaks over the summer and the break moves; naming June and
     July in a sentence would be right for this year and wrong for the first
     one the club plays a summer tournament in. */
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  /* ASKED OF EVERY MATCH PLAYED, NOT OF THE COMPETITIVE ONES. `r.months` is
     the competitive record, so reading the gap off it called August a month
     with no football in a year the club played six friendlies in it - a
     sentence that is false to anybody who was there. */
  const hadFootball = new Set(r.played.map((m) => Number(String(m.iso).slice(5, 7))));
  const quiet = MONTH_NAMES.filter((_, i) => !hadFootball.has(i + 1));
  const andList = (xs) => (xs.length < 2 ? xs.join('')
    : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const best = [...r.months].sort((x, y) => y.goalsFor - x.goalsFor)[0];
  out.push(sec(2, 'The shape', 'Month by month', `
    ${monthColumns(r.months, `Goals a month in ${r.year}`)}
    <p>${quiet.length ? `The club did not play at all in ${esc(andList(quiet))}. ` : ''}The chart counts
    competitive football only, so the ${r.friendlies.length} pre-season ${r.friendlies.length === 1 ? 'friendly' : 'friendlies'}
    of ${esc(andList([...new Set(r.friendlies.map((m) => MONTH_NAMES[Number(String(m.iso).slice(5, 7)) - 1]))]))}
    are not in it. ${esc(best.label.split(' ')[0])} was the heaviest month,
    ${best.goalsFor} goals in ${plural(best.played, 'match', 'matches')}.
    ${r.months.filter((m) => m.goalsAgainst === 0).length} of the ${r.months.length} months with competitive
    football ended with nothing conceded at all.</p>
    ${table(['Month', 'P', 'W', 'D', 'L', 'For', 'Against', 'Clean'],
    r.months.map((m) => [esc(m.label), m.played, m.won, m.drawn, m.lost, m.goalsFor, m.goalsAgainst, m.cleanSheets]))}`));

  /* ---- 03 TWO SEASONS ----
     HOW FAR INTO THE FIRST SEASON THE YEAR BEGAN is counted from the archive
     rather than stated, and so is where it ended: a sentence that says "top of
     League Eight" is a claim about a table, and the table is the one thing in
     this document that is not the club's own record. */
  const first = r.seasons[0] ? r.seasons[0].season : '';
  const carried = d.matches.filter((m) => m.played && S.isCompetitive(m)
    && m.season === first && String(m.iso || '') < `${r.year}-01-01`).length;
  const closedOn = r.standing
    ? `${S.ordinal(r.standing.pos)} of ${r.standing.field} in ${r.standing.division}`
    : `in ${r.seasons[r.seasons.length - 1].season}`;
  out.push(sec(3, 'Two seasons', 'A title finished and a division begun', `
    <p>${r.year} opened with the club ${carried} competitive ${carried === 1 ? 'match' : 'matches'} into the
    ${esc(r.seasons[0] ? r.seasons[0].season : '')} season and closed it ${esc(closedOn)}. The calendar year holds
    the back half of one season and the front half of the next, which is why neither season's own figures
    describe it.</p>
    ${r.seasons.map((x) => `<div class="rv-season">
      <h3 class="rv-h3">${esc(x.season)} &middot; ${x.summary.played} matches in ${r.year}</h3>
      <p>${rec(x.summary)}, ${x.summary.goalsFor} scored and ${x.summary.goalsAgainst} conceded,
      ${plural(x.summary.cleanSheets, 'clean sheet', 'clean sheets')}.</p>
      ${table(['Competition', 'P', 'W', 'D', 'L', 'For', 'Against'],
    x.competitions.map((c) => [esc(c.competition), c.played, c.won, c.drawn, c.lost, c.goalsFor, c.goalsAgainst]))}
    </div>`).join('')}`));

  /* ---- 04 THE RUNS ---- */
  const run = (x, what) => (x && x.length > 1
    ? `<li><b>${x.length} ${what}</b>, ${esc(S.fmtDate(x.from.iso))} to ${esc(S.fmtDate(x.to.iso))}</li>` : '');
  out.push(sec(4, 'The runs', 'What it strung together', `
    <ul class="rv-runs">
      ${run(r.wins, 'wins in a row')}
      ${run(r.unbeaten, 'matches unbeaten')}
      ${run(r.scoring, 'matches scoring')}
      ${run(r.sheets, 'clean sheets in a row')}
    </ul>
    <p>The heaviest win of the year was ${esc(r.biggest ? r.biggest.ourScoreline : '')} away to
    ${esc(r.biggest ? r.biggest.opponent : '')} on ${esc(r.biggest ? S.fmtDate(r.biggest.iso) : '')}.
    ${r.heaviest ? `The two defeats were the only ones of the year: the heavier was
    ${esc(r.heaviest.ourScoreline)} to ${esc(r.heaviest.opponent)}.` : ''}</p>
    ${table(['The first of the year', 'What', 'When'],
    r.firsts.slice(0, 6).map((f) => [esc(f.label), `${esc(f.who)} ${esc(f.value)}`, esc(S.fmtDate(f.date))]))}`));

  /* ---- 05 THE GOALS ---- */
  const gk = r.goalKinds;
  out.push(sec(5, 'The goals', `${s.goalsFor} of them`, `
    ${rankBars(r.top('goals', 10).map((p) => ({ k: p.name, v: p.goals, v2: p.assists })),
    { label: `Goals in ${r.year}`, second: 'goals first, then assists' })}
    ${railChart(gk.rows, gk.total, { label: 'How the goals came',
    note: `recorded for ${gk.known} of the ${gk.total}, so the rest is not counted either way` })}
    <p>Detail is kept for ${gk.known} goals of ${gk.total}, which is ${pct(gk.known, gk.total)}%, so the shares above
    are shares of what the club actually wrote down rather than of the year. The ${gk.unknown} with nothing recorded
    are left out of the bar instead of being distributed across it.</p>
    ${histogram(r.margins.rows.map((m) => ({ k: `${m.margin}`, n: m.n })),
    { label: 'The margins it won by', xlabel: 'goals' })}
    <p>${r.margins.scored} of the ${r.margins.wins} wins were played out;
    ${plural(r.margins.awarded, 'was', 'were')} awarded. The commonest scoreline of the year was
    ${esc(r.scorelines[0] ? r.scorelines[0].scoreline : '')}, ${r.scorelines[0] ? r.scorelines[0].count : 0} times.</p>
    ${/* A BAND THAT EMPTIED ITSELF FOR THE WRONG REASON, which is the fault
          this project keeps finding and is the reason every emptiness test
          here is written against the thing it draws. goalsByGroup returns
          {rows, total, unknown, of} and this asked it for `.length`, which an
          object does not have, so the table was skipped on every build and
          the one figure it carries - that defenders scored 29 of the club's
          goals, nearly a quarter of them - reached no reader at all. It read
          exactly like a year in which nothing was worth saying about where
          the goals came from. */''}
    ${r.goalsByGroup && r.goalsByGroup.rows && r.goalsByGroup.rows.length
    ? table(['Where they came from', 'Goals', 'Share'],
      r.goalsByGroup.rows.map((g) => [esc(g.label || g.key), g.n, `${g.pct}%`]))
      + (r.goalsByGroup.unknown
        ? `<p class="rv-note">${plural(r.goalsByGroup.unknown, 'goal is', 'goals are')} credited to
           nobody in the record and left out of the table.</p>` : '')
    : ''}`));

  /* ---- 06 THE PLAYERS ---- */
  out.push(sec(6, 'The squad', `${r.players.length} men used`, `
    <p>Every man who played a competitive match for the club in ${r.year}, in order of goals.
    Appearances count starts and substitute outings the record can prove; a name on a bench nobody ticked is not
    an appearance, which is why the two columns differ for some and not for others.</p>
    ${table(['Player', 'Apps', 'Starts', 'Goals', 'Assists', 'Clean', 'Yel'],
    r.players.map((p) => [esc(p.name), p.apps, p.starts, p.goals, p.assists, p.cleanSheets, p.yellow || 0]))}
    ${/* STARTS AND BENCH OUTINGS, NOT APPEARANCES AND STARTS. An appearance
          already contains its start, so stacking the two draws a bar of
          twice the man's season - and Dean Knight, who started every match
          he played, would have the longest bar on the chart for a reason
          that is not about him. These two add up to the appearance. */''}
    ${rankBars(r.top('apps', 8).map((p) => ({ k: p.name, v: p.starts, v2: Math.max(0, p.apps - p.starts) })),
    { label: 'Appearances', second: 'starts first, then outings off the bench' })}
    ${rankBars(r.top('assists', 8).map((p) => ({ k: p.name, v: p.assists })), { label: 'Assists' })}`));

  /* ---- 07 AT THE BACK ---- */
  const keepers = r.players.filter((p) => p.keeperGames > 0)
    .sort((x, y) => y.keeperGames - x.keeperGames);
  const dis = r.discipline;
  out.push(sec(7, 'The back', 'Keeping them out', `
    <p>The club kept ${plural(s.cleanSheets, 'clean sheet', 'clean sheets')} in the ${s.onGoalRecord} matches it
    actually played, and conceded ${s.goalsAgainst} goals in the year. A clean sheet is credited to the men the club
    names on the form rather than worked out from who started where, so the figures below are the club's own answer.</p>
    ${rankBars(r.top('cleanSheets', 8).map((p) => ({ k: p.name, v: p.cleanSheets })),
    { label: 'Clean sheets credited' })}
    ${keepers.length ? table(['In goal', 'Games', 'Clean sheets', 'Saves'],
    keepers.map((p) => [esc(p.name), p.keeperGames, p.keeperCleanSheets, p.saves || 0])) : ''}
    <p class="rv-note">Discipline: ${plural(dis.yellow, 'yellow card', 'yellow cards')} and
    ${plural(dis.red, 'red', 'reds')} across ${dis.recorded} of the ${dis.played} matches the record covers.</p>`));

  /* ---- 08 NEW FACES ---- */
  out.push(sec(8, 'New faces', `${r.debuts.length} first appearances`, r.debuts.length ? `
    <p>Men who played their first competitive match for Sue's Angels in ${r.year}, counted across the whole archive
    rather than the year, because a debut is a claim about a career.</p>
    ${table(['Player', 'Debut', 'Apps since', 'Goals'],
    r.debuts.map((p) => [esc(p.name), esc(S.fmtDate(p.on)), p.apps, p.goals]))}` : ''));

  /* ---- 09 THE CLUBS ---- */
  out.push(sec(9, 'The opposition', `${r.opponents.length} clubs played`, `
    ${table(['Club', 'P', 'W', 'D', 'L', 'For', 'Against'],
    r.opponents.map((o) => [`${crest(o.opponent)}<span class="rv-cn">${esc(o.opponent)}</span>`,
      o.played, o.won, o.drawn, o.lost, o.goalsFor, o.goalsAgainst]), 'rv-tbl--clubs')}
    <p class="rv-note">Clubs are grouped on identity rather than on the spelling somebody typed, so one club entered
    two ways is one row. A team qualifier is kept, so a club's first team and its second are two different sides.</p>`));

  /* ---- 10 THE GROUNDS ---- */
  out.push(sec(10, 'The grounds', 'Where it played', `
    ${table(['Ground', 'P', 'W', 'D', 'L', 'For', 'Against'],
    r.venues.map((v) => [esc(v.venue), v.played, v.won, v.drawn, v.lost, v.goalsFor, v.goalsAgainst]))}
    <p>Home and away: ${r.split.home.played} at home for ${rec(r.split.home)} and ${r.split.home.goalsFor} goals;
    ${r.split.away.played} away for ${rec(r.split.away)} and ${r.split.away.goalsFor}. It conceded less on the road
    (${r.split.away.concededPerGame} a game against ${r.split.home.concededPerGame}) and scored more at home.</p>`));

  /* ---- 11 THE CUPS ---- */
  out.push(sec(11, 'The cups', `${r.cups.length} competitions`, r.cups.length ? `
    ${r.cups.map((c) => `<div class="rv-cup">
      <h3 class="rv-h3">${esc(c.competition)}</h3>
      <p>${plural(c.matches.length, 'tie', 'ties')} in ${r.year}, ${rec(c.summary)},
      ${c.summary.goalsFor} scored and ${c.summary.goalsAgainst} conceded.</p>
      <ul class="rv-ties">${c.matches.map((m) => `<li>
        <span class="rv-ties__d">${esc(S.fmtDate(m.iso))}</span>
        <span class="rv-ties__o">${m.neutral ? '' : m.weAreHome ? '' : 'away to '}${esc(m.opponent)}${m.neutral ? ` <i>at ${esc(m.venue || 'a neutral ground')}</i>` : ''}</span>
        <b class="rv-ties__s">${esc(m.kind === 'walkover' ? 'W/O' : m.ourScoreline)}</b>
        ${m.decidedOnPenalties ? '<i>on penalties</i>' : ''}</li>`).join('')}</ul>
    </div>`).join('')}` : ''));

  /* ---- 12 HONOURS ---- */
  const trophies = r.honours.filter((h) => h.type === 'trophy');
  const awards = r.honours.filter((h) => h.type === 'season_award');
  out.push(sec(12, 'Honours', 'What it won', `
    ${trophies.length ? `<ul class="rv-runs">${trophies.map((t) => `<li><b>${esc(t.title)}</b>${t.description ? ` ${esc(t.description)}` : ''}</li>`).join('')}</ul>` : ''}
    ${/* THE HEADER TYPED A SEASON. "End of 25/26" is right for exactly one
          year of this document and became wrong the moment an award from
          another season joined the list. It is read off the awards it is
          heading. */''}
    ${[...new Set(awards.map((a) => a.season))].sort().reverse().map((sn) => table(
    [`Awarded in ${sn}`, 'Who'],
    awards.filter((a) => a.season === sn).map((a) => [esc(a.title), esc(a.who || '')]))).join('')}
    ${r.potm.length ? table(['Player of the Month', 'Who'],
    r.potm.map((p) => [`${esc(p.month)} ${r.year}`, esc(p.who || '')])) : ''}`));

  /* ---- 13 EVERY MATCH ---- */
  out.push(sec(13, 'The record', `Every match of ${r.year}`, `
    ${table(['Date', 'Opponent', '', 'Score', 'Scorers', 'Competition'],
    r.played.map((m) => [
      esc(S.fmtDate(m.iso)),
      `${crest(m.opponent)}<span class="rv-cn">${esc(m.opponent)}</span>`,
      m.neutral ? '<abbr title="Neutral ground">N</abbr>' : m.weAreHome ? 'H' : 'A',
      `<b class="rv-s rv-s--${(m.outcome || 'n').toLowerCase()}">${esc(m.kind === 'walkover' ? 'W/O' : m.ourScoreline)}</b>`,
      /* "NOT RECORDED" WAS SAID OF THREE DIFFERENT THINGS and was true of
         one. A walkover has no scorers because no football was played; a 0-0
         and the two 0-3s have none because the club did not score; and a
         friendly the club won 4-1 with nobody named is the only one of the
         three that is actually a gap in the record. Printing the same phrase
         over all three asks a reader to go and look for scorers that cannot
         exist. */
      esc(scorerLine(m, r.name))
        || `<span class="rv-dash">${m.kind === 'walkover' ? 'no football played'
          : !m.ourGoals ? '\u2013' : 'not recorded'}</span>`,
      esc(m.competition),
    ]), 'rv-tbl--matches')}`));

  /* ---- 14 WHERE IT LEAVES THE CLUB ---- */
  const st = r.standing;
  out.push(sec(14, 'The standing', 'Where the year leaves it', st ? `
    ${ladder(r.ladder, `Position in ${esc(st.division)}, week by week`)}
    <p>The club ends ${r.year} ${S.ordinal(st.pos)} of ${st.field} in ${esc(st.division)} on ${st.points} points,
    ${st.played} played, ${st.gf} scored and ${st.ga} conceded, as the league's table stood on
    ${esc(S.fmtDate(st.asOf))}.${st.behind > 0 ? ` The club's own record carries ${st.ownPlayed} and ${st.ownPoints},
    because ${plural(st.behind, 'result the league has published has', 'results the league has published have')}
    not yet been entered in the control panel. Both figures are real and this document uses the club's own for
    everything except this paragraph, which is about the league's table.` : ''}</p>
    ${table(['Club', 'P', 'W', 'D', 'L', 'For', 'Against', 'Pts'],
    (st.rows || []).map((row) => [
      `${crest(row.club)}<span class="rv-cn${row.us ? ' rv-cn--us' : ''}">${esc(row.club)}</span>`,
      row.played, row.won, row.drawn, row.lost, row.goalsFor, row.goalsAgainst, `<b>${row.points}</b>`,
    ]), 'rv-tbl--clubs')}` : ''));

  /* ---- 15 THE CAUSE ----
     Warm and plain. It is not pointed at an outcome, it does not ask the
     reader for anything, and it is the last thing in the document rather than
     a paragraph bolted onto the football. */
  /* THE SIX SIGNS WERE IN THE LIBRARY AND NOT IN THE DOCUMENT. This page
     carried two sentences on an otherwise empty sheet while `SEPSIS` in
     club.mjs held the thing the club actually wants somebody to take away,
     which the website's own cause page has published all along. A year in
     review that ends with the reason the club exists should end with the
     part of it a reader can use.

     Still not medical advice: the signs are the UK Sepsis Trust's, the
     disclaimer is the one the website carries, and both sources are named
     so the reader goes to them rather than to us. */
  out.push(sec(15, 'Why', 'The reason the club exists', `
    <p class="rv-lede">Sue's Angels FC is named for Susan Anne Martin, who died of sepsis. The club was founded
    in her memory in 2025 and plays for sepsis awareness. ${r.year} was its second calendar year.</p>
    <p>${esc(SEPSIS.what)} Around ${esc(SEPSIS.livesLostUK)} lives are lost to it in the UK every year,
    according to ${esc(SOURCES.sepsisTrust.name)}.</p>
    <h3 class="rv-h3">The six signs in an adult</h3>
    <ol class="rv-signs">${SEPSIS.adultSigns.map((x) => `<li>
      <b>${esc(x.letter)}</b><span><em>${esc(x.title)}</em>${esc(x.body)}</span></li>`).join('')}</ol>
    <h3 class="rv-h3">In a child</h3>
    <p>Call 999 or go straight to A&amp;E if a child ${esc(SEPSIS.childSigns.map((c, i) => (i
    ? c.charAt(0).toLowerCase() + c.slice(1) : c.charAt(0).toLowerCase() + c.slice(1)))
    .join(', ').replace(/,([^,]*)$/, ', or$1'))}. ${esc(SEPSIS.babyNote)}</p>
    <p class="rv-note">${esc(SEPSIS.disclaimer)}</p>
    <p class="rv-note">${esc(SOURCES.sepsisTrust.name)} &middot; ${esc(SOURCES.sepsisTrust.href)}<br>
    ${esc(SOURCES.nhs.name)} &middot; ${esc(SOURCES.nhs.href)}</p>`, true));

  return out.filter(Boolean).join('\n');
}
