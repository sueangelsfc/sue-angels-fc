/* ==========================================================================
   THE QUIZ

   Fifteen questions about this season, picked from a pool the build counts
   out of the club's own record (`src/lib/quiz-bank.mjs`), answered one at a
   time, with every answer at the end and not one of them before it.

   NOTHING IS MARKED WHILE THE QUIZ IS RUNNING, at the club's request, and
   that is a decision with consequences in three places rather than one.

   - The play screen carries no verdict line and no running score, because
     either one is the answer to the question just asked. Taking the feedback
     out and leaving a tally reading "4 right" would tell a reader exactly
     what they had done on the question they just left.
   - So a pick is CHANGEABLE until Next is pressed. Committing instantly is
     only defensible when the reader is told something in exchange; with
     nothing said, a mis-tap would be final for no reason at all. The options
     stay enabled, the chosen one is `aria-pressed`, and there is nothing to
     spoil by allowing a second thought.
   - And the end screen reviews EVERY question, not the misses. A results
     screen listing four rows after a fifteen-question quiz has withheld
     eleven answers from somebody who has just earned them.

   THE WHOLE POOL SHIPS AS MARKUP, answers included, and that is the decision
   everything else follows from.

   - `sa.js` has 92 bytes left of its 24KB ceiling, so this cannot go in the
     bundle every visitor downloads. The page carries its own script
     (`quiz.js`), linked by this page alone, the way `search.js` is and
     `control.css` is.
   - Because the questions ship as markup, the script has nothing to fetch and
     nothing to parse. It reads the list that is already on the screen.
   - So the no-JavaScript fallback is not a fallback: it is every question
     with its answer behind a `<details>`, which is a readable thing in its
     own right. This project's rule is that content revealed by script is
     content a script failure blanks; here a failure leaves the lot.

   THE STATIC LIST IS HIDDEN BY THE SCRIPT, NOT BY `html.js`. `html.js` says a
   browser runs JavaScript; it does not say THIS file loaded, parsed and
   built a working quiz. So the player is hidden and the list is visible until
   `quiz.js` sets `data-qz-live` on the section, and a 404 on the script, a
   parse error or a throw all leave a complete page rather than an empty one.

   THE PLAYER'S SHELL SHIPS EMPTY AND COMPLETE. Every element the quiz needs
   is in the markup - the progress strip, the question slot, four option
   buttons, the feedback line, the end screen - and the script fills them in.
   Building that shell in JavaScript instead would put the page's whole
   structure in a file the suite can only grep, and it is the structure the
   accessibility checks are about.
   ========================================================================== */

import { esc, attr } from '../lib/html.mjs';
import { CLUB } from '../lib/club.mjs';
import { siteFooter, sitePreMain, siteHeader } from './home.mjs';
import { sourceNote } from '../lib/blocks.mjs';
import { quizBank, quizSeason } from '../lib/quiz-bank.mjs';

/* How many are asked in one run. The pool is bigger, so no two runs are the
   same list and the quiz is worth playing twice - which is also why the pick
   happens in the browser rather than here: a build-time pick would be the
   same fifteen for everybody until somebody deployed. */
export const ASK = 15;

const rail = (n, label) => `<div class="xrail" aria-hidden="true">
    <span class="xrail__n">${esc(String(n).padStart(2, '0'))}</span>
    <span class="xrail__r">${esc(label)}</span>
  </div>`;

export function quiz(d) {
  const season = quizSeason(d);
  const bank = quizBank(d, season);
  /* A page offering a fifteen-question quiz over a pool of nine would be a
     heading that lies, so the run is capped at what the record can actually
     ask. It has never been short; the guard is for a brand-new club, whose
     empty dataset the build renders on purpose. */
  const ask = Math.min(ASK, bank.length);

  /* ---- 01 THE INVITATION ----------------------------------------------
     THE SECTION IS CALLED CLUB TRIVIA and the page is still /quiz.html. The
     club named it after the page was live, indexed and sent to IndexNow, so
     moving the address would buy a permanent redirect and nothing a reader
     can see. The name lives in `NAV`, the footer and the build's catalogue
     entry; this eyebrow and the rail say it too, because a reader who
     clicked Club trivia and landed on a page that never uses the words has
     no way of knowing they arrived. */
  const hero = `<section class="sec qz-hero" aria-labelledby="qz-h">
      <div class="wrap">
        <p class="eyebrow"><i class="eyebrow__dash" aria-hidden="true"></i>
          Club trivia · ${esc(season)}</p>
        <h1 class="qz-hero__title" id="qz-h">How well do you know
          <span class="volt">this season?</span></h1>
        <p class="qz-hero__lede">Every question here is counted from the club's own record, and so is
          every wrong answer beside it. ${esc(String(ask))} questions, a different ${esc(String(ask))} each
          time, and every answer at the end.</p>
        ${sourceNote(['fulltime', 'surreyfa'])}
      </div>
    </section>`;

  /* ---- 02 THE PLAYER --------------------------------------------------
     Hidden until the script has built a working quiz, and `hidden` is the
     attribute rather than a class, with the stylesheet carrying the override:
     `[hidden]` is a user-agent rule and any class declaring a display beats
     it, which is a bug this site has already shipped twice. */
  const seg = Array.from({ length: ask },
    (_, i) => `<span class="qz-prog__s" data-qz-seg="${i}"></span>`).join('');

  /* LETTERS, NOT NUMBERS, AND THAT IS NOT A PREFERENCE. Nine of the questions
     have a number for an answer, so a key chip reading 1 beside an option
     reading 2 asks the reader to work out which of two digits is the answer,
     and several of these sit in exactly that range (0, 4, 6, 7, 11, 12). A
     letter cannot be mistaken for a count. The keyboard takes both A to D and
     1 to 4, because somebody who has played a quiz before will reach for the
     digits whatever the chip says. */
  const KEYS = 'ABCD';
  const opt = (i) => `<button class="qz-opt" type="button" data-qz-opt="${i}">
            ${/* The key hint is a picture of a shortcut, so it is hidden from a
                 screen reader: a voice-control user activates a control by
                 saying what they can see, and "A Ade Owolana" is not what the
                 button is called. */''}
            <span class="qz-opt__k" aria-hidden="true">${KEYS[i]}</span>
            <span class="qz-opt__t" data-qz-opt-t></span>
            <span class="qz-opt__m" aria-hidden="true"></span>
          </button>`;

  const player = `<div class="qz__live" data-qz-player hidden>
        ${/* THE START SCREEN. Two lengths, because "the full test" is a
             different offer from a quick go and a reader deciding between
             them is a reader who has decided to play. */''}
        <div class="qz-card qz-start" data-qz-screen="start">
          <p class="qz-start__k">Ready when you are</p>
          <h3 class="qz-card__h">${esc(String(ask))} questions<span class="volt">.</span></h3>
          <p class="qz-start__p">No sign-in and nothing recorded. You will not be told how you are
            doing as you go: the answers all come at the end, each with the record that proves it.</p>
          <div class="qz-start__btns">
            <button class="qz-btn qz-btn--go" type="button" data-qz-begin="${ask}">Start the quiz</button>
            <button class="qz-btn qz-btn--alt" type="button" data-qz-begin="5">Just five</button>
          </div>
        </div>

        ${/* THE QUESTION. One card, refilled - not fifteen cards toggled -
             because the animation that makes a new question feel like a new
             question is on the card itself. */''}
        <div class="qz-card qz-play" data-qz-screen="play" hidden>
          <div class="qz-prog" aria-hidden="true">${seg}</div>
          <div class="qz-play__top">
            <p class="qz-play__n"><b data-qz-at>1</b> of <span data-qz-of>${esc(String(ask))}</span></p>
            <p class="qz-play__tag" data-qz-tag></p>
            ${/* NO RUNNING SCORE. It sat here reading "4 right", which is the
                 answer to the question the reader has just left - so taking
                 the verdict away and leaving the tally would have moved the
                 marking rather than removed it. A reader who wants to know
                 where they are has the progress strip, which says how many
                 are answered and nothing about how. */''}
          </div>
          <h3 class="qz-play__q" id="qz-q" tabindex="-1" data-qz-q></h3>
          <div class="qz-opts" role="group" aria-labelledby="qz-q" data-qz-opts>
            ${[0, 1, 2, 3].map(opt).join('\n          ')}
          </div>
          ${/* THE ONE THING SAID OUT LOUD, and it is about the reader's own
               press rather than about the answer. `aria-pressed` on the
               chosen button is the fact; this is the same fact in a sentence,
               because a change of state on one of four buttons inside a group
               is not reliably announced and a reader who cannot see the fill
               would otherwise have no confirmation that the press landed. */''}
          <p class="qz-play__said" data-qz-said role="status" aria-live="polite"></p>
          <div class="qz-play__foot">
            <button class="qz-btn qz-btn--go" type="button" data-qz-next hidden>Next question</button>
            ${/* BOTH WORDINGS SHIP AND THE STYLESHEET PICKS ONE, because CSS
                 cannot rewrite text. The second is the one that is true once
                 something is picked: the letters still work - a pick can be
                 changed - but the thing to do next is move on, and the hook
                 is the Next button's own `[hidden]`, which is the only
                 element on the screen that knows. */''}
            <p class="qz-play__hint">
              <span class="qz-play__hint--a">Press <kbd>A</kbd> to <kbd>D</kbd> to answer</span>
              <span class="qz-play__hint--b">Press <kbd>Enter</kbd> to carry on,
                <kbd>A</kbd> to <kbd>D</kbd> to change it</span>
            </p>
          </div>
        </div>

        ${/* THE RESULT. The ring is drawn by the script from the score, and
             the figure beside it is the same number in words a reader can
             copy - a dial on its own is a picture of a result. */''}
        <div class="qz-card qz-end" data-qz-screen="end" hidden>
          <div class="qz-end__top">
            <div class="qz-ring" aria-hidden="true">
              <svg viewBox="0 0 120 120" role="presentation" focusable="false">
                <circle class="qz-ring__t" cx="60" cy="60" r="52"></circle>
                <circle class="qz-ring__v" cx="60" cy="60" r="52" data-qz-ring></circle>
              </svg>
              <p class="qz-ring__n"><span data-qz-final>0</span></p>
            </div>
            <div class="qz-end__says">
              <p class="qz-end__k">Your score</p>
              <h3 class="qz-card__h" data-qz-band>&nbsp;</h3>
              <p class="qz-end__p" data-qz-sum role="status" aria-live="polite"></p>
            </div>
          </div>
          ${/* EVERY QUESTION, NOT THE MISSES. This was "The ones that got
               away" and listed only what the reader got wrong, which was the
               right shape when each question had been marked on screen a
               moment earlier. With nothing said during the run it is the only
               place any answer is given at all, so a fifteen-question quiz
               that printed four rows would be withholding eleven answers
               from somebody who has just earned them. */''}
          <div class="qz-end__review" data-qz-review hidden>
            <h4 class="qz-end__mh">Every question, and the answer</h4>
            <ol class="qz-rev" role="list" data-qz-review-list></ol>
          </div>
          <div class="qz-end__btns">
            <button class="qz-btn qz-btn--go" type="button" data-qz-again>Play again</button>
            <button class="qz-btn qz-btn--alt" type="button" data-qz-share>Copy my score</button>
          </div>
          <p class="qz-end__note" data-qz-copied role="status" aria-live="polite"></p>
        </div>
      </div>`;

  /* ---- 03 EVERY QUESTION, AND EVERY ANSWER ----------------------------
     The data the script reads AND the page a reader without it gets. The
     answer index is on the element because the correct option is always
     written first here and the browser shuffles: a reader who views source
     can see the answers, which is true of the programme's quiz as well and
     is the price of the page working with no script at all. */
  const item = (q, i) => {
    /* THE ANSWER IS NOT ALWAYS FIRST, and the rotation is the page's rather
       than the bank's. The bank writes the answer at index 0 because that is
       the one place it can be found without a convention; shipped unrotated,
       every question in the readable list led with its own answer, so the
       no-script page told a reader the rule in four questions flat and the
       printed list was useless as a quiz.

       Rotated by position, so it is deterministic: the output of this site is
       committed, and a shuffle here would rewrite quiz.html on every build
       and show as a diff on a day nobody touched it - the trap `DTSTAMP` in
       the calendar feed already fell into. The browser shuffles again on top
       of this, per visit, which is where the real unpredictability is.

       A NUMERIC QUESTION IS SORTED RATHER THAN ROTATED, which is the same
       thing the browser does with it and lands the answer wherever its own
       value falls. Leaving those in bank order was the rotation only half
       done: nine of the twenty-four still opened with their answer, the
       readable list disagreed with the quiz about the order of the very same
       four numbers, and rotating them instead would scramble a deliberate
       scale - the fault the sorting exists to prevent. */
    const o = q.num
      ? q.o.slice().sort((x, y) => Number(x) - Number(y))
      : q.o.slice(i % 4).concat(q.o.slice(0, i % 4));
    const at = o.indexOf(q.o[0]);
    return `<li class="qz-q" data-qz-item
          data-a="${at}"
          data-tag="${attr(q.tag)}"${q.num ? ' data-num="1"' : ''}${q.href ? ` data-href="${attr(q.href)}"` : ''}
          data-why="${attr(q.why)}">
          <h3 class="qz-q__h" id="qz-s-${i}">${esc(q.q)}</h3>
          <ul class="qz-q__o" role="list">
            ${o.map((x) => `<li data-qz-o>${esc(x)}</li>`).join('\n            ')}
          </ul>
          <details class="qz-q__d">
            <summary>Show the answer</summary>
            ${/* The answer, then the evidence, with a stop between them. The
                 two used to run together because every `why` in the bank
                 opened by restating the answer, which printed "League Ten
                 League Ten, 25/26" here and in the quiz's own result screen.
                 The bank states the evidence alone now and the full stop is
                 this renderer's. */''}
            <p class="qz-q__a"><b>${esc(q.o[0])}.</b>${q.why ? ` ${esc(q.why)}` : ''}</p>
            ${q.href ? `<a class="qz-q__p" href="${attr(q.href)}">See it on the site</a>` : ''}
          </details>
        </li>`;
  };

  const list = `<section class="sec qz" aria-labelledby="qz-lh" data-qz>
      <div class="wrap wrap--narrow">
        ${rail(2, 'Club trivia')}
        ${/* Two headings, one shown. The second is the true one once the
             player has taken over and the list below it has gone. */''}
        <h2 class="h2" id="qz-lh"><span class="qz__h--static">Every question, and every
          answer<span class="volt">.</span></span><span class="qz__h--live">${esc(String(ask))} questions, and the
          answers at the end<span class="volt">.</span></span></h2>
        <p class="qz__lede">${esc(String(bank.length))} questions in the pool, counted from
          ${esc(CLUB.name)}'s own record of ${esc(season)}. A figure here cannot disagree with the page
          that publishes it, because neither of them was typed.</p>
        ${player}
        <ol class="qz-list" data-qz-list role="list">
          ${bank.map(item).join('\n          ')}
        </ol>
      </div>
    </section>`;

  return {
    body: siteHeader('/quiz.html') + hero + list,
    preMain: sitePreMain(),
    footerHtml: siteFooter(),
    shell: 'home',
    css: 'home.css',
    bodyClass: 'is-home is-sub is-quiz',
    count: bank.length,
    season,
    schema: [{
      '@type': 'Quiz',
      name: `How well do you know ${season}? · ${CLUB.name}`,
      about: { '@type': 'SportsTeam', name: CLUB.name },
      /* The questions themselves are not put in the structured data. A Quiz
         node carrying fifteen questions and their answers is a page offering
         a search engine the answers to its own quiz, and the page is for
         playing rather than for being scraped. */
      numberOfQuestions: bank.length,
    }],
  };
}
