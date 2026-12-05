/* ==========================================================================
   PLAYING A QUIZ THAT IS ALREADY ON THE SCREEN

   Every question, every option and every answer ships in /quiz.html as a list
   item with the answer behind a `<details>`, so this has nothing to fetch,
   nothing to parse and nothing to build. It reads that list, picks fifteen,
   and drives a player whose every element is already in the markup.

   IT HIDES THE LIST ITSELF, AS THE LAST THING IT DOES. `html.js` says the
   browser runs JavaScript; it does not say this file arrived, parsed and
   worked. So the readable list stays visible and the player stays hidden
   until `data-qz-live` goes on the section, which happens only after the
   questions have been read successfully. A 404 here, a parse error or a throw
   leaves a complete page.

   NOTHING IS MARKED UNTIL THE END, which is the club's decision and is what
   most of the shape below follows from.

   - A PICK IS CHANGEABLE UNTIL NEXT IS PRESSED. Committing the instant a
     button goes down is only defensible when the reader is told something in
     exchange; with nothing said, a mis-tap would be final for no reason at
     all. So the options stay enabled, the chosen one carries `aria-pressed`,
     and there is nothing a second thought can spoil.
   - THE STRIP SAYS HOW MANY, NEVER HOW. A segment fills when a question is
     answered and looks the same whichever way it went, or the progress bar
     would be the marking moved two inches up the card.
   - EVERY QUESTION IS REVIEWED AT THE END, not the misses. This screen is now
     the only place any answer is given, so printing four rows after fifteen
     questions would withhold eleven answers from somebody who has just
     earned them.

   Four more things it has to get right.

   - A SPREAD, NOT A SHUFFLE. Fifteen drawn at random out of a pool that is a
     third "The season" questions deals runs of four about the league table.
     The pick is round-robin across the categories, each category internally
     shuffled, so a run moves between goals, the squad, the cups and the
     division the way somebody writing a quiz by hand would.
   - NUMERIC OPTIONS ARE SORTED, NEVER SHUFFLED. Four scrambled numbers read
     as a rendering fault. Ascending, they are a scale, and the reader has to
     know the figure rather than spot the odd one out.
   - RIGHT AND WRONG ARE WORDS. Every row of the review carries a word for
     how it went; the fill and the rule down its edge are the second and
     third ways of saying it, never the only one.
   - FOCUS DOES NOT MOVE TO NEXT. It used to, because the answer was final the
     moment it was pressed. It is not final now, so taking focus off the
     option a reader has just chosen would take away the keys that let them
     change it. Enter carries on from wherever focus is.
   ========================================================================== */
(function () {
  var sec = document.querySelector('[data-qz]');
  var player = document.querySelector('[data-qz-player]');
  if (!sec || !player) return;

  var items = [].slice.call(sec.querySelectorAll('[data-qz-item]'));
  if (items.length < 4) return;

  var reduce = window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---- The pool, read off the page ------------------------------------ */
  var pool = items.map(function (el) {
    var opts = [].slice.call(el.querySelectorAll('[data-qz-o]'))
      .map(function (o) { return o.textContent.trim(); });
    return {
      q: (el.querySelector('.qz-q__h') || {}).textContent || '',
      o: opts,
      /* The correct option is always written first in the markup, so the
         answer is a VALUE here and not an index: the options are about to be
         reordered and an index would point at somebody else's answer. */
      a: opts[Number(el.getAttribute('data-a') || 0)],
      tag: el.getAttribute('data-tag') || '',
      why: el.getAttribute('data-why') || '',
      href: el.getAttribute('data-href') || '',
      num: el.hasAttribute('data-num'),
    };
  }).filter(function (q) { return q.q && q.o.length === 4 && q.a; });

  if (pool.length < 4) return;

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i -= 1) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* A SPREAD ACROSS THE CATEGORIES. Round-robin over shuffled buckets, the
     bucket order itself shuffled, so the run neither repeats a category four
     times nor opens with the same category every time. */
  function pick(n) {
    var buckets = {};
    pool.forEach(function (q) {
      (buckets[q.tag] = buckets[q.tag] || []).push(q);
    });
    var keys = shuffle(Object.keys(buckets));
    keys.forEach(function (k) { buckets[k] = shuffle(buckets[k]); });
    var out = [];
    var guard = 0;
    while (out.length < n && guard < 500) {
      var moved = false;
      for (var i = 0; i < keys.length && out.length < n; i += 1) {
        var b = buckets[keys[i]];
        if (b.length) { out.push(b.shift()); moved = true; }
      }
      if (!moved) break;
      guard += 1;
    }
    return out.map(function (q) {
      var o = q.num
        ? q.o.slice().sort(function (x, y) { return Number(x) - Number(y); })
        : shuffle(q.o);
      return {
        q: q.q, o: o, a: o.indexOf(q.a), tag: q.tag, why: q.why, href: q.href,
      };
    });
  }

  /* ---- The shell's parts, found once --------------------------------- */
  var $ = function (s, r) { return (r || player).querySelector(s); };
  var screens = {
    start: $('[data-qz-screen="start"]'),
    play: $('[data-qz-screen="play"]'),
    end: $('[data-qz-screen="end"]'),
  };
  var segs = [].slice.call(player.querySelectorAll('[data-qz-seg]'));
  var opts = [].slice.call(player.querySelectorAll('[data-qz-opt]'));
  var elQ = $('[data-qz-q]');
  var elAt = $('[data-qz-at]');
  var elOf = $('[data-qz-of]');
  var elTag = $('[data-qz-tag]');
  var elSaid = $('[data-qz-said]');
  var btnNext = $('[data-qz-next]');
  var elFinal = $('[data-qz-final]');
  var elBand = $('[data-qz-band]');
  var elSum = $('[data-qz-sum]');
  var ring = $('[data-qz-ring]');
  var revWrap = $('[data-qz-review]');
  var revList = $('[data-qz-review-list]');
  var btnAgain = $('[data-qz-again]');
  var btnShare = $('[data-qz-share]');
  var elCopied = $('[data-qz-copied]');
  if (!screens.play || !elQ || opts.length !== 4) return;

  var run = [];
  /* ONE SLOT PER QUESTION, not a running tally. The whole marking happens at
     the end now, so what the run has to carry forward is what the reader
     PRESSED - and keeping it per question is also what lets a pick be
     changed, since there is nothing already counted to take back out. */
  var picks = [];
  var at = 0;
  var score = 0;
  var best = 0;
  var started = 0;

  function show(name) {
    Object.keys(screens).forEach(function (k) {
      if (!screens[k]) return;
      if (k === name) screens[k].removeAttribute('hidden');
      else screens[k].setAttribute('hidden', '');
    });
  }

  function paintProgress() {
    for (var i = 0; i < segs.length; i += 1) {
      /* A segment beyond this run's length is taken out of the strip
         entirely, because "Just five" draws five segments and not five
         filled ones in a row of fifteen. */
      if (i >= run.length) segs[i].setAttribute('hidden', '');
      else segs[i].removeAttribute('hidden');
    }
  }

  function render() {
    var q = run[at];
    elSaid.textContent = '';
    /* NEXT IS HIDDEN UNTIL SOMETHING IS PICKED, and that is the only thing on
       the screen that knows whether it has been - which is why the keyboard
       hint hangs off this attribute in the stylesheet rather than off a class
       the script would have to remember to keep in step. */
    btnNext.setAttribute('hidden', '');
    elQ.textContent = q.q;
    elTag.textContent = q.tag;
    elAt.textContent = String(at + 1);
    elOf.textContent = String(run.length);
    for (var i = 0; i < 4; i += 1) {
      var b = opts[i];
      b.querySelector('[data-qz-opt-t]').textContent = q.o[i];
      b.className = 'qz-opt';
      /* NOT DISABLED, AND aria-pressed ON ALL FOUR. One button carrying
         `aria-pressed="true"` and three carrying nothing reads as one toggle
         beside three ordinary buttons; four toggles with one on is what this
         actually is, and it is how a reader who cannot see the fill is told
         which of them is live. */
      b.setAttribute('aria-pressed', 'false');
      /* The stagger is a custom property rather than a per-button delay in
         the script, so the whole of the motion lives in the stylesheet and
         reduced motion can switch it off in one place. */
      b.style.setProperty('--i', String(i));
    }
    /* Taking the class off and putting it back is what replays the card's
       entrance on every question; without the reflow between the two the
       browser coalesces them and nothing moves. */
    screens.play.classList.remove('is-in');
    void screens.play.offsetWidth;
    screens.play.classList.add('is-in');
    if (!reduce) elQ.focus({ preventScroll: true });
    else elQ.focus();
  }

  /* IT RECORDS THE PRESS AND SAYS NOTHING ELSE. No class naming the right
     option, no class striking the wrong one, no score: every one of those is
     the answer to the question still on the screen. */
  function choose(i) {
    picks[at] = i;
    for (var k = 0; k < 4; k += 1) {
      opts[k].className = 'qz-opt' + (k === i ? ' is-pick' : '');
      opts[k].setAttribute('aria-pressed', k === i ? 'true' : 'false');
    }

    /* THE SEGMENT FILLS AND SAYS NOTHING ABOUT HOW. It used to go orange for
       right and squash for wrong, which with the verdict gone would have left
       the whole marking sitting in a progress bar two inches above it. */
    var seg = segs[at];
    if (seg) seg.className = 'qz-prog__s is-done';

    /* The one announcement, and it is about the press rather than the answer.
       A changed `aria-pressed` on one of four buttons inside a group is not
       reliably read out, so a reader who cannot see the fill would otherwise
       have nothing at all to say the press landed. */
    elSaid.textContent = 'Answer recorded: ' + run[at].o[i] + '.';
    btnNext.textContent = at + 1 >= run.length ? 'See how you did' : 'Next question';
    btnNext.removeAttribute('hidden');
  }

  /* ---- The result ----------------------------------------------------- */
  /* The bands are thresholds on a share rather than on a count, so "Just
     five" is judged the same way as the full fifteen. Understated on purpose:
     a club quiz telling somebody they are a legend is the register this site
     does not write in. */
  function bandFor(pc) {
    if (pc >= 1) return 'All of them';
    if (pc >= 0.8) return 'You have been watching';
    if (pc >= 0.6) return 'You know the season';
    if (pc >= 0.4) return 'You know the outline';
    if (pc > 0) return 'Room to improve';
    return 'A fresh start';
  }

  /* ---- Marking, all of it, here -------------------------------------- */
  function mark() {
    score = 0; best = 0;
    var streak = 0;
    for (var i = 0; i < run.length; i += 1) {
      if (picks[i] === run[i].a) {
        score += 1;
        streak += 1;
        if (streak > best) best = streak;
      } else streak = 0;
    }
  }

  /* EVERY QUESTION, IN RUN ORDER, whichever way it went. Built as nodes
     rather than as a string of markup, so the club's own text - a question, a
     player's name, a line of evidence - can never be parsed as HTML on its
     way onto the page. */
  function review() {
    revList.innerHTML = '';
    if (!run.length) { revWrap.setAttribute('hidden', ''); return; }
    run.forEach(function (q, i) {
      var pick = picks[i];
      var right = pick === q.a;
      var li = document.createElement('li');
      li.className = 'qz-rev__r ' + (right ? 'is-right' : 'is-wrong');

      /* THE WORD FIRST. Right and wrong are told apart by a word before they
         are told apart by anything else; the fill and the rule down the edge
         are the second and third ways of saying it. */
      var v = document.createElement('p');
      v.className = 'qz-rev__v';
      v.textContent = right ? 'Right' : 'Not right';
      li.appendChild(v);

      var qp = document.createElement('p');
      qp.className = 'qz-rev__q';
      qp.textContent = q.q;
      li.appendChild(qp);

      var ap = document.createElement('p');
      ap.className = 'qz-rev__a';
      var b = document.createElement('b');
      /* The answer carries its own stop and the evidence follows it. The two
         used to run together because every explanation in the bank opened by
         restating the answer, which printed "League Ten League Ten, 25/26". */
      b.textContent = q.o[q.a] + '.';
      ap.appendChild(b);
      if (q.why) ap.appendChild(document.createTextNode(' ' + q.why));
      li.appendChild(ap);

      /* WHAT THEY PRESSED, but only where it was not the answer: printing
         "You said Ade Owolana" directly under "Ade Owolana." is the same fact
         twice and reads as a mistake in the page. */
      if (!right) {
        var y = document.createElement('p');
        y.className = 'qz-rev__y';
        y.textContent = pick == null ? 'You did not answer this one.'
          : 'You said ' + q.o[pick] + '.';
        li.appendChild(y);
      }

      if (q.href) {
        var link = document.createElement('a');
        link.className = 'qz-rev__p';
        link.href = q.href;
        link.textContent = 'See it on the site';
        li.appendChild(link);
      }
      revList.appendChild(li);
    });
    revWrap.removeAttribute('hidden');
  }

  function finish() {
    mark();
    var pc = run.length ? score / run.length : 0;
    elBand.textContent = bandFor(pc);
    var secs = Math.max(1, Math.round((Date.now() - started) / 1000));
    var mins = Math.floor(secs / 60);
    var time = mins ? mins + 'm ' + (secs % 60) + 's' : secs + 's';
    elSum.textContent = score + ' of ' + run.length + ' right, in ' + time
      + (best >= 3 ? '. Best run: ' + best + ' in a row.' : '.');

    review();
    show('end');
    elCopied.textContent = '';

    /* The ring is drawn from its own geometry rather than a number typed
       here, so changing the radius in the stylesheet cannot leave the arc
       claiming a different score from the figure inside it. */
    var r = Number(ring.getAttribute('r')) || 52;
    var c = 2 * Math.PI * r;
    ring.style.strokeDasharray = String(c);
    if (reduce) {
      ring.style.strokeDashoffset = String(c * (1 - pc));
      elFinal.textContent = String(score);
      return;
    }
    ring.style.strokeDashoffset = String(c);
    elFinal.textContent = '0';
    /* Two frames, not one: the first puts the starting value in, and a
       transition from a value set in the same frame does not run. */
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        ring.style.strokeDashoffset = String(c * (1 - pc));
      });
    });
    var n = 0;
    var step = function () {
      n += 1;
      elFinal.textContent = String(n);
      if (n < score) setTimeout(step, Math.max(60, 420 / Math.max(1, score)));
    };
    if (score > 0) setTimeout(step, 240);
  }

  function next() {
    /* NOTHING MOVES ON UNTIL SOMETHING IS PICKED. Next is hidden until then,
       so this only guards the keyboard - and a run that could be skipped
       through would reach a review screen saying "You did not answer this
       one" fifteen times, which reads as the quiz having lost the answers. */
    if (picks[at] == null) return;
    if (at + 1 >= run.length) { finish(); return; }
    at += 1;
    render();
  }

  function begin(n) {
    run = pick(Math.min(n, pool.length));
    if (!run.length) return;
    at = 0; score = 0; best = 0; picks = []; started = Date.now();
    segs.forEach(function (s) { s.className = 'qz-prog__s'; });
    paintProgress();
    show('play');
    render();
  }

  /* ---- Wiring --------------------------------------------------------- */
  [].slice.call(player.querySelectorAll('[data-qz-begin]')).forEach(function (b) {
    b.addEventListener('click', function () {
      begin(Number(b.getAttribute('data-qz-begin')) || pool.length);
    });
  });
  opts.forEach(function (b, i) {
    b.addEventListener('click', function () { choose(i); });
  });
  btnNext.addEventListener('click', next);
  if (btnAgain) btnAgain.addEventListener('click', function () { show('start'); });

  /* COPIED, NOT POSTED. The club has no share endpoint and a quiz score is
     not something to send anywhere; this puts a line on the clipboard and
     says so. A browser that refuses the clipboard is told about rather than
     left silent, which is the difference between a button that failed and a
     button that did nothing. */
  if (btnShare) {
    btnShare.addEventListener('click', function () {
      var line = 'Sue’s Angels FC quiz: ' + score + ' of ' + run.length
        + ' right. ' + bandFor(run.length ? score / run.length : 0) + '. '
        + 'https://www.suesangelsfc.co.uk/quiz.html';
      var done = function () { elCopied.textContent = 'Copied. Paste it wherever you like.'; };
      var failed = function () { elCopied.textContent = line; };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(line).then(done, failed);
        } else failed();
      } catch (e) { failed(); }
    });
  }

  /* 1 to 4 answers, and Enter moves on. Only while the question is on
     screen, and never while somebody is typing in the header's search box. */
  document.addEventListener('keydown', function (e) {
    if (screens.play.hasAttribute('hidden')) return;
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    /* A TO D IS WHAT THE BUTTON SHOWS, 1 TO 4 IS WHAT A HAND REACHES FOR.
       The chips are letters because nine of these questions have a number
       for an answer and a numbered chip beside one is two digits asking to
       be told apart; the digits still work because somebody who has played a
       quiz before will try them first. */
    var k = String(e.key || '').toUpperCase();
    var n = 'ABCD'.indexOf(k);
    if (n === -1) n = '1234'.indexOf(k);
    /* AND THEY GO ON WORKING AFTER A PICK, because a pick is not final: the
       letters are how somebody who is typing rather than tapping changes
       their mind, and the hint says so. */
    if (n > -1) { e.preventDefault(); choose(n); return; }
    if ((e.key === 'Enter' || e.key === ' ') && picks[at] != null
      && document.activeElement !== btnNext) {
      e.preventDefault();
      next();
    }
  });

  /* THE LAST THING, AND THE WHOLE REASON THE LIST IS VISIBLE UNTIL NOW. The
     player appears and the readable list goes only once there is a working
     quiz to replace it with. */
  player.removeAttribute('hidden');
  show('start');
  sec.setAttribute('data-qz-live', '');
}());
