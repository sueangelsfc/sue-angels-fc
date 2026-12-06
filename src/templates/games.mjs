/* ==========================================================================
   FIVE GAMES

   `/games.html`. The pools are counted in `src/lib/games-bank.mjs`; this file
   is the page they are played on, and it follows the quiz's three structural
   decisions exactly, because they were right there and are right here:

   - THE WHOLE POOL SHIPS AS MARKUP, answers included. `sa.js` has 92 bytes
     left of its 24KB ceiling, so this cannot ride in the bundle every visitor
     downloads; the page carries its own script, linked by this page alone,
     the way `quiz.js` and `search.js` are.
   - SO THE SCRIPT HAS NOTHING TO FETCH. It reads the lists already on the
     screen, which is also what makes the static page a real page: every
     question with its answer behind a `<details>`, readable in its own right.
   - AND THE STATIC LIST IS HIDDEN BY THE SCRIPT, never by `html.js`. That
     class says a browser runs JavaScript; it does not say THIS file arrived,
     parsed and built five working games. A 404, a parse error or a throw
     leaves the lot.

   WHERE IT DIVERGES FROM THE QUIZ, AND WHY. The quiz marks nothing until the
   end, at the club's request, because being told the answer to question four
   spoils question four. That reasoning does not reach here and copying it
   would break three of the five games outright: higher or lower with the
   result withheld is two names and no game, "how close can you get" is a
   mechanic made entirely of the feedback, and guess the player scores by how
   few clues it took, which the reader has to see to play the next round
   differently. Every game here answers immediately and says so on the way
   in, so nobody arrives expecting the quiz's manners.

   NOTHING IS KEPT. No sign-in, no score stored, no leaderboard. A stored
   result needs a table in the database and only an admin session can create
   one, so a board here would be a promise the site cannot keep.
   ========================================================================== */

import { esc, attr } from '../lib/html.mjs';
import { CLUB } from '../lib/club.mjs';
import { siteFooter, sitePreMain, siteHeader, oppBadge } from './home.mjs';
import { sourceNote } from '../lib/blocks.mjs';
import { gamesBank } from '../lib/games-bank.mjs';

/* How many rounds one run of each game is. Higher or lower has none: it runs
   until the reader is wrong, which is the only shape that game has. */
export const ROUNDS = { score: 8, close: 6, who: 5, lie: 5 };

const rail = (n, label) => `<div class="xrail" aria-hidden="true">
    <span class="xrail__n">${esc(String(n).padStart(2, '0'))}</span>
    <span class="xrail__r">${esc(label)}</span>
  </div>`;

/* Four options, rotated by the item's position so the answer is not always
   first in the readable list. Deterministic, because the output of this site
   is committed and a shuffle here would rewrite the page on every build. The
   browser shuffles again on top, per visit. */
const rotate = (opts, i) => {
  const n = opts.length;
  return opts.slice(i % n).concat(opts.slice(0, i % n));
};

const KEYS = 'ABCD';
const optBtn = (i) => `<button class="gm-opt" type="button" data-gm-opt="${i}">
              <span class="gm-opt__k" aria-hidden="true">${KEYS[i]}</span>
              <span class="gm-opt__t" data-gm-opt-t></span>
              <span class="gm-opt__m" aria-hidden="true"></span>
            </button>`;

/* The shell every game's live card shares: a round counter, a slot for the
   question, a slot for the verdict and a Next button. Written once because
   five copies of it is five chances for one to lose its `aria-live`. */
const shell = (id, body, { of = 0 } = {}) => `<div class="gm__live" data-gm-live hidden>
        <div class="gm-card" data-gm-screen="start">
          <p class="gm-card__k">Ready when you are</p>
          <h3 class="gm-card__h" data-gm-startline>&nbsp;</h3>
          <p class="gm-card__p" data-gm-startnote>&nbsp;</p>
          <button class="gm-btn gm-btn--go" type="button" data-gm-begin>Start</button>
        </div>
        <div class="gm-card gm-play" data-gm-screen="play" hidden>
          <div class="gm-play__top">
            <p class="gm-play__n" data-gm-count></p>
            <p class="gm-play__tag" data-gm-tag></p>
          </div>
          <h3 class="gm-play__q" id="${id}-q" tabindex="-1" data-gm-q></h3>
          ${body}
          <p class="gm-play__said" data-gm-said role="status" aria-live="polite"></p>
          <div class="gm-play__foot">
            <button class="gm-btn gm-btn--go" type="button" data-gm-next hidden>Next</button>
            <a class="gm-play__ev" data-gm-ev hidden href="#">See it on the site</a>
          </div>
        </div>
        <div class="gm-card gm-end" data-gm-screen="end" hidden>
          <p class="gm-card__k">That is the run</p>
          <h3 class="gm-card__h" data-gm-final>&nbsp;</h3>
          <p class="gm-card__p" data-gm-band role="status" aria-live="polite"></p>
          <button class="gm-btn gm-btn--go" type="button" data-gm-again>Play again</button>
        </div>
      </div>`;

const sec = (n, key, title, id, lede, inner) => `<section class="sec gm" id="${id}"
      aria-labelledby="${id}-h" data-gm="${key}"${n ? '' : ''}>
      <div class="wrap wrap--narrow">
        ${rail(n, title)}
        <h2 class="h2" id="${id}-h">${title}<span class="volt">.</span></h2>
        <p class="gm__lede">${lede}</p>
        ${inner}
      </div>
    </section>`;

export function games(d) {
  const b = gamesBank(d);

  /* ---- 01 THE INVITATION ---------------------------------------------- */
  const menu = [
    ['Higher or lower', '#higher-or-lower'],
    ['Guess the score', '#guess-the-score'],
    ['How close can you get', '#how-close'],
    ['Guess the player', '#guess-the-player'],
    ['Two truths and a lie', '#two-truths'],
  ];
  const hero = `<section class="sec gm-hero" aria-labelledby="gm-h">
      <div class="wrap">
        <p class="eyebrow"><i class="eyebrow__dash" aria-hidden="true"></i>Games</p>
        <h1 class="gm-hero__title" id="gm-h">Five games, and the club's own
          <span class="volt">record behind every one.</span></h1>
        <p class="gm-hero__lede">Not a figure here was typed in, and neither was a single wrong
          answer: every question is counted out of ${esc(CLUB.name)}'s matches, and so is everything
          beside it. These mark you as you go. Nothing is signed in to and no score is kept.</p>
        <nav class="gm-menu" aria-label="The games">
          ${menu.map(([t, h]) => `<a class="gm-menu__a" href="${h}">${esc(t)}</a>`).join('\n          ')}
        </nav>
        <p class="gm-hero__also">Looking for the quiz? <a href="/quiz.html">Club trivia</a> is fifteen
          questions about this season, with every answer at the end.</p>
        ${sourceNote(['fulltime', 'surreyfa'])}
      </div>
    </section>`;

  /* ---- 02 HIGHER OR LOWER ---------------------------------------------
     THE FALLBACK IS THE DATA, which is the trick that makes this game cost
     almost nothing. The no-script page it needs is a table of every man and
     his figures, and that table is also everything the script needs to draw
     a pair: it reads the rows that are already on the screen rather than
     being handed a second copy of them in a script tag. One source, so the
     table and the game can never disagree about a figure. */
  /* The column carries the metric's own phrasing, because the script asks
     the question out of this header rather than out of a second list it
     would have to be handed: "Who has more Player of the Match awards?" is
     not reconstructible from a column heading reading Awards. */
  const hiloHead = b.hilo.metrics.map((m) => `<th scope="col" data-gm-metric data-q="${attr(m.q)}"
                data-unit="${attr(m.unit)}" data-one="${attr(m.one)}">${esc(m.unit[0].toUpperCase() + m.unit.slice(1))}</th>`).join('');
  const hiloRows = b.hilo.rows.map((r) => `<tr data-gm-row data-n="${attr(r.n)}" data-s="${attr(r.s)}"
              data-v="${attr(r.v.join(','))}">
              <th scope="row">${r.s ? `<a href="/players/${attr(r.s)}.html">${esc(r.n)}</a>` : esc(r.n)}</th>
              ${r.v.map((x) => `<td>${esc(String(x))}</td>`).join('')}
            </tr>`).join('\n            ');

  const hilo = sec(2, 'hilo', 'Higher or lower', 'higher-or-lower',
    `Two players, one figure, and no wrong options to invent: this one never runs out. A level pair
     is never offered, because a question with two right answers is not a question.`,
    `${shell('hilo', `<div class="gm-vs" data-gm-vs>
            ${[0, 1].map((i) => `<button class="gm-vs__p" type="button" data-gm-pick="${i}">
              <span class="gm-vs__n" data-gm-pick-n></span>
              <span class="gm-vs__v" data-gm-pick-v aria-hidden="true"></span>
            </button>`).join('\n            ')}
            <span class="gm-vs__or" aria-hidden="true">or</span>
          </div>`)}
        <div class="gm__static" data-gm-static>
          <h3 class="gm__sh">Every player, and every figure</h3>
          <div class="gm-scroll">
            <table class="gm-tbl">
              <caption class="sr-only">Career figures for every player who has started a competitive
                match for ${esc(CLUB.name)}</caption>
              <thead><tr><th scope="col">Player</th>${hiloHead}</tr></thead>
              <tbody>
            ${hiloRows}
              </tbody>
            </table>
          </div>
        </div>`);

  /* ---- 03 GUESS THE SCORE ---------------------------------------------
     The crest ships ONCE, in the readable list, and the script clones it into
     the card. Shipping it twice would be twenty duplicate images on a page
     that already carries twenty. */
  const scoreItems = b.score.map((m, i) => {
    const o = rotate([m.a, ...m.w], i);
    return `<li class="gm-q" data-gm-item data-a="${o.indexOf(m.a)}"
              data-opp="${attr(m.opp)}" data-ha="${attr(m.ha)}" data-date="${attr(m.date)}"
              data-comp="${attr(m.comp)}" data-href="${attr(m.href)}">
              <p class="gm-q__badge">${oppBadge(m.opp, d.badges, 44, 44, 'gm-q__b')}</p>
              <h4 class="gm-q__h">${esc(m.ha)} to ${esc(m.opp)}<span class="gm-q__sub">${esc(m.date)}${m.comp ? ` · ${esc(m.comp)}` : ''}</span></h4>
              <ul class="gm-q__o" role="list">
                ${o.map((x) => `<li data-gm-o>${esc(x)}</li>`).join('\n                ')}
              </ul>
              <details class="gm-q__d"><summary>Show the answer</summary>
                <p class="gm-q__a"><b>${esc(m.a)}.</b> The club's score first.</p>
                <a class="gm-q__p" href="${attr(m.href)}">See the match</a>
              </details>
            </li>`;
  }).join('\n          ');

  const score = sec(3, 'score', 'Guess the score', 'guess-the-score',
    `A match, and four scorelines. The three wrong ones are other real afternoons from the archive,
     so you are choosing between four things that actually happened. The club's score first.`,
    `${shell('score', `<div class="gm-match" data-gm-match>
            <div class="gm-match__b" data-gm-badge></div>
            <p class="gm-match__m" data-gm-meta></p>
          </div>
          <div class="gm-opts" role="group" aria-labelledby="score-q" data-gm-opts>
            ${[0, 1, 2, 3].map(optBtn).join('\n            ')}
          </div>`)}
        <div class="gm__static" data-gm-static>
          <h3 class="gm__sh">Every match, and every answer</h3>
          <ol class="gm-list" role="list">
          ${scoreItems}
          </ol>
        </div>`);

  /* ---- 04 HOW CLOSE CAN YOU GET ---------------------------------------- */
  const closeItems = b.close.map((q) => `<li class="gm-q" data-gm-item data-a="${attr(q.a)}"
              data-max="${attr(q.max)}" data-unit="${attr(q.unit)}" data-why="${attr(q.why)}"${q.href ? ` data-href="${attr(q.href)}"` : ''}>
              <h4 class="gm-q__h">${esc(q.q)}</h4>
              <details class="gm-q__d"><summary>Show the answer</summary>
                <p class="gm-q__a"><b>${esc(String(q.a))} ${esc(q.unit)}.</b> ${esc(q.why)}</p>
                ${q.href ? `<a class="gm-q__p" href="${attr(q.href)}">See it on the site</a>` : ''}
              </details>
            </li>`).join('\n          ');

  const close = sec(4, 'close', 'How close can you get', 'how-close',
    `A slider instead of four options, so there is nothing to rule out. Being near counts: within
     a tenth of the scale is a hit. The top of the slider is the record's own ceiling for that kind
     of figure, never a multiple of the answer, so the middle of the track tells you nothing.`,
    `${shell('close', `<div class="gm-slide">
            <output class="gm-slide__v" data-gm-out for="gm-range">0</output>
            <input class="gm-slide__i" type="range" id="gm-range" data-gm-range
              min="0" max="100" step="1" value="0" />
            <p class="gm-slide__ends" aria-hidden="true"><span>0</span><span data-gm-top>100</span></p>
            <button class="gm-btn gm-btn--go" type="button" data-gm-lock>Lock it in</button>
          </div>`)}
        <div class="gm__static" data-gm-static>
          <h3 class="gm__sh">Every question, and every answer</h3>
          <ol class="gm-list" role="list">
          ${closeItems}
          </ol>
        </div>`);

  /* ---- 05 GUESS THE PLAYER ---------------------------------------------
     THE CLUES ARE FIGURES AND THE ANSWERS ARE MEN, which is what keeps a clue
     from giving itself away, and it is also why the clue list and the option
     list are different elements rather than one block: this site's check for
     a leaked squad number pairs a figure at the end of a line with the name
     that opens the next one. */
  const whoItems = b.who.map((p, i) => {
    const o = rotate([p.a, ...p.w], i);
    return `<li class="gm-q" data-gm-item data-a="${o.indexOf(p.a)}"${p.href ? ` data-href="${attr(p.href)}"` : ''}>
              <h4 class="gm-q__h">Who is it?</h4>
              <ol class="gm-clues" role="list">
                ${p.clues.map((c) => `<li data-gm-clue>${esc(c)}</li>`).join('\n                ')}
              </ol>
              <ul class="gm-q__o" role="list">
                ${o.map((x) => `<li data-gm-o>${esc(x)}</li>`).join('\n                ')}
              </ul>
              <details class="gm-q__d"><summary>Show the answer</summary>
                <p class="gm-q__a"><b>${esc(p.a)}.</b></p>
                ${p.href ? `<a class="gm-q__p" href="${attr(p.href)}">See his profile</a>` : ''}
              </details>
            </li>`;
  }).join('\n          ');

  const who = sec(5, 'who', 'Guess the player', 'guess-the-player',
    `The record read backwards: the figures are the question and the man is the answer. Clues come
     one at a time, and the fewer you need the better you have done. The other three names are the
     men nearest him on starts, so no clue is wasted.`,
    `${shell('who', `<ol class="gm-clues gm-clues--live" data-gm-clues role="list"></ol>
          <button class="gm-btn gm-btn--alt" type="button" data-gm-clue-more>Another clue</button>
          <div class="gm-opts" role="group" aria-labelledby="who-q" data-gm-opts>
            ${[0, 1, 2, 3].map(optBtn).join('\n            ')}
          </div>`)}
        <div class="gm__static" data-gm-static>
          <h3 class="gm__sh">Every round, and every answer</h3>
          <ol class="gm-list" role="list">
          ${whoItems}
          </ol>
        </div>`);

  /* ---- 06 TWO TRUTHS AND A LIE ----------------------------------------- */
  const lieItems = b.lie.map((r) => `<li class="gm-q" data-gm-item data-tag="${attr(r.tag)}">
              <h4 class="gm-q__h">${esc(r.tag)}<span class="gm-q__sub">Which one is false?</span></h4>
              <ul class="gm-q__o" role="list">
                ${r.s.map((s) => `<li data-gm-o data-ok="${s.ok}" data-why="${attr(s.why)}">${esc(s.t)}</li>`).join('\n                ')}
              </ul>
              <details class="gm-q__d"><summary>Show the answer</summary>
                <p class="gm-q__a"><b>${esc(r.s.find((s) => !s.ok).t)}</b> ${esc(r.s.find((s) => !s.ok).why)}</p>
              </details>
            </li>`).join('\n          ');

  const lie = sec(6, 'lie', 'Two truths and a lie', 'two-truths',
    `Three statements, one of them false. It is the only made-up number on this page, and it is made
     by moving a real one rather than invented, so the answer screen can always tell you what the
     figure actually is.`,
    `${shell('lie', `<div class="gm-opts gm-opts--three" role="group" aria-labelledby="lie-q" data-gm-opts>
            ${[0, 1, 2].map(optBtn).join('\n            ')}
          </div>`)}
        <div class="gm__static" data-gm-static>
          <h3 class="gm__sh">Every round, and every answer</h3>
          <ol class="gm-list" role="list">
          ${lieItems}
          </ol>
        </div>`);

  const counts = {
    hilo: b.hilo.rows.length, score: b.score.length, close: b.close.length,
    who: b.who.length, lie: b.lie.length,
  };

  return {
    body: siteHeader('/games.html') + hero + hilo + score + close + who + lie,
    preMain: sitePreMain(),
    footerHtml: siteFooter(),
    shell: 'home',
    css: 'home.css',
    bodyClass: 'is-home is-sub is-games',
    counts,
    rounds: ROUNDS,
    schema: [{
      '@type': 'Game',
      name: `Five games · ${CLUB.name}`,
      about: { '@type': 'SportsTeam', name: CLUB.name },
      /* The questions are not in the structured data, for the reason the
         quiz's are not: a node carrying the answers is a page handing a
         search engine the answers to its own games. */
      description: `Five games built from ${CLUB.name}'s own match record.`,
    }],
  };
}
