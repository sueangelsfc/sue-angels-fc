/* ==========================================================================
   RESULTS  (/results.html)  and  FIXTURES  (/fixtures.html)
   Both under On the Pitch.

   Two pages, one card. A fixture and a result are the same object at
   different points in its life, so they share a renderer that knows the
   difference: a result carries a scoreline, an outcome and its scorers; a
   fixture carries none of those and says so rather than showing empty boxes.
   The moment a result is entered the match simply stops matching the fixtures
   list and starts matching the results one, with no editing anywhere.

   Three things the design this replaces got wrong, all of them where the data
   is awkward rather than where it is easy:

   1. A walkover was drawn as a normal scoreline with a dash in one box and a
      "W" in the other, which reads as a broken card. A walkover has no score.
      It is labelled as awarded and says so.
   2. A cup tie settled on penalties was shown as a plain draw. The normal-time
      score IS a draw and the shootout result is not in the records, so the
      card shows the draw and says it went to penalties rather than inventing
      a winner.
   3. Results were coloured green, amber and red. This design system carries
      one accent hue, and W, D and L are told apart by weight and structure.

   The cards also carry who scored, which is the thing you actually want from
   a results list and which the old one made you open a match to find out.
   ========================================================================== */
import { esc, attr } from '../lib/html.mjs';
import { CLUB } from '../lib/club.mjs';
import { teamSummary, fmtDate, isUs, byCompetition, thisWeekInHistory } from '../lib/stats.mjs';
import { cupRoutes } from '../lib/cups.mjs';
import { seasonViews, defaultView, seasonBar, seasonPanels, matchNote } from '../lib/seasons.mjs';
import { siteFooter, sitePreMain, siteHeader, oppBadge } from './home.mjs';
import { hasReport as hasWrittenReport, FRIENDLY_FLAG, FRIENDLY_NOTE_SHORT } from '../lib/prose.mjs';
import { sourceNote } from '../lib/blocks.mjs';

const STAR = '/assets/badge/sue-angels-badge-star.webp';
const ARROW = '<span aria-hidden="true">→</span>';

const shortClub = (name) => String(name || '')
  .replace(/^Sue.s Angels FC$/, "Sue's Angels")
  .replace(/\s+FC 2\.0$/, ' 2.0')
  .replace(/\s+FC$/, '');

const shortComp = (name) => String(name || '')
  .replace(/^Chipotle UK /, '')
  .replace(/^Supreme Trophies /, '')
  .replace(/^Surrey FA Sunday Lower Junior County Cup$/, 'Surrey FA Cup');

const rail = (n, label, ref) => `<div class="xrail" aria-hidden="true">
      <span class="xrail__l"><span class="xrail__n">${esc(String(n).padStart(2, '0'))}</span><span class="xrail__t">${esc(label)}</span></span>
      <span class="xrail__r">${esc(ref)}</span>
    </div>`;

const key = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');

/* A row of filter chips, shared by both pages. Ships as jump links and is
   promoted to buttons by the script, so a blocked script leaves a complete
   list rather than dead controls. */
/* `counts` is an optional per-season tally: ` data-n-2526="18"` and so on, so
   a chip can say how many matches it would find in the season on screen
   rather than across the club's whole history. Without it the 26/27 tab
   offered League Ten 18 and four cups, every one a filter returning nothing. */
const chipRow = (label, items, group) => `<div class="mt-chips" data-filter-group="${attr(group)}" role="group" aria-label="${attr(label)}">
          ${items.map((it, n) => `<a class="mt-chip${n === 0 ? ' is-on' : ''}" href="#matches" data-value="${attr(it.value)}"${it.counts || ''}${it.hidden ? ' hidden' : ''}>${esc(it.label)}${it.n === undefined ? '' : `<span>${esc(it.n)}</span>`}</a>`).join('\n          ')}
        </div>`;

function matchesPage(d, mode) {
  /* THE SEASON FILTER. One bar for the whole page: it swaps the record panel
     and filters the match list below from the same press, because two season
     controls on one page is two things that can disagree. See
     src/lib/seasons.mjs and the switcher in src/scripts/10-home.js. */
  const VIEWS = seasonViews(d);
  const DEFAULT = defaultView(VIEWS);
  const played = (d.played || []).filter((m) => m.played)
    .slice().sort((a, b) => (b.iso || '').localeCompare(a.iso || ''));
  /* Still to come, from dataset.mjs, which drops the dates that have been
     and gone. Sorting `fixtures` here listed last month's fixture first. */
  const upcoming = d.upcoming || [];

  const nameFor = d.nameFor || ((n) => `No. ${n}`);
  const comps = [...new Set(played.map((m) => m.competition))]
    .map((name) => ({ name, key: key(name), short: shortComp(name), n: played.filter((m) => m.competition === name).length }));

  const all = teamSummary(played.filter((m) => !m.friendly));
  const biggest = played.filter((m) => m.countsGoals)
    .slice().sort((a, b) => (b.ourGoals - b.theirGoals) - (a.ourGoals - a.theirGoals))[0];

  /* Who scored, in the order the record lists them, with a tally where
     somebody got more than one. This is the line a results page exists for
     and the design this replaces made you open a match to find. */
  const scorersOf = (m) => {
    const tally = new Map();
    for (const g of m.detail?.goals || []) {
      /* AN OWN GOAL BELONGS TO NOBODY, and this line printed the word `null`
         for one on the club's own results page: `nameFor(null)` returns
         "No. null" and the surname reduction below takes the last word of
         it, so the 8-0 against Celtic Swans read "Allen, Dunkley, Osunkoya
         x3, null, Brumpton, Lloyd". The rule is the one `stats.mjs` and
         `report.mjs` already keep - `g.og || g.num == null` is nobody's -
         and this is the third copy of it, which is why the suite now asks
         the question of every generated page rather than of this line.
         IT IS NAMED, NOT DROPPED. Eight goals and seven names reads as a
         scorer the club forgot to enter; "Own goal" accounts for the
         scoreline and credits nobody, which is exactly what happened. */
      const own = g.og || g.num == null;
      const n = own ? 'Own goal' : nameFor(g.num);
      tally.set(n, (tally.get(n) || 0) + 1);
    }
    return [...tally.entries()].map(([n, c]) => {
      /* Surnames, except the one entry that is not a person's name. */
      const label = n === 'Own goal' ? n : n.split(' ').slice(-1)[0];
      return c > 1 ? `${label} ×${c}` : label;
    });
  };

  /* The next one to be played, so the card can say so. Taken from the list
     rather than from a clock: the build is static, and a "today" computed at
     build time would be wrong the morning after. */
  const nextId = upcoming.length ? upcoming[0].id : null;

  const card = (m, i) => {
    const home = m.weAreHome ? CLUB.name : m.opponent;
    const away = m.weAreHome ? m.opponent : CLUB.name;
    const hs = m.countsGoals ? m.hs : null;
    const as = m.countsGoals ? m.as : null;
    const scorers = scorersOf(m);
    /* The same test the match page uses. Counting any commentary at all put a
       Read the report link on three cards whose pages then said no report had
       been written. */
    const hasReport = hasWrittenReport(m);
    const isNext = m.id === nextId;

    const side = (club, score, isUs) => `<span class="mt-side${isUs ? ' is-us' : ''}">
              <span class="mt-side__badge">${isUs
    ? `<img src="${STAR}" alt="Sue’s Angels FC star" width="22" height="27" loading="lazy" decoding="async" />`
    : oppBadge(club, d.badges, 22, 22)}</span>
              <span class="mt-side__club">${esc(shortClub(club))}</span>
              ${score === null ? '' : `<span class="mt-side__score">${esc(score)}</span>`}
            </span>`;

    return `<li class="mt${m.played ? '' : ' is-fixture'}${m.awaitingScore ? ' is-awaiting' : ''}${isNext ? ' is-next' : ''}" style="--i:${i}"
          data-comp="${attr(key(m.competition))}"
          data-venue="${attr(m.weAreHome ? 'home' : 'away')}"
          data-result="${attr(m.outcome === 'W' ? 'wins' : m.outcome === 'D' ? 'draws' : 'losses')}"
          data-season="${attr(m.season || '')}">
          <article class="mt__card">
            <header class="mt__top">
              ${m.played
    ? `<span class="mt__res" data-res="${attr(m.outcome || '')}">${esc(m.outcome || '·')}</span>`
    : `<span class="mt__tag">${m.awaitingScore ? 'Played' : isNext ? 'Next up' : 'To play'}</span>`}
              ${/* A CUP TIE CAN BE DRAWN BEFORE IT IS DATED. The League publishes
                    the draw first and the date later, so the card says so rather
                    than heading a real fixture with an empty line. */''}
              <span class="mt__date">${esc(fmtDate(m.date, { weekday: true }) || 'Date to be confirmed')}</span>
            </header>
            <div class="mt__sides${m.played ? '' : ' is-fixture'}">
              ${side(home, hs, m.weAreHome)}
              ${m.played ? '' : '<span class="mt__v" aria-hidden="true">v</span>'}
              ${side(away, as, !m.weAreHome)}
            </div>
            ${!m.played
    ? `<p class="mt__note${m.awaitingScore ? ' is-flag' : ''}">${m.awaitingScore
      ? 'Waiting on the score'
      : m.kick ? `Kick-off ${esc(m.kick)}` : 'Kick-off to be confirmed'}</p>`
    : m.isWalkover
    ? `<p class="mt__note is-flag">Awarded · walkover</p>`
    : m.decidedOnPenalties
      ? `<p class="mt__note is-flag">Level after ninety · ${m.shootout
        ? esc(`${m.shootout.won ? 'won' : 'lost'} ${m.shootout.us}-${m.shootout.them} on penalties`)
        : 'decided on penalties'}</p>`
      : scorers.length ? `<p class="mt__scorers">${scorers.map((s) => esc(s)).join(', ')}</p>` : ''}
            ${/* Sits alongside the scorers rather than instead of them: a friendly
                  has both a scoreline and a caveat, and the walkover branch above
                  is an either/or because a walkover has no scorers to print. */
    m.played && m.friendly ? `<p class="mt__note is-flag">${esc(FRIENDLY_FLAG)}</p>` : ''}
            <footer class="mt__foot">
              <span>${esc(shortComp(m.competition))}</span>
              <span class="mt__where">${m.weAreHome ? 'Home' : 'Away'}${m.played && hasReport ? ' · Report' : ''}</span>
            </footer>
          </article>
        </li>`;
  };

  /* ================= HERO ================= */
  const hero = `<section class="mt-hero" aria-labelledby="mt-h">
      <div class="wrap mt-hero__grid">
        <div>
          ${/* Follows the season bar below. It named one season above a
               filter that can show any of them. */''}
          <p class="eyebrow"><i class="eyebrow__dash" aria-hidden="true"></i> Matchday ·
            <span data-hero-season>${esc(VIEWS[DEFAULT].label)}</span></p>
          <h1 class="mt-hero__title" id="mt-h">Results<span class="volt">.</span></h1>
          <p class="mt-hero__lede">Every match ${esc(CLUB.name)} has played, across league and cups.
            Filter by competition, by home or away, or by how it finished.</p>
        </div>
        ${/* Follows the season bar. These were the club's career totals under
             an eyebrow naming one season, so 26/27 read "Played 33, Won 29,
             Scored 137" for a season with no results in it. */''}
        <dl class="mt-tally glassbox" data-hero-tally${VIEWS.map((v) => {
    const sm = teamSummary(v.competitive);
    return ` data-tally-${v.id}="${attr([sm.played, sm.won, sm.goalsFor].join(','))}"`;
  }).join('')}>
          <div><dt>Played</dt><dd>${esc(teamSummary(VIEWS[DEFAULT].competitive).played)}</dd></div>
          <div><dt>Won</dt><dd>${esc(teamSummary(VIEWS[DEFAULT].competitive).won)}</dd></div>
          <div><dt>Scored</dt><dd>${esc(teamSummary(VIEWS[DEFAULT].competitive).goalsFor)}</dd></div>
        </dl>
      </div>
    </section>`;

  /* ================= 01 THE RECORD =================
     One panel per season plus one for every season together. It used to be a
     single set of career figures under a rail reading "25/26 · every
     competition", which is a claim about one season sitting on top of totals
     from all of them. */
  const recordPanel = (v) => {
    const sum = teamSummary(v.competitive);
    if (!sum.played) {
      /* A season can hold a friendly and no competitive match, which is
         exactly where 26/27 stands in August. Saying "no match has been
         played" beside a result on the same page would be wrong, so it says
         which kind is missing. */
      const f = (v.friendlies || []).length;
      return `<p class="mt-rec__none">No ${esc(v.label)} competitive match has been played yet${f
    ? `, though ${f === 1 ? 'a friendly has' : `${f} friendlies have`} been`
    : ''}. The record fills in here as results come in.
          ${f ? esc(FRIENDLY_NOTE_SHORT) : ''}</p>`;
    }
    const wdl = Math.max(1, sum.won + sum.drawn + sum.lost);
    /* A season holding both kinds shows figures for one of them. The count
       above says "competitive"; this says what was left out, in the same
       breath as the walkover line below and for the same reason. */
    const fr = (v.friendlies || []).length;
    /* From the competitive matches, like every figure beside it. It read the
       season's whole list, so 26/27's record of one League Eight win named
       the 4-1 pre-season friendly against BPR as its biggest win. A friendly
       counts towards no record. */
    const big = v.competitive.filter((m) => m.countsGoals)
      .slice().sort((a, b) => (b.ourGoals - b.theirGoals) - (a.ourGoals - a.theirGoals))[0];
    /* .rv earns its place: `.mt-rec.is-in .mt-rec__bar li` is what gives the
       won/drawn/lost segments their width. Without it the bar is empty. */
    return `<div class="mt-rec rv">
          <ol class="mt-rec__bar" aria-label="Results across every competition">
            <li class="mt-rec__w" style="--w:${((sum.won / wdl) * 100).toFixed(1)}%"><span class="sr-only">Won ${esc(sum.won)}</span></li>
            ${sum.drawn ? `<li class="mt-rec__d" style="--w:${((sum.drawn / wdl) * 100).toFixed(1)}%"><span class="sr-only">Drawn ${esc(sum.drawn)}</span></li>` : ''}
            ${sum.lost ? `<li class="mt-rec__l" style="--w:${((sum.lost / wdl) * 100).toFixed(1)}%"><span class="sr-only">Lost ${esc(sum.lost)}</span></li>` : ''}
          </ol>
          <ul class="mt-rec__key">
            <li><i class="mt-sw mt-sw--w"></i><b>${esc(sum.won)}</b> won</li>
            <li><i class="mt-sw mt-sw--d"></i><b>${esc(sum.drawn)}</b> drawn</li>
            <li><i class="mt-sw mt-sw--l"></i><b>${esc(sum.lost)}</b> lost</li>
            <li><i class="mt-sw mt-sw--g"></i><b>${esc(sum.goalsFor)}-${esc(sum.goalsAgainst)}</b> goals</li>
          </ul>
          ${big ? `<p class="mt-rec__note">Biggest win: <b>${esc(big.ourGoals)}-${esc(big.theirGoals)}</b>
            ${big.weAreHome ? 'at home to' : 'away at'} ${esc(shortClub(big.opponent))},
            ${esc(fmtDate(big.date, { long: true }))}.
            ${sum.walkovers ? `${esc(sum.walkovers)} of the ${esc(sum.played)} were awarded as walkovers and carry no score.` : ''}</p>` : ''}
          ${fr ? `<p class="mt-rec__note">These figures are competitive matches only.
            ${fr === 1 ? 'One friendly was' : `${esc(fr)} friendlies were`} also played.
            ${esc(FRIENDLY_NOTE_SHORT)}</p>` : ''}
        </div>`;
  };

  /* ---- The same season, split by competition ----
     MOVED HERE FROM /league.html, at the club's request, and then folded
     into the record band rather than left standing beside it. As its own
     band it put a SECOND season bar and a SECOND competition control on a
     page that already had one of each, and its per-competition list of
     results was the match list below printed again. Three ways to read the
     same afternoon is not three features.

     So it is one more grain of the record it belongs to: the won-drawn-lost
     bar above is the season, this is the season by competition, and the list
     below is the matches. One season bar governs all three.

     Competitive only, like every figure beside it: pre-season is not a
     competition the club entered, and counting it is what made this band
     read as all friendlies on the first League Eight weekend. */
  const compRecord = (v) => {
    const list = byCompetition((v.competitive || []).filter((m) => m.played));
    if (list.length < 2) return '';
    const COLS = [['played', 'P', 'Played'], ['won', 'W', 'Won'], ['drawn', 'D', 'Drawn'],
      ['lost', 'L', 'Lost'], ['goalsFor', 'GF', 'Goals for'],
      ['goalsAgainst', 'GA', 'Goals against'], ['cleanSheets', 'CS', 'Clean sheets']];
    return `<div class="mt-comps rv">
          <h3 class="mt-comps__h">By competition</h3>
          <div class="mt-comps__wrap">
            <table class="mt-comps__t">
              <caption class="sr-only">The club's record in each competition
                it entered in ${esc(v.label)}. A walkover counts as played and won with no goals.</caption>
              <thead><tr><th scope="col">Competition</th>
                ${COLS.map(([, s, long]) => `<th scope="col"><abbr title="${attr(long)}">${esc(s)}</abbr></th>`).join('')}
              </tr></thead>
              <tbody>
                ${list.map((cp) => `<tr>
                  <th scope="row">${esc(cp.competition)}</th>
                  ${COLS.map(([k]) => `<td>${esc(cp[k])}</td>`).join('')}
                </tr>`).join('\n                ')}
              </tbody>
            </table>
          </div>
          <p class="mt-comps__note">The club's own record. It counts a walkover as played and won
            with no goals, which is why these figures and the league's own table agree on points
            and not always on goals. Every match is listed below, filterable by competition.</p>
        </div>`;
  };

  const recordBand = `<section class="sec mt-record" id="comps" aria-labelledby="mt-rec-h">
      <div class="wrap">
        ${rail(1, 'The record', 'League and cups')}
        <h2 class="h2 rv" id="mt-rec-h">How it all <span class="volt">finished.</span></h2>
        ${seasonBar(VIEWS, DEFAULT, matchNote, { esc, attr })}
        ${seasonPanels(VIEWS, DEFAULT, (v) => recordPanel(v) + compRecord(v), { attr })}
      </div>
    </section>`;

  /* ================= 02 THE MATCHES =================
     Every filter is a jump link until the script promotes it, and every card
     ships visible, so a blocked script leaves the full list in date order. */
  /* PLAYED, WAITING FOR A SCORE.
     A fixture whose date has been and gone is not upcoming any more, and with
     no score on it, it is not a result either: it used to leave the website
     entirely the morning after the match and stay gone until somebody opened
     the panel. It sits at the top of the results now, saying plainly that the
     scoreline has not been entered rather than pretending the game did not
     happen. It counts towards nothing: every figure on this site is derived
     from played matches, and this is not one. */
  const awaiting = d.awaiting || [];
  const awaitingBand = awaiting.length ? `<section class="sec mt-awaiting" aria-labelledby="mt-aw-h">
      <div class="wrap">
        ${rail(2, 'Just played', `${awaiting.length} awaiting a score`)}
        <h2 class="h2 rv" id="mt-aw-h">Played, not yet <span class="volt">counted.</span></h2>
        <p class="mt-lede rv">${awaiting.length === 1 ? 'This match has' : 'These matches have'} been
          played and the scoreline has not been entered yet. Nothing on the site counts
          ${awaiting.length === 1 ? 'it' : 'them'} until it is.</p>
        <ul class="mt-grid rv">
          ${awaiting.map((m, i) => card(m, i)).join('\n          ')}
        </ul>
      </div>
    </section>` : '';

  const listBand = `<section class="sec mt-list" id="matches" aria-labelledby="mt-list-h">
      <div class="wrap">
        ${/* Follows the season bar: the grid below it is filtered. */''}
        ${rail(awaiting.length ? 3 : 2, 'Every match', `${VIEWS[DEFAULT].matches.length} played`)
    .replace('<span class="xrail__r">', '<span class="xrail__r" data-played-count>')}
        <h2 class="h2 rv" id="mt-list-h">Match by <span class="volt">match.</span></h2>

        <div class="mt-filters rv">
          ${chipRow('Competition', (() => {
    const inView = (v, name) => v.matches.filter((m) => name === null || m.competition === name).length;
    const counts = (name) => VIEWS.map((v) => ` data-n-${v.id}="${attr(inView(v, name))}"`).join('');
    const v0 = VIEWS[DEFAULT];
    return [
      { label: 'All competitions', value: 'all', n: inView(v0, null), counts: counts(null) },
      ...comps.map((c) => ({
        label: c.short, value: c.key, n: inView(v0, c.name),
        counts: counts(c.name), hidden: !inView(v0, c.name),
      })),
    ];
  })(), 'comp')}
          <div class="mt-filters__row">
            ${/* Venue and result counts are the selected season's too. A
                 filter's own count is a promise about what pressing it finds. */''}
            ${chipRow('Venue', (() => {
    const n = (v, pred) => v.matches.filter(pred).length;
    const c = (pred) => VIEWS.map((v) => ` data-n-${v.id}="${attr(n(v, pred))}"`).join('');
    const v0 = VIEWS[DEFAULT];
    const home = (m) => m.weAreHome;
    const away = (m) => !m.weAreHome;
    return [
      { label: 'Home and away', value: 'all' },
      { label: 'Home', value: 'home', n: n(v0, home), counts: c(home), hidden: !n(v0, home) },
      { label: 'Away', value: 'away', n: n(v0, away), counts: c(away), hidden: !n(v0, away) },
    ];
  })(), 'venue')}
            ${chipRow('Result', (() => {
    /* COUNTED OVER THE SAME LIST THE FILTER ACTS ON, which is `matches` and
       not `competitive`. These were a teamSummary of the competitive list, so
       "Wins 29" sat above a press that produced thirty cards: every card in
       this grid carries data-result, the friendly included, because the grid
       lists friendlies. The record band above counts `competitive` and now
       says so; a chip is a promise about what pressing it finds. */
    const n = (v, o) => v.matches.filter((m) => m.outcome === o).length;
    const c = (o) => VIEWS.map((v) => ` data-n-${v.id}="${attr(n(v, o))}"`).join('');
    const v0 = VIEWS[DEFAULT];
    return [
      { label: 'Any result', value: 'all' },
      { label: 'Wins', value: 'wins', n: n(v0, 'W'), counts: c('W'), hidden: !n(v0, 'W') },
      { label: 'Draws', value: 'draws', n: n(v0, 'D'), counts: c('D'), hidden: !n(v0, 'D') },
      { label: 'Losses', value: 'losses', n: n(v0, 'L'), counts: c('L'), hidden: !n(v0, 'L') },
    ];
  })(), 'result')}
          </div>
        </div>

        <p class="mt-count rv" data-match-count>${esc(played.length)} matches</p>
        <ul class="mt-grid rv" data-match-grid>
          ${played.map(card).join('\n          ')}
        </ul>
        <p class="mt-empty" data-match-empty hidden>No match matches those filters.</p>
      </div>
    </section>`;

  /* ================= FIXTURES PAGE ================= */
  const next = upcoming[0];
  const fixHero = `<section class="mt-hero" aria-labelledby="fx-h">
      <div class="wrap mt-hero__grid">
        <div>
          <p class="eyebrow"><i class="eyebrow__dash" aria-hidden="true"></i> Still to play · ${esc(d.nextSeason)}</p>
          <h1 class="mt-hero__title" id="fx-h">Fixtures<span class="volt">.</span></h1>
          <p class="mt-hero__lede">Every game still to come. As soon as a result is entered the
            match moves across to <a href="/results.html">results</a>, so this page only ever shows
            what has yet to be played.</p>
        </div>
        ${upcoming.length ? `<dl class="mt-tally glassbox">
          <div><dt>Still to play</dt><dd>${esc(upcoming.length)}</dd></div>
          <div><dt>At home</dt><dd>${esc(upcoming.filter((m) => m.weAreHome).length)}</dd></div>
          <div><dt>Away</dt><dd>${esc(upcoming.filter((m) => !m.weAreHome).length)}</dd></div>
        </dl>` : ''}
      </div>
    </section>`;

  /* Competitions the fixture list actually contains. Right now that is one,
     pre-season, so no tab row is drawn: a filter offering a single option is
     furniture. Once league and cup dates land it appears on its own, and the
     venue row comes with it. */
  const fixComps = [...new Set(upcoming.map((m) => m.competition))]
    .map((name) => ({ name, key: key(name), short: shortComp(name), n: upcoming.filter((m) => m.competition === name).length }));

  const fixFilters = fixComps.length > 1 ? `<div class="mt-filters rv">
          ${chipRow('Competition', [
    { label: 'All competitions', value: 'all', n: upcoming.length },
    ...fixComps.map((c) => ({ label: c.short, value: c.key, n: c.n })),
  ], 'comp')}
          <div class="mt-filters__row">
            ${chipRow('Venue', [
    { label: 'Home and away', value: 'all' },
    { label: 'Home', value: 'home', n: upcoming.filter((m) => m.weAreHome).length },
    { label: 'Away', value: 'away', n: upcoming.filter((m) => !m.weAreHome).length },
  ], 'venue')}
          </div>
        </div>
        <p class="mt-count rv" data-match-count>${esc(upcoming.length)} fixtures</p>` : '';

  const fixBand = `<section class="sec mt-fixtures" id="fixtures" aria-labelledby="fx-list-h">
      <div class="wrap">
        ${rail(1, 'The calendar', upcoming.length ? `${upcoming.length} to play` : 'Nothing scheduled')}
        <h2 class="h2 rv" id="fx-list-h">What comes <span class="volt">next.</span></h2>
        ${next ? `<p class="mt-lede rv">Next up is ${next.weAreHome ? '' : 'away at '}${esc(shortClub(next.opponent))}${next.weAreHome ? ' at home' : ''}${
  fmtDate(next.date, { weekday: true, long: true })
    ? `, ${esc(fmtDate(next.date, { weekday: true, long: true }))}`
    : ', date to be confirmed'}.</p>` : ''}
        ${fixFilters}
        ${upcoming.length ? `<ul class="mt-grid rv" data-match-grid>
          ${upcoming.map(card).join('\n          ')}
        </ul>
        <p class="mt-empty" data-match-empty hidden>No fixture matches those filters.</p>` : `<div class="mt-none rv">
          <p class="mt-none__k">${esc(d.divisionOf(d.nextSeason))} · ${esc(d.nextSeason)}</p>
          <p class="mt-none__t">No fixtures on the calendar yet.</p>
          <p class="mt-none__b">As soon as dates are confirmed they appear here, and each one moves
            across to the results page once it has been played.</p>
        </div>`}
      </div>
    </section>`;

  /* ---- Put it in a phone -------------------------------------------------
     Everything above requires somebody to come and look. The feed is a
     SUBSCRIPTION, which is the whole point: a phone re-reads it, so a fixture
     the club cancels in the panel leaves the calendar on the next publish
     rather than sending somebody to a ground on a Sunday morning.

     `webcal://` is what makes one press subscribe rather than download a file
     the reader then has to find. It is the same address over the same TLS;
     only the scheme differs, and a calendar app is what registers it. The
     https link is beside it because a browser with nothing registered would
     do nothing at all, and a dead button is worse than two buttons.

     The two hours and the all-day fallback are explained HERE, where somebody
     is deciding whether to subscribe, and not in each entry's description -
     that is read on a lock screen by somebody who only wanted to know where
     to be. */
  const calBand = mode === 'fixtures' && upcoming.length ? `<section class="sec mt-cal" aria-labelledby="fx-cal-h">
      <div class="wrap">
        ${rail(2, 'In your calendar', `${upcoming.length} ${upcoming.length === 1 ? 'date' : 'dates'}`)}
        <h2 class="h2 rv" id="fx-cal-h">Put it in your <span class="volt">phone.</span></h2>
        <p class="mt-lede rv">Subscribe once and every fixture appears in your calendar, with the
          ground and the kick-off. It updates itself, so a match called off stops being in there.</p>
        <p class="mt-cal__btns rv">
          ${/* The address is CLUB.site with the scheme swapped, never a host
               field of its own: every share card on this site pointed at
               `co.ukundefined` for weeks because a drawer read a `CLUB.url`
               that does not exist. One source, and the guard would catch it
               if it ever stopped resolving. */''}
          <a class="btn btn--volt" href="${attr(`${CLUB.site.replace(/^https?:/, 'webcal:')}/fixtures.ics`)}">Subscribe to the fixtures</a>
          <a class="btn btn--ghost" href="/fixtures.ics" download>Download the file instead</a>
        </p>
        <p class="mt-cal__note rv">Each match is held for two hours. Sunday-league returns do not
          record a final whistle, so that is the convention rather than a measurement, and a fixture
          whose kick-off has not been confirmed is held as an all-day entry rather than guessed at.</p>
      </div>
    </section>` : '';

  /* ================= CTA ================= */
  const ctaBand = mode === 'fixtures'
    ? `<section class="sec sec--cta mt-cta" aria-labelledby="mt-cta-h">
      <div class="wrap">
        <div class="cta2">
          <span class="cta2__glow" aria-hidden="true"></span>
          <img class="cta2__badge" src="${STAR}" alt="Sue’s Angels FC star" width="500" height="620" loading="lazy" decoding="async" aria-hidden="true" />
          <div class="cta2__glass glassbox rv">
            <p class="eyebrow cta2__eyebrow">Been and gone</p>
            <h2 class="h2" id="mt-cta-h">Every match already <span class="volt">played.</span></h2>
            <p class="cta2__sub">Thirty-three results across league and cups, filterable by
              competition, venue and how each one finished.</p>
            <div class="cta2__btns">
              <a class="btn btn--volt" href="/results.html">See the results ${ARROW}</a>
              <a class="btn btn--ghost" href="/champions.html">The title-winning season</a>
            </div>
          </div>
        </div>
      </div>
    </section>`
    : `<section class="sec sec--cta mt-cta" aria-labelledby="mt-cta-h">
      <div class="wrap">
        <div class="cta2">
          <span class="cta2__glow" aria-hidden="true"></span>
          <img class="cta2__badge" src="${STAR}" alt="Sue’s Angels FC star" width="500" height="620" loading="lazy" decoding="async" aria-hidden="true" />
          <div class="cta2__glass glassbox rv">
            <p class="eyebrow cta2__eyebrow">${esc(d.titleSeason)} · Champions</p>
            <h2 class="h2" id="mt-cta-h">Thirty-three matches, one <span class="volt">title.</span></h2>
            <p class="cta2__sub">The whole season, told properly: the unbeaten league run, the
              numbers behind it, and the players who did it.</p>
            <div class="cta2__btns">
              <a class="btn btn--volt" href="/champions.html">The title-winning season ${ARROW}</a>
              <a class="btn btn--ghost" href="/stats.html">Player stats</a>
            </div>
          </div>
        </div>
      </div>
    </section>`;

  const isFixtures = mode === 'fixtures';

  /* ---- THE CUP DRAWS, THE WHOLE WAY DOWN ----
     The league publishes each cup as a full bracket, and two things the club
     kept asking are already in it: a tie is printed "home -v- away", so which
     side we are on is read rather than inferred, every round to the final;
     and a side reading "Winner of Tie N" is a branch, so every club that could
     arrive in a round can be listed by walking it.

     A LIST OF FIFTY IS NOT A LIST SOMEBODY READS, so a round with more than
     eight opens on a count and a details element. The early rounds, which are
     the ones anybody is actually looking for, are open on the page.

     The draw is not a fixture. It says what is possible, not what is booked,
     so the band says so and the fixture list above it stays the authority on
     dates. */
  const cupData = d.cups || null;
  const cupBand = isFixtures && cupData && (cupData.cups || []).length ? (() => {
    /* A ROUND THE CLUB HAS ALREADY PLAYED CARRIES ITS SCORELINE.

       Joined on evidence rather than typed beside the draw: a round is
       matched to a stored match when the competition is this cup and the
       opponent is one the round could be against. A round with more than one
       possible opponent cannot be matched to anything, which is right - that
       is a round nobody has reached yet.

       The score is written the way the club reads it, ours first, whichever
       side of the draw we were on. The 0-4 at Peps All Stars is a 4-0 win to
       read, and printing the draw's own orientation would have the winning
       club looking beaten. */
    const cupTie = (cupName, round) => {
      if (round.opponents.length !== 1) return null;
      const them = round.opponents[0].name;
      const m = (d.played || []).find((x) => String(x.competition || '') === cupName
        && String(x.opponent || '') === them);
      if (!m || m.kind === 'walkover') return null;
      const us = isUs(m.home) ? m.hs : m.as;
      const they = isUs(m.home) ? m.as : m.hs;
      if (!Number.isFinite(us) || !Number.isFinite(they)) return null;
      return {
        us, they, won: us > they, lost: us < they, href: `/matches/${m.slug}.html`,
        /* THE CLUB'S OWN SHOOTOUT WINS OVER THE LEAGUE'S. Both hold one now -
           the league prints it in its results table and the record carries it
           since the club could enter it - and the club's record is the one
           the rest of the site is derived from, so it is the one printed
           here. The suite fails if the two ever disagree, because two
           sources for one fact that nobody compares is how a site comes to
           say different things on two pages. */
        pens: m.shootout || null,
      };
    };

    const blocks = cupRoutes(cupData, CLUB.name).filter((c) => c.rounds.length).map((cup) => {
      const rows = cup.rounds.map((r, i) => {
        /* The round the club went out in is the last one listed, so it is the
           only one that can be it. Said here rather than left to the stored
           match, because a shootout is not in a match record: the Juizo tie
           is a 0-0 and the record will always read as a draw. */
        const gone = cup.knockedOut && i === cup.rounds.length - 1 ? cup.knockedOut : null;
        const many = r.opponents.length > 8;
        const chip = (o) => `<li class="cup-chip${o.where === 'same' ? ' is-us' : ''}">
                <b>${esc(o.name)}</b><i>${esc(o.division || 'Not in the eleven tables')}</i>
              </li>`;
        const chips = r.opponents.map(chip).join('\n              ');
        const list = `<ul class="cup-chips">\n              ${chips}\n            </ul>`;
        /* WHO IS PLAYING WHO TO GET HERE, which the flat list of names could
           not say. The division and the same-division mark are taken off the
           opponents the round already carries, so the path cannot describe a
           club differently from the list it replaces - and `cupRoutes` has
           already pruned the knocked out from that list.

           It REPLACES the chips rather than sitting beside them, because its
           leaves are the same clubs: printing both would name every one of
           them twice. */
        const bySide = new Map(r.opponents.map((o) => [o.name, o]));
        const named = (nm) => chip(bySide.get(nm) || { name: nm, division: '', where: '' });
        /* A LADDER, NOT A TREE. The same facts drawn as nesting put each round
           one step further right under a rail of its own, so four clubs took
           three indents, three hairlines and four card widths - the club's
           word for it was messy, and it is: the indentation encodes depth,
           which is the one thing the round names already say. Flattened by
           depth and reversed, it is the order the football happens in, every
           card the same width, one rail. */
        const byDepth = [];
        /* WHO THE WINNER THEN PLAYS IS A FACT ABOUT THE TIE, not about the
           round: the other side of the draw has two ties in one round and
           they lead to different clubs, so a sentence hung off the step
           would send one of them to the wrong opponent. It is the named
           club on the other side of the PARENT tie. */
        const playsOn = new Map();
        const walk = (n, d) => {
          if (!n) return;
          (byDepth[d] = byDepth[d] || []).push(n);
          const mine = n.sides.filter((sd) => sd.club).map((sd) => sd.club);
          n.sides.forEach((sd) => {
            if (sd.club) return;
            playsOn.set(sd.under, mine);
            walk(sd.under, d + 1);
          });
        };
        walk(r.path, 0);
        const tieRow = (n) => {
          const who = n.sides.filter((sd) => sd.club).map((sd) => sd.club);
          /* Both sides still to be decided: the clubs are a step below, so the
             row says what happens here rather than shipping an empty list. */
          if (!who.length) return '<p class="cup-step__w">The winners of those two meet here.</p>';
          /* Nothing where the parent names nobody - both its sides are still
             to be decided, and that step's own line already says the two
             winners meet there. Printing it per tie would say the same thing
             twice and then a third time. */
          const next = playsOn.get(n) || [];
          const then = next.length
            ? `<p class="cup-step__n">The winner plays ${esc(next.join(' or '))}.</p>` : '';
          return `<ul class="cup-step__t${who.length > 1 ? ' cup-step__t--2' : ''}">${who.map((nm, k) => (k
            ? '<li class="cup-step__v">v</li>' : '') + named(nm)).join('')}</ul>${then}`;
        };
        const path = r.path ? `<p class="cup-path__h">Who has to beat whom to get here, earliest round first.</p>
            <ol class="cup-path">${[...byDepth].reverse().map((lvl) => `
              <li class="cup-step">
                <p class="cup-tie__r">${esc(lvl[0].round)}</p>
                ${lvl.map(tieRow).join('\n                ')}
              </li>`).join('')}
            </ol>` : '';
        const body = path || list;
        const n = r.opponents.length;
        const tie = cupTie(cup.name, r);
        const state = gone ? ' is-lost' : tie ? (tie.won ? ' is-won' : tie.lost ? ' is-lost' : ' is-drawn') : '';
        const shot = (tie && tie.pens) || (gone && gone.pens) || null;
        const pens = shot
          ? `<span class="cup-score is-pens"><b>${esc(`${shot.us}-${shot.them}`)}</b>
                <i>${esc(shot.won ? 'Won on penalties' : 'Lost on penalties')}</i></span>` : '';
        return `<li class="cup-round${state}">
            <p class="cup-round__h">
              <span class="cup-round__r">${esc(r.round)}</span>
              <span class="cup-ha${r.neutral ? ' is-neutral' : r.home ? ' is-home' : ''}">${
    r.neutral ? 'Neutral' : r.home ? 'Home' : 'Away'}</span>
              ${tie ? `<a class="cup-score" href="${attr(tie.href)}">
                <b>${esc(`${tie.us}-${tie.they}`)}</b>
                <i>${esc(tie.won ? 'Won' : tie.lost ? 'Lost' : 'Drawn')}</i>
              </a>` : ''}${pens}
            </p>
            ${many
    ? `<details class="cup-more">
              <summary>${esc(n)} clubs could still reach this round</summary>
              ${body}
            </details>`
    : `${r.decided ? '' : `<p class="cup-round__n">${esc(n === 1 ? 'One club' : `${n} clubs`)} could still reach this round</p>`}
            ${body}`}
          </li>`;
      }).join('\n          ');
      return `<div class="cup-block rv">
          <h3 class="cup-block__h">${esc(cup.name)}</h3>
          ${cup.knockedOut ? `<p class="cup-block__out">Out in the ${esc(cup.knockedOut.round.toLowerCase())}${
  cup.knockedOut.pens ? `, ${esc(`${cup.knockedOut.pens.us}-${cup.knockedOut.pens.them}`)} on penalties` : ''
}. The rest of the bracket is somebody else's.</p>` : ''}
          <ol class="cup-rounds">
            ${rows}
          </ol>
        </div>`;
    }).join('\n        ');
    return `<section class="sec mt-cups" id="cups" aria-labelledby="cup-h">
      <div class="wrap">
        <p class="eyebrow rv"><i class="eyebrow__dash" aria-hidden="true"></i> The cup draws</p>
        <h2 class="h2 rv" id="cup-h">How far it could <span class="volt">go.</span></h2>
        <p class="mt-cups__lede rv">Both brackets, read off the draws the league published. A tie is
          printed home against away, so which side ${esc(CLUB.name)} is on is already decided for every
          round, and every club that could still arrive in a round is listed with the division it plays
          in. A club that has been knocked out is taken off the list, so these are the sides still in
          the way and not the sides that were. A final is played at a neutral ground, so neither club
          is at home in one. A draw is not a fixture: dates are above, and we have to get there.
          A route stops at the round ${esc(CLUB.name)} went out in, because a cup we are out of
          has no next round for it.</p>
        ${blocks}
        <p class="mt-cups__note rv">Divisions as they stood on ${esc(fmtDate(cupData.divisionsAsOf))}.
          ${esc(CLUB.name)} play in League Eight, the eighth of ${esc((cupData.divisions || []).length)}.</p>
      </div>
    </section>`;
  })() : '';

  /* THE LEAGUE'S OWN LIST, LIVE. What this page shows is what the club holds:
     a fixture reaches it when somebody enters it in the panel and publishes,
     and the league can move a kick-off or call a game off in between. So the
     league's own page for the division is one click away, on the page where
     somebody is actually looking for a date.

     Drawn only where there is a division to link to - `d.fulltime` is null
     when no ids are on record - and only where the league is the authority:
     the club's own record is the authority for a cup tie or a friendly, and
     Full-Time's division page carries neither. */
  /* ---- THIS WEEK IN THE CLUB'S HISTORY --------------------------------
     The afternoons the club has had at this time of year before. The window
     is the NEXT FIXTURE'S week, never the build clock's, for the reason set
     out beside `thisWeekInHistory` in stats.mjs: the generated output of this
     site is committed, so a band that read the clock would rewrite its own
     page on every build and show up as a diff on a day nobody touched the
     repository, and on a static site "this week" would quietly mean the week
     of whenever somebody last deployed. Anchored to the fixture it moves when
     the fixture moves, which is a change to real data.

     IT EMPTIES ITSELF. A heading over no matches is worse than no heading,
     and most weeks of the year the club has never played in - so the band is
     absent rather than apologetic, and the same question decides whether it
     draws and what it draws. */
  const weekAnchor = (d.nextFixture && d.nextFixture.iso)
    || played.map((m) => m.iso).filter(Boolean).sort().pop() || '';
  const weekBack = isFixtures ? [] : thisWeekInHistory(d.matches, weekAnchor);
  const weekBand = weekBack.length ? `<section class="sec mt-week" aria-labelledby="mt-week-h">
      <div class="wrap">
        ${rail(4, 'This week', `${weekBack.length} match${weekBack.length === 1 ? '' : 'es'}`)}
        <h2 class="h2" id="mt-week-h">This week in the club's history<span class="volt">.</span></h2>
        <p class="mt-week__lede">The same few days of the year, in the seasons before. Taken from the
          week of ${esc(fmtDate(weekAnchor))}${d.nextFixture && d.nextFixture.iso === weekAnchor
    ? ', which is the next match' : ''}.</p>
        <ul class="mt-week__l" role="list">
          ${weekBack.map((m) => `<li class="mt-week__i">
            ${oppBadge(m.opponent, d.badges, 38, 38, 'mt-week__b', true)}
            <a class="mt-week__a" href="/matches/${attr(m.slug || m.id)}.html">
              <span class="mt-week__s">${esc(m.isWalkover ? 'W/O' : m.ourScoreline || '')}</span>
              <span class="mt-week__o">${esc(m.homeAway)} to ${esc(m.opponent)}</span>
            </a>
            <span class="mt-week__m">${esc(fmtDate(m.date))}${m.competition ? ` · ${esc(shortComp(m.competition))}` : ''}</span>
          </li>`).join('\n          ')}
        </ul>
      </div>
    </section>` : '';

  const ft = d.fulltime;
  const liveBand = ft ? `<section class="sec mt-live">
      <div class="wrap">
        <p class="mt-live__p">${esc(isFixtures
    ? 'Cup ties and friendlies are our own record. League dates and kick-offs are the league’s, and it can change them:'
    : 'League results across the division are the league’s own record:')}
          <a class="mt-live__a" href="${attr(isFixtures ? ft.fixtures : ft.results)}" rel="noopener noreferrer" target="_blank">${esc(
    isFixtures ? 'the division’s fixture list on FA Full-Time' : 'the division’s results on FA Full-Time')}<span class="sr-only">, opens in a new tab</span></a>.</p>
      </div>
    </section>` : '';

  return {
    body: siteHeader(isFixtures ? '/fixtures.html' : '/results.html')
      + (isFixtures ? fixHero + fixBand + calBand + cupBand
        : hero + recordBand + awaitingBand + listBand + weekBand)
      + liveBand
      + sourceNote(['fulltime', 'surreyfa'])
      + ctaBand,
    bodyClass: `is-home is-sub is-matches${isFixtures ? ' is-fixtures' : ''}`,
    css: 'home.css',
    shell: 'home',
    preMain: sitePreMain(),
    footerHtml: siteFooter(),
    schema: [{
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: `${isFixtures ? 'Fixtures' : 'Results'} · ${CLUB.name}`,
      breadcrumb: {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${CLUB.site}/` },
          { '@type': 'ListItem', position: 2, name: isFixtures ? 'Fixtures' : 'Results',
            item: `${CLUB.site}/${isFixtures ? 'fixtures' : 'results'}.html` },
        ],
      },
    }],
  };
}

export const results = (d) => matchesPage(d, 'results');
export const fixtures = (d) => matchesPage(d, 'fixtures');
