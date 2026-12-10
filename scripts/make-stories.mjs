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
  return {
    file: `${a.slug}.jpg`,
    eyebrow: a.category === 'Interview' || /Interview/i.test(a.cat || '') ? 'Interview' : 'Club news',
    title: esc(a.title),
    figs: figs.slice(0, 3),
    foot: `suesangelsfc.co.uk/news/${a.slug}.html`,
    date: esc(a.date || ''),
  };
}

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
.mid{flex:1;display:flex;flex-direction:column;justify-content:center}
/* A CARD WITH A LIST UNDER ITS HEADLINE RUNS TOP TO BOTTOM, not centred.
   Centring works while the middle is shorter than the space; a headline of
   four lines over five list rows fills it, the slack goes to nought, and the
   headline ends up touching the eyebrow above it. */
.mid--list{justify-content:flex-start;padding-top:64px}
.mid--list .title{font-size:88px}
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
</style></head><body>
<div class="bg"></div><div class="grain"></div>
<div class="in">
  <div><img class="crest" src="/assets/badge/sue-angels-badge-orange.png" alt="">
    <div class="eyebrow">${c.eyebrow}</div></div>
  <div class="mid${(c.asks || []).length ? ' mid--list' : ''}">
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
    : c.hs == null ? `<div class="title">${c.title}</div><div class="rule"></div>${(c.asks || []).length ? `<div class="asks${c.asks.length > 5 ? ' asks--many' : ''}">${c.asks.map((q, i) => `<div class="ask"><b>${i + 1}</b><span>${q}</span></div>`).join('')}</div>` : ''}${(c.figs || []).length ? `<div class="figs">${c.figs.map((f) => `<div class="fig"><b>${f.v}</b><i>${f.k}</i></div>`).join('')}</div>` : ''}${c.asks && c.sub ? `<div class="venue">${c.sub}</div>` : ''}` : `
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
  <div><div class="date">${c.date}</div><div class="sticker"></div></div>
</div></body></html>`;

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
