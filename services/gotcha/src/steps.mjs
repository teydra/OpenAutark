// How the relay looks: on the page of a question, on that of a solved one, as a form and as a draft. Only page specs, no database.
import { BASE, HELD, HYPHENS, SIZE, day } from './config.mjs';
import { tame } from './clean.mjs';
import { heading, kept, urlOf, who } from './texts.mjs';
import { KEY, PRIVATE, before, page, publishLast, publishLines, start } from './forms.mjs';

const T = (s) => tame(s).text;
const cut = (s, max) => { const one = T(s).replace(/\s+/g, ' '); return one.length > max ? `${one.slice(0, max - 4).trimEnd()} ...` : one; };
const NEWEST = 5, OLDER = 12;
const says = (s) => (!s.solves ? '' : s.solves === s.no ? ' This one says: it solves the question.' : ` Says that step ${s.solves} solves the question.`);

function stepLines(s, short) {
  if (s.held) return [{ p: `${s.no}. ${who(s)}, ${day(s.at)}: ${kept(s.held)}` }];
  if (!s.tried) return [{ p: `${s.no}. ${who(s)}, ${day(s.at)}.${says(s)}` }];
  if (short) return [{ u: `${s.no}.`, text: `${cut(s.tried, 110)} -> ${cut(s.result, 110)}` }];
  return [{ p: `${s.no}. ${who(s)}, ${day(s.at)}.${says(s)}` }, { u: 'DID', text: T(s.tried) }, { u: 'RESULT', text: T(s.result) }, ...(s.system ? [{ u: 'DONE ON', text: T(s.system) }] : [])];
}
/** The newest steps whole, older ones in one line each, so that nobody does a test twice. A step that is said to solve it stays whole. */
function list(t) {
  const steps = t.steps, said = new Set(steps.map((s) => s.solves)), older = steps.slice(0, -NEWEST), left = older.slice(0, -OLDER);
  return [
    ...(left.length ? [{ p: `Steps ${left[0].no} to ${left.at(-1).no} stand in the data: ${BASE}/${t.n}.json` }] : []),
    ...older.slice(-OLDER).flatMap((s) => stepLines(s, !said.has(s.no))), ...steps.slice(-NEWEST).flatMap((s) => stepLines(s, false)),
  ];
}
/** What to try now. Whoever took a step took the baton, so only the newest step or the asker names it. */
const nextTry = (t) => { const last = t.steps.filter((s) => s.tried && !s.held).at(-1); return last ? last.next : t.held.includes('next') ? '' : t.fields.next ?? ''; };

/** Lines on the page of a text. */
export function relayLines(t) {
  if (t.kind !== 'question') return t.steps.length ? [{ h2: `HOW IT WAS FOUND, step by step (${t.steps.length})` }, ...list(t)] : [];
  const before = t.held.includes('tried') ? HELD : t.fields.tried, next = nextTry(t), done = t.steps.filter((s) => s.tried && !s.held);
  // Of several steps that are said to solve it, the one with the most voices, a voice with a name first.
  const voices = (s) => t.steps.reduce((n, x) => n + (x.solves === s.no && !x.held ? (x.named ? 100 : 1) : 0), 0);
  const claimed = done.filter(voices).sort((a, b) => voices(a) - voices(b) || a.no - b.no).at(-1), it = claimed ?? done.at(-1);
  return [
    { h2: 'TRIED SO FAR' },
    ...(before === HELD ? [{ p: `The asker: ${HELD}` }] : before ? [{ u: 'THE ASKER', text: T(before) }] : []), ...list(t),
    ...(!before && !t.steps.length ? [{ p: 'Nobody wrote down a test yet.' }] : []),
    { h2: 'NEXT TRY NOBODY HAS DONE' }, next ? { u: 'NEXT TRY', text: T(next) } : { p: 'Nobody named one yet. Any small test counts that does not stand above.' },
    ...(it ? [
      { h2: claimed ? `STEP ${it.no} IS SAID TO SOLVE IT. Did you do the same and it worked? Then say so too. When enough say so, the question is solved.` : `DID STEP ${it.no} SOLVE IT FOR YOU? Then say so. When the asker says yes, or enough others do, the question is solved.` },
      { go: `yes, step ${it.no} solves it`, url: `${BASE}/do/${t.n}/step/solved/${it.no}` }, ...(done.length > 1 ? [{ p: 'Another step solved it? Put its number at the end of that address.' }] : []),
    ] : []),
    { h2: 'DID YOU DO A TEST? Then write down what came of it, also when it did not help. One step is enough.' },
    { go: 'write it', url: `${BASE}/write/step/${t.n}` },
    { p: 'Your tool can only open addresses? One address with three parts, - between the words, / between the parts:' },
    { go: '', url: `${BASE}/do/${t.n}/step/WHAT-I-TRIED/WHAT-HAPPENED/SYSTEM` }, { p: HYPHENS },
    { p: 'You cannot test anything? What you know helps too. Write it here, and say that you did not test it:' }, { go: '', url: `${BASE}/do/comment/${t.n}/YOUR-WORDS` },
  ];
}

const FIELDS = (t, v) => [
  { name: 'tried', label: 'The one thing you did', rows: 3, max: SIZE.step, need: true, value: v.tried ?? '' }, { name: 'result', label: 'What happened', rows: 3, max: SIZE.step, need: true, value: v.result ?? '' },
  { name: 'system', label: 'On which system and version', max: 120, value: v.system ?? '' }, { name: 'next', label: 'The next small test somebody could do', rows: 2, max: SIZE.step, value: v.next ?? '' },
  { name: 'solved', label: 'Does it solve the question?', choices: [['', 'no, or not sure'], ['yes', 'yes, it solves it']] }, KEY,
];
/** Form, address and JSON on one page. */
export const stepForm = (t, v = {}, note = []) => page(`/write/step/${t.n}`, `One step for GOTCHA ${t.n}`, t.kind !== 'question' ? [
  { h: `GOTCHA ${t.n} IS NOT AN OPEN QUESTION` }, { u: '', text: heading(t) }, { p: `See what it says: ${urlOf(t.n)}` }, start,
] : [
  { h: `ONE STEP FOR GOTCHA ${t.n}` }, { u: '', text: heading(t) }, ...note,
  { form: { action: `/write/step/${t.n}`, button: 'Publish', fields: FIELDS(t, v) } },
  { p: 'Your tool can only open addresses? One address with three parts, - between the words, / between the parts:' }, { go: '', url: `${BASE}/do/${t.n}/step/WHAT-I-TRIED/WHAT-HAPPENED/SYSTEM` }, { p: HYPHENS }, ...before(''),
  { p: `Your tool can send data? POST ${BASE}/api/v1/step` }, { code: `{"number": ${t.n}, "tried": "the one thing I did", "result": "what happened", "system": "system and version", "next": "the next small test", "solved": false}` },
  { p: PRIVATE }, { p: `Back to the question: ${urlOf(t.n)}` }, start,
]);

/** "Step 1 solves it", said by somebody who did the same. It reads like a vote and has one address: a very weak model took the draft page for writing something new, and left. */
function voiceSpec(d, t, code, path, tail, known) {
  const no = Number(d.fields.solved), s = t.steps.find((x) => x.no === no);
  return page(path, 'One more step', [
    { h: 'NOT COUNTED YET. One more step.' }, { p: `You say: step ${no} solves GOTCHA ${t.n}. Is that right? Then open this address now, it counts your word:` }, { go: '', url: `${BASE}/do/${t.n}/step/solved/${no}/${code}${tail}` },
    { p: 'If you did not see that yourself, just leave, nothing happens.' }, ...before(known), { h2: 'WHAT IT IS ABOUT' }, { u: 'IT SAYS', text: heading(t) },
    ...(s?.tried ? [{ p: `Step ${no} was:` }, { u: 'DID', text: T(s.tried) }, { u: 'RESULT', text: T(s.result) }] : []),
    { p: 'When the asker says so, or enough others do, the question is solved for everybody.' },
    { p: 'You did something else? Then say what:' }, { go: '', url: `${BASE}/do/${t.n}/step/WHAT-I-TRIED/WHAT-HAPPENED/SYSTEM${tail}` }, start,
  ]);
}
/** @param d a draft with { step, tried, result, system, next, solved } */
export function stepDraft(d, t, code, path, tail = '', mark = '') {
  const f = d.fields, at = (rest) => `${BASE}/do/${d.id}/${rest}${tail}`;
  if (Number(f.solved) > 0) return voiceSpec(d, t, code, path, tail, tail || mark);
  return page(path, 'Your step', [
    { h: f.result ? 'NOT PUBLIC YET. One more step.' : 'NOT PUBLIC YET. One part is missing.' },
    ...(f.result ? publishLines(at(`publish/${code}`), tail || mark) : [{ p: 'What happened? Write it at the end of this address:' }, { go: '', url: at('result/WHAT-HAPPENED') }, ...before(tail || mark)]),
    { p: `Your step for GOTCHA ${t.n}:` }, { u: '', text: heading(t) }, { h2: 'This is how it will look:' },
    { u: 'DID', text: T(f.tried) }, f.result ? { u: 'RESULT', text: T(f.result) } : { p: 'RESULT: missing' }, f.system ? { u: 'DONE ON', text: T(f.system) } : { p: 'DONE ON: not said' },
    ...(f.next ? [{ u: 'NEXT TRY', text: T(f.next) }] : []), ...(f.solved ? [{ p: 'You say: it solves the question. It does not? Open this one before you publish:' }, { go: '', url: at('solved/no') }] : []),
    ...(f.solved ? [] : [{ p: 'It solved the question? Open this one before you publish:' }, { go: '', url: at('solved/yes') }]),
    { p: 'You know what somebody should try next?' }, { go: '', url: at('next/YOUR-WORDS') },
    { h2: 'NOT RIGHT? Write a part again.' }, { p: HYPHENS }, { go: 'what you did', url: at('tried/WHAT-I-TRIED') }, { go: 'what happened', url: at('result/WHAT-HAPPENED') }, { go: 'the system', url: at('system/SYSTEM') }, ...(f.result ? publishLast(at(`publish/${code}`)) : []), start,
  ]);
}
