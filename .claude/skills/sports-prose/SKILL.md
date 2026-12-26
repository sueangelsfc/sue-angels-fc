---
name: sports-prose
description: Write and revise Sue's Angels FC prose so it reads like a sports desk wrote it, not a machine. Use for EVERY article, match report, interview intro, news post, award write-up, cover line, headline, story card or newsletter paragraph - drafting a new one or revising an existing one. Triggers on "write an article", "match report", "news piece", "write up", "make it sound human", "it reads like AI", "improve the writing", "better wording".
---

# Sports Prose

Make it sound like a person who watches this team wrote it.

**Run `node .claude/skills/sports-prose/scripts/tells.mjs <target>` on every
draft before publishing.** It is not advice, it is a gate: it scores the
mechanical tells and names the line each one is on. A draft that fails it
reads as machine-written to anybody who reads sport, whatever its content.

---

## Why this skill exists, measured

The seven-part 2026 series was published and then measured. 183 sentences:

| Tell | The series | Target |
|---|---|---|
| Sentences opening `The` / `A` / `It` | **36%** | under 20% |
| Vivid football verbs, whole series | **2** | 1 per 120 words |
| Sentences under 10 words | 10% | over 20% |
| `the club` as the thing doing the football | 12 | under 1 per 400 words |
| `, which is` / `, and that is` self-commentary | 9 | under 1 per 400 words |
| Sentences carrying 3+ commas | 11 | under 5% |
| Method talk (`counted from`, `on record`, `derived`) | 3 | **0** |

Every figure in it was right. It still read like a machine, because **being
correct is not a voice.** The faults above are mechanical and every one of
them is fixable without touching a single number.

---

## The seven rules

### 1. A PERSON DOES THE FOOTBALL, NOT "THE CLUB"

`The club` is an abstraction and it cannot strike a ball. It is correct in a
sentence about registration, a league position or a season; it is wrong in a
sentence about an afternoon.

- Robotic: *The club scored twelve without reply at Balham Bteckerz.*
- Human: *Osunkoya took three of them. Balham never got out of their half.*

If a sentence is about something that happened on a pitch, find the man who
did it and make him the subject. The record holds his name: use it.

### 2. THE VERB CARRIES THE SENTENCE

Two vivid verbs in seven articles is the single loudest tell. Football has a
vocabulary and not using it is a choice a reader can hear.

Reach for: *hammered, thrashed, battered, edged, held on, saw off, rattled,
buried, slotted, nodded in, curled, nicked, clung on, dug out, tore into,
punished, survived, cruised, strolled, saw out, shut out, rode their luck.*

- Robotic: *The result was a 6-1 away win at Brockwell Violets.*
- Human: *Ten men, away from home, and they still put six past Brockwell.*

**Do not overdo it.** One vivid verb per paragraph is writing; three is a
tabloid parody. The target is a floor, not a quota.

### 3. SHORT SENTENCES ARE THE PUNCTUATION

A median of 17 words with almost nothing under 8 is a metronome. A reader
hears it even if they cannot name it. Sports writing lands its points in four
or five words and lets the long sentence set them up.

- Robotic: *It was the only afternoon in the first three months of 2026 that
  the club did not win, and it took a side from six divisions higher to
  produce it.*
- Human: *One defeat in three months. It took a team six divisions up to
  manage it.*

### 4. OPEN ON SOMETHING THAT HAPPENED

`The club came into 2026...` is a summary, not an opening. Open on a man, a
scoreline, a ground, a minute, a decision. The summary can be the second
paragraph, where it is useful instead of inert.

### 5. NEVER EXPLAIN THE METHOD

`counted from the record`, `derived`, `on record`, `the archive holds`: these
are notes to a developer and this site has a whole file for them. A reader
wants the fact, not its provenance. The one exception is where the provenance
IS the story - an awarded walkover carrying no goals, a league table that has
not caught up - and then say it in plain words, once.

### 6. JUDGE, DON'T HEDGE

A sports writer says it was a poor afternoon. The understatement rule in
CLAUDE.md is about not inflating with adjectives - it is not an instruction to
have no opinion. *Eighteen from eighteen* needs no adjective. *They were
second best for an hour* is a judgement, and it is the kind of sentence that
makes a piece sound like somebody watched.

### 7. DON'T FRAME IT AS AN ABSENCE

Fourteen `nothing / nobody / never / not one` constructions is a habit. A few
are powerful - *no club has taken a point off them* earns its negative. Most
are the long way round.

- Robotic: *Nobody else in the squad reached half that.*
- Human: *Dunkley was next, on six.*

---

## The revision pass, in order

1. **Run the scanner.** `node .claude/skills/sports-prose/scripts/tells.mjs <target>`
2. **Fix the verbs first.** They change the most for the least risk.
3. **Break the long sentences.** Find every 3+ comma sentence and split it.
4. **Re-subject the abstractions.** Every `the club` in a match sentence
   becomes a man.
5. **Cut the method talk entirely.**
6. **Re-run the scanner**, then read the piece aloud. If you run out of
   breath, it is still too long.

### THE FIGURES MUST SURVIVE THE REWRITE UNCHANGED

A prose pass is exactly when a wrong number gets in, because attention is on
the sentence and not the fact. Every figure, name, date and scoreline in the
rewritten piece is re-checked against the dataset before it ships - the same
way it was checked when it was written. **A beautifully written wrong number
is worse than the clumsy sentence it replaced.**

---

## What does NOT change

These are CLAUDE.md's and they outrank anything here:

- British spelling. "League Ten / League Eight", never "Division".
- **No em dashes.** No emoji.
- **No squad numbers**, and never a bare numeral beside a player's full name.
- Literal characters (`·`, `’`, `–`), never HTML entities.
- **Nothing is typed that can be derived.** Every figure comes from the record.
- **The cause is not decoration.** Susan Anne Martin died of sepsis: say it
  plainly where the piece is about her, and never bolt it onto a football
  piece, a sponsorship line or a recruitment line.
- Understate. A real number instead of an adjective, and say the awkward part
  out loud.

---

## Headlines and cover lines

A story card carries the headline and little else, so the headline is doing
more work than any sentence in the piece.

- **Say what happened, not what the piece is about.** *Champions with four
  matches to spare* beats *A look back at the title race*.
- **A number in a headline is worth ten adjectives**, but only one number.
- **No colons where a full stop would do.** Two of the seven parts opened
  with a colon construction, which is a magazine tic and reads as a template
  when it happens twice.
- Sentence case. No trailing dots. Under about 60 characters, because the
  story card sets it at 104px and three lines is the ceiling.
