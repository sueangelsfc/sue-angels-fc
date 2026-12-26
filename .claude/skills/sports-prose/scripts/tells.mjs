/* THE SPORTS-PROSE SCANNER.

   Scores a draft on the seven mechanical tells and names the line each one
   is on. It cannot tell you whether a piece is good; it can tell you that it
   is machine-shaped, which is a different and much easier question, and the
   one that was failing.

   The thresholds are HOUSE STYLE, chosen and reasoned, not measured off a
   corpus of real journalism - saying otherwise would be inventing a
   benchmark. They were set by measuring the seven-part 2026 series, which
   read as machine-written to the club, and asking what would have had to be
   different. They are a floor to clear, not a target to hit exactly: a piece
   that games every number and says nothing is still a bad piece.

   Usage:
     node .claude/skills/sports-prose/scripts/tells.mjs <article-key|slug>
     node .claude/skills/sports-prose/scripts/tells.mjs --file draft.txt
     cat draft.txt | node .claude/skills/sports-prose/scripts/tells.mjs -   */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const arg = process.argv[2];
if (!arg) {
  console.error('usage: tells.mjs <article-key|slug> | --file <path> | -');
  process.exit(2);
}

/* ---- getting the text ---------------------------------------------------- */
function readTarget() {
  if (arg === '-') return fs.readFileSync(0, 'utf8');
  if (arg === '--file') return fs.readFileSync(process.argv[3], 'utf8');
  if (fs.existsSync(arg)) return fs.readFileSync(arg, 'utf8');
  for (const f of ['src/data/articles-extra.json', 'src/data/article-additions.json']) {
    const p = path.join(ROOT, f);
    if (!fs.existsSync(p)) continue;
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    for (const a of j.articles || []) {
      const dd = a.data || a;
      if (a.key === arg || dd.id === arg || dd.slug === arg
        || String(dd.title || '').toLowerCase().includes(String(arg).toLowerCase())) {
        return `${dd.title}\n\n${dd.lede || dd.body || ''}`;
      }
    }
  }
  console.error(`nothing found for "${arg}"`);
  process.exit(2);
}

const raw = readTarget();
const title = raw.split('\n')[0].trim();

/* PROSE ONLY. A table is data, a heading is a signpost, a figure strip and a
   chart marker are pictures. Scoring them would measure the furniture: the
   13 scorelines in a results table would read as 13 tiny sentences and drag
   every average towards "varied" while the prose stayed a metronome. */
const lines = raw.split('\n');
const prose = [];
lines.forEach((l, i) => {
  const t = l.trim();
  if (!t) return;
  if (/^(#{1,6}\s|=\s|~~\[|!!?\[|\||>\s|\?\?\s)/.test(t)) return;
  if (/\t/.test(t)) return;
  if (/^\[[^\]]+\]\([^)]+\)\s*$/.test(t)) return;       // a bare link line
  if (/^The story of .{1,40}, part \w+ of \w+\.$/i.test(t)) return;
  prose.push({ n: i + 1, t: t.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*/g, '') });
});

const body = prose.map((p) => p.t).join(' ');
const words = body.split(/\s+/).filter(Boolean).length;
const sents = body.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 3);
const wc = (s) => s.split(/\s+/).filter(Boolean).length;

/* ---- the vocabulary ------------------------------------------------------ */
const VIVID = new RegExp('\\b(' + [
  'hammer', 'thrash', 'batter', 'maul', 'edge', 'squeez', 'snatch', 'rattl', 'slot',
  'buri|bury|buried', 'head(ed|er)', 'curl', 'nick', 'cling|clung', 'dig|dug',
  'charg', 'tore|tear', 'rip', 'burst', 'driv|drove', 'pounc', 'punish', 'surviv',
  'cruis', 'stroll', 'rout', 'outclass', 'overwhelm', 'overrun|overran', 'see off|saw off|seen off',
  'see out|saw out|seen out', 'shut out', 'held on|hold on', 'held off',
  'knock(ed)? out', 'stun', 'upset', 'grind|ground out', 'scrap', 'fought|fight',
  'swept|sweep', 'fire|fired', 'blast', 'smash', 'stroke|stroked', 'tuck|tucked',
  'poke|poked', 'lash', 'prod|prodded', 'chip|chipped', 'lob', 'volley', 'tap|tapped in',
].join('|') + ')\\w*\\b', 'gi');

const TELLS = [
  { id: 'method', label: 'method talk (belongs in CLAUDE.md, not in a piece)', max: 0,
    re: /\b(counted from|derived from|derived\b|on record\b|the record (holds|says|shows)|the archive (holds|says)|transcrib\w+|from the dataset)/gi },
  { id: 'selfcomment', label: 'self-commentary clause (", which is" / ", and that is")', per: 400,
    re: /,\s*(which|and that) (is|was|are|were)\b/gi },
  { id: 'club', label: '"the club" doing something a player did', per: 400,
    re: /\bthe club\s+(?:had\s+|has\s+|have\s+)?(?:scored|won|lost|drew|beat|played|conceded|hammered|put|took|came|went|travelled|faced|met)\b/gi },
  { id: 'entity', label: 'HTML entity (use the literal character)', max: 0, re: /&[a-z]+;|&#\d+;/gi },
  { id: 'emdash', label: 'em dash (banned in CLAUDE.md)', max: 0, re: /\u2014/g },
];

/* ---- scoring ------------------------------------------------------------- */
const openers = sents.filter((s) => /^(The|A|An|It|This|There)\b/.test(s)).length;
const shortish = sents.filter((s) => wc(s) < 10).length;
const commaHeavy = sents.filter((s) => (s.match(/,/g) || []).length >= 3);
const vivid = (body.match(VIVID) || []).length;
const lens = sents.map(wc).sort((a, b) => a - b);
const median = lens.length ? lens[Math.floor(lens.length / 2)] : 0;

const pct = (n) => (sents.length ? (n / sents.length) * 100 : 0);
const rate = (n, per) => (words ? (n / words) * per : 0);

const rows = [];
const fails = [];
const add = (label, got, want, ok, detail) => {
  rows.push({ label, got, want, ok });
  if (!ok) fails.push(detail || label);
};

add('sentences opening The/A/It/This/There', `${pct(openers).toFixed(0)}%`, 'under 20%',
  pct(openers) < 20, `${openers} of ${sents.length} sentences open with an article or "It"`);
add('vivid football verbs', `${vivid} in ${words} words`, '1 per 120 words',
  rate(vivid, 120) >= 1, `only ${vivid} vivid verbs in ${words} words`);
add('sentences under 10 words', `${pct(shortish).toFixed(0)}%`, 'over 20%',
  pct(shortish) > 20, `only ${shortish} of ${sents.length} sentences are short`);
add('sentences with 3+ commas', `${pct(commaHeavy.length).toFixed(0)}%`, 'under 5%',
  pct(commaHeavy.length) < 5, `${commaHeavy.length} comma-heavy sentences`);
add('median sentence length', `${median} words`, '12 to 18',
  median >= 12 && median <= 18);

const hits = {};
for (const t of TELLS) {
  const found = [];
  for (const p of prose) {
    for (const m of p.t.matchAll(t.re)) found.push({ n: p.n, m: m[0], line: p.t });
  }
  hits[t.id] = found;
  const limit = t.max != null ? t.max : Math.max(1, Math.round((words / t.per) || 0));
  add(t.label, String(found.length), t.max != null ? `${t.max}` : `under ${limit + 1}`,
    found.length <= limit, `${found.length} x ${t.label}`);
}

/* ---- the report ---------------------------------------------------------- */
const W = Math.max(...rows.map((r) => r.label.length));
console.log(`\n  ${title}`);
console.log(`  ${words} words, ${sents.length} sentences of prose\n`);
for (const r of rows) {
  console.log(`  ${r.ok ? 'ok  ' : 'FAIL'}  ${r.label.padEnd(W)}  ${String(r.got).padStart(14)}   want ${r.want}`);
}

const show = (id, head) => {
  if (!hits[id] || !hits[id].length) return;
  console.log(`\n  ${head}`);
  for (const h of hits[id].slice(0, 8)) {
    console.log(`    line ${String(h.n).padStart(4)}  ...${h.line.slice(Math.max(0, h.line.indexOf(h.m) - 34), h.line.indexOf(h.m) + h.m.length + 34).trim()}...`);
  }
  if (hits[id].length > 8) console.log(`    and ${hits[id].length - 8} more`);
};
show('method', 'Method talk. A reader wants the fact, not where it came from:');
show('selfcomment', 'Self-commentary. Say the thing, then stop:');
show('club', '"The club" did this. Name the man who did:');
show('entity', 'HTML entities. Use the literal character:');
show('emdash', 'Em dashes:');

if (commaHeavy.length) {
  console.log('\n  Longest sentences. Each of these is two or three sentences:');
  for (const s of commaHeavy.slice().sort((a, b) => wc(b) - wc(a)).slice(0, 4)) {
    console.log(`    ${wc(s)}w  ${s.slice(0, 118)}${s.length > 118 ? '...' : ''}`);
  }
}

console.log('');
if (fails.length) {
  console.log(`  ${fails.length} FAILING: ${fails.join(' | ')}`);
  console.log('  Fix order: verbs, then split the long ones, then re-subject "the club", then cut method talk.\n');
  process.exit(1);
}
console.log('  Reads like a person wrote it. Now read it aloud.\n');
