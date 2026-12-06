/* ==========================================================================
   FIVE GAMES, COUNTED RATHER THAN TYPED

   The same rule as `quiz-bank.mjs`, which this file is a sibling of rather
   than a copy: not one figure below is written down, and neither is a single
   wrong option. A figure typed by hand is a figure that can disagree with the
   page publishing it, and it is wrong from the following season with nobody
   to notice.

   WHY FIVE GAMES AND NOT FIFTY MORE QUESTIONS. The quiz asks one shape of
   question - four options, one right - and that shape refuses whole classes
   of thing the record knows. It cannot ask anything whose answer ties,
   because three right answers would be marked wrong. It cannot ask for a
   figure nobody could rule out by implausibility, because the three wrong
   options would give it away. Each game here exists because it can ask
   something the quiz has to turn down:

   - HIGHER OR LOWER needs no wrong options at all, so it can compare any two
     men on any figure, and it never runs out.
   - GUESS THE SCORE takes its wrong options from other real afternoons, so
     the reader is choosing between four things that actually happened.
   - HOW CLOSE needs no options either, so it can ask for a number straight
     out, and being near is worth something.
   - GUESS THE PLAYER is the record read backwards: the figures are the
     question and the man is the answer.
   - TWO TRUTHS AND A LIE is the only one with a MADE-UP number in it, and it
     is made by nudging a real one rather than invented, so the lie is always
     the same distance from the truth and is always explained afterwards.

   A TIE IS STILL NOT A QUESTION. Higher or lower refuses a level pair in the
   browser, guess the player refuses an option list containing two men with
   the same answer, and nothing here asks who leads a ranking that is shared.

   NOTHING RANDOM HAPPENS AT BUILD TIME. The output of this site is committed,
   so a pool shuffled here would rewrite games.html on every build and show up
   as a diff on a day nobody touched it - the trap `DTSTAMP` in the calendar
   feed already fell into. Every order below is derived and stable; the
   shuffle is the browser's, once per visit, which is also what makes a game
   worth playing twice.

   NO SQUAD NUMBERS, in a clue, an option or an answer. The club plays with
   none: the number is a storage key, and the suite asks every generated page
   about every player's own key.
   ========================================================================== */

import { fmtDate } from './stats.mjs';

/* The squad record joined onto the derived figures. `d.players` is keyed by
   the storage number and carries no name, so every game here needs the join
   and doing it once is the difference between one answer and five. */
export function gamePlayers(d) {
  const byNum = new Map((d.squad || []).map((p) => [p.num, p]));
  return (d.players || []).map((p) => {
    const s = byNum.get(p.num) || {};
    return {
      name: s.name || '', slug: s.slug || '', position: s.position || '',
      gk: !!s.gk,
      starts: p.starts || 0, apps: p.apps || 0, goals: p.goals || 0,
      assists: p.assists || 0, cleanSheets: p.cleanSheets || 0,
      motm: p.motm || 0, saves: p.saves || 0, minutes: p.minutes || 0,
      matches: p.matches || [],
    };
  }).filter((p) => p.name && p.starts > 0);
}

/* Round a real ceiling up to something a slider can be labelled with. */
const roundUp = (n) => {
  const step = n > 400 ? 100 : n > 150 ? 50 : n > 60 ? 10 : n > 20 ? 5 : 2;
  return Math.max(step, Math.ceil(n / step) * step);
};

/* THE CAP MUST SIT ABOVE THE CEILING, NOT ON IT. The first version topped the
   slider at the family's own highest value rounded up, and for the season
   that HOLDS the record those are the same number: "how many did the club
   concede in 25/26" came out as 25 on a track running 0 to 25, so the answer
   was the right-hand end of the slider and the reader had to know nothing at
   all. A fifth of headroom first, then the rounding, so the record still
   sits near the top - which is true and is a clue rather than the answer. */
const capFor = (max) => {
  const cap = roundUp(max * 1.2);
  return cap > max ? cap : roundUp(max + 1);
};

/* Pick `want` evenly spaced items out of a list, first and last included.
   Deterministic, because the alternative is a build that rewrites itself. */
const spread = (arr, want) => {
  if (arr.length <= want) return arr.slice();
  const out = [];
  for (let i = 0; i < want; i += 1) out.push(arr[Math.round((i * (arr.length - 1)) / (want - 1))]);
  return [...new Set(out)];
};

export const CAPS = { score: 20, close: 16, who: 12, lie: 8 };

/* A STATEMENT THAT CANNOT OPEN A ROUND. The three are shuffled in the
   browser, so any of them may be read first and none may lean on the one
   before it. The quiz keeps the same rule for its questions, under the name
   DANGLING, and for the same reason. */
export const LEANS = [/^(it|he|they|and|that|those)\b/i];

export function gamesBank(d) {
  const players = gamePlayers(d);
  const comp = (d.competitive || []).filter((x) => x.played)
    .sort((a, b) => String(a.iso).localeCompare(String(b.iso)));
  const scoring = comp.filter((x) => x.countsGoals);
  const seasons = [...new Set(comp.map((x) => x.season))].filter(Boolean).sort();

  return {
    hilo: hiloPool(players),
    score: scorePool(scoring),
    close: closePool(d, players, comp, scoring, seasons),
    who: whoPool(d, players, scoring),
    lie: liePool(d, players, comp, scoring),
    seasons,
  };
}

/* ---- 1. HIGHER OR LOWER ------------------------------------------------
   The pool is the men, not the pairs. Forty-seven players make a thousand
   pairs and four metrics make four thousand questions, which is a page
   nobody could download; the browser draws the pair instead, which is both
   smaller and endless.

   A METRIC IS ONLY OFFERED WHERE ENOUGH MEN HAVE ONE. Clean sheets are
   credited to eighteen players and saves to one, so "who has made more
   saves" would be a question with no second man in it - the game would
   either tie every round or compare the keeper with himself. Six is the
   floor, which is enough for the browser to find a differing pair without
   drawing the same two men over and over.

   BOTH MEN MUST HAVE A FIGURE. A defender on no goals against a striker on
   thirty is not a question about football, and a pool that allowed it would
   serve one every third round, because most of the squad has never scored.
   The browser picks from the eligible list per metric for that reason. */
function hiloPool(players) {
  /* The singular is carried rather than derived. Dropping a trailing "s" is
     right for all five of these and is a rule that breaks on the first unit
     that does not take one, in a place nobody would look - the game would
     simply read "1 awards" at somebody, which is exactly what it did. */
  const METRICS = [
    { k: 'starts', q: 'more starts', unit: 'starts', one: 'start' },
    { k: 'goals', q: 'more goals', unit: 'goals', one: 'goal' },
    { k: 'assists', q: 'more assists', unit: 'assists', one: 'assist' },
    { k: 'cleanSheets', q: 'more clean sheets', unit: 'clean sheets', one: 'clean sheet' },
    { k: 'motm', q: 'more Player of the Match awards', unit: 'awards', one: 'award' },
  ];
  const keep = METRICS.filter((m) => players.filter((p) => p[m.k] > 0).length >= 6);
  return {
    metrics: keep,
    rows: players.map((p) => ({
      n: p.name,
      s: p.slug,
      v: keep.map((m) => p[m.k]),
    })),
  };
}

/* ---- 2. GUESS THE SCORE ------------------------------------------------
   THE WRONG OPTIONS ARE OTHER REAL AFTERNOONS, taken from the matches either
   side of this one in the archive rather than from the archive's commonest
   scorelines. Commonest would be correct and would read as a template: the
   same three wrong options under every card, round after round. Neighbours
   vary, and a reader who remembers the run has to remember which was which.

   Spread across the whole record rather than the last twenty, so a game
   about the club's history is not a game about the last two months. */
function scorePool(scoring) {
  const pool = spread(scoring.filter((m) => m.ourScoreline), CAPS.score);
  const all = scoring.map((m) => m.ourScoreline);
  return pool.map((m) => {
    const at = scoring.indexOf(m);
    const wrong = [];
    for (let step = 1; wrong.length < 3 && step < scoring.length; step += 1) {
      for (const j of [at - step, at + step]) {
        const line = all[j];
        if (!line || line === m.ourScoreline || wrong.includes(line)) continue;
        wrong.push(line);
        if (wrong.length >= 3) break;
      }
    }
    if (wrong.length < 3) return null;
    return {
      opp: m.opponent,
      ha: m.homeAway,
      date: fmtDate(m.date),
      comp: m.competition || '',
      a: m.ourScoreline,
      w: wrong,
      href: `/matches/${m.slug || m.id}.html`,
    };
  }).filter(Boolean);
}

/* ---- 3. HOW CLOSE CAN YOU GET ------------------------------------------
   A slider, so there is nothing to rule out and nothing to invent: this is
   the one game that can ask a figure straight out, which is why it carries
   the questions the quiz refuses for want of three honest wrong options.

   THE TOP OF THE SLIDER IS A REAL CEILING, NOT A MULTIPLE OF THE ANSWER.
   The obvious cap is twice the figure rounded up, and it is the one cap that
   cannot be used: it puts the answer at the exact middle of the track every
   single time, so a reader who worked that out would never have to know a
   thing. Each question's cap is instead the record's own highest value for
   that KIND of figure, rounded up - the most goals any season has held, the
   most starts any player has - so the answer falls wherever it actually
   falls, and for the question that IS the record the slider simply tops out
   just above it. */
function closePool(d, players, comp, scoring, seasons) {
  const out = [];
  const add = (rec) => {
    if (rec && Number.isFinite(rec.a) && rec.a >= 0 && rec.max > 0) out.push(rec);
  };
  const perSeason = (fn) => seasons.map((s) => fn(comp.filter((x) => x.season === s),
    scoring.filter((x) => x.season === s), s));

  const goalsBySeason = perSeason((c, sc) => sc.reduce((n, x) => n + (x.ourGoals || 0), 0));
  const concBySeason = perSeason((c, sc) => sc.reduce((n, x) => n + (x.theirGoals || 0), 0));
  const playedBySeason = perSeason((c) => c.length);
  const sheetsBySeason = perSeason((c, sc) => sc.filter((x) => (x.theirGoals || 0) === 0).length);

  const capGoals = capFor(Math.max(...goalsBySeason, 1));
  const capConc = capFor(Math.max(...concBySeason, 1));
  const capPlayed = capFor(Math.max(...playedBySeason, 1));
  const capSheets = capFor(Math.max(...sheetsBySeason, 1));

  seasons.forEach((s, i) => {
    add({
      k: `goals-${s}`,
      q: `How many goals did the club score in ${s}?`,
      a: goalsBySeason[i], max: capGoals, unit: 'goals',
      why: `In ${scoring.filter((x) => x.season === s).length} matches that carry a score.`,
    });
    add({
      k: `conc-${s}`,
      q: `How many goals did the club concede in ${s}?`,
      a: concBySeason[i], max: capConc, unit: 'goals',
      why: `Against ${goalsBySeason[i]} scored at the other end.`,
    });
    add({
      k: `played-${s}`,
      q: `How many competitive matches did the club play in ${s}?`,
      a: playedBySeason[i], max: capPlayed, unit: 'matches',
      why: `Won ${comp.filter((x) => x.season === s && x.outcome === 'W').length}.`,
    });
    add({
      k: `sheets-${s}`,
      q: `How many clean sheets did the club keep in ${s}?`,
      a: sheetsBySeason[i], max: capSheets, unit: 'clean sheets',
      why: `From ${scoring.filter((x) => x.season === s).length} matches played out.`,
    });
  });

  /* The club's whole record, capped against itself rounded up: there is no
     larger family to measure a career total against, and a cap taken from
     some other quantity would be a number with no meaning behind it. */
  const totalGoals = scoring.reduce((n, x) => n + (x.ourGoals || 0), 0);
  add({
    k: 'all-goals',
    q: 'How many goals has the club scored in competitive football, all seasons?',
    a: totalGoals, max: capFor(totalGoals), unit: 'goals',
    why: `Across ${scoring.length} matches with a score on record.`,
    href: '/stats.html',
  });
  add({
    k: 'all-played',
    q: 'How many competitive matches has the club played altogether?',
    a: comp.length, max: capFor(comp.length), unit: 'matches',
    why: `Won ${comp.filter((x) => x.outcome === 'W').length}, drawn ${comp.filter((x) => x.outcome === 'D').length}, lost ${comp.filter((x) => x.outcome === 'L').length}.`,
    href: '/results.html',
  });
  add({
    k: 'clubs',
    q: 'How many different clubs have the Angels played competitively?',
    a: new Set(comp.map((x) => x.opponent)).size,
    max: capFor(new Set(comp.map((x) => x.opponent)).size), unit: 'clubs',
    why: 'Counted on the club as it is stored, league and cup together.',
    href: '/results.html',
  });

  /* A person's figure, capped by the man who holds the record for it. */
  const top = (k) => players.slice().sort((a, b) => b[k] - a[k])[0];
  const scorer = top('goals');
  const starter = top('starts');
  const maker = top('assists');
  if (scorer && scorer.goals > 0) {
    add({
      k: 'top-goals',
      q: `${scorer.name} is the club's leading scorer. How many has he got?`,
      a: scorer.goals, max: capFor(scorer.goals), unit: 'goals',
      why: `In ${scorer.starts} starts, all competitions.`,
      href: scorer.slug ? `/players/${scorer.slug}.html` : '',
    });
  }
  if (starter && starter.starts > 0) {
    add({
      k: 'top-starts',
      q: `Nobody has started more matches than ${starter.name}. How many?`,
      a: starter.starts, max: capFor(starter.starts), unit: 'starts',
      why: `Out of ${comp.length} competitive matches the club has played.`,
      href: starter.slug ? `/players/${starter.slug}.html` : '',
    });
  }
  if (maker && maker.assists > 0) {
    add({
      k: 'top-assists',
      q: `${maker.name} has made more assists than anybody. How many?`,
      a: maker.assists, max: capFor(maker.assists), unit: 'assists',
      why: `Alongside ${maker.goals} goals of his own.`,
      href: maker.slug ? `/players/${maker.slug}.html` : '',
    });
  }
  add({
    k: 'scorers',
    q: 'How many different players have scored for the club?',
    a: players.filter((p) => p.goals > 0).length,
    max: capFor(players.length), unit: 'players',
    why: `Out of ${players.length} who have started a competitive match.`,
    href: '/stats.html',
  });

  return out.slice(0, CAPS.close);
}

/* ---- 4. GUESS THE PLAYER -----------------------------------------------
   The record read backwards. Four clues, vaguest first, and the score is how
   few of them it took - which is the only game here where answering early is
   worth more, and the reason it is the closest thing to a daily puzzle.

   THE OPTIONS ARE HIS NEAREST NEIGHBOURS BY STARTS, not three names drawn out
   of the squad. A man with forty starts beside three who have two apiece is
   a question the second clue settles for anybody, and the clues after it
   would be furniture. Neighbours make every clue do work.

   A CLUE NEVER NAMES HIM and never names a figure that is on the option
   buttons, which is the whole of the trick: the clues are figures and the
   answers are men, so the two can never collide. */
function whoPool(d, players, scoring) {
  const byStarts = players.slice().sort((a, b) => b.starts - a.starts);
  const pool = spread(byStarts.filter((p) => p.starts >= 5), CAPS.who);
  const matchById = new Map(scoring.map((m) => [m.id, m]));

  return pool.map((p) => {
    const at = byStarts.indexOf(p);
    const others = [];
    for (let step = 1; others.length < 3 && step < byStarts.length; step += 1) {
      for (const j of [at - step, at + step]) {
        const q = byStarts[j];
        if (!q || q.name === p.name || others.some((x) => x.name === q.name)) continue;
        others.push(q);
        if (others.length >= 3) break;
      }
    }
    if (others.length < 3) return null;

    /* His best single afternoon, which is the clue a supporter actually
       remembers. Nothing is invented where the record has none: the fourth
       clue falls back through awards, clean sheets and minutes, and a man
       with none of those gets three clues rather than a made-up fourth. */
    let best = null;
    for (const r of p.matches) {
      const got = (r.goals || 0) + (r.assists || 0);
      if (got > 0 && (!best || got > (best.goals || 0) + (best.assists || 0))) best = r;
    }
    const bestM = best && matchById.get(best.id);
    const parts = [];
    if (bestM) {
      const bits = [];
      if (best.goals) bits.push(`${best.goals} goal${best.goals === 1 ? '' : 's'}`);
      if (best.assists) bits.push(`${best.assists} assist${best.assists === 1 ? '' : 's'}`);
      parts.push(`His best afternoon was ${bits.join(' and ')} in one match, ${bestM.homeAway.toLowerCase()} to ${bestM.opponent}.`);
    }
    if (p.motm > 0) parts.push(`He has been Player of the Match ${p.motm} time${p.motm === 1 ? '' : 's'}.`);
    if (p.cleanSheets > 0) parts.push(`He has been credited with ${p.cleanSheets} clean sheet${p.cleanSheets === 1 ? '' : 's'}.`);
    if (p.minutes > 0) parts.push(`The record has him on the pitch for ${p.minutes} minutes.`);

    const clues = [
      p.position ? `He is a ${p.position.toLowerCase()}.` : 'He has played across the side.',
      `He has started ${p.starts} competitive match${p.starts === 1 ? '' : 'es'} for the club.`,
      p.goals || p.assists
        ? `He has ${p.goals} goal${p.goals === 1 ? '' : 's'} and ${p.assists} assist${p.assists === 1 ? '' : 's'}.`
        : 'He has never scored for the club, and has never been asked to.',
      parts[0] || '',
    ].filter(Boolean);
    if (clues.length < 3) return null;

    return {
      clues,
      a: p.name,
      w: others.map((x) => x.name),
      href: p.slug ? `/players/${p.slug}.html` : '',
    };
  }).filter(Boolean);
}

/* ---- 5. TWO TRUTHS AND A LIE -------------------------------------------
   THE ONLY MADE-UP NUMBER ON THE PAGE, and it is made by moving a real one
   rather than by inventing one. A figure plucked out of the air is either
   absurd (and the round is free) or it is a coincidence waiting to be true
   next month. Nudging the real figure by about two fifths is far enough that
   somebody who knows the club will catch it and near enough that somebody who
   does not cannot catch it by smell, and because the real figure is carried
   alongside, the answer screen can always say what it actually is.

   THE THREE STATEMENTS IN A ROUND ARE THE SAME SHAPE. Mixing one about the
   club with two about a person hands the round to anybody who notices which
   one is the odd one out, which is a game about layout rather than about
   football.

   AND EVERY STATEMENT STANDS ALONE, which is the quiz's own rule about
   dangling questions arriving here by a different door. These were written
   as a paragraph - "The club has played 44 competitive matches." then "It
   has scored 184 goals in them." then "It has conceded 32." - and the three
   are SHUFFLED in the browser, so the round opened, live, on a sentence
   reading "It has conceded 32." with nothing anywhere for "it" to mean.
   Found by playing it rather than by reading it. Every statement names its
   own subject and its own unit now, and the suite refuses one that opens
   with a pronoun.

   WHICH ONE LIES ROTATES BY ROUND, deterministically. Picking it at build
   time with a shuffle would rewrite the page on every build; always picking
   the first would be a game anybody wins twice. */
function liePool(d, players, comp, scoring) {
  const nudge = (v) => {
    const delta = Math.max(2, Math.round(v * 0.4));
    return v > delta ? v - delta : v + delta;
  };
  const rounds = [];
  const byGoals = players.slice().sort((a, b) => b.goals - a.goals);
  const byStarts = players.slice().sort((a, b) => b.starts - a.starts);
  const byAssists = players.slice().sort((a, b) => b.assists - a.assists);
  const totalGoals = scoring.reduce((n, x) => n + (x.ourGoals || 0), 0);
  const conceded = scoring.reduce((n, x) => n + (x.theirGoals || 0), 0);
  const sheets = scoring.filter((x) => (x.theirGoals || 0) === 0).length;
  const margins = scoring.filter((x) => x.outcome === 'W')
    .map((x) => (x.ourGoals || 0) - (x.theirGoals || 0)).sort((a, b) => b - a);

  const fact = (v, text, why) => ({ v, text, why });
  const sets = [
    { tag: 'The club', f: [
      fact(comp.length, (n) => `The club has played ${n} competitive matches.`, 'League and cup, every season.'),
      fact(totalGoals, (n) => `The club has scored ${n} goals in competitive football.`, 'Counted off the matches that carry a score.'),
      fact(conceded, (n) => `The club has conceded ${n} goals in competitive football.`, 'At the other end of the same matches.'),
    ] },
    { tag: 'The club', f: [
      fact(sheets, (n) => `The club has kept ${n} clean sheets.`, 'Matches played out without conceding.'),
      fact(comp.filter((x) => x.outcome === 'W').length, (n) => `The club has won ${n} competitive matches.`, 'Walkovers included, the way the league counts them.'),
      fact(new Set(comp.map((x) => x.opponent)).size, (n) => `The club has played ${n} different clubs.`, 'On the club name as it is stored.'),
    ] },
  ];
  if (margins.length) {
    sets.push({ tag: 'The club', f: [
      fact(margins[0], (n) => `The club's biggest win was by ${n} goals.`, 'The margin, not the scoreline.'),
      fact(comp.filter((x) => x.outcome === 'L').length, (n) => `The club has lost ${n} competitive matches.`, 'Out of every competitive match played.'),
      fact(players.length, (n) => `${n} men have started a competitive match for the club.`, 'Anybody named in a starting eleven.'),
    ] });
  }
  for (const trio of [[0, 1, 2], [1, 2, 3]]) {
    const a = byGoals[trio[0]]; const b = byGoals[trio[1]]; const c = byGoals[trio[2]];
    if (!a || !b || !c) continue;
    sets.push({ tag: 'Goals', f: [
      fact(a.goals, (n) => `${a.name} has scored ${n} goals for the club.`, 'All competitions, every season.'),
      fact(b.goals, (n) => `${b.name} has scored ${n} goals for the club.`, 'All competitions, every season.'),
      fact(c.goals, (n) => `${c.name} has scored ${n} goals for the club.`, 'All competitions, every season.'),
    ] });
  }
  for (const trio of [[0, 1, 2], [2, 3, 4]]) {
    const a = byStarts[trio[0]]; const b = byStarts[trio[1]]; const c = byStarts[trio[2]];
    if (!a || !b || !c) continue;
    sets.push({ tag: 'Starts', f: [
      fact(a.starts, (n) => `${a.name} has started ${n} competitive matches.`, 'Starts, not appearances.'),
      fact(b.starts, (n) => `${b.name} has started ${n} competitive matches.`, 'Starts, not appearances.'),
      fact(c.starts, (n) => `${c.name} has started ${n} competitive matches.`, 'Starts, not appearances.'),
    ] });
  }
  {
    const a = byAssists[0]; const b = byAssists[1]; const c = byAssists[2];
    if (a && b && c) {
      sets.push({ tag: 'Assists', f: [
        fact(a.assists, (n) => `${a.name} has made ${n} assists for the club.`, 'The pass that made the goal.'),
        fact(b.assists, (n) => `${b.name} has made ${n} assists for the club.`, 'The pass that made the goal.'),
        fact(c.assists, (n) => `${c.name} has made ${n} assists for the club.`, 'The pass that made the goal.'),
      ] });
    }
  }

  sets.slice(0, CAPS.lie).forEach((set, i) => {
    const liar = i % 3;
    /* A nudge that lands on another real figure in the same round would make
       two statements true of one number and the round unanswerable. */
    const shown = set.f.map((f, j) => (j === liar ? nudge(f.v) : f.v));
    if (new Set(shown).size !== shown.length) return;
    rounds.push({
      tag: set.tag,
      s: set.f.map((f, j) => ({
        t: f.text(shown[j]),
        ok: j === liar ? 0 : 1,
        why: j === liar ? `It is ${f.v}, not ${shown[j]}. ${f.why}` : f.why,
      })),
    });
  });
  return rounds;
}
