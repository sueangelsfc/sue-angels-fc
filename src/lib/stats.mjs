/* ==========================================================================
   DERIVED STATISTICS ENGINE
   Every published number is computed here from match records. Nothing is
   hard-coded on a page, so two pages can never disagree about the same fact.

   THIS FILE IS SERVER-SIDE. The header used to say it was shared verbatim
   with the browser "which is why it is dependency-free", and that has not
   been true for some time: nothing shipped to a page imports it, the public
   scripts filter the DOM against markup the generator already wrote, and
   where the panel needs one of these rules it carries its own copy which
   panel-vs-site.mjs reconciles against this one. A comment forbidding an
   import for a reason that no longer holds is a comment that makes somebody
   duplicate a rule instead.
   ========================================================================== */
import { cameOn as subsCameOn, minutesPlayed, FULL_MATCH } from './subs.mjs';
import { clubIdentity } from './club-name.mjs';
import { isPlaying } from './squad-status.mjs';

export const US = "Sue's Angels FC";
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
export const isUs = (name) => {
  const n = norm(name);
  return n.includes('suesangels') || n === 'sueangels';
};

/* Accents are folded to their base letter BEFORE the non-alphanumeric sweep.
   Without that step "Frazier-Isaías" lost the í entirely and published as
   frazier-isa-as-osunkoya, which is a mangled URL for the club's top scorer.
   NFD splits a letter from its combining mark so the mark alone can go. */
export const slugify = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/* ---- Dates ------------------------------------------------------------
   Stored dates look like "31 May 26" or "05 Jun 2026". Parse to ISO so
   sorting and schema.org output are unambiguous. */
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

export function parseDate(str) {
  if (!str) return null;
  const m = String(str).trim().match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{2,4})$/);
  if (!m) {
    const d = new Date(str);
    return Number.isNaN(+d) ? null : d;
  }
  const day = +m[1];
  const mon = MONTHS[m[2].toLowerCase()];
  let year = +m[3];
  if (year < 100) year += 2000;
  if (mon === undefined) return null;
  return new Date(Date.UTC(year, mon, day, 11, 0, 0));
}

export const toISO = (str) => {
  const d = parseDate(str);
  return d ? d.toISOString().slice(0, 10) : null;
};

/* HOW FAR LONDON IS AHEAD OF UTC AT AN INSTANT, in minutes: 60 in summer, 0
   in winter. Asked of Intl rather than worked out from the calendar, so the
   last Sunday of March and October need no rule of our own. A runtime with no
   time-zone data answers 0, which is the old behaviour rather than a throw. */
function londonOffset(ms) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(ms));
    const at = new Date(ms);
    let diff = (Number(parts.find((p) => p.type === 'hour').value) * 60
      + Number(parts.find((p) => p.type === 'minute').value))
      - (at.getUTCHours() * 60 + at.getUTCMinutes());
    if (diff > 720) diff -= 1440;
    if (diff < -720) diff += 1440;
    return diff;
  } catch {
    return 0;
  }
}

/* THE KICK-OFF AS AN INSTANT, and a kick-off is UK time. This used to set the
   hours in UTC, so from April to October every one was an hour late: the
   11:00 against Haydons Park was stored as noon, the home page's countdown
   ran an hour long and the fixture's structured data told search engines the
   wrong time. The date and the time are read as the clock at the ground. */
export function isoDateTime(dateStr, kick) {
  const d = parseDate(dateStr);
  if (!d) return null;
  const [h, min] = String(kick || '11:00').split(':').map(Number);
  const wall = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(),
    Number.isFinite(h) ? h : 11, Number.isFinite(min) ? min : 0, 0, 0);
  return new Date(wall - londonOffset(wall) * 60000).toISOString();
}

export function fmtDate(str, opts = {}) {
  const d = parseDate(str);
  if (!d) return str || '';
  return d.toLocaleDateString('en-GB', {
    weekday: opts.weekday ? 'short' : undefined,
    day: 'numeric',
    month: opts.long ? 'long' : 'short',
    year: opts.year === false ? undefined : 'numeric',
    timeZone: 'UTC',
  });
}

/* A season runs Sep-May, so Jul-Aug belongs to the season about to start.
   THE CLUB SETS THIS BOUNDARY AND IT IS 1 JULY: anything from 1 July 2026 is
   26/27. It read `m >= 5`, which put the whole of June in the season ahead.
   No match on the record is dated in June, so nothing moved when this was
   corrected - which is exactly why it was worth correcting now rather than
   discovering it on the first June friendly, when it would have filed a
   match under the wrong season and taken a player's tenure with it. */
/* 1st, 2nd, 3rd, and the three places that used to answer this question.
   home.mjs and player.mjs each carried an identical copy and this file needed
   a third for the match page's standing, which is three chances to disagree
   about what 11th is called. One definition, and the two templates import it. */
export const ordinal = (n) => {
  const v = n % 100;
  return `${n}${['th', 'st', 'nd', 'rd'][(v - 20) % 10] || ['th', 'st', 'nd', 'rd'][v] || 'th'}`;
};

export function seasonOf(dateStr) {
  const d = parseDate(dateStr);
  if (!d) return null;
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const start = m >= 6 ? y : y - 1; // July onwards starts the next season
  return `${String(start).slice(2)}/${String(start + 1).slice(2)}`;
}

/* ---- Match normalisation ----------------------------------------------
   Three kinds of completed match exist in the records, and they count
   differently. Getting this wrong is what made a derived league table
   disagree with the published one:

     score     played; goals count toward GF/GA
     walkover  played and awarded to us; 3 points, but NO goals are added,
               which is exactly how the official table treats them
     penalty   played; hs/as is the NORMAL-TIME score (a draw), and the tie
               was settled on penalties. The shootout rides on `phs`/`pas`
               where the club recorded one, and it is NOT folded into the
               result: a tie won on penalties is a draw in the official
               table, so it stays a draw here. A record with no shootout is
               shown as decided on penalties with no winner claimed.
*/
/* ==========================================================================
   A FRIENDLY IS NOT A COMPETITIVE MATCH

   Pre-season friendlies stand on their own. They are real games, they get a
   report and a page and a place in the results list, and they count towards
   nothing: not the club's played-won-drawn-lost, not a player's goals or
   appearances, not a club record, not form.

   The reason is that they are not comparable. A friendly is arranged to give
   minutes to whoever needs them, the opposition may be two divisions away,
   and rolling substitutions mean a team sheet is not an eleven. Adding one to
   a league season's figures makes every one of them mean slightly less, and a
   pre-season goal against a side the club will never be drawn against is not
   the same thing as one in League Eight.

   Named off the competition rather than a flag on the record, because that is
   what the club actually types and there is nowhere else it would be kept in
   step. Anything calling itself a friendly is one; everything else, league or
   cup, is competitive.
   ========================================================================== */
export const isFriendly = (m) => /friendly|friendlies/i.test(String(m?.competition || ''));
export const isCompetitive = (m) => !isFriendly(m);

/* ==========================================================================
   IS THIS A LEAGUE MATCH, which is not the same question as "is this League
   Ten".

   Fifteen filters across the site asked `m.competition === CLUB.division`,
   with CLUB.division typed into a constants file as 'League Ten'. That is
   correct until 6 September 2026 and wrong from the first whistle of League
   Eight: every league figure on the site would quietly start counting last
   season's division, and "promoted to League Eight" would read as something
   still to come for as long as the club exists.

   It is the same fault the hard-coded seasons had, and the same fix. The
   question those filters are actually asking is whether a match was a league
   match rather than a cup tie, so that is what they ask now, and the answer
   does not care what the league is called this year or next.

   Named off the competition, because that is what the club types and there is
   nowhere else it would be kept in step. A cup names itself. ========================================================================== */
const CUP_WORD = /\b(cup|trophy|shield|plate|vase|bowl)\b/i;
export const isCup = (m) => !isFriendly(m) && CUP_WORD.test(String(m?.competition || ''));
export const isLeague = (m) => !isFriendly(m) && !CUP_WORD.test(String(m?.competition || ''));

/** A stored shootout as the club reads it, ours first, or null where the
    record holds none. `phs`/`pas` are stored by SIDE like `hs`/`as`, so this
    is the only place that has to know which end the club was at. */
export function shootoutOf(raw, weAreHome) {
  if ((raw && raw.kind) !== 'penalty') return null;
  const h = Number(raw.phs);
  const a = Number(raw.pas);
  if (!Number.isFinite(h) || !Number.isFinite(a) || h === a) return null;
  const us = weAreHome ? h : a;
  const them = weAreHome ? a : h;
  return { us, them, won: us > them };
}

export function normaliseMatch(raw, detail) {
  const home = raw.home || '';
  const away = raw.away || '';
  const weAreHome = isUs(home);
  const opponent = weAreHome ? away : home;
  const hs = Number(raw.hs);
  const as = Number(raw.as);
  const kind = raw.kind || 'fixture';
  const hasScore = Number.isFinite(hs) && Number.isFinite(as);

  const shootout = shootoutOf(raw, weAreHome);
  const isWalkover = kind === 'walkover';
  const isPenalty = kind === 'penalty';
  const played = isWalkover || (hasScore && (kind === 'score' || isPenalty));

  // Walkovers contribute no goals, so they must not touch GF/GA.
  const countsGoals = played && hasScore && !isWalkover;
  const ourGoals = countsGoals ? (weAreHome ? hs : as) : 0;
  const theirGoals = countsGoals ? (weAreHome ? as : hs) : 0;

  let outcome = null;
  if (isWalkover) {
    /* `wo` says which side the tie was awarded to: H-W the home club, A-W the
       away club. It is the record's own field, already carried by all three
       stored walkovers, and it is what the control panel writes when somebody
       picks a club from the "awarded to" list.

       It replaces reading the outcome out of the match report, which could
       only ever produce a win: a walkover AGAINST the club would have been
       recorded as a match with no result at all, silently missing from the
       played column. Three points hung on the phrasing of a sentence. */
    const wo = String(raw.wo || '').trim().toUpperCase();
    if (wo === 'H-W') outcome = weAreHome ? 'W' : 'L';
    else if (wo === 'A-W') outcome = weAreHome ? 'L' : 'W';
    else {
      // Older records carry no `wo`. Fall back to the report's wording rather
      // than assuming, and leave it unset if the wording does not say.
      const said = String(detail?.commentary || '');
      outcome = /awarded a walkover/i.test(said) && /Sue.s Angels/i.test(said) ? 'W' : null;
    }
  } else if (countsGoals) {
    outcome = ourGoals > theirGoals ? 'W' : ourGoals === theirGoals ? 'D' : 'L';
  }

  /* TWO scorelines, because they answer different questions and swapping them
     silently inverts a result.

     `scoreline` is the match as the fixture list writes it: home goals first.
     It is correct ONLY where the two clubs are shown in home-away order
     beside it, as on the results and league pages.

     `ourScoreline` is the match from the club's point of view. Anywhere the
     opponent is named as "v Watford" with no venue beside it, this is the one
     to print: fifteen of the club's thirty matches were away, so the fixture
     form read backwards on every one of them. The biggest win in the club's
     history was showing as "0-12" on the records page. */
  const scoreline = isWalkover ? 'W/O' : hasScore ? `${hs}-${as}` : null;
  const ourScoreline = isWalkover ? 'W/O' : countsGoals ? `${ourGoals}-${theirGoals}` : null;
  const homeAway = weAreHome ? 'Home' : 'Away';

  return {
    id: raw.id,
    slug: raw.id,
    date: raw.date,
    iso: toISO(raw.date),
    isoDateTime: isoDateTime(raw.date, raw.kick),
    kick: raw.kick || detail?.kick || '',
    home, away, hs, as,
    played,
    kind,
    isWalkover,
    decidedOnPenalties: isPenalty,
    /* THE SHOOTOUT, AND IT DOES NOT MOVE THE RECORD.

       `outcome` above is still D, because a cup tie settled on penalties is
       a draw in every official record there is - the league's own table
       counts it as one, so a site that turned it into a win would disagree
       with the figures `npm run verify` is reconciled against, and would
       move a player's won-drawn-lost with it. The shootout is a fact about
       the tie, printed beside the result, never folded into it.

       Blank is a real answer: the Kew Antigua tie of April 2026 is 2-2 with
       no shootout on record, and it is shown as decided on penalties with no
       winner claimed rather than having one invented to fill the field. */
    shootout,
    countsGoals,
    competition: raw.competition || 'League Ten',
    /* Worked out once, here, so a page filtering matches never has to know
       how a friendly is spelled. */
    friendly: isFriendly({ competition: raw.competition || 'League Ten' }),
    venue: raw.venue || detail?.venue || '',
    /* CONFIRMED BY THE LEAGUE, NOT YET DATED. Carried through rather than
       inferred from an empty date: a fixture whose date went missing by
       accident and one the league has not set yet are identical in the data
       and are not the same thing at all. */
    tbc: raw.tbc === true,
    season: seasonOf(raw.date),
    weAreHome,
    opponent,
    opponentSlug: slugify(opponent),
    ourGoals, theirGoals,
    outcome,
    scoreline,
    ourScoreline,
    homeAway,
    detail: detail || null,
    title: isWalkover
      ? `${home} v ${away} (walkover)`
      : hasScore && played
        ? `${home} ${hs}-${as} ${away}`
        : `${home} v ${away}`,
    /* THE DAY THE LEAGUE AWARDED IT, WHICH IS NOT THE DAY OF THE MATCH.
       A walkover is settled before the afternoon it replaces, so for the days
       in between the site reports a future match in the past tense and reads
       as a clock that has gone wrong. The match keeps its own date, because
       that is the round it belongs to and the identity the stored fixture is
       matched on; this is a second, optional fact beside it, and where the
       record does not carry it the note reads exactly as it always has. */
    awardedOn: isWalkover && raw.awardedOn ? raw.awardedOn : '',
    resultNote: isWalkover
      ? `${outcome === 'L' ? 'Conceded as a walkover' : 'Awarded as a walkover'}${
          raw.awardedOn ? ` on ${fmtDate(raw.awardedOn, { long: true })}` : ''}`
      : isPenalty
        /* NAMED WHERE THE CLUB HAS RECORDED IT. The note said only "Decided
           on penalties" because for a long time the record could not hold a
           shootout, and a winner would have been invented. It can, so where
           the figures are there they are said; the Kew Antigua tie of April
           2026 has none and still reads as it did, which is the half of this
           that must not change. A TIE WON ON PENALTIES IS STILL A DRAW in
           `outcome`, here as everywhere: this is a note beside the result and
           never a part of it. */
        ? (shootout
          ? `${shootout.won ? 'Won' : 'Lost'} ${shootout.us}-${shootout.them} on penalties`
          : 'Decided on penalties')
        : null,
  };
}

/* ---- Team summary ----------------------------------------------------- */
/* ==========================================================================
   WHAT A PLAYER COULD HAVE PLAYED IN

   A WALKOVER IS A MATCH THE CLUB PLAYED AND NOBODY APPEARED IN. The league
   awards it, three points go on the table, the played column moves - and no
   football happened, so no player started, came on, scored, kept a clean
   sheet or wore the armband. That is already the rule everywhere the engine
   counts what a player DID: a walkover carries no goals, and since October
   it cannot prove a clean sheet either.

   It was not the rule for what a player COULD have done, and a denominator
   is exactly that claim. Stewart Luwawa started every match of 25/26 that
   was actually contested and his profile read "30 starts, of 33 played",
   drawing a gap on the ring for three Sundays nobody was asked to turn up
   for. All three are 25/26, so the club's record reads 42 competitive and
   39 contested, and every man in the squad was being measured against three
   afternoons that did not exist.

   The club's own figures are untouched and must be: played, won and the
   points are the league's arithmetic, not this one, and `npm run verify`
   reconciles them against the published table. This is the other question -
   out of how many was he available - and it has a different answer.
   ========================================================================== */
export const isPlayable = (m) => !!m && m.played && !m.friendly && m.kind !== 'walkover';
export const playableMatches = (list) => (list || []).filter(isPlayable);

export function teamSummary(matches) {
  const played = matches.filter((m) => m.played);
  const s = {
    played: played.length, won: 0, drawn: 0, lost: 0,
    goalsFor: 0, goalsAgainst: 0, cleanSheets: 0, failedToScore: 0,
    walkovers: 0, onGoalRecord: 0,
  };
  for (const m of played) {
    if (m.outcome === 'W') s.won++;
    else if (m.outcome === 'D') s.drawn++;
    else if (m.outcome === 'L') s.lost++;
    if (m.isWalkover) s.walkovers++;
    // Walkovers add no goals, so per-goal averages are taken over the
    // matches that actually have a goal record.
    if (!m.countsGoals) continue;
    s.onGoalRecord++;
    s.goalsFor += m.ourGoals;
    s.goalsAgainst += m.theirGoals;
    if (m.theirGoals === 0) s.cleanSheets++;
    if (m.ourGoals === 0) s.failedToScore++;
  }
  s.points = s.won * 3 + s.drawn;
  s.goalDifference = s.goalsFor - s.goalsAgainst;
  s.winPct = s.played ? Math.round((s.won / s.played) * 100) : 0;
  s.pointsPerGame = s.played ? (s.points / s.played).toFixed(2) : '0.00';
  s.goalsPerGame = s.onGoalRecord ? (s.goalsFor / s.onGoalRecord).toFixed(2) : '0.00';
  s.concededPerGame = s.onGoalRecord ? (s.goalsAgainst / s.onGoalRecord).toFixed(2) : '0.00';
  return s;
}

/* Most recent first, capped. */
export function formGuide(matches, n = 6) {
  return matches
    .filter((m) => m.played)
    .slice()
    .sort((a, b) => (b.iso || '').localeCompare(a.iso || ''))
    .slice(0, n)
    .map((m) => ({ outcome: m.outcome, id: m.id, label: m.title, scoreline: m.scoreline, opponent: m.opponent }));
}

export function homeAwaySplit(matches) {
  const build = (list) => teamSummary(list);
  return {
    home: build(matches.filter((m) => m.weAreHome)),
    away: build(matches.filter((m) => !m.weAreHome)),
  };
}

export function byCompetition(matches) {
  const out = new Map();
  for (const m of matches) {
    if (!out.has(m.competition)) out.set(m.competition, []);
    out.get(m.competition).push(m);
  }
  return [...out.entries()]
    .map(([competition, list]) => ({ competition, ...teamSummary(list), matches: list.length }))
    .sort((a, b) => b.played - a.played);
}

/* Margin records only make sense for matches with a real scoreline, so
   walkovers are excluded rather than counted as a 0-0 win. */
export function biggestWin(matches) {
  return matches
    .filter((m) => m.outcome === 'W' && m.countsGoals)
    .slice()
    .sort((a, b) => (b.ourGoals - b.theirGoals) - (a.ourGoals - a.theirGoals) || b.ourGoals - a.ourGoals)[0] || null;
}

export function heaviestDefeat(matches) {
  return matches
    .filter((m) => m.outcome === 'L' && m.countsGoals)
    .slice()
    .sort((a, b) => (b.theirGoals - b.ourGoals) - (a.theirGoals - a.ourGoals))[0] || null;
}

/* ---- Streaks ----------------------------------------------------------
   longestRun answers "how many", which is enough for a headline figure and
   not enough for a record: a record has to say WHEN, or a reader cannot check
   it. This returns the span as well, and also reports whether the streak was
   still running at the end of the record, because "eighteen and counting" and
   "eighteen, ended in April" are different claims.

   `scope` narrows to one competition so a league-only streak can be stated as
   such. A walkover has no goal record, so any goal-based streak has to skip
   it rather than break on it: treating a missing scoreline as "conceded"
   would have cut the clean-sheet run in half. */
export function longestStreak(matches, predicate, opts = {}) {
  let ordered = matches.filter((m) => m.played);
  if (opts.competition) ordered = ordered.filter((m) => m.competition === opts.competition);
  if (opts.season) ordered = ordered.filter((m) => m.season === opts.season);
  if (opts.goalRecordOnly) ordered = ordered.filter((m) => m.countsGoals);
  ordered = ordered.slice().sort((a, b) => (a.iso || '').localeCompare(b.iso || ''));

  let best = { length: 0, from: null, to: null, matches: [] };
  let cur = [];
  for (const m of ordered) {
    if (predicate(m)) {
      cur.push(m);
      if (cur.length > best.length) {
        best = { length: cur.length, from: cur[0], to: cur[cur.length - 1], matches: cur.slice() };
      }
    } else cur = [];
  }
  // Still running if the streak reaches the last match in scope.
  best.live = Boolean(best.to && ordered.length && best.to === ordered[ordered.length - 1]);
  best.of = ordered.length;
  best.perfect = best.length > 0 && best.length === ordered.length;
  return best;
}

/* The same idea for one player's own sequence of appearances. */
export function playerStreak(player, matches, predicate) {
  const byId = new Map(matches.filter((m) => m.played).map((m) => [m.id, m]));
  const involved = (player.matches || [])
    .map((r) => ({ ...r, m: byId.get(r.id) }))
    .filter((r) => r.m)
    .sort((a, b) => (a.m.iso || '').localeCompare(b.m.iso || ''));
  let best = { length: 0, from: null, to: null };
  let cur = [];
  for (const r of involved) {
    if (predicate(r)) {
      cur.push(r);
      if (cur.length > best.length) best = { length: cur.length, from: cur[0].m, to: cur[cur.length - 1].m };
    } else cur = [];
  }
  return best;
}

export function longestRun(matches, predicate, opts = {}) {
  let ordered = matches.filter((m) => m.played);
  // A clean-sheet run cannot be judged on a walkover, which has no goal
  // record; skipping those keeps the run continuous instead of breaking it.
  if (opts.goalRecordOnly) ordered = ordered.filter((m) => m.countsGoals);
  ordered = ordered.slice().sort((a, b) => (a.iso || '').localeCompare(b.iso || ''));
  let best = 0, cur = 0;
  for (const m of ordered) {
    if (predicate(m)) { cur++; best = Math.max(best, cur); } else cur = 0;
  }
  return best;
}

/* ---- Player statistics -----------------------------------------------
   Appearances, starts, goals, assists, cards, clean sheets and MOTM all come
   from the match detail records. A player who never appears in any detail
   record correctly reports zeroes rather than being omitted. */
export function playerStats(matches, squad, trialists = {}, signedOn = () => null) {
  const table = new Map();
  const ensure = (num) => {
    if (!table.has(num)) {
      table.set(num, {
        num, apps: 0, starts: 0, subApps: 0, benchUnused: 0, goals: 0, assists: 0,
        yellow: 0, red: 0, motm: 0, cleanSheets: 0, captained: 0,
        /* How the goals were scored and how the chances were made. Every one
           of these counts only goals where somebody actually recorded that
           detail, so a player whose early-season goals were logged before the
           panel could hold it shows fewer here than in the goals column. That
           is honest: the alternative is guessing a body part. */
        byFoot: { right: 0, left: 0, head: 0, other: 0 },
        byZone: { six: 0, box: 0, outside: 0 },
        bySituation: {},
        assistsByType: {},
        goalsDetailed: 0,
        saves: 0, keeperApps: 0, keeperGames: 0, keeperCleanSheets: 0,
        /* MINUTES, and the matches they could be counted over. Counted here
           as well as in playerProfile because the leaderboards read this
           table and a profile reads the other, and a figure counted twice in
           two places is a figure that can disagree with itself - so both go
           through minutesPlayed() in subs.mjs and neither has its own rule. */
        minutes: 0, minutesGames: 0,
        penalties: 0, penaltiesMissed: 0, matches: [],
      });
    }
    return table.get(num);
  };

  for (const m of matches) {
    const d = m.detail;
    if (!d) continue;

    /* A TEAM SHEET STORES A SLOT, AND SLOTS GET HANDED ON.

       Leon Burnett signed in July 2026 and wears the number somebody else
       wore against Brockwell Violets in October 2025. The sheet records the
       number, so every figure derived from it credited that October bench
       place to a man who was not at the club for another nine months, and his
       page published it: "0 appearances in 25/26, plus 1 unused".

       `signedOn()` is the club's own statement of when somebody joined, and
       the site already trusts it to decide which of two people a slot meant -
       for the season chips and for who counts as making a first appearance.
       It was simply never asked here, which is where the figures are made.

       Only a player the club has actually given a date is affected: with no
       date there is nothing to compare and the slot counts as it always did,
       so no existing record has to be migrated for this to be safe. */
    const notYetHere = (n) => {
      const from = signedOn(n);
      return !!(from && m.iso && String(m.iso) < String(from));
    };
    const starters = (d.starters || []).map((x) => x.num).filter((n) => !notYetHere(n));
    const bench = (d.bench || []).map((x) => x.num).filter((n) => !notYetHere(n));

    /* ======================================================================
       WHAT COUNTS AS AN APPEARANCE

       Starts only, until now, and the reason was sound: Sunday-league returns
       do not record substitutions, so a bench listing is not evidence of
       having played and folding it in would inflate a figure nobody can
       check.

       The bench carries `on` now, which IS that evidence when somebody has
       filled it in. And where nobody has, the match record often proves it
       anyway: a man who scored played, whatever the sheet says about him. On
       the live site that gap read as William Clark, seven goals from two
       appearances, because he came off the bench for five of them.

       So an appearance is a start, or a substitute the record can show was on
       the pitch: `on` ticked, or credited with something in this match. Both
       are evidence and neither is an estimate. A name on the bench with
       nothing beside it is still not an appearance, which is the part of the
       original rule that was right.
       ====================================================================== */
    const cameOn = new Set((d.bench || []).filter((b) => b.on).map((b) => b.num));
    const proven = new Set();
    const prove = (n) => { if (n != null && n !== '') proven.add(Number(n)); };
    for (const g of d.goals || []) {
      prove(g.num);
      if (g.assist) prove(g.assist.num);
    }
    for (const a of d.assists || []) prove(a.num);
    /* `cleanSheetContributors` IS EVIDENCE, and leaving it out of this list
       while `cleanSheets` was in it is the keeper-against-back-line asymmetry
       this file fixed once already, for the credit, and never applied to the
       proof. Being named in the club's own back line is the same kind of
       claim as scoring: the club says he was on the pitch. Two men in the
       archive are named in a clean sheet and listed on a bench nobody ticked
       - Kieron Horrill at Larkhall and Michael Brabrook against Pure - so the
       squad list credited them and their own pages could not, because an
       unused substitute is not in the set a profile counts over. Each gains
       the substitute appearance the club's answer already implied. */
    for (const f of ['yellowCards', 'redCards', 'cleanSheets', 'cleanSheetContributors',
      'penaltiesSaved', 'penaltiesMissed']) {
      for (const x of d[f] || []) prove(x && x.num != null ? x.num : x);
    }
    prove(d.keeper); prove(d.motm); prove(d.captain);
    const playedOffBench = (n) => cameOn.has(n) || proven.has(n);

    const appeared = new Set(starters);

    /* ======================================================================
       WHO KEPT THE CLEAN SHEET IS SOMETHING THE CLUB RECORDS

       This credited whoever STARTED in a position matching /GK|CB|LB|RB|WB/,
       and that was the best available answer only for as long as there was no
       other one. There is: the match form asks who kept the clean sheet, the
       club has answered on fourteen matches, and both answers were stored and
       read by nothing.

       `cleanSheets` is the keeper. `cleanSheetContributors` is the back line
       in front of him, and it is not the same list - Brockwell away records
       five defenders and does NOT name the keeper, so neither field alone is
       the answer and the union is.

       They disagree with the position rule on TWELVE of the fourteen, and
       five players' totals move. That is the shape the project already has a
       rule about: a field with no consumer is a lie with a save button. It
       had a save button, a hint saying where it showed on the website, and
       no reader.

       The rule still stands where nothing was recorded, which is the ten
       older matches, so nothing in the archive loses a clean sheet it had.
       And the credit is no longer confined to starters: a man the club names
       is a man the club names, whether he began the match or came on. */
    const csRecorded = [...new Set([
      ...(d.cleanSheetContributors || []),
      ...(d.cleanSheets || []),
    ].map((x) => (x && x.num != null ? x.num : x))
      .map(Number)
      .filter((n) => Number.isFinite(n)))];
    const csFromShape = (d.starters || [])
      .filter((x) => /GK|CB|LB|RB|WB/.test((x.positions || []).join('')))
      .map((x) => Number(x.num));
    /* A WALKOVER CANNOT PROVE A CLEAN SHEET. It is recorded as 0 conceded
       because no football was played, so `theirGoals === 0` is true of all
       three in the archive and this credited every defender on their sheets.
       It cost nothing only because none of the three HAS a team sheet - the
       day somebody enters one, eleven men would gain a clean sheet from an
       afternoon nobody turned up for. `playerProfile` already asked this
       question and the engine did not, which is how one figure came to be
       the ceiling of the other. */
    const keptIt = new Set(
      (m.theirGoals === 0 && m.played && m.countsGoals)
        ? (csRecorded.length ? csRecorded : csFromShape)
        : [],
    );

    for (const num of starters) {
      const p = ensure(num);
      p.starts++; p.apps++;
      const mins = minutesPlayed(num, d);
      if (mins != null) { p.minutes += mins; p.minutesGames += 1; }
      p.matches.push({ id: m.id, role: 'start' });
    }
    for (const num of bench) {
      const p = ensure(num);
      p.subApps++;
      if (appeared.has(num)) continue;
      if (playedOffBench(num)) {
        p.apps++;
        appeared.add(num);
        const mins = minutesPlayed(num, d);
        if (mins != null) { p.minutes += mins; p.minutesGames += 1; }
        /* A role of its own, so everything downstream can still tell a start
           from a substitute appearance from an unused bench listing. */
        p.matches.push({ id: m.id, role: 'sub' });
      } else {
        /* He was named and the record cannot show he came on. This is the
           figure the squad card publishes beside Apps: an outing already
           counted as an appearance must not be counted a second time as a
           bench outing, or one card claims the same afternoon twice. */
        p.benchUnused++;
        p.matches.push({ id: m.id, role: 'bench' });
      }
    }
    /* EVERYBODY CREDITED, IN ONE PLACE, AND MARKED ON HIS OWN MATCH ENTRY.
       Starters, substitutes, and whoever the club named that the eleven did
       not account for - a substitute defender, or a keeper who came on.
       Named by the club is evidence in exactly the way a name on the bench
       with nothing beside it is not.

       The mark is what lets a player page slice this figure by season and by
       competition without working the rule out a second time. It used to be
       a season total only, so the page had nothing to break down and printed
       the TEAM's clean sheets over his matches instead - two figures under
       one word, on all 36 profiles. Same reason the per-match tallies below
       exist: a total nothing can be derived from is a total something else
       will be derived beside. */
    for (const num of keptIt) {
      const p = ensure(num);
      p.cleanSheets++;
      let rec = p.matches.find((r) => r.id === m.id);
      if (!rec) { rec = { id: m.id, role: 'unlisted' }; p.matches.push(rec); }
      rec.clean = 1;
    }
    /* Per-match tallies are recorded on the player's own match entry as well
       as on the season total. A scoring streak cannot be derived from a
       season total, and re-reading every match detail to work one out would
       mean the streak and the total could drift apart. */
    const bump = (num, key) => {
      const p = ensure(num);
      let rec = p.matches.find((r) => r.id === m.id);
      // A player can score without starting or being listed on the bench.
      if (!rec) { rec = { id: m.id, role: 'unlisted' }; p.matches.push(rec); }
      rec[key] = (rec[key] || 0) + 1;
    };
    for (const g of d.goals || []) {
      /* AN OWN GOAL BELONGS TO THE SCORELINE AND TO NOBODY'S RECORD. It is
         one of the club's goals, so it counts where goals are counted off the
         result, and it is credited to no player here: the man who put it in
         plays for the other side, and `ensure(null)` would otherwise invent
         a player called "No. undefined" and give him a career. */
      if (g.og || g.num == null) continue;
      const p = ensure(g.num); p.goals++;
      if (g.penalty || g.situation === 'penalty') p.penalties++;
      if (g.bodyPart && p.byFoot[g.bodyPart] !== undefined) p.byFoot[g.bodyPart]++;
      if (g.zone && p.byZone[g.zone] !== undefined) p.byZone[g.zone]++;
      if (g.situation) p.bySituation[g.situation] = (p.bySituation[g.situation] || 0) + 1;
      if (g.bodyPart || g.zone || g.situation) p.goalsDetailed++;
      bump(g.num, 'goals');
    }
    /* FROM THE SPOT, AND THE HALF THAT DOES NOT GO IN. `penaltiesMissed` has
       been on the match form and in the record since before the archive -
       the club has filled it in on three matches - and `penaltyRecord` counts
       it for the CLUB. Nothing had ever counted it for the man who took it,
       so a profile could publish six penalties scored and no reader could
       tell whether that was six of six or six of nine.

       A miss is not a goal, so it cannot ride on the goal list the way a
       scored penalty does; it is its own field, and it is read here from the
       same place the panel writes it. The entry is `{num, minute}` like the
       card lists, and a bare number is accepted because the older records
       store one. */
    for (const x of d.penaltiesMissed || []) {
      const num = x && x.num != null ? x.num : x;
      if (num == null) continue;
      ensure(num).penaltiesMissed++;
      bump(num, 'penaltiesMissed');
    }
    for (const a of d.assists || []) {
      const p = ensure(a.num);
      p.assists++;
      const t = a.type || 'pass';
      p.assistsByType[t] = (p.assistsByType[t] || 0) + 1;
      bump(a.num, 'assists');
    }
    /* Goalkeeping. `keeper` names who was between the posts, which is not the
       same as who is a goalkeeper by position: a Sunday-league side puts an
       outfield player in goal more often than it likes to admit. */
    if (d.keeper != null) {
      const k = ensure(d.keeper);
      k.keeperApps++;
      if (Number.isFinite(Number(d.saves))) k.saves += Number(d.saves);
    }
    /* AND WHAT HE KEPT WHILE HE WAS IN THERE, which is a different question
       from the credited clean sheet and from `keeperApps`.

       A credited clean sheet is the club's answer about the whole back line,
       so an outfielder can hold a large figure without ever having gone in
       goal: Dean Knight is on seventeen and has kept goal three times. The
       club asked for his record BETWEEN THE POSTS, which is the honest
       version of that claim and could not be read off anything here.

       `keeperApps` is the wrong base for it, because it counts only matches
       carrying a stored `keeper` - a field nothing wrote before 26/27. The
       position rule covers the older ones, exactly as the clean-sheet credit
       above does, which is how Knight's afternoon in goal on 19 April 2026
       is counted at all.

       A WALKOVER CANNOT PROVE ONE, for the reason written twenty lines up:
       nought conceded because nobody played is not a clean sheet. */
    const between = d.keeper != null ? Number(d.keeper)
      : Number((d.starters || []).find((x) => (x.positions || []).includes('GK'))?.num);
    if (Number.isFinite(between)) {
      const k = ensure(between);
      k.keeperGames++;
      if (m.theirGoals === 0 && m.played && m.countsGoals) k.keeperCleanSheets++;
    }
    for (const c of d.yellowCards || []) ensure(c.num ?? c).yellow++;
    for (const c of d.redCards || []) ensure(c.num ?? c).red++;
    if (d.motm != null) ensure(d.motm).motm++;
    if (d.captain != null) ensure(d.captain).captained++;
  }

  // Join onto the squad so names, positions and status travel with the stats.
  const bySquad = new Map(squad.map((p) => [p.num, p]));
  const rows = [];
  for (const p of squad) {
    const s = table.get(p.num) || {
      num: p.num, apps: 0, starts: 0, subApps: 0, benchUnused: 0, goals: 0, assists: 0,
      yellow: 0, red: 0, motm: 0, cleanSheets: 0, captained: 0, penalties: 0, penaltiesMissed: 0, matches: [],
      byFoot: { right: 0, left: 0, head: 0, other: 0 },
      byZone: { six: 0, box: 0, outside: 0 },
      bySituation: {}, assistsByType: {}, goalsDetailed: 0, saves: 0, keeperApps: 0, keeperGames: 0, keeperCleanSheets: 0,
    };
    rows.push({
      ...s,
      savesPerGame: s.keeperApps ? (s.saves / s.keeperApps).toFixed(1) : null,
      name: p.name,
      slug: p.slug,
      first: p.first,
      last: p.last,
      position: p.position,
      positionGroup: p.positionGroup,
      status: p.status,
      goalContributions: s.goals + s.assists,
      minutesNote: 'Minutes are not recorded in Sunday-league match returns.',
    });
  }
  /* A number in a match record that is not in the squad is one of two things:
     a trialist who turned out once, or a departed player from before the
     roster was written down. A trialist has a name here and gets it; nobody
     else does, and "No. 24" is the honest alternative to inventing one.

     `trialist` keeps them out of the leaderboards and off the squad page
     without hiding them from the match they actually played in. A lad on trial
     who scores in a friendly belongs in that match report and does not belong
     in the club's season records. */
  for (const [num, s] of table) {
    if (bySquad.has(num)) continue;
    const known = trialists[String(num)];
    rows.push({
      ...s,
      name: known || `No. ${num}`,
      slug: known ? `trialist-${num}` : `player-${num}`,
      first: known ? known.split(' ')[0] : '',
      last: known ? (known.split(' ').slice(1).join(' ') || known) : `No. ${num}`,
      position: 'Unknown',
      positionGroup: 'mid',
      status: known ? 'trial' : 'departed',
      savesPerGame: s.keeperApps ? (s.saves / s.keeperApps).toFixed(1) : null,
      goalContributions: s.goals + s.assists,
      unknown: true,
      trialist: !!known,
    });
  }
  return rows.sort((a, b) => b.goalContributions - a.goalContributions || b.goals - a.goals || a.num - b.num);
}

export function leaderboard(rows, key, n = 10) {
  return rows
    /* Trialists are recorded so a match report can name them and left out of
       every club record, which is what a trial is. */
    .filter((r) => !r.trialist)
    .filter((r) => r[key] > 0)
    .sort((a, b) => b[key] - a[key] || b.apps - a.apps || a.num - b.num)
    .slice(0, n);
}

/* ---- Club records ---------------------------------------------------- */
/* EVERY CARD HERE NAMES THE OPPONENT WITH NO VENUE BESIDE IT, so the club's
   own goals come first: `ourScoreline`, never `scoreline`.

   Matches are stored home-goals-first, which is right wherever the two clubs
   appear in home-away order beside the score and wrong on a card that says
   only "v Balham Bteckerz". Fifteen of the club's thirty matches were away,
   and the biggest win in its history read 0-12.

   That has now been fixed twice. The first time was on the records PAGE,
   which builds its own cards and had its own correction; this function kept
   the raw scoreline and nothing rendered it, so the bug sat here latent until
   a home page band read it and printed 0-12 under "Biggest win". A correction
   that lives in one renderer is not a fix, it is a patch that the next
   renderer will not know about. */
/* APPEARANCES MADE AS A SUBSTITUTE, which is the one figure starts cannot
   show and appearances alone does not either: the club's most-used players
   have never been on the bench, so Most appearances and Most starts name the
   same man with the same number and read as one record printed twice. The
   gap between them is the record worth publishing - William Clark played
   eleven times and started twice. Derived rather than stored, and derived
   HERE so the record grid and the club records list cannot compute it two
   ways. Floored at nought: a profile whose starts somehow exceed its
   appearances is a broken record, not a negative one. */
export const offBench = (p) => Math.max(0, (Number(p && p.apps) || 0) - (Number(p && p.starts) || 0));

export function clubRecords(matches, players) {
  const played = matches.filter((m) => m.played);
  const big = biggestWin(matches);
  const worst = heaviestDefeat(matches);
  const topScorer = leaderboard(players, 'goals', 1)[0];
  const topAssist = leaderboard(players, 'assists', 1)[0];
  const topApps = leaderboard(players, 'starts', 1)[0];
  const topAppearances = leaderboard(players, 'apps', 1)[0];
  const topBench = leaderboard((players || []).map((p) => ({ ...p, offBench: offBench(p) })), 'offBench', 1)[0];
  const topMotm = leaderboard(players, 'motm', 1)[0];
  const first = played.slice().sort((a, b) => (a.iso || '').localeCompare(b.iso || ''))[0];

  const recs = [
    big && { value: big.ourScoreline, label: 'Biggest win', who: `v ${big.opponent}, ${fmtDate(big.date)}`, href: `/matches/${big.slug}.html` },
    { value: longestRun(matches, (m) => m.outcome === 'W'), label: 'Longest winning run', who: 'consecutive matches' },
    { value: longestRun(matches, (m) => m.outcome !== 'L'), label: 'Longest unbeaten run', who: 'consecutive matches' },
    { value: longestRun(matches, (m) => m.theirGoals === 0, { goalRecordOnly: true }), label: 'Consecutive clean sheets', who: 'matches without conceding' },
    topScorer && { value: topScorer.goals, label: 'Most goals', who: topScorer.name, href: `/players/${topScorer.slug}.html` },
    topAssist && { value: topAssist.assists, label: 'Most assists', who: topAssist.name, href: `/players/${topAssist.slug}.html` },
    /* BOTH, because they are two records that happen to share a leader. An
       appearance is a start or a substitute the record can prove came on, so
       the two columns diverge for 21 players and the top five under each card
       are already in a different order - Andrew Allen is third on starts and
       second on appearances. Printing only the starts record answers the
       narrower question and hides every bench outing the club has recorded. */
    topAppearances && { value: topAppearances.apps, label: 'Most appearances', who: topAppearances.name, href: `/players/${topAppearances.slug}.html` },
    topApps && { value: topApps.starts, label: 'Most starts', who: topApps.name, href: `/players/${topApps.slug}.html` },
    topBench && topBench.offBench > 0 && { value: topBench.offBench, label: 'Most appearances off the bench', who: topBench.name, href: `/players/${topBench.slug}.html` },
    topMotm && { value: topMotm.motm, label: 'Most Player of the Match awards', who: topMotm.name, href: `/players/${topMotm.slug}.html` },
    first && { value: first.ourScoreline, label: 'First competitive result', who: `v ${first.opponent}, ${fmtDate(first.date)}`, href: `/matches/${first.slug}.html` },
    worst && { value: worst.ourScoreline, label: 'Heaviest defeat', who: `v ${worst.opponent}, ${fmtDate(worst.date)}` },
  ].filter(Boolean);

  return recs.filter((r) => r.value !== 0 && r.value !== '0');
}

/* ---- League table ---------------------------------------------------- */
export function normaliseTable(raw) {
  return (raw || []).map((r) => ({
    pos: r.p,
    club: r.c,
    played: r.pl,
    won: r.w,
    drawn: r.d,
    lost: r.l,
    goalsFor: r.gf,
    goalsAgainst: r.ga,
    goalDifference: typeof r.gd === 'string' ? Number(r.gd.replace('+', '')) : r.gd,
    points: r.pts,
    /* WHY A CLUB IS MARKED, carried from the transcription. A club that has
       folded is still in the table it was transcribed from, and a reader
       looking at a row of noughts has no way of telling that from a club
       that has simply not played yet. */
    note: r.note || '',
    us: !!r.us || isUs(r.c),
  }));
}

/* ==========================================================================
   THE LEAGUE TABLE, WORKED OUT FROM THE RESULTS

   The published table is transcribed by hand, and a transcribed number is one
   nobody can check. The retired TableSync.jsx tried to solve that by pulling
   the table off FA Full-Time through a third-party proxy with a hard-coded
   fallback, which is two ways to publish a wrong table quietly.

   It does not need fetching. The site already holds every result in the
   division, all ninety of them, because it prints them under "Around the
   league": a ten-club double round robin is exactly ninety matches. So the
   table can be derived from results the club already publishes, and the
   transcription becomes a second opinion rather than the only one.

   Run against the recorded season the two agree on every figure, including
   the club's own 90-11 and 54 points. `npm run verify` asserts it, so a
   mistyped table or a wrong division result stops the build instead of
   reaching the site. That is the loud failure the fetch was meant to provide,
   without a third party in the path.

   WALKOVERS ARE THE WHOLE DIFFICULTY, and getting them wrong is what made an
   earlier derivation disagree with the official table by six rows out of ten.
   Seven of the ninety were awarded rather than played. They count as played,
   they give three points to one side, and they add NO GOALS: the official
   table adds none, which is why 15x3 + 3x3 = 54 rather than 18 wins' worth of
   goals. Treated as scoreless draws they cost the club six points and three
   wins, and quietly moved four other clubs.
   ========================================================================== */
export function deriveTable(results) {
  const rows = new Map();
  const row = (club) => {
    if (!rows.has(club)) {
      rows.set(club, {
        club, played: 0, won: 0, drawn: 0, lost: 0,
        goalsFor: 0, goalsAgainst: 0, points: 0,
      });
    }
    return rows.get(club);
  };

  for (const m of results || []) {
    const h = row(m.home);
    const a = row(m.away);
    h.played += 1;
    a.played += 1;

    if (m.wo) {
      /* Which side it went to is the record's own field, never inferred. */
      const homeAwarded = String(m.wo).toLowerCase().startsWith('h');
      const winner = homeAwarded ? h : a;
      const loser = homeAwarded ? a : h;
      winner.won += 1;
      winner.points += 3;
      loser.lost += 1;
      continue;
    }
    if (typeof m.hs !== 'number' || typeof m.as !== 'number') {
      /* No score and no walkover is a record that cannot be counted. Left out
         of the goal columns rather than guessed at as 0-0, and the played
         count above still stands so the discrepancy shows up rather than
         balancing itself out. */
      continue;
    }

    h.goalsFor += m.hs; h.goalsAgainst += m.as;
    a.goalsFor += m.as; a.goalsAgainst += m.hs;
    if (m.hs > m.as) { h.won += 1; h.points += 3; a.lost += 1; }
    else if (m.hs < m.as) { a.won += 1; a.points += 3; h.lost += 1; }
    else { h.drawn += 1; a.drawn += 1; h.points += 1; a.points += 1; }
  }

  return rankTable([...rows.values()]);
}

/* THE ONE ORDERING RULE: points, then goal difference, then goals scored,
   and a position per row. Pulled out of `deriveTable` because the position
   chart has to rank a table with clubs ADDED to it - a club that has not
   played yet is a row of noughts and is still in the division - and a second
   copy of a sort that decides who is top is exactly the fault this file
   keeps catching elsewhere. Idempotent, so ranking an already-ranked list
   with rows appended is a normal thing to do. */
export function rankTable(rows) {
  return (rows || [])
    .map((r) => ({ ...r, goalDifference: r.goalsFor - r.goalsAgainst, us: isUs(r.club) }))
    .sort((x, y) => y.points - x.points
      || y.goalDifference - x.goalDifference
      || y.goalsFor - x.goalsFor)
    .map((r, i) => ({ pos: i + 1, ...r }));
}

/* WHERE THE CLUB STOOD AFTER EVERY ROUND THE DIVISION HAS PLAYED.

   One entry per date the division played on, not per match the club played:
   a side can be overtaken on a Sunday it had off, and that is exactly the
   movement this answers. Derived with the same `deriveTable` the match
   report's standing uses and `npm run verify` reconciles the whole division
   with, so the chart and the table underneath it cannot disagree.

   THE FIELD IS THE DIVISION, NOT THE CLUBS WITH A RESULT. `deriveTable` only
   knows the clubs named in the results it is given, so on the opening weekend
   it built a table of four and reported the club 2nd of 4 when it was 2nd of
   8. Every club in the division is padded in as a row of noughts, the way
   `compareDivision` already does, so a position always means the same thing
   down the whole line.

   It is the division AS IT NOW STANDS. Two clubs have been removed this
   season and one had its results expunged, so these are the positions the
   surviving record produces rather than the ones Full-Time printed on the
   day. That is the official record - an expunged match did not happen - and
   the page says so rather than leaving a reader to wonder. */
export function positionByRound(t) {
  const results = (t && t.results) || [];
  const clubs = (t && t.clubs) || [];
  const dates = [...new Set(results.map((r) => toISO(r.date)).filter(Boolean))].sort();
  const out = [];
  for (const iso of dates) {
    const upTo = results.filter((r) => String(toISO(r.date) || '') <= iso);
    const rows = deriveTable(upTo);
    const known = new Set(rows.map((r) => r.club));
    const full = rankTable(rows.concat(clubs.filter((c) => !known.has(c)).map((club) => ({
      club, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0,
    }))));
    const ours = full.find((r) => r.us);
    if (!ours) continue;
    out.push({
      iso,
      round: out.length + 1,
      pos: ours.pos,
      field: full.length,
      played: ours.played,
      points: ours.points,
      /* Did the club play that day? A week off is a real part of the shape
         and is drawn differently, because a position that moved while the
         club was not playing is somebody else's result. */
      playedThis: results.some((r) => String(toISO(r.date) || '') === iso
        && (isUs(r.home) || isUs(r.away))),
    });
  }
  return out;
}

/* Does the transcribed table agree with the results? Compared club by club
   rather than row by row, because two clubs level on every single figure are
   ordered by the league and not by arithmetic: Old Freemen's and Shepherd's
   Tuesday finished P18 W5 D2 L11, 28-36, 17 points, identical, and which of
   them is eighth is the league's call.

   Returns the disagreements, so the caller decides how loudly to fail. */
export function compareTable(published, derived) {
  const byClub = new Map(derived.map((r) => [r.club, r]));
  const out = [];
  const FIELDS = ['played', 'won', 'drawn', 'lost', 'goalsFor', 'goalsAgainst', 'points'];

  for (const p of published || []) {
    const d = byClub.get(p.club);
    if (!d) { out.push(`${p.club}: in the published table, not in the results`); continue; }
    byClub.delete(p.club);
    for (const f of FIELDS) {
      if (p[f] == null) continue;
      if (Number(p[f]) !== Number(d[f])) {
        out.push(`${p.club} ${f}: table says ${p[f]}, the results say ${d[f]}`);
      }
    }
  }
  for (const club of byClub.keys()) {
    out.push(`${club}: in the results, not in the published table`);
  }

  /* The published ORDER still has to make sense of its own figures, even
     where the league breaks a tie: points must never rise going down the
     table, and neither may goal difference within the same points. */
  for (let i = 1; i < (published || []).length; i += 1) {
    const above = published[i - 1];
    const here = published[i];
    if (Number(here.points) > Number(above.points)) {
      out.push(`${here.club} is below ${above.club} on more points`);
    } else if (Number(here.points) === Number(above.points)
      && Number(here.goalDifference) > Number(above.goalDifference)) {
      out.push(`${here.club} is below ${above.club} on the same points and a better goal difference`);
    }
  }
  return out;
}

/* A DIVISION'S TRANSCRIBED TABLE AGAINST ITS TRANSCRIBED RESULTS, early in a
   season. `compareTable` wants every published club in the results, which is
   right for League Ten's finished ninety and wrong on the first weekend of
   League Eight, when five of nine clubs have not kicked a ball. A club the
   results do not mention is compared as a row of noughts: a published zero
   row then passes, and a published row claiming a match nobody transcribed
   fails, which is the typo this exists to catch. One function, called by
   `npm run verify` and by the suite, so the two cannot drift apart.

   TWO READINGS OF ONE DIVISION HAVE TO BE OF THE SAME DAY, and Full-Time
   publishes a result before it publishes the table that counts it. The
   Brockwell walkover of 22 November was on the results page on the 21st -
   "Home Walkover H - W" against the club's name - while the table still read
   P6 and 18 points, so transcribing the result the league had published made
   a correct transcription fail by exactly that match, on both clubs, and
   `npm run verify` runs inside Vercel's buildCommand: the club would have
   been unable to publish anything at all.

   So a result dated after the day the TABLE was read is left out of the
   comparison. It is not left out of the file, and not out of the site: the
   round shows under Around League Eight the day the league publishes it,
   which is the whole point of transcribing it. `asOf` is the pivot the
   archive check already uses for the same reason. Omit it and nothing is
   filtered, which is the old behaviour. */
export function compareDivision(rows, results, asOf = '') {
  const cut = String(asOf || '').slice(0, 10);
  const inPlay = cut
    ? (results || []).filter((r) => {
        const iso = r.iso || toISO(r.date) || '';
        return !iso || iso <= cut;
      })
    : (results || []);
  const derived = deriveTable(inPlay);
  const known = new Set(derived.map((r) => r.club));
  const full = derived.concat((rows || []).filter((r) => !known.has(r.club)).map((r) => ({
    club: r.club, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0,
  })));
  return compareTable(rows || [], full);
}

/* A DIVISION'S SCORERS AGAINST ITS RESULTS. Both are transcribed from
   Full-Time, so a club's scorers can come to fewer goals than its results (an
   own goal is nobody's) but never to more: that is a mistyped figure or a
   player filed under the wrong club. Returns one line per club that is over. */
/* THE POOL IS EVERY MATCH FULL-TIME COUNTS, WHICH IS NOT THE LEAGUE ALONE.

   Its stat leaders page carries one footnote - "Does not include County cup
   stats" - and the league's own cups are therefore IN. Proved rather than
   reasoned: between the 4 October reading and the 28th the club's only match
   was the Brian Howard President's Cup tie at Peps All Stars, and the page
   moved Ade Owolana 7 to 9, Leon Burnett 2 to 3 and appearances 4 to 5, which
   is exactly that tie's two goals, one goal and one appearance.

   Compared against League Eight results alone the arithmetic is then wrong by
   a whole cup run, and it fails in the direction that reads as a mistyped
   transcription: Daniel McLane arrives as a one-goal scorer whose goal is in
   no league result. `league-eight-2627.json` keeps only League Eight fixtures
   on purpose - another club's cup tie is not this club's match - so the cup
   pool comes from `cups-2627.json`, which already records a scoreline per tie.

   It passed before today by luck: the published reading predates the club's
   first cup tie of the season, so there were no cup goals to miss. */
/* AND ONE CLUB'S ROWS ARE NOT TRANSCRIBED AT ALL, which makes comparing
   them against a transcription a check that must fail every week.

   `clubChartRows` derives this club's own men from its match records, so
   those rows move the moment a result is saved in the panel - and the
   results beside them are typed in from Full-Time days later. Recording a
   win is therefore the FIRST thing that happens and typing the round in is
   the last, so between the two the club is credited with goals that no
   transcribed result accounts for and this reads as a mistyped figure. It
   fired on the Brockwell win of 8 November: 35 against 30, the exact six of
   that afternoon, with nothing whatever wrong. `npm run verify` runs inside
   Vercel's buildCommand, so that was the club unable to publish its own
   result at all.

   The note above already saw the shape of this - two readings of one
   division have to be of the same day - and only printed a warning, because
   both sides were transcribed then and a date could line them up. These two
   can never be of the same day.

   So the derived club is measured against the SAME source its rows come
   from: its own match records, as result rows. That is not a weaker check
   and not a tautology - it catches a goal credited to a man in a match the
   record does not hold, which is the fault this exists to find - and every
   other club is still judged against the transcription exactly as before. */
/* The club's own matches in the competitions the chart counts, as result
   rows under the spelling the DIVISION uses. One definition, because the
   deploy gate and the suite both need this pool and two copies of a rule
   about the club's own record is the fault this repository keeps having. */
export function ownChartResults(played, opts) {
  const o = opts || {};
  if (!o.club) return [];
  const comps = new Set([o.division, ...(o.cupNames || [])].filter(Boolean));
  return (played || [])
    .filter((m) => (!o.season || m.season === o.season) && comps.has(m.competition))
    .map((m) => (isUs(m.home)
      ? { home: o.club, away: m.away, hs: Number(m.hs) || 0, as: Number(m.as) || 0 }
      : { home: m.home, away: o.club, hs: Number(m.hs) || 0, as: Number(m.as) || 0 }));
}

export function compareScorers(scorers, results, cupResults, derived) {
  const own = derived || {};
  const tally = (rows) => {
    const scored = {};
    for (const r of rows || []) {
      scored[r.home] = (scored[r.home] || 0) + (Number(r.hs) || 0);
      scored[r.away] = (scored[r.away] || 0) + (Number(r.as) || 0);
    }
    return scored;
  };
  const scored = tally([...(results || []), ...(cupResults || [])]);
  const mine = own.club ? tally(own.results) : {};
  const poolFor = (club) => (own.club && club === own.club ? mine : scored);
  const byClub = {};
  for (const s of scorers || []) byClub[s.club] = (byClub[s.club] || 0) + (Number(s.goals) || 0);
  return Object.entries(byClub)
    .filter(([club, goals]) => goals > (poolFor(club)[club] || 0))
    .map(([club, goals]) => `${club}: scorers total ${goals}, `
      + `${club === own.club ? 'its own records' : 'results'} say ${poolFor(club)[club] || 0}`);
}

/* THE CLUB'S OWN ROWS IN THE DIVISION'S CHART ARE DERIVED, NOT TRANSCRIBED.

   Every published figure on this site comes from match records and no page
   hard-codes a number, and the one place that rule was quietly broken is the
   club's own men inside a transcribed list: Ade Owolana's goals were a number
   somebody read off a screenshot, while the same figure was derived three
   other ways on his own profile.

   Checked before it was built, which is why it is safe: on 29 October 2026
   the club's records and Full-Time agree to the goal on every one of its
   players - Owolana 9, Dunkley 7, Burnett 3, Brumpton 1, Lloyd 1, Inman 1 -
   and reconcile exactly against the club's own scorelines, 23 attributable
   plus the own goal at Barnes Stormers against 20 league and 4 cup goals.

   So this does not change a figure. What it changes is that the club's own
   rows can never again be the stale part of a list nobody has re-read: a
   result saved in the panel moves them, and it retires `_clubAssists`, a
   hand-kept map of the two assists Full-Time counted one short, which had to
   be reapplied after every transcription or it reverted in silence.

   THE COMPETITIONS ARE FULL-TIME'S, not the site's idea of competitive. Its
   stat leaders page excludes County cup stats and nothing else, so this is
   the division plus the league's own cups - whose names come from the cup
   draws rather than a list here, so a new cup needs no change - and never a
   friendly, which Full-Time does not count and the site publishes elsewhere. */
export function clubChartRows(matches, opts) {
  const o = opts || {};
  const inChart = new Set([o.division, ...(o.cupNames || [])].filter(Boolean));
  const nameOf = o.nameOf || ((n) => String(n));
  const goals = new Map();
  const assists = new Map();
  const apps = new Map();
  const bump = (m, k) => { if (k) m.set(k, (m.get(k) || 0) + 1); };
  for (const mt of matches || []) {
    if (o.season && mt.season !== o.season) continue;
    if (!inChart.has(mt.competition)) continue;
    const det = mt.detail || {};
    for (const g of det.goals || []) {
      /* An own goal belongs to nobody's record, which is the engine's rule
         everywhere else, and Full-Time credits one to nobody either. */
      if (!(g.og || g.num == null)) bump(goals, nameOf(g.num));
      const a = g.assist;
      const an = a && (typeof a === 'object' ? a.num : a);
      if (an != null && an !== '') bump(assists, nameOf(an));
    }
    /* An appearance is a start or a substitute the record can prove came on,
       the same rule the profiles publish, so a name on the bench with nothing
       beside it is not one. */
    for (const s of det.starters || []) bump(apps, nameOf(s && s.num != null ? s.num : s));
    for (const b of det.bench || []) {
      const on = b && (b.on || b.onAt != null);
      if (on) bump(apps, nameOf(b.num != null ? b.num : b));
    }
  }
  const row = (name) => ({
    name, club: o.club, goals: goals.get(name) || 0,
    assists: assists.get(name) || 0, apps: apps.get(name) || 0,
  });
  const everyone = new Set([...goals.keys(), ...assists.keys()]);
  return [...everyone].map(row);
}

/* Every played cup tie as a result row, resolved from the draw. The draw
   names the two sides per tie number and the results are recorded by that
   number, so a club is never typed twice and a tie with no result is simply
   absent - the same rule the cup route reads it with. */
export function cupResultRows(cups) {
  const out = [];
  for (const cup of cups || []) {
    const byN = new Map((cup.ties || []).map((t) => [t.n, t]));
    for (const r of cup.results || []) {
      const t = byN.get(r.n);
      if (!t || !t.home || !t.away) continue;
      if (r.hs == null || r.as == null) continue;
      out.push({ home: t.home, away: t.away, hs: Number(r.hs), as: Number(r.as) });
    }
  }
  return out;
}

/* THE ASSISTS A STORED MATCH ACTUALLY HOLDS. The match form derives its flat
   `assists` list from the goals on every save, and until 10 September 2026 it
   also kept the previous save's copy as "orphans", so a record re-saved four
   times carried each assist four times and the site counted every one. The
   same rule as `carryAssists()` in the match form, which the suite holds the
   two to agreeing on over the whole archive: a goal's own assist is counted
   once, and anything left over is kept but never more of it than there are
   goals without an assist. Every older record, whose goals carry no assist
   and whose list is no longer than its goals, comes out exactly as it went in. */
export function reconcileAssists(goals, flat) {
  const gs = goals || [];
  const pool = (flat || []).slice();
  const carried = [];
  for (const g of gs) {
    const a = g && g.assist;
    const num = a && (typeof a === 'object' ? a.num : a);
    if (num == null || num === '') continue;
    let idx = pool.findIndex((x) => x && String(x.num) === String(num)
      && x.forGoalBy != null && String(x.forGoalBy) === String(g.num));
    if (idx < 0) idx = pool.findIndex((x) => x && String(x.num) === String(num));
    const kept = idx >= 0 ? pool.splice(idx, 1)[0] : null;
    carried.push(kept || {
      num, minute: g.minute ?? null, type: (typeof a === 'object' && a.type) || 'pass', forGoalBy: g.num,
    });
  }
  return carried.concat(pool.slice(0, Math.max(0, gs.length - carried.length)));
}

/* ---- Match event timeline -------------------------------------------- */
export function matchTimeline(match, nameFor) {
  const d = match.detail;
  if (!d) return [];
  const ev = [];
  const push = (kind, min, text) => ev.push({ kind, min: min || '', text });

  for (const g of d.goals || []) {
    const extra = g.penalty ? ' (penalty)' : g.setType ? ` (${g.setType})` : '';
    /* An own goal names the side it went against, never a player of ours. */
    push('goal', g.minute, g.og || g.num == null
      ? `Own goal, ${match.opponent}${extra}`
      : `${nameFor(g.num)} scores${extra}`);
  }
  for (const g of d.opponentGoals || []) {
    /* Their goals carry a NAME rather than a number: the box the club types
       them into is free text, and the man who put through his own net is one
       of ours, so his name is what there is to print. */
    const who = g.num != null ? nameFor(g.num) : (g.name || '');
    push('goal-against', g.minute, g.og
      ? `Own goal${who && !/^unknown$/i.test(who) ? `, ${who}` : ''}`
      : `${match.opponent} score`);
  }
  for (const c of d.yellowCards || []) push('card', c.minute, `${nameFor(c.num ?? c)} booked`);
  for (const c of d.redCards || []) push('card', c.minute, `${nameFor(c.num ?? c)} sent off`);
  for (const s of d.subs || []) push('sub', s.minute, `${nameFor(s.on)} on for ${nameFor(s.off)}`);

  // Many records carry no minute, so keep entry order and float timed
  // events into position rather than inventing minutes.
  const timed = ev.filter((e) => e.min).sort((a, b) => parseInt(a.min, 10) - parseInt(b.min, 10));
  const untimed = ev.filter((e) => !e.min);
  return [...timed, ...untimed];
}

/* ---- Player profile ----------------------------------------------------
   Everything a single player's page publishes, derived in one place from the
   match records so the rings, the panels and the competition table cannot
   disagree with each other. The design this replaces showed thirteen clean
   sheets in its rings and sixteen in the panel below them, which is what
   happens when the same figure is worked out twice.

   `apps` here is starts plus substitute appearances the record can PROVE -
   `on` ticked, or credited with something in that match - exactly as
   playerStats counts them. A name on the bench with nothing beside it is
   still not an appearance and is carried separately in `bench`. */
export function playerProfile(player, matches, squad) {
  const byId = new Map(matches.map((m) => [m.id, m]));
  const mine = (player.matches || []).filter((r) => byId.has(r.id));
  /* Starts AND substitute appearances, which is what "the matches he played
     in" means. Starts alone put eleven appearances at the top of William
     Clark's page and two in the table underneath it, and left his timeline
     running to two goals under a heading saying seven: the totals above were
     already counted across every match he was involved in, and only this set
     was not. One page, one figure. */
  const played = mine
    .filter((r) => r.role === 'start' || r.role === 'sub')
    .map((r) => byId.get(r.id))
    .filter((m) => m && m.played)
    .sort((a, b) => (a.iso || '').localeCompare(b.iso || ''));
  const bench = mine.filter((r) => r.role === 'bench').length;

  const comps = new Map();
  /* A CLEAN SHEET IS CREDITED, NOT WITNESSED. This counted the matches he
     was on the pitch for where the club conceded nothing, which is a fact
     about the TEAM over his matches - and the page published it under the
     word "Clean sheets" beside a wheel wedge reading the club's clean sheets
     he is CREDITED with. On 29 October 2026 Stewart Luwawa's 26/27 panel read
     "3 clean sheets, of 6 on record" over a wheel reading "Clean sheets 0 of
     3", and all 36 profiles carried the same pair. Both figures were true;
     one word was doing two jobs.

     The credited figure is the one the club answers for on the match form,
     and the one the leaderboards, the club records, the milestones and the
     keeper's own record all count, so it is the only one published here now.
     It is read off the marks the engine leaves on each match entry rather
     than worked out again, so a profile and the squad list cannot disagree.
     They coincided for a goalkeeper, who is named for every one, and parted
     company for everybody else. */
  let conceded = 0, cleanSheets = 0, won = 0, drawn = 0, lost = 0, onRecord = 0;
  /* Counted from THESE matches, not from the player's all-time record, so the
     same function answers correctly for one season or for a career.

     Goals, assists and Man of the Match are tallied across every match the
     player was involved in, INCLUDING the ones he came on in. Counting them
     only from starts lost a substitute's goals: it took one off Frazier's 31
     and would have quietly under-reported every impact player at the club.
     The win record follows the same set: it is a claim about a match the
     player was on the pitch for, not about one he began. */
  let goals = 0, assists = 0, motm = 0;
  for (const r of mine) {
    const m = byId.get(r.id);
    if (!m || !m.played) continue;
    goals += (m.detail?.goals || []).filter((x) => x.num === player.num).length;
    assists += (m.detail?.assists || []).filter((x) => x.num === player.num).length;
    if (m.detail?.motm === player.num) motm++;
  }
  const timeline = [];
  let runGoals = 0, runAssists = 0, runClean = 0;
  /* Which of these he began, so a page leading with starts can count them per
     competition and home and away from the same set. */
  const startIds = new Set(mine.filter((r) => r.role === 'start').map((r) => r.id));
  /* And which of them he is credited a clean sheet for, marked by the engine
     when it applied the club's own answer. */
  const cleanIds = new Set(mine.filter((r) => r.clean).map((r) => r.id));

  for (const m of played) {
    const c = m.competition || 'Other';
    if (!comps.has(c)) {
      comps.set(c, { comp: c, apps: 0, starts: 0, goals: 0, assists: 0, cleanSheets: 0, conceded: 0, motm: 0 });
    }
    const row = comps.get(c);
    row.apps++;
    if (startIds.has(m.id)) row.starts++;

    const g = (m.detail?.goals || []).filter((x) => x.num === player.num).length;
    const a = (m.detail?.assists || []).filter((x) => x.num === player.num).length;
    row.goals += g; row.assists += a;
    if (m.detail?.motm === player.num) row.motm++;

    /* A walkover has no goal record, so it cannot prove a clean sheet and
       must not be counted as one either way. */
    if (m.countsGoals) {
      onRecord++;
      row.conceded += m.theirGoals; conceded += m.theirGoals;
      if (cleanIds.has(m.id)) { row.cleanSheets++; cleanSheets++; runClean++; }
    }
    if (m.outcome === 'W') won++; else if (m.outcome === 'D') drawn++; else if (m.outcome === 'L') lost++;

    runGoals += g; runAssists += a;
    timeline.push({
      id: m.id, date: m.date, iso: m.iso, opponent: m.opponent, outcome: m.outcome,
      scoreline: m.countsGoals ? `${m.ourGoals}-${m.theirGoals}` : 'W/O',
      goals: g, assists: a, motm: m.detail?.motm === player.num,
      conceded: m.countsGoals ? m.theirGoals : null,
      /* For the player page's charts: where it was played, and what the club
         scored while he was in it. A walkover scored nothing. */
      home: !!m.weAreHome,
      started: startIds.has(m.id),
      ourGoals: m.countsGoals ? m.ourGoals : null,
      /* HOW LONG HE WAS ON, where the record can say. Null where it cannot,
         which is most of the archive, and the page prints nothing rather than
         ninety. */
      minutes: minutesPlayed(player.num, m.detail),
      runGoals, runAssists, runClean,
    });
  }

  const timed = timeline.filter((t) => t.minutes != null);
  const minutes = timed.reduce((n, t) => n + t.minutes, 0);

  const decided = won + drawn + lost;
  const pct = (n, of) => (of ? Math.round((n / of) * 100) : 0);

  /* Rank within the squad on the measures the page actually claims a rank
     for. Ties share the better position, the way a league table does. */
  const rankOf = (key) => {
    const vals = squad.map((p) => p[key] || 0).sort((x, y) => y - x);
    const mine = player[key] || 0;
    return mine > 0 ? vals.indexOf(mine) + 1 : null;
  };

  return {
    /* TWO FIGURES, BECAUSE THEY ARE TWO FACTS. `played` used to be starts and
       this key was named for it; `played` now includes substitute
       appearances, so returning it as `starts` published William Clark's
       eleven appearances under the word "Starts". Both are here and each page
       says which it means. */
    apps: played.length,
    starts: mine.filter((r) => r.role === 'start').length,
    bench,
    goals,
    assists,
    involvements: goals + assists,
    motm,
    cleanSheets,
    conceded,
    onRecord,
    won, drawn, lost,
    winPct: pct(won, decided),
    cleanSheetPct: pct(cleanSheets, onRecord),
    concededPerGame: onRecord ? (conceded / onRecord).toFixed(2) : '0.00',
    perGame: played.length ? ((goals + assists) / played.length).toFixed(2) : '0.00',
    goalRank: rankOf('goals'),
    assistRank: rankOf('assists'),
    motmRank: rankOf('motm'),
    cleanSheetRank: rankOf('cleanSheets'),
    byCompetition: [...comps.values()].sort((a, b) => b.apps - a.apps),
    /* MINUTES, and how many matches they could be counted over. The second
       figure is not decoration: 180 minutes is a different claim over two
       matches and over twelve, and without it the page would quietly imply
       the whole season had been counted. */
    minutes,
    minutesGames: timed.length,
    minutesPerStart: timed.length ? Math.round(minutes / timed.length) : null,
    fullMatch: FULL_MATCH,
    timeline,
    last: timeline.slice(-10).reverse(),
  };
}

/* ==========================================================================
   MILESTONES IN SIGHT

   Who is close to a round number, worked out rather than remembered. Charlie
   Dunkley is on 24 appearances, 24 goals and 19 assists, which is three
   milestones in one afternoon and exactly the kind of thing a club notices
   afterwards and wishes it had said beforehand.

   COMPETITIVE ONLY, like every other figure the site publishes, and
   appearances are STARTS, because Sunday-league returns do not record
   substitute appearances or minutes. The band says both out loud rather than
   letting a reader assume the more flattering reading.
   ========================================================================== */
const MILESTONE_STEPS = [
  /* STARTS, at the club's request, and the label says so. It read `apps`
     under "appearances" after the figure and its label were once found to
     disagree (Charlie Dunkley "one appearance from 25" when he had played 25);
     the rule that fixed that still holds - the key and the label name the
     same figure - and the figure the club counts towards is now the start. */
  { key: 'starts', label: 'starts', step: 25 },
  /* AND APPEARANCES, which is a different figure for anybody who has come off
     the bench. `milestones()` drops it where the two are equal, because then
     it is the same afternoon said twice. */
  { key: 'apps', label: 'appearances', step: 25 },
  { key: 'goals', label: 'goals', step: 25 },
  { key: 'assists', label: 'assists', step: 10 },
  { key: 'cleanSheets', label: 'clean sheets', step: 10 },
];

/* MILESTONES IN SIGHT ARE FOR PEOPLE WHO CAN STILL REACH THEM.

   This is the one band on the site that makes a claim about the FUTURE, and
   it was making it about everybody: William Clark has retired and the front
   page had him two assists from ten. He is not two away from anything. The
   same would have been true of the twelve who have left.

   Their record is untouched, which is the point of the distinction. Every
   appearance and every goal stays on the player page, in the leaderboards, in
   the club records and in Those who came before; a career that is finished is
   still a career. What stops is the club saying they are ABOUT to do
   something. Past tense yes, future tense no.

   The filter lives here rather than at the call site because the band and the
   test that decides whether to draw the band both call this, and a band that
   empties itself on a different question from the one it renders is how a
   heading ends up over an empty list. */
export function milestones(players, within = 3) {
  const out = [];
  for (const p of (players || []).filter((x) => isPlaying(x && x.status))) {
    for (const m of MILESTONE_STEPS) {
      /* AN APPEARANCE MILESTONE REACHED IN THE SAME MATCH AS A START
         MILESTONE IS ONE EVENT SAID TWICE. Most of the squad has never been
         an unused substitute, so the two figures are equal and the band
         would print "2 from 25 starts" directly above "2 from 25
         appearances". It is worth saying only where they differ: Jon Lloyd
         is three from 25 appearances and five from 25 starts, and those are
         two different Sundays. Same rule the player pages already keep for
         the leader chips. */
      if (m.key === 'apps' && (Number(p.apps) || 0) === (Number(p.starts) || 0)) continue;
      const v = Number(p[m.key]) || 0;
      /* Nobody is "approaching" their first. A milestone is a number somebody
         has been building towards, so the first step only counts once they are
         most of the way to it. */
      if (v < m.step / 2) continue;
      const next = Math.ceil((v + 1) / m.step) * m.step;
      const away = next - v;
      if (away > within) continue;
      out.push({ player: p, label: m.label, value: v, next, away });
    }
  }
  /* Closest first, then the bigger milestone, so "one goal from 25" leads
     "three assists from 20". */
  return out.sort((a, b) => a.away - b.away || b.next - a.next
    || String(a.player.name).localeCompare(String(b.player.name)));
}

/* ---- The run the club is on RIGHT NOW ---------------------------------
   Not the longest run in the archive, which is what longestStreak() answers
   and what the records page publishes. This counts backwards from the most
   recent match and stops at the first one that breaks it, so it is a claim
   about today and it collapses to nothing the moment the club loses.

   Walkovers are the awkward case and they are handled per run rather than
   globally. A walkover is a win and belongs in an unbeaten run; it carries no
   goal record at all, so it can neither extend nor break a scoring run and is
   skipped there. Counting it as a scoreless draw is what once moved six rows
   of the league table. */
const RUN_KINDS = [
  { key: 'won', label: 'wins in a row', one: 'win', test: (m) => m.outcome === 'W' },
  { key: 'unbeaten', label: 'unbeaten', one: 'match unbeaten', test: (m) => m.outcome !== 'L' },
  {
    key: 'clean', label: 'clean sheets in a row', one: 'clean sheet',
    test: (m) => m.theirGoals === 0, goalRecordOnly: true,
  },
  {
    key: 'scoring', label: 'matches scoring', one: 'match scoring',
    test: (m) => m.ourGoals > 0, goalRecordOnly: true,
  },
];

export function currentRun(matches) {
  const all = (matches || []).filter((m) => m.played)
    .slice().sort((a, b) => (b.iso || '').localeCompare(a.iso || ''));
  if (!all.length) return [];
  return RUN_KINDS.map((k) => {
    const scope = k.goalRecordOnly ? all.filter((m) => m.countsGoals) : all;
    let n = 0;
    for (const m of scope) { if (!k.test(m)) break; n += 1; }
    const from = n ? scope[n - 1] : null;
    return {
      key: k.key, n, label: k.label, one: k.one,
      /* EVERY RUN CARRIES THE BEST ONE, because a live run means nothing on
         its own. "Two wins in a row" under a photograph of a club that won
         eighteen league matches without losing reads as a bad season rather
         than as the second week of a new one. The best gives it a scale, and
         it is the same figure the records page publishes. */
      best: longestStreak(matches || [], k.test, { goalRecordOnly: k.goalRecordOnly }).length,
      /* Where it started, so the band can say since when rather than only how
         many. A run covering everything the club has ever played has no
         "since": it started at the beginning. */
      since: n && n < scope.length ? from : null,
      all: n > 0 && n === scope.length,
    };
  }).filter((r) => r.best > 1);
}

/* ---- How the goals come -----------------------------------------------
   Read off the goal records themselves, using the vocabulary in football.mjs
   so the panel, the pages and this cannot describe the same goal three ways.

   COVERAGE IS RETURNED, not hidden. Four of the club's goals record a body
   part and 141 do not, so any band drawing this has to be able to say what
   share of the goals it is actually describing. A percentage over a quarter
   of the evidence, published without saying so, is the sort of figure that
   gets repeated back as fact. */
export function goalKinds(matches) {
  const goals = (matches || []).filter((m) => m.played && m.countsGoals)
    .flatMap((m) => (m.detail && m.detail.goals) || []);
  const total = goals.length;
  const kinds = [
    { key: 'penalty', label: 'Penalties', test: (g) => !!g.penalty },
    { key: 'set', label: 'From a set piece', test: (g) => !g.penalty && g.type === 'set' },
    { key: 'open', label: 'From open play', test: (g) => !g.penalty && g.type && g.type !== 'set' },
  ];
  const rows = kinds.map((k) => {
    const n = goals.filter(k.test).length;
    return { key: k.key, label: k.label, n, pct: total ? Math.round((n / total) * 100) : 0 };
  }).filter((r) => r.n > 0);
  const known = goals.filter((g) => g.penalty || g.type).length;
  return { rows, total, known, unknown: total - known };
}

/* ---- Every club played ------------------------------------------------
   One row per opponent, newest meeting first.

   Grouped on clubIdentity(), which keeps the SIDE and drops the legal suffix.
   Pure Football FC 2.0 and Pure Football FC 1st Team have different
   identities and stay two rows, because they are two sides and a record that
   merged them would claim wins over a team never played. That was the whole
   reason this used to group on the raw stored name.

   Grouping on the raw name solved that and created the opposite fault: the
   name is whatever somebody typed into the panel, so one club spelled two
   ways becomes two clubs. The archive holds "BPR Men's" and the fixture list
   "BPR FC". Nobody notices in a list of 22 rows, and both rows are wrong -
   each claims a complete record against a club the other row also played.
   clubIdentity() answers both questions at once: it is the same reduction the
   next-match band and the season-ahead band already use, so a club cannot be
   one opponent on one band and two on another.

   The row is LABELLED with the most recent spelling, because the newest
   record is the club's current name for them. */
export function opponentRecords(matches) {
  const map = new Map();
  for (const m of (matches || []).filter((x) => x.played)) {
    if (!m.opponent) continue;
    const k = clubIdentity(m.opponent) || m.opponent;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(m);
  }
  return [...map.values()].map((list) => {
    const s = teamSummary(list);
    const byDate = list.slice().sort((a, b) => (b.iso || '').localeCompare(a.iso || ''));
    const latest = byDate[0];
    return { opponent: latest.opponent, latest, ...s };
  }).sort((a, b) => b.played - a.played
    || String(a.opponent).localeCompare(String(b.opponent)));
}

/* WHO HE DOES IT AGAINST. Every goal he has scored and every assist he has
   made, grouped by the club it came against and ranked by the pair.

   The only thing on a player page with complete coverage that nothing
   published: the minute is on 25 goals of 161 and the body part on 23, so
   every richer cut of a career has to state a fraction, and WHICH CLUB is on
   all of them.

   Grouped on `clubIdentity()`, which is what `opponentRecords()` groups on,
   so the band and the head-to-head cannot disagree about what counts as one
   club: a club spelled two ways is one row, and a 2.0 is not its 1st Team.
   The row takes the most recent spelling, as that function does.

   An own goal belongs to nobody's record (`g.og || g.num == null`), exactly
   as the engine reads it everywhere else. The assist is taken from the flat
   `assists` array rather than off each goal, because that is the list every
   published assist figure is counted from - reading `goal.assist` here would
   cover the 22 goals that carry one and silently lose 121. */
export function playerOpponents(player, matches) {
  const num = Number(player && player.num);
  if (!Number.isFinite(num)) return [];
  const map = new Map();
  for (const m of (matches || []).filter((x) => x.played && x.opponent)) {
    const det = m.detail || {};
    const goals = (det.goals || [])
      .filter((g) => !(g.og || g.num == null) && Number(g.num) === num).length;
    const assists = (det.assists || [])
      .filter((a) => Number(a && a.num != null ? a.num : a) === num).length;
    if (!goals && !assists) continue;
    const k = clubIdentity(m.opponent) || m.opponent;
    if (!map.has(k)) map.set(k, { identity: k, goals: 0, assists: 0, games: 0, list: [] });
    const row = map.get(k);
    row.goals += goals; row.assists += assists; row.games += 1; row.list.push(m);
  }
  return [...map.values()].map((row) => {
    const byDate = row.list.slice().sort((a, b) => (b.iso || '').localeCompare(a.iso || ''));
    return {
      identity: row.identity,
      club: byDate[0].opponent,
      latest: byDate[0],
      goals: row.goals,
      assists: row.assists,
      total: row.goals + row.assists,
      games: row.games,
    };
  }).sort((a, b) => b.total - a.total
    || b.goals - a.goals
    || String(a.club).localeCompare(String(b.club)));
}

/* ==========================================================================
   THE THIRTY ADDED IN AUGUST

   Same contract as everything above: derived from the match records, never
   typed, and each one returns enough for its band to say what it is counting
   over. Several of these read detail the club has only sometimes filled in,
   and every one of those returns its own coverage rather than quietly
   averaging over the records that happen to have it.
   ========================================================================== */

/* How the wins came, by margin. A club that wins 18 of 18 says nothing about
   HOW until you split them, and "eleven by three or more" is the sentence the
   unbeaten record is actually made of. Walkovers carry no goal record, so
   they have no margin and are counted separately rather than as 0. */
export function winMargins(matches) {
  const wins = (matches || []).filter((m) => m.played && m.outcome === 'W');
  const scored = wins.filter((m) => m.countsGoals);
  const map = new Map();
  for (const m of scored) {
    const by = Math.abs((m.ourGoals || 0) - (m.theirGoals || 0));
    map.set(by, (map.get(by) || 0) + 1);
  }
  const rows = [...map.entries()]
    .map(([margin, n]) => ({ margin, n, pct: Math.round((n / scored.length) * 100) }))
    .sort((a, b) => a.margin - b.margin);
  return { rows, wins: wins.length, scored: scored.length, awarded: wins.length - scored.length };
}

/* The scorelines that come up most often, written the club's way round.
   `ourScoreline`, never `scoreline`: matches are stored home-goals-first, and
   a list of bare scores with no venue beside them reading "0-12" under "most
   common" is the same bug that once put 0-12 under Biggest win. */
export function commonScorelines(matches, n = 6) {
  const map = new Map();
  for (const m of (matches || []).filter((x) => x.played && x.countsGoals)) {
    const s = m.ourScoreline || '';
    if (!s) continue;
    map.set(s, (map.get(s) || 0) + 1);
  }
  return [...map.entries()]
    .map(([scoreline, count]) => ({ scoreline, count }))
    .sort((a, b) => b.count - a.count || a.scoreline.localeCompare(b.scoreline))
    .slice(0, n);
}

/* The record month by month, oldest first. Keyed on the ISO year-month so two
   Septembers in different seasons are two rows: a club in its second season
   comparing "September" against "September" without the year is comparing a
   division it was promoted out of with the one it went into. */
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function byMonth(matches) {
  const map = new Map();
  for (const m of (matches || []).filter((x) => x.played && x.iso)) {
    const key = String(m.iso).slice(0, 7);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(m);
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, list]) => ({
      key,
      label: `${MONTH_SHORT[Number(key.slice(5, 7)) - 1]} ${key.slice(2, 4)}`,
      ...teamSummary(list),
    }));
}

/* From the spot. Scored comes off the goal records, missed and conceded off
   the match detail, and the takers are counted from the goals so the band can
   name who takes them without a second list to keep in step. */
export function penaltyRecord(matches, nameFor) {
  const played = (matches || []).filter((m) => m.played);
  const goals = played.flatMap((m) => (m.detail && m.detail.goals) || []);
  const pens = goals.filter((g) => g.penalty);
  const missed = played.flatMap((m) => (m.detail && m.detail.penaltiesMissed) || []);
  const conceded = played.flatMap((m) => (m.detail && m.detail.penaltiesConceded) || []);
  const map = new Map();
  for (const g of pens) map.set(g.num, (map.get(g.num) || 0) + 1);
  const takers = [...map.entries()]
    .map(([num, n]) => ({ num, n, name: (nameFor && nameFor(num)) || '' }))
    .sort((a, b) => b.n - a.n || String(a.name).localeCompare(String(b.name)));
  return {
    scored: pens.length,
    missed: missed.length,
    conceded: conceded.length,
    takers,
    /* Awarded, which is scored plus missed, because a conversion rate over
       scored alone is 100% by construction. */
    awarded: pens.length + missed.length,
  };
}

/* Cards, AS RECORDED, and the second half of that phrase is the whole point.
   Eight yellows and two reds across 35 matches is not a disciplinary record,
   it is what got written down: Sunday-league match returns often do not carry
   cards at all. So this reports how many matches carry any card record beside
   the totals, and a band drawing it has to say so. */
export function disciplineRecord(matches) {
  const played = (matches || []).filter((m) => m.played);
  /* KEY PRESENCE, not truthiness. An empty array is a record saying nobody
     was booked, and it is the commonest case: 30 of the club's 33 matches. A
     truthiness test counts those as "recorded" too, which happens to give the
     right answer here and would give the wrong one the moment a match was
     entered with no card list at all. */
  const has = (m) => !!m.detail && ('yellowCards' in m.detail || 'redCards' in m.detail);
  return {
    yellow: played.flatMap((m) => (m.detail && m.detail.yellowCards) || []).length,
    red: played.flatMap((m) => (m.detail && m.detail.redCards) || []).length,
    conceded: played.flatMap((m) => (m.detail && m.detail.opponentRedCards) || []).length,
    played: played.length,
    recorded: played.filter(has).length,
  };
}

/* ---- A MANAGER'S RECORD ------------------------------------------------
   What a manager is judged on is the same evidence every other figure here
   comes from, arranged around the person who picked the side: the result, the
   shape he set up in, and how many different players he needed to do it.

   ONE THING IS NOT DERIVED, and it is the reason this takes a `from` date
   rather than assuming: a record belongs to whoever was in charge for it.
   Stephen Epathite founded the club, so his record is the club's entire
   competitive history and the two happen to be the same list - but writing
   that assumption into the engine is how the next manager inherits eighteen
   wins he had nothing to do with. Matches before `from` are not his.

   Everything else composes what the engine already derives, rather than
   counting it a second way: teamSummary knows a walkover carries three points
   and no goals, byCompetition and formationUse already group, and
   PLAYERS USED IS NOT COUNTED OFF THE TEAM SHEETS. A name on the bench with
   nothing beside it is not an appearance, the archive's `on` field came after
   the fact, and the engine has already settled all of that in playerStats -
   so the caller passes the season's players and the count is who actually
   played. Counting sheets here would disagree with the squad page. */
export function managerRecord(matches, players, { from = '' } = {}) {
  const mine = (matches || []).filter((m) => m.played
    && (!from || String(m.iso || '') >= String(from)));
  const numOf = (x) => (x && typeof x === 'object' ? x.num : x);
  const elevens = new Set();
  let sheets = 0;
  for (const m of mine) {
    const st = ((m.detail && m.detail.starters) || []).map(numOf).filter((n) => n != null);
    if (!st.length) continue;
    sheets++;
    elevens.add(st.map(Number).sort((a, b) => a - b).join(','));
  }
  const squad = (players || []).filter((p) => ((p.starts || 0) + (p.subApps || 0)) > 0);
  const summary = teamSummary(mine);
  return {
    ...summary,
    matches: mine,
    formations: formationUse(mine),
    competitions: byCompetition(mine),
    homeAway: homeAwaySplit(mine),
    best: biggestWin(mine),
    worst: heaviestDefeat(mine),
    discipline: disciplineRecord(mine),
    playersUsed: squad.length,
    everPresent: squad.filter((p) => (p.starts || 0) === summary.played && summary.played > 0).length,
    /* How often he changed it. One unchanged side all season is one eleven. */
    elevensUsed: elevens.size,
    sheets,
    first: mine.slice().sort((a, b) => String(a.iso).localeCompare(String(b.iso)))[0] || null,
    last: mine.slice().sort((a, b) => String(b.iso).localeCompare(String(a.iso)))[0] || null,
  };
}

/* Which shapes the club sets up in, and how each one has gone. */
export function formationUse(matches) {
  const map = new Map();
  for (const m of (matches || []).filter((x) => x.played && x.detail && x.detail.formation)) {
    const f = String(m.detail.formation);
    if (!map.has(f)) map.set(f, []);
    map.get(f).push(m);
  }
  const total = [...map.values()].reduce((n, l) => n + l.length, 0);
  return {
    rows: [...map.entries()]
      .map(([formation, list]) => ({
        formation,
        n: list.length,
        won: list.filter((m) => m.outcome === 'W').length,
        pct: total ? Math.round((list.length / total) * 100) : 0,
      }))
      .sort((a, b) => b.n - a.n || a.formation.localeCompare(b.formation)),
    total,
    of: (matches || []).filter((x) => x.played).length,
  };
}

/* Every ground the club has played on, with the record there. */
export function venueRecords(matches) {
  const map = new Map();
  for (const m of (matches || []).filter((x) => x.played && x.venue)) {
    const v = String(m.venue);
    if (!map.has(v)) map.set(v, []);
    map.get(v).push(m);
  }
  return [...map.entries()]
    .map(([venue, list]) => ({ venue, home: list.some((m) => m.weAreHome), ...teamSummary(list) }))
    .sort((a, b) => b.played - a.played || a.venue.localeCompare(b.venue));
}

/* How the squad breaks down, by the position group each player is recorded
   in. Derived from the squad, not set anywhere: there is no "how many
   defenders" field and there must not be one, because it would disagree with
   the team sheets the moment somebody moved. */
const GROUP_NAME = { gk: 'Goalkeepers', def: 'Defenders', mid: 'Midfielders', fwd: 'Forwards' };
const GROUP_ORDER = ['gk', 'def', 'mid', 'fwd'];
export function squadShape(players) {
  const list = (players || []).filter((p) => !p.trialist);
  return GROUP_ORDER
    .map((key) => ({
      key,
      label: GROUP_NAME[key],
      n: list.filter((p) => p.positionGroup === key).length,
    }))
    .filter((r) => r.n > 0);
}

/* The longest run of consecutive appearances in which a player scored. Read
   off each player's OWN sequence of appearances, not the club's fixture list,
   so a run is not broken by a match somebody was not involved in. */
export function scoringRuns(players, matches, n = 6) {
  return (players || [])
    .filter((p) => !p.trialist && (p.goals || 0) > 0)
    .map((p) => ({ player: p, run: playerStreak(p, matches, (r) => (r.goals || 0) > 0) }))
    .filter((r) => r.run.length > 1)
    .sort((a, b) => b.run.length - a.run.length
      || (b.player.goals || 0) - (a.player.goals || 0)
      || String(a.player.name).localeCompare(String(b.player.name)))
    .slice(0, n);
}

/* THE CLUB'S FIRSTS. A club founded in 2025 has all of them inside two
   seasons, and none of them is stored anywhere: they are the earliest record
   that satisfies each test. Every card names the opponent with no venue
   beside it, so every scoreline is `ourScoreline`. */
export function clubFirsts(matches, nameFor) {
  const asc = (matches || []).filter((m) => m.played)
    .slice().sort((a, b) => String(a.iso || '').localeCompare(String(b.iso || '')));
  if (!asc.length) return [];
  const out = [];
  const card = (label, m, who) => {
    if (!m) return;
    out.push({
      label,
      value: m.isWalkover ? 'W/O' : (m.ourScoreline || m.scoreline || ''),
      who: `${who ? `${who} · ` : ''}${m.opponent}`,
      date: m.iso,
      href: m.slug ? `/matches/${m.slug}.html` : '',
    });
  };
  card('First match', asc[0]);
  card('First win', asc.find((m) => m.outcome === 'W'));
  const firstGoal = asc.find((m) => m.countsGoals && (m.ourGoals || 0) > 0);
  const scorer = firstGoal && ((firstGoal.detail && firstGoal.detail.goals) || [])[0];
  card('First goal', firstGoal, scorer && nameFor ? nameFor(scorer.num) : '');
  card('First clean sheet', asc.find((m) => m.countsGoals && m.theirGoals === 0));
  card('First cup tie', asc.find((m) => isCup(m)));
  return out;
}

/* ---- Five more, August ----------------------------------------------------
   Each one checked against the records before it was written. A sixth was
   dropped in the checking: players who have appeared in more than one season
   is zero, because only two matches of 26/27 have been played, so a band
   about the club's founding core would have published an empty heading. */

/* WHERE THE GOALS COME FROM, meaning which part of the side scores them, not
   which part of the pitch. Zone is recorded on 3 goals of 141 and could not
   carry a band; the scorer's position group is known for every goal, so this
   asks the question the evidence can actually answer. */
export function goalsByGroup(matches, players) {
  const by = new Map((players || []).map((p) => [p.num, p.positionGroup]));
  const out = new Map();
  let unknown = 0;
  const goals = (matches || []).filter((m) => m.played)
    .flatMap((m) => (m.detail && m.detail.goals) || []);
  for (const g of goals) {
    const grp = by.get(g.num);
    if (!grp) { unknown += 1; continue; }
    out.set(grp, (out.get(grp) || 0) + 1);
  }
  const total = [...out.values()].reduce((n, v) => n + v, 0);
  return {
    rows: GROUP_ORDER.filter((k) => out.has(k)).map((key) => ({
      key,
      label: GROUP_NAME[key],
      n: out.get(key),
      pct: total ? Math.round((out.get(key) / total) * 100) : 0,
    })),
    total,
    /* Goals whose scorer is not in the squad list, said rather than dropped. */
    unknown,
    of: goals.length,
  };
}

/* THE DEFEATS. The mirror of the biggest wins, and it belongs on the same
   page for the same reason the walkovers band does: a record is believable in
   proportion to how plainly it says what went the other way. */
export function heaviestDefeats(matches, n = 6) {
  return (matches || [])
    .filter((m) => m.played && m.countsGoals && m.outcome === 'L')
    .map((m) => ({ m, by: (m.theirGoals || 0) - (m.ourGoals || 0) }))
    .sort((a, b) => b.by - a.by || String(b.m.iso).localeCompare(String(a.m.iso)))
    .slice(0, n);
}

/* GOALS PER APPEARANCE, over a floor. Without a floor this is a list of
   whoever happened to score on their only outing, which says nothing about
   anybody: the floor is stated on the band rather than applied quietly. */
export function scoringRate(players, min = 5, n = 6) {
  return (players || [])
    .filter((p) => !p.trialist && (p.apps || 0) >= min && (p.goals || 0) > 0)
    .map((p) => ({ player: p, rate: (p.goals || 0) / (p.apps || 1) }))
    .sort((a, b) => b.rate - a.rate
      || (b.player.goals || 0) - (a.player.goals || 0)
      || String(a.player.name).localeCompare(String(b.player.name)))
    .slice(0, n);
}

/* ==========================================================================
   WHICH SEASON IS WHICH

   One typed string, '25/26', was answering three different questions across
   88 call sites, and it was right only because all three answers happened to
   be the same season. These are the two that have to be derived; the third,
   the season the club WON, comes off the season records themselves.

   They live here rather than inside dataset.mjs so the suite can run the
   REAL derivation against a simulated fixture list instead of a second copy
   of it. A test that re-implements the rule proves the two implementations
   agree and nothing about whether the rule is right.
   ========================================================================== */

/* THE SEASON THE CLUB'S FIGURES DESCRIBE: the latest season with a
   competitive match played. Pre-season friendlies must not move it, which is
   the whole reason this reads `competitive` - in August the club has six
   26/27 friendlies on the record and is still, correctly, a 25/26 club. */
export function figuresSeason(competitive, fallback = '') {
  const names = [...new Set(
    (competitive || []).filter((m) => m.played && m.season).map((m) => m.season),
  )].sort();
  return names[names.length - 1] || fallback;
}

/* THE SEASON `table` DESCRIBES, asked of the table rather than the calendar.
   The site holds exactly one transcribed standing, so taking the latest season
   with league matches would caption last season's final table with this
   season's name from the first whistle of a new one. Its own row reconciles
   with exactly one season's league record, which is the same comparison
   `npm run verify` makes to prove the transcription honest. */
export function tableSeasonOf(table, competitive, fallback = '') {
  const ours = (table || []).find((r) => r.us);
  if (!ours) return fallback;
  const names = [...new Set(
    (competitive || []).filter((m) => m.season).map((m) => m.season),
  )].sort().reverse();
  for (const name of names) {
    const lg = (competitive || []).filter((m) => m.played && isLeague(m) && m.season === name);
    if (!lg.length) continue;
    const won = lg.filter((m) => m.outcome === 'W').length;
    const gf = lg.reduce((n, m) => n + (m.ourGoals || 0), 0);
    if (lg.length === ours.played && won === ours.won && gf === ours.goalsFor) return name;
  }
  return fallback;
}

/* ==========================================================================
   THIS WEEK IN THE CLUB'S HISTORY

   The matches the club has played at this time of year before. Not a game -
   a band - and the one thing on the site that answers "have we been here
   before" on the week somebody is asking it.

   THE WEEK IS THE NEXT FIXTURE'S, NOT THE BUILD CLOCK'S, and that is the
   whole design rather than a detail. The obvious anchor is today, and today
   is the one anchor this site cannot use: the generated output is committed,
   so a band reading the clock rewrites its page on every build and shows up
   as a diff on a day nobody touched the repository - the trap `DTSTAMP` in
   the calendar feed already fell into once. Worse, a static site is only as
   fresh as its last deploy, so "this week" would quietly mean the week of
   whenever somebody last pushed.

   Anchored to the fixture, it moves when the fixture moves, which is a real
   change to real data, and it says something more useful than the calendar
   could: these are the afternoons the club has had on the weekend it is
   about to play. With nothing to come - May, say - it falls back to the last
   match played, so the band has an anchor in the summer as well.

   A DIFFERENT CALENDAR YEAR, which is what stops last Sunday appearing as
   history. Within a few days of the anchor and in the same year is the match
   the anchor IS, or the one beside it; the band is about the years before.
   ========================================================================== */

/* Day of the year, 1-366, so two dates in different years are comparable. */
const dayOfYear = (iso) => {
  const t = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(t.getTime())) return null;
  return Math.round((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000) + 1;
};

export function thisWeekInHistory(matches, anchorIso, days = 3) {
  const centre = dayOfYear(anchorIso);
  if (centre == null) return [];
  const year = Number(String(anchorIso).slice(0, 4));
  return (matches || []).filter((m) => {
    if (!m.played || !m.iso) return false;
    if (Number(String(m.iso).slice(0, 4)) === year) return false;
    const n = dayOfYear(m.iso);
    if (n == null) return false;
    /* Wrapped, so a fixture on 2 January still finds a match on 30 December:
       a straight subtraction would call them 363 days apart. */
    const gap = Math.abs(n - centre);
    return Math.min(gap, 366 - gap) <= days;
  }).sort((a, b) => String(b.iso).localeCompare(String(a.iso)));
}
