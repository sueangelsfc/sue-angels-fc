# CLAUDE.md — Sue's Angels FC platform

Project instructions for Claude Code. Read this first; it is the source of truth for how this site is built, how to change it safely, and how to deploy.

> **July 2026 rebuild.** The public site and control panel were rebuilt as a **template-driven static platform**. Sources live in `src/`; the generator writes the deployed HTML/CSS/JS to the repo root and that output is committed. The previous per-page hand-authored site (`app.css`, `SiteApp.js`, `PageShell.js`, per-page `.js`) and the Babel-transpiled `.jsx` admin were retired. Tags `pre-platform-rebuild-20260730` and `pre-rebuild-checkpoint` mark earlier states; the recovery package under `/Users/Stewart/Documents/Sue's Angels FC/recovery` holds the old production site verbatim.

## What this is
A static marketing + club-data website for **Sue's Angels FC** (a London men's Sunday-league football club, founded 2025 in memory of Susan Anne Martin, playing for sepsis awareness). Live at **www.suesangelsfc.co.uk**, hosted on **Vercel**, source on **GitHub** (`sueangelsfc/sue-angels-fc`, production branch `main`).

**League Ten champions 25/26, unbeaten: P18 W18 D0 L0, GF 90, GA 11, 54 pts.** Promoted to League Eight.

## Architecture — read before editing

### The generator is the whole build
```
src/
  build.mjs           the generator: reads data, renders every route, writes output
  lib/
    club.mjs          canonical club facts, sepsis copy, sponsors, FAQs, packages
    stats.mjs         derived statistics engine (shared with the browser)
    dataset.mjs       assembles the canonical dataset from recovered evidence
    html.mjs          page shell: <head>, header, nav, footer, icons, crest
    blocks.mjs        football components: fixture cards, tables, line-ups
    verify-dataset.mjs asserts derived figures against the published table
    csp.mjs           the security policy as data, every host carrying its evidence
    seasons.mjs       the season bar, the panels, and the ids that must not collide
  templates/          one module per route family
  styles/*.css        concatenated in filename order into sa.css
  styles-control/     the panel's own sheet, control.css, linked by control.html alone
  scripts/*.js        concatenated into sa.js (public)
  admin/05-record.js  does a match record add up? asked by the form AND the dashboard
  admin/*.js          the panel shell and its light modules -> control.js
  admin/lazy/*.js     one module per file, fetched when its panel is first opened
  quiz/quiz.js        the quiz page's own player, linked by quiz.html alone
  data/               recovered evidence + runtime config
  test/run.mjs        6,147-check suite against the generated output
  test/dom.mjs        a small, strict DOM that throws rather than guessing
  test/panel-render.mjs  the panel, rendered, and asked what came out
```

**Run `npm run build` after any change under `src/`.** Nothing in `src/` is served; only the generated root files are.

### Why a generator
1. **Shell drift is impossible.** Header, nav and footer are defined once in `html.mjs`. The old site copy-pasted them into 20 files and they drifted (three different brand `aria-label`s, two different mobile CTA labels).
2. **Real URLs.** Every player (`/players/<slug>.html`), match (`/matches/<id>.html`), article and album gets its own crawlable file with content in the HTML.
3. **The deploy runs the generator.** `buildCommand` is `npm run sync && npm run build && npm run verify && npm run guard && npm run indexnow`, set by `45492af` when the Publish button landed and given its guard later. It was `null`, and this note said no build could fail on deploy; that has not been true since. A deploy now pulls the database, regenerates and checks the derived figures, so **a bad record can fail a deploy** and anything the panel reads must resolve to something sane rather than throwing.
4. **Works with JavaScript disabled.** Every page ships complete markup.

### The security policy is data, and it is wrong in both directions or neither

`src/lib/csp.mjs` holds the Content-Security-Policy, and every host in it
carries the evidence that it is still needed. A CSP fails silently whichever
way it is wrong, and this one was wrong both ways at once.

- **Too wide.** `'unsafe-eval'`, `unpkg.com` and `cdn.jsdelivr.net` were there
  for the Babel-in-the-browser admin retired in July, and `https://www.youtube.com`
  sat in `frame-src` as "embedded match footage" when the only `<iframe>` on the
  site is the nocookie one. No page would have rendered differently with any of
  them gone: **an unused permission is invisible.**
- **Too narrow, which is worse.** `sa.js` loads Google Analytics and the Meta
  pixel once a visitor consents and neither host was permitted, so the day
  somebody set `SA_GA_ID` analytics would have failed in the console of a page
  that looked entirely fine. The panel draws YouTube thumbnails from
  `i.ytimg.com`, which `img-src` did not allow, so those were broken live.

**AND THE NARROW ONE CAME TRUE, ON THE HOST THIS SECTION WAS WRITTEN ABOUT.**
The paragraph above said analytics would fail silently the day somebody set
`SA_GA_ID`. It was right about the failure and wrong about the address.
**GA4 does not post to `www.google-analytics.com`. It posts to a REGIONAL
host** - `region1.google-analytics.com` from here - so permitting the www
address alone blocked **every single hit** on 14 October while the page looked
completely fine: the tag loaded, `gtag` was a function, the data layer filled
with five events, and nothing left the browser. Google's own screen said *"No
data received from your website yet"*, which reads as a tagging job nobody has
done rather than as a site refusing to speak, so **neither end could see it
alone**. Found by switching analytics on, opening the live site and reading
the console - no amount of reasoning about the policy would have produced it.
The allowance is a **wildcard** on `google-analytics.com`, in `connect-src`
and `img-src`, because the region is Google's to choose and may differ by
visitor: pin it to `region1` and a reader elsewhere becomes the one person
never counted, which is the kind of gap nobody ever spots.

Two kinds of evidence, because there are two kinds of host. **`provenBy`** is a
shipped file that names it, and the suite greps that file, so an allowance
outlives its cause by one test run. **`requiredBy`** is for an address only a
third-party script ever reaches - where gtag posts, the Meta beacon - which no
file of ours will ever mention; grepping for one would prove we had guessed it,
not that it was needed, so the evidence is the permitted parent that pulls it
in. Stop loading gtag and they fall with it.

**Asserted against `vercel.json`, never generated into it.** Vercel reads that
file BEFORE the build runs, so a generated one would always be a deploy behind,
which is a worse bug than the drift it would prevent.

### The two endpoints a stranger can call

`/api/publish` and `/api/claude` ask the database whether the caller is a club
administrator. `/api/notify-enquiry` and `/api/subscribe` cannot: they are what
the public forms post to. That makes them the only two places where a
stranger's text reaches a third party the club pays for, and `api/_public.js`
is what guards them.

- **Everything the caller sent is escaped.** notify-enquiry interpolated `type`
  and `source` straight into the notification email's HTML. Only `email` was
  validated, by a regular expression that happens to exclude a tag; truncating
  the other two to 120 characters is not validation.
- **A brake on a loop, and it says it is not a rate limiter.** These are
  serverless functions, so the counter lives in one warm instance and a cold
  start begins from nothing. It blunts a naive flood from one address. A
  comment implying a guarantee it cannot make would be worse than the hole.
  A real limiter needs shared state, and the club already has Supabase.

### What an accessibility engine found, kept found

The suite asserted a great deal about markup - one h1, heading order, alt
attributes present, labels, contrast on every token pair - and an
`@accesslint/core` audit of every page family and of the panel still found five
things it had no question for. All five are fixed and all five are questions now.

- **Duplicate ids on every season-filtered page**, five per season on awards and
  six on club records, each the target of an `aria-labelledby`. Every panel
  ships in the HTML by design, so every id in one shipped as many times, and
  four headings out of six on club records were announced against a season the
  reader was not looking at. Fixed in **`seasonPanels`**, not in each template,
  for the same reason the bar is there: *a page adding a season filter writes no
  JavaScript*, and it should not have to remember this either. The panel the
  page OPENS on keeps its ids untouched, so `/awards.html#potm` still lands on
  something visible.
- **A photograph labelled with a name the link already prints**, so a screen
  reader read the row twice. The site's rule stands - a face on a crest wall is
  the only label there is - with `alt=""` where the caller has already said it.
- **Complementary landmarks nested inside a section**, and the panel's whole
  sign-in screen outside every landmark, which is content nothing can jump to.
- **Links distinguished from the sentence around them by colour alone.**
  Everywhere else a link is a card, a button or a whole line and is obvious
  without the hue; the pre-season band puts them mid-sentence.

Writing the checks found three more of the same defects the page audit had
missed, and one fault of my own: the landmark check read a **comment** -
explaining why a plate is not an `<aside>` - as though it were an `<aside>`.
A check that reads commented-out markup as shipped markup is worse than none.

### A class the panel draws that nothing styles

The test DOM has no cascade and refuses `getComputedStyle` rather than
inventing one, which is right and leaves a real gap: a screen can render
correct markup and look like nothing. **A class no stylesheet mentions is the
part of that gap that can be closed without a cascade**, and it found five, all
real. `cp-chip` and its three modifiers were defined nowhere, so matchday's
readiness column showed bare text where every other screen shows a coloured
pill, and `cp-actions` left two buttons unspaced.

**Gated at zero for the panel, reported for the pages.** The same question of
the public pages comes back at 118, and almost all of those are structural
wrappers a template groups with and never styles - a judgement call, so it is
printed with the other figures rather than failing a build.

### Rendered in a real browser, in CI

`npm run visual` drives a headless Chrome over the DevTools protocol with **no
dependency at all** - Node 22 has a global `WebSocket`, so no Puppeteer and no
Playwright. It asks four questions of every page family at 320, 768 and 1280,
and of all 21 panel screens, and each is a fact rather than a matter of taste:

- **Did anything throw?** A `ReferenceError` in `sa.js` shipped for weeks and
  was found by a person opening the live site and reading the console.
- **Is any text past the edge of the page?**
- **Is any text drawn at no size?**
- **Is any text unreadable against the background it is actually on?**

The panel is booted the way `panel-render.mjs` boots it - the shipped files
with the network stubbed - because that is the screen the club types on.

**It renders the home page with every band switched on.** The club has 17 of
the 75 on, so the built `index.html` holds 17 and a browser looking at it sees
17 - and the other 58 are the ones nobody would notice breaking, because the
defect appears the day somebody flicks a switch in the panel. `npm test`
renders the page this way for the same reason. The generator writes
`__all-bands.html` when `SA_ALL_BANDS` is set, and the check deletes it again
whatever happens.

**It found two real mobile bugs in bands nobody can see.** The campaign band's
grid used a bare `1fr`, which is `minmax(auto, 1fr)`, so the 606px inline SVG
chart forced the track open: at 320px the whole band laid out at **648px
inside a 272px grid**, clipped by `.sec{overflow:hidden}` so nothing scrolled
and nothing looked wrong. And the league table band's heading row was a
no-wrap flex row, so **Full table** sat 44px off the side of a phone.

**It refuses to guess, twice over.** Text over a gradient or a photograph has
no single background colour, so it is counted as unverifiable and reported
rather than failed: 7,092 of 16,275 pieces of text are on a gradient, and a
check that assumed the top stop would fail dozens of readable things. And text
a container clips is **reported per band, never failed**, because a ticker, a
carousel and a chart all clip on purpose and telling those from an accident is
a judgement.

**Five flaws in the check, every one found by probing it rather than reading
it.** It measured `<option>` elements, which have no layout box because the
select paints them. It measured children of `display:none` parents, so the
mobile nav's label read as invisible text on every desktop screen. It tested
the visually-hidden pattern by looking for a 1px box, and `.sr-only` on a
`<table>` does not collapse - a table sizes to its content - so the league
table's screen-reader copy reported 46 of its cells as clipped; the clip is
what hides it, so the clip is what to look for.

**And the overflow question was wrong twice.**
`documentElement.scrollWidth > clientWidth` is the usual measure and is dead
here: `home.css` sets `html{overflow-x:hidden}` on purpose, so the document
can never report horizontal scroll, and a 3000px element proved it said
nothing. Asking it of text instead is not dead and is wrong the other way - it
reported 69 elements, every one inside a ticker or a chart that clips them by
design. It neutralises the page-level clip and asks the document now, and
**says out loud that this is a weak gate on this site**: `.sec{overflow:hidden}`
is global, so every band absorbs its own overflow and only markup outside a
band can make the page scroll. What a reader on a phone experiences is text
clipped inside a band, which is the figure reported beside it.

**One bug in nine places.** Every component drawing a small secondary label
inside a selected orange pill picked its own dark-ink alpha - 0.6, 0.62, 0.66,
0.72 - and not one reached AA, at 9 to 11px. `--text-on-brand-2` is the one
token now, at 0.8, which is 5.05:1. And `--error` was doing two opposite jobs:
text on a dark panel (wants light) and the fill behind white on `.btn--danger`
(wants dark). Lifting it for the first took the second to 4.08:1, which is the
tell that they were never one colour. `--error-solid` is the fill.

**`.github/workflows/checks.yml` runs it, and runs the suite.** Until it
existed nothing ran any of this except a person remembering to: the pre-push
hook covers a push from the laptop it is installed on and nothing else - not a
merge, not the web editor, not another machine. **It does not gate the
deploy**, deliberately: Vercel's own `buildCommand` already refuses to publish
broken output, and everything here is a signal to whoever is reading rather
than a reason to stop the club publishing a result.

### What the deploy refuses to publish
`npm run verify` reconciles the derived figures against the published league table. That is a real check and it is not a check on the **output**: every page could ship a broken share image and the deploy would be perfectly happy. Not hypothetical - all forty-three share cards pointed at the host `co.ukundefined` for weeks, because `drawnCover()` read a `CLUB.url` that does not exist.

`scripts/guard.mjs` is the narrow middle between that and `npm test`. **The full suite stays out of the gate on purpose**: most of it is budgets, and a page that grew two kilobytes must never stop the club publishing a result. So the rule for what belongs in the guard is: *if a reasonable person could look at the failure and call it a judgement call, it goes in `npm test` instead.* Nothing in the guard is a judgement call - a page that did not render, `undefined` or `[object Object]` in an attribute, an image with no `alt` at all, a local link that resolves to nothing, an absolute URL whose host was built by accident, two pages disagreeing about a bundle version, a share card referenced and absent, a sitemap advertising a page nobody generated, a `service_role` key in output.

**It judges only what the generator wrote.** `src/build.mjs` emits `src/data/build-manifest.json` and the guard reads nothing else. Walking the repo root instead produced three hundred failures about a WordPress plugin's flag icons in scraped third-party pages, and a gate that noisy gets switched off within the hour. The same lesson twice over: the leak check was case-insensitive and failed on **Christopher FerNANdes**, a real player, on his own page, with his name spelled correctly.

### The database reaches the site when somebody publishes
The control panel writes to **Supabase**. The generator reads
**`src/data/recovered-live.json`**, which is a snapshot of exactly those seven
tables. A save in the panel changes the database and **not the website** until
that snapshot is refreshed, which is what **Publish to site** now does: the
deploy hook fires a Vercel build and the build's own `buildCommand` runs
`npm run sync` first. Nothing refreshes on a schedule, so an unpublished save
is invisible for as long as nobody presses it.

```bash
npm run sync        # pull the seven content tables into the snapshot
npm run publish     # sync + build + verify + test, in that order
```

This gap was live for the whole of the July rebuild: six fixtures, and edits to
four other tables, sat in the database while the site showed the code baseline.
`npm run sync` reports which tables changed, so an empty report is a real
answer rather than a silent no-op.

`player_photos` is two tables sharing one name. Base64 photographs are
reduced to `{key, kind, bytes}`, because the generator needs the size and not
the payload. Everything else is kept whole: `roster:status`, `roster:s2627`,
`roster:coaches`, `coach:*`, `sponsor:*` and `donate:config` are small
structured records the panel writes and the site reads. Skipping the whole
table to dodge the photographs is what kept those out of the build, so a
squad status could be changed all day and the website never moved.

**The club publishes for itself.** *Publish to site* calls `/api/publish`,
which asks `is_club_admin()` and then fires the Vercel deploy hook. It is
live: `DEPLOY_HOOK_URL` is set on `sue-angels-fc-b469` and pressing the button
produces a production deployment within seconds. `npm run publish` on a laptop
still works and is the fallback if the hook is ever revoked.

`DEPLOY_HOOK_URL` is the ONLY variable it needs. It also read
`SUPABASE_ANON_KEY`, which the activation note never mentioned, so it was
never set: `apikey` fell back to the caller's own login token, Supabase's
gateway rejected it, and the function told an administrator they were not one.
The key comes from `src/data/runtime.json` now, where the website already
ships it. A setup step nobody is told to perform is a step that does not
happen.

The button reports the SERVER's answer, and its four outcomes are distinct on
purpose: not signed in, sign-in expired, the database says no, and the
database would not answer (a fault here, with the status it returned). It also
does not guard on the browser's copy of the permission answer the way every
other write does, because its whole job is to go and ask.

### Cache busting is automatic
`sa.css` and `sa.js` are versioned by a **content hash** computed at build time and stamped identically on every page. Never hand-edit a `?v=`. Mixed versions used to be a recurring production bug; the test suite now asserts a single version across all pages.

### Search engines are told what changed

The deploy ends with `npm run indexnow` (`scripts/indexnow.mjs`, rules in
`src/lib/indexnow.mjs`). It compares the sitemap the build wrote with the one
the live site is serving and posts every new or changed URL to IndexNow, which
Bing (and so DuckDuckGo and ChatGPT search), Yandex, Seznam and Naver share.
Google does not take part and reads the sitemap as before.

- **It never fails a deploy.** It runs after `guard`, and every failure is
  logged and exits 0.
- **Production only** (`VERCEL_ENV=production`); `--force` sends from anywhere.
- **The key is public by design.** The build writes `<key>.txt` at the root to
  prove the site owns the host; it grants nothing.
- The club's structured data carries `alternateName` from `CLUB.alternateNames`
  (Sue's Angels, Sues Angels, Sues Angels FC, Sue's Angels Football Club, The
  Angels), because people search without the apostrophe and without the FC.

## The statistics engine — the one rule that matters
**Every published figure is derived in `src/lib/stats.mjs` from match records. No page hard-codes a number.** Two pages can therefore never disagree.

`npm run verify` asserts the derived League Ten figures against the independently published league table row. It must pass.

Three kinds of completed match count differently, and getting this wrong is what made a derived table disagree with the official one:

| `kind` | Counts as played | Goals count | Notes |
|---|---|---|---|
| `score` | yes | yes | ordinary result |
| `walkover` | yes, 3 pts to one side | **no** | official table adds no goals; 15×3 + 3×3 = 54 |
| `penalty` | yes | yes (normal time) | the shootout rides on `phs`/`pas`; the tie is still a **draw** |

### A clean sheet is credited, and the page said it twice

A player page printed **two different clean-sheet figures under one word**,
on all 36 profiles that carried a figure at all. Stewart Luwawa's 26/27 panel
read *"3 clean sheets, of 6 on record"* directly above a wheel reading
*"Clean sheets 0 of 3"*. Both numbers were true.

- The tile, the bars and the competition table counted the matches he was **on
  the pitch** for where the club conceded nothing, which is a fact about the
  **team** over his matches.
- The wheel, the leaderboards, the club records, the milestones and the
  keeper's own record counted the club's clean sheets he is **credited** with,
  which is the club's own answer on the match form.

**The credited one is the published figure**, so it is the only one on a
profile now. It is read off a **mark the engine leaves on each match entry**
rather than worked out a second way, so a profile and the squad list cannot
disagree - the same device as the per-match goal tallies, and the fix for why
the page had nothing to break down by season and reached for the team's figure
instead. The tile's own comment already described the credited figure while
the code read the team's.

**AND THE TWO DISAGREED FOR A REASON.** `cleanSheets` (the keeper) was in the
list of things that **prove** a substitute was on the pitch and
`cleanSheetContributors` (the back line) was not - the keeper-against-back-line
asymmetry this file fixed once for the credit and never for the proof. Three
men are named in a clean sheet and listed on a bench nobody ticked: Michael
Brabrook against Pure, Kieron Horrill at Larkhall, Jeev Thilaganathan at
Hillside. Being named in the club's own back line is the same kind of claim as
scoring, so each gains the substitute appearance the club's answer already
implied, and the figures meet.

**A WALKOVER CANNOT PROVE A CLEAN SHEET.** All three are recorded as nought
conceded because no football was played, so the engine's `theirGoals === 0`
was true of each and it credited every defender on their sheets. It cost
nothing only because none of the three **has** a team sheet. `playerProfile`
already asked this and the engine did not, which is how one figure came to be
the ceiling of the other. **Asked on a crafted walkover with a sheet**, since
the archive has none and a check over the real data passes over an empty set
whichever way the rule falls.

**The check that matters compares two figures on one shipped page**, per season
panel. Every existing clean-sheet check asked whether the credited figure
matched the record, and all of them passed throughout.

### Who kept the clean sheet is something the club records
The match form asks. It stores the keeper in `cleanSheets` and the back line in `cleanSheetContributors`, the club has answered on **fourteen** matches, and the site read **neither** - it credited whoever STARTED in a position matching `/GK|CB|LB|RB|WB/`.

Those disagree on **twelve of the fourteen**, and five players' totals were wrong. Neither stored field is the answer on its own either: Brockwell away names five defenders and does **not** name the keeper, so it is the union of the two.

This is the "write the reader first" rule broken in the place it is written down: *a field with no consumer is a lie with a save button.* This one had a save button, a hint saying where it showed on the website, and no reader.

- **The position rule still covers the ten older matches** nobody answered for, so nothing in the archive loses a clean sheet it had.
- **The credit is no longer confined to starters.** A man the club names is a man the club names, whether he began the match or came on.
- **Career figures are competitive only**, because that is what `d.players` publishes - `dataset.mjs` builds them from `matches.filter(isCompetitive)` and friendlies get their own band. Counting the pre-season clean sheet made the keeper's published 13 look like a missing 14th.

**Which side a walkover went to is the record's own `wo` field**, `H-W` or
`A-W`, written by the panel from a club name. It used to be inferred by
pattern-matching the match report for the phrase "awarded a walkover", which
could only ever produce a win: a walkover AGAINST the club would have gone
missing from the played column entirely. Records with no `wo` still fall back
to the wording.

## Design system

Tokens in `src/styles/00-tokens.css` are the single source of truth. Nothing downstream hard-codes a value that belongs there.

- **Brand:** `#FF7034` orange, true black, white, warm off-white `#FFF8F3`. **Orange is the only accent hue.** Win/draw/loss express difference through weight and structure, never a second colour. Status colours (`--success/--warning/--error`) exist for UI feedback only — forms, toasts, the control panel — and never decorate football data.
- **Type:** **Archivo** variable (weight *and* width) for display, **Geist** variable for body. The width axis is the signature move: `--width-hero: 116%` for headlines, `--width-num: 100%` for tabular figures so columns still align. Two variable files replaced nine static ones.
- **Scale:** `--step--2` to `--step-8`, fluid. Use a step token, never an ad-hoc `font-size`.
- **Glass:** `.glass` is five stacked effects — low-alpha tint, backdrop blur + saturation, a bright top rim and dark bottom rim (thickness), a specular sweep, and a floating shadow. Used **selectively**: nav, buttons, feature panels, overlays, modals, footer. Dense tables and long forms use `.panel` (opaque) because glass hurts sustained reading. There is a `@supports` fallback to a solid surface.
- **Atmosphere:** four large orange masses drift and breathe behind every page, animated on `transform`/`opacity` only. `.atmos__veil` is what keeps white body text above AA over a saturated orange peak — do not remove it. Motion stops entirely under `prefers-reduced-motion`.
- **Themes:** coordinated dark and light, `prefers-color-scheme` respected, manual toggle persisted to `localStorage`, applied by an inline head script before first paint so there is no flash. `--text-on-brand` is **dark ink in both themes**: white on `#FF7034` is only 2.76:1 and fails AA.
- **Hero interior** pins dark-theme tokens because the photograph is dark in both themes. Note it re-declares `color: var(--text)` — descendants inherit `body`'s *computed* colour, so redefining the token alone would change nothing.

### Google Analytics is live, and it was three parts with no switch

**`G-4KPG5PZK0Z`**, account Sue's Angels FC, a web stream already pointed at
`https://www.suesangelsfc.co.uk`, created at some point and **never tagged**.
The consent choice, the CSP allowances and a suite note saying "the day the
club set `SA_GA_ID`" were all in place, and **nothing anywhere set it** - the
club could not have turned analytics on without a developer, and every check
passed throughout because each asked whether its own part worked rather than
whether the chain did. That is the field-with-no-reader fault read backwards:
a reader with no field.

- **The switch is `gaId` in `src/data/runtime.json`**, emitted as
  `window.SA_GA_ID` by `build.mjs` only when it matches `/^G-[A-Z0-9]{4,}$/`,
  so a half-pasted value leaves the banner offering three choices rather than
  advertising a fourth that cannot work. A measurement ID is **public by
  design** - it names a property and grants nothing - so it belongs beside the
  anon key, not in Vercel's environment.
- **The checks build the string the build builds**, rather than grepping for
  the feature, because a grep passes on a shipped file where the ID is empty
  and the global is correctly absent, which is exactly how the gap survived.
  The probe that bites is an ID configured but not rebuilt.
- **It is off until a visitor opts in**, which is the law and not a
  preference: the club's own statistics are exempt and on by default, and a
  third party receiving data is not. **So GA will always see a fraction of
  what the club's own screen sees, and the club's own figure is the better
  one.** GA earns its place for Search Console and Ads, not for counting.
- Verified end to end on the live site: the tag loads only after a saved yes,
  the collect call reaches `region1.google-analytics.com`, and GA's realtime
  shows the visit.

## Data layer
Supabase project `hvbquuvxcswylyguplfb`. All seven content tables share the shape `{ key text primary key, data jsonb, updated_at timestamptz }`:

`matches` (38) · `fixtures` (1) · `team_badges` (0) · `player_photos` (30) · `articles` (5) · `gallery` (7) · `recognition` (4)

Counts as of the snapshot in `src/data/recovered-live.json`, 25 Aug 2026. **They move whenever the club saves, so read the snapshot rather than this line** - `python3 -c "import json;d=json.load(open('src/data/recovered-live.json'));[print(k,len(v)) for k,v in d.items()]"`. Three of the seven had drifted here before anybody looked.

Plus private `enquiries` and `supporters`.

`player_photos` is a general blob store, not just photographs: it also holds `roster:*`, `coach:*`, `donate:config` and `sponsor:*` records.

`sponsor:partners` is the club's partner list, one row holding the ordered list because the order is the billing order. See `src/lib/partners.mjs`.

**A tag is stored EITHER as a bare name or as `{name, role}`.** The tagger writes the second the moment it knows anything beyond the name, and both shapes are in the database. Reading only the first is what put the literal text `[object Object]` under 624 gallery photographs and into their alt text. Everything reading a tag goes through `tagName()` in `src/templates/gallery.mjs`.

### Security posture
- **Anonymous:** may read the seven content tables, may INSERT into `enquiries`/`supporters`, may do nothing else. Verified: content writes return 401 or affect zero rows; `enquiries`/`supporters` SELECT returns `[]`; storage upload returns 403.
- **A `200 []` from an anonymous read of a private table is the policy working**, not an empty table.
- **A bare `204` from PostgREST means the statement ran, not that rows changed.** Use `Prefer: return=representation` to see how many rows a write actually affected. Reading 204 as "write succeeded" produces false security alarms.
- **That header is for ADMIN writes only, and using it anonymously produces the opposite false alarm.** Returning the new row needs a SELECT policy on it, and anon has none on `enquiries`, `supporters` or `band_views` because they are write-only by design. So `Prefer: return=representation` on an anonymous insert fails with `42501 new row violates row-level security policy`, which is indistinguishable from the insert policy being missing. It cost a day: three tables were declared broken and the club told its contact form had been recording nothing, when the same insert with `return=minimal` returns 201 and always had. `sbInsert()` sends `return=minimal` and the suite asserts it, because that is the club's lead capture.
- `migrations/002_admin_role_and_rls.sql` replaces the client-side `adminEmail` comparison with an `admin_users` registry plus an `is_club_admin()` SECURITY DEFINER predicate, and re-grounds every write policy on it. **It is inert until an administrator row is inserted** — see the footer of that file. `003` rolls it back without destroying the roster or audit history.
- The Supabase **anon/publishable key is designed to be public**. Never put a service-role key in `src/data/runtime.json` or anywhere the generator can reach. The test suite fails the build if `service_role` appears in shipped output.

## Control panel
`/control.html`, with `control.js` and `control.css`. Auth via Supabase Auth REST directly — no SDK, no in-browser Babel. Reached by typing **angels** anywhere on the site, which is a doorway rather than a lock: everything that actually protects the club's data is server side.

Modules: dashboard, fixtures, results and reports, squad and staff, player photographs, news, gallery albums, cover pictures, home page banner, photo tagging, video and interviews, recognition, league badges, sponsors, donations, sponsorship pipeline, inbox, settings. Each heavy one is its own file in `src/admin/lazy/`.

### Getting in at all

The panel had **one** way in - an email and a password - and no way back from a
forgotten one. There is no reset link on the screen, so the answer was the
Supabase dashboard, which is a developer's tool and not the club's. A sign-in
screen with one route and no recovery is a club that cannot publish a result.

- **It leads with a link to the club's own address** (`POST /auth/v1/otp`,
  `sendLink()` in `00-store.js`). The password is still there, one press behind
  **Use a password instead**, because a route that depends on mail delivery
  alone is one queue away from the same bind. Two routes, neither of them the
  only one.
- **`create_user: false`.** The club word is readable in a shipped file, so a
  link that created the account it emails would be a way of minting Supabase
  users from the front page. The link works for an address that is already a
  user and for no other.
- **The answer says nothing about who exists.** "If that address can sign in,
  the link is on its way" is the same sentence whatever the address, so the form
  cannot be used to find out who the club's administrators are. Only the two
  faults the reader can act on are distinguished: too many tries, and Supabase
  not answering.
- **GoTrue returns the session in the URL FRAGMENT**, which is also the panel's
  own router. So `fromLink()` reads the tokens, stores the session and
  `history.replaceState`s them off the address before anything routes, or the
  panel opens on a screen called `access_token=ey...` and the tokens sit in the
  address bar for anybody looking over a shoulder.
- **The fragment does not carry the user**, only the tokens, and the panel
  needs the account before it can ask the database whether it is an
  administrator. A `GET /auth/v1/user` that refuses leaves nothing stored: a
  session saved against a user that could not be read is a panel that looks
  signed in and cannot write.
- **Checked by rendering the screen and recording the fetch**, not by grepping:
  what the link posts, where it says to come back to, that a fragment signs the
  club in, that the address bar is cleared, and the negative - a 401 from
  `/auth/v1/user` stores nothing. Two probes: letting the link create accounts,
  and leaving the tokens in the address bar.
- **One setup step is the club's**, not code's: `https://www.suesangelsfc.co.uk/control.html`
  has to be in Supabase -> Authentication -> URL Configuration, or GoTrue sends
  the reader to the Site URL and the fragment never arrives.

### It is split, and it has to stay split
`control.js` shipped all thirteen modules to somebody who opened one, and its budget went 16 → 18 → 24 → 30KB in a single sitting for that one reason. Now:

- `src/admin/*.js` is the shell: the store, the helpers, the router, and the light modules. It publishes `window.CPM` (the module registry) and `window.CPU` (the helper set).
- `src/admin/lazy/*.js` is one module per file, emitted as `control-<name>.js` and fetched the first time its panel is opened. `CHUNK_OF` in the shell maps a panel to its chunk; the build stamps hashed URLs into `window.CP_CHUNKS`.
- **A new panel goes in `lazy/`.** Adding one to the shell means everybody downloads it forever.

The panel's stylesheet was `src/styles/70-control.css`, inside `sa.css`, so every visitor to the website downloaded the whole panel's styling to render a page that cannot show a pixel of it. It is `control.css` now, linked by `control.html` alone. `sa.css` 24 → 19KB gzipped.

### What was typed survives a failed save
The panel knew when a screen was dirty and warned before the tab closed, and that warning was live on **exactly one screen**: `95-home.js` is the only module that ever calls `U.dirty`. Every other editor - the match form above all, five tabs and forty fields filled in on a phone at the side of a pitch - could lose the lot to a dropped connection, an expired token or a stray refresh, in silence. `render()` says so out loud: "whatever was unsaved is gone".

A warning is not a save. The shell keeps a **draft of every editor as it is typed**, in `localStorage`, and offers it back on the way in. Held generically in the shell for the same reason `setDirty` is: thirteen modules that each have to remember is thirteen chances to forget, and the one that forgets is the one that loses a match report. A delegated listener sees every field in every editor, including screens not written yet.

- It stores **field values, not the record**, so it needs to know nothing about what a match is.
- It will only offer a draft back to a form of the **same shape** - the signature is the ordered field identities - because a form changed since would have the values poured into whatever fields lined up.
- **Offered, never applied.** Restoring silently would overwrite the database with something the club may have abandoned, before they had seen either.
- **Passwords and file inputs are never captured.** One cannot be stored, the other cannot be restored from a string.
- A draft **expires after seven days**, and a full or blocked `localStorage` cannot take the panel down: a safety net that throws is worse than none.
- It clears when `CP.upsert` **actually writes** - the store has already counted rows through `verifyWrote()`, so it is not a 204 being read as success.

`control.js`'s budget went 11 → 12KB for this, deliberately and once. The obvious saving is to move the dashboard (12KB of source) into `lazy/`, and that is **not** the answer: everyone lands on the dashboard, so making it lazy saves nobody a download and turns one request into two before the first screen draws. It is in the shell for the same reason the draft code is.

### The hint under a field is part of the field
Every editor writes its own markup - there is no shared field builder - so each puts its explanation in a `.cp-note` beside the control and none of them associates the two. The sentence saying what a field does and what it changes on the website was reaching sighted users only. The shell wires `aria-describedby` after every render, generically, for the same reason it holds the drafts.

**The class it looks for is `field__hint` or `cp-note`.** It looked for `cp-note` alone at first - the class for a note about a whole SECTION - while every one of the panel's 25 field hints carries `field__hint`. The wiring ran on every render and attached itself to nothing, and the suite passed throughout, because the check asked whether the mechanism existed rather than whether it caught anything. Found by opening the panel in a browser and reading the attribute off a real field, which is the only thing that could have found it.

**A dialog is not inside the panel body.** `wireHints` runs on what a module draws into its panel, and the biggest form in the whole panel - the match editor, 69 fields and 14 hints - is appended straight to `<body>` after that render. So the screen with the most explaining to do had none of it reaching a screen reader. A `MutationObserver` on **body's direct children only** catches it; watching the subtree would run on every keystroke that redraws a row. 0 → 10 fields described in the editor.

**A RUN of them, not just the first.** `aria-describedby` takes a list, and the match notes field carries two paragraphs: the explanation, and a live gauge saying how much has been written. Only the explanation was ever announced, so the half that changes as you type reached nobody. The run stops at the first element that is not a hint, which is what still keeps a field from picking up a sentence belonging to the next one.

**And the class has to mean what it says.** Three notes in the match editor carried `field__hint` while describing a whole block - the trialist panel, the substitutions list, a status line beside a button. They are `cp-note` now. "Every field hint is announced" was true before only because those three were never going to be announced by anything.

**Only the element immediately after the field**, never a looser lookup. The first version fell back to "the first `.cp-note` among my siblings", so a field with no hint of its own picked up one belonging to a field further up the section: a match-notes textarea was described to a screen reader as "Shown on the results page". A wrong sentence read with total confidence is worse than the silence it replaced, and the suite's check for this is the negative one.

The panel also carries `aria-busy` while a screen fetches its chunk and reads the database. A spinner is a picture; `aria-busy` is the same fact said out loud.

Two things an audit of this claimed and got wrong, both worth not re-checking: the toast container has carried `role="region"` and `aria-live="polite"` since it was written, so saves have always been announced; and 15 of the 16 labels with no `for=` wrap their own control, which is valid.

### How the club adds a sponsor

Two different things, and the screen never said which was which.

- **Sponsorships** are the small things sold during a season, one at a time: the match report, the match ball, Player of the Match, a player's season. They live in the database, **Record a sponsorship** adds one, and `report.mjs` and `player.mjs` print the credit. This always worked.
- **Partners** are the businesses on the shirt and across the sponsors page. These were in `club.mjs` and **could not be added at all**. The panel explained why at length: the logos are contractual assets, changing one is a deliberate code change, "it is on purpose". That is true of the logo **file** and of nothing else on the record. The name, the tier, the trade, the blurb, the placements and the links are words. The club changed its main kit sponsor for 26/27, which under that arrangement meant finding a developer, and the one screen called Sponsors had no answer to "how do I add a sponsor?".

`src/lib/partners.mjs` is now the one list, editable in **Control panel → Sponsors**. The logo is uploaded like a badge and kept as a PNG so a transparent mark stays transparent.

**There were two lists and they had already drifted.** `SPONSORS` is the home page logo strip and `PARTNERS` the sponsors page; they hold the same four businesses in the same order, and two are named differently on the two pages ("Sporting Solutions" against "Sporting Solutions Ltd", "Staines Rugby" against "Staines Rugby Club"). A fifth, HLO, is in the strip and has never been on the page, which nothing recorded as a decision. One record per partner now, carrying **where it appears** rather than being duplicated per place: `onStrip`, `onPage`, and a `short` name for where the logo is the content and the text is only read aloud.

- **The baseline reproduces both pages byte for byte**, drift included. Correcting a partner's name on the live site is the club's decision, not this file's; what changed is that the disagreement is visible in one place where somebody can settle it. The suite asserts the strip and the page still equal the two code lists exactly.
- **Absent, empty, and full of nameless entries all mean the code baseline.** A club that has never opened the screen gets the pages it has today. An empty record is not a club with no sponsors.
- **A new partner appears in both places unless told otherwise**, which is what somebody adding a sponsor expects. The home strip shows the first four; the order is the billing order and the panel says so under the table.
- **The partner prose rides with `control-content.js`, not the shared seed.** Each partner carries a paragraph, their placements and their links; putting that in `control-seed.js` pushed it 0.8KB over its ceiling for somebody opening the Inbox. Same lesson as `homeBands`, caught the same way, by the budget, the first time the data was added.
- A link pasted without a label is named from its host, so a partner's Instagram is not published as "Website".

**The pointer to the pipeline carries a figure.** "Chasing the ones that are not" was a whole section whose only content was that the pipeline is a different nav item, which is a nav item doing an impression of a screen. It reads the pipeline's own row and says how many prospects and how much is committed.

### The panel title was the whole nav button

It read the button's `textContent`, and the button holds the count badge. `setCount` writes the number and then **hides** the span, and a hidden span is still in `textContent`, so the Fixtures screen was headed **"Fixtures 0"** and the Inbox "Inbox 0". A screen titled with a stray digit reads as a counter that has broken. The label has its own class and the title is read from that.

**The fixtures list comes before the form.** The screen is called Fixtures and opened on a six-field form with what is actually coming up below the fold. Adding a fixture happens a handful of times a season; looking at the list is why anybody opens the screen.

### Who a match can name

Two rings, one gate, and **every player dropdown on the match form goes through `offer()`**.

- **club** — anyone at the club on the match's date. The ring for *building* the sheet: the eleven and the bench.
- **match** — the men on the team sheet, and nobody else. Everything after the sheet is a claim about *this match* (he scored, he was booked, he kept goal, he wore the armband) and none of it can be true of somebody who was not on it.

`control-match.js` works out who was at the club that day and does it well. **The failure was where that answer was asked for.** Counted in a browser against real data: **one dropdown of the nine was filtered.** The eleven's picker is repainted once the dialog is in the document, so it reads the date field; every other picker is built as a string *before* the dialog exists, so `matchIso()` finds no date field, returns `''`, and the filter waves everybody through. The bench offered 44 names where the eleven's offered 34. Same shape as the field hints: a correct mechanism attached to almost nothing, its tests asking only whether it existed.

- **The team sheet is the gate for the whole match.** Under match scope, the Shepherd's goal credited to a man not among the fourteen could not have been entered.
- **An empty sheet narrows nothing**, so match scope falls back to club scope and the goals can still be typed before the team sheet.
- **Whoever is already stored is always offered**, however the rings fall, or opening an old record would blank its captain on the next save.
- **Everything downstream of the sheet is repainted when the sheet or the date moves** (`afterSheet()`), so a substitute named on tab two reaches the scorer dropdown on tab three without a reload.
- **The ring is explained once per pane, not once per field.** The first version printed the same sentence under all five pickers on Cards and keeping; five identical explanations reads as a template misfiring and buries the hint that *is* specific to the field. Each picker keeps only its own count ("14 to choose from").

### Does the record add up?

The form asks for the same match twice — a scoreline on the first tab, the goals on the third — and never compared them. **Two of the archive's thirty-five played matches disagree with themselves**: Shepherd's away credits a goal to a man not on the sheet, and FC Porto of London a yellow card (that second one was found by the check, not by reading the data).

Neither is a save to refuse. A result typed at the side of a pitch is worth having before the detail is known, so it **says so** — above the tabs, on every tab, until it is fixed or knowingly saved: an eleven that is not eleven, no team sheet at all, a scoreline that disagrees with the goals listed, and anybody named in the match who is not on its sheet. The suite runs the same three questions over everything published and fails if a third arrives.

**Each tab carries what it holds** (`11 + 3`, `5`, `written`). The only way to find out whether the cards had been entered was to go and look at all five, and the commonest way to record a match badly is to stop before the end.

**The record checker was being handed half a record.** The dashboard asked it
about `m.data`, the stored row, and a stored row carries neither the kind of
result nor the score: both live on the seeded match, which is the site's own
merged view. Two consequences, and the first is the one the club noticed.
**Three walkovers were reported as matches with no team sheet** - Shepherd's
Tuesday, Catania and Old Freemen's, the three that make the 54 points - because
`matchProblems` returns early on a walkover and never saw one. The club was
being asked to write team sheets for three matches nobody played. And the
scoreline question could not run at all on any match whose score was never
typed into the panel, which is most of the archive. Seeded facts first, stored
second, so a record the club has since edited still wins on the fields it owns.
Not a second copy of the walkover rule: the rule was always there and was being
given a record with the answer missing. **Eight flagged matches became none**,
and the harder question found nothing new.

**A friendly is not asked for a team sheet.** Not a relaxation of the rule, a
correction to it: appearances, goals and every career figure the site
publishes are counted from **competitive** matches only, so a friendly's
eleven is credited to nobody however carefully it is entered. Proved before it
was written - adding the eleven to the BPR friendly of 30 August moved the
stats page not at all, left career appearances on 351 and did not change the
pre-season band by a single name. The archive's count of matches with no team
sheet goes from eight to **three, all competitive**, and the other five stop
being a job nobody needed to do. **Everything else about a friendly still
counts**, because the rest of it is published: the goals show on the match page
and in the pre-season band, so a scoreline disagreeing with them is a real gap
there as much as anywhere. The editor had to start passing `competition`
alongside the record, or the same match would have been clean on the dashboard
and flagged on the form.

**A man who did not come on cannot have scored.** A second question, and a different fault from the one above: he *is* on the sheet, and the sheet says he watched. The bench's `on` field came after the archive, so every historical substitute reads as unused, and **thirteen credits across eleven of the thirty-five played matches** go to one. It shows on the website: William Clark has seven goals from two appearances, because appearances count starts and he came off the bench for five of them.

**Asking the same question about the armband and the Player of the Match found a third bad record.** Old Freemen's, 19 Oct 25: a captain who is not on his own team sheet. Two of the three were found by the check rather than by reading the data.

**The questions are asked, not grepped for, and they are asked of everything.** They used to live inside the editor, reading the form's own fields, and that had two costs. The suite could only assert they EXISTED, by regular expression over the shipped file - and a rule can pass a regular expression while being applied to nothing, which is exactly how one player dropdown of nine came to be the only filtered one. And the dashboard could not ask them at all, so a record that disagrees with itself could only be found by opening it; nobody opens a match from October to check it.

They are one pure function over a record now, **`src/admin/05-record.js`**, shared by the form and the dashboard, and the suite hands the shipped function crafted records.

**Asking the stored record rather than the form found two more.** An assist at Brockwell and one in the Woking cup tie, credited to men on neither the eleven nor the bench. They were invisible because the form asks about `goals[].assist` and the flat `assists` array is derived on save, so it is on no tab: *a question asked of the screen can only cover what is on the screen.* The form takes the orphans too now.

**The archive, named rather than counted:** five men in a match on no team sheet for it (`r20251005-brockwell-h`, `r20251019-freemens`, `r20251207-woking-cc`, `r20260301-shepherds-a`, `r20260517-portolondon-drt`), eighteen matches crediting an unused substitute, seven with no team sheet at all, and one whose scoreline and goals disagree (`r20260816-brentford`). `<=` passes when a check finds *fewer*, which is what a weakened check looks like, so each is asserted by name. The club fixing one in the panel is expected to fail the check and to be settled by striking a line out. **The dashboard counts them on the screen the club lands on**, with a button to the results list.

### Who came on, and for whom

The sheet recorded that a starter went off (`subbedOff`) and that a substitute came on (`on`, `onAt`), and **nothing joined the two**, so the match page said so in words: *"Sunday-league match returns do not record minutes or substitutions, so neither is shown rather than estimated."* From 26/27 the club records the pair. `src/lib/subs.mjs`.

A substitution is one event, `{minute, off, on}`, and the record is a list of them.

- **A man can come back on.** Sunday league runs rolling changes, and the old shape could not express one at all: `subbedOff` and `on` are one boolean each, so a player is one thing or the other for the whole match. Two events say it exactly — off at 62, on at 78 — and both are true.
- **He is not then "the man who came off".** `wentOff()` drops anybody whose last event was coming on, because he finished the match on the pitch and that is what the page means.
- **Each row's dropdowns are walked forward through the list**, so they offer who was actually available at that moment: you can only take off somebody on the pitch and only bring on somebody who is not. That makes a return offerable with no special case, because a man taken off is off the pitch and so is back in the second list.
- **`subbedOff` and the bench's `on`/`onAt` are derived from the list on save**, never typed twice, so anything not yet taught about `subs` still reads the match correctly.
- **Reading backward, nothing is invented.** A match saved before this opens showing what *is* known — he came on, at this minute — with the man he replaced blank rather than guessed, and the suite asserts the archive is never given a pairing it never held.
- **The note only appears where they are genuinely absent.** A sentence saying substitutions are not recorded becomes false on the first match that records one.
- **An unminuted substitution is not minute zero.** Same trap as the assist pairing; it sorts to the end.

### An empty minute is not minute zero

An assist is a field **on** the goal; the flat `assists` array is derived on save. A record written the old way is carried forward by pairing each goal with an assist in the same minute by somebody else — and that rule tested `minute != null`. **The archive's minutes are mostly the empty string**, which is not null, and `Number('') === Number('')` is `0 === 0`, so every goal matched every assist and took the first one every time, so it matched the *same* one.

Opening the Shepherd's match and pressing **Save** rewrote it with one man credited for all five goals and the four real assisters kept on the end as orphans: **five assists in, nine out, one of them quadrupled.** Nobody had to do anything wrong; opening a record and saving it was enough, and the form gives no sign of it because the flat list is on no tab.

A minute has to *be* one, and an assist comes out of the pool once used. Whatever is left in the pool is exactly what never paired — a truer definition of an orphan than asking the goals afterwards, which compared on minute again and so counted the same assist twice. `carryAssists()` is at module scope **because a rule that can silently multiply the club's assist record is one the suite has to be able to run on its own.**

**And it multiplied them anyway, a different way.** A record saved by this form holds each goal's assist twice: on the goal, and in the flat list derived from it. Nothing took the second copy out when the record was opened again, it paired with nothing because the minutes were blank, and it was kept as an orphan and written back beside a freshly derived list. Every save added the goals' assists once more: the Three Little Birds match of 6 September 2026 reached **eight assists for two goals** in one evening of edits, and the site published four each for Charlie Dunkley and Jon Lloyd. A goal carrying its assist now takes its own entry out of the pool first (by `forGoalBy` where the entry has it), and **an assist has to belong to a goal**: orphans are kept, but never more of them than there are goals without an assist. Every stored match in the archive already satisfied that, which is what made it safe. The site applies the same rule where it reads stored matches (`reconcileAssists()` in `stats.mjs`), so an inflated record publishes correctly without anybody re-saving it, and the suite holds the two copies to agreeing on every stored match.

### One spell is one line

A starter took ninety-five pixels: his name in the smallest type on the screen, a full spell block underneath (which half, where, what he was asked to do, a remove button) and a centred orange "Add where else he played" under that, eleven times over. A thousand pixels of scrolling to read eleven names, with the name the least visible thing in its own row, and eleven position dropdowns starting at eleven different x positions because the name column was as wide as the name.

Almost nobody moves. **One spell in the first half means he played there all match**, so the half is not a fact about him and the remove button has nothing to remove: both come off, the row is one line, and moving him is a quiet link away. **Only when the half is the first** — a single spell recorded as the second is a fact somebody entered, and hiding it would be the form disagreeing with the record.

The eleven's count moved into the label it counts, too. It sat in a flex row beside the picker, and the picker carries a hint and a collapsible trialist row, so the one number that matters was pushed to the bottom of a 90px block and printed level with "Somebody on trial?".

### The match form is split, and how it was made safe
`control-match.js` was **15.9KB gzipped of a 16KB budget** - the largest chunk in the panel and the most-opened - because the two LIST screens shipped the whole five-tab editor to anybody reading a table. It is now **4.9KB**, with the editor in `control-matchedit.js` (11.9KB) fetched the first time somebody opens a match.

The seam was never the problem. The blocker was **state**: `openMatch` read 23 module bindings and REASSIGNED six that the lists also read (`SQUAD`, `TRIALISTS`, `STATUS`, `nameOfNum`, `spellsByNum`, `benchDetail`). A binding reassigned in one chunk leaves the other holding the old array, and the two drift apart in silence rather than failing. They are properties of **`window.CPMSTATE`** now - one object, shared by reference, mutated by property and never replaced - so reassignment becomes property assignment, which every holder sees.

- The lists keep the 8 helpers they also use and hand them over on `window.CPMH`. One date parser, not two that can disagree.
- The editor takes everything else from `window` and publishes `window.CPME.openMatch`. The three call sites go through `U.chunk('matchedit')` first, the same pattern the report writer already used.
- `M.fixtures` and `M.results` never move. The first attempt swallowed `M.results` into the moved set because the definition scanner did not recognise `M.x = function` as a boundary, and everything between `openMatch` and the next `function` was absorbed.

### The panel can be loaded outside a browser
`src/test/harness.mjs` is the panel's first runtime coverage of any kind. The suite was static analysis over generated output and the panel sits behind a Supabase sign-in, which is precisely why the split sat undone: 1,500 lines could move and nothing would say a word until the club tried to record a result.

**No chunk touches the DOM at load** - every one declares its helpers, registers its modules and waits - so a chunk loads against plain stubs (`CP`, `CPU`, `SA_SEED`) and can be asked the questions that matter: does it register what it should, do two chunks share the same state object, does a mutation in one show up in the other.

### And now it is rendered
That harness stops exactly where the bugs live. Every panel defect found in the last month was found by a person opening a browser: **one player dropdown of nine was filtered**, the **field hints attached to nothing** for weeks, a screen was headed **"Fixtures 0"**. Each had a check beside it asserting that the mechanism existed, and static analysis cannot tell any of those from working code.

`src/test/panel-render.mjs` boots the shipped `control.html`, `control-seed.js`, `control.js` and the lazy chunks - through the shell's own `need()`/`load()` path, so `CHUNK_OF` and the hashed URLs in `CP_CHUNKS` are exercised rather than supplied - and renders **all twenty-one screens twice**: against the archive, and against seven empty tables. Only the network is stubbed.

**The old caveat still holds and is kept by REFUSING, not by staying away.** A half-built DOM that answers wrongly is worse than none, so `src/test/dom.mjs` throws on every selector, API and construct whose behaviour would differ from a browser's. `getBoundingClientRect` throws because this DOM has no layout; `getComputedStyle` throws because it has no cascade; `<tr>` directly inside `<table>` throws because a browser inserts an implicit `<tbody>` and this does not. Capture-phase listeners are **implemented**, not stubbed, because the draft saver and the validity marker listen on `document` in the capture phase and would otherwise have reported themselves working while storing nothing. `script.src` is a reflected attribute for the same reason: the shell loads a chunk with `s.src = '...'`, and an ordinary JS property would be invisible to `getAttribute`.

What it can now prove, none of which was checkable before:
- **The team sheet gates the whole match.** Fifteen men on the sheet, and captain, Player of the Match, keeper, every scorer and every assist offer exactly fifteen - while the pickers that BUILD the sheet still offer the whole club.
- **A substitution can only take off somebody on the pitch**: the off list grows down the rows and the on list shrinks.
- **A draft round-trips** from keystroke to `localStorage` to the offer back to the values restored, and a `localStorage` that throws on everything cannot take the panel down.
- **Three renders leave one set of listeners**, which is what `cloneNode(false)` is for.
- **Every control has a name, every aria reference lands**, table headers are scoped, nothing jumps the tab order.

**A probe that stops firing must fail the run, and for a while it did the opposite.** `bust()` throws when its pattern is not in the shipped file, and that throw landed inside the shell's own script-loading path, which turns any failure into *"This section could not be downloaded"* and carries on. So a probe aimed at `showOnly="squad"` - a name the minifier renames - found nothing, threw, produced an **empty panel**, and the check written as *"did the list change"* compared nought visible rows with nought rows and passed. The probe had silently stopped testing anything and the suite reported all 3,712 checks passing. Two fixes: `boot` records every chunk that would not run and **`openPanel` refuses to return while one is outstanding**, so the failure is loud wherever it happens; and a probe is aimed at the minified SHAPE (`/,(\w+)="squad",/`) rather than at a name the minifier owns. Every probe check also asserts it had rows to look at, because `0 === 0` is the shape all of these pass on.

**Every check has a mutation probe**, and `bust()` refuses to be a no-op: a probe that silently changes nothing reports the check as weak when the check is fine. Writing them found a check of mine measuring the wrong thing - counting database writes after three renders passes whether the listeners stacked or not, because the button validates before it saves. It counts listeners now.

### How the editors work
- Authorisation is the **database's** answer, surfaced in the UI. A non-registered account is shown as read-only rather than hitting a policy error.
- **Every editor is a form.** They used to be raw JSON textareas, defended on the grounds that a lossy form would drop fields the website reads. The premise was right and the conclusion was not: each form starts from the record as it stands, changes only the fields it covers, and writes the rest back untouched, so a JSONB shape it has never heard of survives being edited by it. A **Raw** button is still one click away on every record.
- **Row keys are never shown.** `r20260201-bpr` is a database format, not a name for anything.
- **Positions are one list**, `src/lib/positions.mjs`: twenty-nine places with a full name, a group and a place on the pitch, and nineteen **roles** in their own list, each naming the positions it attaches to. A team sheet records both (`positions: ['ST'], role: 'F9'` is a striker playing as a false nine), and everything derived from where somebody stood reads `positions` alone. Changing a position clears a role that no longer attaches to it. It was three lists that disagreed (21, 26 and 22 codes), so team sheets in the archive using RDM and LAM printed as raw codes on a player page. Full names everywhere text is read; the short code survives only on a pitch diagram, where it carries a `<title>`. The suite fails if a code in any stored team sheet has no name, or if a marker is silent.
- Every section ends with **where its content shows on the website**, with a link - **or it is a named exemption in the suite**. 18 of 42 sections made no claim at all, which is not the same as being exempt; it is just quiet. Two of them genuinely published and now say so (Fixtures to come → `/fixtures.html`, The founding staff → `/coaches.html`). The other 15 publish nothing - the dashboard reports on the site rather than being part of it, settings and the audit trail have no page, the sponsorship pipeline is private by design, matchday assembles what other screens publish - and they are listed in `PUBLISHES_NOTHING`, the same device as the six pages with no outbound citation: **adding to the list is a decision, not a way to silence a check.** A new section with no `where:` fails until it is linked or argued for.
- A fixture that has been played has **Enter result**: it opens the match form pre-filled and saving clears the fixture, so the site cannot list a match as still to come under a report of its own score.
- The match form is five tabs, players are picked from dropdowns, and the pitch draws the shape from the positions given to the eleven.
- **The report writer is its own chunk**, `src/admin/lazy/15-report.js` → `control-report.js`, fetched when Build the report is pressed and by nobody else. It was inside `control-match.js` and was most of the reason that file reached 17KB. Two ways to write one, and **the panel always says which it used**:
  - **Written.** `/api/claude` gets the facts, the coach's notes and the club's house rules. `ANTHROPIC_API_KEY` is set on `sue-angels-fc-b469`.
  - **Composed.** Arranged in the browser from the facts alone, threading the notes through by time and by player name. No key, no network. This is the fallback for a missing session, a missing key, an over-long prompt, no network or a 500, so the button can never do nothing.
- It also knows two things no tab on the form holds: **how the club has done against this opponent before**, and **where the match sits in a run of pre-season friendlies**. Both are counted from the match list the panel already ships, walkovers carrying no goals exactly as the site counts them, and the suite reconciles the head-to-head against the site's own figures for every opponent.
- It invents nothing either way: a goal with no minute does not acquire one.
- **A goal carries what it was struck with, where from, what the ball was doing, and who made it and how.** The vocabulary is `src/lib/football.mjs`, following Opta's qualifiers, and it is shared by the panel, the stats engine and the pages so they cannot describe the same goal differently. The assist is a field ON the goal; the flat `assists` array is derived on save so everything downstream keeps working. Goalkeepers have saves. All of it surfaces on the player profile, with a line saying how many of his goals the detail actually covers - **and for months it surfaced on none of them.** `pf-how` is the band that publishes it and it appeared on **0 of the 47 profiles**: it reads `pr.byFoot`, and `pr` is `playerProfile`, which has never returned any of those tallies - they are `playerStats`' own, on the squad row. Every bar came out at nought, `detailBars` correctly refused to draw an empty chart, and the whole section vanished. A reader with no field, which is the one fault this file has written down in both directions and had never caught in this one. **Nothing failed, because every check about the band asked whether it EMPTIES itself when the detail is taken away** - and it did, perfectly, on every page, for the wrong reason. The questions now are the other ones: is it there for every player whose goals the club detailed, does every figure in it equal the record, is the coverage line printed where the detail is partial, does a keeper's saves reach his own page, and is the band still absent where there is nothing to say. Five probes, each turning one of those red.
- **Winning the foul is an assist.** `wonfreekick` and `wonpenalty`, distinct from taking one (`freekick` is "from X's free kick"; these read "after the free kick won by X"). The club asked to be able to record it. **This note used to cite Leon Burnett's third assist of 26/27 as a free kick he won at Junction Elite, and no match record says that**: the stored goal is Ade Owolana, 30 minutes, left foot from outside the box, assisted by Burnett with type `freekick`, which is Burnett TAKING it. The claim started as a line in a data note, was copied into here and into `football.mjs`, and was later quoted back as evidence about how the goal happened. The club has confirmed its own figure of four, all four ordinary assists, so **the override in `league-eight-2627.json` is Full-Time counting one fewer, not a type the form could not express**. **`wonpenalty` was first used on 27 SEPTEMBER 2026, not 6 December**, and this note said the later one: Andrew Allen won the penalty Leon Burnett scored in the 7-1 against Barnes Stormers, ten weeks before Jon Lloyd won the one Ade Owolana scored at Bristol City (London) Supporters. Both are real and the club credits an assist for each where Full-Time will not; the date was wrong because it was written from the match being worked on rather than read off the record. Found by asking the archive for every assist carrying the type, which is the question that settles it: `grep` the record, never the note. `wonfreekick` has still never been used. **The panel is not told about new types** - its dropdown is built from `VOCAB`, the same list the site describes a goal with, so what can be entered and what can be published cannot drift apart. Note that official stats do not award an assist on a penalty won or an own goal forced, so the club's figure and Full-Time's will differ by design.
- **Nobody assists his own goal**, asked in `05-record.js` so the form, the dashboard and the suite all ask it. `carryAssists` already refuses to PAIR a man's old-format assist with his own goal and does not cover this: here the assist is typed onto the goal, so there is nothing to pair and that rule never sees it. Barely reachable while an assist meant passing to somebody; reachable the moment winning the foul became one, because the man who wins a penalty and then takes it himself would be credited the goal AND the assist for it.
- **An own goal has no scorer and can still have an assist.** Stored as `{og: true, num: null}` in `goals` (and `{og: true, name}` in `opponentGoals`, parsed from `(og)` in the free-text box); the engine reads `g.og || g.num == null` as belonging to nobody's record. It carries none of the shot detail, because what it was struck with is a fact about the side that put it in, and the card says so. It DOES carry its assist: the cross nobody else got a touch on was played by this club, and the picker reads **Forced by**. `reconcileAssists` needed no change, because it walks every goal rather than only the ones with a number.
- **Share covers are drawn at build time and committed.** `npm run covers` writes `assets/covers/<id>.jpg` for every played match and every article, 1200x630, from the same records the pages are derived from: both badges either side, **VS** before a match is played and the score after, with home on the left the way the scoreline is written. Articles get the crest and the headline. 43 cards, 2.5MB. Before this every report shipped `og-match.jpg` and every article `og-news.jpg`, so a link to a win and a link to a defeat looked identical in WhatsApp. **The deploy cannot draw them** - Vercel's build has no browser - so the output is committed like the generated HTML, and a match published from the panel keeps the generic card until somebody runs the script. It degrades rather than breaking, and `npm test` prints how many pages are still on the generic card. Two Chrome details cost an hour: `--headless=new` hangs on macOS trying to open a display link, and without `--user-data-dir` a headless launch hands the URL to the Chrome already open and waits for a window that never appears. Chrome does not exit after `--screenshot` either, so the script polls for the file and kills it.
- **The panel is told which cards the build drew** (`SEED.drawnCovers`, keyed by match id and article row key). Cover pictures asked whether a record stored a `cover` and printed **None** otherwise, which was wrong for all 43 the moment the build started committing cards: 38 reports showed a red None while each was sharing its own card, and the bulk button offered to redraw every one of them over a committed file. Three states now - **stored** (a photograph or a card drawn in the panel, always wins), **drawn** (the build's card), **none** (the generic image, the only real gap) - and the dashboard tile counts the same way. The suite reconciles the seeded list against the covers on disk and against the pages that ship them.
- **A cover is drawn when the record is saved.** This was the last step in publishing that only a person could take: the build draws a card for every match and article, but the DEPLOY cannot, because Vercel has no browser. So `npm run covers` ran on a laptop or not at all, and a result recorded in the panel shared the generic club image until somebody remembered. **A step somebody has to remember is another way of saying it does not happen.** The two drawers moved out of the Cover pictures screen to module scope, publish themselves on `window.CPCOVERS`, and the match editor and the news editor call `ensure()` after a save. A record that already carries a cover is left alone - a real photograph beats a drawn card - and a failure to draw one never turns a saved match into an error, because the result is worth more than the picture. Driven end to end in the suite rather than asserted: the chunk must be fetched, the canvas drawn on, the card must carry the scoreline, and the cover must come back onto the record.
- **The dashboard still says when something is sharing the generic card**, for the records that predate this. 106 of the 108 pages ship a card of their own; the two that do not are the noindex panel and the news index, which is not an article.
- **Covers are drawn, not found.** Two badges, the score and the date for a match; the crest and the headline for an article. Canvas, in the browser, saved to the record and used as the share image. A real photograph always wins.
- The boot screen is **three breaths long**, and the three is the input:
  `TOTAL = BEAT*BEATS + 0.95`, so asking for a different number of breaths
  moves everything and nothing is typed twice. The shard spans are sized
  against the room BEFORE the breathing (`LAND`), not against TOTAL, so the
  badge is always assembled before it starts to breathe.
  **THE CSS OWNS HOW LONG A BREATH IS, AND THE JS HAS TO AGREE WITH IT.** The
  beat is a CSS animation and its duration was a hard-coded `.75s`, while the
  JS count was briefly made a fraction of TOTAL. At a 1.2s TOTAL that asked
  for "two beats" of 0.3s against an animation of 0.75s, so the badge showed
  **less than one actual breath** while the arithmetic reported two. Neither
  half was wrong on its own, which is why nothing caught it. The animation
  reads `var(--beat)` now and the script sets it from the same constant it
  counts with.
  **It went 3s -> 0.7s -> 1.2s -> three breaths, at the club's request each
  time.** 0.7s was 4.0x and the badge had to snap together with no breath at
  all; the club wanted the arrival back. Measured, same machine and server:
  4,049ms originally, 3,538ms now. The speed work that stands is the rest of
  the site, which the splash never touched: it runs on the home page alone.
- **The home page banner is pickable** and produces the same three widths the build does (640/960/1344), so the srcset and the preload hint stay true. Removing it restores the original.
- **The home page's running order is the club's**, in Control panel → Home page. **Seventy-five bands across seven areas**, each movable, each able to be turned off, written to `home:layout`. It was one line of `home.mjs`, which made it a decision from July that the club could not revisit: in August the promotion to League Eight was news while an empty League Eight table led the page. `src/lib/home-layout.mjs` is the single definition and it is total, never throwing whatever the record holds, because a deploy now runs the generator and a record that threw would fail the club's own publish.
  - **The seventy-five, by area:** *Happening now* (11) · *On the pitch* (10) · *The figures* (18) · *The people* (12) · *The club* (7) · *Getting involved* (8) · *The archive* (9). `HOME_BANDS` in `src/lib/home-layout.mjs` is the list; the panel is handed it by the build.
  - **The live page is 17 bands.** The club rearranged its own front page in the panel on 10 August and now hides 11 of the twenty it had, so the page is the 9 it kept plus the 8 archive bands that draw. The other 58 are off until switched on. Not because they are unfinished: the club had already arranged its front page, and bands arriving switched on would rearrange it without anybody asking. **Show everything** turns the lot on in one press.
  - **The archive nine carry no `off` flag, and that is the club's decision.** They were asked for, so they are part of the shipped order. The mechanism is the off rule read backwards: with no flag there is nothing to hide, the club's record predates all nine and does not name them, so they arrive published and the insertion rule places them at the bottom of the page, which is where an archive belongs. Turning one off in the panel writes it into `hidden` and still wins outright.
  - **`home:layout` cannot be written from a developer machine.** It lives in Supabase and only an admin login writes it, and hand-editing `src/data/recovered-live.json` is worse than useless because the deploy runs `npm run sync` first and overwrites it. Changing a default in `home-layout.mjs` is the only lever code has, and it is a change to what every site gets rather than to this club's record.
  - **An area is a panel device and nothing else.** The running order is still one flat list, because the page is one column. So the filter narrows what you can SEE and never what you can MOVE: an area's bands are not adjacent, so with a filter on the arrows come off and each row says why. Position numbers stay the real ones.
  - ***The archive* is a different KIND of band, not a different subject.** Every match, every season, every club played, the reports, the albums, the crest wall, what is in here, the grounds: these get longer with the seasons instead of turning over, which is why they are grouped away from the ones that go stale.
  - **Two bands carry a real form** (Get in touch, The monthly email). Both write to the table AND post the endpoint, the same double write the footer does, because a form that only emailed would record nothing while `RESEND_API_KEY` is unset. Their ids are prefixed (`hc-`, `hn-`) so they cannot collide with the footer's `ft-email` on the same page. The suite drives them in a headless browser: unique ids, no orphan labels, and an empty submit produces four validation errors without navigating.
  - **The hero is pinned** and is named as pinned in the list. It carries the page's one h1 and the next-match card, and a list of eight where the page has nine invites somebody to go hunting for a bug.
  - **The rail numbers down the page are derived from the published order.** They were typed at the call site, 1 to 8, which is correct for exactly one arrangement: hiding a band left the strip reading 04 then 06. A band that is hidden **or empty** takes no number, so `news` with no articles cannot leave a gap.
  - **The suite renders the page with everything on**, because the built files contain none of the off bands: twenty could ship broken and 2,800 checks would pass without reading a line of their markup, then break on the day the club switched one on. That block checks the split-CSS rule, every outbound link, the rail numbering, that a leaderboard numbers 1..n rather than by shirt number, and that each band empties itself when its source is taken away. Six mutation probes confirm every one of those checks goes red when the thing it guards is broken.
  - **A leaderboard's left column is a rank, never a shirt number.** Five of these bands put a small numeral beside a player's name, which is exactly the shape a squad number takes, and the site never shows those. The suite asserts the column reads 1, 2, 3 down the list.
  - **The panel is handed the band list by the build** (`SEED.homeBands`) rather than holding its own, so it cannot offer a band the site does not draw, and it is told which bands are currently empty so a switch never promises something the page will ignore.
  - **The panel says what each band costs, and what the running order comes to.** The cost of a band used to be invisible at the moment somebody flicked the switch: the only place it was computed was `npm test`, which the club never runs, so the answer arrived as a failing build afterwards. The build measures every band and seeds the figures, and the suite reconciles them byte for byte against the page. **Raw markup, never gzipped** - raw bytes add up, so a total is exact, whereas a per-band gzipped figure could only be an estimate. The comparison is against **the standard order** (145KB) rather than a ceiling: a ceiling would have to model the fixed part of the document, and a budget readout that is optimistic by a few KB is worse than none. The standard order is measured, and it is a button on the same screen. Heaviest band is 34x the lightest, which is the whole point of the column.
  - **The home screen's data rides with the home chunk.** `homeBands` is 15KB of raw JSON for seventy bands and their pick lists, read by one screen, and it was in `control-seed.js`, which loads first and is not deferred: every one of the eighteen panels paid for it to render the Inbox. That is the lazy-split rule arriving by a different door - last time thirteen modules in one file, this time one module's data in everybody's file. `control-seed.js` **12.0 → 7.0KB gzipped** for every panel visitor; `control-home.js` 3.4 → 8.8KB for whoever opens that one screen. `control-seed.js` is budgeted now (8KB), having never been, despite sitting on the critical path for every screen.
  - **There are two copies of the ordering rule**, one in Node for the generator and one in the browser for the preview, and the suite runs both over the same records and fails if they part company. A preview that disagrees with what gets published is worse than no preview.
  - Absent means the standard order: no record, an empty record and a record full of names nothing has heard of all produce the page byte for byte as it ships.
  - **Three more bands the club can add**, all off until switched on: **a match report**, **photographs** from one album, and **a player**. Each publishes something the club already makes that the front page has never shown, and each takes a **pick**: leave it automatic (the newest report, the newest album, the leading scorer) and it keeps up with the season on its own; choose a particular one and it stays until changed. `featuredFor()` resolves it, and **a pick that stops resolving falls back to the automatic one** rather than leaving a heading over a hole, because a pick points at content edited on other screens and can outlive it.
  - **A band added later must not switch itself on.** The off rule reads the stored ORDER, not `hidden`: an existing record says `hidden: []`, which is authoritative and cannot mention a band that did not exist when it was written, so reading `hidden` alone would publish every new band on every site that had ever touched the screen.
  - The panel's dropdowns are seeded from the same functions the page resolves with, so it cannot offer a match whose report was cleared or an album that was deleted. The suite asserts every option it offers resolves.
  - **Pre-season** and **The season ahead** are two more, both off until switched on, both derived in `src/lib/preseason.mjs`. Pre-season shows the friendly programme, the record across it, who has scored and who has made a first appearance for the club. The season ahead lists the new division's clubs and what the archive holds on each.
  - **Both retire themselves on evidence, not on a date.** Pre-season reports itself empty once a competitive match has been played that season, and the season ahead once the division has started. A band still calling September's league football "pre-season" in October is what this prevents, and a date would not have prevented it.
  - **A first appearance is a claim about a person**, so it is derived from the archive: anybody named in a pre-season team sheet who appears in no earlier match record. Leon Burnett signed in July 2026 and IS listed, though the record slot he holds was used against Brockwell Violets in October 2025: a team sheet stores a slot and slots get handed on, so `signedOn()` - the club's own statement of when somebody joined - decides which of two people a slot meant. Where nothing is recorded the sheet still decides. This note used to say the opposite, and the suite certified it.
  - **A band empties itself on the same question it renders.** "Every season" tested `d.seasons.length > 1` and drew one row per season with competitive matches PLAYED, which in August are two different numbers: 26/27 exists and holds six friendlies, so the switch promised a comparison and the page drew a single row. Both read `seasonsPlayed()` now, and the band stays off until there is a second season to compare.
  - **A band with no data is a switch that lies**, so every candidate is checked against the records before it is written. Four were dropped for exactly this: goalkeeper saves (`keeperApps` is 0 across the squad), a video band (no match carries one), and ever-present players (nobody has played all 33). `PARTNERS` turned out to be a subset of `SPONSORS`, so that band would have duplicated Who backs the club. A fifth, the club's founding core, was dropped in August: no player has yet appeared in two seasons, because only two matches of 26/27 have been played.
  - **Coverage is returned, never averaged over silently.** Bookings reports how many matches hold a card list (33 of 33, so the figure is real); how the goals come reports how many goals record the detail; formations says 30 team sheets of 33. Body part, zone and situation cover 4 goals of 141, which is why there is no band for them.
  - **Thirteen new derivations** in `stats.mjs`, all reconciled against the pages that already publish the same figures: `currentRun()` (the runs the club is on, each beside its all-time best, because "two wins in a row" with nothing beside it reads as a bad season rather than the second week of a new one), `goalKinds()` (open play, set piece, penalty, returning its own COVERAGE so a share is never quoted over a fraction of the evidence without saying so) and `opponentRecords()`. `opponentRecords()` groups on the opponent name **as stored**, deliberately not the reduced form `oppBadge()` matches on: a badge lookup wants "same club", a head-to-head wants "same opponent", and merging Pure Football FC 2.0 into 1st Team would claim a record against a side never played.
  - **The weight ceiling is PER BAND, and it started out per page, which was wrong.** A total that fails whenever the club asks for more parts is measuring the request rather than the code, and that is exactly what happened when the catalogue went forty to seventy. How many bands exist is the club's business. What goes wrong quietly is one band far heavier than what it shows, so the ceiling is on the heaviest (32KB of markup, set just above `campaign` at 30KB, which inlines an SVG chart with a tooltip per match) and on the mean (4KB, currently 3.3KB across 66). The total is reported, not blocked: everything on is around 35KB gzipped and 260KB of HTML, against per-page budgets of 23KB and 170KB. It takes a deliberate press to get there.
  - **The campaign band crashed on a dataset with nothing played**, reading `scored[0]` for its first axis label with no guard. Unreachable while the band was hard-coded onto a page with 33 matches behind it, and reachable the moment the layout could hand the page any dataset it liked. A crash here fails the club's own publish rather than degrading, so it is guarded and `campaign` now has an emptiness test like everything else.

### The page ceilings went 22 to 24 and 160 to 174, and there is a job attached

The TSM Rovers record of 1 November gave Stewart Luwawa and Andrew Allen their
first marked assists, so **`pf-strike`, the shot map, appears on their profiles
for the first time**: 5.1KB of raw markup and 987 gzipped bytes, measured by
rendering the heaviest profile with and without that one match. Stewart's page
was at 158KB of 160, so one band arriving took it to 169KB and 22.9KB gz and
the pre-push hook stopped the club's own match report leaving the laptop.

- **A raise with the bill attached, which is the only thing a ceiling is for.**
  The figures above are in `run.mjs` beside the constants, and the heaviest
  page is now **printed on every run** with its margin, because a ceiling
  whose headroom nobody can see is one that gets raised again quietly.
- **IT IS NOT THE RIGHT ANSWER AND IS NAMED AS NOT BEING ONE.** The band draws
  a full set of pitch markings **per season tab** - two complete SVGs on this
  profile to carry four marks - where the heat map directly beside it puts
  every season's markers as `<g data-season-scope>` layers on **one** pitch.
  Doing the same here is worth about 1.8KB of raw markup and almost nothing
  gzipped, because the second pitch is near-identical and gzip already eats
  it. The gzipped kilobyte is unique text, so closing it is a decision about
  what a profile publishes rather than a trim.
- **Why it was not done in this change.** One shared pitch means every season
  tab shares one frame instead of cropping to its own marks, and *the frame is
  cut to the marks* is a rule this file wrote down on purpose. Changing it is
  the club's call, and the club wanted the report live.
- **The lossless trims are measured and are not enough**: collapsing the
  newlines between tags inside the inline SVGs is 3KB raw and 0.37KB gz, and
  dropping the trailing `.0` off coordinates and `--d:0.0s` is 0.9KB raw and
  0.1KB gz. Together they are half the gzipped overshoot.
- **173 to 174 on 9 December, which is the fourth raise and one the suite had
  already said not to make.** The 2-0 at Bristol put the page 43 bytes over,
  177,195 of 177,152, and the gzipped figure did not move: 23,908 of 24,576,
  with 668 bytes spare. Raw is the DOM-size signal, not the download. **Both
  lossless trims were taken in November and are still applied**, so what was
  left was 109 bytes of residue. The merge is still the answer and still not
  taken: 1,748 raw bytes, about twenty matches of headroom against the one
  this raise buys. It was left because one shared pitch means every season
  tab shares one frame instead of cropping to its own marks, which is a
  decision about what a profile shows and the club's to make, and because
  that band carries a run of geometry and labelling faults already recorded
  here. **This raise is worth one match**: Haydons Park on 13 December
  breaches 174, and at that point the options are the merge or deciding that
  raw DOM size on one profile is not worth a gate. A fifth raise is not one.

#### 174 BACK TO 173, BECAUSE THE MERGE WAS TAKEN

The club was asked and asked for the merge, so the fourth raise is **given
back** rather than being left standing beside the thing that made it
unnecessary. That is the whole discipline: a ceiling raised and then earned
back is a ceiling; a ceiling raised and left is a number nobody is keeping.

- **One pitch, one `<g data-season-scope>` layer per tab**, exactly as the
  heat map directly below it has always worked - the comparison this file had
  already written down twice without acting on it. The season switch hides a
  layer by ATTRIBUTE, never by property, because an SVG group has no `hidden`
  property, and the shipped sheet keeps `.pf-strike [hidden]{display:none}`
  because `.pf-strike__svg` declares a `display` of its own and a class that
  declares one beats the user agent's `[hidden]`.
- **THE FRAME IS NOW SHARED, AND THAT IS THE COST.** The rule was *the frame
  is cut to the marks*, and one pitch can only be cut to the deepest mark of
  any season. It is the **maximum** of the per-season spans, never the
  minimum: take the minimum and a mark drawn beyond the crop is a goal
  reported outside the pitch, which is worse than a frame with room in it.
- **No profile in the archive can see the difference**, which is worth saying
  because it is also why the check had to be crafted. All 90 marked points
  are in 26/27, so every per-season span equals the career span on all 17
  profiles that draw the band, and a min-versus-max probe over real data
  changes nothing at all. The suite constructs a man with marks in two
  seasons and asserts the shared frame reaches the deeper one.
- **The bill, measured both ways**: 173,291 raw of 177,152 and 23,917 gz of
  24,576, so **3,861 raw bytes spare, about six matches** at the 633 bytes a
  match actually costs on this page - a figure this file had been quoting as
  "about twenty matches" from an estimate rather than from a measurement. It
  was measured by building the dataset with the Bristol result taken out and
  rendering the profile both ways.
- **Three checks had to be rewritten and that is the tell.** They took the
  LAST `<svg class="pf-strike__svg">` on the page as the career pitch, which
  was true while there was one SVG per tab and silently became "every layer
  at once" - Charlie Dunkley read 24 goals drawn against 12 marked. A helper
  splits the one SVG into its layers now, and the "swallowed" check runs per
  layer rather than over the lot.

### A player the club has signed and has not yet saved

`src/data/player-additions.json`, applied by `addPlayers()` in `dataset.mjs`.
The squad lives in the `player_photos` table (`roster:s2627`) and an anonymous
write is refused with `42501`, the posture working as designed, so a signing
only an admin session can enter would sit off the site until somebody is at a
laptop. Same device as `match-additions.json`. **First used on 9 December
2026** for Mennar Saleh, registered with Sue's Angels 1st that day.

- **IT WRITES THE TWO RECORDS THE PANEL WOULD HAVE WRITTEN**, not one. Adding
  a man to the roster alone publishes him as **Not at the club**: `statusIn`
  finds no entry for the season, `wasHere` finds no team sheet, and `absent`
  is a real answer rather than a missing one. So an entry feeds the roster and
  the raw status row together, and the signing date rides in the status row
  where `signedOn()` already reads it. A status the club has typed is never
  overwritten.
- **IT RETIRES ITSELF ON THE NAME, NOT THE NUMBER.** The number is a storage
  key the panel hands out, so it is the one thing this file and the club's own
  record are least likely to agree on; the name is what they will agree on.
  Adding him in **Control panel → Squad** makes the entry vanish from the
  build whatever number he is given.
- **AND IT REFUSES A NUMBER THAT IS SOMEBODY ELSE'S.** The roster is merged BY
  NUMBER - that is what lets a panel record override a baseline player - so an
  entry whose number has since gone to a different man would not add anybody,
  it would **rename him**. Silent, and it falsifies a player who really is at
  the club. That guard is the half worth testing.
- **Not into an empty database**, gated on the stored matches, the same gate
  `articles-extra.json` uses: a real person signed for this club has no
  business in the render of what a brand-new club's site looks like.
- **The panel cannot see it, and the suite says so rather than failing.** The
  Squad screen reads `roster:status` live, so it answers `absent` - correctly,
  about the record it can see. `panel-vs-site.mjs` skips players the file is
  publishing, because comparing them measures whether the database has him
  rather than whether the two implementations of the rule agree. Nothing is
  skipped when the file is empty. **He is still pickable on a team sheet**,
  because the match form reads `SEED.squad` and the build seeds him.
- **Crafted throughout**, because the real file holds one entry that correctly
  applies and a check over it alone passes with both guards deleted. Four
  probes: each guard, the status write, and the identity.

#### AND THE PANEL IS OFFERED HIM, RATHER THAN THE CLUB BEING TOLD TO RETYPE HIM

"The panel cannot see it" was true, correct about the record, and left the
club a job nobody had been told about: a man on the website that the Squad
screen reports as **Not at the club**, who stays that way until somebody
happens to add him by hand with the right number, the right spelling and the
right signing date. The Results screen and the News screen have carried an
adoption banner for exactly this for months. The Squad screen had not.

- **It writes BOTH records**, because adding him to the roster alone is what
  publishes a man as Not at the club: the roster row, and the `roster:status`
  entry for his season carrying the signing date `signedOn()` reads. One
  press, the two writes the panel itself would have made.
- **A status the club has already typed is never overwritten.** The status is
  written only where the season currently answers `absent`, so adopting a man
  somebody has meanwhile marked injured leaves that alone.
- **The offer retires on the NAME, and the number guard is the half that
  matters.** It is the same pair of rules the build applies, asked in the
  panel's own data: he disappears from the banner the moment a player of that
  name is in the record whatever shirt he was given, and he is never offered
  under a number that has since gone to somebody else - because the roster
  merges BY NUMBER, so adopting him then would not add anybody, it would
  **rename** a real player. Silent, and it falsifies a man who really is at
  the club.
- **`season` and `from` do not ride into the roster row.** They are the
  status record's fields, and a stray `season` on a player is a key nothing
  reads and nothing clears.
- **Rendered and driven, not grepped.** `panel-render.mjs` boots the shipped
  screen against crafted seeds and presses the button: nine checks over what
  was actually written to the two records, including the negative ones (the
  offer gone once he is saved under a different shirt, a taken number not
  offered, and the screen drawing normally with nothing to adopt). Four
  mutation probes, each aimed at the minified SHAPE rather than at a name the
  minifier owns.
- **The bill:** `control-squad.js` 10 to 11KB emitted (614 gzipped bytes) and
  `src/admin/lazy/30-squad.js` 20 to 22KB as source (1,600), the difference
  being the prose explaining it. Both written down beside the constants.

### What a man kept between the posts

`keeperGames` and `keeperCleanSheets` in `stats.mjs`, and a chip on the hero.

A **credited** clean sheet is the club's own answer about the whole back line,
so an outfielder can carry a large figure without ever having gone in goal:
Dean Knight is credited with eighteen and has kept goal three times. The club
asked for his record **between the posts**, which is the honest version of
that claim and could not be read off anything here.

- **`keeperApps` is the wrong base for it**, because it counts only matches
  carrying a stored `keeper`, a field nothing wrote before 26/27. The position
  rule covers the older ones, exactly as the clean-sheet credit does, which is
  how Knight's afternoon in goal on 19 April 2026 is counted at all. A
  walkover cannot prove one, for the reason already written down.
- **IT IS STATED, NEVER RANKED, and it is the only chip on the hero not won
  against the squad.** Offering the LEAD chip on a count of games in goal
  would have given Knight nothing, because Luke Munns leads it on eighteen
  from thirty-eight and always will. The fact worth publishing is not who
  leads, it is that these men kept goal at all. It says the denominator with
  it - "1 clean sheet in goal, of 1 game" - because one beside a credited
  eighteen reads as a contradiction without it.
- **Nobody with nought gets one.** Robert Heath has kept goal twice and kept
  neither, and a chip reading "no clean sheets in goal" is a hero advertising
  something that did not happen.
- **The checks read the shipped page**, both sides of the rule, and assert
  that an outfielder carries one - if that stops being true the chip has
  quietly become the goalkeeper's own. The probe reads the credited figure
  instead and turns it red.

### A match the club has been awarded and has not yet saved

`src/data/match-additions.json`, applied by `addMatches()` in `dataset.mjs`.
The `matches` table **cannot be written from a developer machine** - an
anonymous INSERT is refused with `42501`, the posture working as designed - so
a result only an admin session can enter would sit off the site until somebody
is at a laptop signed in. A **walkover** is the case this exists for: there is
no afternoon to wait for, no scoreline to type and nothing to find out
afterwards, so the record is complete the moment the league awards it and
every figure the site publishes should already carry the points.

**First used on 20 November 2026.** Brockwell Violets could not field a team
for League Eight matchday seven at The Reeves on the 22nd, so the match was
awarded to Sue's Angels: League Eight goes P6 to **P7, won 7, 21 points**, and
the goals do not move, which is the league's own arithmetic.

- **IT RETIRES ITSELF**, which is the only reason a second source for match
  data is safe here. An entry is dropped the moment the club's own record
  holds the same match - by its key, **or by the match's own identity**, the
  day plus the two clubs in whatever order they were typed. The key alone is
  not enough and that is the whole guard: a result entered through
  **Fixtures → Enter result** carries its FIXTURE's key, `f20261122-brockwell`
  against the file's `r20261122-brockwell`, so an id test would have shipped
  the same afternoon twice in every figure on the site. Same device as
  `match-corrections.json`, `fixtures-2627.json` and `articles-extra.json`.
- **`matchIdentity()` is at module scope now**, because three things ask it:
  the fixture merge, this, and the suite. Two copies of "is this the same
  afternoon" would be two answers, and the safety of this file is that it asks
  exactly the question the merge already asks.
- **Applied before anything is derived**, into the same map the baseline and
  the stored rows go into, so the played column, the points, the form guide
  and the fixture list all read one match list. And because the result's
  identity joins `knownMatches`, **the fixture it replaces drops out of what is
  still to come with no second rule** - which matters here, because that
  fixture is a row in the database only an admin session can delete.
- **The panel is offered the match to adopt.** A result on the club's own
  website that the panel does not know exists is a record nobody can put a
  team sheet or a report on. The club IS signed in on **Control panel →
  Results**, so their session writes what the anonymous key cannot: the screen
  carries the same banner the News screen carries for `articles-extra.json`,
  one press upserts it, and the offer disappears the moment the row exists.
  `control-match.js` **6 → 7KB**, 529 gzipped bytes, measured and written down
  beside the constant in `run.mjs`.
- **THE DIVISION TABLE IS NOT TOUCHED.** `league-eight-2627.json` is
  transcribed from FA Full-Time and `npm run verify` reconciles every club in
  it against the results it is made of, so writing a row nobody read off
  Full-Time would make that file a second source for the LEAGUE's record
  rather than the club's. The club's own figures carry the win now and the
  published table moves when the league publishes it. The check that compares
  the two already allows the archive to run ahead of a table read earlier -
  `tableAsOf` is the pivot - and it was reading `hs`/`as` to decide a win,
  which are null on a walkover, so a correct record failed by exactly one win.
  It reads `outcome` and `ourGoals` now, the same rule the other side of the
  sum counts by.
- **A constructed state has to take out every source of a competitive match.**
  Three checks build "the record with this season's competitive matches
  removed" by filtering `live.matches`, and an addition is not in
  `live.matches`, so the summer silently kept the walkover and read as 26/27
  with seven friendlies. `additions` is the override hook for exactly that,
  beside `live` and `fixtures`.
- **The guard is asked on crafted entries**, because the real file holds one
  that correctly applies and a check over it alone passes with the guard
  deleted. The probe is the id test on its own, and it goes red.
- **A note to whoever reads the file never reaches the record.** Keys starting
  with an underscore are stripped in `addMatches`. Asked of that function and
  not of `d.matches`: the published list is normalised from a known set of
  fields, so a note is dropped there whether this strips it or not, and what
  carries the raw record is `rawMatches`, which is what the panel is seeded
  from.

#### A walkover's share card said VS

Every link to the awarded match looked exactly like a link to Sunday's
fixture. The reasoning written beside it was that the league records no goals
and a number in the middle of the card would invent one, which is right about
the number and is not an argument for VS: **W/O is not a number**, it is the
scoreline the engine already prints for a walkover. **The panel's own drawer
has printed W/O all along**, so the two cards disagreed about the same match,
and the check asks them together because that is the fault rather than either
card on its own. The three archive walkovers were redrawn with it.

#### The day it was awarded, and the day it replaces

A walkover is settled before the afternoon it stands in for: Brockwell
Violets could not field a team on the Sunday and the league awarded the
match on **Friday 20 November**, two days before the 22nd. For those two
days the site reported a match in the past tense that had not happened yet,
which reads as a clock that has gone wrong rather than as a result.

- **`awardedOn` is a second fact beside the date, never instead of it.**
  The match keeps the 22nd, because that is the round it belongs to **and
  the identity the stored fixture is matched on** - move the date and
  `matchIdentity()` stops recognising the fixture it replaces, and the
  cancelled match walks back onto the front page.
- **It rides in `resultNote`**, so the one sentence the fixture card, the
  match page and the report band already print is the one that says it, and
  a record without the field reads exactly as it always has.
- **Crafted, because the field is optional.** A check over the archive
  passes on a build that never reads it, so the suite asks `normaliseMatch`
  directly, both ways round, and probes a non-walkover carrying the field.

#### The division without the clubs that may not finish it

The league has struck Pure Football FC 1st Team's results off once and put
them back, and on 22 November they are still in the published table on one
point. So "where would we stand without them" is a real question with no
answer anywhere on the site, and the obvious way to answer it - deriving the
table - is the one thing this file refuses, because `table` is a
TRANSCRIPTION and `npm run verify` reconciles it against the division's own
results.

- **The published table is untouched.** `table` is what Full-Time prints,
  and the front page and the programme draw that one and nothing else. The
  what-if is a `<details>`, closed, on `/league.html`'s Table tab, and the
  suite asks of **every other generated page** that it is not there - because
  "the league page only" is a claim about the other 150, and a second set of
  standings on the front page would be the site inventing a league table.
- **Named in the data, not tested for in code.** `atRisk.clubs` in
  `league-eight-2627.json` says which clubs, with the reason beside it;
  `dataset.mjs` derives `without` from the division's own results with every
  match those clubs played taken out. Empty the list and the band disappears
  with no code change, which is what happens the day the league settles it.
- **Matched on `clubIdentity()`**, not the raw string, or a club spelled two
  ways across twenty transcribed rows is half-removed, which is the worst of
  both tables.
- **AND THE FIRST VERSION OF THE CHECKS WAS A COMPLETE NO-OP.** `l8` in the
  suite is the DATASET's view, where `atRisk` is already the list of names,
  and the checks read `l8.atRisk.clubs` - the raw file's shape. Every one of
  them retired itself on `risk.length === 0`, so deleting the band outright
  left the suite reporting all 5,773 checks passing. Found by running that
  exact probe. The list is asserted non-empty before anything is asked of it
  now, which is the only thing that stops the block going quiet again.
- **The rows are read off the shipped markup**, never back through `without`:
  a check that reads its subject through the thing it is checking can only
  ever agree with it. One row fewer than the published table per club
  removed, the club in the published table and in no row of this one (both
  halves, since a what-if that still lists the club has removed nothing), and
  closed rather than `open`. Four probes: the band undrawn, the removal doing
  nothing, the band on another page, and nothing at risk.

#### The published table and the club's own

`d.nextDivisionTable` is transcribed from Full-Time on the day it was read,
so the club's record is allowed to run ahead of it, and the day this walkover
landed it did: the front page said **"1st in League Eight on 18 points"**
over a record carrying **21**. Quoting the club's own figure alone would
disagree with the table printed four bands below it; quoting the league's
alone loses points the club has already won. The sentence carries both, each
named for what it is, **and only while they differ** - when the league
publishes the round the two meet and the clause disappears with no second
rule to remember. The check is conditioned the same way, so it asserts the
single figure once the transcription catches up rather than going red.

#### A CLUB THE CLUB'S WORD SAID WAS STRUCK OFF, AND THE LEAGUE'S DID NOT

Pure Football FC 1st Team had not played since 4 October and was reported to
have collapsed on the 25th. The league expunged their results once and put
them back on 1 November. On 21 November the club reported that they were out
for good, so the three matches they did play were flagged `expunged`, they
were moved into `removed`, and **the table was DERIVED rather than
transcribed** to match - the one time this file has ever let that happen.

**IT WAS WRONG BY THE NEXT MORNING.** Full-Time published the 22 November
round and Pure Football are still in the division, still eighth, still on one
point, with all three results counting. So the derived table disagreed with
the league's own on five rows and the site was publishing a standing nobody
else had. **A club's report of another club folding is not the league's
record of it**, and the only thing that settles a transcribed table is
reading the page it is transcribed from. The rows went back to a
transcription, the `expunged` flags came off, the club went back into `clubs`
and out of `removed`, and `_tableProvenance` went with them.

- **What the mechanism itself is worth keeping.** `expunged` on a result, and
  `dataset.mjs` filtering it out once so every reader of `results` sees the
  division as it stands, is the right shape for the day the league does act -
  and so is the half nobody would think of: **the scorers are compared
  against the matches they were read over.** Nine goals were scored in those
  three, by three other clubs' players, and they stay in Full-Time's tallies
  until that page is read again, so `compareScorers` has to see them or a
  correct transcription fails a deploy gate.
- **What the site publishes instead** is the what-if, below: the question the
  club actually had, asked on one page, labelled as not being the table.
- **`tableAsOf` is the last day the rows account for** and `resultsAsOf` the
  day the results page was read. They are not the same day and conflating
  them is how a cut silently drops a round.
- **ASKED AGAIN ON 13 DECEMBER, AND ANSWERED THE SAME WAY.** The club said
  Pure Football are out of the division and their results are to be
  expunged - which is the identical instruction that produced the derived
  table in November. **Full-Time's table, read by the club that same
  morning, still has them ninth on one point with all three results
  counting.** So the two sources say opposite things on the same day, and
  the rule this block exists for decides it: `table` is a transcription, the
  rows stay exactly as the league prints them, and the club's word goes into
  `atRisk.note` where the what-if band already publishes the answer the club
  actually wants. Nothing was expunged and nothing was derived. **The half
  of the instruction that IS the club's to give was followed in full**: the
  two fixtures against them are not on the site, because whether to
  advertise a match is a decision about this club's own season rather than a
  claim about the league's record.

#### A transcribed row carries no score when the league awarded the match

`${r.hs}-${r.as}` on an awarded match is **`null-null`**, and that is what the
home page's Latest results band printed for the club's own walkover, in the
largest type in the band. The league page had had this right for a year -
`scoreCell` tests `r.wo` first - and its rule was its own, which is exactly
why the other two callers never got it. `transcribedScore()` in `blocks.mjs`
is the one definition now, returning text because the three callers wrap it
differently, and the question the suite asks is of **every generated page**
rather than of the band: a null printed anywhere is the same bug.

#### A result the league has published and its table has not counted

Full-Time put the walkover on its **results** page - "Home Walkover H - W"
against the club's name - while the **table** that page feeds still read P6
and 18 points. So transcribing what the league had published made a correct
transcription fail by exactly that match, on both clubs, and `compareDivision`
runs inside `npm run verify`, which runs inside Vercel's `buildCommand`: the
club would have been unable to publish anything at all.

- **Two readings of one division have to be of the same day**, which this file
  already wrote down about the club's own rows. `compareDivision` now takes
  the day the TABLE was read and ignores a result dated after it. The cut is
  **inclusive**, because the 15 November round IS in the table read that day,
  and the results carry a pretty date with no `iso` of their own, so it has to
  parse one.
- **Nothing is left out of the file or off the site.** The round shows under
  Around League Eight the day the league publishes it, which is the only
  reason to transcribe it. `resultsAsOf` records the day that page was read,
  beside `tableAsOf` for the table.
- **Crafted, because the real file has to go on passing either way.** The
  probe is the gate removed; the third check takes the table's own day out of
  the results and insists the comparison breaks, which is what stops an
  off-by-one cut from silently ignoring a whole round.

### A walkover is not a match anybody could have played in

The club's played column keeps all three, because that is the league's
arithmetic and `npm run verify` reconciles it against the published table. A
player's denominator is a different claim - **out of how many was he
available** - and it was being handed the same number, so every man in the
squad was measured against three afternoons nobody was asked to turn up for.
Stewart Luwawa's profile read **"30 starts, of 33 played"** when 30 of 30 was
the whole story, and the share wheel drew him a gap he could never have
filled.

- **The figures, checked before anything was changed**, which is what the club
  asked for: 42 competitive matches played, 3 of them walkovers (all 25/26),
  so 39 contested. 25/26 is 33 played, 3 walkovers, 30 contested; 26/27 is 9
  and 9.
- **`isPlayable()` and `playableMatches()` in `stats.mjs`**, used by the
  profile's `teamGames` and by the wheel. Nothing else moved: a walkover was
  already out of what a player DID - `countsGoals` is false on one, so goals
  and clean sheets never counted them - and this is the other half, what he
  COULD have done.
- **The wheel's wins wedge was the same defect twice.** It measured a player
  against three wins he could not have been in, so the two faults were one
  line apart and only one of them was visible as a sentence.
- **The check is the shipped page, not the function.** A denominator read back
  through `playableMatches` can only ever agree with it; the pages are read
  instead and every printed figure must be a contested count. The probe is
  **the old rule put back** - the played counts - and it is only worth having
  because at least one of them is now a figure no profile prints.

### A search box on every page, for nothing

`sa.js` had 92 bytes left of its 24KB ceiling, so a site-wide scripted control
was not available at any price. It did not need one: the box is a plain
`<form method="get" action="/search.html">`, so the query lands on the address,
the search is shareable and bookmarkable, and **`sa.js` does not know the
feature exists**. `/search.html` reads `?q=` into its own box and filters
before the first paint, or a reader arriving from the header would watch 151
rows draw and then vanish.

- **Below 920 the bar has a brand and a burger and no room**, so the mobile
  menu carries the same form rather than the box shrinking to nothing. Two
  boxes on one page, two ids, and the suite asks that they differ.
- **`home.css` 17 to 18.** Measured at 17,387 gzipped bytes of a 17,408
  ceiling before the change, so there were 21 bytes of room and no trim to
  find: the two that existed (a masked cancel-button data URI, a duplicated
  `:focus-within` rule) are already taken and the bill is written down beside
  the constant in `run.mjs`.
- **The probes are cuts of the shipped files**, because every check here is a
  regular expression and one passes just as happily on a file it was never
  aimed at. The `?q=` probe is aimed at the minified SHAPE, not at a name the
  minifier owns.

### Being asked on every page is not being asked once

A visitor who ANSWERED was never asked again, and that always worked. A
visitor who scrolled past got the banner again on every page for as long as
they read the site - which is the commonest thing anybody does with a banner,
and is what the club reported.

- **Being told is not having answered.** PECR's statistics exception asks that
  the visitor be told clearly and able to object simply; it does not ask that
  they be pestered until they click. `sa-privacy-seen` records that the banner
  was on screen, with the consent VERSION and the day, and it suppresses the
  banner for seven days.
- **Silence is still not consent.** The two consent purposes - Google
  Analytics and the Meta pixel - go on needing a SAVED choice, and the check
  that says so is probed by loosening it. Raising the purpose list still asks
  everybody again, because the stamp carries the version.
- **The choice is still one press away**, on a page every footer links to, and
  a `localStorage` that throws falls back to asking rather than taking the
  banner down.

### A team qualifier is not noise
`clubIdentity()` lives in **`src/lib/club-name.mjs`** (dependency-free, because `stats.mjs` and `preseason.mjs` both need it and `preseason.mjs` already imports `stats.mjs`). It strips the legal suffix (FC, AFC, Football Club) and **keeps** the team qualifier (1st Team, 2.0, B, Reserves, Sundays, Vets). Two clubs match only when what remains is equal.

**"Men's" is a legal suffix, not a qualifier, and the asymmetry with "women's" is deliberate.** This is a men's Sunday league: every side in it is a men's side, so the word separates no opponent from any other. It separates a club's men's team from a women's team this club will never face. A women's or ladies' side is a different set of players, so those stay. The archive spells them **BPR Men's** and the transcribed fixture list **BPR FC**, and with `mens` left in they did not reduce to the same base either, so the home page carried *"A first meeting"* in one band and *"BPR Men's · Played 2, won 2"* eight bands below it, in the same document, from the same records. The badge registry had already decided it the other way - one entry, needle `bpr`, resolving both spellings - so the crest was right and the sentence beside it was wrong.

**`opponentRecords()` groups on `clubIdentity()`, not on the raw stored name.** The raw name is whatever somebody typed into the panel, so one club spelled two ways became two rows, each claiming a complete record against a club the other row also played. Identity keeps a 2.0 and a 1st Team apart (their identities differ) while merging the spellings, so it answers both questions at once. The row takes the most recent spelling. The suite asserts this against a **crafted** list: every name in today's archive reduces uniquely, so the same check over real data passes with no grouping implemented at all.

League Eight 26/27 contains **Pure Football FC 1st Team**. The club beat **Pure Football FC 2.0** in a pre-season friendly on 2 August. Reduce both far enough and they are one string, and the site publishes "played 3, won 3" against a side it has never met, on the page a new opponent is most likely to read. Where the base matches but the qualifier does not, that is a **related side** and the page says so in words: "New. The club has played their Pure Football FC 2.0, not this side."

This is the same rule as `oppBadge()`'s, for the same reason: match on equality of the reduced forms, never on one containing the other.

### An undefined custom property deletes its declaration
It does not fall back to something sensible: the whole declaration is invalid at computed-value time, so the property takes its inherited or initial value and the rule silently does nothing.

**`sa.css` and `home.css` are different vocabularies.** A rebuilt page loads `home.css` plus its route band and nothing else. `--space-*`, `--step-*`, `--text-muted`, `--radius-*` and `--brand` are sa.css names; home.css has `--fg`, `--ink-1/2/3`, `--volt`, `--display`, `--ui`, `--r`, `--r-sm`, `--wide-num` and literal px. A card written in the wrong one has no padding, no radius and no surface, and it reads as a layout mistake rather than a spelling mistake.

`npm test` now asserts that every bare `var(--x)` in the sheets a page links is declared by one of them, by an inline style, or by a script's `setProperty`. Three real defects were shipped when it was written: `--ink-1` (used by the champions page and the sub-page nav, defined nowhere), `--ui` (which `control.css` borrowed from a sheet `control.html` does not load) and `--w` (fine, set inline by the build). `var(--x, fallback)` is safe by construction and is not flagged.
- Four video slots per match: footage, before, after, anything else. Direct upload is capped at 60MB with the reason on the button, because a full match is a gigabyte.
- **Recognition follows its type.** A season award, a trophy, a club record, a Player of the Month and the captaincy are five different shapes, and the awards page reads different fields from each. The form asks for the right ones and clears the ones belonging to a type an entry has been changed away from, while still preserving anything it has never heard of.
- **The sponsorship pipeline** is the club's own prospect list: who has been contacted, who has committed, and how much of the season's target that is. Nothing in it is published. The retired one lived in browser storage on one laptop. Its header was four tiles carrying two facts, two of them both labelled *Committed* (one counting pounds, one counting people) and one reading `0 of 0` wrapped across two lines. Two money figures, the bar that already draws the percentage, and a count per stage, which is the thing that says what to do today. **With nobody on the list there are no figures at all**: four tiles of zero above an empty table reads as broken rather than as new.
- **The squad screen is in surname order and opens on who is here.** Two
  faults, both invisible in the source. It sorted on `name`, which is the
  FIRST name, so the site's own surname-ordered list arrived and was shuffled
  into a different alphabetical order - sorted either way it looks sorted,
  which is why nothing caught it, and the check has to name *which* order. And
  it opened on all 37 players when 21 are at the club and 16 have retired,
  left or moved into coaching: the list somebody came to work on was
  outnumbered by the one they had not. **Sorting it was only half the fix**:
  the column printed "Andrew Allen, Michael Brabrook, Kafele Brown", so
  reading down the first letters gave A, M, K, E, L, C and the table was
  reported as unsorted. A correct order nobody can see is not an order, so the
  column is written **surname first** - "Allen, Andrew" - from the record's own
  `last` and `first` rather than by splitting on a space, and the full name is
  still what every label, dialog and dropdown says. The suite asks both halves,
  because a first-name sort displayed first-name-first reads in order too.
  **At the club** is the opening filter,
  **Everyone** is the next button along, and nobody is hidden from the record -
  hiding somebody from the screen that edits them would be a worse bug than
  the one being fixed. `absent` is named in the panel's `PLAYING` map for the
  same reason it is named in the library: it is never set by anybody, so
  without the entry the safe question has to be asked backwards.
- **Squad status is a fact about a player IN A SEASON**, `src/lib/squad-status.mjs`. It was one value per player with no date, so "Retained for 26/27" was a literal string in two files (wrong from July 2027, fixable only by a developer), "New signing" never expired, and a trial never ended. `roster:status` is `{num: {season: key}}` now; the old flat shape still reads, taken as the latest season. The club sets seven things (in the squad, on trial, injured, unavailable this season, retired, left, moved into coaching) and the site **works out three**: new signing, retained, back at the club. They are derived from **who was named in a match that season**, so nobody keeps them true and they stay true as seasons pass. Moving somebody into coaching still writes both `roster:status` and `roster:coaches`, because in real life it is one decision.
- **Images are resized in the browser before they leave it.** A phone produces four or five megabytes and nothing on the site is drawn wider than about 1200px. Player photographs are cut square to 520px and stored inline on the `player_photos` row, which is where the existing nineteen live. Badges and article covers go to the storage bucket and the record keeps the address, because a page showing five inline would carry them all as base64. A badge is kept as a PNG so a transparent crest stays transparent.
- Every destructive action goes through a confirm dialog. Writes are attributed to `audit_log` via `log_admin_action()`.
- Settings offers a full JSON backup of every content table.

**`render()` replaces the panel body element, it does not empty it.** Modules attach listeners to that element and rely on bubbling. `innerHTML = ''` left the listeners behind, so each refresh stacked another copy: two renders in, one click saved twice, and since saving refreshes it compounded.

### A signing can be picked the day he is added, and writing can carry photographs

- **The team sheet reads the Squad screen's record live.** Adding a player writes `roster:s2627`, and the match form and the matchday squad both built their lists from `SEED.squad`, which is the squad **at the last publish** - so a Saturday signing could not be named on Sunday without a publish in between. `squadNow()` in `control-match.js` merges the record over the seed by number, field by field, the same rule `dataset.mjs` publishes with, and is published on `window.CPMH` for the matchday screen. Both routes into the match editor read it: Results, and Fixtures → Enter result, which is the one a Sunday actually takes. Not in the shell, because `control.js` had no room and because a chunk never calls a shell helper while it loads - the harness loads every chunk against stubs, and that rule is what it proves.
- **A formatted edition of a stored match report** (`src/data/report-editions.json`, applied in `dataset.mjs`): the club's report word for word with headings, tables, lists, graphics and profile links added, built by a script from the stored text and carrying `basedOn`, the sha256 of that raw text. It is the report the site shows only while the stored text still hashes to `basedOn`; an edit in the panel changes the hash and the stored text wins. `plainText` drops heading markers and table rows from previews. First used for the Haydons Park 8-1 (graphics `assets/articles/haydons-every-goal.jpg` and `haydons-player-of-the-match.jpg`).
- **Additions to a stored article** (`src/data/article-additions.json`, applied in `dataset.mjs` after the articles are assembled): a line the club wants in a piece that lives in the database, placed after the paragraph ending with `after` or at the end, and skipped once the stored text contains its `unless`. The stored text is never changed and the panel shows the text without the addition. First used for the Ade Owolana graphic and profile link. A `wrap` addition turns the first mention of some words into `[words](href)`, so a player's name can link to his profile. Links in an article body are orange and underlined (`.nw-art__body a`); before that rule a link looked exactly like the sentence around it. The homepage's latest cards wear the drawn covers (the plate for an article, the scoreline card for a report), so the plate's rules and Archivo live in `20-home.css`.
- **A link in an article is `[words](address)`**, a page on the site (`/players/ade-owolana.html`) or an https address only, read after escaping and never inside a picture line; `plainText` keeps the words. The panel's Link button wraps the selected words. A graphic made here for an article is committed under `assets/articles/` and placed with `!![caption](/assets/articles/<file>.jpg#WxH)`, kept under 100KB so it needs no srcset. The plate's headline and club name are **Archivo**, declared in `39-media.css`: the site's `--display` is Geist, so `var(--display)` rendered the plate in Geist while every drawn card is Archivo.
- **An article's default cover is drawn in markup on the site** (`coverPlate` in `news.mjs`, styled in `39-media.css` with container units): the eyebrow, the headline in Archivo 500 and the foot, the build card's proportions, so a headline or category changed in the panel shows on the next publish. Only a real photograph is an `<img>`; a panel-drawn `cover-news-*`/`cover-match-*` or the build's `a-<slug>.jpg` is never the on-site cover of an article (reports keep their drawn scoreline cards). Those images are still the shared link's `og:image`, the build's card preferred over a panel-drawn one, and the panel redraws its own `cover-news-*` on every save, in the site's fonts, laid out like `articleCover()`.
  - **AN INTERVIEW GETS THE PLATE TOO, AND THAT IS THE CLUB'S DECISION.** The article page put the speaker's face there instead for a while, on the argument that a plate under an `<h1>` prints the same headline twice in the same typeface. True, and not the whole picture: the face is already in the player a few lines below, so the page carried two photographs of the same man, and the news cards in the feed were showing the plate all along - the one card a reader sees first disagreeing with the page it links to. The club looked at both and chose the plate, so `ivCover()` is gone and one branch covers all three interviews. The plate already carries the recording's length in its corner, which is the thing the `<h1>` has not said.
  - **The length is said once on screen.** "3:11" and "3 minutes 11 seconds with the manager" sat on the same line, and with the plate above now carrying it as well a reader met the same number three times before reaching play. The digits are the graphic, the spoken form moved behind `.sr-only`, and the visible words are the half that is not a repetition.
  - **The waveform has a playhead, and it costs no JavaScript.** `40-audio.js` already writes `--p` on the figure to clip the lit path; the head is a two-pixel rule positioned at it. It matters because the lit part of a quiet passage is two faint strokes and a reader could not see the position at all. Hidden without `html.js`, because a playhead frozen at nought is furniture pretending to be a control, and the envelope lifts on hover so the strip reads as the control it has always been.
- **Latest from the club** (`recentPosts` in `home-layout.mjs`, `latestBand` in `home.mjs`): articles and match reports dated within seven days by the London calendar, newest first, straight after the League Eight bands whatever the saved order says; `10-home.js` ages cards out again in the browser and hides the band when the week empties. It carries no rail number and is not a `sec sec--` band, so the panel's weights and numbering are untouched.
- **The record checker asks two more questions** (`05-record.js`, so the form, the dashboard and the suite all ask them). *Their goals*: a match the opponents scored in with fewer lines under Their goals than their score (ten in the archive, named in the suite). *The written report*: only the labelled lines of a report's "Match details" block (Full-time, Player of the Match, Captain, Goalkeeper, Saves, Starting formation, Goalscorers) are compared with the record, people by surname so Dan matches Daniel; the prose is never read. It cannot catch a goal flagged as a penalty that the prose describes as open play. The match page prints their goals under ours ("Haydons Park: 67′ (pen)").
- **A new ground is registered, not absorbed.** `known` in `src/data/venues.json` is the list of grounds the site recognises and `canonical` folds the spellings into them, so an unrecognised venue fails `npm test` rather than quietly becoming a sixteenth string for the ninth ground. Full-Time prints the pitch and the site names the ground: `Dulwich Park, Pitch 1` canonicalises to `Dulwich Park`, as Clapham Common and Richardson Evans already did.
- **How to find a ground** (`grounds` in `src/data/venues.json`, `d.groundFor()` in `dataset.mjs`): the address and parking for a canonical venue, each with where it was read. The next-match card's Directions search uses the name plus the address, and the address and parking print under it (`.hx__ground`, hidden when empty, moved on by `10-home.js` with the card). First entry: Richardson Evans Memorial Playing Fields, from Full-Time. **A league table in an article has plain rows** (a `div`, not a link to `/league.html`), at the club's request; the home page's table still links.
- **The home page's next-match card knows match day** (`10-home.js`): on the fixture's date by London time it reads "Match day · today", counts hours, then "Under way" for two hours and "Result to follow" until somebody publishes. It carries a Directions link (a map search for the venue), re-pointed when the card moves to the next fixture.
- **An article can carry headings, sub-headings, tables and graphics** (`articleBody` in `news.mjs`, buttons in `control-writing.js`). `#`/`##` is a heading (h2) and `###` a sub-heading (h3, or an h2 styled smaller when no heading comes before it, so the level never skips). A table is a paragraph whose every line carries TABS (rows pasted from a document or spreadsheet) or sits between PIPES, first row the header, first column the row names, cells escaped before emphasis. `!![caption](address#WxH)` is a graphic: same address rule as a photograph, uploaded as PNG, shown whole and uncropped. `plainText` drops graphic lines and turns a table's tabs into ` · `. Plain lines are never guessed into headings: one marker, one meaning. **A table whose header is exactly Club | P | W | D | L | GF | GA | GD | Pts is drawn as the home page's `.tbl`** (crest, position, the club's row lit, every column in a hidden table for screen readers), from the rows the article wrote, so an article keeps its own week's table. The article page passes `d.badges`; without it the table stays plain. The row reveal in `10-home.js` runs on every `.tbl`: it looked for `#tbl` alone, which would have left an article's rows hidden under `html.js`. Articles written from here go in `src/data/articles-extra.json` and need `npm run covers` for their share card.
- **A photograph in an article or a match report is a line of text**, `![caption](address#WIDTHxHEIGHT)`, put in at the cursor by **Add a photo** under the article body and under the written report. `articleBody()` turns it into a figure **only** for the club's storage bucket or `/assets/`; any other address stays on the page as the text it is, so the writer can see it did not work. `plainText()` in `prose.mjs` removes the line anywhere the writing is shortened - the news cards, the meta description, the home teaser, the length test in `hasReport` - or it would be printed as a web address. Building a report again keeps the photos already placed in it, at the foot. The tools are `control-writing.js`, fetched by those two editors and nobody else; if it fails to load, the editor opens without the button.

### League Eight as it is played

- **The table, the results and the League Eight fixtures are transcribed** into `src/data/league-eight-2627.json` from FA Full-Time, which refuses automated requests, so the club sends them and they are typed in. `tableAsOf` is the day the table was copied. Only League Eight fixtures are kept: another club's cup tie is not this club's match.
- **THE STAT LEADERS PAGE IS NOT LEAGUE-ONLY, AND LOOKS AS THOUGH IT IS.** It
  says "Does not include County cup stats", which means it counts the league
  AND the two cups, while `scorers` here is league goals and `compareScorers`
  reconciles it against the division's own results. Established from the
  club's own records rather than assumed - Ade Owolana's 12 on that page is
  his league-and-cup total, and Charlie Dunkley's 9 is his 10 less the County
  Cup tie - after the 29 November reading would have given Three Little Birds
  17 goals from three men against a table row claiming 13. Merging it fails
  `npm run verify`, which runs inside Vercel's `buildCommand`, so the club
  could not have published anything. The page has to be read with the
  competition set to League Eight. **IT WAS, ON 13 DECEMBER 2026**, and the
  two views sent side by side settle the rule rather than restate it: Victor
  Awosanya is 18 in Summary and 13 in League Only, Ade Owolana 15 and 13.
  **Three men prove the cut as well as the scope.** Summary gives Owen
  Dagnall two goals and Etiosa Egheavbanre two, and League Only - sorted by
  surname inside each goal group - would have printed them in places it
  leaves empty, so at least one of each pair was a cup goal and neither is a
  two-goal league scorer. The same test reads this club's own Elis Brumpton,
  whose figures are derived rather than transcribed, so there it is
  confirmation and not an entry.
- **THE STAT LEADERS PAGE SHOWS 25 ROWS AND THE DIVISION HAS MORE**, so a re-read is MERGED, never a wholesale replacement. The cut falls inside the one-goal group at surname R, and replacing the list would have deleted three real scorers and taken a goal off Three Little Birds, Bristol City and Haydons Park - each of which reconciles exactly with them in it. **Reconciling every club's scorers against the goals its table row claims is how a transcription is checked**: eight of the ten matched to the goal, and the two that did not named their own reason (one own goal, which Full-Time credits to nobody, and three scorers below the cut).
- **A transcribed fixture is a claim about who is playing.** The 4 October round was typed as Pure Football FC 1st Team v Sue's Angels when Full-Time has it as Pure Football v TSM Rovers, so the site carried a fixture the club is not in and the next-match card, the countdown and the programme all pointed at Barn Elms. A round that covers eight of ten clubs leaves two out, and nothing is invented for them.
- **`npm run verify` checks the transcription against itself.** `compareDivision()` in `stats.mjs` derives the table from the results and compares every club, treating a club the results never mention as a row of noughts, because on the first weekend five of nine clubs have not played and `compareTable` alone would fail all five. A published row claiming a match nobody transcribed still fails, which is the typo it exists for. The suite runs the same function, with two probes.
- **League Eight leads once its table has a match in it**: the league page opens on its tab ("How the division stands") with its results and next round under the table, the home page's table band shows its standings, and "Around the league" stays League Ten's ninety, which is what League Ten's own check is derived from. One list per division.
- **The next-match band says what happened last and where it left the club** ("Last time out: won 2-1 at home to Three Little Birds. 2nd in League Eight on 3 points."), counted from competitive matches, because it is the band the club always shows.
- **While League Eight is played, the table, the results and the fixtures lead the home page**, in that order and whatever `home:layout` says (`LEAGUE_FIRST` / `leagueUnderway()` in `home-layout.mjs`, mirrored in the panel's preview from `SEED.leagueFirst`). The club asked for all three at the top and its saved record has them off, which only an admin login can change. The table band shows all nine clubs, and **Around League Eight** (`leagueNowBand` in `home.mjs`) sits directly under it with the round just played, the next round and the scorers. Before a ball is kicked the record decides alone, and a suite probe holds it to that. **The scorers are transcribed** from Full-Time's stat leaders page into `scorers` (goals only; cards need every page of that list), shown under the League Eight table on the league page, and `compareScorers()` in `stats.mjs` fails `npm run verify` if a club's scorers come to more goals than its results. **Assists** ride on each scorer (`assists`) and in their own `assisters` list, shown as a second table under the scorers (a man with assists and no goals would otherwise appear nowhere), ranked like the scorers. **Where the club has asked Full-Time to correct an assist the file carries the club's figure, in `_clubAssists`, which a transcription reapplies after reading the page** - Charlie Dunkley 3 and Leon Burnett 4, both one more than Full-Time prints. It is a map rather than a sentence in `_assistsNote` because a figure defended only in prose is one the next re-read overwrites, which is exactly what happened to Burnett's.
- **A cup route is read off the draw, never inferred.** `src/lib/cups.mjs` over `src/data/cups-2627.json`, shown on `/fixtures.html#cups`. The league publishes each cup as a full bracket and prints a tie as "home -v- away", so **which side the club is on is already decided for every round to the final** and is read rather than guessed; a side reading "Winner of Tie N" is a branch, so **every club that could reach a round** is listed by walking it. The two draws were parsed tie by tie from the league's PDFs (27 and 106 ties, every number present exactly once, asserted) because Full-Time refuses automated clients as policy and serves a challenge page to a browser as well. **The divisions are a fact about a day** and `divisionsAsOf` says which: the club's transcription of the eleven division tables, highest first so "above" and "below" need no second list. BPR Vets is in the Lipton draw and in none of the eleven, so it carries no division rather than a guessed one. **A final is at a neutral ground, so neither club is at home in one.** The draw still prints a final as home against away, because a bracket has to name the sides, and repeating that would tell the club it was at The Reeves for a match played somewhere else. The site already held this rule for matches it has a record of - `neutral-venues.json`, and the Dylan Rigobert Trophy final at Robert Parker Stadium - and the cup route is the same rule applied to a round nobody has played yet. `neutralRounds` NAMES them in the data rather than the code testing for the word "Final", because which rounds are neutral is the league's decision. Two things the checks had to learn: the field does NOT widen strictly, because a bye gives a round exactly one known opponent, and the league really does have a division called **Graham Dodd Premier Division**, so the no-Division rule takes the league's own names out by name before testing rather than exempting the page.
- **A captaincy is a fact about a season.** The 25/26 leadership group (Jim El
  Bayati, Daniel McLane, Andrew Allen) is in the baseline; 26/27's (Daniel
  McLane captain, Andrew Allen vice) is in `src/data/recognition-extra.json`,
  which loses to the database on the id and to any stored leadership record
  for the same season. Every reader sorts leadership records newest first
  instead of `find`ing the first: a season tab shows its own group, the
  all-seasons tab and a player's chip show the latest, and a player's honours
  list every season's role.
- **The awards page's 26/27 tab printed 25/26.** "The record of the season"
  is a claim about the season the published table describes (`d.tableSeason`),
  so it shows on that tab and on all seasons, counted from that season's league
  games (it read 20 games for an 18-game season). The Man of the Match headline
  is the leader of the tab on screen, from that season's figures, and is left
  out when the lead is shared.
- **Player pages tag the seasons a player led** (`Top goalscorer · 26/27`), from
  `d.playersBySeason`, jointly where the lead is shared. The suite checks every
  season's leaders carry the tag and nobody else does.
- **A manager's record is a claim about a person, so it carries a date.** `managerRecord()` in `stats.mjs`, rendered by `src/templates/coach.mjs` on **`/coaches/<slug>.html`**, split 25/26, 26/27 and all seasons by the shared season bar. **It is his page, not the dugout's**: it was a band on `/coaches.html` first, where a record this detailed reads as the club's and where it could not be linked to. **Only the manager gets one** - a coach's record is the same list of matches with nothing to distinguish it, so a page each would say all three of them personally won eighteen games - and the staff page links to his card and to nobody else's. `coachPage` is a per-item renderer like `playerPage`, so it is excluded from the empty-club render by name and checked by name instead: the deploy runs the generator, and a manager exists before a brand-new club has kicked a ball. It composes what the engine already derives rather than counting the same matches a second way - `teamSummary` knows a walkover is three points and no goals, `byCompetition` and `formationUse` already group - and adds what a manager is judged on: players used, different starting elevens, team sheets. **Players used is the engine's appearance rule, not a count off the team sheets**: a name on the bench with nothing beside it is not an appearance, so the caller passes the season's players and the count is who actually played, which is what stops it disagreeing with the squad page. Competitive only, like every other published figure. The band above it is the club's figures under the whole dugout and says so; this one names somebody. **`from` is on the record rather than assumed**, because Stephen Epathite founded the club and his record IS the club's - so today's data cannot tell a working takeover date from one that is ignored, and the check that it works is crafted. Without it the next manager inherits eighteen wins he had nothing to do with.
- **A record with two holders names both.** The record grid derives its holders (`holdersOf`) and always did; the player streak cards above it took the top of a sort and printed one man. Four games into 26/27 all three runs were shared and only Charlie Dunkley was on the page, because he sorted first on goals and the man tying him had the same number of those - most consecutive starts is held by seven players. Two holders can reach the same run over DIFFERENT matches, so the dates are per holder and printed once only when they agree. The check derives the expected count for the season rather than asserting a number, because a record with one holder is a perfectly good record.
- **The records page lists milestones reached** (every 25 starts, 25 goals, 10
  assists, dated to the match), per season tab and all of them on all seasons,
  and every record card opens a breakdown for the tab it is in. A figure beside
  a player there is initial and surname, never the full name: a numeral next to
  a full name is what the squad-number check refuses.
- **A pre-season result is never a record.** The results page's biggest win for a season read the season's whole list, so 26/27's record of one League Eight win named the 4-1 BPR friendly; it reads `v.competitive` now, like every figure beside it, and the suite fails any season panel naming a friendly. The About page's biggest win and the home page's record against the next opponent read competitive matches for the same reason. Friendlies still appear wherever matches are LISTED (the results list and its filters, the match pages), which is where they belong.
- **A check about the summer builds the summer.** Fifteen checks read the shipped record as "before the first League Eight match" and went red on 6 September having caught nothing. They now construct that state (the record with this season's competitive matches taken out, matching a panel-saved row by `date` when it has no `iso`) and construct the after state too, so they hold whatever the date. A panel-drawn cover (`cover-match-*`, `cover-news-*`) is composed like the build's card, so the news card no longer prints a second chip and date over it.
- **A goalkeeper's season tab carries saves and saves a game** where the record has them (`keeping()` in `player.mjs`, the engine's own rule over that season's matches: the game counts if `keeper` names him and `saves` is a number). Only games with saves on record count toward the rate, and a season with none shows no tile rather than a nought; eight tiles lay out as two rows of four (`pf-tiles--8`). Luke Munns's 26/27: 8 saves in 1 game.
- **Every chart moves, and nothing beside a season's content is another season's.** After the draw the leading ring segment and the gauge glow slowly, a sheen crosses the columns and bars, bars grow one after another, and every chart figure counts up; all of it stops under reduced motion. On the player, stats and squad pages the charts are left to the scroll reveal on first load and replayed on every tab press (take `is-in` off, reflow, put it back); ring segments thicken and bars brighten on hover. The counts sitting outside the panels follow the tab: the heat map's positions (`data-pitch-counts`) and the stats table's players (`data-table-counts`). Career accolade chips in a player's hero say *All seasons*, and the pitch's SVG title carries no career figures.
- **A season's heat map shows that season's positions, and the tab script hides by attribute.** The layers are SVG `<g>` elements, which have no `hidden` property, so `el.hidden = true` hid nothing and every season's markers showed under every tab (Dean Knight's 26/27 pitch carried 25/26's wing-back beside his one right-back start). `[data-season-scope]` is toggled with `setAttribute('hidden')` now. The pitch has mown bands, full markings and a scan of light; the field blooms and the markers spring in again on every season press, and a wide player's heat runs long down the flank.
- **Player charts, redrawn.** Each season panel opens on **Share of the club's record**, a wheel (`profileWheel` in `player.mjs`) whose wedges are his figure as a percentage of the club's own total over the same matches: starts out of matches played, goals and goals-and-assists out of goals scored, assists out of every assist (the season's `d.playersBySeason`, or `d.players` for All seasons), wins out of the club's wins, clean sheets out of the club's clean sheets. It was a percentile against team-mates first and the club asked for the share instead. His photograph sits at the hub. **Starts, not appearances**, on the wheel and in the stats table's first column (`St`, and the per-start view divides by it): the club reads an appearance as starts plus bench outings, and the bench column already holds those. **The squad page and the player pages lead with starts too**: a player's opening sentence ("29 starts in 25/26, 2 off the bench, ..."), his first tile ("Starts, of 33 played"), the section and tab counts, the competition table (`St`, from the `starts` the profile now counts per competition), home and away (from the timeline's `started`), the squad comparison, and the meta description. A squad card reads Starts and Bench, Bench being every naming as a substitute (`subApps`), the same pair as the stats table; the squad chart is "Most starts". **Milestones and records count starts as well**, at the club's request: the milestone step is `starts` under the label "starts" (`MILESTONE_STEPS` in `stats.mjs`), the club record is "Most starts" in `clubRecords()`, on the records page ("Most starts", "First to 25 starts") and on the About page, and the programme's record chart and what-is-close list follow. The "Who turns up" home band lists starts too (it had been listing appearances under the unit "starts"); its key stays `appearances` because the club's saved running order names it that way. Appearances are still derived and still published where a page says appearances. **Match by match** is one `<g class="pf-col">` per match that grows in turn and names its match on hover; the results ring has a turning tick ring; the share is a 240-degree dial with a needle; home and away are mirrored bars. The running plot is revealed by a clip wipe (`pf-plot__wipe`), because a dash length measured in the stretched chart's own units stopped the line two thirds of the way along, and its dots and end are zero-length round-capped strokes so they stay round. The heaviest profile sits at 169KB of the 170KB ceiling: the heat circles lost their class and opacity attribute and the per-position match rows lost their indentation to pay for the wheel.
- **The squad page has "In pictures" too** (`picsBand` in `squad.mjs`, one `data-sq-chart-view` panel per season tab, switched in the squad script's `apply()`): players used by position (the hero's own "Players used" pool, which the suite holds them to), how the appearances came (from the start or off the bench), the six most used, and for a season who was new, retained or back (the derived statuses, read per season). Its CSS is in `32-squad.css`.
- **The squad page separates its seasons the same way.** It opens on the latest season with a competitive match played (`DEF` in `squad.mjs`), not the first tab, and everything drawn before the script runs is that tab's. The past players band follows the tab: its count is rewritten (`data-past-count`), and a season none of them played in hides the band and its Retired / Departed / Now on the staff sections instead of printing "17 in all" over nobody.
- **Player figures are league and cup together, never pre-season, and never split.** A league-only count with the cups on a "Cup ties" tab was built and taken down the same afternoon: the club does not want cup ties separated from the league. Pre-season appears on the results page and nowhere in player figures. The league page's "Not just the league" covers the latest season with a cup, leaves friendlies out and hides with that season's division tab.
- **A player's season tab is that season, and every season has its own tab.** `player.mjs` counted friendlies into the club's total ("1 of 7 played" for one League Eight match), and its opening sentence printed career totals dated to the current season, which is how 25/26 read as 26/27 on every profile. The totals are competitive only (league and cup, never pre-season), an **All seasons** tab sits last (`data-season-all`), and **a season tab shows that season and nothing else**: the opening sentence rides on `data-lede-<i>` and the tab script swaps it, and the bands counted over the whole career (against the squad, the detail, recognition) carry `data-season-scope="all"` and show only under All seasons. **The player stats page has "In pictures" too** (`picsBand` in `stats.mjs`, one `data-chart-view` panel per season view, switched with the leaders and the share): every match as goals scored above the line and conceded below, the results as a ring, the goals by position, and the six biggest goal-and-assist figures. Its CSS is in `34-stats.css`, not `home.css`, which is near its ceiling. **Each player page's season panel has "In pictures"**: a results ring (won, drawn, lost when playing), a share gauge (his part in the goals scored while he played, or clean sheet rate for a keeper), a home-and-away split, and match-by-match columns (season tabs only; under All seasons they would be the longest season again). Built at build time as inline SVG from the same profile as the figures, results told apart by shade of the one accent, animated on reveal under `html.js` with a reduced-motion rest, and held by the suite to agreeing with the record printed beside them. The All seasons panel drops the running-total plot unless more than one season has one, and drops "The last time out", both of which were the latest season again. **The heat map follows the tab, in one band.** Each season's heat is built from that season's team sheets - a start once per position named, a bench place half - and drawn as its own `<g data-season-scope="i">` layer on one pitch, with All seasons carrying the career layer (a player with one season has one layer scoped `"i all"`). The position list is one list whose rows carry every tab's count and bar width in `data-heat`, and each match row is written once, tagged with its season. Three separate bands put a profile at 207KB, most of it the same match rows twice, and the interaction script only ever wired the first. The page opens on the latest season the player played in, or All seasons if he played in none; with the script blocked everything shows.
- **Goal clips the club sends are filed in `src/data/match-clips.json`**, against a match id and the goal's place in that match's own goal list, with the web encodes in `/assets/video` (1080p H.264, `+faststart`, from the club's 4K HEVC originals). The panel's clip slots write to the database, which a developer machine cannot, so this is the same device as `fixtures-2627.json`. `d.goalFilmFor(m)` resolves each clip's scorer and assist from the record, never from the file, and the match page shows each one captioned "Goal 1 · scorer, assisted by ..." under the result's cover (`poster`, `preload="none"`), anchored `#goal-N`; the videos page lists them linking there. First filed: both goals of the 2-1 against Three Little Birds (Jon Lloyd from Charlie Dunkley, then Charlie Dunkley from Leon Burnett, with a headed pass). The suite checks every filed clip against its page and the file on disk.
- **The registered squad is the club's FA registration list**, transcribed in `src/data/registered-2627.json` (names as registered: Jack Bridges, Robert Heath, Ade Owolana). The sponsors page's "Sponsor a player's season" shelf reads it rather than the squad record, links each name by `num`, and leaves the manager off (`sponsorship: false`). On 12 September 2026 the club's record was brought into line with it through the panel: Louis Allen, Danny Cain, George Churchill and Samuel Nichols added (42-45), Jim El Bayati, Richard Epathite, Danny Jackson, David Jones, Daniel Rand, Kafele Brown, Alfie James Inman and Malachi Mullings set In the squad for 26/27, Harry Pyke Left the club, the three renames made, and the trialist entries for Liam Alford and Liam Kirby removed once the 2 August friendly credited Liam Kirby's signed record. **A player with no status entry and no 26/27 team sheet reads as "Not at the club" and the Squad screen offers no dropdown for him**, so that state has to be written to `roster:status` directly.
### A position is where he plays THIS season

`inferPositionsNow()` in `dataset.mjs`. A player's published position is his
**most played position in the latest season with team sheets** - the single
code with the most weight, a start counting one and a bench naming half, which
is the same currency the heat map is drawn in.

**It beats a position the club has stated, and that is a reversal.** The old
rule was *a stated position wins over the inferred one, full stop*, and the
argument for it was sound as far as it went: inference over a CAREER is the
right answer for a man nobody has said anything about and the wrong one the
moment he is moved, because "a left wing back playing as a forward this season
cannot be discovered by reading last year's sheets". True of last year's
sheets. Not true of this year's. Read the season the club is actually playing
and the move is discoverable, so the stated position stops being the only way
to express one - and **seven men were being published at last season's
position**: Dean Knight had started at right wing back eight times in 26/27 and
the site said right back, Daniel McLane at left centre back eight times and the
site said centre back, Andrew Allen at left wing back where the site said left
back.

**The order is now: this season, then what the club said, then the career, then
nothing.** The middle term still matters and is still why the panel's position
field is not decoration - it is the whole answer for a signing who has not
played, and the answer wherever a season's record is thin or tied.

**IT REFUSES A THIN OR A TIED ANSWER, and that is what makes it safe above the
club's own word.** One appearance is not a position: Tom Sheehan has a single
start at left centre back and the club calls him a right back, and overturning
that on one afternoon would be the site arguing with the club on no evidence.
A tie is not a most-played position either - Jon Lloyd has been used at six
places, one apiece, and whichever came out of the sort first is not an answer
about football. The floor is two starts' worth, so four bench namings reach it
and three do not. Both fall through to what the club said, so this can only
ever speak where the record is unambiguous: it answers for 13 of the squad and
is silent for the rest.

**The season is the latest one WITH TEAM SHEETS, never a date and never a
name.** In July a new season has none, so the answer falls back to the last
season that had them on its own; in August it reads the friendlies, because
where a man stood in a friendly is still where he stood. Typing a season in
would be wrong from the following July, which is the rule this file already
keeps for copy and is no different here.

**Last season is untouched**, which is the club's instruction and also the
mechanism: a man with no clear current season keeps every word he had, so the
retired and the departed are described exactly as before. The 25/26 season tab,
the per-season heat map and every historical figure were already derived per
season and none of them moved.

**`positions-extra.json` keeps its overridden entries.** Six of the eighteen are
currently beaten by the season reading, and deleting one because of that would
blank the man the week he stops playing there. The file's note says so.

**The suite asks both halves, and the second is the one a change like this
drops**: that a clear season reading is what gets published, that it moved at
least four men the file disagrees with, and that a stated position still beats
the career reading. **The check for the move reads the published position, not
the function** - its first version asked whether the file and the season
disagreed, which is a fact about two inputs and true whichever of them wins, so
putting the stated position back on top left it green while the squad page went
back to last season's answers. The floor and the tie rule are asked on
**crafted** sheets, because no man in the archive sits exactly at the floor or
at a dead tie at two, and a check over real data passes with both deleted.
Five probes: the precedence, the floor, the tie rule, the season window, and
the stated-beats-career half.

#### And the job he does there

A role is attached to a position and never instead of one - a false nine is a
centre forward with a job - so **it is counted AT one**. `inferRolesNow()`
tallies the same season's spells keyed on the PAIR, and the squad record reads
the column for the position the site actually publishes. Ten men carry one:
Knight is an overlapping full back, Munns a shot stopper, Dunkley a channel
runner, McLane and El Bayati ball-playing centre backs.

- **Keying on the pair is the whole safety.** Read a man's roles without it and
  Stewart Luwawa, published at left defensive midfielder, wears *Ball-playing
  centre back* - a real role of his, earned in the two matches he spent at
  right centre back, printed beside a position he did not earn it at. That
  reads perfectly and is a different man's season, which is why the check is
  of the PUBLISHED role against the published position rather than of the
  function against itself, and why the probe is the one that removes the key.
- **The same floor and the same tie rule as the position**, from the same
  constant. One afternoon is not a role, and a dead heat between two jobs is
  not an answer about football: Andrew Allen has an inverted full back, an
  overlapping one and a defensive one at left wing back this season, so he is
  published with no role at all, which is the honest answer. Both are asked on
  **crafted** sheets, because nobody in the archive sits exactly at the floor
  or at a dead tie and a check over real data passes with both deleted.
- **A STATED POSITION CARRIES NO ROLE, AND NEEDS NO RULE TO SAY SO.** It is a
  sentence rather than a place on the pitch, it has no code, and there is
  nothing to read a role at. The first version of this guarded it explicitly
  and the probe said what that was worth: removing the guard changed not one
  published byte, because it could never fire. A guard that cannot fail is a
  comment pretending to be code. The check stayed - twenty-odd men are
  published from a stated position, so it is a fact about the shipped page -
  and it is probed by breaking the branch that sets it instead.
- **It rides INSIDE the position's own chip**, as the sub-label an accolade
  already uses for its season, because one fact about one man is one object
  and two pills would read as two claims. `.pf-chip--pos i` needed an ink of
  its own: the generic rule's `--volt-text` is a colour for volt ON the
  canvas and the position chip is a solid volt FILL, so it is
  `--text-on-brand-2`, the token this project already settled on for a small
  secondary label inside a filled orange pill. On a 150px squad card it is a
  second line under a hairline rather than inline, where the two names would
  read as one run-on phrase.

- **Stated positions group by the first position named, midfield before defence.** The club gave a position for every registered player (positions-extra.json for those without a panel record, the record itself for the rest). The old rule tested "def" first, so "Defensive midfielder" filed a holding midfielder with the defenders.
- **The home page tab reads "League Eight 26/27 · Sue's Angels FC"** once the division has a match played (`homeMeta` in `build.mjs`), overriding the recovered "League Ten Champions" title; before that the recovered title stands.
- **The hero and ticker quote the title season's record**, not every league match: from the first League Eight result they read "19 wins from 19 · League Ten Champions 25/26".
- **A cover wears the opponent's badge through the site's resolver.** `make-covers.mjs` and the panel looked a badge up by exact stored name, so eight cards (BPR Men's, Woking Veterans Sundays...) wore the club crest twice. The seed now keys every opponent under its stored name.
- **The player stats page says why a new season is not showing.** It opens on the newest season with figures, and figures come from team sheets, so a result saved without one leaves it on last season. It now says which season has started and that its team sheet is what switches it over.

### The matchday squad is the eleven and the bench

Enter result fills the team sheet from the squad picked on the Matchday screen, **first eleven in, the rest on the bench**, and the screen called all sixteen "Player N", so a keeper picked in slot 14 went onto the sheet as a substitute. The slots are **Starter 1-11 and Substitute 1-5** now, and `squadStarters` is saved beside `squad` so a blank in the eleven never promotes a substitute; the match form reads it first and falls back to eleven for a squad saved before it existed. The dropdowns are grouped by position in surname order, a player picked in one slot is greyed out in the others, a line underneath counts the eleven and the bench and says when there is no goalkeeper in it, and **Copy for WhatsApp** puts the fixture, the eleven and the substitutes on the clipboard, with a box to copy from where the browser refuses. The checklist no longer shows two "after the match" rows before kick-off. Switching match used to re-run the screen on the same element, stacking a click handler each time so one Save could write to two fixtures; it redraws the panel fresh.

### What the website is actually read for

The club publishes 151 pages and had no way of knowing which of them anybody
opens. **Control panel → Website stats** answers it: what gets read, where in
the world the reader is, what sent them, what they read it on, how long they
stayed and how far down they got. `migrations/007_page_stats.sql`,
`src/scripts/30-stats.js`, `src/admin/lazy/85-stats.js`.

- **A row is a COUNT, not a visit, and that is the whole design.** The beacon
  calls `record_page_view`, which adds one to a bucket keyed by (day, page,
  zone, source, device). Two readers of the same page from the same zone on
  the same day are one row with `views: 2`. An individual visit cannot be
  reconstructed afterwards **by somebody with the database open**, which is a
  stronger property than promising not to look. It matters here because this
  records more than `band_views` does: one row per view carrying day, page,
  zone, source, dwell and depth is rich enough to pick a single person out of
  a quiet day.
- **So it sits outside the consent gate**, on exactly the reasoning 004 wrote
  down: no identifier of any kind, no cookie, no address, no user agent, no
  time finer than the day. If anything identifying is ever added it belongs
  behind the gate that GA and the Meta pixel sit behind.
- **Where in the world is the device's time zone, not its address.** The
  browser sends what it already knew (`Europe/London`) and **the panel** maps
  it to a country, because the map is a hundred-odd entries read by one screen
  and mapping on the way in would put it in `sa.js`, which every visitor to
  every page downloads. Same rule that moved `homeBands` out of
  `control-seed.js`. It is wrong for a VPN and a travelling phone and the
  screen says so. An unmapped zone reports its REGION rather than vanishing.
- **Anon cannot touch the table, only the function.** Tighter than
  `band_views`, where anon may insert whatever it likes. `record_page_view` is
  `SECURITY DEFINER` and clamps every argument - a path is shape-checked, a
  device must be one of three, seconds and depth are bounded - so junk and
  inflation stop at the door rather than in the panel.
- **It counts views, not visitors, and the screen says so.** With no
  identifier two views cannot be told apart, so unique visitors is a number
  this cannot honestly produce. It also counts only readers running
  JavaScript, which leaves out most crawlers and flatters the figures.
- **The beacon fires on `visibilitychange`, never `beforeunload`.**
  Registering the latter disables the back/forward cache in some browsers,
  which is a real cost to the reader in exchange for a counter. `pagehide`
  covers the desktop close; one `sent` latch means a tab hidden and re-shown
  records one view rather than one per glance.
- **A page shorter than the window is 100% scrolled, not 0%.** Without that
  every short page reports as nobody scrolling rather than as nothing to
  scroll.
- **`sa.js` 16 → 17KB, and the 444 bytes are named** in `run.mjs` beside the
  ceiling, measured by building without the beacon and with it. The ceiling's
  own comment demands that; this is the first raise to answer it.
- **When it is read is a second table, and that is the whole design.** The
  obvious way to add the hour is a column on `page_stats`, and it is the wrong
  one: that table's privacy property holds because the key is coarse enough
  that real readers collide in it, and a 24-way split of a key already
  carrying day, page, zone, source and device turns most buckets back into one
  view each - the single reader from Europe/Zurich, on the sponsors page, at
  23:00. `page_stats_hourly` is keyed (day, hour, path) and carries **no zone,
  no source and no device**, so it can say "eleven views of the squad page at
  8pm on Tuesday" and can never say who. The two cannot be joined back into a
  visit because neither holds anything to join on. `migrations/008_page_stats_detail.sql`.
- **The hour is the READER'S, not the server's.** "People read this at eight in
  the evening" is a fact about a habit; converted to a server clock it is a
  fact about nothing.
- **The world map is data, not a picture, and carries no library.**
  `MAP_GRID` is a 150x64 bitmap of where land is, rasterised once from Natural
  Earth's 110m outline and stored as 1,600 characters of base64. One `<path>`
  of round-capped dots draws all 2,856 land cells, because a zero-length
  subpath with a round cap paints a dot: one DOM node instead of 2,856. The
  bubbles are circles at each country's centroid, sized by **area** rather
  than radius so twice the views does not look like four times.
- **Nothing on the screen ever measures the page.** No `getBoundingClientRect`,
  no `getComputedStyle`, no canvas: every chart is sized in its own viewBox
  and scaled by CSS, which is what lets the whole screen render in the suite's
  DOM - it has neither layout nor a cascade and throws rather than inventing
  them.
- **`control-stats.js` 5 → 11KB and `control.css` 6 → 7KB, both measured.**
  Strip the grid and the two lookup tables out of the shipped chunk and it
  gzips to 7.7KB, so the data is 2.4KB of the 10.2. The sheet grew 383 bytes
  for the four components the panel did not already have. The alternative was
  a charting library, which would have cost more than all of it.
- **The browser check was rendering the empty state, and that is the defect
  this whole file exists to catch.** `scripts/visual.mjs` stubbed `CP.rest` to
  `[]`, so the one screen built entirely on it drew "nothing recorded yet" at
  all three widths and the map, the trend, the heatmap and every table on it
  were never rendered in a real browser at all. The stub serves figures now,
  and the check **asks the screen directly** whether it drew 2,856 land dots,
  a marker, 168 heatmap cells and a trend - proved by breaking the threshold
  and watching it go red.
- **Four defects found by the probes, not by reading the code.** The heatmap
  bucketed a missing hour under the key `2:NaN`, so a site still shipping the
  old beacon would have drawn 168 empty squares that read as a week nobody
  visited; empty cells were hidden by putting the opacity on the same element
  as the outline, so the grid drew as five floating bars; a check read
  squad.html's figure off the day table's "most read" column and reported 10
  for a page with 7; and the drill-down check matched `7 of the period's 24
  views` inside **`17` of the period's 24 views**, so it passed on an
  unfiltered panel.
- **Inert until the migration is run.** Until then every call is a 404, the
  failure is swallowed, and the screen names the file that turns it on rather
  than showing an empty page that reads as broken. **007 has been run, and so
  has everything else.** Checked 11 November 2026 without a sign-in, by this
  file's own technique - `200 []` is RLS on a table that exists, `PGRST205` is
  no table - and every table created by 002 to 012 answered `200 []`, with
  005's diagnostic table gone as 006 intended. The audit is written down at
  the foot of `migrations/016_page_stats_cleanup.sql`. 008 is the one it
  cannot answer, because 008 and 009 both create `page_stats_hourly`, and it
  does not matter: 009 supersedes it.
- **A swallowed failure hid a total outage for eight days.** 008 was never run
  on the database, and from 4 September 2026 the beacon sent `p_hour` to
  `record_page_view`. PostgREST resolves a function by argument NAMES, found
  none taking `p_hour`, and refused every call (`PGRST202`), so nothing at all
  was recorded from 4 to 12 September. The page view call now sends exactly
  007's six arguments and the suite holds it to that; the hour and the route
  go to `record_page_route` in a second call, so a missing migration loses only
  what it adds. **An anonymous GET of a table tells you which migrations are
  live**: `200 []` is RLS on a table that exists, `PGRST205` is no table.
- **The route is counted a step at a time** (`migrations/009_page_routes.sql`,
  which also creates 008's hourly table, so 008 need never be run). One count
  per (day, `came_from`, path), where `came_from` is the previous page on this
  site, the sending host, or empty. The screen shows where people landed from
  outside and how they moved page to page, and a focused page shows what came
  into it and where readers went next. It is never a journey: no identifier,
  so two steps sharing a page cannot be joined into one reader. No zone and no
  device, for 008's reason.
- **Tagged links and clicks** (`migrations/010_page_events.sql`, each its own
  call for the lesson of 008). `?from=insta-story` (or `utm_campaign` /
  `utm_source`) on a link the club shares is counted per (day, tag, page) and
  taken out of the address bar. Clicks are counted per (day, page, kind,
  target), where kind is one of download, donate, social, outbound, contact,
  video or form and the target is a path or a bare host, never anything typed.
  The suite holds every kind the beacon sends to the list the function accepts.
- **The screen is a data desk now, and it prints.** Seven numbered chapters
  under a sticky rail (headline and today, trends, audience, arrivals and
  routes, content, engagement, about the figures). Today at a glance; the
  shape of the period (a match day against any other day, from the
  catalogue's match dates, the average day of the week over every calendar
  day including the empty ones, week by week, month by month); a seven-day
  average over the daily trend; rings for every share, one accent at falling
  strengths; where people left (a page's views less the views that came from
  it, an estimate and labelled one); a tagged link builder; clicks. **Sponsor
  report** renders the same view as a warm-paper page appended to `body`, and
  print CSS hides every other child of `body`. Every figure in it is views and
  its footnote says so.
- **The share bar had never drawn on this screen.** `bar()` writes a `span`
  and `.pipebar` set no display, so every bar was an inline element with no
  height. Found in the first screenshot of the redesign.
- **Towns and whole journeys** (`migrations/011_page_places_trails.sql`).
  - **Towns come from Vercel, through our own function.** Vercel's edge sends
    `x-vercel-ip-country`, `-country-region`, `-city`, `-latitude` and
    `-longitude` to `api/view.js`, which the beacon calls once per view and
    which calls `record_page_place` with the anon key. It reads no body and no
    address, and the suite holds it to that. One count per (day, country,
    region, town), position rounded to 0.1 degrees, no page, for 008's reason.
    `tooMany(req, max, bucket)` gives it 90 a minute in its own bucket, because
    a reader clicking through pages is not a flood.
  - **The UK close-up has its own land grid**, 100x149 cells rasterised from
    Natural Earth's 1:50m land outline (`UK` in `85-stats.js`); the world grid
    gives Great Britain about six dots. Map labels go biggest town first and
    skip any that would land on one already placed.
  - **A journey is the pages read in one tab, kept in `sessionStorage`**, sent
    with every view as the route SO FAR (`instagram.com>/programme.html>/squad.html`;
    `''` is direct, `new-tab` a page opened in a tab of its own). A reload is
    not a step, half an hour idle starts a new journey, eight pages is the cap.
    A journey ENDED on a route when it went no further: the route's count less
    the counts of routes one page longer (`journeyData()`). The screen draws a
    flow (source, first, second, third page, with leavers in grey), the
    commonest complete journeys as chips, journey lengths, where journeys end,
    and an explorer showing what came just before and after any page.
- **The period is any two days** (`range()`, `periodText()`, `presetOf()`):
  today, yesterday, 7, 30, 90 days, this month, last month, all time, or two
  dates. The period before is the same number of days immediately before, and
  the suite clicks the controls and reads the query they send.
- **The screen knows what the site PUBLISHES, not only what was read.**
  `stats-pages.json` is written by the build - every route, its real title,
  what kind of page it is, and the day a match was played or an article went
  up - and this screen fetches it. Two of the most useful questions need it:
  what a page is *called* (a reader did not come for
  `/players/charlie-dunkley.html`), and **which pages nobody opened**, which
  traffic cannot answer on its own because a page with no views writes no row.
  99 of the site's 106 published pages had no views in the sample period, and
  that number is only obtainable by comparing the two.
  - **Fetched, not seeded.** 10KB of titles and dates read by one screen most
    people never open. In `control-seed.js` every panel would pay for it; in
    the chunk it would double the chunk. Same rule as `homeBands`, third time.
  - **Every use of it is optional.** With the fetch failing, a page is its
    address, the sections that need dates say so and name the file, and every
    other figure is unchanged. The suite renders both states.
- **A date has to be one.** Article rows carry both an ISO timestamp and a
  human `20 Jul 2026`, and slicing ten characters off the second produced
  `20 Jul 202` - a string that sorts wrongly, parses to nothing and would have
  marked the chart on a day that does not exist. `isoDay()` parses and reads
  back **local** components, because `2026-07-19T23:06Z` is the 20th in London
  and `toISOString()` would mark the day before the thing happened.
- **One filter, applied once.** Part of the site, country, source and device
  narrow *every* figure on the screen, in `view()`. A filter each section
  applied for itself is how a total comes to disagree with the rows under it.
  The dropdowns are built from the **unfiltered** period on purpose, so
  choosing a country cannot empty the source list and strand somebody - which
  is also why the check for "narrowing takes every other figure with it" reads
  the table cells and not the whole screen, having first failed on the control
  that makes the filter usable.
- **What moved, ranked by size and not by percentage.** One view becoming
  three is a 200% rise and is not news on a club website. Pages that vanished
  are movers too, so the list is built from the union of both periods rather
  than from what is here now.
- **The trend says what the club DID.** Vertical marks on the days a match was
  played or an article went up, from the catalogue's real dates, and the
  previous period laid over as a dashed line where the two are the same
  length. A traffic chart with no idea what happened is a line moving for no
  stated reason.
- **`control-stats.js` 11 → 15KB.** The page list is not in it.

### The law the website stats run under

**Checked in September 2026 against PECR regulation 6 as amended by the Data
(Use and Access) Act 2025 (in force 5 February 2026) and the ICO's final
storage and access guidance (29 April 2026). The club asked to be nowhere near
the line, so this reads the rules conservatively.**

- **Anonymous statistics need no consent, but they have three conditions,
  and each is code.**
  - The only purpose is improving this website.
  - The visitor is told clearly: the banner and `/privacy.html`.
  - The visitor can object simply and free, and counting stops when they do.

  `window.saPrivacy.allows('stats')` (in `src/scripts/20-consent.js`) is false
  until the banner has been on screen or a choice saved, and false after an
  objection. `30-stats.js` asks it at every entry point, and so does the home
  page band counter. The tab's journey storage is read and written only as a
  view is sent, never on arrival. The suite checks each of these.
- **Showing those figures to sponsors is a different purpose**, so it is
  outside the exception and needs opt-in consent. The stats screen's report
  is labelled **Internal report** and says so. Sponsor figures must come from
  visitors who consented to that purpose, never from the exempt counts.
- **Consent purposes are off by default and need a SAVED choice**; a default
  is never consent. Google Analytics and the Meta pixel only appear as
  choices when configured. "Reject all" has exactly the class of "Accept all"
  (asserted). Withdrawing consent to a third party that is already running
  reloads the page without it.
- **Global Privacy Control and Do Not Track count as an objection.** The law
  does not require this; the club asked for margin.
- **Never built, with or without consent:** session replay, fingerprinting,
  reading form input before it is sent, IP-to-company lookup.
- **Everything else the ICO's table allows is built** (`migrations/012_page_detail_and_consented.sql`,
  the THE DETAIL block in `30-stats.js`, and the new sections on the stats
  screen). All of it is anonymous statistics:
  - where clicks land, as twentieths of a page's width and half-percent steps
    of its height, including dead clicks and rage clicks;
  - copy events, by position only;
  - scroll depth in tenths, and time on screen for each section;
  - video watch-through and photo opens (`00-core.js` announces `sa-photo`);
  - page speed banded and graded against Google's thresholds;
  - errors with every digit and address stripped;
  - browser and settings, sent together and stored ONE ROW PER SETTING so no
    row combines them;
  - funnels, counted once per tab and only in order (`sa-funnel`);
  - form fields by NAME, never value.

  The observers that measure over time are not started until `allowed()` is
  true.
- **The two consent purposes are built too**, behind `saPrivacy.allows()` and
  a saved choice (consent version 2 re-asks everybody once):
  - **Figures for sponsors:** `audience_*` tables, and `/api/view?audience=1`
    for the town. The stats screen's **Sponsor report** is built from these
    alone and appears only once they hold something; the Internal report
    stays internal.
  - **Returning visits:** `sa-visits` holds a day count and the last day, and
    only a band is sent. Withdrawing deletes it.

  `privacy_choices` counts answers per day without saying who.
  `purge_page_stats()` deletes anything older than three years (the button in
  Site health), which is what makes the privacy page's retention promise true.
- **Migrations are parsed before they are handed over.** Postgres's own parser
  (`@libpg-query/parser`, installed in a scratch folder, never in the repo),
  including every PL/pgSQL body. It caught `returning` used as a column
  name, which is a reserved word and would have failed the whole file. Its
  statement offsets are BYTES, so slice a UTF-8 Buffer, not the string.
- **`/privacy.html` makes claims about code** (`src/templates/privacy.mjs`).
  It names every device key the stats keep (asserted) and cites the ICO and
  legislation.gov.uk (`SOURCES.ico`, `SOURCES.pecr`). Every page links to it
  (asserted). Change what is counted and that page changes with it.
- **A form is personal data, and its notice sits beside it.** The contact,
  join and newsletter forms send names, emails, phone numbers and messages to
  Supabase, Resend (a notice to the club's Gmail) and MailerLite, and for
  months the privacy page covered only the stats. `#forms` on `/privacy.html`
  is the UK GDPR notice: what is sent, where, the lawful basis (legitimate
  interest for an enquiry, consent for the newsletter), retention and rights.
  **Every `form[data-enquiry]` and `form[data-subscribe]` links to it within
  a few hundred characters**, asserted per form rather than per page, because
  the footer's link would otherwise vouch for a form further up.
- **Enquiries delete themselves** (`migrations/013_enquiry_retention.sql`).
  `purge_old_enquiries()` removes a row once nothing from the same address has
  arrived in two years (a conversation, not a row, is what ages out), and
  pg_cron runs it nightly at 03:17 UTC. Execute is revoked from anon and
  authenticated, so it cannot be called over the API.
- **Leaving the newsletter leaves the supporter list too**
  (`api/newsletter-left.js`, `migrations/015_newsletter_leavers.sql`). The
  unsubscribe link is MailerLite's, so MailerLite calls this as a webhook on
  `subscriber.unsubscribed`, `subscriber.spam_reported` and (batched)
  `subscriber.deleted`. **Nothing is believed unsigned**: the `Signature`
  header is an HMAC-SHA256 of the RAW body, checked in constant time before
  parsing, which is why the body is read from the stream and never through
  `req.body`. The delete is `forget_supporter(email, key)`, callable by anon
  but refused without `SUPPORTERS_FORGET_KEY`, whose SHA-256 sits in the
  `private` schema the API cannot see: no all-powerful Supabase key on
  Vercel. The suite runs the handler: a forged request removes nobody, a
  signed one removes exactly that address. Inert until MailerLite is.
- **Website stats delete themselves too** (`migrations/014_page_stats_retention.sql`).
  012's `purge_page_stats()` checks `is_club_admin()`, and a pg_cron job has no
  signed-in user, so scheduling it would have raised `not allowed` every night.
  The delete is `purge_page_stats_now()` (execute revoked from anon and
  authenticated), the button's function keeps its admin check and calls it, and
  `purge-old-page-stats` runs it at 03:27 UTC. One table list, so the button
  and the job cannot disagree.
- **A YouTube video is a still until somebody presses play.** An iframe, even
  `youtube-nocookie` and `loading="lazy"`, contacts Google when it scrolls
  into view, which is a third party reaching the device before anybody asked.
  `report.mjs` ships `a.mr-yt[data-yt]` wearing the match's cover and a line
  saying where it plays from; `00-core.js` swaps in the iframe on the press,
  for the one embed address shape the build writes. Without scripts the link
  opens YouTube. The suite fails any shipped page with a YouTube iframe.

### A descendant space is not every space

`src/test/dom.mjs` split a selector on `/\s+/`, so
`[data-val="United Kingdom"]` was torn in half and reported as an unsupported
selector. That is the worst of both answers: the syntax **is** supported, and
a real check could not be written with it. `splitCombinators()` tracks bracket
depth the way `splitTop` already did, so a space inside an attribute value or
a `:not()` stays where it is. Found by writing the check the DOM said it
could not parse, which is exactly what that error message asks for.
- **`CP.rest` in the test harness answered `[]` unconditionally**, so any
  screen built on it could only ever be rendered empty and its arithmetic was
  untestable. It takes crafted rows now, and the suite hands the shipped
  screen four and reads what came out. Three probes: a broken zone map, a
  broken sum, and a blank referrer label. Two of the three checks were **weak
  when first written** and the probes are what said so - the headline total is
  summed off the rows rather than through `roll()`, so a broken aggregation
  left it correct; and "Direct or unknown" matched the paragraph explaining
  the phrase rather than the table cell.

### A match report, drawn (26/27 onwards)

`src/lib/report-visuals.mjs`, band `40-report.css`, wired in
`src/templates/report.mjs`. The page carried the scoreline, three columns of
names and the prose; every other fact the club records about a match reached no
reader at all. The minute each goal went in, what it was struck with and from
where, who made it and how, the shape the eleven played, who came on for whom:
all of it in the record, none of it on the page, so a 4-0 away in a cup tie and
a 1-0 at home read as the same document with different nouns.

**Fifteen things**: the two crests behind the scoreboard (or the match
photograph where the club has one); the board assembling itself on load; a
pinned mini-scoreboard with a reading line; the numbers of the match, counting
up; the match minute by minute, ours above the line and theirs below; the
margin as a staircase under it; a card per goal with the recorded detail; a
mini pitch per goal marking the band it was struck from; the eleven drawn in
the shape the club recorded; a face and a full position on every row of the
team sheet, each row a link to the profile; the head-to-head as outcome pips;
where the result left the club; one match either side; the prose set with a
stand-first and a drop cap; and the players' names in that prose linked.

- **FROM 26/27 ONWARDS, AND THAT IS THE CLUB'S DECISION**, not a capability
  test. It is true that 25/26 records carry almost none of this detail, so most
  of these bands would empty themselves on an older match anyway, and "it would
  look thin" is still not the reason. `RICH_FROM` is a named constant with the
  reason beside it. The suite asks the gate **both ways**, because a check that
  only confirms 26/27 gained something passes just as happily on the day the
  archive gains it too.
- **NOT ONE BYTE OF NEW JAVASCRIPT.** `sa.js` had 235 bytes under its 24KB
  ceiling, and fifteen visual changes to one page family are not a reason to
  raise it. The reveal rides on `.rv`, which the home script already watches on
  every page; the figures tick through the `[data-count]` mechanism the player
  charts already use (`pf-tiles` and `pf-stat` are the hooks, and both carry
  rules of their own here, because a class a page uses and no sheet it loads
  defines is how a screen renders correct markup and looks like nothing); the
  pinned board is `position: sticky`; the reading line is a scroll-driven CSS
  animation, absent rather than broken where a browser has not got one. Every
  fact survives scripting being blocked.
- **The pinned board must stay outside every `.sec`.** That rule is
  `overflow: hidden` site-wide, which creates a scroll container and stops a
  sticky child moving at all, with nothing on screen to say why. Asserted.
- **Nothing is invented.** A goal with no minute is listed after the timeline
  rather than placed at minute zero, which is the trap the assist pairing fell
  into. A 94th-minute goal is drawn at the right-hand edge and aligned to it,
  not centred half off the page. A sheet with no positions on most of the
  eleven draws no pitch rather than a pile on the halfway line. A first meeting
  says so instead of printing an empty record. A friendly produces no standing,
  because it counts towards nothing.
- **The standing is counted AS AT THE MATCH**, from the transcribed division
  results up to and including that day, never from the live table. A page about
  September captioned with October's position is wrong in a way nobody spots,
  because both numbers are real. The suite asserts it moves between two
  matches, which is the only way to tell it from the live table.
- **A goal the opponents scored that is not on the record is said out loud.**
  Ten archive records are short of a line under Their goals, so the lane under
  the axis is empty beside a tile reading "Conceded 1", which reads as
  something that failed to draw. The record checker already counts this; the
  page now says it where it shows.
- **The card does not take `goal-N`.** The video band already owns that id for
  every goal the club has filed film of, and two elements answering to one id
  is a page where a link lands on whichever the browser saw first. Cards are
  `g-N` and link AT the film.
- **The face sits inside the player's link.** An `alt=""` photograph is correct
  exactly when the thing beside it has said who it is, and putting the picture
  inside the anchor that prints the name is what makes that provable rather
  than asserted. 7 of the 13 named in the first of these had a photograph; the
  other six get their initials, because a face on some rows and a blank on
  others is a layout bug somebody reports.
- **`npm run visual` renders a drawn report by name.** One page per directory
  is right while a directory is one template, and `matches/` is two now: keyed
  on the directory the first id in the manifest wins, which is a 25/26 match,
  so every one of these bands would have gone unrendered in a browser while the
  check printed "nothing renders wrongly".
- **`ordinal()` moved into `stats.mjs`.** `home.mjs` and `player.mjs` each
  carried an identical copy and this needed a third.

### Forty-nine roles, and how the side played

**A role is attached to a position, never instead of one.** A false nine is a
centre forward with a job. `ROLES` in `src/lib/positions.mjs` held nineteen,
defended on the grounds that "a dropdown of forty instructions nobody uses is
worse than no dropdown at all" - which is true of forty invented by a video
game and not of the ones a manager actually says out loud. The club asked for
more and named one: a forward who **runs the channels**.

- **Forty-nine now**, four to eleven per position, every one carrying the
  sentence that explains it. The suite asks that no two share a code, a name
  **or a description** - the last one because that is how a duplicate hides,
  with different letters over the same idea - and that every position offers at
  least FOUR, raised from two: two is a dropdown that exists, and the keeper
  sat on three for as long as the list has while two of the four things a
  Sunday keeper is judged on had no entry at all. **A thin list reads as a
  complete one**, because nothing on the screen says what is missing from it.
  The message names the thinnest position so the next addition knows where the
  floor actually is rather than what it says - `SW` at four.
- **Nothing the archive uses was dropped.** Twelve role codes are in stored
  team sheets and the check names them, so a tidy that renamed one would print
  nothing where the club had answered.
- **The dropdown is built from `ROLE_VOCAB`**, so what can be entered and what
  can be published cannot drift apart. A new role needs no panel change.
- **The playmakers are one family across the whole central trio, and they were
  not.** The club asked for playmaker roles on a centre midfielder, and the
  deep-lying playmaker's `for` list reached `CM` and neither `LCM` nor `RCM` -
  which is the one spelling the club barely uses, fifteen stored team sheets
  each against seven. So the position nobody records was the only one offered a
  deep playmaker, and the two that are recorded were offered the advanced and
  roaming ones alone. **Regista** (`RGA`) and **ball-carrying midfielder**
  (`BCM`) are the two additions, and the central trio is now the longest list
  on the form at ten. A regista is not a second deep-lying playmaker: the
  difference is the free role, so the disciplined one's own sentence had to say
  it holds its position or the pair would have read as one job twice.
- **THE WIDE AREAS HAD ONE CREATOR BETWEEN THEM**, and the club asked for the
  wingers straight after the centre midfielders. Everything else out there
  describes where a wide man GOES - inside onto his stronger foot, down the
  line, off the far shoulder, holding it up - while the two jobs he is actually
  picked for had nothing: **half-space playmaker** (`HSP`, also the wide
  forwards) is the one who comes into the pocket and picks the pass, and
  **early crosser** (`ECR`) is the one who never beats his full back and does
  not need to. The second reaches the **full backs and wing backs**, who had
  four roles and not one of them about putting a ball in. It is the opposite
  answer to the touchline winger's, so each note has to say whether he beats
  his man first or the pair reads as a preference about wording.
- **`RPM` reached the middle of the attacking line and not the sides of it**,
  twenty stored team sheets each - the same hand-typed asymmetry as `REG`, and
  invisible the same way, because a dropdown missing a role looks exactly like
  a role that does not exist. `LAM` and `RAM` are deliberately **not** given
  the shadow striker, which is a central job (running beyond the forward off
  his shoulder), so that line is three lists of which only two are identical.
  That is a decision, and the suite asserts the exclusion rather than leaving
  it to look like the fault.
- **The general form of both faults is now one check**: a left-sided position
  and its right-sided twin are one job on two flanks, so the **nine pairs must
  offer nine identical lists**. It would have caught neither of the two found
  by hand - both were centre-against-pair, not left-against-right - which is
  why it is worth having: it is the next one.
- **THE KEEPER, THE BACK LINE AND THE FORWARDS**, asked for after the wingers
  and the centre midfielders, which is the whole pitch now. Seven more, each
  of them a job nothing on the form could express:
  - **Commanding keeper** and **long-kicking keeper** (`CMK`, `LKG`). The
    keeper had the thinnest list on the form at three. Commanding is about his
    **box** - the crosses and the set pieces - which is neither holding his
    line nor coming off it to defend space, and the long kick is the *opposite*
    answer to the ball-playing keeper rather than the same answer reworded.
  - **Set-piece threat** (`SPT`, the centre halves and the sweeper). What a
    centre half does at the other end was on the form nowhere, and on a Sunday
    the tall one going up for every corner is half the reason he is picked.
  - **Man-marker** (`MMK`) - **one instruction, one role**, reaching the centre
    halves, the full backs, the holding midfield and the wide midfield. Four
    codes carrying one sentence is exactly the duplicate the description check
    refuses, so the suite asks both that it reaches all four rings *and* that
    it is the only role in the list about following a man.
  - **Long-range shooter** (`SHO`, the central and attacking midfield).
    **Nothing on the form said anything about shooting, forty-two roles in**:
    the playmakers pick the pass, the runners arrive in the box, and the man
    who hits it from twenty-five yards could not be described at all.
  - **Tracking wide man** (`TRK`, the wingers, wide midfield and wide
    forwards). The one thing most often *asked* of a winger on a Sunday - go
    back with him and defend the flank - and the one thing the form could not
    record. It is the opposite instruction to pressing, not a softer wording
    of it, so the two notes have to disagree about where the work happens.
  - **Aerial finisher** (`AER`, both strikers and the second striker). **The
    header is not the target man**: one holds it up thirty yards out and brings
    others into it, the other is in the six yard box attacking the cross, and
    the poacher beside him is about where he stands rather than what he scores
    with.
- **Every position gained something**, which is the club's ask read literally,
  and the per-position counts are printed on every run because a count is the
  only thing that says whether a place was quietly skipped. The central trio is
  the longest at eleven, the sweeper the shortest at four.
- **`control-matchedit.js` has 310 bytes left** of its 19KB, measured the way
  the suite measures it, and **the ceiling has not moved once across the
  eleven roles added in three sittings**. They are DATA riding with that chunk,
  so they cost about 36 gzipped bytes each - cut the last seven back out of the
  shipped file and it drops from 19,146 to 18,893 - and they cost
  `11-matchedit.js`'s source ceiling nothing at all, which is exactly the split
  those two budgets exist to show.

**`DM` and `AM` are aliases, not duplicates.** They name the same place as
`CDM` and `CAM`, and the archive holds both spellings - 10 sheets say CDM and 4
say DM - so **deleting one would print "Squad player" on four real records**.
They carry an `alias` flag, they are still shipped to the panel, and the
DROPDOWN is what hides them: offered only where the record already holds one,
because a select that cannot find its own value falls back to its first option
and the next save rewrites a position nobody touched. Same rule as the player
pickers, for the same reason.

**How the side played** is `APPROACH_AXES` in `football.mjs`, recorded on the
match as `approach` and drawn under the shape by `approachBand()`. A shape is
where eleven men stood; it is not how they played, and a 3-4-1-2 sitting in and
countering and a 3-4-1-2 pressing from the whistle are two afternoons written
down as the same four digits.

- **Three axes, one answer each.** Out of possession, in possession, and where
  the attack came from. One flat list of twelve with "pick any" would let
  somebody record a high press AND a low block in the same match, which
  describes nothing.
- **It cannot be derived and nothing pretends otherwise.** Nothing in a
  Sunday-league return says where the press began, so this is the coach's
  answer or it is silence - and a chip reading "Mid block" over a match nobody
  answered for would be the site inventing tactics. Each axis is optional, a
  blank one is left OUT of the record rather than stored empty, and a match
  with none recorded draws no band at all.
- **It reaches the report writer too**, beside the roles that already did. A
  writer told the side sat in and countered writes a different report from one
  told only that it was a 3-4-1-2.
- **The three selects are checked by RENDERING the dialog**, not by grepping
  for them, and the check that matters is that a value already recorded comes
  back selected. That is this panel's recurring fault - a correct mechanism
  attached to nothing - and the probe that removes `selected` turns it red.
- **`control-seed.js` went over its ceiling the moment the data landed**, for
  the third time and by the third different door: the roles and the goal
  vocabulary are read by the match editor alone and were in the file every one
  of the eighteen panels loads first. They ride with `control-matchedit.js`
  now, whose emitted ceiling moved 15 to 18 for DATA, with
  `src/admin/lazy/11-matchedit.js` budgeted as source so code growth still
  shows up on its own.

### How the side played is the club's, not the league's

The approach is recorded for the club's own use and for the **writing** of a
match report. The manager's page gathered the same three answers across a
season into a table with the record in each, and that readout is **gone at the
club's request**: one match described is reportage, a season of them in a table
is a scouting document, and his page is the one an opponent would read to find
out what this side usually does.

- **The record still holds it, the panel still asks for it, and the report
  writer is still handed it.** Nothing was taken from the club; one readout
  was.
- **The match report keeps it, in a report's words.** The panel asks "Out of
  possession" because that is how a coach fills a form in; the report says
  "Without the ball" because that is how a match report talks. Two labels on
  the same axis, because they are two jobs - `label` for the form, `caption`
  for the page.
- `approachUse()` went with the band. A derivation nothing reads is the same
  fault as a field nothing reads.

### The pitch a goal was scored from, when nobody marked the spot

`pf-strike` reads a POINT somebody tapped on the pitch in the panel, and **not
one goal of 166 carries one**, so the band drew on no profile at all and the
**26 goals whose zone the club did record** reached no reader. The club asked
for the pitch, and the answer is not to invent coordinates.

- **A zone is evidence at the precision it was recorded at, so it is drawn as
  an AREA.** `zoneGoalsFor()` and `zoneLayout()` in `pitch.mjs` place each
  unmarked goal on a regular grid inside its own rectangle - the six-yard box,
  the rest of the box, outside it - and the mark is **dashed**, which is the
  one piece of vocabulary nothing else on that pitch uses. The caption says it
  in words, because a dash is not a sentence, and the list under the pitch
  reads "inside the box, area only".
- **`spotOf` still refuses to invent a coordinate**, and a goal carrying a
  marked point is never in here: `dataset.mjs` derives the zone from the point,
  so the point is the record and the exact mark wins outright. Mark a goal in
  the panel and it moves from its area to where it was struck.
- **THE PITCH WAS DRAWN AT ONE SCALE AND THE MARKS AT ANOTHER.** `pitchMarks`
  draws the whole pitch over the SVG's height while the marks were divided by
  the attacking-half span, so a goal on the penalty spot drew at twice the
  depth of the penalty spot beside it. The span crops the viewBox now and both
  share one mapping. Nothing had ever caught it, because the band had never
  appeared on a page - the latent-bug shape this file keeps recording.
- **The check is the geometry.** A mark claiming the six-yard box and drawn
  outside it is a lie told confidently, so every mark is read off the shipped
  SVG, its zone taken from its own title, and tested against that zone's
  rectangle. Three probes: nudging the grid, restoring the stretch, dropping a
  mark.

#### And where he played the assist from

The club asked for assists on the same pitch, and the site had nothing to draw:
a goal has carried a **zone** since before the pitch picker existed and an
assist has **never carried one at all**, because the panel offered the assist
only the pitch picker and nobody has used that on a single goal or assist in
the archive. So there was no easier question for the club to answer.

- **`data-a-zone` in the match editor is the field and `zoneAssistsFor()` is
  the reader, written in the same change.** A field with no reader is a lie
  with a save button; a reader with no field is a band that empties itself
  perfectly for the wrong reason. This repository has shipped both.
- **All three save paths have to NAME it** - the `rawGoals` rebuild and the two
  serialisers - or it is dropped on the way in, and the zone survives a change
  of assister rather than being cleared with him.
- **The dropdown is built from `VOCAB.zones`**, the same list the goal's is, so
  what can be entered and what the site can describe cannot drift apart.
- **Filled against hollow is goal against assist; dashed against solid is area
  against point.** The two are independent, so an assist recorded as an area
  wears both (`pf-sh--z pf-sh--za`) and nothing needs a second hue.
- **The check is CRAFTED, because nothing in the archive carries one yet.** A
  check over real data passes with no reader implemented at all, so the suite
  puts a zone on a real assist, renders the shipped template and reads the mark,
  the list row and the crest off the output. The probe takes the zone away
  again: a check that only confirms a mark appears passes just as happily on a
  template that draws one for every assist.
- **The source ceiling moved 38 to 39** and the 281 gzipped bytes are written
  down in `run.mjs` beside it. The emitted chunk did not move.

#### The crest is on the mark, and the marks have no z-index

The club asked to hover a mark for the club it was against. **SVG paints in
document order and has no z-index**, so a badge drawn inside its own mark is
painted over by every mark that comes after it - and the marks it would cover
are exactly the ones a row further up the pitch, which is where the badge is
drawn. Same trap as the form pips and the site header, a third time.

- **The visible marks paint first and take no pointer at all** (`.pf-sh` is
  `pointer-events: none`), and a `pf-hit` layer comes last: one transparent
  circle per mark, bigger than the mark, carrying the badge and the `<title>`.
  Only one badge is ever shown, so nothing inside that layer can cover
  anything either.
- **The words moved with it.** The `<title>` is on the hit group now, not the
  mark, so a check reading a title off a mark group runs on into the hit layer
  and reads one belonging to somebody else's mark. The suite's parser had to be
  rewritten for that, and it asserts the hit sits at the mark's own coordinate
  and that the layer comes after every mark.
- **It is hover-only and hides nothing**: the same sentence is in the title, in
  the list under the pitch and in the SVG's own description.
- **The crest is 6 viewBox units and wears no tile**, 20px on the shipped
  340px pitch, cut back from 18 units over three passes at the club's request:
  a badge wide enough to cover the mark beside the one being pointed at is a
  tooltip arguing with the chart it explains. It is the `<image>` itself now,
  with the white plate and its hairline gone - a crest is already a shape on
  a dark field, and a tile around it was a second object to read. **It sits ON
  the mark, not above it**: floating clear of the thing it names is what made
  a plate and a pointer line look necessary in the first place, and the dashed
  ring around it is the area the mark was already claiming. **The hit
  circle is bigger than the mark and stays that way** (48px against the dashed
  ring's 31px), so what a reader hovers is the area, not a point inside it.

#### A hit circle must never cover the mark beside it

The club found two goals under one crest on Ade Owolana's pitch, with no way
to read the second. The hit circle is **bigger than its mark on purpose**, so
where two marks sit close together one circle swallowed the other whole - and
SVG has no z-index, the pointer going to whatever paints last, so no ordering
fixes it. **The radius has to.**

- **Each circle is half the distance to its nearest neighbour**, capped at
  the full size where there is room. Two neighbours then meet exactly between
  them and neither can reach the other's centre, in any draw order. Measured
  in viewBox units, which are square on screen, so x and the MAPPED y are
  comparable.
- **No floor.** A floor is a radius that can cover a near neighbour again,
  which is the whole bug. Two marks close enough to need one are close enough
  that a small target is the honest answer; the smallest on the site is 10px
  across. Two marks on the SAME point are the one case nothing can separate,
  and the check says so rather than pretending otherwise.
- **The check is the geometry, read off the shipped SVG**, because that is
  what the question is: a check that the radius attribute is PRESENT passes
  on every radius there is. The probe restores the fixed 7 and names Ade
  Owolana's two, which is the pair the club reported.
- **Hit-tested in a real browser as well**, with `elementFromPoint` at each
  circle's own centre: all nine of his marks answer for themselves. Note that
  `scrollIntoView` is useless for this here - `html{scroll-behavior:smooth}`
  means the element has not moved yet when the rectangle is read, and every
  mark reports as unreachable because it is simply off screen.

#### EVERY POINT THE CLUB MARKED ON THE PITCH WAS THROWN AWAY ON SAVE

The picker set `holder.spot`, the card read **Marked on the pitch**, the zone
dropdown correctly switched itself off - and the writer rebuilds each goal
from an explicit list of fields and **never named `spot`**, on the goal or on
the assist. So nothing anybody ever marked reached the database, which is why
the archive's count of marked points is nought and why reopening a record
showed an empty pitch. `carryAssists` carries a comment about exactly this
trap, three hundred lines above the writer that fell into it.

- **Found by the club**, marking a goal and opening the record again.
- **Every check about the picker passed throughout**, because every one of
  them is a question about the SCREEN: the chunk is fetched, the dialog opens,
  the arrows move the marker, the card behind says so. Not one of them pressed
  **Save** and read what was written, which is this panel's recurring fault
  with the pieces in a different order.
- The check now does, on the same crafted record: a point marked with the
  arrow keys must come back on that goal, **and** the goal that was already
  marked must keep its own - a writer passing the stored record through
  untouched would keep the second and lose the first, which is what it did.
  The probe takes the field out again and turns both red.
- **An own goal carries no spot**, for the reason it carries no body part or
  zone: where the ball was struck from is a fact about the side that put it
  in. Its assist carries one, because the man who forced it played here.

#### Goals or assists, and not one byte of JavaScript

The club asked to be able to look at one or the other. `sa.js` has 92 bytes
left of its ceiling, so the switch is **three radios and `:checked ~`**: the
inputs sit at the top of the grid, clipped rather than `display: none` so they
keep their place in the tab order, and every rule hangs off them. It survives
scripting being blocked, which a script-driven filter would not.

- **Only where he has done both.** A control offering the assists of a man
  with none is a dead button, and a pitch that can only be emptied is worse
  than no pitch.
- **The mark, its crest and its row all move together.** The hit circles had
  to grow a kind of their own (`pf-hit--g` / `pf-hit--a`) and the list rows
  theirs, or the pitch and the words underneath would disagree about what is
  being shown.
- **The count follows the switch.** A summary reading 7 over five visible rows
  is the band arguing with itself, and CSS cannot recount - so all three
  figures are written and the same rules show the one that is true.
- **The suite cannot see a cascade, so it asks the two halves it can.** That
  every mark and every row says which it is - one wearing neither would stay
  on the pitch under both answers, which reads as the filter being broken
  rather than absent - and that the SHIPPED sheet, which is minified and so
  writes `~` with no spaces, carries a rule hiding each class under each
  answer. Four probes, one per check.
- **The suite caught the change three times over**, which is what it is for:
  two checks anchored on `class="pf-hit"` exactly, and the summary's count was
  read by a regular expression that assumed one bare `<i>`.

#### AND THE FIRST MARKS ARE ON THE SITE

The club marked four points the day saving was fixed - two goals and two
assists, all in the Three Little Birds match - and they are drawn as solid
marks at those coordinates, beside the dashed areas of the goals nobody has
marked. That is the whole vocabulary working at once on one pitch.

**The check reads the stored record, never `spotOf`.** Its first version asked
that function for the points and then asked whether they were drawn, and the
probe is what said what that is worth: break `spotOf`, the page loses every
mark and the check loses every expectation, nought equals nought and it
passes while the band is empty. **A check that reads its subject through the
thing it is checking can only ever agree with it** - which is, exactly, how
the save bug lived for months behind a wall of green.

**The area block's floor is a precondition and it falls as the club works.**
It was 26 goals when the band was written and 19 the day those first two were
marked, so the number is a floor rather than a tally. At nought the right
answer is to RETIRE that block - the archive has been marked - and not to
lower the figure again.

#### One control, not three buttons

The switch shipped as three separate pills in a row under the heading, with
**SHOW** in tracked-out capitals beside them, and the club's word for it was
that it looked bad. Four faults, every one of them a decision rather than a
defect:

- **It sat beside the heading instead of over the thing it changes.** It is one
  track of three segments now, the width of the pitch and directly above it, so
  the question is asked against its own answer. A segment carries no border of
  its own - the track holds the only line on screen, so the chosen answer is the
  only filled shape in it.
- **The ring goes round the TRACK, not round a segment.** Chrome shows a radio's
  focus ring after a mouse click as well as after a key press, so a ring on the
  segment drew a heavy second outline inside the orange fill of the answer just
  pressed. Round the whole control it reads as the control being focused, and
  the filled segment goes on saying which answer is current. Still
  `:focus-visible`, so a mouse leaves nothing behind.
- **The group's name is said, not shown.** Capitals tracked out beside three
  sentence-case words is two typographic voices arguing over a control two
  inches wide, and the segments already say what they do. The span is clipped
  rather than deleted, so a screen reader still has it.
- **Three equal segments cannot wrap.** The loose pills broke onto a second line
  on a phone; this is 272px of track and three 87px segments on one line at 320.

**Only the label div moved.** The three inputs stay where they were, as
siblings at the top of the grid, because every rule in the band reaches its
target with `:checked ~` - and the rules that hide the other kind, which the
suite reads off the minified sheet, are untouched.

#### The words answer the switch too

The club pressed **Assists** and read **"Where he scores."** over a pitch of
assists. The marks, their crests and the list rows all moved and the four
captions above them did not, which is the band disagreeing with its own
filter in the largest type on the screen.

- **CSS cannot rewrite text**, so each caption carries all three wordings and
  the same `:checked` rules show the true one - the device the count on the
  summary already used. The heading, the rail's label, the rail's right-hand
  caption and the sentence under the pitch: *scores and creates* / *scores* /
  *creates*, *Goals and assists* / *Goals* / *Assists*, and a caption that
  explains filled against hollow only where both are on the pitch.
- **The inputs moved to the top of the `wrap`.** They were inside the grid,
  which can reach the pitch and the list and nothing above them. A radio that
  can only reach half its band is a band that half agrees with itself.
- **`rail()` grew a `raw` flag** rather than the band growing its own copy of
  the rail's markup. One definition, one place a rail can be wrong.
- **The check is not that three spans exist.** It is that the goals wording
  and the assists wording DIFFER in all four, because a caption saying the
  same thing under both answers is a switch that lies - and that all four are
  present, because three of four is the same defect one caption wide.
- **AND THE WORD WAS WRONG WITH NO SWITCH AT ALL.** A profile showing assists
  and no goals gets no switch, and its heading said *"Where he scores."* -
  shipped, live, and unaskable of real data, because no profile in the
  archive is in that state today. It is crafted: take the marks off one
  player's goals and his assists are all that is left.

#### The control panel's pitch is twice the size

A goal is marked by tapping a point, so the accuracy of the record is bounded
by the size of the thing being tapped: 260px of pitch is about two and a half
millimetres per yard. It is 520px now, and **nothing in `17-pitch.js` changed**
- the reader divides by the measured rectangle (`fromView`), so the picker has
always been resolution-independent and the size is a CSS fact alone. The cap is
`min(620px, 100%, 62vh)` because the pitch is 100 by 140: capped on width
alone, a laptop would get 868px of pitch inside a 900px window and the club
would be scrolling to see the goal it was aiming at. `.cpp__panel` went 380 to
740 to hold it, and `vector-effect: non-scaling-stroke` keeps the markings
hairline at any size.

#### Every mark in words, collapsed

Eleven marks is eleven rows of three facts each, which ran further down the page
than the pitch they describe and pushed everything under it off a phone. It is a
`<details>` closed by default, which needs no JavaScript, so the words are one
press away with scripting blocked. The summary counts what it holds, and the
suite asserts the count equals the rows and that nothing ships `open`.

#### `[hidden]` loses to any class that sets a display

The season bar hides a tab's content by **setting the `hidden` attribute**,
which is a user-agent rule - and **any class declaring `display` beats it**.
It works perfectly on the heat map's `<g>` layers because an SVG group has no
display rule of its own, and it did nothing at all for `.pf-opp__list`
(`display: grid`), `.pf-strike__svg` (`display: block`) or the mark list. So a
profile showed **every season's clubs and every season's pitch stacked under
one tab**, which reads as a band ignoring the filter rather than as a
specificity fault, and the club reported it as exactly that.

`.pf-strike [hidden], .pf-saves [hidden], .pf-opp [hidden]{display:none}` - a
rule per band, scoped so it outranks the component's own. **The check is of
the STYLESHEET**, because the test DOM has no cascade and can never answer
this: every class worn by a season-scoped element on a shipped page is read
back, and one that declares a `display` of its own must have a `[hidden]` rule
that beats it. It generalises, so the next component to grow a `display` is
caught on the run that adds it.

#### A reveal that waits on a class its element can never be given

`is-in` is added to the `.rv`, and `.rv` is the GRID. The rule read
`html.js .pf-strike.is-in .pf-sh` - the section - so it could not match
anything, and **every mark on every profile sat at nought opacity for good**:
a pitch with its markings, its caption and its list of seven marks underneath,
and nothing drawn on it. Invisible for as long as the band had never appeared.

The check asks the same question of every rule in the player sheet: take the
compound carrying `.is-in`, and fail unless some shipped element wears all of
its other classes **and** something the script actually gives `is-in` to
(`rv`, or the five it replays by name).

#### The frame is cut to the marks

A pitch drawn to the halfway line to carry four marks in the six-yard box puts
the whole record in the top sixth of the picture. The span is the deepest mark
plus a margin, rounded to five so two profiles with similar records share a
frame. `sy()` still maps every mark against the **full** pitch whatever the
crop is, which is what stops the markings and the marks parting company - the
bug this band shipped with.

#### A figure above the panels is a career figure on every tab

The rail sits outside the season-scoped content and nothing rewrites it, so
**"17 clubs" was printed over a season holding five** and "9 on the pitch"
over a season holding two. The count that is true of what is on screen lives
inside the panel it describes - the mark list's own summary - and the rail says
what the band is instead.

**The check's first version was a no-op and the probe is what said so.** It
looked for "a rail-ish element" and matched non-greedily to the first
`</span>`, which is the band's position number and nothing else, so restoring
the career count left it green. It reads `xrail__r` by name now: nothing
rewrites that caption per tab, so a digit in it is a figure that is wrong on
every tab but one.

### Who he does it against

`playerOpponents()` in `stats.mjs`, band `pf-opp` on every profile. Every goal
and every assist the club records names an opponent, and no profile had ever
said so: the page published how many, how they were struck and when they came,
and never once who they came against.

- **A list per season, and the first draft was not.** It shipped with
  `data-season-scope="all"` on the section, which the season script hides on
  every tab but the last - and the page opens on the LATEST season, so the band
  was invisible on the only screen anybody arrives at. The club looked at a
  profile and reported it missing. The section carries no scope now; the lists
  carry the tabs, the way the heat map and the shot map already do.
- **Goals solid, assists the same mark hollow.** Orange is the only accent on
  this site, so a second measure cannot have a second hue. The key names both,
  because two shapes with no vocabulary is colour-alone encoding wearing a
  different hat.
- **Five clubs, and a sentence accounting for the rest.** The heaviest profile
  had 2,060 bytes left of its 160KB ceiling; six rows per season spent 452 more
  than it had. Dropping the row's wrapper span and rounding the bar widths to
  whole percentages paid for the per-season lists.
- **The check is not that the band drew.** Every season's figures must add up
  to the career list, and the career list to the goals and assists printed
  everywhere else on the page - which needs no copy of the view machinery,
  because the seasons partition the matches. A band quietly dropping a club
  would look perfectly healthy.
- **Grouped on `clubIdentity()`**, so one club spelled two ways is one row.

### A season on a player's page, and on the manager's

The season panel was six tiles, three bars, four ranks and five charts, and it
had **no answer to the two questions a reader actually arrives with**: how did
it go, and where did he play. The club records both and neither reached the
page.

- **How it went.** Every match he played, in order, as a pip carrying the
  result and the score, each one a link to that match. Won, drawn and lost
  told apart by **weight and structure** - filled, outlined, faded - because
  win/draw/loss is football data and the token set keeps its status colours
  for forms and toasts. A dot marks a return of his own, sized by how many,
  which is the difference between the club's form and his.
- **A pip, not a card.** The first draft was a card per match carrying the
  opponent and the return in words, and on the heaviest profile it cost 9.6KB
  of a page already at 158KB of its 160KB ceiling. A strip reads at a glance
  rather than by reading and costs a third as much.
- **It replaced the match-by-match columns, which paid for it.** Both were
  every match in order; the columns gave bar height for goals and assists and
  named the match in a **hover title**, which is a fact behind a pointer. The
  strip gives the result, the score, the opponent, the minutes and the return,
  in text, as a link, readable on a phone - and the size of the return
  survives as the size of the dot.
- **Minutes on the pitch**, counted from the substitutions and absent where
  they carry no minute, which is most of the archive. `minutesPlayed()` moved
  to `subs.mjs`, beside the substitutions it is counted from, because the
  match report and the profile asking the same question twice is two counts
  that can disagree.
- **No tile for a non-event.** "Unused sub 0" and "Goals 0" each took a sixth
  of the headline row to say nothing happened. Dropped at nought unless nought
  is the point - a goalkeeper's conceded column is a fact at nought and the
  best one he will ever have. Nothing is hidden: it is all still in the record
  band and the table.
- **A bar at nought shows its track**, dashed, rather than an empty rail that
  reads as a chart which failed to draw.
- **An outfielder's clean sheets**, now the club names the back line.
- **The rails inside a panel are numbered from the panel's own order.** The
  outer bands have been numbered that way since the strip read 04 then 06 with
  a band hidden; the bands INSIDE a panel were still typed by hand, which is
  correct for exactly one arrangement - and two of these are conditional, so
  "03 How it went" sat above "03 In pictures" on the first page that drew both.
- **`pf-run`, not `pf-form`.** The last-time-out band already owned that class,
  and the new strip's grid would have rebuilt it into pips.
- **The crest and the date on hover**, and on keyboard focus, so it is not a
  fact only a mouse can reach. Hidden from a screen reader, which already has
  all of it on the link's own label, and the crest carries no `alt` for the
  same reason: an alt inside `aria-hidden` is bytes nobody can reach, and
  there are thirty-four of them on a page at its ceiling.
- **The hovered pip has to RISE, not just its tooltip.** Every pip is
  `position: relative` with no z-index, so they paint in document order and
  the pips AFTER the one being pointed at painted straight over its tooltip. A
  z-index inside a box cannot lift that box above its own siblings. Same trap
  as the site header, one band wide.
- **It paid for itself out of the running plot.** Those points carried
  `data-club`, `data-score` and `data-date` for a hover readout - 11.4KB on the
  heaviest profile - and the strip one band up now answers all three, in order,
  on a link, with the score printed on the pip. The plot is the trend and the
  strip is the match list: its readout says what he did and where it took him,
  which is what a running total is for.
- **One thing a row in home and away.** "Goals and assists" merged two
  measures into one figure, so a reader could not tell four assists from two
  goals and two assists, and the row people most want to read was the one that
  said least. Separate rows, a row that is nought on both sides dropped, and
  the label moved ABOVE the bars - it used to sit under them, so a reader met
  two numbers and two bars before being told what any of it counted.
- **Minutes, starts and appearances get a leader chip, joint ones included.**
  They are attendance, and in a squad where everyone available plays every week
  a tie is the normal case - seven men share the lead in starts this season.
  The club's call is that sharing it is the fact rather than a reason to
  withhold it: a man who has started every match has started every match
  whether or not six others did too. Appearances is still dropped where it
  would only repeat starts, which is most seasons.
- **"Where he played" was built and taken down**, at the club's request: the
  heat map at the foot of the page already shows every position he has stood
  in, so a band of cards above it was the same answer twice. Its class
  `.pf-spot` was the heat map's own, which is the tell - two things that
  looked like one thing because they were. The role names the club records now
  reach a reader on the match report's team sheet and nowhere else on a
  profile, which is worth knowing before anybody adds them to the heat map.
- **A chip's season is set like the chip.** `.pf-chip i` had no rule of its
  own, so every accolade read "TOP GOALSCORER25/26" with the season italic by
  browser default and shoved against the label - two faults from one missing
  declaration.
- **The pip's label opens with the text on the pip.** A voice-control user
  activates a link by speaking what they can see, so `aria-label="Won 2-1 home
  v Three Little Birds"` over a pip reading "W 2-1" is a control they cannot
  reach. Found by an accessibility engine, not by reading it, and now asked by
  the suite.

**The manager gets how he played.** `approachUse()` in `stats.mjs` over the
three axes, beside "How he set up": a shape is where eleven men stood and is
not how they played, and this is the only page where the pattern across a
season can be read at all. Grouped by axis, because the three are independent
questions and a flat list would put "high press" beside "down the wings" as
though he had to choose. A match the club has not answered for is counted in
the total and in none of the rows, so a share is always a share of the matches
that answered.

### A menu that cannot be clicked

`.pghead` was `position: static`. The note beside it argued against
`absolute`, which would take the header out of flow and let the first band
slide under it, and settled on `static` - but `relative` keeps every pixel of
that and buys the one thing `static` cannot have: **a z-index that means
something**. Static, the header is painted over by any POSITIONED band that
comes after it in the document, whatever either of them claims.

**The casualty is always the drop-down menu**, because the menu is the only
part of the header drawn outside its own box. On a match report the scoreboard
is `position: relative` and the pinned bar is sticky at 30, so opening "On the
Pitch" drew a 0-4 through the menu and **all seven links were dead**. With the
fix reverted the browser pass counts **72 unreachable menu links across the
site**: this was never one page's bug.

- **35**: above every band (the pinned scoreboard is the highest, at 30) and
  below the fixed overlays, because the mobile menu at 40 has to cover the
  header rather than slide behind it.
- The programme page hit this in September and was fixed **in its own
  stylesheet**, which was the wrong altitude for a fault every rebuilt page
  shares. That rule is gone; this one replaces it.
- **Only `npm run visual` can ask this.** The suite's DOM has no layout and no
  cascade, so it cannot know what is painted over what, and every static check
  of the header passed throughout. The check opens the fullest drop-down on
  every page family at the widest width and asks, of each link, what a click
  at the middle of it would actually hit. **Hit-tested, not measured**: the
  question is not where the panel is, it is where the click lands.
- **It waits for the boot screen first.** The home page holds a fixed crest
  splash at z-index 9999 for three seconds, so the check's first honest answer
  was "every link on the front page is covered" - by the loading screen, which
  is true and is not a bug. A check that cries wolf on the club's own front
  page is a check somebody switches off.
- **And it waits for the panel to STOP MOVING, not for a number of
  milliseconds.** The panel animates its own width and height from nought over
  0.42s and clips what overflows, so while it is still opening a link can have
  a box whose centre is outside the part actually drawn - and the hit test then
  reports, truthfully, that something else is on top. A fixed 560ms was enough
  on most runs and not on all of them, which is the worst kind of check: it
  went red on two pages nobody had touched and green on the next run. Settled
  means two consecutive reads of the same size.
- **A check that waits a fixed time is measuring the clock, not the page.**
`goto()` waited a flat 900ms and then audited, and on 18 October a selected
season tab failed contrast at 1.03:1 on a player page whose bytes had not
changed in weeks - green on the next two runs over the identical file. The
two colours in the failure named the cause between them: `#1a0a02` is
`--text-on-brand` and `#101214` is the UNSELECTED tab's background composited
over the canvas, so one element was wearing both states. `.pf-tab` transitions
`background` over 250ms and does not transition `color` at all, so the ink
snaps and the orange arrives a quarter of a second later; a tab measured in
that window looks exactly like one whose background declaration was dropped,
which is how it first read as the undefined-property trap. The audit now waits
for no CSS **transition** to have been running for two consecutive reads -
transitions only, because the four atmosphere masses never stop and waiting on
`getAnimations()` entire would never return - immediately before each
measurement rather than only after navigating, since the panel's screens
change long after their page has loaded. **Reproduced on demand before it was
fixed**: drop `is-on`, let the background settle back for 320ms, re-add it and
audit, which produced four failures at the same two ratios and none with the
wait in place. Removing and re-adding the class in one task proves nothing,
because the background has not moved yet and the transition restarts from
orange. Same fault as the menu hit-test, which already waits for the panel to
stop moving; the contrast question had never been given the same rule.

**Never run two browser passes at once.** Each one rebuilds the whole site
  with `SA_ALL_BANDS` and deletes `__all-bands.html` afterwards, so two of them
  race over the output the other is reading and produce failures that look
  exactly like a regression.
- **One group per page, at one width.** Every group opens the same panel in
  the same place, so a band painting over one paints over all of them; five
  groups on thirty-three pages would add two minutes to the run to re-prove
  the same fact. Below 768 there is no drop-down to open.

### A correction the club has agreed and has not yet saved

`src/data/match-corrections.json`, applied by `applyCorrections()` in
`dataset.mjs`. The `matches` table **cannot be written from a developer
machine** - an anonymous write is refused with `42501`, which is the posture
working exactly as designed - so a figure the club has already agreed is wrong
sits on the page until somebody is at a laptop with an admin session. Two were:
the Peps header is recorded at 13' and the club's own report says the 28th
minute, and the fourth goal's assist was typed `flickon` when the report has
LJ doing the flick-on and Charlie Dunkley playing Ade through.

**It retires itself, and that is the only reason a second source for match
data is safe here.** Every correction names the value it is correcting, in
`was`, and is applied ONLY while the stored record still holds that value. The
moment somebody types the right figure in the panel the correction matches
nothing and vanishes from the build: it cannot drift, it cannot fight the
panel, and forgetting to delete it costs nothing. That is
`report-editions.json`'s `basedOn` hash applied to one field instead of to a
whole report, and it is the same device as `fixtures-2627.json` and
`articles-extra.json`.

- **Goals only, by their place in the match's own goal list** - the same
  identity `match-clips.json` files a clip against. Not the scoreline, not the
  team sheet, not who scored.
- **Applied before anything is derived.** Patching the assembled match
  afterwards would correct the page and leave the statistics describing the
  old one.
- **The derived flat `assists` entry is brought into line with its goal.**
  `reconcileAssists` KEEPS an existing entry rather than rebuilding it, so
  correcting a goal's assist and leaving the flat list alone is how two
  published figures come to disagree about the same pass.
- **At module scope**, because a rule that can rewrite the club's own record
  is one the suite has to be able to run on its own - the same reason
  `carryAssists()` is not buried in the form that calls it. The probe that
  matters is the guard: remove it and "a correction aimed at a value the
  record does not hold changes nothing" goes red.

### A club with something to say about it

A `note` on a row of `league-eight-2627.json`'s table prints as an **asterisk**
against that club, with the sentence under the table, on **all three pages that
draw the division** - the league page, the front page and the programme.
`tableMark()` and `tableFootnote()` in `blocks.mjs` are the one definition,
because three asterisks that could disagree would be worse than none, and the
style sits in `home.css` for the reason `.srcnote` does: those three pages load
three different bands, and a mark styled in one of them is a bare character on
the other two.

It exists because **a row of noughts in October is what a folded club and a
club yet to play both look like**. Mousa Mountain carried that mark for one
day, between folding and the league confirming they were out of the division.

**A club the league has REMOVED is named under the table rather than deleted
off the page**, which is `removed` in the same file, drawn by the same
footnote. A removed club is not a row - it has no position and no record to
stand on - but a table that quietly has one club fewer than it had last week
explains nothing to somebody who remembers the fixture, so the line carries
the date of the match that was not played and says no points were awarded.
That check is asked of the shipped pages and **conditioned on the data**: it
tests all three while a club is listed and retires with the listing, instead
of going red the day the club takes the line down.

**So the suite exercises it on crafted rows, never on the shipped table.** A
check reading the real data would have been green on 17 October, red on the
18th, and deleted as noise - which is how a mechanism ends up with no test at
all by the time somebody needs it again. What IS asked of the real templates is
that all three reach for the helper, because the mark being right in one page
and missing from another is the failure that matters.

### The shootout is recorded, and it does not move the record

The match form said it out loud - *"the shootout itself is not stored, so the
site reports the tie as decided on penalties without claiming a winner"* - so
a cup tie settled on penalties was a scoreline and nothing else. The club
asked to be able to enter it, on 25 October 2026, the day it went out of the
Marcus Lipton Cup on one.

- **`phs`/`pas`, by SIDE, exactly as `hs`/`as` are**, so it survives the two
  clubs swapping ends in the reverse fixture. `shootoutOf()` in `stats.mjs`
  is the only place that knows which end the club was at, and the panel
  renders from the same rule.
- **A TIE WON ON PENALTIES IS STILL A DRAW.** That is what it is in the
  league's own table, so folding the shootout into `outcome` would move the
  club's won-drawn-lost, every player's record with it, and would disagree
  with the figures `npm run verify` reconciles against. The shootout is
  printed beside the result and never into it, and the probe that proves it
  turns a won shootout into a W and watches the check go red.
- **Blank stays a real answer.** The Kew Antigua cup tie of April 2026 is 2-2
  with no shootout on record, and it still shows as decided on penalties with
  no winner claimed. The form refuses a half-entered shootout and a level
  one - one figure is half a shootout and a level one did not finish - and
  accepts neither-figure without complaint.
- **Two sources, compared.** The league's results table carries the shootout
  in `cups-2627.json` and the club's record carries its own. The club's wins
  on the cup route, and the suite fails if the two ever disagree: two sources
  for one fact that nobody compares is how a site comes to print two figures
  for one afternoon.
- **Rendered, not grepped.** The panel checks open the dialog, switch the
  result to penalties and watch the box appear, then reopen a stored penalty
  tie and read the figures off the inputs. The archive match they run on is
  an AWAY one, so a form that read the shootout home-first shows the
  opponent's count as the club's and the check says so.
- **The source ceiling moved 35 to 36 and the spend is written down** beside
  it in `run.mjs`: 419 bytes gzipped for two fields, the validation and the
  save, on a file that was already at 34.7. What a reader actually downloads
  is the emitted chunk, still 17.4 of its 18KB. **One builder for both pairs
  of fields was tried and measured: it cost 128 bytes MORE**, because gzip
  already compresses the repetition and the abstraction is new text.

### A cup route stops where the club does

The bracket runs to the final whatever happens, and nothing read the results
back against it, so `/fixtures.html#cups` went on printing a quarter-final, a
semi and a final of a cup the club was already out of - under a heading that
reads **How far it could go**, which turns a stale list into a claim.

**It went live on 25 October 2026.** Juizo FC 0-0 Sue's Angels FC, lost 4-3 on
penalties, and the Marcus Lipton Cup route still showed four rounds ahead.

- **A SHOOTOUT SETTLES A TIE.** `eliminated()` read scorelines and walkovers
  and treated every draw as settling nothing, on the reasoning that the
  shootout is not in the scoreline. The league prints it - `(Pens 4-3)` - so
  it is in `pens` on the result now, written home-away exactly as the
  scoreline is. A drawn tie with **no** shootout on record still eliminates
  nobody, which is the half the probe has to protect: a replay is coming, or
  nobody has read the result yet, and from here those are the same thing.
- **`winnerOf()` is the one definition** of who won a tie, and the exit and
  the elimination both read it. Two rules for the same question is how a club
  comes to be out of a cup in one band and in it in another.
- **The exit is the club's OWN tie, read on the side it was on.** A rule that
  truncated on any played tie would pass a check that only ever loses, so the
  crafted probe asks the same 2-0 from both ends: it ends the away club's
  route and not the home club's.
- **`bracket` and `rounds` are both published.** The draw is a fact about the
  league and stays true; how far this club can go is a claim about the club
  and stopped being true at Juizo. Four checks about the shape of the DRAW
  were reading `rounds` and either went red or went vacuous the moment one
  was truncated - "at home from the third round to the semi-final" passed on
  an empty slice. They read `bracket`, so an exit cannot quietly retire them.
- **A probe must turn a check red, not throw.** Breaking the shootout rule
  left `knockedOut` null, a check read through it, and the runner crashed two
  thirds of the way down the file - so the report never printed and the four
  checks that HAD gone red were thrown away with it. That is gotcha 10 in a
  different hat, and it is why that check is null-safe.
- **The shootout is the league's, never the match record's.** A stored match
  carries no shootout - which is why the Kew Antigua tie of April 2026 names
  no winner - so the Juizo record will read 0-0 drawn for ever. The page
  prints the league's figure beside it rather than inventing a scoreline.

#### Who has to beat whom to get here

A round nobody has reached yet lists every club that could arrive in it, which
answers *who might we play* and not *who is actually playing*. Four clubs could
reach the Brian Howard semi-final; the question the club asked is how those four
get there, and the page had no shape for it.

`pathUnder()` in `cups.mjs` walks the unsettled side of the club's own tie back
down the bracket and returns the tie tree underneath it, so the band prints the
ties that decide the round rather than a flat list of names.

- **A tie somebody has won is not a question any more**, so the walk stops at
  the first settled side and that club becomes a leaf. Without it the tree
  carries clubs already knocked out, which is the probe: the leaves then stop
  equalling the clubs the round lists, and both checks go red.
- **IT IS DRAWN AS A LADDER, NOT AS THE TREE IT IS.** The first version nested
  it, which put each round one indent further right under a rail of its own:
  four clubs took three indents, three hairlines and four different card
  widths, and the club's word for it was messy. **The indentation encoded
  depth, which is the one thing the round names already say.** Flattened by
  depth and reversed, it is the order the football happens in - one rail, a
  dot per round, every card the same width.
- **So the order is the claim, and it is asked of the shipped markup.** Reverse
  the ladder and every other check here still passes: the clubs are all named,
  each round is labelled, the leaves are right, and the page says the
  semi-final is played before the first round. The round labels are read out of
  each `cup-path` block in turn and ranked against the draw's own round order.
- **A round can hold more than one tie** - the final is fed by two unplayed
  quarter-finals - so a step is a round and not a tie, and a tie with both
  sides still undecided says in words that the winners meet there rather than
  shipping an empty list.
- **WHO THE WINNER THEN PLAYS IS A FACT ABOUT THE TIE**, which is why it is
  not hung off the step: the other side of the draw has two quarter-finals in
  one step leading to different clubs, so a sentence per round would send one
  of them to the wrong match. It is the named club on the other side of the
  PARENT tie, and the check compares the SET of clubs named rather than the
  number of sentences - naming the tie's own club draws just as neatly and is
  a different cup. Nothing is printed where the parent names nobody, because
  that step's own line already says the two winners meet there.
- **A tie is a grid, never a wrapping row.** Wrapped on a phone, the "v" stayed
  on the first line beside the club it was meant to sit between, which reads as
  a stray letter. `1fr auto 1fr` above 620 and stacked below it.
- **Every leaf is a club the page already names**, read off the shipped markup
  rather than back through `pathUnder`: a check that reads its subject through
  the thing it is checking can only ever agree with it.
- **`seen` guards the recursion**, because a draw is read off a PDF and a tie
  pointing at itself would otherwise take the build down rather than print
  nothing.
- **A RESULT SHORTENS THE LADDER, AND 13 DECEMBER IS THE FIRST TIME IT HAS.**
  Second-round tie 14 was Junction Elite against Pure FC 2.0 and it was the
  top step of the final's path: Junction Elite won 1-1 on penalties, 3-2, so
  the step is gone, the field falls from five clubs to four, and the
  quarter-final under it stops being a branch - Old Freemen's at home to
  Junction Elite, named rather than "the winner plays Old Freemen's". That is
  the walk stopping at the first settled side, which is the rule the band was
  written on, working on real data for the first time.
- **The shootout is why it settles at all.** The tie finished 1-1, and a drawn
  tie with no shootout on record eliminates nobody - correctly, because a
  replay is coming or nobody has read the result yet. `pens` is what tells
  those apart, and without it Pure FC 2.0 would still be listed as a club this
  one could meet in a final.
- **PURE FC 2.0 IS NOT PURE FOOTBALL FC 1ST TEAM.** Two sides of one club,
  kept apart by the team qualifier in `clubIdentity()` - the rule that exists
  because reducing both to one string would publish a record against a side
  this club has never met. The 1st Team went out of this cup in the first
  round, to BPR Men's, on a walkover.

### A match that is not going to be played

`src/data/fixture-cancellations.json`, applied in `dataset.mjs` where the
stored and transcribed fixtures are assembled. The `fixtures` table **cannot be
written from a developer machine** - an anonymous write is refused with
`42501`, the posture working as designed - so a match called off on the
Saturday sits on the front page, in the countdown, in the next-match card and
on `/programme.html` until somebody is at a laptop with an admin session. On a
static site rebuilt by a push, that is the one kind of stale content a reader
acts on: they turn up.

**It retires itself, for the same reason `match-corrections.json` does.** A
cancellation is matched on the fixture's own **identity** - the day and the two
clubs, in whatever order they were typed - which is the same test that already
tells a fixture from its result. So it removes exactly the match it names, and
the moment the club deletes the row in Control panel -> Fixtures it matches
nothing and does nothing. Forgetting to delete it costs nothing.

- **Applied before anything is derived**, not to the assembled list, so no band
  ever sees the match. A band that counted it would otherwise disagree with the
  band that drew it.
- **It cannot cancel a match that was played**: a result wins over a fixture
  before this is reached.
- The suite's probe is the **guard**, not the feature. Deleting fixtures is the
  easy half; the half that matters is that a wrong entry cannot quietly take a
  real match off the site, where the gap would look like a free Sunday rather
  than a bug. Same day with different clubs, and the same clubs on a different
  day, both leave the fixture alone, and both go red if the identity test is
  loosened to the clubs alone.
- **First used on 17 October 2026**: Mousa Mountain FC folded the day before
  they were due at The Reeves, and League Eight's 18 October fixture went with
  them. **The entry outlives the fixture on purpose.** The league confirmed on
  the 18th that the club is out of the division, and `league-eight-2627.json`
  was re-read rather than guessed - the row is gone, the nine below it moved
  up, and the division reconciles over nine clubs - but the fixture itself is
  a row in the `fixtures` table that only an admin session can delete, so this
  file is what keeps it off the site until somebody presses that button.

### The team sheet, read as a team sheet

`sheetRows` in `src/lib/report-visuals.mjs`, styled at the foot of
`40-report.css`. The band drew the eleven as a flat list of names and
positions, **in the order somebody filled the form in** - keeper, right wing
back, right centre back, left centre back, a midfielder, an attacking
midfielder, two strikers, then back to a defensive midfielder and a centre
half. That is a form, not a team sheet, and it ran eleven rows down a
thousand pixels with nothing on any of them but a name.

- **IT IS IN POSITION ORDER**, which is the club's ask: back to front, left to
  right, from `POSITION_XY` - the same coordinates the pitch beside it is
  drawn from, so the list and the diagram cannot disagree about where somebody
  stood. Nothing is typed.
- **The line comes first, then the band, then the x.** Two things that each
  looked like a one-line sort and are not. A wing back is drawn at y 64 and a
  defensive midfielder at 67, so on the coordinates alone the two lines
  interleave - left wing back, left defensive midfielder, right defensive
  midfielder, right wing back - which is where everybody stood and is not a
  team sheet; grouping by line first keeps the back line together. And a left
  centre back sits at 81 against a centre half's 80, which is a **drawing
  decision rather than a fact about who played further forward**: sorted on
  the raw figure the back three read McLane, Heath, Marie - left, right,
  middle. Rounded to the nearest eight they are one line and the x decides.
- **The lines are named and nothing is counted on them.** Group these
  positions and the Peps eleven is 5-3-2; the club recorded 3-4-1-2, reading
  the wing backs forward and the attacking midfielder as his own line. **Both
  are right** - where a wing back belongs is a judgement - so the headings say
  where they stood and the arithmetic is left to the shape the club recorded.
  A page printing 5-3-2 beside its own 3-4-1-2 would be arguing with itself.
- **How long he was on, counted off the substitutions and off nothing else**,
  with a gauge drawn **only** where he did not play the whole match: eleven
  identical full bars say nothing and the one short bar is the entire point.
  Null where it cannot be counted, which is most of the archive - a
  substitution with no minute makes every figure depending on it a guess, and
  `73'` printed over a guess is indistinguishable from a fact.
- **Everything the record says he did, on his row**: goals (each linking at
  its own card), assists, the armband, Player of the Match, the keeper's
  saves, the clean sheet, bookings, and the role where the club recorded one.
  The role reached no reader at all before this; a false nine is a striker
  with a job and the club records the job.
- **Every place he played, not only the first.** The record holds a spell per
  position and the page kept one, so a centre half who finished the match in
  midfield read as a centre half all afternoon.
- **The assist is taken from the goal, never from the flat list.** A record
  saved more than once can hold the same assist twice there - the fault that
  published four each for two men in one evening of edits. An orphan belongs
  to no goal, so it is taken from the flat list and from nowhere else.
- **A clean sheet is credited to the men the CLUB named.** The engine's
  position rule covers the ten archive matches nobody answered for and is a
  fallback for a career total, not something to print on one match page as
  though somebody had said it.
- **The change is on both rows, each pointing at the other**, which retired a
  list at the foot of the band repeating the same two facts a third time in a
  place where neither man's row could be seen.
- **The marks sit outside the row's own anchor.** A goal mark links at that
  goal's card and a link inside a link is not markup. The face stays inside
  the anchor, for the reason it always was.
- **A storage code survives in exactly one place**: the chip on the face,
  which is the key that lets a reader find the same man on the diagram. On the
  diagram's own terms - the full name as its title, hidden from a screen
  reader that has the words on the next line. The suite asks it of **every**
  code in the sheet rather than of one, because the defect is a reader seeing
  `RDM` and nothing else.
- **Two abreast wherever the column can hold them.** Eleven rows was a 700px
  scroll to read a team sheet.
- **A mark is a word, never a letter and never a picture.** `C` for the
  captain and a star for the Player of the Match read as decoration, and a
  numeral on its own beside a name is the one thing this site refuses to
  print.
- The order is probed by **scrambling the record** and asking for the same
  sheet back: a check that reads the shipped order is otherwise only
  describing the order the club happened to save.

**One check of the article dedup was failing on an apostrophe.** The club
imported the President's Cup piece in the panel, the site carried exactly one
copy of it, and the check went red because the panel stores a typographic
apostrophe where `articles-extra.json` holds a straight one. The dedup is on
the key or the slug; the title match is a proxy for it, and a check that goes
red over a quote mark is a check nobody trusts.

### A report the club has written and not yet typed in

`src/data/report-editions.json` already carried formatted editions of STORED
reports, keyed by the sha256 of the stored text so the club's own edit wins the
moment it is saved. `r20261011-peps` has no stored report at all, so `basedOn`
is **the sha256 of the empty string** and the same rule applies unchanged: the
edition shows while nothing is stored, and the club typing it in Control panel
replaces it outright. The word-for-word paragraph check is the wrong question
where there are no stored words, so that branch is skipped and the empty case
is asserted instead; the `> 20` guard stays, because it is what stops the check
passing by having nothing to compare.

### The year in review, as a PDF

`npm run review` writes `assets/review/<year>.pdf`. `src/lib/review-year.mjs`
holds the derivation, the seven chart types and the fifteen sections;
`scripts/make-review.mjs` prints it with Chrome's CLI, the way the programme
and the share cards are printed and for the same three reasons.

**A CALENDAR YEAR IS NOT A SEASON, AND THAT IS WHY IT EXISTS.** Every figure
the site publishes is derived per season, because a season is what a league
table describes, so no page can show 2026: the back half of an unbeaten
League Ten title and the front half of League Eight. Ask the engine instead
for the matches between January and December and it answers, because
`stats.mjs` takes a MATCH LIST rather than a season. Thirty-two competitive
matches, 28 won, 130 scored and 24 conceded.

- **Not one figure is typed, and three were.** The first draft said "Three of
  the 32 were decided without football" (the all-time walkover count, not the
  year's two), "The club did not play in June or July", and "2026 opened with
  the club nine matches into an unbeaten season". All three read perfectly and
  one of them was simply wrong. They are derived now - and deriving the quiet
  months off `r.months` called **August a month with no football in a year the
  club played six friendlies in it**, because that list is the COMPETITIVE
  record. It reads `r.played`.
- **A neutral ground is not an away match.** The cup list and the match table
  both took `weAreHome`, so the Dylan Rigobert Trophy final read "away to FC
  Porto of London" when neither club was at home. `m.neutral` has been on the
  record since `neutral-venues.json` was written and this was a third reader
  that did not ask it.
- **It came out at 6MB and it is 1.7MB, and both halves of that are the same
  lesson about Chrome.** A JPEG source is embedded in the PDF as it stands; a
  WebP or a PNG is decoded and re-encoded LOSSLESSLY, so a 133KB cover
  photograph filling an A4 page became a **4.95MB** Flate stream. And a crest
  is embedded at its SOURCE resolution, once per appearance and never shared,
  so 27 badges held at 512px and drawn at 4.6mm came to **2.3MB** across the 76
  places they appear. The cover is flattened to a JPEG and the crests are
  resized into the temp folder; the site's own files are never touched, and a
  crest stays lossless PNG because flattening a transparent mark would put a
  white tile round every club in the document.
- **The cover bleeds through a named page.** A 210mm block with negative
  margins inside a page box that already has margins is CLIPPED by Chrome, so
  the photograph floated in a white frame on the one page that is pure design.
  `@page cover { margin: 0 }` and `page: cover` on the cover alone.
- **It declares its own fonts, which the programme does not and should.**
  Naming Archivo in a stylesheet with no `@font-face` rule gets you Helvetica.
  The files are in `assets/fonts/` and the script's own little server is
  already serving them.
- **The contents page is read off the document**, by matching the rendered
  rail and heading, rather than typed - the same rule as the home page's rail
  numbers, for the same reason.
- **Coverage is printed beside every share.** Goal detail covers 85 of the 130
  goals, so the band says so and the other 45 are left out of the bar rather
  than distributed across it.

### An article graphic is derived, and now it is not a picture either

**`scripts/make-figures.mjs` IS GONE, and `npm run figures` with it.** Its
whole job was four JPEGs for the Player of the Year piece, and on 26
December 2026 those became live charts in the page (`~~[name]`, see the
chart library below): derived at build time, animated, carrying their
figures as text, and incapable of drifting from the record the way a
committed picture can. Every helper in that file was used only by those
four generators, so with them retired the script could do nothing but
redraw images that no longer exist. It is in git if it is ever wanted.

What it got right is worth keeping and is what the chart library inherited:
a figure is a function over the dataset, the house style is declared once,
and nothing in a graphic is typed. The paragraph below is the record of why
that mattered.

The retired pipeline: output was committed to
`assets/articles/`. Sixteen graphics sat in that folder before it existed and
**every one of them was made by hand**, which is two faults rather than one.
The figures in them are TYPED, so nothing reconciles them against the record
the way every figure on the site is reconciled - and the house style lived in
sixteen separate documents, so the next one drifts and the drift is invisible
until two of them sit on the same page.

- **Each figure is a function over the dataset** and the style is declared
  once, at the top. A figure whose underlying record changes is redrawn
  rather than retyped.
- **The deploy cannot draw them.** Vercel's build has no browser, exactly as
  with the share cards and the programme, so the output is committed. A
  missing file is loud rather than silent: `npm run guard` fails on a
  referenced graphic that is not on disk.
- **Chrome writes PNG whatever the extension says**, and a 1200px chart as a
  PNG is three times the site's 100KB no-srcset allowance. The last step
  steps the JPEG quality down until it fits rather than picking a number and
  hoping.
- **Orange is the only accent here too**, so a second measure on one chart is
  told apart by a filled bar against an outlined one, never by a second hue.
- **Writing the first four found three faults in the article they were for**,
  which is the argument for deriving them. The piece called Andrew Allen a
  left wing back five times and filed his figures under the back line, and he
  started thirteen times in central midfield against seven at left wing back.
  It said nobody in the back line scored as often, and two defenders scored
  more. It headlined a win rate of 85.7% that is LOWER than the club's own
  87.9%, so the figure argued against the player it was offered as evidence
  for. None of those survive a chart that counts its own subject.

### The year in review, and four charts that were lying

`npm run review` was improved on 25 December 2026, and what the improvements
found is worth more than the improvements: **the document was never imported
by `npm test`**, so 650 lines of shipped library could be anything at all. A
SYNTAX ERROR in `review-year.mjs` passed all 6,433 checks while I was working
on it, and the only thing that reported it was running the script by hand.
The suite renders the whole document now (`reviewYear` then `reviewBody`),
with four probes.

- **A SECOND MEASURE ON A BAR WAS PAINTED OVER THE FIRST, not after it.** Both
  rects started at the same x, so the accent colour showed `v` MINUS `v2` - a
  quantity nobody asked for - and where `v2` was the larger the bar vanished
  under it. On the goals chart Andrew Allen's seven and Danny Jackson's seven
  drew as a bar of nothing, and **Jon Lloyd's six goals drew sixteen units
  long**, putting him fourth on a chart of goalscorers. It was wrong on both
  charts in the document that carry two measures, and it had been wrong since
  the chart was written.
- **And the appearances chart could not be fixed by stacking it**, because an
  appearance already contains its start: apps and starts do not add up to
  anything. It is starts then outings off the bench now, which do.
- **A CATEGORY WAS SILENTLY DROPPED.** `railChart` drew its labels inside the
  segments and skipped any segment narrower than 54 units. Penalties is 49
  wide, so the one chart of how the goals came showed TWO kinds where the
  record holds three, and the two that did draw overlapped into
  `From a set pied-rom open play`. A guard written as a constant cannot know
  how wide the word it is hiding would be. It is a legend now, which always
  fits and can never drop a row.
- **An own goal printed the bare word `goal`.** `Own goal` went through the
  surname reduction, which takes the last word, so a scorer list read
  "Dunkley x2, Owolana x2, Burnett, goal, Inman". **The third copy of that
  rule to get it wrong**, after the results page and `goalFilmFor`.
- **"Not recorded" was said of three different things and was true of one.**
  A walkover has no scorers because no football was played; a 0-0 has none
  because the club did not score; a friendly won 4-1 with nobody named is the
  only one of the three that is a gap in the record.
- **Three section headings orphaned at the foot of a page**, which reads as a
  section with nothing in it.
- **THE LAST PAGE CARRIED TWO SENTENCES AND THE SIX SIGNS WERE IN THE
  LIBRARY.** `SEPSIS` in `club.mjs` holds the thing the club actually wants
  somebody to take away, the cause page has published it all along, and the
  year in review ended with a mostly empty sheet. It is a page of its own
  now, derived, with the UK Sepsis Trust's disclaimer and both sources named.
- **An award belongs to the year it was GIVEN in.** The honours section
  filtered on the year a season ends, which is right for an award handed out
  in May and filed the club's Player of the Year for 2026 - voted in December,
  inside 26/27 - under 2027. So the one award the club had just decided was
  missing from its own year in review. `awardedOn` is a second fact beside the
  season, never instead of it, the same device the walkover's own `awardedOn`
  uses, and a record without one reads exactly as before.
- **The honours table header typed a season** (`End of 25/26`), which is right
  for exactly one year of this document and became wrong the moment an award
  from another season joined the list.
- **The tiles were NOT broken**, and the note beside the `min-width: 0` says
  so. The sixth tile ends flush with the page margin, which is correct and
  which reads in a downsampled page image exactly like a tile that has been
  cut off. Measured at the print content width before anything was changed.

### The digital match programme

**IT SHIPPED, AND THE RULE SAYING NOT TO COMMIT IT IS DEAD.** `programme-long.mjs`
and the two templates were draft work once and were kept out of the repository
on purpose; `/programme.html` has been live for weeks and is the **most-read
page on the site** - 31 views in a day in the sample period, ahead of every
match report. All three files are in the live import chain (`build.mjs` ->
`templates/programme.mjs` -> `lib/programme-long.mjs` and
`templates/programme-page.mjs`), so deleting any of them takes the page down.
There are no drafts left to clean out: the only residue was `barChart` and
`formRibbon` carrying a surplus `export`, and they are used inside their own
file. A standing instruction that outlives the thing it was protecting is a
trap for whoever reads it next, which is why this paragraph exists rather than
the instruction being quietly dropped.



`/programme.html`, under **Media**, and `assets/programme/<fixture-id>.pdf`.
`src/templates/programme.mjs`, band `45-programme.css`,
`scripts/make-programme.mjs`.

**THE PAGE IS A PREVIEW AND A DOWNLOAD, and the PDF is the programme.** The
club's decision: a programme is a thing you take away, so reading it means
downloading it, the way it works at a ground. The page is the cover, a
contents list and the button; the document carries the opponent, the squad,
last season, the quiz, the word search, the cause and the partners.

- **The page is the matchday around the download** (`src/templates/programme-page.mjs`,
  styled at the foot of `45-programme.css`): the fixture as a poster with a
  countdown, the programme, the tale of the tape from the two clubs' League
  Eight rows, last time out, the table with both clubs marked, the rest of the
  round, the match after and the partners (every partner on the strip except
  HLO, at the club's request). Still no player links on the page;
  the squad stays in the document. Rail numbers are set in one pass after the
  page is assembled, so an empty band takes none. The countdown counts to
  `londonKick()`, which reads `isoDateTime`: a kick-off is stored as UK time (it was stored as UTC, an hour late in summer, until September 2026). `programme().cover` stays the plain band because the
  document reuses it.
- **A sub-page that opens on a `.sec` band must lift its header.** `.pghead` is
  `position: static`, and `.hx__mainnav` is a stacking context (backdrop-filter),
  so the shared menu panel's z-index stays inside it. A positioned first band
  (`.sec` is `position: relative`) painted over the open menu and took its
  clicks: on /programme.html none of the 20 links under the nav could be
  reached. Other sub-pages open on a non-positioned `*-hero`. The programme
  band sets `.is-programme .pghead { position: relative; z-index: 20 }`.
- **The cover is always the fixture**: both badges either side of a v, like
  the drawn share cards.
- **The button only appears if the file is on disk.** `d.programmePdf` is set
  by the build from what it finds, so a fixture nobody has made one for offers
  no download rather than a dead link, and the page names the command. Same
  contract as the share cards, and for the same reason: **the deploy has no
  browser**, so `npm run programme` runs on a laptop or not at all.
- **Chrome's CLI, not the DevTools protocol**, for the reasons make-covers.mjs
  already paid for: `--headless=new` hangs on this machine, a launch with no
  `--user-data-dir` hands the URL to the Chrome the person already has open,
  and Chrome does not exit afterwards. Start it, wait for the file, kill it.
- **The PDF gets its own stylesheet, not the site's.** The first version
  loaded `home.css` and produced a **22MB** file: that sheet is built for a
  dark animated page and drags in every font weight and every atmospheric
  layer, all of which Chrome embeds. 670KB with a purpose-built print block.
  An undefined custom property deletes its declaration, so that block has to
  state every token the band reads or the cards lose their borders.
- **The quiz is counted, never typed**, so it is still true next season, and
  the answers print WITH the questions: a disclosure widget nobody can click
  is just a missing answer.
- **The word search is built at build time from the squad that is playing**,
  seeded from the fixture id so it is the same puzzle all afternoon and a
  different one next week rather than churning on every deploy. A word that
  will not fit is dropped and the answer list is what was actually placed.
- **The partners are talked about, not just shown.** A logo strip is a wall of
  pictures that says nothing; the records already hold the trade, the role,
  the placements and the links.
- **One stable URL, always the NEXT fixture**, so the nav can point at it. It
  reads `d.nextFixture` and takes the season from the FIXTURE, not
  `d.currentSeason` - that describes the club's published figures and is still
  last season until a competitive result is recorded, which is right for the
  stats page and wrong for a programme printed for a 26/27 match.
- **It survives May**: with no fixture the page says so rather than drawing a
  blank.
- **A leftover rule outranked its replacement.** The logo strip's
  `.pr-partners li` survived the strip and, being a class plus a type
  selector, beat the `.pr-partner` card: every partner card painted white and
  its text failed contrast at 2.26:1. Every token was correctly declared, so
  only the browser pass could find it. The download button failed the same way
  at 2.74:1, because `--volt-ink` resolves to a blend: dark ink on this orange
  has to be solid and stated.

### The fixtures, as a calendar somebody can subscribe to

`/fixtures.ics`, `src/lib/ics.mjs`, linked from the Fixtures page. A
SUBSCRIPTION rather than a download: the phone re-reads it, so a fixture the
club cancels in the panel leaves the calendar on the next publish.

- **THE TIME IS AN INSTANT, NOT A WALL CLOCK**, and this cannot be checked
  against today's data. `isoDateTime()` already converts UK local time, so the
  feed emits UTC and carries no VTIMEZONE. Both current fixtures are in
  November, when London IS UTC, so a check over the real list passes with the
  bug fully present - which is how the programme's countdown shipped an hour
  wrong once. Asked on a **crafted August fixture**, 11:00 London against
  10:00Z, with the wall clock as the probe.
- **DTSTAMP comes from the record, never the clock.** The output of this site
  is committed, so a clock timestamp would rewrite the file on every build.
  The check builds it twice and compares bytes.
- **A fixture with no kick-off is a whole day**, not eleven o'clock. Crafted
  too, because nothing in the record is in that state.
- **LOCATION is the ground's recorded address where there is one**, and a
  venue that is not a ground at all carries none: the venue field is free
  text, so two of the archive's hold an opponent's CLUB NAME, and a club name
  in LOCATION is a phone offering directions to a team. `notGrounds` in
  `venues.json` records which, and the build reads it once and hands the feed
  the list, so there is one reader of that fact.
- Two hours is a convention and the all-day fallback is a fallback; **both are
  explained beside the subscribe button and not in each entry's
  DESCRIPTION**, which is read on a lock screen.
- `webcal://` makes one press subscribe; the https link is beside it because a
  browser with no calendar app would otherwise do nothing. The address is
  `CLUB.site` with the scheme swapped, never a host field of its own.
- The `text/calendar` header is **asserted against `vercel.json`, never
  generated into it**, for the reason the CSP is not.

### The rest of the season, confirmed and undated

On 13 December the club gave the five League Eight fixtures it has left, with
no dates: **Junction Elite (H), Bristol City (London) Supporters (H), Three
Little Birds (A), Barnes Stormers (A), TSM Rovers (A)**. They are in
`fixtures-2627.json` carrying `tbc: true`, which is the flag that says the
league has confirmed a fixture and not dated it.

- **The club is the source, and the derivation only agrees with it.** A
  nine-club double round robin leaves exactly those five *plus both against
  Pure Football FC 1st Team*, and agreeing is not the same as being the
  source: a fixture is a claim about who is playing, and this file has
  already published one the club was not in by reasoning about a round.
- **PURE FOOTBALL IS DELIBERATELY ABSENT.** They have played three of
  sixteen, have not played since 4 October, and are the club named in
  `atRisk`. The club did not list them, so the site does not advertise two
  matches that may never be scheduled. The day the league dates one, it goes
  in like any other.
- **A home venue is The Reeves and an away venue is left out.** Where this
  club plays is a fact about this club; which ground and which pitch an
  unscheduled away match lands on is not, and the league has not said.
- **They are the only fixtures left, so one of them becomes the next match.**
  `d.upcoming` orders the undated last, so the next-match card falls to them
  only once nothing dated is ahead - which is the rule the President's Cup
  tie already proved, and it is why the card says "Date to be confirmed" in
  words rather than drawing an empty plate.

### A fixture the league has confirmed and has not dated

`tbc: true` has been in `fixtures-2627.json` since the Celtic Swans tie, and
the President's Cup quarter-final of 29 November 2026 is the first one to
reach the parts that assume a date. Both were wrong, in opposite directions.

- **The calendar leaves it out, which is right**, because a calendar entry is
  a time. The CHECK was `one event per fixture still to be played`, true only
  while every fixture had a date, so a correct feed failed. It counts the
  DATED ones now, and the half that matters is asked beside it: an undated
  fixture must be ABSENT rather than guessed onto a day, which is the
  unminuted-substitution trap in another hat. Probed by dating it.
- **The structured data shipped `"startDate": null`**, which is neither a date
  nor an absent field - the one field on an Event that has to be a date,
  telling a search engine nothing in the place it looks for when the club
  plays. `programme.mjs` had written this rule down, for the same reason, on
  the same kind of tie, and `build.mjs` never read it: two copies of one
  question with one of them answered. The check tests `in`, not truthiness,
  because `!e.startDate` is true of the bug and of the fix alike.
- **AND IT SORTED TO THE FRONT, so the programme named the wrong match.**
  `byIso` puts a null first, and `nextBand` re-sorted `d.upcoming` - which
  already orders the undated last - so "After this one" displaced a league
  match a week away with a tie that has no date at all. A fixture with no
  date is not in time, so it is not what comes next; it is still shown where
  nothing dated is behind it, because then it IS the next match. One question
  answered twice, and the copy that had never met an undated fixture won.
- **No date plate rather than an empty one.** A blank day over a blank month
  reads as a graphic that failed to draw. The line underneath says
  "Date to be confirmed" in words, which is what the fixtures page already
  says.

### A fixture is a sports event too

`SportsEvent` shipped on all 48 match pages and on **not one fixture** - and
"when do Sue's Angels play next" is what somebody asks a search engine. The
fixtures have no page, so each is a node on the page that lists them inside an
`ItemList`; the next one rides on the front page alone, and with no fixture
there is no node.

Three defects in the existing node, each invisible by construction:
`eventStatus: m.played ? EventScheduled : EventScheduled` (both branches the
same string, so 48 played matches advertised themselves as scheduled); a flat
`competitor` pair, so **which side was at home was nowhere in the node** though
the site knows; and the address was the literal **"London" on every match at
every ground**, which is a fact about none of them. A **neutral ground** still
names two sides and claims neither was at home.

### A quiz the club's own record sets

`/quiz.html`, `src/lib/quiz-bank.mjs`, `src/templates/quiz.mjs`,
`src/quiz/quiz.js`, band `50-quiz.css`. Fifteen questions about this season,
answered one at a time, with **every answer at the end and not one of them
before it** - the club's decision, and three separate things rather than one.

- **A verdict removed while a running score stayed would have moved the
  marking, not removed it.** "4 right" above the question card is the answer
  to the question just left, and the progress strip telling a right segment
  from a wrong one is the whole marking in a bar two inches further up. The
  verdict line, the score, the streak and the two strip states all went; one
  filled state is left and it says how many, never how.
- **So a pick is changeable until Next is pressed.** Committing the instant a
  button goes down is only defensible when the reader is told something in
  exchange; with nothing said, a mis-tap is a question thrown away for no
  reason. The options stay enabled, all four carry `aria-pressed`, and focus
  stays on the chosen one rather than jumping to Next - moving it would take
  away the very keys that let them change their mind.
- **The end screen reviews every question, not the misses.** It was "The ones
  that got away", which was the right shape while each question had been
  marked on the card a moment earlier. It is now the only place any answer is
  given at all, so four rows after a fifteen-question quiz would withhold
  eleven answers from somebody who has just earned them.
- **The press is announced and not printed.** The chosen option fills, its
  mark reads *Chosen*, and Next appears, so a fourth sentence saying "Answer
  recorded" under them is the same fact a fourth time - the correction this
  file already made to an interview printing its own length three ways. It is
  clipped rather than deleted, because none of those three reaches a reader
  who cannot see the card and a changed `aria-pressed` on one of four buttons
  in a group is not reliably announced; clipped rather than `display:none`,
  because a hidden live region is announced by nothing.
- **AND IT IS PLAYED IN A BROWSER, because nothing static can ask this.** The
  suite can ask whether the markup still ships a verdict element and whether
  the stylesheet still has a rule that could draw an option orange for being
  right; it cannot ask whether, after a press, the page actually says nothing.
  `npm run visual` plays fifteen questions, answers two of every three wrong
  on purpose so the review holds both kinds, reads the answers **off the
  shipped list rather than out of the player** - a drive that read them
  through the thing it is driving could only ever agree with it - changes its
  mind on the first question, and reads the end screen back row by row. Three
  probes: marking the right answer on the card, reviewing only the misses
  (which comes back with ten healthy-looking rows, which is why the count is
  against what was ASKED), and disabling the options on press.

- **NOT ONE NUMBER IS TYPED, and neither is a single wrong option.** The
  questions are counted out of the record, and so are the distractors: the
  next three men down the same ranking, the other clubs' rows in the same
  division, other real scorelines. Three wrong answers invented freehand give
  the question away, because a reader does not need to know the club to rule
  out "40" beside "12, 11, 5". The pool is 24 and a run is 15, so no two runs
  are the same list.
- **A TIE IS NOT A QUESTION**, and this is not hypothetical politeness: four
  men share the lead in starts this season and two share Player of the Match,
  so "who started most" has four right answers and the quiz would mark three
  of them wrong. Any question whose answer sits level with the man behind him
  is refused. Asked on **crafted** rankings, because whether today's data
  happens to contain a tie is not the question and a check over real data
  passes with the rule deleted on any season where nobody is level.
- **The whole pool ships as markup, answers included**, so the script has
  nothing to fetch and nothing to parse and the no-script page is a complete,
  readable quiz with its answers behind a `<details>`. `sa.js` has 92 bytes
  left of its 24KB ceiling, so this is the page's own script, the way
  `search.js` is.
- **The list is hidden by the script, as the last thing it does, not by
  `html.js`.** `html.js` says the browser runs JavaScript; it does not say
  this file arrived, parsed and built a working quiz. A 404 on the script, a
  parse error or a throw all leave the complete page.
- **The readable list does not telegraph its own answers.** The bank writes
  the answer at index 0 because that is the one place it can be found without
  a convention, and shipped unrotated every question led with it: the
  no-script page taught the rule in four questions and the printed list was
  useless as a quiz. Rotated by position and **sorted where the answer is a
  number**, which is also what the browser does with those. Deterministic,
  because the output of this site is committed and a shuffle at build time
  would rewrite the page on a day nobody touched it, which is the trap
  `DTSTAMP` in the calendar feed already fell into.
- **Right and wrong are told apart by weight and structure**, never a second
  hue, and every review row opens with a **word** before it is anything else -
  a right row is lit down its left edge and a wrong one is not. Orange is the
  only accent and win/draw/loss already follow that rule everywhere football
  data is shown.
- **The option keys are letters because nine of the answers are numbers.** A
  chip reading 1 beside an option reading 2 asks the reader to work out which
  of two digits is the answer, and several of these sit in exactly that range
  (0, 4, 6, 7, 11, 12). The keyboard takes A to D *and* 1 to 4, because
  somebody who has played a quiz before will reach for the digits.

**Four faults a browser found and no amount of reading would have.**

- **`.qz-opt.is-out{opacity:.4}` was correct, specific, and did nothing.** The
  entrance animation fills with `both`, and a filled animation value outranks
  every normal declaration in the cascade however specific it is. So the three
  options a reader did not pick stayed at full strength and the one part of
  the marking that says "these are out of it" never appeared; the pop on a
  correct answer was dead the other way round, simply out-specified. **The
  suite can never measure this** - `src/test/dom.mjs` has no cascade and
  refuses `getComputedStyle` rather than inventing one - so what it asks
  instead is whether the reset is still there. **The two states it was found
  on went with the marking and the trap did not**: `is-pick` is the one state
  left, its colours are safe because the entrance holds opacity and transform
  and nothing else, and the pop on it is scoped to out-specify the entrance
  exactly as before. Worth keeping rather than deleting, because the next
  declaration added there is as likely to be an opacity as a background.
- **Every explanation restated its own answer**, so the result screen read
  *"League Ten League Ten, 25/26"* and so did the shipped list. The `why` is
  the evidence alone now and the full stop belongs to the renderer. Writing
  that check found a figure **typed** into the bank - "Eighteen played,
  eighteen won" - in a file whose first paragraph says nothing is.
- **Two questions leaned on the one before them** ("And how many has it
  conceded?", "How many of them has the club lost?") in a list that is
  shuffled and then cut to fifteen. `DANGLING` is the rule and the suite asks
  it of every question.
- **The index did not know the quiz existed.** `/search.html` is the last page
  written on purpose, and the quiz was being written after it, so the page
  about the pages listed 153 of 154.

A question about the **heaviest pre-season defeat** refuses itself, and the
rule is why: its wrong options have to be defeats too. The first version took
the three next-worst results of any kind, which offered a 2-0 win away at Pure
Football as *"2-0 to Pure Football FC 2.0"* - the opposite of what happened,
and a wrong option that would have been marked wrong by accident. The club
lost twice in pre-season, so it waits until there is an honest set.

### A tag on a profile is earned against the whole squad

The chips in a player's hero. The per-season ones ran off a table of seven
categories with a joint rule; **the All seasons ones were four hand-written
tests of `pr.goalRank === 1`** and friends. So the two scopes disagreed about
what counts as leading the squad, and the career set was much the poorer:

- no minutes, no starts, no appearances and nothing off the bench, so **the
  man who holds the club record for starts carried no chip saying so** while
  a man who led one season carried one;
- no notion of a shared lead at all, so a career chip could only ever be
  awarded outright.

`leadChips(pool, scope)` in `player.mjs` is the one derivation now, and a
category added to it appears in both scopes or in neither. The pool is the
whole squad over the same matches - `d.playersBySeason[sn]` for a season,
`d.players` for the career - which is what makes a chip mean anything: it is
won by comparison with everybody the club has, not against a figure somebody
decided was good.

- **Most appearances off the bench is career-only**, and it is the one figure
  on the list a start can never hold, which is why it is there. It is already
  a club record on `/records.html`. Said per season it would be the same man
  most years and would stop reading as a record and start reading as a label,
  which is the care this file already takes over that figure.
- **A career chip is dropped where it is the season chip a second time.**
  Conditioned on HIS seasons, not the club's: a man who has played one season
  has a career that IS that season, and most of this squad is in that
  position, so without the drop the change would have printed a duplicate on
  the majority of the profiles. A two-season player leading the career table
  has beaten everybody over a longer run than any one season, which is a
  different claim and keeps its chip.
- **Clean sheets are still offered to a goalkeeper only**, which is the
  existing decision and is now visibly costing somebody: Dean Knight ties
  Luke Munns on 17 credited clean sheets and gets no chip for it, though this
  site credits the back line the club names and publishes his figure on his
  own page. Left alone rather than reversed quietly - it is the club's call.
- **The checks read the shipped page**, never back through the template, and
  the probe is the old rule put back: it names Luke Munns on minutes and
  Stewart Luwawa on starts, which are the two the four-category rule could
  never have reached.

**Cost: the heaviest profile went 23.4 to 23.5KB gzipped of its 24KB
ceiling**, measured, and the ceiling did not move.

### Eight games the quiz cannot ask

`/games.html`, `src/lib/games-bank.mjs`, `src/templates/games.mjs`,
`src/games/games.js`, band `52-games.css`. Same contract as the quiz in every
respect that matters - not one figure typed, not one wrong option invented,
the whole pool shipped as markup so the page works with no script, and the
script it does load linked by this page alone.

**IT EXISTS BECAUSE THE QUIZ'S SHAPE REFUSES THINGS THE RECORD KNOWS.** Four
options with one right cannot ask anything whose answer ties, because three
right answers would be marked wrong, and it cannot ask for a figure nobody
could rule out by implausibility, because the three wrong options would give
it away. Each game trades that shape for something:

- **Higher or lower** needs no wrong options, so it compares any two men on
  any figure and never runs out. **The pool is the men, not the pairs**: 34
  players and five metrics is four thousand questions, so the browser draws
  the pair out of the table on the page. A metric is only offered where at
  least six men have a figure in it, both men in a pair must have one (a
  defender on no goals against a striker on thirty is not a question about
  football, and most of a squad has never scored), a level pair is refused,
  and **a close pair is tried for first** - one start against thirty-nine is
  a round nobody has to know anything to win.
- **Guess the score** takes its wrong options from the matches either side in
  the archive, not from the archive's commonest scorelines: commonest is
  correct and reads as a template, the same three under every card.
- **How close can you get** is a slider, so it carries the questions the quiz
  refuses for want of three honest wrong options. **The top of the track is a
  real ceiling, never a multiple of the answer** - twice-the-figure puts the
  answer at the dead centre every time.
- **Guess the player** is the record read backwards, scored by how few clues
  it took. The other three names are his nearest neighbours by starts, so no
  clue is wasted.
- **Two truths and a lie** holds the only made-up number on the site, and it
  is made by moving a real one by about two fifths rather than invented, so
  the answer screen can always say what the figure actually is.
- **Put them in order** asks for a SEQUENCE, which no four-option question
  can express: there are twenty-four orders of four things, so knowing three
  of them does not finish the round. Tap to rank rather than drag, because a
  drag needs a pointer that can hold and a keyboard route written from
  nothing. **The chip reads "1st", never "1"** - a bare numeral beside a
  player's name is the one thing this site refuses to print, and although
  that chip is written by the script rather than shipped, an ordinal keeps
  the rule true in the DOM as well as in the file. The correct order is in
  the readable list as an `<ol>`, so the position is the browser's marker
  and no figure of ours is ever set next to a name.
- **Who scored it** draws its wrong options off **that match's own team
  sheet**, which is the only place on the site where the distractors are a
  fact about one afternoon rather than about a ranking. The scorer has to be
  on the sheet too: five archive records credit a goal to a man on no sheet
  for it, and offering one would ask a question whose answer the page itself
  says was not playing.
- **Odd one out** asks for the EXCEPTION, which four options with one right
  answer cannot: three of them would be correct.

**THESE MARK IMMEDIATELY, AND THAT IS NOT THE QUIZ'S DECISION RELAXED.** The
quiz withholds every answer until the end at the club's request, because
being told the answer to question four spoils question four. Copying that
here would break four of the eight outright: higher or lower with the result
withheld is two names and no game, "how close can you get" is a mechanic made
entirely of the feedback, guess the player scores by clues used, which the
reader has to see to play the next round differently, and putting four things
in order with no idea whether they landed is a shape with nothing on the
other end of it. The page says so on the way in.

**Nothing is kept.** No sign-in, no stored score, no leaderboard: a stored
result needs a table in the database and only an admin session can create
one, so a board would be a promise the site cannot keep.

**THREE REAL BUGS WERE FOUND BY PLAYING IT AND NONE COULD HAVE BEEN READ.**
The slider topped out exactly on the answer for whichever season holds the
record it asks about, so that question was free. Higher or lower said "1
awards" at the reader, because the singular was derived by dropping an "s".
And two truths and a lie shuffles its three statements, so a round opened on
"It has conceded 32." with nothing on the screen for "it" to mean - the
quiz's own DANGLING rule arriving by a different door, as `LEANS`. So
`npm run visual` plays all eight, **answers every round correctly** (one wrong
answer ends higher or lower, and the thing a game can get worse than wrong is
telling somebody who was right that they were not), and reads the answers off
the SHIPPED list rather than out of the player - a drive that asks the game
for the right answer and hands it back can only ever agree with it. **A round
is identified by its options as well as its question**, because four ordering
rounds share the sentence "Most goals first" and three odd-one-out rounds
share "Three of these four have scored for the club": matching on the
question alone picks the wrong round and the drive answers with a name that
is not on the screen, and it refuses outright where two still match.

**FIVE MORE FOUND THE SAME WAY, IN THE THREE ADDED ON 10 DECEMBER**, every
one of them by running the thing rather than by reading it.

- **The two new pools were capped with a flat slice** and both were built
  family by family, so the tail was deleted rather than thinned: *put them in
  order* came out as fourteen player rankings with **not one afternoon in
  it**, and *odd one out* never once asked about a club. Both were computed,
  correct, and dropped. `roundRobin` takes one from each family in turn.
- **The odd-one-out sentence claimed a figure it had not counted.** Each
  dimension carried a fixed phrase - "the other three have one goal apiece" -
  which is true of the FIRST window down a ranking and of no other: the third
  was 2, 3 and 3 and the clean-sheet pair 2, 2 and 2, each under a sentence
  saying one each. **Three typed figures disagreeing with the page printing
  them, in a file whose first paragraph says nothing is typed.** It is
  counted now, and the check reads the sentence back against the record.
- **The first odd man out was the goalkeeper**, offered among three men on a
  goal apiece, which anybody rules out without knowing a thing about this
  club. Same fault in the mirror on *who scored it*: the first round asked
  who scored on 14 minutes and offered Luke Munns. A keeper is excluded from
  the odd slot on goals and assists, and from the candidate scorers unless
  the scorer is himself a keeper.
- **The ordering rounds shipped rotated by `i`**, so one round in four - four
  items, so every fourth rotation is the identity - shipped **in its correct
  order**, with the answer printed on the readable page directly above the
  `<details>` holding it. Rotated by `(i % 3) + 1`, and the check reads the
  shipped `data-rank` attributes rather than the bank.
- **Andrew Allen was a distractor in the first three goal rounds**, because a
  team sheet is stored in one order and an even spread over it picks the same
  slots every time. Rotated by which goal of the match it is.

**THE EIGHT ARE NAMED ONCE**, in `GAME_NAMES` in `src/templates/games.mjs`.
The jump menu reads it, every section heading and anchor is checked against
it, and `scripts/make-stories.mjs` draws its story cards off it - so a card
posted to a story cannot advertise a game the page does not carry, which is
the two-sources fault in the one place nobody would ever check, because
nothing on the site links a story.

**Two story cards, and the generic one is generic on purpose.** `games` keeps
the counts ("20 real afternoons"), which says more about whether a game is
worth a tap than any adjective would and goes out of date the week a pool
grows. **`play` carries no figure, no season and no count**: it names the
eight and points at the page, so the club can post it on any quiet week of
any season and it is still true. Neither is committed and nothing on the site
links them - a share card is an `og:image`, this is a picture somebody puts
on a story.

### This week in the club's history

`thisWeekInHistory()` in `stats.mjs`, a band on `/results.html`. The
afternoons the club has played at this time of year before.

**THE WEEK IS THE NEXT FIXTURE'S, NOT THE BUILD CLOCK'S.** The obvious anchor
is today and it is the one anchor this site cannot use: the generated output
is committed, so a band reading the clock rewrites its page on every build
and shows as a diff on a day nobody touched the repository - the trap
`DTSTAMP` in the calendar feed already fell into - and on a static site "this
week" would quietly mean the week of whenever somebody last deployed.
Anchored to the fixture it moves when the fixture moves, which is a change to
real data, and it answers a better question: these are the afternoons the
club has had on the weekend it is about to play. With nothing to come it
falls back to the last match played. A match in the SAME calendar year is
excluded, which is what stops last Sunday appearing as history, and the band
empties itself rather than printing a heading over nothing.

### A 9:16 story of the table, and of the quiz

`scripts/make-stories.mjs` draws `table` and `quiz` alongside the match and
article cards. Neither is committed and nothing on the site links them: a
share card is an `og:image`, this is a picture somebody posts.

- **The table carries the day it was READ**, `tableAsOf`, not the day the card
  was drawn: the rows are the transcription exactly as typed off Full-Time
  and `npm run verify` is what reconciles them. A card that re-derived the
  table would be a second standing nobody could check.
- **The badge comes from `oppBadgeSrc`**, the site's own resolver. This script
  carried a reduced-name map of its own and it silently could not find two
  clubs the website draws crests for, because the qualifier survives
  reduction: Junction Elite FC Sunday 3rd Team and Pure Football FC 1st Team
  went out blank.
- **The quiz card prints questions and no answers**, from `quizBank` rather
  than written here, and takes **one per subject**: shortest-first alone put
  three "Who is the club's..." questions on it, which reads as one question
  asked three times and makes the quiz look thinner than it is.

### Finding anything

`/search.html`, `src/templates/search.mjs`, `src/search/search.js`, band
`48-search.css`. 151 pages and no way to find one.

- **THE WHOLE INDEX IS IN THE HTML**, so the script only hides rows. `sa.js`
  had 92 bytes left of its ceiling, so this page carries its own script,
  linked by this page alone - and because the index is the page, **the
  no-JavaScript fallback is a complete browsable index** rather than a search
  box over nothing.
- **It reads the build's own catalogue**, the one the panel's website-stats
  screen reads as `stats-pages.json`. One statement of what the site
  publishes, two readers. It is therefore **the last page written**, outside
  the `routes` array: a page about the pages cannot render in the middle of
  writing them, and in the loop it would have known nothing of the 47 players
  or either family added this week.
- **AN APOSTROPHE VANISHES, IT DOES NOT BECOME A SPACE.** The first version
  collapsed it like every other separator, so "Sue's Angels" flattened to
  "sue s angels" and **`sues angels`, the one search this club's own name
  invites, returned nothing at all.** It shipped under a comment claiming to
  handle exactly that case, and was found by typing it into the page in a
  browser.
- **There are two copies of the flattening rule**, one in Node and one in the
  browser. The suite runs both over the same strings and fails if they part
  company - the device already used for the home page's ordering rule. Both
  probes bite, and the second reproduces the bug exactly at "0 rows".
- **The rail renumbers as groups hide**, because a strip reading 01 then 04 is
  the defect this site already fixed on the home page, and the count beside it
  is rewritten so a heading never reads "48 matches" over two.
- The control panel is **not** in the index: it is noindex and reached by
  typing a word, and publishing the doorway on the page built for finding
  things would undo that. The index does not list itself either.
- Every page with a footer is one link from it. `control.html` and the Google
  verification token carry no footer and are named as the two exceptions.

### An article the club has written but has not yet entered

`src/data/articles-extra.json` exists because the `articles` table **cannot be
written from a developer machine**: an anonymous INSERT is refused with
`42501 new row violates row-level security policy`, which is the posture
working exactly as designed. Only an admin session in Control panel → News can
create one, and a finished piece should not wait on somebody being at a laptop.

Same device as `fixtures-2627.json`, and the rule that makes it safe is the
same one: **it loses to the database, on the slug.** The moment the article is
entered in the panel the stored row wins outright and the file's copy vanishes
from the build, so it can never produce a duplicate and forgetting to delete it
costs nothing. A second source for editorial content is the fault this
repository keeps having; the dedup is what stops it being one.

- **A rewrite of a stored article travels under the stored row's key.** The file copy loses on the slug OR the key, so a new headline (a new slug) does not show beside the stored original; the panel offers it for import because it matches on the title, and importing upserts that key, replacing the original. The old URL then stops existing, so add a redirect in `vercel.json` once the club has published.
- **The panel can adopt one.** An article shipped from the file is on the
  website and editable by nobody, which is the same bind the transcribed
  fixtures were in. The club IS signed in on Control panel → News, so their
  session writes what the anonymous key cannot: the screen offers an import,
  matched on the title, and the offer disappears the moment a stored row
  exists. The articles are fetched from `baseline-articles.json` rather than
  seeded, because one long piece is 25KB and `control-content.js` loads for
  anybody opening News, Gallery or Sponsors. Same rule as `home-previews.json`
  and `stats-pages.json`, fourth time.
- **An article's text is escaped BEFORE its markers are read.** `## ` is a
  sub-heading and `**bold**` is bold, applied after `esc()`, so a tag pasted
  into the club's copy stays text even when emphasis is applied in the same
  block. A sub-heading is an **h2**: the page's only h1 is the headline, so h3
  skipped a level, and nothing caught it until an article actually used one.
  A first version also promoted any all-bold line to a heading, which turned
  *"Played 18. Won 18."* into a section title: one marker, one meaning, and no
  guessing which emphasised lines were really headings.
- **Not into an empty database.** Gated on the STORED matches, not on
  `d.matches`, which already carries the transcribed pre-season fixtures - so a
  bare database still has eight of them and the obvious gate let the article
  straight through into the "what does a brand-new club's site look like"
  render.
- **A real photograph beats a drawn card, and drawing one anyway is not
  harmless.** `make-covers.mjs` drew a card for a match that already carried an
  uploaded photograph. The page correctly shipped the photograph, so the card
  was never used, but the build seeds the panel from *does a card exist on
  disk* - and that then disagreed with the pages: 39 records seeded as drawn
  against 38 actually shipping one. The panel's own `ensure()` already skipped
  these; the script did not.

## Forms — how a lead actually reaches the club
`form[data-enquiry]` writes to the `enquiries` table **and** posts `/api/notify-enquiry`. It succeeds if **either** lands.

**That double write matters.** The email endpoint is a graceful no-op until `RESEND_API_KEY` is set, so a form that only emailed would record nothing — which is exactly the bug that once left `enquiries` empty. Same pattern for the footer newsletter: `supporters` table **and** `/api/subscribe`.

Read leads in **Control panel → Inbox**; RLS blocks anonymous reads, so signing in is the only way to see them.

## Commands
```bash
npm run build     # regenerate every route (run after any src/ change)
npm run covers    # redraw the committed share cards (needs a local Chrome)
npm run visual    # render every page family and panel screen in a headless Chrome
npm run guard     # refuse to publish output that is broken (the deploy runs this)
npm run verify    # assert derived stats against the published league table
npm test          # 6,147 checks against the generated output and the rendered panel
npm run serve     # local preview on :4321
```

`npm test` covers: document structure, one h1 per page, heading order, alt text, resolvable assets and internal links, JSON-LD validity, asset-version consistency, overflow guards, reduced motion, both themes, WCAG AA contrast on every text token pair, form labelling, security headers, no service-role key in output, sitemap/robots correctness, and performance budgets. It also asks, of every page, that **no id is defined twice**, that **every aria reference lands**, that **no image repeats the text of the link it sits inside**, and that **no complementary landmark is nested** - the four things an `@accesslint/core` audit found that nothing here had a question for. And of the API: that the gated endpoints ask the database who is calling, and that the two anonymous ones throttle and escape everything the caller sent. Budgets are **gzipped KB**, one per bundle, and they are ceilings over a split thing rather than one big one: `sa.css` 13, `home.css` 18, `sa.js` 24, `control.css` 10, `control.js` 15, `control-seed.js` 9, and one per lazy panel chunk. **Those six figures are asserted against `BUDGET` in the suite**, because FIVE of them were wrong here for weeks - the check found the fifth on its first run, after I had corrected the four I could see: this file said `sa.css` 22 against a real 13 and `home.css` 26 against 17, so anybody reading it would have believed there was ten kilobytes of room where there was one and a half. A ceiling exists to make somebody write down what they spent, and a ceiling misquoted in the only document that explains it is a ceiling nobody is really keeping. **`sa.js` has 92 bytes left** at the moment, measured the way the suite measures it: it was 235 before Google Analytics, and the measurement ID cost 31 raw bytes of that. **Code is budgeted apart from data**: `control-home.js` carries seventy-five band descriptions, so its emitted ceiling moved three times for growth that was not code, and `src/admin/lazy/95-home.js` and `10-match.js` are now measured as source so an edit to the code shows up on its own. **The deploy does not run this suite** (`sync && build && verify && guard`), so a page over budget still publishes: these are a signal to whoever is reading, not a gate on the club. **The pre-push hook DOES run it**, so a budget can still stop a result leaving the laptop, and when it did the answer was not to move a ceiling or bypass the hook. Every row of all five `.lg-sc` tables is the same three columns in the same order, head and body alike, and saying so in a class attribute on 399 cells cost the league page 7.7KB and bought nothing a positional selector scoped to `.lg-sc` does not; the stats page got the indentation strip the league and player pages already had, 26KB of it. League 161 to 153KB, stats 162 to 139KB, which leaves room for a season of scorer and assist rows. **The suite caught that change three times over**, which is the point of it: two checks read rows by the class that had gone, and the goals-and-assists row sum began reading the rank as a goal tally once the rank cell stopped being told apart by a class. The home page's margin is printed on every run for that reason. It also asserts the split stays split: that the match form and the photo tagger are not in the core, that every deferred panel maps to a chunk that exists and is cache-busted, and that routing does not gate on a module having been downloaded.

**Images are budgeted too, and were not.** Every bundle had a gzipped ceiling and images had none, so the whole apparatus watched 32KB of stylesheet while 231KB of photograph walked past it - on the home page the images outweigh the HTML, the CSS and the JavaScript together. Now measured: the heaviest page's **eager** payload (288KB ceiling, index.html at 231KB), the mean across all 108 (96KB ceiling, currently 62KB), `width` and `height` on all 2,954 images, and a **srcset on anything over 100KB**. Raw bytes, not gzipped: these formats are already compressed and a gzip figure would be a fiction dressed as precision.

**That srcset rule asks about size, not timing.** It ran on eager images only at first, which is the wrong question: making an oversized image lazy takes it off the critical path and does nothing about a phone eventually downloading a desktop file to show it 325px wide. Which is exactly what the sponsors hero did after being made lazy an hour earlier. `/assets/hero/team.webp` has 480/800/1200 variants now, and the partner logo that was 112KB of PNG for a mark shown 153px wide was re-encoded to WebP at quality 1.0 and **proved faithful first**: composited on the white tile it sits on, the largest single-channel difference across 447x187 pixels is **1 of 255**. Staines Rugby was measured the same way, saved 1KB, and was left alone - not worth touching a partner's asset for.

## Deployment
**The domain is on the Vercel project `sue-angels-fc-b469`.** Three projects on this account look like the right one and only that one is:

```
Project                Domains
sue-angels-fc-b469     www.suesangelsfc.co.uk, suesangelsfc.co.uk    ← this one
sue-angels-fc          www.suesangelsfc.co.uk                        ← stale, dead repoId, last prod deploy June
sue-angels-rebuild     none                                          ← deploys the same repo to a .vercel.app only
```

**Comparing content will not tell them apart.** `sue-angels-rebuild` auto-deploys from the same GitHub repo, so it serves a byte-identical build and every `*.vercel.app` hostname returns the same site. `.vercel/` has pointed at the wrong project twice; ask Vercel instead:

```bash
vercel domains inspect suesangelsfc.co.uk     # the Projects table at the bottom is the answer
```

`vercel env ls production` is the other tell: `sue-angels-fc-b469` is the one holding `DEPLOY_HOOK_URL` and `ANTHROPIC_API_KEY`. A settings screen for the wrong project looks completely normal, which is how an environment variable gets added to a project nothing is served from.

Push to `main` → `sue-angels-fc-b469` auto-deploys to www.suesangelsfc.co.uk. Preview URLs are protected by team SSO and need a signed-in Vercel session.

**Server-side environment variables** (never in `src/data/runtime.json`, never anywhere the generator can reach):

| Variable | Used by | State |
|---|---|---|
| `DEPLOY_HOOK_URL` | `api/publish.js` | set, Preview + Production |
| `ANTHROPIC_API_KEY` | `api/claude.js` | set 3 Aug 2026, Production, sensitive |
| `RESEND_API_KEY` | `api/notify-enquiry.js` | not set; the endpoint no-ops gracefully and the `enquiries` table write is what actually records the lead |
| `MAILERLITE_WEBHOOK_SECRET` | `api/newsletter-left.js` | not set; the secret MailerLite shows for the unsubscribe webhook |
| `SUPPORTERS_FORGET_KEY` | `api/newsletter-left.js` | not set; printed once by `migrations/015_newsletter_leavers.sql` |

Adding one takes effect only on the NEXT deployment: `vercel redeploy <latest-prod-url>`, or press **Publish to site** in the control panel.

## Conventions
- British spelling. "League Ten / League Eight", never "Division".
- **Five pages carry a season filter** (squad, player stats, results, club records, awards) and they all use the same one: `src/lib/seasons.mjs` builds the views and the bar, `[data-season-switch]` in `sa.js` shows the matching `[data-season-view]` panel. **A page adding a season filter writes no JavaScript.** Every panel ships in the HTML, so with the script blocked the page still shows the season it opened on. The bar also fires a `sa:season` event, which is how the results page filters its match list from the same press rather than growing a second control.
- **Every figure on a filtered page must describe the filter.** This went wrong in six places at once: the stats leaders were career totals under "The season's leaders", the squad chips totalled 24 under a tab reading 34, "Who scored them" counted every goal the club has scored, and three heroes named a fixed season above tabs that could show any. If a tab changes what is listed, it changes what is counted and what the sentence above it says.
- **A historical claim is derived, not built from a current fact.** `d.lastTitle` gives `{season, division}` from the archive, because the 37 player descriptions said the squad "won `CLUB.division` unbeaten" and `CLUB.division` is the division the club plays in NOW. Promotion would have had every one of them claiming the club won League Eight. The same descriptions dated **career** figures to one season ("31 goals in 25/26"), which reads correctly only while every career is one season. Both are asserted on the shipped output. The eight page-level descriptions had the same shape in their fallbacks but ship from literals in `DESC` / `recovered-pages.json`, so those were never live.
- **`currentSeason` was one string doing three jobs.** It is three derived names now, and the split is the difference between a site that survives 6 September and one that does not:

  | name | means | today | on the first League Eight whistle |
  |---|---|---|---|
  | `d.currentSeason` | the season the club's figures describe | 25/26 | **26/27** |
  | `d.tableSeason` | the season `d.table` describes | 25/26 | 25/26, until a League Eight table is transcribed |
  | `d.titleSeason` / `d.titleDivision` | the season the club won, and in what | 25/26 · League Ten | never moves |

  `figuresSeason()` and `tableSeasonOf()` live in `stats.mjs` so the **suite runs the shipped rule, not a copy**. `currentSeason` reads `competitive`, so a pre-season friendly does not move it: in August the club has 26/27 friendlies on the record and is correctly still a 25/26 club. `tableSeason` is asked **of the table** - its own row reconciles with exactly one season's league record - because taking the latest league season would caption last season's final standings with this season's name.
- **The suite simulates 6 September.** One competitive League Eight match is put on the record and every page re-rendered, because today all three values are the same string and no build of current data can tell whether a call site asked for the right one. That simulation found a real error in the split itself.
- **An invitation does not spend itself saying no.** `TRIALS_OPEN` is false for 26/27, and the band on the squad, stats, coaches and home pages read "Trials for 26/27 have closed" and asked the reader to wait a year - the club's most-read invitation, telling somebody the one thing they cannot do. Each of the four wrote its own version of it, so the club stated its position four times and could drift four ways. `CTA_SHUT` in `club.mjs` is the one definition, and it asks for what the club is short of: somebody to film the goals, somebody to shoot matchday, hands on a Sunday, businesses behind the shirt. It names no season, for the reason below.
- **Never type a season into copy.** `d.currentSeason`, `d.nextSeason` and `d.latestSeason` are derived, and `d.nextSeason` counts on from the last known season so the site never runs out of an answer. Eight pages said "26/27" in their copy, five of them as `d.nextSeason || '26/27'` where `d.nextSeason` did not exist, so the fallback WAS the value. Every one would have been wrong from July 2027.
- **A crest names its club and a photograph names its subject.** Every image carried `alt=""` - the textbook pattern for a logo beside its own name, and on this site the crest very often is NOT beside it: on the crest wall and the next-match card it is the only label there is. `clubCrest()` and `oppBadge()` name the club, the photo helpers name the person, and the star placeholder says it is the club star because that is what it shows and it is not a photograph of anybody. Root-page coverage **6% → 89%**, and an `@accesslint/core` audit of the squad cards and a league row reports no violations. The deliberate cost: in the league table the crest and club name share one cell, so a screen reader hears the club twice. Verbose, not wrong.
- **A page that rests on an external source names it.** `SOURCES` in `club.mjs` holds the three the site actually draws on: **FA Full-Time** (the table, the division's ninety results and the scoring chart are transcribed from it), **Surrey FA** (the county cup the club plays in - provable from four ties in the archive, which is why it is not London FA) and **the UK Sepsis Trust / NHS**. `sourceNote()` in `blocks.mjs` renders it once so fourteen pages cannot word it fourteen ways. An AEO audit scored the site 0/7 on outbound citations; the rule is not "two links per page" and six pages still carry none **on purpose** - 404 and the Google token have no content, and news, videos, live and the gallery are the club's own work. The suite names those six, so adding to the list is a decision rather than a way to silence a check.
- **Structured data describes the page it is on.** The home page shipped `FAQPage` markup naming five questions whatever the club had chosen, and the club has Ask the Angels switched off - so it told a search engine it carried content it did not. `faqSchema` follows the band now, and the suite fails any page whose FAQ markup has no visible questions behind it.
- **A claim about the FUTURE is only made about somebody still at the club.** `milestones()` is the one band that says what is about to happen, and it said it about everybody: William Clark retired in June 2026 and the front page had him two assists from ten. It filters on `isPlaying()` now - retired, left and moved into coaching are out; injured and unavailable this season stay, because a man out for the season is coming back. **The past tense is untouched and that is the point**: every appearance, goal, leaderboard place, club record and Those who came before entry stands exactly as it did. What stops is the club saying they are about to add to it. The filter is inside `milestones()` rather than at the call site because the band and the test that decides whether to draw it both call it, and a band that empties itself on a different question from the one it renders is how a heading ends up over an empty list.
- **Appearances are a record too, since 19 October 2026.** The record book
  counted starts alone, which answers the narrower question and hides every
  bench outing the club has recorded: an appearance is a start **or** a
  substitute the record can prove came on, and **21 players have more
  appearances than starts** (William Clark 11 from 2 starts; Liam Kirby has 4
  and has never started). `/records.html` carries **Most appearances** beside
  Most starts and **First to 25 appearances** beside First to 25 starts, and
  `milestones()` counts towards both. The top five under the two cards are
  already in a different order, which is why they are two records rather than
  one said twice.
  - **The same afternoon is never announced twice.** Most of the squad has
    never been an unused substitute, so apps and starts are equal for them
    and the band would print "2 from 25 starts" directly above "2 from 25
    appearances". `milestones()` drops the appearance step where the two
    figures are equal, so Jim El Bayati (23 and 23) is told once and Jon
    Lloyd (22 and 20) gets both, three Sundays apart.
  - **`stepOf()` in `records.mjs` is the one definition** of what a match row
    adds to a running total. `starts` and `apps` are facts about the ROLE and
    cannot be read with `r[key]` like goals and assists, and TWO loops on
    that page count these totals - the milestones reached, and who reached N
    first - each carrying its own copy of the starts rule. Adding appearances
    would have made a third copy of a counting rule, which is how two figures
    on one page come to disagree.
  - **The check that matters is not the heading.** A page counting only
    starts under the word "appearances" carries every heading, so the suite
    compares the DATES the two milestones were reached on and fails if they
    are the same set: counting a substitute as nothing moves one from 24 May
    to 31 May 2026.
  - **AND "MOST APPEARANCES" ON ITS OWN SAID NOTHING.** It shipped, it was
    live, and the club reported it as missing - because on every tab it names
    the same man with the same number as Most starts (5 and 5 on 26/27, 35
    and 35 on all seasons). Nobody who leads either record has ever sat on
    the bench, so the two cards read as one record printed twice and the only
    difference was buried in the breakdown, where Andrew Allen is second on
    appearances and third on starts. A record that duplicates the card above
    it is a card nobody can see. **`offBench(p)`** in `stats.mjs` is the gap
    between them, floored at nought, and **Most appearances off the bench**
    is the record a start can never hold: William Clark played eleven times
    and started twice. The check asserts its figure DIFFERS from the starts
    figure on the shipped page, because a third card agreeing with the first
    two would be the same failure again.
- **The milestone step and its label name the same figure, and that figure is now starts.** It once counted starts under the label "appearances", which were the same number until a substitute the record can prove was on the pitch started counting, and the band told the front page that Charlie Dunkley was one appearance from 25 when he had already played 25. It read `apps` after that; since September 2026 the club counts milestones in starts, so the key is `starts` and the label says starts.
- **No em dashes** in copy.
- **EVERY piece of prose goes through the `sports-prose` skill.** An article,
  a match report, an interview intro, an award write-up, a headline, a cover
  line, a newsletter paragraph: drafting one or revising one, that skill is
  the house voice and `node .claude/skills/sports-prose/scripts/tells.mjs
  <key|--file>` is the gate. It exists because the seven-part 2026 series
  shipped **correct and robotic**: 183 sentences carrying **two** vivid
  football verbs, 36% of them opening with *The*, *A* or *It*, and `the
  club` doing the football twelve times where a man's name was in the
  record. Every figure in it was right, and the club read it and said it
  sounded like a machine. **Being correct is not a voice.** The scanner
  scores the seven mechanical tells and names the line each is on; it is
  deliberately NOT in `npm test`, because prose is a judgement and a page
  that grew a clumsy sentence must never stop the club publishing a result.
- **Writing about the cause.** The club exists because Susan Anne Martin died of sepsis, and that asks for care the style rules above do not cover. Say **she died of sepsis**, never "lost her battle" or "fought": it was an illness, not a defeat. Warm and plain, not mournful and not inspirational. **Never point it at an outcome** - it does not appear in a sponsorship pitch, a recruitment line or as a reason to click, because a death is not a selling point. **Never medical advice**: link the UK Sepsis Trust and let them do that. And when a piece is about football, let it be about football; the cause has its own page and does not need a paragraph bolted onto a match report.
- **Understate it.** Eighteen from eighteen speaks without help, and "incredible", "unbelievable" and "historic" all make it smaller. A real number instead of an adjective, and say the awkward part out loud: "3 of the 33 were awarded as walkovers and carry no score" is why the rest is believable. An empty state says what is missing, why, and what fills it, never "No data available".

## Adding a field to the control panel

Four rules, each of them written after the failure it prevents. `harden-site` audits for these after the fact; these are how not to need it.

- **Write the reader first.** A field with no consumer is a lie with a save button. **Asked of the code too, since October 2026**: `npm test` fails if a symbol exported from `src/lib` is referenced nowhere at all, its own definition aside, and that question found **179 lines across twelve symbols in eight modules** the first time anybody asked it. The worst was `flagsFrom` in `subs.mjs`, deriving `subbedOff` and the bench's `on`/`onAt` from the substitution list - a second copy of a rule about the club's own record, which is the fault this repository keeps having, except that this copy had never run and so could never be caught disagreeing with the one that does. It does **not** ask about an export used only inside its own module: there are about thirty-seven of those, narrowing them is churn, and the sharp question is whether there is a reader at all. Two tables were written by the panel and read by nothing for as long as their editors existed.
- **Say where it shows, in the hint, and make it a `where:` link.** A label that promises an outcome is a testable claim, and "What the website publishes" was false for six match reports.
- **Absent must mean the safe default.** `draft: true` hides an article; missing means published, so nothing already saved needs migrating.
- **The panel never offers what the site derives.** New signing, retained and returned are worked out from evidence. Offering them as choices creates a second source for one fact, and the two will disagree - the panel called a first-ever signing "Retained" for exactly this reason.
- **No squad numbers, and not as a bare numeral either.** The club plays with
  none: the number is a storage key, and a Sunday-league team sheet is a list
  of keys. The existing check catches the words - "No.", "Squad number" - and
  would sail past the likelier leak, which is the key printed on its own beside
  the person it belongs to ("38 Rob Heath" in a team sheet). Every generated
  page is now asked, for every player, against **their own** number. One
  coincidence is allowed **by name**: `awards.html` prints rank, name and count,
  so "5 Andrew Allen 2" is fifth place with two awards and his key happens to
  be 2. Named rather than exempting the page, so a real leak on awards.html
  still fails, and as a subset test, because a coincidence that stops appearing
  is not a weakened check.
- Club email is **suesangelsfc@gmail.com**. `hello@suesangelsfc.co.uk` does not exist.
- No emoji. No colours outside the token set.
- **Use literal characters (`·`, `’`, `–`), not HTML entities**, in template strings. Named entities passed through `esc()` render literally as `&MIDDOT;` — this happened in 61 places. Literals are correct in both escaped and raw contexts.
- Sponsor logos are the partners' own marks: never recoloured or restyled. They sit on a white tile so their colours stay true.

### Four found by looking at the site, 10 December

A sweep asked for by the club. Each is a different kind of thing that no check
here had a question for, and each now has one.

- **AN OWN GOAL PRINTED THE LITERAL WORD `null`**, on the results page, in
  the scorer line of an 8-0: *"Allen, Dunkley, Osunkoya x3, null, Brumpton,
  Lloyd"*. An own goal is `{og: true, num: null}` and belongs to nobody, a
  rule `stats.mjs` and `report.mjs` both keep, so this was a third copy of
  one rule with one copy missing - `nameFor(null)` returns "No. null" and the
  surname reduction takes the last word of it. **It is NAMED, not dropped**:
  eight goals and seven names reads as a scorer the club forgot to enter, so
  the entry says "Own goal", which accounts for the scoreline and credits
  nobody. The latent twin in `goalFilmFor` went with it. **The check is of
  the output, not the line**: every generated page, in the TEXT only with
  markup stripped, must print no `null`, `undefined`, `NaN`, `Invalid Date`
  or `[object Object]` - the existing check of the same shape reads
  attributes, which is where the cover bug was and not where this one was.
- **A MARQUEE THAT NEVER MOVED.** `.wordstrip__in` held 2,589px of content in
  a 1,024px strip and had no animation at all, so **three fifths of what the
  band drew could never be seen by anybody**. It was in the suite's own list
  of classes no rule reaches, reported rather than failed because that list
  is mostly layout wrappers - which is the right call and is why the list has
  to actually be read. 46s linear on `transform`, stopped under reduced
  motion; `home.css` paid 52 gzipped bytes for it and got 208 back below.
- **AN INVISIBLE CREST COVERED THE MARK BESIDE IT.** `.pf-hit__tip` is
  `opacity: 0` until hover and was still taking the pointer, and the crest
  inside it is 6 viewBox units against a crowded mark's own hit circle of
  1.1, so **2 of Charlie Dunkley's 18 marks could not be pointed at at all**.
  The radius rule that stops a hit circle swallowing its neighbour was
  written for the circles and the tip was never part of it.
  `pointer-events: none` on the tip; 16 of 18 went to 18 of 18, hit-tested
  with `elementFromPoint` at each mark's own centre in a real browser,
  because that is the only thing that can ask this.
- **THE CONSENT BANNER WAS CONTENT NOTHING COULD JUMP TO**, on all 160 pages.
  It was `role="dialog"` and it is not one: a non-modal strip at the foot of
  the page, focus never moved into it, nothing trapped - so a screen reader
  announces nothing on arrival and the content sits outside every landmark.
  A dialog nobody is sent to is a landmark pretending to be a dialog. As a
  named `region` it is in the landmarks rotor, which is the one way a reader
  who cannot see it can go and find it. Same fault and the same fix as the
  panel's sign-in screen. Costs `sa.js` nothing: both words are six letters.

#### An animation needs something to run, and something to run on

Two halves of one question and the second is the one that bit. A name with no
`@keyframes` silently does nothing, which is the undefined-custom-property
failure in another hat. **A `@keyframes` nothing uses is either waste or an
invisible element**: waste because every visitor to every page downloads
`home.css`, which was 869 bytes from its ceiling while carrying eight dead
ones; invisible because the commonest reveal keyframe is `to{opacity:1}` or
`to{stroke-dashoffset:0}` and an element left in the state such an animation
was meant to resolve is drawn and cannot be seen - which is exactly what the
shot map's marks did for weeks, waiting on a class their element could never
be given.

- **The eight were `bootFade`, `livePulse`, `stagePulse` and five `pm*`.**
  The boot screen fades through an inline `#sa-boot.sa-boot--hide{opacity:0}`
  in its own head style, which is what lets it hold before first paint, so
  the keyframe here could never fire; the rest animated components no shipped
  page carries any more. **The dangerous case was checked for first**: two of
  them are exactly the reveal shape, so the markup was searched before the
  keyframes were cut. 208 gzipped bytes, and the ticker above is paid for.
- **Asked of the shipped sheets**, so a name a minifier rewrote is the name
  actually served, and the shorthand is parsed by **elimination on what a
  custom identifier is** - the first version skipped by pattern and collected
  `*` and `+` out of `calc(var(--n) * .06s)`. The markup is asked too, because
  a page may set an animation in a style block of its own, which is what the
  boot screen does.

## Things that have caused bugs
1. **Inlining the crest.** The traced path is ~26KB; inlining it put 80% of the homepage weight in repeated crest paths and one player page reached 909KB. It ships as one cached `<img>`.
2. **`assets/badge/sue-angels-crest-marks.svg` is an INVERTED mask** — a full-canvas rectangle with the crest subtracted via `evenodd`. Filling it paints the background and voids the crest. Use the raster crest.
3. **An SVG with no intrinsic size renders at 300×150.** Every inline icon carries `.ico`, which sizes it from the current text size.
4. **The badge registry maps to objects** `{ match, src, alt, aspect }`, not strings. Using the record as a `src` yields `[object Object]`.
5. **An opaque background on a stacking-context element paints over a negatively-stacked child.** The hero layers with positive `z-index` instead.
6. **Redefining a colour token on a container does not change inherited text colour** — descendants inherit the already-computed value. Re-declare `color` too.
7. **Hiding content by default in CSS.** Anything revealed by JS must be scoped to `html.js`, or a script failure blanks the page.
8. **Wrong Vercel project** — see Deployment above.
9. **Footer headings.** They are `h2`; as `h3` they created an `h1 → h3` jump on any page whose main content had no `h2`.
10. **A check that runs after the report is not a check.** `run.mjs` printed its failures and called `process.exit(1)` two thirds of the way down the file, because for a long time that was the end of it. Three blocks were later appended **after** that point - the image budgets, the clean-sheet provenance and the entire panel render suite - and every one of them was incapable of failing the build: their failures were pushed to `fails` after the report had printed, and the last line says "All N checks passed" unconditionally. So the newest hundred-odd checks, every one written to catch a bug that had actually shipped, ran and were thrown away. It also hid that the clean-sheet checks had been wrong from the moment they were written (they read `m.data`; a normalised match carries the stored record on `m.detail`). **The report is the last thing in the file now and nothing may be added below it.** Found by breaking a check on purpose and watching the suite congratulate itself.
11. **An HTML comment in a template ships.** 223KB of them did, across 124 pages: the footer's note on every page, and a paragraph per squad card, which was 59KB of `squad.html` alone. Comments in templates are JS comments inside the literal, `${/* ... */''}`, and the build output holds no `<!--` at all. JS and CSS were already minified; HTML never was. Player pages also drop their source indentation (`playerPage` body), because a panel per season repeats it.
12. **A check run on the live snapshot, not only the committed one.** The pre-push hook builds the committed `recovered-live.json`, which is weeks behind the database, so thirty failures that only the synced data could produce passed every push. `npm run sync` first when looking for bugs. Four of them were checks that broke on real data having caught nothing: the league-first check sliced three places when only two leaders were published, the matchday checks needed a fixture in the database (they craft one now), and the squad-number check paired the last figure of one row with the name opening the next (it breaks lines at `li`, `br`, `p`, `div`, `tr` and headings now, with probes both ways). The rest were real: the programme numbered its goals beside the scorer ("6 Elis Brumpton"; the disc holds the minute now), a player with no games in a season showed "0% · 0 of 0" won, the panel counted a build card behind a stored cover as drawn, and the home page's rotating rail mark put "The Reeves, Hanworth" beside an away fixture.

## What is at its ceiling and what is not

Every area of this project has been pushed as far as code can push it. Four are
bounded by something code cannot supply, and saying which is more useful than
claiming they are finished.

- **The record itself.** 17 players have no photograph and the gallery cannot
  supply one (see below); seven matches have no team sheet; two pre-season
  goals are unattributed; one cup tie has no stored shootout result; Mala Vida
  FC has no badge anywhere. Every one of these is a fact somebody has to enter
  in the panel, and every one of them is now **counted on the dashboard** with
  a button to the screen that fixes it. That is the part code can do: turn a
  gap into a job.
- **The machine rows in `page_stats`.** Deleting them needs the sign-in only
  the club has. `migrations/016_page_stats_cleanup.sql` carries the clause
  now, with the evidence for it beside it, and still reports before it
  deletes: the transaction ends in `rollback`, so running it as it stands
  changes nothing and prints what it would have taken. **The date bound is
  the part that matters.** `zone = 'UTC' and seconds_total = views` is also
  true of a real reader on a real one-second bounce, and on a single-view
  bucket the two cannot be told apart; the guard landed on 11 October, so
  everything after that is certainly a reader and `day <= '2026-10-11'`
  removes the whole class of mistake for nothing.
- **Layout, in `npm test` itself.** `src/test/dom.mjs` has no cascade and
  refuses `getComputedStyle` rather than inventing one, which keeps the suite
  runnable anywhere in eight seconds. `npm run visual` is the browser (below),
  and it runs in CI rather than in the suite for that reason.
- **Inline scripts in the CSP.** `script-src` keeps `'unsafe-inline'` because
  the theme is applied by an inline head script before first paint and every
  page carries JSON-LD, which `script-src` also governs. Hashing those would
  mean a distinct header for each of 108 routes.

## Outstanding / known limitations
- **`team_badges` is empty (0 rows), and that is not the same as having no crests.** 25 of 26 opponents resolve a badge through `oppBadge()`, which tries an uploaded row, then `badges-extra.json`, then the recovered registry, then a needle (`woking` finds Woking Vets for "Woking Veterans Sundays"). Only **Mala Vida FC** has none. Counting the table instead of asking the resolver is what made the dashboard report "0 of 26" and invite the club to re-find 25 badges it already had. `fixtures` has **1** row - the BPR friendly of 30 August, written by the panel. This note said 6 and `fixtures-2627.json` said 0, and the truth was neither: the six pre-season friendlies are transcribed in that file from the club's July announcement, and exactly one of them has since been entered in the panel as well. The transcribed rows lose to a real row on the date-and-clubs identity test, so the duplicate never reached the site, which is why nobody noticed.
- **A fixture the club has entered but not dated is still that fixture.** Identity is the day plus the two clubs, so a stored row with an empty date cannot match a transcribed one carrying the date, and the President's Cup tie at Peps All Stars shipped twice in the same band: once dated with a kick-off, once as "date to be confirmed". Neither row simply wins. The stored row is the club's own and the only one carrying what it typed - there, a fourteen-man matchday squad - so it stays and the transcription fills the blanks it left. Dropping the stored row would have thrown the squad away; dropping the transcribed one would have left the fixture undated, which is how it was showing. The duplicate was also moving the home page's band order and byte weights, so breaking the merge turns eleven checks red, not the four written for it.
- **What is still to come is derived once**, in `dataset.mjs` as `d.upcoming` / `d.nextFixture`, against the day the site was generated. Six pages each used to sort `fixtures` and take the first without checking whether the date had passed, so the morning after a match the home page still led with it and the countdown ran backwards. Two of the six filtered on `m.played`, which a fixture row does not carry. Nothing re-derives it now.
- **FOUR FIFTHS OF THE WEBSITE STATS WERE OUR OWN TEST RUNS, AND THE RESIDUE IS STILL IN THE TABLE.** The cause was found and fixed on 11 October (`30-stats.js` leaves before it does anything when `navigator.webdriver` is set or the user agent says HeadlessChrome): `npm run visual` loads every page family in a real browser, and a real browser built from `runtime.json` posts to the PRODUCTION database. What that commit could not do is clean up after itself, because the table cannot be written from a developer machine.
  **Confirmed from the database side on 14 October**, which is worth having because it is independent evidence rather than the same reasoning twice. `page_stats` holds 2,557 buckets and 10,724 views from 3 September, and **8,520 of those views carry three marks at once**: the time zone `UTC`, **exactly one second on every single view** (`seconds_total = views`, so not an average of one but one each), and a device split of **2,859 desktop / 2,836 mobile / 2,825 tablet**. That last figure is the proof. The browser pass renders at 320, 768 and 1280, which is one mobile, one tablet and one desktop view of every page, so the three columns can only come out level - and no audience has ever been within one per cent of a perfect three-way split. **32 paths, which is the browser pass's own "32 page families".** The real reading is **2,204 views**, 2,137 of them `Europe/London`, seconds per view running 16 to 88 rather than 1.
  **The last machine day is 11 October**, the day the guard landed. Nothing has been written since, so the fix is working and this is residue rather than a leak.
  **The delete is the club's to run** and the clause is `zone = 'UTC' and seconds_total = views`, in `migrations/016_page_stats_cleanup.sql`, which reports before it deletes. **What cannot be separated is `page_stats_hourly`, `page_routes` and `page_trails`**: they carry neither a zone nor a dwell, so the hour-of-day heat map and the journey flows stay inflated and no query can tell which rows are which. That is the cost of the privacy design working - those tables hold too little to identify anything, this included.
- **The probe row in `enquiries` is gone.** Checked 14 October: no row matches `__probe_delete_me`, and the four rows there are real. The dashboard tile derives it from the data rather than from this note, so it has already stopped reporting it, which is why this entry is a correction rather than a job.
- **Migrations 013, 014 and 015 are live**, confirmed in `pg_proc` and `cron.job` on 14 October: `purge_old_enquiries`, `purge_page_stats_now` and `forget_supporter` all exist, and both scheduled jobs are active at 03:17 and 03:27 UTC. So the retention the privacy page promises is a thing that actually runs. 015 is still inert for want of `MAILERLITE_WEBHOOK_SECRET` and `SUPPORTERS_FORGET_KEY` on Vercel, which is a different gap from an unrun migration and was being reported as the same one.
- **One cup tie has no stored shootout result** (`r20260412-kew-ccup`, Kew Antigua 2-2). It is shown as penalty-decided with no winner claimed rather than inventing one.
- **Stripe donations** are built and the panel owns the link (Control panel → Donations). The cause page falls back to the link that is live today if the record is empty.
- **16 of 36 players have no photograph, and the gallery cannot currently supply one.** All 624 photo tags are a bare name, which means "somewhere in this frame", and none is marked as the **subject**. Only 5 of the 16 are tagged at all, and every frame is one of two useless kinds: unambiguous but a wide match shot where the player is about forty pixels tall among five team-mates, or close enough to crop but carrying two names with nothing saying which face is which. Cropping one of those is how a player ends up wearing somebody else's face, which has happened here. The machinery is right and the data is not: **Control panel → Photo tagging → mark a subject** promotes that frame to the front of Player photographs → From the gallery, which now sorts by subject, then by fewest other people tagged, and says which it is showing.
- **No photograph of Susan Anne Martin exists in the repo.** The cause page opens on the crest. If the family can clear a photo it belongs there.
- **An appearance is a start, or a substitute the record can prove was on the pitch.** It used to be starts only, and the reasoning was sound while the evidence did not exist. Two things supply it now: the bench carries `on`, and where nobody has ticked it the match record often proves it anyway. **A man who scored played, whatever the sheet says about him.** That gap published as **William Clark, seven goals from two appearances** — he came off the bench for five of them. Ten players moved, every one on evidence. A name on the bench with nothing beside it is still not an appearance, which is the part of the old rule that was right, and the suite's check for it is the negative one. Somebody credited in a match he is on no sheet for gets nothing either: that is a broken record, and three are in the archive.

  **The label had to move with the figure.** `playerProfile` returned `starts: played.length` and `played` stopped meaning starts, so eleven appearances published under the word **Starts**. It returns both now, they differ for ten players, and the squad cards, the stats table and the player pages all say *Appearances*. Three pages carried a note explaining that starts were shown *because* the engine could not count substitutes; that reason is gone and so are the notes. The suite fails any of those pages that prints the word Starts, because with ten players it would now be a false statement rather than a narrow one.
- Videos page links out to YouTube; per-video embedding awaits catalogued rows.
- **The league table is transcribed, and now checked against the results it is made of.** It never needed fetching: the site already holds all ninety division matches because it prints them under "Around the league", and a ten-club double round robin is exactly ninety. `deriveTable()` in `stats.mjs` builds the table from them and `npm run verify` asserts the two agree, so a mistyped figure or a wrong division result stops the build. That is the loud failure the retired `TableSync.jsx` was meant to provide, with no third-party proxy and no hard-coded fallback in the path. **Walkovers are the whole difficulty**: seven of the ninety were awarded, and counting them as scoreless draws moved six rows out of ten and cost the club six points. Where two clubs are level on every figure (Old Freemen's and Shepherd's Tuesday both finished P18 W5 D2 L11, 28-36, 17) the order is the league's to decide, so the check compares club by club and only asserts that the published order makes sense of its own figures. A live 26/27 table still has to be typed in as the season goes, but **the Full-Time ids are recorded now**, in `src/data/league-eight-2627.json`: league `3545957`, season 2026-27 `709965053`, division League Eight `879497042`. The season starts **Sunday 6 September**, at home to Three Little Birds, 11:00.
