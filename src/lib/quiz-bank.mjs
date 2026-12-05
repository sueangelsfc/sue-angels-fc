/* ==========================================================================
   THE QUIZ, COUNTED RATHER THAN TYPED

   Every question here is derived from the club's own record, the same way the
   programme's half-time quiz is, and for the same reason: a question typed by
   hand is a figure that can disagree with the page publishing it, and it is
   wrong from the following season with nobody to notice. Not one number below
   is written down.

   THE DISTRACTORS ARE COUNTED TOO, and that is the part that makes it a quiz
   rather than a form with one plausible answer on it. Three wrong options
   invented freehand give the answer away - a reader does not need to know the
   club to rule out "40" beside "12, 11, 5" - so a wrong option is either
   another real figure from the same record (the next men down the same
   ranking, another club's row in the same table, another real scoreline) or,
   where there is no real alternative, a near neighbour of the true figure.

   A TIE IS NOT A QUESTION, and this is not hypothetical politeness: four men
   share the lead in starts this season and two share Player of the Match, so
   "who started most" has four right answers and the quiz would mark three of
   them wrong. Every question with a player at the top of a ranking is refused
   outright when the second man is level with the first - the same rule the
   records page keeps when it names both holders of a shared record.

   NOTHING RANDOM HAPPENS HERE. The output of this site is committed, so a
   pool shuffled at build time would rewrite quiz.html on every build and show
   up as a diff on a day nobody touched it - the trap `DTSTAMP` in the
   calendar feed already fell into. The order below is stable and the shuffle
   is the browser's, once per visit, which is also what makes the quiz
   replayable.

   A QUESTION NAMES NO SQUAD NUMBER, in its options or in the sentence under
   it. The club plays with none; the number is a storage key, and the suite
   asks every generated page about every player's own key.
   ========================================================================== */

import { fmtDate } from './stats.mjs';

/* The season a question is asked about: the latest one with a competitive
   match played, never a season typed in. In July that is last season, which
   is the right answer rather than a gap - the quiz is about football that has
   happened. */
export function quizSeason(d) {
  const played = (d.competitive || []).filter((x) => x.played);
  const seasons = [...new Set(played.map((x) => x.season))].filter(Boolean).sort();
  return seasons[seasons.length - 1] || d.currentSeason;
}

/* A player's page, where there is one. A question is worth more when the
   sentence under the answer can be checked, and this site's rule is that a
   claim names its evidence. A man with no profile carries no link rather
   than a broken one. */
const hrefFor = (d, num) => {
  const p = (d.squad || []).find((x) => x.num === num);
  return p && p.slug ? `/players/${p.slug}.html` : '';
};

/* Three wrong numbers around a right one, used only where the record holds no
   real alternative. Spread outwards so the options are not a run of
   consecutive integers, which reads as a guess between neighbours rather than
   a question; never below zero, never the answer itself, and never a repeat. */
function nearNumbers(answer, want = 3, { min = 0 } = {}) {
  const out = [];
  const step = answer >= 40 ? 4 : answer >= 12 ? 2 : 1;
  for (let i = 1; out.length < want && i < 40; i += 1) {
    for (const sign of [-1, 1]) {
      const v = answer + sign * step * i;
      if (v < min || v === answer || out.includes(v)) continue;
      out.push(v);
      if (out.length >= want) break;
    }
  }
  return out;
}

/* EVERY QUESTION STANDS ALONE. The browser shuffles and then takes fifteen
   of twenty-odd, so a question is never guaranteed the one before it: "And
   how many has it conceded?" and "How many of them has the club lost?" are
   both questions about a sentence the reader may never have seen. Three were
   written that way and all three were caught by playing the quiz rather than
   by reading the file. The suite asks this of every question in the pool. */
export const DANGLING = [/^and\b/i, /\bof them\b/i, /\bthat one\b/i];

export function quizBank(d, seasonIn) {
  const season = seasonIn || quizSeason(d);
  const out = [];

  /* A question is REFUSED unless it has an answer and three distinct wrong
     options, all of them non-empty. A half-built question is not asked, which
     is why this is a gate rather than a constructor: the bank shrinks on thin
     data instead of publishing an option somebody cannot be wrong about. */
  const ask = (rec) => {
    const { q, answer, wrong, tag, why } = rec;
    if (q == null || answer == null || answer === '') return;
    const seen = new Set([String(answer)]);
    const opts = [];
    for (const w of wrong || []) {
      if (w == null || w === '') continue;
      const k = String(w);
      if (seen.has(k)) continue;
      seen.add(k);
      opts.push(w);
      if (opts.length >= 3) break;
    }
    if (opts.length < 3) return;
    out.push({
      k: rec.k,
      tag,
      q,
      /* The right answer is always index 0 in the shipped markup and the
         browser shuffles. Writing it at a varying index here would be a
         pointless build-time secret: the answer is in the markup either way,
         because the no-script fallback has to be able to print it. */
      o: [String(answer), ...opts.map(String)],
      why: why || '',
      href: rec.href || '',
      /* NUMERIC OPTIONS ARE SORTED, NEVER SHUFFLED. Four scrambled numbers
         read as a rendering fault; ascending, they read as a scale somebody
         chose, and the reader has to actually know the figure. */
      num: !!rec.num,
    });
  };

  /* Who leads a ranking, with the next three men as the wrong options. The
     tie refusal lives here rather than at each call site, because every one
     of these would otherwise need to remember it. */
  const whoLeads = (rec) => {
    const ranked = (rec.rows || []).filter((p) => (p[rec.key] || 0) > 0)
      .sort((a, b) => (b[rec.key] || 0) - (a[rec.key] || 0));
    if (ranked.length < 4) return;
    if ((ranked[0][rec.key] || 0) === (ranked[1][rec.key] || 0)) return;
    ask({
      k: rec.k,
      tag: rec.tag,
      q: rec.q,
      answer: ranked[0].name,
      wrong: ranked.slice(1, 4).map((p) => p.name),
      why: rec.why(ranked[0]),
      href: hrefFor(d, ranked[0].num),
    });
  };

  const comp = (d.competitive || []).filter((x) => x.played && x.season === season)
    .sort((a, b) => String(a.iso).localeCompare(String(b.iso)));
  const scoring = comp.filter((x) => x.countsGoals);
  const rows = (d.playersBySeason && d.playersBySeason[season]) || [];
  const league = comp.filter((x) => /League/i.test(x.competition || ''));
  const cupTies = comp.filter((x) => !/League/i.test(x.competition || ''));

  /* ---- THE SEASON'S OWN RECORD ---------------------------------------- */
  if (comp.length) {
    const won = comp.filter((x) => x.outcome === 'W').length;
    const lost = comp.filter((x) => x.outcome === 'L').length;
    const scored = scoring.reduce((n, x) => n + (x.ourGoals || 0), 0);
    const conceded = scoring.reduce((n, x) => n + (x.theirGoals || 0), 0);

    ask({
      k: 'played', tag: 'The season', num: true,
      q: `How many competitive matches has the club played in ${season}?`,
      answer: comp.length,
      wrong: nearNumbers(comp.length, 3, { min: 1 }),
      why: `Won ${won}, drawn ${comp.length - won - lost}, lost ${lost}.`,
    });
    ask({
      k: 'lost', tag: 'The season', num: true,
      q: `How many competitive matches has the club lost in ${season}?`,
      answer: lost,
      wrong: nearNumbers(lost, 3),
      why: lost === 0
        ? `${comp.length} competitive matches and not one defeat.`
        : `From ${comp.length} competitive matches.`,
    });
    ask({
      k: 'scored', tag: 'Goals', num: true,
      q: `How many goals has the club scored in ${season}?`,
      answer: scored,
      wrong: nearNumbers(scored),
      why: `In ${scoring.length} matches that carry a score.`,
    });
    ask({
      k: 'conceded', tag: 'Goals', num: true,
      q: `How many goals has the club conceded in ${season}?`,
      answer: conceded,
      wrong: nearNumbers(conceded),
      why: `Against ${scored} scored at the other end.`,
    });

    /* THE BIGGEST WIN IS A MARGIN, NOT A SCORELINE, so 8-0 beats 8-1 and the
       wrong options are other real results from the same season - a reader
       who watched the 8-1 should have to think. */
    const byMargin = scoring.filter((x) => x.outcome === 'W')
      .sort((a, b) => ((b.ourGoals - b.theirGoals) - (a.ourGoals - a.theirGoals)));
    if (byMargin.length >= 4) {
      const big = byMargin[0];
      const line = (x) => `${x.ourScoreline} ${x.homeAway.toLowerCase()} to ${x.opponent}`;
      ask({
        k: 'biggest', tag: 'Matches',
        q: `What has been the club's biggest win this season?`,
        answer: line(big),
        wrong: byMargin.slice(1, 4).map(line),
        why: `${fmtDate(big.date)}, ${big.competition}.`,
        href: `/matches/${big.slug || big.id}.html`,
      });
    }

    /* The first match of a season is a fact a supporter either has or has
       not got, and the wrong options are the clubs played just after it. */
    if (comp.length >= 4) {
      const first = comp[0];
      ask({
        k: 'first', tag: 'Matches',
        q: `Who did the club play in its first competitive match of ${season}?`,
        answer: first.opponent,
        wrong: comp.slice(1, 4).map((x) => x.opponent),
        why: `${fmtDate(first.date)}, won ${first.ourScoreline}.`,
        href: `/matches/${first.slug || first.id}.html`,
      });
    }

    /* A clean sheet is the club's own answer on the match form, and a
       walkover proves nothing because no football was played. */
    const sheets = scoring.filter((x) => (x.theirGoals || 0) === 0).length;
    ask({
      k: 'sheets', tag: 'The season', num: true,
      q: `How many clean sheets has the club kept in ${season}?`,
      answer: sheets,
      wrong: nearNumbers(sheets),
      why: `In ${scoring.length} matches played out.`,
    });
  }

  /* ---- THE DIVISION --------------------------------------------------- */
  {
    const t = d.nextDivisionTable || {};
    const table = t.rows || t.table || [];
    const us = table.find((r) => r.us);
    if (us && t.season === season) {
      ask({
        k: 'points', tag: 'The season', num: true,
        q: `How many points does the club have in ${t.division || 'the league'}?`,
        answer: us.points,
        wrong: table.filter((r) => !r.us).map((r) => r.points),
        why: `From ${us.played} played, which is ${us.pos === 1 ? 'top of' : `${us.pos} in`} the division.`,
        href: '/league.html',
        num: true,
      });
      /* The wrong options are the other clubs in the division, so a reader
         has to know who is actually behind the club rather than rule out a
         name that was never in it. */
      const others = table.filter((r) => !r.us).sort((a, b) => a.pos - b.pos);
      if (others.length >= 3) {
        ask({
          k: 'second', tag: 'The season',
          q: `Which club is closest behind the Angels in ${t.division || 'the league'}?`,
          answer: others[0].club,
          wrong: others.slice(1, 4).map((r) => r.club),
          why: `On ${others[0].points} points from ${others[0].played} played.`,
          href: '/league.html',
        });
      }
    }
  }

  /* ---- THE PLAYERS ---------------------------------------------------- */
  whoLeads({
    k: 'scorer', tag: 'Goals', rows, key: 'goals',
    q: `Who is the club's leading scorer in ${season}?`,
    why: (p) => `${p.goals} goals in all competitions.`,
  });
  whoLeads({
    k: 'assists', tag: 'Goals', rows, key: 'assists',
    q: `Who has made the most assists this season?`,
    why: (p) => `${p.assists} assists in all competitions.`,
  });
  whoLeads({
    k: 'sheets-gk', tag: 'The squad', rows, key: 'cleanSheets',
    q: `Who has been credited with the most clean sheets this season?`,
    why: (p) => `Credited with ${p.cleanSheets}.`,
  });
  whoLeads({
    k: 'saves', tag: 'The squad', rows, key: 'saves',
    q: `Which goalkeeper has made the most saves this season?`,
    why: (p) => `${p.saves} saves on record.`,
  });
  /* NO QUESTION ABOUT WHO IS ON THE BENCH MOST. "Who has come off the bench
     most often this season?" was here and is gone at the club's request: it
     is a true figure, it is published on the squad page and on his own
     profile, and a quiz is a different thing from a record. The answer names
     one man in front of the whole club as the one who starts least, and
     nobody at a Sunday club should open a page the club made for fun and
     find himself the punchline of a question.

     A DECISION, NOT A GAP, which is why it is written here rather than
     deleted silently - the ranking exists, `subApps` is right there in the
     same row object as the goals and the assists above, and the next person
     adding questions would otherwise reach for it in five minutes. Nothing
     is hidden: Most appearances off the bench is a club record and stays on
     /records.html, where it is a thing somebody held rather than a thing
     somebody is being asked to guess. */
  whoLeads({
    k: 'minutes', tag: 'The squad', rows, key: 'minutes',
    q: `Who has spent the most minutes on the pitch this season?`,
    why: (p) => `${p.minutes} minutes, where the record counts them.`,
  });
  whoLeads({
    k: 'pens', tag: 'Goals', rows, key: 'penalties',
    q: `Who has scored the most penalties this season?`,
    why: (p) => `${p.penalties} from the spot.`,
  });

  /* The leading scorer's figure, asked as a number, with the men behind him
     supplying the wrong options. Two questions off one ranking is not a
     repetition: one asks who and one asks how many, and a reader can easily
     have the first and not the second. */
  {
    const ranked = rows.filter((p) => (p.goals || 0) > 0)
      .sort((a, b) => (b.goals || 0) - (a.goals || 0));
    if (ranked.length >= 4 && ranked[0].goals !== ranked[1].goals) {
      ask({
        k: 'scorer-n', tag: 'Goals', num: true,
        q: `How many goals has the club's leading scorer got this season?`,
        answer: ranked[0].goals,
        wrong: ranked.slice(1, 4).map((p) => p.goals),
        why: `Scored by ${ranked[0].name}.`,
        href: hrefFor(d, ranked[0].num),
      });
    }
  }

  /* ---- RECOGNITION ---------------------------------------------------- */
  {
    const rec = d.recognition || [];
    const nameOf = (r) => r.playerName || (r.playerId != null && d.nameFor ? d.nameFor(r.playerId) : '');

    /* The captaincy is a fact about a season, and the wrong options are men
       who actually played that season rather than names off the whole roster:
       a retired player among the options is a free elimination. */
    const lead = rec.filter((r) => r.type === 'leadership' && r.season === season)[0];
    if (lead) {
      const capt = lead.clubCaptainName
        || (lead.clubCaptainPlayerId != null && d.nameFor ? d.nameFor(lead.clubCaptainPlayerId) : '');
      const field = rows.filter((p) => (p.starts || 0) > 0 && p.name !== capt)
        .sort((a, b) => (b.starts || 0) - (a.starts || 0));
      ask({
        k: 'captain', tag: 'The squad',
        q: `Who captains the club in ${season}?`,
        answer: capt,
        wrong: field.slice(0, 3).map((p) => p.name),
        why: lead.viceCaptainName
          ? `With ${lead.viceCaptainName} as vice-captain.`
          : `Club captain for ${season}.`,
        href: '/squad.html',
      });
      if (lead.viceCaptainName && capt) {
        ask({
          k: 'vice', tag: 'The squad',
          q: `Who is the club's vice-captain in ${season}?`,
          answer: lead.viceCaptainName,
          wrong: field.filter((p) => p.name !== lead.viceCaptainName).slice(0, 3).map((p) => p.name),
          why: `Vice-captain to ${capt}.`,
          href: '/squad.html',
        });
      }
    }

    /* One question per Player of the Month the club has named this season.
       The wrong options are the other winners plus the season's most used
       players, so every option is somebody who was actually playing. */
    const potm = rec.filter((r) => r.type === 'potm' && r.season === season && nameOf(r));
    /* THE TWO MOST RECENT, NOT ALL OF THEM. Every month's question draws its
       wrong options from the same short list of men who are playing, so three
       of these in one pool is the same question three times with the month
       swapped - and with a quiz of fifteen drawn from the pool, a reader could
       get all three in one run. The order here is the record's; the last two
       are the months somebody is most likely to remember. */
    for (const r of potm.slice(-2)) {
      const winner = nameOf(r);
      const pool = [
        ...potm.map(nameOf).filter((n) => n && n !== winner),
        ...rows.filter((p) => (p.starts || 0) > 0).sort((a, b) => (b.goals || 0) - (a.goals || 0))
          .map((p) => p.name).filter((n) => n !== winner),
      ];
      ask({
        k: 'potm', tag: 'Awards',
        q: `Who was named Player of the Month for ${r.month}?`,
        answer: winner,
        wrong: pool,
        why: `Player of the Month for ${r.month}, ${season}.`,
        href: '/awards.html',
      });
    }
  }

  /* ---- THE CUPS ------------------------------------------------------- */
  if (cupTies.length) {
    ask({
      k: 'cupcount', tag: 'Cups', num: true,
      q: `How many cup ties has the club played this season?`,
      answer: cupTies.length,
      wrong: nearNumbers(cupTies.length, 3, { min: 1 }),
      why: `Across ${[...new Set(cupTies.map((x) => x.competition))].length} competitions.`,
      href: '/fixtures.html',
    });

    /* A SHOOTOUT IS THE ONLY WAY THE CLUB HAS GONE OUT, and the club's own
       record carries it by side. A tie drawn with no shootout on record
       settles nothing, so it is not asked about. */
    const pens = cupTies.find((x) => x.decidedOnPenalties && x.shootout
      && typeof x.shootout.us === 'number' && typeof x.shootout.them === 'number');
    if (pens) {
      const s = pens.shootout;
      const line = `${s.us}-${s.them}`;
      ask({
        k: 'shootout', tag: 'Cups',
        q: `The club went out of a cup on penalties this season. What was the shootout?`,
        answer: line,
        wrong: [`${s.them}-${s.us}`, `${s.us}-${s.them + 1}`, `${s.them}-${s.us + 1}`,
          `${s.us + 1}-${s.them + 1}`].filter((x) => {
          const [a, b] = x.split('-').map(Number);
          /* A LEVEL SHOOTOUT DID NOT FINISH. The form refuses to store one,
             so an option reading 4-4 is one no reader could ever pick and is
             a free elimination. Generated and then filtered, rather than
             hand-listed, because the arithmetic that produces one depends on
             the real figures. */
          return a !== b && a >= 0 && b >= 0;
        }),
        why: `${pens.opponent}, ${fmtDate(pens.date)}. `
          + `${pens.ourScoreline} after ninety minutes, and ${s.won ? 'won' : 'lost'} from the spot.`,
        href: `/matches/${pens.slug || pens.id}.html`,
      });
    }
  }

  /* ---- A WALKOVER IS PART OF THE RECORD AND IS SAID OUT LOUD ---------- */
  {
    const wo = comp.filter((x) => x.isWalkover);
    if (wo.length) {
      ask({
        k: 'walkover', tag: 'The season',
        q: `One of this season's league matches was never played. What happened?`,
        answer: 'It was awarded to the Angels as a walkover',
        wrong: [
          'It was abandoned at half-time',
          'It was postponed and has not been rearranged',
          'The pitch was waterlogged',
        ],
        why: `${wo[0].opponent} could not field a team on ${fmtDate(wo[0].date)}. `
          + 'The three points count and the goals do not, which is the league\'s own arithmetic.',
        href: `/matches/${wo[0].slug || wo[0].id}.html`,
      });
    }
  }

  /* ---- PRE-SEASON, WHICH COUNTS TOWARDS NOTHING AND HAPPENED ---------- */
  {
    const fr = (d.matches || []).filter((x) => x.season === season && x.friendly
      && x.played && x.countsGoals)
      .sort((a, b) => String(a.iso).localeCompare(String(b.iso)));
    if (fr.length >= 4) {
      ask({
        k: 'friendlies', tag: 'The season', num: true,
        q: `How many pre-season friendlies did the club play before ${season} started?`,
        answer: fr.length,
        wrong: nearNumbers(fr.length, 3, { min: 1 }),
        why: 'They count towards no published figure: appearances and goals '
          + 'are counted from competitive matches only.',
        href: '/results.html',
      });
      /* A QUESTION ABOUT THE HEAVIEST DEFEAT NEEDS FOUR DEFEATS, and this is
         the rule rather than a judgement about this season. The first version
         took the three next-worst results of any kind, so a 2-0 win away at
         Pure Football was offered as "2-0 to Pure Football FC 2.0" - which
         reads as a two-nil defeat, is the opposite of what happened, and was
         a wrong option that would have been marked wrong for the right reason
         by accident. The club lost twice in pre-season, so this refuses, and
         it will ask itself the day there is an honest set of options for it. */
      const losses = fr.filter((x) => x.outcome === 'L')
        .sort((a, b) => ((a.ourGoals - a.theirGoals) - (b.ourGoals - b.theirGoals)));
      if (losses.length >= 4) {
        const line = (x) => `${x.ourScoreline} to ${x.opponent}`;
        ask({
          k: 'preseason-loss', tag: 'The season',
          q: `What was the club's heaviest pre-season defeat?`,
          answer: line(losses[0]),
          wrong: losses.slice(1, 4).map(line),
          why: `${losses[0].ourScoreline} to ${losses[0].opponent}, ${fmtDate(losses[0].date)}. `
            + 'Pre-season is where that is supposed to happen.',
          href: `/matches/${losses[0].slug || losses[0].id}.html`,
        });
      }
    }
  }

  /* ---- THE CLUB ITSELF ------------------------------------------------ */
  {
    const t = d.lastTitle;
    /* THE RECORD IT WAS WON WITH IS COUNTED, NOT TYPED. This sentence read
       "Eighteen played, eighteen won" as literal words, in a file whose first
       paragraph says not one number is written down - and it would have been
       wrong the moment a division ran to a different number of matches. It
       comes off the published table's own row for the season it describes. */
    const won = ((d.table || []).find((r) => r.us)) || null;
    if (t && t.season && t.division) {
      const divs = [...new Set([
        ...((d.nextDivisionTable || {}).division ? [(d.nextDivisionTable || {}).division] : []),
        ...Object.values((d.cups || {}).divisionOf || {}),
      ])].filter((x) => x && x !== t.division);
      ask({
        k: 'title', tag: 'The club',
        q: `Which division did the club win, unbeaten, in ${t.season}?`,
        answer: t.division,
        wrong: divs,
        why: won && d.tableSeason === t.season
          ? `${t.season}. Played ${won.played}, won ${won.won}, ${won.points} points.`
          : `${t.season}.`,
        href: '/champions.html',
      });
    }
  }

  return out;
}
