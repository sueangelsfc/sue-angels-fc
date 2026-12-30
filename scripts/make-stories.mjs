/* 9:16 STORY COVERS, FOR THE PHONE AND NOT FOR THE SITE.
   One 1080x1920 card per article or match report, written to a folder the
   club can post from. They are NOT committed and nothing on the site links
   them: a share card is the og:image and lives in assets/covers, while this
   is a picture somebody puts on a story, so putting it in the repository
   would be weight the website carries for a thing the website never serves.

   Chrome's CLI, not the DevTools protocol, for the reasons make-covers.mjs
   and make-programme.mjs already paid for: `--headless=new` hangs on this
   machine, a launch with no `--user-data-dir` hands the URL to the Chrome
   the person already has open, and Chrome does not exit afterwards. Start
   it, wait for the file, kill it.

   Usage: node scripts/make-stories.mjs <out-dir> <slug|match-id> [...]     */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { buildDataset } from '../src/lib/dataset.mjs';
import { oppBadgeSrc } from '../src/templates/home.mjs';
import { quizBank, quizSeason } from '../src/lib/quiz-bank.mjs';
import { gamesBank } from '../src/lib/games-bank.mjs';
import { GAME_NAMES } from '../src/templates/games.mjs';
import { CLUB } from '../src/lib/club.mjs';
import { articleChart } from '../src/lib/article-charts.mjs';

const ROOT = process.cwd();
const PROFILE = path.join(os.tmpdir(), 'sa-stories-profile');
const TMP = path.join(ROOT, '.stories-tmp');
const CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  process.env.CHROME_PATH,
].filter(Boolean).find((p) => p && fs.existsSync(p));
if (!CHROME) { console.error('No Chrome found. Set CHROME_PATH.'); process.exit(2); }

const [outDir, ...wanted] = process.argv.slice(2);
if (!outDir || !wanted.length) {
  console.error('usage: node scripts/make-stories.mjs <out-dir> <slug|match-id> [...]');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });

const d = buildDataset();
const esc = (s) => String(s == null ? '' : s)
  /* The club's own name is stored with a straight apostrophe in some records
     and a typographic one in others, and a card showing Sue's beside Sue’s
     is the site disagreeing with itself in the largest type it ever sets. */
  .replace(/'/g, '\u2019')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* What each card says. A match report leads with the scoreline, because the
   scoreline is the news; an article leads with its headline. */
/* The badge registry is keyed by the name as stored, and a match's own
   `home`/`away` are not always that spelling (`TSM Rovers` against the
   registry's `TSM Rovers FC`), so an exact lookup silently draws nothing.
   Reduced forms, the way oppBadge() matches. Our own side takes the orange
   badge: the registry's shield is the old volt crest. */
const reduce = (s) => String(s || '').toLowerCase()
  .replace(/\b(fc|afc|football club|men's|mens)\b/g, '').replace(/[^a-z0-9]/g, '');
function badgeFor(club) {
  if (reduce(club) === reduce("Sue's Angels FC")) return 'assets/badge/sue-angels-badge-orange.png';
  /* THE SITE'S OWN RESOLVER, not a lookup of our own. This script carried a
     reduced-name map, and reduction alone does not find the badge the site
     finds: `oppBadgeSrc` tries the exact name, then a needle, then the
     reduced form, which is how "Woking Veterans Sundays" reaches the Woking
     Vets crest. The table card went out with two clubs missing a crest the
     website draws for them - Junction Elite FC Sunday 3rd Team and Pure
     Football FC 1st Team - because the qualifier survives reduction. A
     second copy of a badge lookup is a second set of clubs it silently
     cannot find. */
  const src = oppBadgeSrc(club, d.badges);
  return src ? src.replace(/^\//, '') : '';
}

function cardFor(key) {
  /* THE DIVISION TABLE, as the league publishes it. A standing is the one
     thing a club posts that is not about a single afternoon, and it is the
     post people screenshot - so it carries the day the table was READ, not
     the day the card was drawn: `tableAsOf` is a fact about the
     transcription and "today" would be a claim the league has not made.

     The club's own row is lit and everything else is not, which is the only
     decoration on it. Nothing is derived here: these are the rows in
     `league-eight-2627.json` exactly as they were typed off Full-Time, and
     `npm run verify` is what reconciles them against the results they are
     made of. A card that re-derived the table would be a second standing
     nobody could check. */
  if (key === 'table') {
    const t = d.nextDivisionTable || {};
    const rows = t.rows || t.table || [];
    if (!rows.length) return null;
    return {
      file: `table-${t.tableAsOf || 'latest'}.jpg`,
      eyebrow: esc(t.division || 'The table'),
      table: rows.map((r) => ({
        pos: r.pos,
        club: esc(String(r.club).replace(/\s+FC$/, '').replace(/ Sunday 3rd Team$/, '')),
        badge: badgeFor(r.club),
        p: r.played, gd: r.goalDifference, pts: r.points, us: !!r.us,
      })),
      sub: t.tableAsOf
        ? `As of ${new Date(`${t.tableAsOf}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}`
        : '',
      foot: 'suesangelsfc.co.uk/league.html',
      date: 'FA Full-Time',
    };
  }
  /* THE PROGRAMME. Not a report and not an article: the news is that a file
     exists to download, so the card carries the fixture rather than a result,
     and what is inside it is read from the same file the programme PAGE reads
     rather than typed here. Two sources for one list is how a story comes to
     promise a page the document does not hold. */
  if (key === 'programme') {
    const f = d.nextFixture;
    if (!f) return null;
    let inside = [];
    try {
      const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/programme-contents.json'), 'utf8'));
      inside = (((c.fixtures || {})[f.id] || {}).items || []).slice(0, 3);
    } catch { inside = []; }
    return {
      file: `programme-${f.id}.jpg`,
      eyebrow: 'Matchday programme',
      home: esc(f.home), away: esc(f.away),
      homeBadge: badgeFor(f.home), awayBadge: badgeFor(f.away),
      vs: true,
      inside: inside.map(esc),
      sub: esc([f.venue, f.kickoff || '10:30'].filter(Boolean).join(' \u00b7 ')),
      foot: 'suesangelsfc.co.uk/programme.html',
      date: esc(f.date || ''),
    };
  }
  /* CLUB TRIVIA. The story is the invitation, so it carries real questions
     and NOT their answers: a card that prints the answer is a card nobody
     has a reason to tap. The questions come out of `quizBank`, the same pool
     the page itself is built from, rather than being written here - a story
     advertising a question the quiz does not ask is the two-sources fault
     this repository keeps having, in a place nobody would ever check.

     Three, and ONE PER SUBJECT. Shortest-first alone put "Who captains the
     club", "Who is the club's vice-captain" and "Who is the club's leading
     scorer" on the card - three questions of one shape, which reads as one
     question asked three times and makes the quiz look thinner than it is.
     The shortest within each of the first three tags instead: short, because
     a forty-word question set at this size is a paragraph, and varied,
     because the card is an advertisement for the range.

     Derived rather than picked, so the card does not change on a day nobody
     touched anything - the output of this repository is committed and a
     shuffle here would be a diff with no cause. */
  if (key === 'quiz') {
    const season = quizSeason(d);
    const pool = quizBank(d, season);
    if (!pool.length) return null;
    const byTag = new Map();
    for (const q of pool.slice().sort((a, b) => a.q.length - b.q.length)) {
      if (!byTag.has(q.tag)) byTag.set(q.tag, q);
    }
    const three = [...byTag.values()].slice(0, 3);
    if (three.length < 3) return null;
    return {
      file: 'quiz.jpg',
      eyebrow: 'Club trivia',
      /* GENERAL, NOT PINNED TO THE SEASON. It read "Club trivia · 26/27" over
         "How well do you know 26/27?", which dates a card the club may post
         any week and says the season three times before the first question -
         and the questions underneath already say which season they are
         about, because they are the quiz's own words. The filename lost the
         season with it: a story is posted and forgotten, so a folder filling
         up with one card per season is a folder nobody can find today's in. */
      title: esc('How well do you know the Angels?'),
      asks: three.map((q) => esc(q.q)),
      sub: esc(`${pool.length} questions, counted out of the club's own record. Fifteen a go, a different fifteen each time, and every answer at the end.`),
      foot: 'suesangelsfc.co.uk/quiz.html',
      /* THE ADDRESS IS NOT PRINTED, which is this file's rule for every card
         and is not an oversight here either: a story carries a link STICKER,
         which the club places and which Instagram draws over the bottom of
         the frame, so a typed URL is both unclickable and the thing most
         likely to be covered up. */
      date: '',
    };
  }

  /* THE FIVE GAMES. The names are read off `gamesBank` rather than typed, so
     a game that stops being built cannot go on being advertised, and each
     carries the size of its own pool - "20 matches" says more about whether
     it is worth a tap than any adjective would. */
  if (key === 'games') {
    const g = gamesBank(d);
    const TAIL = {
      hilo: ['players, and it never runs out', g.hilo.rows.length],
      score: ['real afternoons', g.score.length],
      close: ['figures, on a slider', g.close.length],
      who: ['rounds, a clue at a time', g.who.length],
      lie: ['rounds, one lie each', g.lie.length],
      order: ['rounds, four things to rank', g.order.length],
      goal: ['goals, four men who played', g.goal.length],
      odd: ['rounds, find the exception', g.odd.length],
    };
    /* NAMED OFF THE PAGE'S OWN LIST, never typed here. A story advertising a
       game the page does not carry is the two-sources fault this repository
       keeps having, in the one place nobody would ever check. */
    const items = GAME_NAMES.map((x) => [x.name, (TAIL[x.key] || [])[1] || 0, (TAIL[x.key] || [])[0] || ''])
      .filter((x) => x[1] > 0 && x[2]);
    if (items.length < 3) return null;
    return {
      file: 'games.jpg',
      eyebrow: 'Games',
      title: esc(`${items.length === 8 ? 'Eight' : items.length} games, built from the record.`),
      asks: items.map(([t, n, tail]) => esc(`${t} \u2014 ${n} ${tail}`)),
      sub: esc('Not a figure typed in, and no wrong answer invented either. Nothing to sign in to.'),
      foot: 'suesangelsfc.co.uk/games.html',
      date: '',
    };
  }

  /* THE GENERIC ONE, AND IT IS GENERIC ON PURPOSE. Every other card here is
     about a thing that happened on a day - a result, an article, the table as
     it stood - and goes stale the moment the next one does. This is an
     invitation to a page, so it carries NO figure, NO season and NO count:
     the club posts it on any quiet week of any season and it is still true,
     and nothing on it has to be redrawn when a game's pool grows by a round.
     `games.jpg` is the other half of the pair and keeps the counts, for the
     week the club wants to say how much is in there.

     IT NAMES THE GAMES AND NOTHING ELSE, because the ask is that a reader
     opens the page and plays whichever one they fancy rather than being sent
     at a particular game. The names come off `GAME_NAMES`, the same list the
     page's own jump menu is built from. */
  if (key === 'play') {
    if (GAME_NAMES.length < 3) return null;
    return {
      file: 'play.jpg',
      eyebrow: 'Play',
      title: esc('Eight games. Take your pick.'),
      asks: GAME_NAMES.map((x) => esc(x.name)),
      sub: esc('All of them counted out of the club\u2019s own record, nothing typed in. Nothing to sign in to and no score kept. The club trivia quiz is on the same page.'),
      foot: 'suesangelsfc.co.uk/games.html',
      date: '',
    };
  }

  /* ---- MERRY CHRISTMAS ----------------------------------------------------
     The crest in a Santa hat, under tinsel, with a sprig of mistletoe. Asked
     for by the club on Christmas morning.

     THE DECORATIONS ARE DRAWN, NOT FOUND. Every other picture on this card
     is the club's own file; a Christmas hat pulled off the web is somebody
     else's artwork, at somebody else's resolution, with somebody else's
     licence on it. These are three SVG shapes sized against the crest, so
     they are sharp at 1080 wide and they stay the club's.

     IT CARRIES THE YEAR, AND THE CLOCK IS SAFE HERE. Reading `new Date()`
     anywhere the generator writes committed output rewrites a page on a day
     nobody touched the repository - the trap DTSTAMP fell into. Nothing this
     script draws is committed: the cards are pictures somebody posts, so
     "which Christmas is this" is a question only the clock can answer.

     THE CLUB'S OWN COLOURS STAY THE CLUB'S. Orange is the only accent hue
     on this site and that rule is not being bent: the red, the gold and the
     green here belong to the OBJECTS - a hat is red, tinsel is gold, holly
     and mistletoe are green - and not one of them is applied to the crest,
     the type or the background. The card reads as the badge wearing a hat
     rather than as a club that changed its colours for a week. The fur and
     the berries are `#FFF8F3`, which is the club's own warm off-white. */
  /* ---- THE CHRISTMAS LETTER ----------------------------------------------
     A letter from the club to its own people, on paper, laid on the club's
     own ground. Asked for after the card.

     IT IS A LETTER, NOT A RESULTS POST. The first draft gave the record a
     paragraph of its own - played, won, scored, conceded, twice over - and
     the club read it back and said it was too much about the season. It was
     right: a reader does not need telling in a Christmas letter that the
     club scored 90 and conceded 11, and a wall of figures is the one thing
     that stops a letter sounding like a person.

     The record is one sentence now, and it is still DERIVED rather than
     typed - the division, the title, whether that season was unbeaten, and
     where the club stands today all come off the dataset the website
     publishes from, so the letter cannot disagree with the site and next
     Christmas it is right without anybody editing it.

     THE FEELING COMES FROM WHAT A SUNDAY ACTUALLY IS, not from adjectives.
     The house rule is to understate, and understating is not the same as
     being flat: somebody driving somebody else across London, a ball being
     pumped up on a frozen pitch and a little brother on a touchline in the
     cold do the work that "incredible" and "historic" cannot.

     ON THE CAUSE, IN THE CLUB'S OWN WORDS. The house rule elsewhere on this
     site is to say plainly that Susan Anne Martin died of sepsis, because
     the alternatives on offer are "lost her battle" and "fought", and those
     are wrong about what an illness is. The club read this card and said
     that sentence is tone deaf on Christmas Day, and it is right: /cause.html
     is where the club explains itself, and a Christmas letter to its own
     people is not a place that has to state a death to mean it.

     "This club was created for a special reason" is the club's own phrasing,
     and it is not a euphemism for dying - it says nothing about how she died
     at all, which is the difference. Her name stays, the sepsis stays, and
     the plain sentence stays on the page built for it.

     The line about an empty chair is for everybody reading it, not about
     her, because a club card is not the place to speak for a family.

     THE THANK-YOU FOLLOWS THE MEN AND NOTHING ELSE. "Thank you to every one
     of them" has no noun of its own, so with the fixtures paragraph in
     between it thanked five league matches. Same fault the quiz bank calls
     DANGLING, in prose rather than in a question. */
  if (key === 'letter') {
    const d8 = d.nextDivisionTable || {};
    const us8 = (d8.table || []).find((r) => /Sue/i.test(r.c || ''));
    const t10 = (d.table || []).find((r) => r.us);
    const y = new Date().getFullYear();
    const yr = (d.played || []).filter((m) => !m.friendly
      && String(m.iso || '').startsWith(String(y)));
    const won = yr.filter((m) => m.outcome === 'W').length;
    const lost = yr.filter((m) => m.outcome === 'L').length;
    /* MEN WHO ACTUALLY PLAYED, not the size of the roster and not the
       starters either. A squad list counts people the club has registered;
       the sentence underneath is about who turned up, so it is the eleven
       plus anybody the record can prove came off the bench. Starters alone
       came to 29, which also happens to be the number of matches won, and
       two unrelated 29s in neighbouring sentences read as a mistake. */
    const played2 = new Set(yr.flatMap((m) => [
      ...(((m.detail || {}).starters) || []).map((x) => x.num),
      ...(((m.detail || {}).bench) || []).filter((b) => b.on).map((b) => b.num),
    ])).size;
    const lgLeft = (d.upcoming || []).filter((f) => /League Eight/i.test(f.competition || '')).length;
    const cupLeft = (d.upcoming || []).length - lgLeft;
    const nWord = (n) => ['no', 'one', 'two', 'three', 'four', 'five', 'six',
      'seven', 'eight', 'nine', 'ten'][n] || String(n);
    return {
      file: 'letter.jpg',
      letter: true,
      eyebrow: `Christmas ${y}`,
      title: 'A letter to everyone at Sue\u2019s Angels',
      body: [
        esc('This club was created for a special reason. We play in memory of Susan '
          + 'Anne Martin, and everything here comes back to her. We keep talking about '
          + 'sepsis to anybody who will listen.'),
        esc('Christmas is a time when a lot of people are thinking about somebody who '
          + 'is not at the table. If that is you this week, you are not on your own.'),
        esc('A Sunday here starts in the dark. Somebody is driving somebody else across '
          + 'London. Somebody is pumping up a ball on a frozen pitch. Somebody\u2019s mum, or '
          + 'girlfriend, or little brother is stood on a touchline in the cold with '
          + 'nothing to gain from being there. None of that ends up in a league table.'),
        t10 ? esc('What this lot have built is worth one sentence. '
          + `${d.titleDivision} champions${t10.lost === 0 ? ', unbeaten' : ''}, promoted, and `
          + (us8 ? `${us8.p === 1 ? 'top of' : `${us8.p} in`} ${d8.division} ` : '')
          + 'going into the new year. The rest of the story is who kept turning up.') : '',
        esc('Thank you to every player, to the gaffer and the coaches, to the families '
          + 'on the touchline, to the businesses whose names are on the shirt, and to '
          + 'everybody who has had a hand in this club without ever asking for a mention.'),
        esc('Look after each other this week. Eat too much. Ring the people you have been '
          + 'meaning to ring. We will see you in the new year, same as ever, in the cold.'),
      ].filter(Boolean),
      merry: 'Merry Christmas to you and yours',
      /* NO LINE UNDER THE GREETING. It read "see you in the new year" directly
         beneath a paragraph that had just said it, which is the letter
         clearing its throat twice. The hand signs off on its own. */
      close: '',
      foot: 'suesangelsfc.co.uk',
      date: '',
    };
  }

  if (key === 'christmas') {
    const year = new Date().getFullYear();
    return {
      file: 'christmas.jpg',
      xmas: true,
      eyebrow: `Christmas ${year}`,
      title: 'Merry Christmas',
      /* FROM THE PEOPLE, NAMED, AND IN THE CLUB'S OWN WORD FOR THEM. "From
         everybody at the club" is nobody in particular. The players and the
         gaffer are who the club is, and "everybody who has had a hand in"
         takes in the ones who never get a line anywhere else.

         THE GAFFER, NOT THE MANAGER AND NOT THE COACHES. It is what this
         club calls him - both of his interviews on the site are headed "The
         gaffer on ..." - and a card that calls him something else is the
         club being written about rather than speaking.

         Understated on purpose: the thanks is for the early starts and the
         cold mornings rather than for the 29 wins, because a Christmas card
         is not a results post. */
      sub: [
        esc('From all the players, the gaffer, and everybody who has had a hand in this club.'),
        esc('Thank you for every Sunday of 2026, for the early starts and the cold mornings, and for turning up. See you in the new year.'),
      ],
      foot: 'suesangelsfc.co.uk',
      date: '',
    };
  }

  const m = (d.played || []).find((x) => x.id === key || x.slug === key);
  if (m) {
    const nameOf = (n) => (d.players || []).find((p) => p.num === n);
    /* The scorers, in the order they scored, a man with two goals named once.
       Surnames only: a story is read at arm's length on a phone. */
    const seen = [];
    for (const g of (m.detail && m.detail.goals) || []) {
      const p = nameOf(g.num);
      const who = p ? (p.last || p.name) : 'Sue\u2019s Angels';
      const row = seen.find((x) => x.who === who);
      const min = g.min || g.minute;
      if (row) row.mins.push(min); else seen.push({ who, mins: [min] });
    }
    const ours = seen.map((x) => `${esc(x.who)} ${x.mins.filter(Boolean).map((v) => `${v}\u2032`).join(', ')}`.trim());
    const theirs = ((m.detail && m.detail.opponentGoals) || [])
      .map((g) => `${esc(g.name || m.opponent)} ${g.minute ? `${g.minute}\u2032` : ''}`.trim());
    return {
      file: `${m.slug}.jpg`,
      eyebrow: `Match report \u00b7 ${esc(m.competition || '')}`.replace(/ \u00b7 $/, ''),
      home: esc(m.home), away: esc(m.away),
      homeBadge: badgeFor(m.home), awayBadge: badgeFor(m.away),
      hs: m.hs, as: m.as, ours, theirs,
      sub: esc(m.venue || ''),
      foot: `suesangelsfc.co.uk/matches/${m.slug}.html`,
      date: esc(m.date || ''),
    };
  }
  const a = (d.articles || []).find((x) => x.slug === key || x.key === key);
  if (!a) return null;
  /* THE ARTICLE'S OWN FIGURES, READ OFF THE ARTICLE. A piece carrying a
     figure strip - `= 18 | Points, and first` - has already decided which
     three numbers it leads on, so the card takes those rather than being
     given its own. Two sources for one figure is how a story comes to
     advertise a number the page it links to does not print.

     THE FIRST RUN ONLY, and at most three. A later strip in the same piece
     is a detail of a section; the first is the piece's headline figures. A
     card with six numerals on it is a card nobody reads at arm's length. */
  const figs = [];
  for (const line of String(a.lede || a.body || '').split('\n')) {
    const m2 = /^=\s*([^|]+)\|\s*(.+)$/.exec(line.trim());
    if (m2) { figs.push({ v: esc(m2[1].trim()), k: esc(m2[2].trim()) }); continue; }
    if (figs.length && line.trim()) break;
  }
  /* A CARD IN A SERIES SAYS WHICH SERIES AND WHICH PART, and it is READ OFF
     the piece's own opening line rather than typed here. A card posted to a
     story carries no link text and nothing on the site links it, so "Club
     news" over part three of six tells a reader nothing about the other five.
     Short because the eyebrow is 28px at .24em of tracking in 888px of
     content width, which is about 34 characters before it wraps onto a second
     line and pushes the headline down. */
  const ser = /^The story of ([^,]+), part (\w+) of (\w+)\./i
    .exec(String(a.lede || a.body || '').trim().split('\n')[0] || '');

  /* A CARD POSTED ON CHRISTMAS DAY OR BOXING DAY IS DECORATED, and the
     piece's own publication date is what says so rather than a flag passed
     in here: a story goes out the day the article does, so the two can
     never disagree. The garland only, not the hat and the sprig the
     Christmas card wears - that card IS the decoration, where this one is
     an article with tinsel over it. */
  const md = String(a.iso || '').slice(5, 10);

  /* THE PIECE'S OWN CHART, READ OFF ITS OWN MARKER. An article carrying
     `~~[jan-to-march]` has already decided which picture it leads on, and
     `articleChart` is the one that draws it on the website, so a card cannot
     advertise a shape the page does not show. Same rule as the figures
     above it and the series eyebrow below: one source, read rather than
     typed.

     IT REPLACES THE THREE TILES RATHER THAN JOINING THEM. The tiles are the
     piece's headline numbers and the chart is its shape, and the shape says
     more at arm's length: eleven orange columns, one gap and one grey stub
     IS "eleven Sundays out of twelve, and one bad afternoon", without
     anybody reading a word. Both would overrun the sticker reserve, which
     is not spare room. */
  /* WHAT THE SERIES IS, READ OFF THE PIECE. The eyebrow says "Part one of
     seven" and a reader meeting the card on a story has no idea what the
     other six are or when they land. The article's standfirst already says
     it, so the card takes that first sentence rather than being told a
     cadence here that the piece could later contradict - the same rule as
     the eyebrow, the figures and the chart. */
  const firstProse = String(a.lede || a.body || '').split('\n')
    .map((l) => l.trim()).filter(Boolean)
    .find((l, i) => i > 0 && !/^(#{1,6}\s|=\s|~~\[|!!?\[|\||>\s|\?\?\s)/.test(l) && !/\t/.test(l));
  const series = ser && firstProse ? esc(firstProse.split(/(?<=\.)\s+/)[0]) : '';

  /* A CARD IS A POSTER AND A PAGE IS NOT. The article's first chart is the
   one the card draws, which is right - it is the one the writer led with -
   and part three led with a nine-row tally. At card scale that is a wall of
   names 900px tall, and it ran straight through the foot of the frame and
   under the supporters, taking the date and the chart's own caption with it.

   Rows are capped here rather than in `article-charts.mjs`, because nothing
   is wrong with nine rows on the page: the fault is only ever the card's.
   The count is kept honest, so a reader is told what was left out rather
   than being shown a top six presented as the whole list. */
const CARD_ROWS = 5;

function capRows(html) {
  if (!html) return html;
  for (const [row, wrap] of [['nw-ty', 'nw-tys'], ['nw-sp', 'nw-sps']]) {
    const open = new RegExp(`<div class="${wrap}">`);
    if (!open.test(html)) continue;
    const parts = html.split(new RegExp(`(?=<div class="${row}" )`));
    const rows = parts.filter((x) => x.startsWith(`<div class="${row}" `));
    if (rows.length <= CARD_ROWS) continue;
    const head = parts[0];
    const kept = rows.slice(0, CARD_ROWS).join('');
    /* The tail of the last kept row carries the wrapper's closing tag and
       everything after it, so it is taken from the LAST row rather than
       rebuilt, and the markup closes exactly as it did. */
    const tail = rows[rows.length - 1].slice(rows[rows.length - 1].indexOf('</div>') + 6);
    const more = rows.length - CARD_ROWS;
    html = `${head}${kept}${tail}`.replace(
      /<p class="nw-ch__k">/,
      `<p class="nw-ch__k">Top ${CARD_ROWS} of ${rows.length}. `,
    );
    void more;
  }
  return html;
}

  const chm = /^[ \t]*~~\[([a-z0-9-]{1,40})\][ \t]*$/m.exec(String(a.lede || a.body || ''));
  const chart = capRows(chm
    ? articleChart(chm[1], d, a.iso, (nm) => oppBadgeSrc(nm, d.badges))
    : '');

  return {
    file: `${a.slug}.jpg`,
    /* TWO MOTIFS, AND THE DATE PICKS ONE. Christmas Day and Boxing Day get
       the tinsel and the sleigh; the rest of the week gets the lights and a
       ball nobody is playing with. The club posts one of these a day for a
       week, so the same decoration twice running reads as a template. */
    festive: FESTIVE[md] || '',
    series,
    chart,
    eyebrow: ser
      ? esc(`${ser[1]} \u00b7 Part ${ser[2]} of ${ser[3]}`)
      : a.category === 'Interview' || /Interview/i.test(a.cat || '') ? 'Interview' : 'Club news',
    title: esc(a.title),
    figs: figs.slice(0, 3),
    foot: `suesangelsfc.co.uk/news/${a.slug}.html`,
    date: esc(a.date || ''),
  };
}

/* ==========================================================================
   THE CHRISTMAS DECORATIONS, DRAWN

   Three SVGs built here rather than fetched: a hat, a garland and a sprig.
   Each is sized in its own viewBox and scaled by CSS, so nothing measures
   the page and nothing depends on a font or an image loading.
   ========================================================================== */

const FUR = '#FFF8F3';

/* A SANTA HAT, AND THE FIRST ONE WAS A HOOK. It was drawn as one thick
   stroked path curving over, which cannot work: a stroke has ONE width, and
   a hat is a cone - wide at the band, nothing at the tip. A constant-width
   tube bent through 180 degrees is a red hook, which is exactly what it
   came out as. So the cone is a FILLED path whose two edges meet at the
   tip, and the taper is the shape itself rather than a property of a line.

   The band is a rounded rectangle, not the ellipse of the first attempt:
   an ellipse floated clear of the cone, because the cone's base is a chord
   and the ellipse's widest point is its centre, so the two only touch at
   one spot. A rounded rectangle shares the whole base. */
const santaHat = () => `<svg class="hat" viewBox="0 0 340 310" fill="none"
  xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="hatR" x1="30" y1="40" x2="300" y2="250" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#D93B44"/>
      <stop offset=".55" stop-color="#B3202B"/>
      <stop offset="1" stop-color="#8E1620"/>
    </linearGradient>
    <linearGradient id="furG" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#E3D7CC"/>
    </linearGradient>
  </defs>
  <!-- the cone: up the left edge, a rounded tip leaning right, back down
       the right edge, and the base closes it -->
  <path d="M40 250 C62 150 112 58 198 30 C226 21 252 32 249 56
           C242 124 268 198 302 250 Z" fill="url(#hatR)"/>
  <!-- a soft inner edge so the cone reads as round rather than flat -->
  <path d="M198 36 C180 112 192 190 214 250" stroke="rgba(0,0,0,.10)"
        stroke-width="26" fill="none" stroke-linecap="round"/>
  <!-- the band, sharing the whole base -->
  <rect x="26" y="238" width="288" height="62" rx="31" fill="url(#furG)"/>
  <!-- and the bobble at the tip -->
  <circle cx="248" cy="46" r="42" fill="url(#furG)"/>
</svg>`;

/* TINSEL, GENERATED RATHER THAN TYPED. A garland is a strand with a few
   hundred bristles off it, and drawing those by hand is a path nobody can
   read or change. The bristles are placed along a quadratic curve, each at
   the normal to it, with a varying length and a varying tilt so the strand
   does not look combed. The jitter is a FIXED pseudo-random sequence, so
   the same garland comes out every run: a card redrawn on a whim should not
   be a different picture. */
const tinsel = (w = 1080, h = 210) => {
  const x0 = -20; const x1 = w + 20;
  const cx = w / 2; const cy = h + 92;      // the sag
  const at = (t) => {
    const u = 1 - t;
    return {
      x: u * u * x0 + 2 * u * t * cx + t * t * x1,
      y: u * u * 24 + 2 * u * t * cy + t * t * 24,
    };
  };
  /* A fixed sequence: a plain LCG, so "random" is reproducible. */
  let seed = 20261225;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const bristles = [];
  const core = [];
  const N = 420;
  for (let i = 0; i <= N; i += 1) {
    const t = i / N;
    const a = at(Math.max(0, t - 0.002)); const b = at(Math.min(1, t + 0.002));
    const dx = b.x - a.x; const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    /* the normal, then tilted by up to a third of a radian either way */
    const base = Math.atan2(dx, -dy) + (rnd() - 0.5) * 0.44;
    const p = at(t);
    if (i % 12 === 0) core.push(`${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    for (const side of [1, -1]) {
      const l = 11 + rnd() * 21;
      bristles.push(`<line x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${
        (p.x + Math.cos(base) * l * side).toFixed(1)}" y2="${
        (p.y + Math.sin(base) * l * side).toFixed(1)}"/>`);
    }
  }
  /* A few baubles hung off the strand, at thirds, so the garland has
     something to be a garland FOR. */
  const hung = [0.2, 0.42, 0.62, 0.84].map((t, i) => {
    const p = at(t); const drop = 54 + (i % 2) * 22;
    return `<g><line x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${p.x.toFixed(1)}" y2="${
      (p.y + drop).toFixed(1)}" stroke="rgba(232,180,74,.7)" stroke-width="3"/>`
      + `<circle cx="${p.x.toFixed(1)}" cy="${(p.y + drop + 17).toFixed(1)}" r="17" fill="${
        i % 2 ? '#B3202B' : '#E8B44A'}"/>`
      + `<circle cx="${(p.x - 5).toFixed(1)}" cy="${(p.y + drop + 11).toFixed(1)}" r="5"
         fill="rgba(255,255,255,.5)"/></g>`;
  }).join('');
  return `<svg class="tinsel" viewBox="0 0 ${w} ${h + 170}" xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true" preserveAspectRatio="none">
    <g stroke="#C9922F" stroke-width="2.6" stroke-linecap="round" opacity=".85">${
  bristles.join('')}</g>
    <g stroke="#FFD98A" stroke-width="1.8" stroke-linecap="round" opacity=".5">${
  bristles.filter((_, i) => i % 4 === 0).join('')}</g>
    ${/* THE CORE, which the first version had none of: a garland is a cord
          with bristles off it, and bristles alone with nothing running
          through them read as scribble, which is exactly how it looked. */''}
    <path d="${core.join(' ')}" stroke="#E8B44A" stroke-width="9"
      stroke-linecap="round" fill="none"/>
    <path d="${core.join(' ')}" stroke="#FFE4A8" stroke-width="3"
      stroke-linecap="round" fill="none" opacity=".75"/>
    ${hung}
  </svg>`;
};

/* SNOW, SEEDED RATHER THAN SCATTERED. A random drift would redraw the card
   differently every run, and the output of this repository is committed, so
   a card that changes on a day nobody touched anything is a diff with no
   cause. A tiny integer hash off the slug gives the same sky for the same
   piece every time and a different one for the next part.

   It is drawn UNDER everything and kept faint. Snow over a headline is not
   festive, it is a headline somebody has to read through. */
/* Christmas Eve to New Year's Day. Two looks, alternating by date, so a
   reader scrolling a week of stories never meets the same frame twice. */
const FESTIVE = {
  '12-24': 'lights', '12-25': 'santa', '12-26': 'santa', '12-27': 'lights',
  '12-28': 'lights', '12-29': 'diary', '12-30': 'party', '12-31': 'party',
  '01-01': 'lights',
};

/* A STRING OF LIGHTS, NOT A SECOND TINSEL. The tinsel is a dense fringe
   read as one mass; this is a thin wire and nine separate bulbs, which is
   a different silhouette at a glance rather than the same one recoloured.

   The wire is a quadratic from (0,40) to (1080,40) through (540,170), and
   for that curve x(t) is exactly 1080t and y(t) is 40 + 260t(1-t), so a
   bulb's hanging point is arithmetic rather than a guess at a coordinate. */
const fairyLights = (w = 1080) => {
  const yAt = (t) => 40 + 260 * t * (1 - t);
  const warm = '#FFE2A8';
  const bulbs = [];
  for (let i = 0; i < 9; i++) {
    const t = 0.055 + i * 0.111;
    const x = +(w * t).toFixed(1);
    const y = +yAt(t).toFixed(1);
    const on = i % 2 === 0;
    const col = on ? '#FF7034' : warm;
    const drop = 26 + (i % 3) * 7;
    bulbs.push(
      `<line x1="${x}" y1="${y}" x2="${x}" y2="${y + drop}" stroke="rgba(255,248,243,.34)" stroke-width="2.4"/>`
      + `<rect x="${x - 7}" y="${y + drop}" width="14" height="11" rx="3" fill="#6B625C"/>`
      + `<circle cx="${x}" cy="${y + drop + 44}" r="42" fill="${col}" opacity=".16"/>`
      + `<circle cx="${x}" cy="${y + drop + 44}" r="24" fill="${col}" opacity=".3"/>`
      + `<ellipse cx="${x}" cy="${y + drop + 30}" rx="13" ry="17" fill="${col}"/>`
      + `<ellipse cx="${x - 4}" cy="${y + drop + 25}" rx="4" ry="6" fill="#FFF8F3" opacity=".7"/>`,
    );
  }
  return `<svg class="lights" viewBox="0 0 ${w} 300" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">`
    + `<path d="M0 40 Q ${w / 2} 170 ${w} 40" stroke="rgba(255,248,243,.42)" stroke-width="3.4" fill="none"/>`
    + bulbs.join('') + '</svg>';
};

/* A BALL NOBODY IS PLAYING WITH, which is what the week between Christmas
   and the first fixture actually looks like. It is the club's own world
   rather than a second generic ornament, and like the sleigh it is CROPPED
   by the frame: a ball drawn whole in the corner is a sticker. */
/* TWO OF THE LADS, AND A PINT EACH. The club asked for it, and it is the
   right object for the week between Christmas and the first fixture: the
   ball under snow said nobody is playing, this says what they are doing
   instead. Flat shapes and no facial features, which is the sleigh's own
   style and the only thing that holds up at this size.

   Cropped by the corner like the sleigh, for the sleigh's reason: drawn
   whole it is an ornament parked there. */
const confetti = (seed, n = 48) => {
  let x = 7;
  for (const c of String(seed)) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  const rnd = () => ((x = (x * 1103515245 + 12345) >>> 0) % 10000) / 10000;
  const bits = [];
  for (let i = 0; i < n; i++) {
    const cx = Math.round(rnd() * 1080);
    /* TWO BANDS, NOT THE WHOLE CARD. Scattered over all 1920 a fleck lands
       on a letter about once a card: the first draft put one through the E
       of SEVEN and one under a scoreline, and re-seeding only moves which
       word it spoils. The words live between the eyebrow and the date, so
       the confetti is kept above and below that by construction - the top
       band where the lights already are, and the clear foot. */
    const cy = rnd() < 0.42
      ? Math.round(rnd() * 560)
      : Math.round(1430 + rnd() * 470);
    const w = (5 + rnd() * 9).toFixed(1);
    const h = (2.2 + rnd() * 3.4).toFixed(1);
    const rot = Math.round(rnd() * 360);
    const o = (0.16 + rnd() * 0.44).toFixed(2);
    const fill = rnd() < 0.38 ? '#FF7034' : '#FFF8F3';
    bits.push(`<rect x="${cx}" y="${cy}" width="${w}" height="${h}" rx="1"`
      + ` fill="${fill}" opacity="${o}" transform="rotate(${rot} ${cx} ${cy})"/>`);
  }
  return `<svg class="snow" viewBox="0 0 1080 1920" fill="none"
    xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${bits.join('')}</svg>`;
};

/* Two streamers, one from each top corner, curling in and stopping well short
   of the middle so the crest and the eyebrow keep their air. Drawn as a pair
   of cubics with a round cap, which is a ribbon rather than a wire: the fairy
   lights are already the wire and two of those would read as one thing twice. */
const streamers = () => `<svg class="streamers" viewBox="0 0 1080 420" fill="none"
  xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M-10 6 C 90 92, 150 40, 196 148 S 236 258, 300 252"
    stroke="#FF7034" stroke-width="9" stroke-linecap="round" opacity=".85"/>
  <path d="M-6 58 C 70 130, 126 96, 158 196 S 184 288, 236 300"
    stroke="#FFF8F3" stroke-width="6" stroke-linecap="round" opacity=".5"/>
  <path d="M1090 6 C 990 92, 930 40, 884 148 S 844 258, 780 252"
    stroke="#FF7034" stroke-width="9" stroke-linecap="round" opacity=".85"/>
  <path d="M1086 58 C 1010 130, 954 96, 922 196 S 896 288, 844 300"
    stroke="#FFF8F3" stroke-width="6" stroke-linecap="round" opacity=".5"/>
</svg>`;

const snow = (seed, n = 26) => {
  let x = 0;
  for (const c of String(seed)) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  const rnd = () => ((x = (x * 1103515245 + 12345) >>> 0) % 10000) / 10000;
  const dots = [];
  for (let i = 0; i < n; i++) {
    const cx = Math.round(rnd() * 1080);
    const cy = Math.round(rnd() * 1920);
    const r = (1.6 + rnd() * 3.6).toFixed(1);
    const o = (0.10 + rnd() * 0.26).toFixed(2);
    dots.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="#FFF8F3" opacity="${o}"/>`);
  }
  return `<svg class="snow" viewBox="0 0 1080 1920" fill="none"
    xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${dots.join('')}</svg>`;
};

/* SANTA, ON HIS WAY OUT. He flies off the bottom right of the card, which
   is the one corner nothing else uses: the crest sits top left, the garland
   runs across the head, and the date sits bottom left. He is pointed down
   and to the right and he is CROPPED by the frame, because a sleigh drawn
   whole in the corner is a sticker and a sleigh leaving the picture is a
   departure. Boxing Day is the day after, so he should be going.

   The trail is three tapering streaks that fade to nothing at the tail,
   drawn with a gradient on the stroke rather than three separate opacities,
   so the fade is in the paint and not in a stack of elements.

   Drawn facing +x in its own viewBox and tipped by CSS, the way the hat and
   the garland are: nothing here measures the page. The reindeer leads and
   the sleigh follows, which the first version had the wrong way round. */
const santaSleigh = () => {
  /* ONE REINDEER, DRAWN ONCE AND PLACED TWICE. A tandem pair is two of the
     same animal, so it is a function called twice rather than a second set
     of paths that can drift out of step with the first - the same reason
     the mistletoe leaf is a function and not a mirrored copy. The rear one
     is a shade darker and sits a touch lower, which is all the depth a flat
     drawing needs. */
  const deer = (dx, dy, sc, body, belly) => `<g transform="translate(${dx} ${dy}) scale(${sc})">
    ${/* back legs, thrown out behind in a flying gallop */''}
    <path d="M44 72 C20 86 2 96 -16 98" stroke="${body}" stroke-width="13"
          stroke-linecap="round" fill="none"/>
    <path d="M60 78 C42 94 24 106 4 112" stroke="${body}" stroke-width="11"
          stroke-linecap="round" fill="none"/>
    <circle cx="-18" cy="99" r="7" fill="#3A2A1C"/><circle cx="2" cy="113" r="6" fill="#3A2A1C"/>
    ${/* tail */''}
    <path d="M34 48 C18 40 10 44 10 56 C18 60 28 58 36 54 Z" fill="#FFF8F3"/>
    ${/* body and a lighter belly */''}
    <path d="M36 56 C44 20 96 4 142 18 C172 27 184 46 175 65
             C162 92 84 98 50 84 C32 76 29 67 36 56 Z" fill="${body}"/>
    <path d="M56 80 C92 95 156 86 174 66 C168 88 84 98 50 84 Z" fill="${belly}"/>
    <ellipse cx="92" cy="40" rx="7" ry="5" fill="${belly}" opacity=".75"/>
    <ellipse cx="120" cy="34" rx="6" ry="4" fill="${belly}" opacity=".75"/>
    <ellipse cx="112" cy="54" rx="6" ry="4" fill="${belly}" opacity=".6"/>
    ${/* front legs, reaching forward */''}
    <path d="M160 68 C186 78 212 82 234 76" stroke="${body}" stroke-width="13"
          stroke-linecap="round" fill="none"/>
    <path d="M146 76 C168 92 192 100 214 100" stroke="${body}" stroke-width="11"
          stroke-linecap="round" fill="none"/>
    <circle cx="236" cy="75" r="7" fill="#3A2A1C"/><circle cx="216" cy="101" r="6" fill="#3A2A1C"/>
    ${/* neck */''}
    <path d="M142 26 C158 -2 182 -26 206 -40 C222 -49 240 -36 232 -18
             C222 6 198 26 178 40 Z" fill="${body}"/>
    ${/* the harness: a red collar with gold studs, round the chest */''}
    <path d="M150 22 C166 34 174 48 176 62" stroke="#C8373F" stroke-width="13"
          stroke-linecap="round" fill="none"/>
    <circle cx="156" cy="30" r="3" fill="#E8B44A"/><circle cx="166" cy="42" r="3" fill="#E8B44A"/>
    <circle cx="173" cy="56" r="3" fill="#E8B44A"/>
    <path d="M196 -24 C208 -14 214 -2 214 10" stroke="#C8373F" stroke-width="11"
          stroke-linecap="round" fill="none"/>
    <circle cx="201" cy="-18" r="2.6" fill="#E8B44A"/><circle cx="210" cy="-5" r="2.6" fill="#E8B44A"/>
    ${/* head, muzzle, eye, ear */''}
    <path d="M206 -44 C234 -56 266 -48 280 -28 C264 -8 232 -4 208 -16 Z" fill="${body}"/>
    <path d="M262 -40 C276 -42 288 -36 292 -26 C284 -18 270 -18 260 -24 Z" fill="${belly}"/>
    <circle cx="289" cy="-27" r="7" fill="#E8505B"/>
    <circle cx="240" cy="-33" r="6.5" fill="#2A1A12"/>
    <circle cx="242" cy="-35" r="2.2" fill="#FFF8F3"/>
    <path d="M208 -50 C198 -66 206 -80 220 -76 C226 -64 220 -52 214 -46 Z" fill="${body}"/>
    ${/* antlers */''}
    <path d="M232 -62 C234 -86 226 -102 212 -112" stroke="#7A5330" stroke-width="8"
          stroke-linecap="round" fill="none"/>
    <path d="M233 -82 C248 -88 258 -98 262 -112" stroke="#7A5330" stroke-width="7"
          stroke-linecap="round" fill="none"/>
    <path d="M216 -98 C204 -104 196 -114 194 -126" stroke="#7A5330" stroke-width="6.5"
          stroke-linecap="round" fill="none"/>
    <path d="M254 -100 C262 -110 266 -122 264 -134" stroke="#7A5330" stroke-width="6.5"
          stroke-linecap="round" fill="none"/>
    <path d="M227 -104 C229 -118 224 -128 214 -134" stroke="#7A5330" stroke-width="6"
          stroke-linecap="round" fill="none"/>
  </g>`;

  const gift = (x, y, w, h, box, ribbon) => `<g transform="translate(${x} ${y})">
    <rect x="0" y="0" width="${w}" height="${h}" rx="4" fill="${box}"/>
    <path d="M${w / 2} 0 V${h} M0 ${h / 2} H${w}" stroke="${ribbon}" stroke-width="5"/>
    <path d="M${w / 2} 0 C${w / 2 - 12} -12 ${w / 2 - 2} -14 ${w / 2} -2
             C${w / 2 + 2} -14 ${w / 2 + 12} -12 ${w / 2} 0 Z" fill="${ribbon}"/>
  </g>`;

  return `<svg class="sleigh" viewBox="0 0 940 380" fill="none"
  xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="slR" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#E8505B"/><stop offset="1" stop-color="#95171F"/>
    </linearGradient>
    <linearGradient id="slG" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#F2CE6E"/><stop offset="1" stop-color="#C9922F"/>
    </linearGradient>
    <linearGradient id="slT" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#E8B44A" stop-opacity="0"/>
      <stop offset="1" stop-color="#E8B44A" stop-opacity=".8"/>
    </linearGradient>
  </defs>

  ${/* the trail, with a few sparks in it */''}
  <path d="M2 196 L128 214" stroke="url(#slT)" stroke-width="8" stroke-linecap="round"/>
  <path d="M8 252 L120 258" stroke="url(#slT)" stroke-width="5" stroke-linecap="round"/>
  <path d="M30 300 L112 294" stroke="url(#slT)" stroke-width="4" stroke-linecap="round"/>
  <path d="M60 176 l5 13 13 5 -13 5 -5 13 -5 -13 -13 -5 13 -5 Z" fill="#E8B44A" opacity=".75"/>
  <path d="M34 322 l4 10 10 4 -10 4 -4 10 -4 -10 -10 -4 10 -4 Z" fill="#E8B44A" opacity=".55"/>
  <path d="M104 236 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3 Z" fill="#FFF8F3" opacity=".5"/>

  ${/* runners: one gold bar with a scroll curled under at the back and a
        sweep up at the front, and two struts carrying the body */''}
  <path d="M132 330 C178 352 376 350 452 318" stroke="url(#slG)" stroke-width="10"
        fill="none" stroke-linecap="round"/>
  <path d="M132 330 C112 326 106 308 120 300 C132 294 142 306 134 316"
        stroke="url(#slG)" stroke-width="9" fill="none" stroke-linecap="round"/>
  <path d="M452 318 C478 306 488 286 478 276" stroke="url(#slG)" stroke-width="9"
        fill="none" stroke-linecap="round"/>
  <path d="M186 324 V296 M346 322 V292" stroke="url(#slG)" stroke-width="8"
        stroke-linecap="round"/>

  ${/* the body: a boat with a scrolled tail at the back and a tall curved
        dash at the front, gold along every edge */''}
  <path d="M158 290 C146 250 162 222 196 218 L344 218 C372 218 384 240 378 262
           C371 286 354 298 332 300 L196 300 C172 300 162 298 158 290 Z" fill="url(#slR)"/>
  <path d="M162 224 C142 204 144 176 166 170 C184 165 196 182 186 196
           C178 206 170 214 162 224 Z" fill="url(#slR)"/>
  <circle cx="168" cy="190" r="11" fill="none" stroke="url(#slG)" stroke-width="5"/>
  <path d="M344 218 C378 206 400 176 398 146 C397 130 376 126 370 142
           C360 172 352 198 340 216 Z" fill="url(#slR)"/>
  <path d="M356 208 C378 192 392 168 392 148 M368 212 C388 196 400 174 400 152"
        stroke="url(#slG)" stroke-width="4" fill="none" opacity=".9"/>
  <path d="M176 216 L346 216" stroke="url(#slG)" stroke-width="7" stroke-linecap="round"/>
  <path d="M166 288 C196 300 330 300 358 282" stroke="url(#slG)" stroke-width="5"
        fill="none" stroke-linecap="round" opacity=".85"/>

  ${/* the presents, stacked at the back */''}
  ${gift(186, 168, 46, 48, '#2F7D4F', '#F2CE6E')}
  ${gift(236, 182, 40, 34, '#3D6FB5', '#FFF8F3')}
  ${gift(200, 136, 34, 32, '#C8373F', '#F2CE6E')}

  ${/* Santa: coat, fur hem and cuffs, belt, beard, face, hat, both hands on
        the reins the way a man driving a sleigh actually sits */''}
  <path d="M276 216 C266 176 284 146 312 146 C340 146 358 176 348 216 Z" fill="url(#slR)"/>
  <rect x="272" y="200" width="80" height="14" rx="7" fill="#FFF8F3"/>
  <rect x="276" y="184" width="72" height="13" rx="4" fill="#2A1A12"/>
  <rect x="304" y="182" width="18" height="17" rx="3" fill="url(#slG)"/>
  <path d="M290 154 C298 176 332 176 340 154 C340 136 326 126 314 126
           C302 126 290 136 290 154 Z" fill="#FFF8F3"/>
  <circle cx="314" cy="124" r="19" fill="#F3CCA6"/>
  <circle cx="306" cy="120" r="2.8" fill="#2A1A12"/>
  <circle cx="322" cy="120" r="2.8" fill="#2A1A12"/>
  <circle cx="300" cy="130" r="5" fill="#E8A09A" opacity=".7"/>
  <circle cx="328" cy="130" r="5" fill="#E8A09A" opacity=".7"/>
  <path d="M296 112 C292 88 314 74 334 82 C346 87 346 102 334 106 Z" fill="#E8505B"/>
  <rect x="292" y="104" width="46" height="12" rx="6" fill="#FFF8F3"/>
  <circle cx="340" cy="80" r="9" fill="#FFF8F3"/>
  <path d="M344 182 C364 176 380 170 396 168" stroke="url(#slR)" stroke-width="16"
        fill="none" stroke-linecap="round"/>
  <circle cx="400" cy="167" r="11" fill="#2A1A12"/>

  ${/* the reins, from his hands out to both collars */''}
  <path d="M404 164 C470 160 540 164 596 180" stroke="#C8373F" stroke-width="4.5"
        fill="none" stroke-linecap="round"/>
  <path d="M404 170 C480 186 580 212 648 232" stroke="#C8373F" stroke-width="4.5"
        fill="none" stroke-linecap="round"/>

  ${deer(470, 224, 1, '#B07B3C', '#E0B577')}
  ${deer(636, 196, 1, '#C98F46', '#EFCB8E')}
</svg>`;
};

/* A SPRIG OF MISTLETOE, HUNG RATHER THAN PLACED. Mistletoe is the one with
   WHITE berries and leaves in opposite pairs; holly has red berries and a
   spiked edge, and drawing one while calling it the other is exactly the
   sort of thing somebody notices on a club's Christmas post.

   It hangs from the garland, tied, because that is the only place anybody
   has ever hung mistletoe. The first version sat it in the bottom-left
   corner next to the crest, where it touched nothing and read as a sticker
   somebody had dropped on the artwork; tied to the tinsel it has a reason
   to be there, and it balances the hat on the opposite shoulder.

   A leaf grows along +x from its own origin, so the left of each pair is
   the right one mirrored - `scale(-1 1)` before the rotation, which mirrors
   the angle with it, rather than a second path drawn by hand that can drift
   out of step with the first. */
const mistletoe = (tie = true) => {
  const leaf = (x, y, rot, sc, flip) => `<path transform="translate(${x} ${y})${
    flip ? ' scale(-1 1)' : ''} rotate(${rot}) scale(${sc})"
    d="M0 0 C20 -15 52 -13 70 8 C52 29 20 31 0 15 C-5 11 -5 4 0 0 Z"
    fill="url(#mlG)" stroke="#1D4529" stroke-width="2.4"/>`;
  const pair = (x, y, rot, sc) => leaf(x, y, rot, sc, false) + leaf(x, y, rot, sc, true);
  return `<svg class="misl" viewBox="0 0 200 300" fill="none"
    xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs><linearGradient id="mlG" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#58A066"/><stop offset="1" stop-color="#24592F"/>
    </linearGradient></defs>
    ${/* THE TIE IS WHAT MAKES IT HANG, so it comes off when the sprig is
          laid in a corner instead. A loop of gold on a letter that is
          pinned to nothing reads as a mistake. */''}
    ${tie ? `<path d="M100 2 C86 14 86 30 100 40 C114 30 114 14 100 2 Z"
      fill="none" stroke="#E8B44A" stroke-width="6"/>
    <path d="M100 40 C92 56 90 74 92 96" stroke="#E8B44A" stroke-width="4"
      stroke-linecap="round"/>` : ''}
    ${/* the stems */''}
    <path d="M100 36 C102 96 98 156 102 212" stroke="#2F6B3E" stroke-width="7"
      stroke-linecap="round"/>
    <path d="M101 112 C120 140 130 172 126 206" stroke="#2F6B3E" stroke-width="5.5"
      stroke-linecap="round"/>
    ${pair(101, 74, 38, 0.92)}
    ${pair(100, 136, 52, 1)}
    ${leaf(124, 176, 44, 0.84, false)}
    ${/* and the berries, in the club's own warm off-white */''}
    <g fill="${FUR}" stroke="#D3C6BA" stroke-width="2">
      <circle cx="100" cy="228" r="16"/><circle cx="128" cy="238" r="13"/>
      <circle cx="108" cy="254" r="12"/><circle cx="82" cy="246" r="11"/>
    </g>
  </svg>`;
};

const page = (c) => `<!doctype html><html><head><meta charset="utf-8">
<style>
@font-face{font-family:Archivo;src:url('/assets/fonts/Archivo-Variable.woff2')format('woff2');font-weight:100 900;font-display:block}
@font-face{font-family:Geist;src:url('/assets/fonts/Geist-Variable.woff2')format('woff2');font-weight:100 900;font-display:block}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1080px;height:1920px;background:#000;overflow:hidden}
.bg{position:absolute;inset:0;
  background:radial-gradient(900px 900px at 86% 6%,rgba(255,112,52,.5),transparent 62%),
             radial-gradient(760px 760px at 6% 98%,rgba(255,112,52,.26),transparent 64%),#000;}
.grain{position:absolute;inset:0;opacity:.05;
  background-image:repeating-linear-gradient(0deg,#fff 0 1px,transparent 1px 3px)}
/* Instagram draws its own furniture over the top ~220px and bottom ~250px of
   a story, so the padding is not symmetry: it is keeping the crest and the
   address out from under it. The middle block takes the slack. */
.in{position:absolute;inset:0;display:flex;flex-direction:column;
  padding:132px 96px 96px}
/* The garland hangs from the top edge, so the card below it starts where the
   lowest bauble ends rather than under it. */
.in--festive{padding-top:372px}
/* The lights are a thin wire and nine bulbs, so the content starts higher
   than it does under the tinsel's fringe. */
.in--lights{padding-top:286px}
.lightswrap{position:absolute;left:0;right:0;top:0;height:300px;pointer-events:none}
.lights{width:100%;height:100%;display:block}
/* CROPPED BY THE CORNER, for the sleigh's reason: a ball drawn whole is an
   ornament parked there. It sits UNDER the content layer and clear of the
   300px sticker reserve, so it frames the foot without filling it. */
/* Generated artwork, cut out and dropped in. A frieze of seven scenes
   across the whole foot of the card rather than one group in a corner,
   so the bottom reads as a band and not as an ornament parked there.

   Full bleed, and slightly WIDER than the card: the figures at each end
   are cropped by the frame on purpose, which is what stops the strip
   reading as a row of stickers floating on the background. */
.pintswrap{position:absolute;left:-60px;right:-60px;bottom:18px;
  pointer-events:none}
.pintswrap img{display:block;width:100%;height:auto}
.tinselwrap--top{top:-24px}
/* SANTA LEAVES THROUGH THE CORNER. Pinned past the right and bottom edges so
   the frame crops him, which is what makes it a departure rather than an
   ornament parked in the corner, and tipped nose-down so he is going
   somewhere. He sits UNDER the content layer, so nothing he overlaps can
   lose a word to him. */
.sleighwrap{position:absolute;right:10px;bottom:44px;width:650px;
  transform:rotate(9deg);opacity:.95;pointer-events:none}
.snow{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.sleighwrap svg{display:block;width:100%;height:auto}
/* The standfirst, under the rule: what the series is and when the rest land. */
.series{margin-top:26px;max-width:840px;font-family:Geist;font-weight:400;
  font-size:29px;line-height:1.34;color:rgba(255,248,243,.72)}
.mid{flex:1;display:flex;flex-direction:column;justify-content:center}
/* A CARD WITH A LIST UNDER ITS HEADLINE RUNS TOP TO BOTTOM, not centred.
   Centring works while the middle is shorter than the space; a headline of
   four lines over five list rows fills it, the slack goes to nought, and the
   headline ends up touching the eyebrow above it. */
.mid--list{justify-content:flex-start;padding-top:64px}
.mid--list .title{font-size:88px}
/* A CHART CARD GIVES THE HEADLINE BACK SOME ROOM. The sticker reserve at
   the foot is not spare space, so a three-line headline at 104px plus a
   chart plus its note ran the date down into it. */
.mid--chart{padding-bottom:40px}
.mid--chart .title{font-size:84px}
/* A FRIEZE AT THE FOOT IS 393px OF THE 1920, so a chart card under the
   lights has that much less to lay out in. Measured in a browser rather
   than guessed: with the band in and nothing else changed the foot ran to
   2048 on a 1920 card, because a flex item will not shrink below its own
   content and the chart is the content. */
.in--lights .mid--chart .title{font-size:74px}
.in--lights .mid--chart{padding-bottom:0}
.in--lights .eyebrow{margin-top:34px}
.mid--chart .rule{margin-top:36px}
.crest{width:150px;height:auto;display:block}
.eyebrow{margin-top:54px;font-family:Geist;font-weight:700;font-size:28px;
  letter-spacing:.24em;text-transform:uppercase;color:#FF7034}
.title{font-family:Archivo;font-weight:500;font-size:104px;line-height:1.02;
  letter-spacing:-.035em;font-variation-settings:'wdth' 108;color:#FFF8F3}
.rule{width:132px;height:5px;background:#FF7034;margin:52px 0 0}
.date{font-family:Geist;font-weight:700;font-size:26px;letter-spacing:.2em;
  text-transform:uppercase;color:rgba(255,248,243,.42)}
/* The address is not printed. A story carries a link STICKER, which the club
   places itself and which Instagram draws over the bottom of the frame, so a
   typed URL is both unclickable and the thing most likely to be covered.
   This is the room it goes in: nothing is drawn here on purpose. */
.sticker{height:300px}
/* WITH THE FRIEZE AT THE FOOT THE RESERVE IS THE ARTWORK'S OWN HEIGHT, not
   the sticker's. 300px was room for a link sticker over an empty corner;
   the strip is 393px tall and sits 18px up, so content laid out against the
   old figure runs underneath the supporters. The date went first, then the
   last rows of a nine-row chart. */
.in--lights .sticker{height:420px}
.streamerwrap{position:absolute;top:0;left:0;right:0;pointer-events:none}
.streamerwrap svg{display:block;width:100%;height:auto}
/* the foot is clear today, so the card does not reserve the strip's band */
.in--party .sticker{height:300px}
.in--diary .sticker{height:580px}
.in--diary .mid--chart{padding-bottom:26px}
.in--diary .date{margin-top:18px}
.diarywrap{position:absolute;left:0;right:0;bottom:0;pointer-events:none}
.diarywrap img{display:block;width:100%;height:auto}
/* AND IT HAS TO REFUSE TO SHRINK. The card is a flex column and flex
   children shrink by default, so on a tall card the foot gave its height
   back to the content and the date landed in the supporters' faces. The
   height was correct the whole time and was being overruled.

   THE FLEX CHILD IS THE WRAPPER, NOT THE RESERVE. The date and the reserve
   share an element, so flex-shrink on the reserve alone fixes nothing: it
   stops the inner box shrinking while the box around it shrinks instead.

   NO BACKTICKS IN HERE. This whole stylesheet is inside a JS template
   literal, so a backtick in a comment ends the string and the script dies
   at parse time - which it did, silently enough that two rounds of
   screenshots were of a stale file. */
.foot{flex-shrink:0}
.sticker{flex-shrink:0}
/* The match card: the two badges either side of the scoreline, home on the
   left the way the score is written, and the scorers underneath, because a
   story that says only 6-1 makes the reader open the page to learn nothing. */
.score{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:40px}
.side{display:flex;flex-direction:column;align-items:center;gap:28px}
.badge{width:220px;height:220px;object-fit:contain}
.club{font-family:Archivo;font-weight:600;font-size:34px;line-height:1.14;
  letter-spacing:-.01em;text-align:center;color:#FFF8F3;max-width:300px}
.nums{font-family:Archivo;font-weight:600;font-size:170px;line-height:.9;
  letter-spacing:-.05em;font-variation-settings:'wdth' 100;color:#fff;white-space:nowrap}
.scorers{margin-top:84px;border-top:2px solid rgba(255,248,243,.16);padding-top:48px;
  display:flex;flex-direction:column;gap:38px}
.sc{font-family:Geist;font-size:40px;line-height:1.26;color:rgba(255,248,243,.9)}
.sc i{display:block;margin-bottom:12px;font-style:normal;color:#FF7034;font-weight:700;
  font-size:25px;letter-spacing:.22em;text-transform:uppercase}
.sc--them{color:rgba(255,248,243,.56)}
.nums--v{font-size:120px;font-weight:500;color:#FF7034;text-transform:lowercase}
.venue{margin-top:48px;font-family:Geist;font-size:32px;color:rgba(255,248,243,.5)}
.tbl+.venue{margin-top:0}
/* THE FIGURES AN ARTICLE LEADS ON, under the headline. Three at most, in a
   row, each a numeral and the words that say what it counts - the same pair
   the piece prints, at the size a story is read at. The hairline above every
   figure is the rule the headline already sits on, continued. */
.figs{display:grid;grid-template-columns:repeat(3,1fr);gap:40px;margin-top:92px}
.fig{display:flex;flex-direction:column;gap:18px;padding-top:30px;
  border-top:3px solid rgba(255,112,52,.42)}
.fig b{font-family:Archivo;font-weight:600;font-size:106px;line-height:.86;
  letter-spacing:-.04em;font-variation-settings:'wdth' 100;color:#FF7034}
.fig i{font-family:Geist;font-style:normal;font-weight:700;font-size:25px;
  line-height:1.32;letter-spacing:.11em;text-transform:uppercase;
  color:rgba(255,248,243,.62)}
/* ---- THE ARTICLE'S CHART, AT STORY SCALE -------------------------------
   The MARKUP comes from src/lib/article-charts.mjs, the same function the
   website draws with, so the card and the page can never disagree about the
   shape. Only the sizing lives here, because a chart built for a 700px
   article column and one read at arm's length on a phone are two different
   drawings of one set of figures.

   The surround is stripped. On the page the chart is a bordered plate
   because it sits inside running prose and has to be told apart from it; a
   story IS the chart, so a box around it is a box around the whole card.

   And the date labels go. Thirteen dates at a legible size do not fit in
   888px, the scorelines are the useful row, and the heading above already
   says which months these Sundays are. */
.nw-ch{margin-top:40px;padding:0;border:0;background:none}
.nw-ch__h{margin:0 0 20px;font-family:Geist;font-weight:700;font-size:27px;
  letter-spacing:.16em;text-transform:uppercase;color:#FF7034}
.nw-key{display:flex;gap:36px;margin:0 0 20px;padding:0;list-style:none;
  font-family:Geist;font-weight:700;font-size:23px;letter-spacing:.09em;
  text-transform:uppercase;color:rgba(255,248,243,.60)}
.nw-key li{display:flex;align-items:center;gap:13px}
.nw-key li::before{content:"";width:21px;height:21px;border-radius:5px}
.nw-key--f::before{background:#FF7034}
.nw-key--a::before{background:rgba(255,248,243,.46)}
.nw-cols{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);
  gap:9px;height:158px}
.nw-col{position:relative;display:grid;grid-template-rows:1fr 1fr auto auto}
.nw-col::before{content:"";position:absolute;left:-5px;right:-5px;top:50%;
  height:2px;background:rgba(255,112,52,.5)}
.nw-col__f,.nw-col__a{display:block;width:100%;height:var(--h);border-radius:5px}
.nw-col__f{align-self:end;background:#FF7034}
.nw-col__a{align-self:start;background:rgba(255,248,243,.46)}
/* An awarded match carries no goals either way, so it is a rule on the line
   rather than a bar: a column of nought height would read as a goalless
   draw, which is a different afternoon. */
.nw-col--wo .nw-col__f{height:6px;background:rgba(255,112,52,.62)}
.nw-col--none{opacity:.34}
.nw-col--none .nw-col__s{grid-row:4}
.nw-col__s{margin-top:14px;font-family:Geist;font-weight:700;font-size:21px;
  text-align:center;white-space:nowrap;color:rgba(255,248,243,.74)}
.nw-col__d{display:none}
.nw-ch__k{margin:20px 0 0;font-family:Geist;font-weight:400;font-size:23px;
  line-height:1.4;color:rgba(255,248,243,.56)}
.nw-pips{display:flex;flex-wrap:wrap;gap:11px;margin:0;padding:0;list-style:none}
.nw-pip{display:flex;flex-direction:column;align-items:center;gap:3px;
  min-width:76px;padding:14px 8px;border-radius:14px;
  border:2px solid rgba(255,112,52,.34)}
.nw-pip b{font-family:Geist;font-weight:800;font-size:25px;letter-spacing:.05em}
.nw-pip i{font-family:Geist;font-style:normal;font-weight:700;font-size:21px;
  color:rgba(255,248,243,.56)}
.nw-pip--w{background:#FF7034;border-color:#FF7034}
.nw-pip--w b{color:#1A0A02}
.nw-pip--w i{color:rgba(26,10,2,.8)}
.nw-pip--d b{color:#FFF8F3}
.nw-pip--l{opacity:.5;border-style:dashed}
.nw-pip--l b{color:rgba(255,248,243,.7)}
.nw-bars{display:grid;gap:26px}
.nw-bar{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 30px;
  align-items:center}
.nw-bar__k{grid-column:1;font-family:Geist;font-weight:700;font-size:25px;
  color:rgba(255,248,243,.70)}
.nw-bar__n{grid-column:2;grid-row:1 / span 2;font-family:Archivo;font-weight:600;
  font-size:74px;line-height:.9;letter-spacing:-.03em;color:#FF7034}
.nw-bar__t{grid-column:1;height:20px;border-radius:10px;
  background:rgba(255,248,243,.14);overflow:hidden}
.nw-bar__v{display:block;height:100%;width:var(--w);border-radius:10px;
  background:#FF7034}
/* THE FIVE SHAPES THE ARTICLES GREW, AT CARD SCALE. A story card is 1080
   wide and read at arm's length, so nothing here is a shrunk copy of the
   site's rule: the strip's cells are 76px tall rather than 30, and the
   ring is a third of the card. A class the card does not style renders as
   nothing at all, which is exactly what the first card after the charts
   landed did - an empty gap where twelve matches should have been. */
.nw-st{display:flex;flex-wrap:wrap;align-items:flex-end;gap:9px;margin:0;
  padding:0;list-style:none}
.nw-st__c{display:grid;justify-items:center;gap:7px;flex:1 1 22px;
  min-width:17px;max-width:48px}
.nw-st__m{display:flex;flex-direction:column-reverse;align-items:center;
  gap:5px;min-height:26px}
.nw-st__m s,.nw-st__m u{display:block;width:11px;height:11px;border-radius:50%;
  text-decoration:none}
.nw-st__m s{background:#FF7034}
.nw-st__m u{border:3px solid #FF7034}
.nw-st__b{display:block;width:100%;height:78px;border-radius:7px}
.nw-st__b--w{background:#FF7034}
.nw-st__b--d{background:none;border:3px solid #FF7034}
.nw-st__b--l{background:rgba(255,248,243,.46)}
.nw-st__c--out .nw-st__b{opacity:.2}
.nw-key--w::before{background:#FF7034}
.nw-pip__c{display:block;width:30px;height:30px;margin:0 auto 6px;object-fit:contain}
.nw-st__b{display:grid;place-items:center}
.nw-st__c-crest{display:block;width:26px;height:26px;object-fit:contain}
.nw-cols--weekly .nw-col__d{display:none}
.nw-key--d::before{background:none;border:1.5px solid #FF7034}
.nw-key--l::before{background:rgba(255,248,243,.46)}
.nw-key--g::before{background:#FF7034;border-radius:50%}
.nw-key--as::before{background:none;border:3px solid #FF7034;border-radius:50%}
.nw-key--o::before{background:rgba(255,112,52,.22)}
.nw-ring{position:relative;display:grid;place-items:center;width:420px;
  margin:10px auto}
.nw-ring svg{width:100%;height:auto;transform:rotate(-90deg);overflow:visible}
.nw-ring__t,.nw-ring__v{fill:none;stroke-width:9;stroke-linecap:round}
.nw-ring__t{stroke:rgba(255,112,52,.2)}
.nw-ring__v{stroke:#FF7034;stroke-dasharray:var(--c);stroke-dashoffset:var(--o)}
.nw-ring__n{position:absolute;display:grid;justify-items:center;gap:6px}
.nw-ring__n b{font-family:Archivo;font-weight:600;font-size:116px;line-height:1;
  letter-spacing:-.03em;color:#FFF8F3}
.nw-ring__n i{font-family:Geist;font-style:normal;font-weight:700;font-size:26px;
  color:rgba(255,248,243,.7)}
.nw-pt{width:360px;margin:6px auto}
.nw-pt svg{width:100%;height:auto}
.nw-pt__g{fill:rgba(255,112,52,.07);stroke:rgba(255,112,52,.34);stroke-width:.6}
.nw-pt__l{fill:none;stroke:rgba(255,112,52,.34);stroke-width:.6}
.nw-pt__m circle{fill:#FF7034}
.nw-pt__m text{fill:#1A0A02;font-family:Geist;font-size:5.4px;font-weight:800;
  text-anchor:middle}
.nw-pt__k{display:flex;flex-wrap:wrap;gap:8px 26px;margin:18px 0 0;padding:0;
  list-style:none;font-family:Geist;font-weight:700;font-size:23px;
  color:rgba(255,248,243,.7)}
.nw-pt__k b{color:#FF7034}
.nw-sp__h{display:flex;justify-content:space-between;margin:0 0 16px;
  font-family:Geist;font-weight:700;font-size:21px;letter-spacing:.06em;
  text-transform:uppercase;color:rgba(255,248,243,.56)}
.nw-sps{display:grid;gap:16px}
.nw-sp{display:grid;grid-template-columns:1fr minmax(230px,auto) 1fr;
  align-items:center;gap:18px}
.nw-sp__l,.nw-sp__r{display:flex;align-items:center;gap:14px;min-width:0}
.nw-sp__l{flex-direction:row-reverse}
.nw-sp__l i,.nw-sp__r i{display:block;height:22px;width:var(--w);min-width:4px;
  border-radius:6px;background:#FF7034}
.nw-sp__r i{background:none;border:3px solid #FF7034}
.nw-sp__l b,.nw-sp__r b{font-family:Archivo;font-weight:600;font-size:34px;
  color:#FFF8F3;min-width:34px}
.nw-sp__r b{text-align:right}
.nw-sp__k{font-family:Geist;font-weight:700;font-size:23px;text-align:center;
  color:rgba(255,248,243,.78);overflow:hidden;text-overflow:ellipsis;
  white-space:nowrap}
.nw-tys{display:grid;gap:22px}
.nw-ty{display:grid;grid-template-columns:minmax(260px,auto) 1fr auto;
  align-items:center;gap:26px}
/* the men a row's pips stand for, under the row: the label column is one
   name wide and a roll-call does not go in it */
.nw-ty__n{grid-column:1/-1;font-family:Geist;font-weight:500;font-size:21px;
  line-height:1.45;color:rgba(255,248,243,.62);margin:-6px 0 2px}
.nw-ty__k{font-family:Geist;font-weight:700;font-size:23px;
  color:rgba(255,248,243,.7)}
.nw-ty__p{display:flex;flex-wrap:wrap;gap:11px}
.nw-ty__p i{display:block;width:28px;height:28px;border-radius:50%}
.nw-ty__p--f i{background:#FF7034}
.nw-ty__p--o i{background:none;border:3px solid rgba(255,248,243,.5)}
.nw-ty__p--d i{background:rgba(255,112,52,.38)}
.nw-ty b{font-family:Archivo;font-weight:600;font-size:40px;color:#FFF8F3}
/* THE TABLE. Five columns and not nine: a story is read at arm's length on
   a phone, and W/D/L and the two goal columns are four numerals nobody can
   take in at that size - the goal difference carries what they add up to.
   Tabular figures, so the columns line up down the card. */
.tbl{display:flex;flex-direction:column;gap:4px;margin:40px 0}
/* THE QUESTIONS, WITHOUT THE ANSWERS. Numbered, because three sentences in
   a column with no marker read as a paragraph that has been broken up. */
.asks{display:flex;flex-direction:column;gap:40px;margin-top:76px}
.ask{display:grid;grid-template-columns:76px 1fr;gap:0 26px;align-items:start}
.ask b{font-family:Archivo;font-weight:600;font-size:58px;line-height:.9;
  letter-spacing:-.04em;color:#FF7034}
.ask span{font-family:Geist;font-size:42px;line-height:1.28;
  color:rgba(255,248,243,.92)}
/* A LIST OF EIGHT IS NOT A LIST OF THREE SET LARGER. Those sizes are for a
   card carrying three questions, and eight rows at them run off the bottom
   of a 1920px frame - which nothing would say, because the card is drawn by
   a screenshot and simply loses whatever fell past the edge. */
.asks--many{gap:22px;margin-top:52px}
.asks--many .ask{grid-template-columns:62px 1fr;gap:0 20px;align-items:center}
.asks--many .ask b{font-size:40px}
.asks--many .ask span{font-size:36px;line-height:1.2}
.tr{display:grid;grid-template-columns:62px 76px 1fr 72px 88px 108px;
  align-items:center;gap:0 14px;padding:10px 18px;border-radius:14px;
  min-height:104px;font-family:Geist;font-size:36px;color:rgba(255,248,243,.86);
  font-variant-numeric:tabular-nums}
.tr--h{padding:0 18px 14px;min-height:0;font-weight:700;font-size:22px;letter-spacing:.18em;
  text-transform:uppercase;color:rgba(255,248,243,.42)}
.tr--us{background:#FF7034;color:#1a0a02;font-weight:700}
.tr--us .tc{color:rgba(26,10,2,.72)}
.tr img{width:58px;height:58px;object-fit:contain}
.tp{font-family:Archivo;font-weight:600;font-size:40px;letter-spacing:-.02em}
.tn{font-family:Archivo;font-weight:500;font-size:37px;letter-spacing:-.02em;
  line-height:1.08;font-variation-settings:'wdth' 92;overflow:hidden}
.tc{text-align:right;color:rgba(255,248,243,.6)}
.tpts{text-align:right;font-family:Archivo;font-weight:700;font-size:46px;
  letter-spacing:-.02em;color:#FFF8F3}
.tr--us .tpts{color:#1a0a02}
/* ---- The Christmas card -------------------------------------------------
   Its own layout, because the hero is the decorated crest and not a
   headline: the standard card puts a 150px crest in the corner as a mark of
   who is speaking, and here the crest IS the picture. */
.xin{position:absolute;inset:0;display:flex;flex-direction:column;
  align-items:center;padding:150px 86px 96px;text-align:center}
.tinselwrap{position:absolute;left:0;right:0;top:118px;height:380px;
  pointer-events:none}
.tinsel{width:100%;height:100%;display:block}
/* The crest and its hat share one box so the hat is positioned against the
   CREST rather than against the frame: change the crest size and the hat
   follows it, which is the whole reason it is not an absolute offset from
   the top of the card. */
.xcrest{position:relative;width:560px;margin:264px 0 0}
.xcrest img{width:100%;height:auto;display:block;
  filter:drop-shadow(0 34px 60px rgba(0,0,0,.6))}
/* SEATED ON THE SHOULDER, MEASURED OFF THE ARTWORK RATHER THAN NUDGED.
   The shield's top is a shallow dome: the apex is 1.6% down the box at the
   halfway mark and it falls to 12.7% by 87.5% across. A least-squares line
   through that right-hand shoulder slopes at 18.5 degrees, which is the
   rotation here, so the band lies ALONG the edge instead of crossing it and
   the hat reads as resting on the badge rather than pasted over it.

   THE DOME IS CONVEX, which is the whole difficulty: a straight band laid
   tangent to it gaps at both ends, and pushed down far enough to close the
   gap it swallows the shoulder. So the width, the angle and the two offsets
   were solved together against the badge's own alpha channel - the band's
   underside is read against the shield's top edge at a hundred points along
   it, and the answer keeps the overlap between 3px at the shallowest and
   19px at the deepest. Never nought, so it never floats; never 30, so the
   shield's top-right corner is still there to rest on.

   The band runs (288, -15) to (540, 64) in the crest's box, finishing past
   the shield's own edge at 490, because a hat overhangs the head it is on.

   THREE EARLIER PASSES ARE WHY THIS IS ARITHMETIC AND NOT TASTE. At 9
   degrees the band crossed the dome at a visibly wrong angle and floated
   clear of it on the left. Dropping it to close that gap put it through the
   wordmark, and a hat covering the club's own name has eaten the thing it
   IN PER CENT, NOT PIXELS, so the same hat sits correctly on a crest of
   any size: 312/560, 289/560 and -217/560. The top offset resolves against the
   containing block's height rather than its width, which is safe only
   because the crest is square - it is, at 512 by 512, and the letter card
   reuses the hat at a tenth of the size on the strength of it.

   was decorating. Seating it on the measured shoulder fixed the angle and
   sank it 30px in, which hid the corner it was supposed to be sitting on -
   correct by the measurement I had taken, and the measurement was of the
   wrong edge: the band's CENTRE line against the dome rather than its
   underside. */
.hat{position:absolute;width:55.71%;height:auto;left:51.61%;top:-38.75%;
  transform:rotate(17.5deg);
  filter:drop-shadow(0 16px 26px rgba(0,0,0,.45))}
/* TIED TO THE GARLAND, at the point the curve actually reaches. The strand
   is a quadratic from (-20, 24) to (1100, 24) pulled down to (540, 302), so
   at t = 0.14 it passes through (137, 91) inside the tinsel's own box, and
   the tie is pinned there. Hard-coding a pleasing-looking offset would come
   apart the first time the sag changed. */
.misl{position:absolute;width:224px;height:auto;left:26px;top:80px;
  transform:rotate(-7deg);transform-origin:50% 6%;
  filter:drop-shadow(0 14px 22px rgba(0,0,0,.5))}
.xeye{margin-top:44px;font-family:Geist;font-weight:700;font-size:28px;
  letter-spacing:.26em;text-transform:uppercase;color:#FF7034}
.xtitle{margin-top:26px;font-family:Archivo;font-weight:500;font-size:136px;
  line-height:.96;letter-spacing:-.04em;font-variation-settings:'wdth' 106;
  color:#FFF8F3}
.xrule{width:132px;height:5px;background:#FF7034;margin:32px auto 0}
/* THE ROOM FOR A LONGER MESSAGE CAME OUT OF THE GAPS AND THE STICKER, never
   out of the crest or the decorations. Two paragraphs at 31px run five lines
   and finish around y=1670, which is where Instagram's bottom furniture
   starts: the sticker reserve is cut from 300 to 210 because the words now
   need the room more than the blank does, and the hat, the garland and the
   badge are untouched. */
.xsub{margin-top:30px;max-width:820px;font-family:Geist;font-weight:400;
  font-size:31px;line-height:1.44;color:rgba(255,248,243,.80)}
.xsub p + p{margin-top:22px}
.xin .sticker{height:210px}
/* ---- The Christmas letter ----------------------------------------------
   Paper, laid on the club's own ground. The other cards here are the club
   speaking on a dark field; a letter wants to look like a letter, so this
   one is warm off-white with dark ink and the brand stays in the ground
   behind it, the rule, and the crest.

   #FFF8F3 is the club's own warm off-white, not a generic white, and the
   ink is near-black rather than the site's own --text, which is a token
   for a dark page and would be invisible here. */
/* IT HUGS ITS CONTENT AND SITS CENTRED. Pinned top and bottom, the paper
   was the height of the frame and the letter finished two thirds of the way
   down it, leaving 400px of blank page above the sign-off that read as text
   that had failed to load. Auto height and a centre line puts the dark
   margin at both ends instead, clear of Instagram's own furniture. */
.lt{position:absolute;left:58px;right:58px;top:50%;transform:translateY(-50%);
  background:#FFF8F3;border-radius:8px;padding:56px 62px 48px;
  display:flex;flex-direction:column;text-align:left;
  box-shadow:0 40px 90px rgba(0,0,0,.6),0 0 0 1px rgba(255,255,255,.08)}
.lt__crest{position:relative;width:118px;align-self:center}
.lt__crest img{width:100%;height:auto;display:block}
.lt__eye{align-self:center;margin-top:22px;font-family:Geist;font-weight:700;
  font-size:21px;letter-spacing:.24em;text-transform:uppercase;color:#C2521E}
.lt__h{margin-top:16px;font-family:Archivo;font-weight:500;font-size:50px;
  line-height:1.04;letter-spacing:-.03em;font-variation-settings:'wdth' 104;
  color:#14100D;text-align:center}
.lt__rule{width:108px;height:4px;background:#FF7034;margin:26px auto 0}
.lt__body{margin-top:30px;font-family:Geist;font-weight:400;font-size:25px;
  line-height:1.5;color:#2A231E}
.lt__body p + p{margin-top:17px}
/* THE TWO PLACES A LETTER IS HANDWRITTEN: the greeting and the name at the
   bottom. Snell Roundhand because it is a real script face rather than an
   oblique faked off a roman one - neither Archivo nor Geist ships an italic,
   and a synthesised slant on a grotesque reads as a rendering fault, not as
   a hand. It only has to exist on the machine that PRINTS the card, because
   what ships is a JPEG. */
.lt__merry{margin-top:30px;font-family:'Snell Roundhand','Apple Chancery',cursive;
  font-weight:700;font-style:italic;font-size:50px;line-height:1.2;
  color:#14100D;text-align:center;white-space:nowrap}
.lt__close{margin-top:16px;font-family:Geist;font-weight:400;font-size:24px;
  color:#5A4F47;text-align:center}
/* SIGNED BY THE CLUB, which is the one signature that is honest here. A
   hand reading "Stephen Epathite" would be a real person's name forged on
   words he has not seen; the club's own name in the same hand says exactly
   as much and nobody has been put behind it. */
.lt__sign{margin-top:30px;padding-top:26px;border-top:1px solid rgba(20,16,13,.14);
  display:flex;align-items:flex-end;justify-content:space-between;gap:24px}
.lt__from b{display:block;font-family:'Snell Roundhand','Apple Chancery',cursive;
  font-weight:700;font-style:italic;font-size:46px;line-height:1.05;
  letter-spacing:.01em;color:#14100D}
.lt__from i{display:block;margin-top:5px;font-family:Geist;font-style:normal;
  font-weight:400;font-size:20px;color:#6B5F56}
.lt__url{font-family:Geist;font-weight:700;font-size:19px;letter-spacing:.11em;
  text-transform:uppercase;color:#C2521E;white-space:nowrap}
/* A sprig laid over the paper's top corner, the way a card has holly on it.
   It overhangs the edge, which is what stops it reading as a picture
   printed on the page. */
.lt__sprig{position:absolute;width:188px;height:auto;left:-44px;top:-40px;
  transform:rotate(128deg);
  filter:drop-shadow(0 12px 20px rgba(0,0,0,.45))}
</style></head><body>
<div class="bg"></div><div class="grain"></div>
${c.letter ? `<div class="lt">
  ${mistletoe(false).replace('class="misl"', 'class="lt__sprig"')}
  <div class="lt__crest">
    <img src="/assets/badge/sue-angels-badge-cutout.png" alt="">
    ${santaHat()}
  </div>
  <div class="lt__eye">${c.eyebrow}</div>
  <div class="lt__h">${c.title}</div>
  <div class="lt__rule"></div>
  <div class="lt__body">${c.body.map((t) => `<p>${t}</p>`).join('')}</div>
  <div class="lt__merry">${c.merry}</div>
  ${c.close ? `<div class="lt__close">${c.close}</div>` : ''}
  <div class="lt__sign">
    <div class="lt__from"><b>Sue’s Angels FC</b><i>Playing for sepsis awareness since ${CLUB.founded}</i></div>
    <div class="lt__url">${c.foot}</div>
  </div>
</div>` : c.xmas ? `<div class="tinselwrap">${tinsel()}${mistletoe()}</div>
<div class="xin">
  <div class="xcrest">
    <img src="/assets/badge/sue-angels-badge-cutout.png" alt="">
    ${santaHat()}
  </div>
  <div class="xeye">${c.eyebrow}</div>
  <div class="xtitle">${c.title}</div>
  <div class="xrule"></div>
  <div class="xsub">${[].concat(c.sub).map((t) => `<p>${t}</p>`).join('')}</div>
  <div style="flex:1"></div>
  <div class="sticker"></div>
</div>` : `
${c.festive === 'santa' ? `${snow(c.file)}<div class="tinselwrap tinselwrap--top">${tinsel()}</div>
<div class="sleighwrap">${santaSleigh()}</div>` : ''}
${c.festive === 'lights' ? `${snow(c.file, 34)}<div class="lightswrap">${fairyLights()}</div>
<div class="pintswrap"><img src="/assets/stories/festive-strip.webp" alt="" width="1200" height="387" /></div>` : ''}
${c.festive === 'diary' ? `${snow(c.file, 34)}<div class="lightswrap">${fairyLights()}</div>
<div class="diarywrap"><img src="/assets/stories/diary.webp" alt="" width="1200" height="605" /></div>` : ''}
${c.festive === 'party' ? `${confetti(c.file)}<div class="streamerwrap">${streamers()}</div>
<div class="lightswrap">${fairyLights()}</div>` : ''}
<div class="in${c.festive === 'santa' ? ' in--festive' : ''}${c.festive === 'lights' ? ' in--lights' : ''}${c.festive === 'diary' ? ' in--lights in--diary' : ''}${c.festive === 'party' ? ' in--lights' : ''}">
  <div><img class="crest" src="/assets/badge/sue-angels-badge-orange.png" alt="">
    <div class="eyebrow">${c.eyebrow}</div></div>
  <div class="mid${(c.asks || []).length ? ' mid--list' : ''}${c.chart ? ' mid--chart' : ''}">
    ${c.table ? `
      <div class="tbl">
        <div class="tr tr--h"><span>Pos</span><span></span><span>Club</span>
          <span class="tc">P</span><span class="tc">GD</span><span class="tpts">Pts</span></div>
        ${c.table.map((r) => `<div class="tr${r.us ? ' tr--us' : ''}">
          <span class="tp">${r.pos}</span>
          ${r.badge ? `<img src="/${r.badge}" alt="">` : '<span></span>'}
          <span class="tn">${r.club}</span>
          <span class="tc">${r.p}</span>
          <span class="tc">${r.gd > 0 ? '+' : ''}${r.gd}</span>
          <span class="tpts">${r.pts}</span>
        </div>`).join('')}
      </div>
      ${c.sub ? `<div class="venue">${c.sub}</div>` : ''}`
    : c.vs ? `
      <div class="score">
        <div class="side"><img class="badge" src="/${c.homeBadge}" alt=""><div class="club">${c.home}</div></div>
        <div class="nums nums--v">v</div>
        <div class="side"><img class="badge" src="/${c.awayBadge}" alt=""><div class="club">${c.away}</div></div>
      </div>
      <div class="scorers">
        ${c.inside.length ? `<div class="sc"><i>Inside the issue</i>${c.inside.join('<br>')}</div>` : ''}
      </div>
      ${c.sub ? `<div class="venue">${c.sub}</div>` : ''}`
    : c.hs == null ? `<div class="title">${c.title}</div><div class="rule"></div>${c.series ? `<div class="series">${c.series}</div>` : ''}${(c.asks || []).length ? `<div class="asks${c.asks.length > 5 ? ' asks--many' : ''}">${c.asks.map((q, i) => `<div class="ask"><b>${i + 1}</b><span>${q}</span></div>`).join('')}</div>` : ''}${c.chart ? c.chart : (c.figs || []).length ? `<div class="figs">${c.figs.map((f) => `<div class="fig"><b>${f.v}</b><i>${f.k}</i></div>`).join('')}</div>` : ''}${c.asks && c.sub ? `<div class="venue">${c.sub}</div>` : ''}` : `
      <div class="score">
        <div class="side"><img class="badge" src="/${c.homeBadge}" alt=""><div class="club">${c.home}</div></div>
        <div class="nums">${c.hs}&ndash;${c.as}</div>
        <div class="side"><img class="badge" src="/${c.awayBadge}" alt=""><div class="club">${c.away}</div></div>
      </div>
      <div class="scorers">
        ${c.ours.length ? `<div class="sc"><i>Our scorers</i>${c.ours.join(' &middot; ')}</div>` : ''}
        ${c.theirs.length ? `<div class="sc sc--them"><i>Theirs</i>${c.theirs.join(' &middot; ')}</div>` : ''}
      </div>
      ${c.sub ? `<div class="venue">${c.sub}</div>` : ''}`}
  </div>
  <div class="foot"><div class="date">${c.date}</div><div class="sticker"></div></div>
</div>`}</body></html>`;

const PORT = 4399;
const TYPES = { '.png': 'image/png', '.woff2': 'font/woff2', '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(PORT, r));

let made = 0;
for (const key of wanted) {
  const c = cardFor(key);
  if (!c) { console.error(`  no article or match called ${key}`); continue; }
  const tmpFile = `s-${c.file.replace(/\.jpg$/, '')}.html`;
  fs.writeFileSync(path.join(TMP, tmpFile), page(c));
  const out = path.join(outDir, c.file);
  fs.rmSync(out, { force: true });
  const child = spawn(CHROME, [
    '--headless', '--disable-gpu', '--hide-scrollbars',
    `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--virtual-time-budget=6000',
    '--window-size=1080,1920', `--screenshot=${out}`,
    `http://localhost:${PORT}/.stories-tmp/${tmpFile}`,
  ], { stdio: 'ignore' });
  for (let i = 0; i < 80 && !fs.existsSync(out); i += 1) await new Promise((r) => setTimeout(r, 250));
  if (fs.existsSync(out)) await new Promise((r) => setTimeout(r, 300));
  child.kill();
  if (fs.existsSync(out)) { made += 1; console.log(`  ${c.file}`); }
  else console.error(`  could not draw ${c.file}`);
}
server.close();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\ndrew ${made} of ${wanted.length} into ${outDir}`);
