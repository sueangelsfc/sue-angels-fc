/* ==========================================================================
   THE EIGHT GAMES, PLAYED

   Linked by /games.html and by nothing else, the way quiz.js is: `sa.js` has
   92 bytes left of its 24KB ceiling and a games player shipped to all 199
   pages to serve one would be the split this project already made once.

   IT READS THE PAGE RATHER THAN BEING HANDED DATA. Every pool is already in
   the markup, because the no-script page has to be a complete, readable
   thing - so there is nothing to fetch, nothing to parse, and no second copy
   of a figure that could disagree with the one on screen. Higher or lower
   draws its pairs out of the table a reader without JavaScript gets.

   THE STATIC LISTS ARE HIDDEN HERE, AS THE LAST THING EACH GAME DOES. Hiding
   them from the stylesheet on `html.js` would be hiding them on the claim
   that a browser runs JavaScript, which is not the same claim as this file
   having arrived, parsed and built a working game. A throw in any one game
   leaves that game's list on the page.

   EACH GAME IS INDEPENDENT. One section that throws must not take the other
   seven down with it, so every `wire` call is in its own try.
   ========================================================================== */
(function () {
  'use strict';
  var D = document;
  var S = function (sel, root) { return (root || D).querySelector(sel); };
  var A = function (sel, root) { return [].slice.call((root || D).querySelectorAll(sel)); };
  var txt = function (el, v) { if (el) el.textContent = v; };

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i -= 1) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* The shell every game shares: three screens, a round counter, a verdict
     line and a Next button. Written once so one of them cannot quietly lose
     its `aria-live` and stop announcing a result to a reader who cannot see
     the fill. */
  function wire(sec, impl) {
    var live = S('[data-gm-live]', sec);
    var stat = S('[data-gm-static]', sec);
    if (!live || !stat) return;

    var rounds = impl.rounds();
    if (!rounds || !rounds.length) return;

    var scr = {
      start: S('[data-gm-screen="start"]', sec),
      play: S('[data-gm-screen="play"]', sec),
      end: S('[data-gm-screen="end"]', sec)
    };
    var elQ = S('[data-gm-q]', sec);
    var elSaid = S('[data-gm-said]', sec);
    var elNext = S('[data-gm-next]', sec);
    var elEv = S('[data-gm-ev]', sec);
    var elCount = S('[data-gm-count]', sec);
    var elTag = S('[data-gm-tag]', sec);
    var at = 0;
    var score = 0;
    var answered = false;

    function show(name) {
      Object.keys(scr).forEach(function (k) { if (scr[k]) scr[k].hidden = k !== name; });
    }

    var ui = {
      sec: sec,
      q: function (v) { txt(elQ, v); },
      tag: function (v) { txt(elTag, v || ''); },
      /* The verdict, said out loud. Every game here marks immediately - the
         quiz's rule about withholding it does not reach these - so this line
         is the one piece of the result a reader who cannot see the colours
         has, and it carries the figure rather than only the word. */
      mark: function (ok, said, href) {
        answered = true;
        if (ok) score += (typeof ok === 'number' ? ok : 1);
        txt(elSaid, said || '');
        elSaid.className = 'gm-play__said ' + (ok ? 'is-right' : 'is-wrong');
        /* A RUN IS REDRAWN THE MOMENT IT GROWS. The counter is written when
           a round is drawn, which is right for "3 of 8" and wrong for a
           streak: answering the first one correctly left "Get one right to
           start a run" sitting above a verdict reading "Right." */
        if (impl.streak) {
          txt(elCount, score ? score + ' in a row' : 'Get one right to start a run');
        }
        if (elEv) {
          elEv.hidden = !href;
          if (href) elEv.setAttribute('href', href);
        }
        if (elNext) {
          elNext.hidden = false;
          elNext.textContent = at + 1 >= rounds.length ? 'See the score' : 'Next';
          elNext.focus();
        }
        if (impl.after) impl.after(rounds[at], ok);
      },
      /* Higher or lower has no fixed length: it ends the run itself the
         moment the reader is wrong, which is the only shape that game has. */
      stop: function () { at = rounds.length; }
    };

    function draw() {
      answered = false;
      if (elNext) elNext.hidden = true;
      if (elEv) elEv.hidden = true;
      txt(elSaid, '');
      elSaid.className = 'gm-play__said';
      txt(elCount, impl.streak
        ? (score ? score + ' in a row' : 'Get one right to start a run')
        : (at + 1) + ' of ' + rounds.length);
      impl.draw(rounds[at], ui);
      if (elQ) elQ.focus();
    }

    function finish() {
      show('end');
      var final = S('[data-gm-final]', sec);
      var band = S('[data-gm-band]', sec);
      var r = impl.result(score, rounds.length);
      txt(final, r.head);
      txt(band, r.note);
    }

    function next() {
      at += 1;
      if (at >= rounds.length) { finish(); return; }
      draw();
    }

    if (elNext) elNext.addEventListener('click', next);
    S('[data-gm-begin]', sec).addEventListener('click', function () {
      at = 0; score = 0;
      show('play');
      draw();
    });
    S('[data-gm-again]', sec).addEventListener('click', function () {
      rounds = impl.rounds();
      at = 0; score = 0;
      show('play');
      draw();
    });

    txt(S('[data-gm-startline]', sec), impl.startLine(rounds.length));
    txt(S('[data-gm-startnote]', sec), impl.startNote);
    ui.isAnswered = function () { return answered; };

    /* Last, and only now: the game works, so the readable list can go. */
    live.hidden = false;
    stat.hidden = true;
    sec.setAttribute('data-gm-played', '1');
    return ui;
  }

  /* Four (or three) option buttons, shared by three of the games. */
  function optionSet(sec, onPick) {
    var btns = A('[data-gm-opt]', sec);
    btns.forEach(function (b, i) {
      b.addEventListener('click', function () { onPick(i, btns); });
    });
    return btns;
  }
  function paintOptions(btns, labels, right, picked) {
    btns.forEach(function (b, i) {
      b.hidden = i >= labels.length;
      txt(S('[data-gm-opt-t]', b), labels[i] || '');
      b.disabled = picked != null;
      b.setAttribute('aria-pressed', String(picked === i));
      b.className = 'gm-opt'
        + (picked == null ? '' : (i === right ? ' is-right' : (i === picked ? ' is-wrong' : ' is-out')));
      txt(S('.gm-opt__m', b),
        picked == null ? '' : (i === right ? 'Correct' : (i === picked ? 'Your answer' : '')));
    });
  }

  /* ---- 1. HIGHER OR LOWER --------------------------------------------
     Drawn out of the table on the page. A metric is only used where at least
     six men have a figure in it, and BOTH men in a pair must have one: a
     defender on no goals beside a striker on thirty is not a question about
     football, and most of a squad has never scored, so a pool that allowed
     it would serve that round every third turn. A level pair is refused
     outright, which is the same rule the quiz keeps for a shared lead. */
  function hilo(sec) {
    var metrics = A('[data-gm-metric]', sec).map(function (th, i) {
      return {
        i: i, q: th.getAttribute('data-q'),
        unit: th.getAttribute('data-unit'), one: th.getAttribute('data-one')
      };
    });
    var rows = A('[data-gm-row]', sec).map(function (tr) {
      return {
        n: tr.getAttribute('data-n'),
        s: tr.getAttribute('data-s'),
        v: (tr.getAttribute('data-v') || '').split(',').map(Number)
      };
    });
    var usable = metrics.filter(function (m) {
      return rows.filter(function (r) { return r.v[m.i] > 0; }).length >= 6;
    });
    if (!usable.length || rows.length < 4) return;

    var pair = null;
    function round() {
      var m = usable[Math.floor(Math.random() * usable.length)];
      var pool = rows.filter(function (r) { return r.v[m.i] > 0; });
      /* A CLOSE PAIR IS TRIED FOR FIRST, and any differing pair will do if
         none turns up. One start against thirty-nine is a round nobody has
         to know anything to win, and the pool has a long tail of men with
         one or two of everything, so left alone the game serves a freebie
         every third turn. A ratio rather than a gap, because four against
         one is as free as forty against ten is not. The fallback matters:
         insisting on closeness would quietly bar the record holders, who
         are the men worth being asked about. */
      var any = null;
      for (var t = 0; t < 60; t += 1) {
        var a = pool[Math.floor(Math.random() * pool.length)];
        var bb = pool[Math.floor(Math.random() * pool.length)];
        if (a === bb || a.v[m.i] === bb.v[m.i]) continue;
        var pair2 = { m: m, p: shuffle([a, bb]) };
        var hi = Math.max(a.v[m.i], bb.v[m.i]);
        var lo = Math.min(a.v[m.i], bb.v[m.i]);
        if (hi <= lo * 4) return pair2;
        if (!any) any = pair2;
      }
      return any;
    }

    var picks = A('[data-gm-pick]', sec);
    var ui = wire(sec, {
      streak: true,
      /* A run rather than a fixed length, so the list handed to the shell is
         simply long: the game ends when the reader is wrong, and reaching
         the end of it is a run worth being told about. */
      rounds: function () {
        var out = [];
        for (var i = 0; i < 40; i += 1) { var r = round(); if (r) out.push(r); }
        return out;
      },
      startLine: function () { return 'Who has more?'; },
      startNote: 'Two players and one figure. Keep going until you are wrong.',
      draw: function (r) {
        pair = r;
        S('[data-gm-q]', sec).textContent = 'Who has ' + r.m.q + '?';
        picks.forEach(function (b, i) {
          b.disabled = false;
          b.className = 'gm-vs__p';
          txt(S('[data-gm-pick-n]', b), r.p[i].n);
          txt(S('[data-gm-pick-v]', b), '');
        });
      },
      result: function (s) {
        return {
          head: s === 0 ? 'None in a row' : s + ' in a row',
          note: s === 0 ? 'The first one is the hardest. Go again.'
            : s < 5 ? 'A start. The squad is bigger than it looks.'
              : s < 12 ? 'That is somebody who reads the squad page.'
                : 'You know this club better than the league does.'
        };
      }
    });
    if (!ui) return;

    picks.forEach(function (b, i) {
      b.addEventListener('click', function () {
        if (!pair || ui.isAnswered()) return;
        var k = pair.m.i;
        var mine = pair.p[i];
        var other = pair.p[1 - i];
        var ok = mine.v[k] > other.v[k];
        picks.forEach(function (x, j) {
          x.disabled = true;
          txt(S('[data-gm-pick-v]', x),
            pair.p[j].v[k] + ' ' + (pair.p[j].v[k] === 1 ? pair.m.one : pair.m.unit));
          x.className = 'gm-vs__p ' + (pair.p[j].v[k] > pair.p[1 - j].v[k] ? 'is-right' : 'is-wrong');
        });
        /* The run ends BEFORE the verdict is written, or the button would
           offer a next round the game has already decided not to have. */
        if (!ok) ui.stop();
        ui.mark(ok, (ok ? 'Right. ' : 'No. ')
          + mine.n + ' ' + mine.v[k] + ', ' + other.n + ' ' + other.v[k] + '.',
          mine.s ? '/players/' + mine.s + '.html' : '');
      });
    });
  }

  /* ---- 2. GUESS THE SCORE --------------------------------------------- */
  function score(sec) {
    var items = A('[data-gm-item]', sec);
    if (items.length < 4) return;
    var badge = S('[data-gm-badge]', sec);
    var meta = S('[data-gm-meta]', sec);
    var cur = null;
    var btns = null;

    var ui = wire(sec, {
      rounds: function () { return shuffle(items.slice()).slice(0, 8); },
      startLine: function (n) { return n + ' matches'; },
      startNote: 'Four scorelines, one of them real. The club’s score first.',
      draw: function (li) {
        var opts = A('[data-gm-o]', li).map(function (x) { return x.textContent.trim(); });
        var right = Number(li.getAttribute('data-a'));
        /* Shuffled again per visit, so the order in the readable list below
           is not the order the game asks in. */
        var order = shuffle(opts.map(function (t, i) { return i; }));
        cur = { li: li, labels: order.map(function (i) { return opts[i]; }), right: order.indexOf(right) };
        S('[data-gm-q]', sec).textContent = 'What was the score?';
        badge.innerHTML = '';
        var img = S('.gm-q__b', li);
        if (img) { var c = img.cloneNode(true); c.removeAttribute('loading'); badge.appendChild(c); }
        txt(meta, li.getAttribute('data-ha') + ' to ' + li.getAttribute('data-opp')
          + ' · ' + li.getAttribute('data-date')
          + (li.getAttribute('data-comp') ? ' · ' + li.getAttribute('data-comp') : ''));
        paintOptions(btns, cur.labels, cur.right, null);
      },
      result: function (s, n) {
        return {
          head: s + ' of ' + n,
          note: s === n ? 'Every one. You were there.'
            : s >= n * 0.6 ? 'You remember the afternoons that mattered.'
              : 'The archive is on the results page, if you fancy a look first.'
        };
      }
    });
    if (!ui) return;
    btns = optionSet(sec, function (i, all) {
      if (!cur || ui.isAnswered()) return;
      paintOptions(all, cur.labels, cur.right, i);
      var ok = i === cur.right;
      ui.mark(ok, (ok ? 'Right. ' : 'No. ') + 'It finished ' + cur.labels[cur.right] + '.',
        cur.li.getAttribute('data-href'));
    });
    /* Painted once before the first round so the buttons exist with labels
       rather than appearing empty for a frame. */
    paintOptions(btns, ['', '', '', ''], -1, null);
  }

  /* ---- 3. HOW CLOSE CAN YOU GET ---------------------------------------
     A HIT IS WITHIN A TENTH OF THE SCALE, not within a fixed number. Five
     out on a question about 184 goals is a good guess; five out on a question
     about fourteen clean sheets is not the same answer at all, and one
     threshold for both would call them the same thing. */
  function close(sec) {
    var items = A('[data-gm-item]', sec);
    if (!items.length) return;
    var range = S('[data-gm-range]', sec);
    var out = S('[data-gm-out]', sec);
    var top = S('[data-gm-top]', sec);
    var lock = S('[data-gm-lock]', sec);
    var cur = null;

    var ui = wire(sec, {
      rounds: function () { return shuffle(items.slice()).slice(0, 6); },
      startLine: function (n) { return n + ' figures'; },
      startNote: 'Slide to your guess. Close enough counts.',
      draw: function (li) {
        cur = {
          a: Number(li.getAttribute('data-a')),
          max: Number(li.getAttribute('data-max')),
          unit: li.getAttribute('data-unit'),
          why: li.getAttribute('data-why'),
          href: li.getAttribute('data-href') || ''
        };
        S('[data-gm-q]', sec).textContent = S('.gm-q__h', li).textContent.trim();
        range.max = String(cur.max);
        range.value = String(Math.round(cur.max / 3));
        range.disabled = false;
        lock.hidden = false;
        txt(top, String(cur.max));
        txt(out, range.value);
      },
      result: function (s, n) {
        return {
          head: s + ' of ' + n + ' close',
          note: s === n ? 'Every one inside the margin. That is the record, not a guess.'
            : s === 0 ? 'Nothing landed. The figures are all on the stats page.'
              : 'Near enough on ' + s + '. The rest are on the stats page.'
        };
      }
    });
    if (!ui) return;
    range.addEventListener('input', function () { txt(out, range.value); });
    lock.addEventListener('click', function () {
      if (!cur || ui.isAnswered()) return;
      var guess = Number(range.value);
      var off = Math.abs(guess - cur.a);
      var ok = off <= Math.max(1, Math.round(cur.max / 10));
      range.disabled = true;
      lock.hidden = true;
      ui.mark(ok, (off === 0 ? 'Exactly right. ' : (ok ? 'Close enough. ' : 'Not quite. '))
        + 'It is ' + cur.a + ' ' + cur.unit
        + (off === 0 ? '. ' : ', so you were ' + off + ' out. ') + cur.why, cur.href);
    });
  }

  /* ---- 4. GUESS THE PLAYER --------------------------------------------
     SCORED BY HOW FEW CLUES IT TOOK, which is the only game here where
     answering early is worth more and the reason it reads as a puzzle rather
     than a quiz. One clue is worth four, and a wrong answer is worth
     nothing however early it came. */
  function who(sec) {
    var items = A('[data-gm-item]', sec);
    if (!items.length) return;
    var list = S('[data-gm-clues]', sec);
    var more = S('[data-gm-clue-more]', sec);
    var cur = null;
    var btns = null;

    function addClue() {
      if (!cur || cur.shown >= cur.clues.length) return;
      var li = D.createElement('li');
      li.textContent = cur.clues[cur.shown];
      list.appendChild(li);
      cur.shown += 1;
      more.hidden = cur.shown >= cur.clues.length;
      more.textContent = 'Another clue (' + (cur.clues.length - cur.shown) + ' left)';
    }

    var ui = wire(sec, {
      rounds: function () { return shuffle(items.slice()).slice(0, 5); },
      startLine: function (n) { return n + ' players'; },
      startNote: 'A clue at a time. Guess on the first and it is worth four.',
      draw: function (li) {
        var opts = A('[data-gm-o]', li).map(function (x) { return x.textContent.trim(); });
        var right = Number(li.getAttribute('data-a'));
        var order = shuffle(opts.map(function (t, i) { return i; }));
        cur = {
          li: li, shown: 0,
          clues: A('[data-gm-clue]', li).map(function (x) { return x.textContent.trim(); }),
          labels: order.map(function (i) { return opts[i]; }),
          right: order.indexOf(right)
        };
        S('[data-gm-q]', sec).textContent = 'Who is it?';
        list.innerHTML = '';
        more.hidden = false;
        addClue();
        paintOptions(btns, cur.labels, cur.right, null);
      },
      result: function (s, n) {
        var max = n * 4;
        return {
          head: s + ' of ' + max,
          note: s === max ? 'Every one on the first clue. Nobody does that by accident.'
            : s >= max * 0.6 ? 'You know the squad, not just the scorers.'
              : 'The squad page has all of them, with the figures.'
        };
      }
    });
    if (!ui) return;
    more.addEventListener('click', addClue);
    btns = optionSet(sec, function (i, all) {
      if (!cur || ui.isAnswered()) return;
      paintOptions(all, cur.labels, cur.right, i);
      more.hidden = true;
      var ok = i === cur.right;
      ui.mark(ok ? (5 - cur.shown > 0 ? 5 - cur.shown : 1) : 0,
        (ok ? 'Right, on clue ' + cur.shown + '. ' : 'No. ')
          + 'It is ' + cur.labels[cur.right] + '.',
        cur.li.getAttribute('data-href'));
    });
    paintOptions(btns, ['', '', '', ''], -1, null);
  }

  /* ---- 5. TWO TRUTHS AND A LIE ----------------------------------------- */
  function lie(sec) {
    var items = A('[data-gm-item]', sec);
    if (!items.length) return;
    var cur = null;
    var btns = null;

    var ui = wire(sec, {
      rounds: function () { return shuffle(items.slice()).slice(0, 5); },
      startLine: function (n) { return n + ' rounds'; },
      startNote: 'Three statements. Find the one that is not true.',
      draw: function (li) {
        var os = A('[data-gm-o]', li);
        var order = shuffle(os.map(function (x, i) { return i; }));
        cur = {
          labels: order.map(function (i) { return os[i].textContent.trim(); }),
          why: order.map(function (i) { return os[i].getAttribute('data-why'); }),
          right: order.map(function (i) { return os[i].getAttribute('data-ok'); }).indexOf('0')
        };
        S('[data-gm-q]', sec).textContent = 'Which one is false?';
        ui.tag(li.getAttribute('data-tag') || '');
        paintOptions(btns, cur.labels, cur.right, null);
      },
      result: function (s, n) {
        return {
          head: s + ' of ' + n,
          note: s === n ? 'Not one of them got past you.'
            : s === 0 ? 'Every lie landed. They are only ever a figure out.'
              : 'The real figures are all on the stats page.'
        };
      }
    });
    if (!ui) return;
    btns = optionSet(sec, function (i, all) {
      if (!cur || ui.isAnswered()) return;
      paintOptions(all, cur.labels, cur.right, i);
      var ok = i === cur.right;
      ui.mark(ok, (ok ? 'Right. ' : 'No. ') + cur.why[cur.right], '');
    });
    paintOptions(btns, ['', '', ''], -1, null);
  }

  /* ---- 6. PUT THEM IN ORDER -------------------------------------------
     THE ONLY GAME HERE WITH A COMPOSED ANSWER, so it is the only one that
     needs an undo: four taps is three more chances to mis-tap than any other
     round on the page, and a sequence that cannot be unpicked is a round
     thrown away by a thumb. Tapping a chosen item takes it out and the ones
     after it shuffle down, which is what anybody expects of a list.

     THE RANK READS "1st", NEVER "1". A bare numeral beside a player's name
     is the one thing this site refuses to print anywhere - the number is a
     storage key and the suite asks every page about every player's own -
     and although this chip is written here rather than shipped, printing it
     as an ordinal means the rule holds in the DOM as well as in the file. */
  function order(sec) {
    var items = A('[data-gm-item]', sec);
    if (!items.length) return;
    var picks = A('[data-gm-rankpick]', sec);
    var lock = S('[data-gm-lock]', sec);
    var cur = null;
    var ORD = ['1st', '2nd', '3rd', '4th'];

    function paint() {
      picks.forEach(function (b, i) {
        var at = cur.seq.indexOf(i);
        b.disabled = cur.done;
        b.className = 'gm-rank__i' + (at < 0 ? '' : ' is-set');
        b.setAttribute('aria-pressed', String(at >= 0));
        txt(S('[data-gm-rank-k]', b), at < 0 ? '' : ORD[at]);
        txt(S('[data-gm-rank-t]', b), cur.labels[i]);
        /* The mark stays empty until the round is locked. The chip above it
           already says which place it is in, and saying it twice on one
           button is the fault this site corrected on an interview printing
           its own length three ways. */
        txt(S('[data-gm-rank-m]', b), '');
      });
      lock.disabled = cur.seq.length !== picks.length;
      lock.hidden = cur.done;
    }

    var ui = wire(sec, {
      rounds: function () { return shuffle(items.slice()).slice(0, 5); },
      startLine: function (n) { return n + ' rounds'; },
      startNote: 'Tap them first to last. Tap one again to take it back out.',
      draw: function (li) {
        var os = A('[data-gm-o]', li);
        var show = shuffle(os.map(function (x, i) { return i; }));
        cur = {
          li: li, seq: [], done: false,
          labels: show.map(function (i) { return os[i].textContent.trim(); }),
          /* The correct position travels on the item rather than being the
             order they were shipped in, because they are shipped rotated. */
          rank: show.map(function (i) { return Number(os[i].getAttribute('data-rank')); }),
          href: show.map(function (i) { return os[i].getAttribute('data-href') || ''; })
        };
        txt(S('[data-gm-q]', sec), S('.gm-q__h', li).textContent.trim());
        paint();
      },
      result: function (s, n) {
        return {
          head: s + ' of ' + n,
          note: s === n ? 'Every order right. That is the record, not a guess.'
            : s === 0 ? 'None of them in order. The figures are all on the stats page.'
              : 'Four things in order is harder than it looks. ' + s + ' of ' + n + '.'
        };
      }
    });
    if (!ui) return;

    picks.forEach(function (b, i) {
      b.addEventListener('click', function () {
        if (!cur || cur.done || ui.isAnswered()) return;
        var at = cur.seq.indexOf(i);
        if (at >= 0) cur.seq.splice(at, 1);
        else if (cur.seq.length < picks.length) cur.seq.push(i);
        paint();
      });
    });

    lock.addEventListener('click', function () {
      if (!cur || cur.done || ui.isAnswered()) return;
      /* In place means the item the reader put Nth is the one whose own rank
         is N. Reported whether the round was won or not, because "three of
         the four landed" is the thing a reader wants to know and the score
         only counts a clean sweep. */
      var right = 0;
      cur.seq.forEach(function (which, pos) { if (cur.rank[which] === pos) right += 1; });
      var all = right === picks.length;
      cur.done = true;
      paint();
      picks.forEach(function (b, i) {
        var at = cur.seq.indexOf(i);
        b.className = 'gm-rank__i ' + (cur.rank[i] === at ? 'is-right' : 'is-wrong');
        txt(S('[data-gm-rank-m]', b), cur.rank[i] === at ? 'In place' : 'Should be ' + ORD[cur.rank[i]]);
      });
      ui.mark(all ? 1 : 0,
        (all ? 'All four in order. ' : right + ' of 4 in place. ')
          + cur.li.getAttribute('data-why'),
        cur.href[cur.rank.indexOf(0)] || '');
    });
  }

  /* ---- 7. WHO SCORED IT ----------------------------------------------- */
  function goal(sec) {
    var items = A('[data-gm-item]', sec);
    if (items.length < 4) return;
    var badge = S('[data-gm-badge]', sec);
    var meta = S('[data-gm-meta]', sec);
    var cur = null;
    var btns = null;

    var ui = wire(sec, {
      rounds: function () { return shuffle(items.slice()).slice(0, 8); },
      startLine: function (n) { return n + ' goals'; },
      startNote: 'Four men, and all four were on the team sheet that day.',
      draw: function (li) {
        var opts = A('[data-gm-o]', li).map(function (x) { return x.textContent.trim(); });
        var right = Number(li.getAttribute('data-a'));
        var o = shuffle(opts.map(function (t, i) { return i; }));
        cur = { li: li, labels: o.map(function (i) { return opts[i]; }), right: o.indexOf(right) };
        txt(S('[data-gm-q]', sec), 'Who scored the ' + li.getAttribute('data-nth') + '?');
        badge.innerHTML = '';
        var img = S('.gm-q__b', li);
        if (img) { var c = img.cloneNode(true); c.removeAttribute('loading'); badge.appendChild(c); }
        var bits = [li.getAttribute('data-ha') + ' to ' + li.getAttribute('data-opp'),
          li.getAttribute('data-date'), li.getAttribute('data-comp'),
          li.getAttribute('data-min') ? li.getAttribute('data-min') + ' minutes' : '',
          li.getAttribute('data-how')];
        txt(meta, bits.filter(function (x) { return x; }).join(' · '));
        paintOptions(btns, cur.labels, cur.right, null);
      },
      result: function (s, n) {
        return {
          head: s + ' of ' + n,
          note: s === n ? 'Every one. You have been watching.'
            : s >= n * 0.6 ? 'You know who finishes them.'
              : 'Every goal is on its own match page, scorer and all.'
        };
      }
    });
    if (!ui) return;
    btns = optionSet(sec, function (i, all) {
      if (!cur || ui.isAnswered()) return;
      paintOptions(all, cur.labels, cur.right, i);
      var ok = i === cur.right;
      ui.mark(ok, (ok ? 'Right. ' : 'No. ') + cur.labels[cur.right] + ' scored it.',
        cur.li.getAttribute('data-href'));
    });
    paintOptions(btns, ['', '', '', ''], -1, null);
  }

  /* ---- 8. ODD ONE OUT -------------------------------------------------- */
  function odd(sec) {
    var items = A('[data-gm-item]', sec);
    if (!items.length) return;
    var cur = null;
    var btns = null;

    var ui = wire(sec, {
      rounds: function () { return shuffle(items.slice()).slice(0, 6); },
      startLine: function (n) { return n + ' rounds'; },
      startNote: 'Three of the four share something. Find the one that does not.',
      draw: function (li) {
        var opts = A('[data-gm-o]', li).map(function (x) { return x.textContent.trim(); });
        var right = Number(li.getAttribute('data-a'));
        var o = shuffle(opts.map(function (t, i) { return i; }));
        cur = { li: li, labels: o.map(function (i) { return opts[i]; }), right: o.indexOf(right) };
        txt(S('[data-gm-q]', sec), S('.gm-q__h', li).textContent.trim());
        paintOptions(btns, cur.labels, cur.right, null);
      },
      result: function (s, n) {
        return {
          head: s + ' of ' + n,
          note: s === n ? 'Not one of them fooled you.'
            : s === 0 ? 'None of them. They are only ever one figure apart.'
              : 'The squad page carries every one of these figures.'
        };
      }
    });
    if (!ui) return;
    btns = optionSet(sec, function (i, all) {
      if (!cur || ui.isAnswered()) return;
      paintOptions(all, cur.labels, cur.right, i);
      var ok = i === cur.right;
      ui.mark(ok, (ok ? 'Right. ' : 'No. ') + cur.li.getAttribute('data-why'),
        cur.li.getAttribute('data-href'));
    });
    paintOptions(btns, ['', '', '', ''], -1, null);
  }

  var GAMES = {
    hilo: hilo, score: score, close: close, who: who, lie: lie,
    order: order, goal: goal, odd: odd
  };
  A('[data-gm]').forEach(function (sec) {
    var fn = GAMES[sec.getAttribute('data-gm')];
    if (!fn) return;
    /* One game that throws must not take the other seven with it: the section
       that failed keeps its readable list, which is a complete page in
       itself, and the other seven still play. */
    try { fn(sec); } catch (e) { /* the static list stays */ }
  });
}());
