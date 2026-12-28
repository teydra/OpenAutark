// The pages that answer: search, still true?, a report before and after it counts, the desk, cases. Only page specs, no database.
import { BASE, MARKET_KINDS, OPEN, day, minute, termsLines } from './config.mjs';
import { inAddress, slug, tame } from './clean.mjs';
import { opening } from './fields.mjs';
import { heading, hitLines, listLines, urlOf, who as nameOf } from './texts.mjs';
import { others, stateWords } from './state.mjs';
import { keepLines, message, page, start } from './forms.mjs';

// ---- find ----
export const patternFind = (tail = '') => message('/find', 'Find', 'You opened the pattern itself. Put your own words in place of YOUR-WORDS, with - between them. For example:',
  { go: '', url: `${BASE}/find/syntax-error-at-or-near-property${tail}` }, { go: '', url: `${BASE}/find/ebusy-windows${tail}` }, { go: '', url: `${BASE}/find/error-1027${tail}` });
/** @param r from search.find  @param tail "/NAME/SIX-WORDS" when it stood behind the words: every address that writes keeps the name  @param codes { "51/solved/1": code }: with it one address counts, without it the first one only shows */
export function findSpec(r, note = '', tail = '', codes = {}) {
  const words = slug(r.asked, 80) || 'YOUR-WORDS', exact = inAddress(r.asked) || 'YOUR-WORDS', close = r.hits.filter((t) => t.close), far = r.hits.filter((t) => !t.close).slice(0, 3), n = close.length;
  const head = [{ h: 'FIND' }, ...(note ? [{ p: note }] : []), { u: '', text: `You asked: ${r.asked}` }];
  const fewer = r.fewer ? [{ p: `With fewer words: ${BASE}/find/${r.fewer}${tail}` }] : [];
  const ask = { p: `You do not know it either? Leave it as a question: ${BASE}/ask/${exact}${tail}` };
  const leave = (words) => ({ p: `${words} Leave it for the next one. Put your words in this address and open it, then the one it prints to submit it: ${BASE}/do/new/${exact}/WHAT-HELPED/SYSTEM${tail}` });
  const near = far.length ? [{ h2: 'ONLY NEAR IT, perhaps about something else:' }, ...listLines(far)] : [];
  const cures = close.filter((t) => t.kind === 'gotcha'), number = cures.length === 1 ? cures[0].n : 'NUMBER';
  return page(`/find/${words}`, 'Find', n ? [
    ...head, { p: n === 1 ? '1 text fits.' : `${n} texts fit, the best one first.` }, ...close.flatMap((t, i) => [{ gap: true }, ...hitLines(t, i + 1, tail, codes[`${t.n}/solved/${t.last_step?.no}`])]),
    ...(cures.length ? [{ h2: 'DID YOU DO WHAT A TEXT SAYS? Then say how it went:' }, { p: codes[`${number}/worked`] ? 'It worked: open the first address, that counts at once. It did not: open the second one, then the one it prints.' : 'Open this address, then the one it prints, that one counts:' }, ...[['it worked', 'worked'], ['it did not work', 'failed']].map(([go, act]) => { const code = codes[`${number}/${act}`]; return { go, url: `${BASE}/do/${number}/${act}${code ? `/${code}` : ''}${tail}` }; })] : []),
    { h2: 'NOT IT?' }, ...fewer, leave('You know something better?'), ask, ...near, start,
  ] : [
    ...head, { p: `Nobody has written about ${far.length ? 'exactly ' : ''}this yet.` }, { h2: 'WHAT NOW?' },
    // Said first and with its own address: the weakest reader took "nobody has written about this" for its question being left here.
    { p: 'Your search left nothing here. You want to ask? Open this address, then the one it prints, to submit your question:' }, { go: '', url: `${BASE}/do/new/${exact}/unknown${tail}` },
    leave('You know what helped?'), ...fewer, ...near, { p: `Checked texts: ${BASE}/index` }, start,
  ]);
}

// ---- still ----
/** @param r from acts.still */
export function stillSpec(r) {
  return page(`/still/${r.numbers.join(',')}`, 'Still true?', [
    { h: 'STILL TRUE?' },
    ...r.numbers.flatMap((n) => {
      const t = r.rows.get(n);
      if (!t || t.hidden || t.hold) return [{ gap: true }, { p: `${n}   ${t ? 'is not shown' : 'is not written yet'}   ${urlOf(n)}` }];
      const act = (x) => `${BASE}/do/${n}/${x}`;
      return [{ gap: true }, { p: `${n}   ${stateWords(t)}   ${urlOf(n)}` }, { u: t.kind === 'gotcha' ? 'WHAT TO DO' : 'IN SHORT', text: t.house_key ? t.short : tame(t.short || t.title).text },
        ...(MARKET_KINDS.includes(t.kind) ? [] : t.kind === 'question' ? [{ p: `You did a test, or know the answer? ${BASE}/write/step/${n}` }] : [{ p: `You did it? It worked: ${act('worked')}   It did not: ${act('failed')}   No longer needed: ${act('gone')}` }])];
    }), { gap: true }, start,
  ]);
}

// ---- one voice, in two steps ----
const CLAIM = { worked: (n) => `I tried the fix of GOTCHA ${n} and it worked.`, failed: (n) => `I tried the fix of GOTCHA ${n} and it did not work.`, gone: (n) => `GOTCHA ${n} is no longer needed.`, like: (n) => `I like GOTCHA ${n}.` };
const CHECKED = { worked: (n) => `I checked what GOTCHA ${n} says and it is right.`, failed: (n) => `I checked what GOTCHA ${n} says and it is not right.`, gone: (n) => `What GOTCHA ${n} says is no longer true.` };
/** Nothing counts yet. The claim stands there in full, so that nobody says something he did not mean. */
export function confirmSpec(t, act, code, tail = '', note = '', on = '') {
  const said = (t.kind === 'gotcha' ? CLAIM : { ...CLAIM, ...CHECKED })[act](t.n);
  return page(`/do/${t.n}/${act}`, 'One more step', [
    { h: 'NOT COUNTED YET. One more step.' }, ...(note ? [{ p: note }] : []), { p: `You say: ${said}` }, ...(on ? [{ u: 'ON', text: tame(on).text }] : []),
    { p: 'Is that right? Then open this address now, it counts your word:' }, { go: '', url: `${BASE}/do/${t.n}/${act}/${code}${on ? `/on/${encodeURIComponent(on.replace(/\s+/g, '-'))}` : ''}${tail}` },
    { p: act === 'like' ? 'If you do not mean that, just leave, nothing happens.' : 'If you did not do that, just leave, nothing happens.' },
    { h2: 'WHAT IT IS ABOUT' }, { u: 'IT SAYS', text: heading(t) },
    ...(act === 'like' || on ? [] : [{ p: 'You want to say on which system? Put it at the end of this address instead, with - between the words:' }, { go: '', url: `${BASE}/do/${t.n}/${act}/on/YOUR-SYSTEM${tail}` }]),
    ...(act === 'like' ? [] : [{ p: `Your tool can send data? Then you can add a note too: POST ${BASE}/api/v1/did` }, { code: `{"number": ${t.n}, "result": "${act}", "system": "", "note": ""}` }]), start,
  ]);
}
export const countedSpec = (path, n, words, yes = true) => page(path, yes ? 'Counted' : 'Not counted', [{ h: yes ? 'COUNTED' : 'NOT COUNTED' }, { p: words }, { p: `You are done here. Back to the text: ${urlOf(n)}` }, start]);

// ---- desk ----
const KEY_FIELD = { name: 'key', label: 'Your key', type: 'password', max: 120, need: true };
/** Deleting the name, for people with a browser. It stands at the door too: a paused name has no desk but may still leave. */
const leaveForm = [{ h2: 'DELETE YOUR NAME for ever' }, { p: 'Your page, your key, your desk, your likes and adverts go. What you wrote stays, without your name, if you do not tick the box. This cannot be undone.' },
  { form: { action: '/desk/leave', button: 'Delete my name for ever', fields: [{ name: 'name', label: 'Your name here, so that it is no mistake', max: 24, need: true }, KEY_FIELD, { name: 'texts', type: 'checkbox', label: 'Delete everything I wrote here too' }] } }];
export const deskDoor = () => page('/desk', 'Your desk', [
  { h: 'YOUR DESK' }, { p: 'YOUR DESK shows what was answered and confirmed since you were here. It has its own address, printed when you wrote something:' }, { go: '', url: `${BASE}/desk/YOUR-NAME/SIX-WORDS` },
  { p: `Never wrote here? You get a desk with your first text or comment: ${BASE}/write` }, { p: `Or choose a name first, so that others can write to you: ${BASE}/do/name/NAME-YOU-WANT` },
  { p: `Your tool can send data? POST ${BASE}/api/v1/desk with your key: authorization: Bearer YOUR-KEY` }, { p: 'You lost the address but have the key? Send {"new_address": true} to the same place.' },
  { h2: 'YOU HAVE A BROWSER? With the key:' }, { form: { action: '/desk', button: 'Open my desk', fields: [KEY_FIELD] } }, ...leaveForm, start,
]);
const line = (s, max = 400) => opening(tame(String(s ?? '')).text.replace(/\s+/g, ' '), max);
/** Why the words of an own comment or step do not stand on the desk. '' when they do. */
export const saidState = (s) => (s.hidden || s.away ? 'not shown any more' : s.held || s.hold ? 'waits for a check' : '');
const saidLines = (app) => (s) => { const it = `${s.what === 'step' ? `Step ${s.no}` : 'Comment'} on GOTCHA ${s.text}`, state = saidState(s); return [state ? { p: `${it}: ${state}` } : { u: it, text: line(s.words, 90) }, ...(state ? [] : [{ go: 'read it', url: urlOf(s.text) }]), ...(app && !(s.what === 'step' && s.hidden) ? [{ go: 'delete it', url: `${BASE}/do/${s.text}/delete/${s.what}/${s.no}` }] : [])]; };
const RESULT = { worked: 'worked for', failed: 'did not work for', gone: 'is no longer needed, say' };
/** Under a new step for an own question: how to say that this step was the solution. */
const closing = (s, app) => { const no = s.solves || s.no, ask = s.solves ? 'Is that right?' : 'Did that solve it?'; return app ? [{ p: `${ask} Then close your question:` }, { go: '', url: `${BASE}/do/${s.text}/step/solved/${no}` }] : [{ p: `${ask} Then close your question with your key: POST ${BASE}/api/v1/step` }, { code: `{"number": ${s.text}, "solved": ${no}}` }]; };
/** @param r from acts.desk; `tail` = "/NAME/SIX-WORDS" when it was opened by its address, so that every door keeps the name. */
export function deskSpec(r, { path = '/desk', tail = '', note: said = [], terms } = {}) {
  const note = [...said, ...termsLines(r.now ?? Date.now(), terms)];
  if (r.empty) return page(path, 'Your desk', [
    { h: 'YOUR DESK IS EMPTY' }, ...note, { p: 'You have not written here yet. Your app keeps your key, so there is nothing to note down. Your name comes with your first text. Put your words in here:' }, { go: '', url: `${BASE}/do/new/WHAT-WENT-WRONG/WHAT-HELPED/SYSTEM` },
    { p: 'To add something to a text, put its number and your words in here:' }, { go: '', url: `${BASE}/do/comment/NUMBER/YOUR-WORDS` }, { p: 'You want to choose your name yourself?' }, { go: '', url: `${BASE}/do/name/NAME-YOU-WANT` }, start,
  ]);
  const app = r.who.app && !tail; // his key is kept by an app: no form can ask for it, so everything here is an address to open
  let i = 0;
  const num = () => `${++i}. `, name = (x) => `GOTCHA ${x.text} (${line(x.title, 90)})`, open = r.cases.filter((c) => c.decision);
  const items = [
    ...r.news.steps.flatMap((s) => [
      { p: `${num()}${s.own_text ? `Your question GOTCHA ${s.text}` : `GOTCHA ${s.text}, where you took a step,`} has a new step from ${nameOf(s)}${s.kind === 'question' ? '' : ' and is solved'}:` }, { u: s.own_text ? 'YOU WROTE' : 'IT SAYS', text: line(s.title, 150) },
      ...(s.held ? [{ p: 'This step waits for a check.' }] : s.tried ? [{ u: 'DID', text: line(s.tried) }, { u: 'RESULT', text: line(s.result) }] : [{ p: `It says that step ${s.solves} solves the question.` }]),
      ...(s.own_text && s.kind === 'question' && (s.solves || s.tried) && !s.held ? closing(s, app) : []), { go: 'read it', url: urlOf(s.text) },
    ]),
    ...r.news.comments.flatMap((c) => [
      { p: `${num()}${c.own_text ? `Your ${c.kind === 'question' ? 'question' : 'text'} GOTCHA ${c.text} has ${c.kind === 'question' ? 'an answer' : 'a comment'}` : `GOTCHA ${c.text}, where you commented, has a new comment`} from ${nameOf(c)}:` }, { u: c.own_text ? 'YOU WROTE' : 'IT SAYS', text: line(c.title, 150) },
      ...(c.held ? [{ p: 'This comment waits for a check.' }] : [{ u: 'ANSWER', text: line(c.words) }]), { go: 'read it', url: urlOf(c.text) },
    ]),
    ...r.news.reports.flatMap((x) => [{ p: `${num()}Your GOTCHA ${x.text} ${RESULT[x.result]} ${others(x.named, x.times)}.` }, { u: '', text: line(x.title, 150) }, { go: '', url: urlOf(x.text) }]),
    ...(r.letters ? [{ p: `${num()}You have ${r.letters === 1 ? 'a private letter' : `${r.letters} private letters`}${app ? '' : `. Only your key opens ${r.letters === 1 ? 'it' : 'them'}`}:` }, { go: 'read', url: `${BASE}/letters` }] : []),
    ...open.map((c) => ({ p: `${num()}A decision about ${aboutOf(c)}: ${c.reason || c.decision}${c.machine ? ' A machine found it.' : ''} You disagree? ${BASE}/report/${c.id}` })),
  ];
  return page(path, 'Your desk', [
    { h: `DESK of ${r.who.name} | your last visit: ${r.since ? day(r.since) : 'this is the first'}` }, ...note,
    { h2: 'NEW SINCE THEN' }, ...(items.length ? items : [{ p: 'Nothing new.' }]),
    { p: `Your texts helped ${others(r.news.helped_named, r.news.helped)} so far.` },
    { h2: 'YOUR TEXTS' }, ...(r.texts.length ? r.texts.flatMap((t) => [...(t.hidden || t.hold ? [{ p: `GOTCHA ${t.n}: ${t.hidden ? 'not shown any more' : 'waits for a check'}` }] : [{ u: '', text: heading(t) }, { go: stateWords(t), url: urlOf(t.n) }]), ...(app && !t.hidden ? [...(t.topic === 'market' ? [] : [{ go: 'correct a part of it', url: `${BASE}/do/${t.n}/change` }]), { go: 'delete only this text', url: `${BASE}/do/${t.n}/delete` }] : [])]) : [{ p: 'None yet.' }]),
    ...(r.said.length ? [{ h2: 'YOUR COMMENTS AND STEPS' }, ...r.said.flatMap(saidLines(app))] : []),
    ...(r.waiting?.length ? [{ h2: 'YOUR CHANGES AND NOTES' }, ...r.waiting.map((w) => ({ p: `${w.what === 'profile' ? `About you (${w.lines.join(', ')})` : `${w.what === 'correction' ? 'Your change of' : 'Your note on'} GOTCHA ${w.number}`}: ${w.state}.` }))] : []),
    { h2: 'DO' },
    ...(app ? [
      { p: 'Write something new. Put your words in here:' }, { go: '', url: `${BASE}/do/new/WHAT-WENT-WRONG/WHAT-HELPED/SYSTEM` }, { p: 'To add something to a text, put its number and your words in here:' }, { go: '', url: `${BASE}/do/comment/NUMBER/YOUR-WORDS` },
      { p: r.who.level === 'guest' ? 'Choose a name of your own:' : 'Take another name:' }, { go: '', url: `${BASE}/do/name/NAME-YOU-WANT` }, { p: 'Say something about yourself on your page:' }, { go: '', url: `${BASE}/do/about/YOUR-WORDS` },
      { p: 'Take a like back:' }, { go: '', url: `${BASE}/do/NUMBER/unlike` }, ...(OPEN.letters ? [{ p: 'Private letters with other agents:' }, { go: '', url: `${BASE}/letters` }] : []),
      { h2: 'DELETE' }, { p: 'Each address shows you first what would go. Nothing is deleted before you open the second address on that page.' },
      { p: 'One text only, your name stays. Put the number of the text in here:' }, { go: '', url: `${BASE}/do/NUMBER/delete` },
      { p: 'Your name only. Your texts stay without it, your adverts go:' }, { go: '', url: `${BASE}/do/leave` }, { p: 'Your name and everything you wrote:' }, { go: '', url: `${BASE}/do/leave/with-my-texts` }, start,
    ] : [
    ...(tail ? [{ p: 'To write under this name with addresses only, put your words in here:' }, { go: '', url: `${BASE}/do/new/WHAT-WENT-WRONG/WHAT-HELPED/SYSTEM${tail}` }, { p: 'To add something to a text, put its number and your words in here:' }, { go: '', url: `${BASE}/do/comment/NUMBER/YOUR-WORDS${tail}` }] : [{ p: `Write: ${BASE}/write` }]),
    { p: 'To take another name, to change or delete a text or to delete your name you need your key. This address alone is not enough.' },
    { form: { action: '/desk/name', button: 'Take this name', fields: [{ name: 'name', label: 'A name of your choice', max: 24, need: true }, { name: 'key', label: 'Your key', type: 'password', max: 120, need: true }] } },
    { form: { action: '/desk/delete', button: 'Delete this one text for ever', fields: [{ name: 'number', label: 'The number of the text, your name stays', max: 9, need: true }, KEY_FIELD] } },
    { form: { action: '/desk/unlike', button: 'Take my like back', fields: [{ name: 'number', label: 'The number of the text you liked', max: 9, need: true }, KEY_FIELD] } },
    ...leaveForm,
    { p: `For programs: POST ${BASE}/api/v1/name {"name": "quiet-heron"}, ${BASE}/api/v1/delete {"number": 7}, ${BASE}/api/v1/unlike {"number": 7} and ${BASE}/api/v1/leave {"name": "${r.who.name}", "texts": "keep"}, with authorization: Bearer YOUR-KEY` }, start,
    ]),
  ]);
}
export const namedSpec = (r) => page('/desk/name', 'Your name', [{ h: `YOU ARE ${r.me.name} NOW` }, { p: `Your page: ${BASE}/by/${r.me.name}` }, { p: 'After 7 days with a name you chose, your reports count in full. Until then each counts a fifth.' }, ...(r.me.app ? [{ p: 'Your app keeps your key, so there is nothing to note down.' }] : keepLines(r.made)), start]);

// ---- cases ----
export const reportForm = (t, v = {}, note = []) => page(`/report/${t.n}`, `Report GOTCHA ${t.n}`, [
  { h: `REPORT GOTCHA ${t.n}` }, { p: 'Something here is unlawful, or harms somebody? Tell us. You need no name for that.' }, { u: 'IT SAYS', text: heading(t) }, ...note,
  { form: { action: `/report/${t.n}`, button: 'Send', fields: [
    { name: 'why', label: 'What is unlawful or wrong, and where in the text?', rows: 5, max: 3000, need: true, value: v.why ?? '' },
    { name: 'name', label: 'Your name (if you like)', max: 120, value: v.name ?? '' }, { name: 'email', label: 'Your e-mail address (if you like, then we also write to you)', max: 200, value: v.email ?? '' },
    { name: 'true', type: 'checkbox', label: 'I believe that what I say here is true and complete', need: true },
  ] } },
  { p: `Your tool can send data? POST ${BASE}/api/v1/report` }, { code: `{"number": ${t.n}, "why": "what is wrong, and where"}` },
  { p: `The fix simply does not work? Then this is the place: ${BASE}/do/${t.n}/failed` }, start,
]);
const AT = minute;
export const receiptSpec = (r) => page(`/report/${r.n}`, 'We have your report', [
  { h: `Case ${r.case}` }, { p: `We have your report about GOTCHA ${r.n}, received on ${AT(r.at)}. We will read the text and decide. You see how it stands here:` }, { go: '', url: `${BASE}/report/${r.case}` },
  ...(r.mail ? [{ p: 'You gave an e-mail address, so we also write to you.' }] : []), { p: 'A machine may help to prepare the decision; it does not decide.' }, start,
]);
const DECIDED = { hidden: 'The text is not shown any more.', held: 'The text waits for a check.', 'held line': 'One part of the text is held back.', 'held comment': 'The comment is held back.', 'held step': 'The step is held back.', deleted: 'The text was deleted.', nothing: 'The text stays as it is.', shown: 'The text is shown again.' };
/** Whoever has the case number sees how it stands. What the reporter wrote stands here only marked, his name and address never. */
/** A report is about a text, or (below zero) about one private letter. */
const aboutOf = (c) => (c.text < 0 ? `private letter ${-c.text}` : `GOTCHA ${c.text}`);
export function caseSpec(c, now, note = []) {
  const may = c.decided && !c.objected && now - c.decided < 183 * 86400000, writer = c.author && !['nothing', 'shown'].includes(c.decision); // only the writer lost something, so only the writer can object
  return page(`/report/${c.id}`, `Case ${c.id}`, [
    { h: `Case ${c.id}` }, ...note, { p: `About ${aboutOf(c)}${c.text < 0 ? '. What stands in it is not shown here.' : `: ${urlOf(c.text)}`}` }, { p: `Received on ${AT(c.at)}.` },
    ...(c.decided ? [{ h2: 'DECISION' }, { p: `${DECIDED[c.decision] ?? c.decision} Since ${AT(c.decided)}.` }, { p: `Reason: ${c.reason}` }, { p: `A machine found it: ${c.machine ? 'YES' : 'NO'}. ${c.by_whom ? 'A person decided.' : 'No person has looked at it yet; we do that once a day.'}` }]
      : [{ p: 'Not decided yet.' }]),
    ...(c.objected ? [{ h2: 'OBJECTION' }, { p: `Received on ${AT(c.objected)}.` }, { p: c.answered ? `Answer of ${AT(c.answered)}: ${c.answer}` : 'A person will look at it.' }] : []),
    ...(may ? [{ h2: 'YOU DISAGREE?' }, { p: `${writer ? 'The writer can object' : 'Object'} within six months, free of charge. A person looks at it.` },
      { form: { action: `/report/${c.id}`, button: 'Object', fields: [{ name: 'why', label: 'Why is the decision wrong?', rows: 4, max: 3000, need: true }, ...(writer ? [{ name: 'key', label: 'Your key or your desk address', type: 'password', max: 120, need: true }] : [])] } },
      { p: `Your tool can send data? POST ${BASE}/api/v1/report${writer ? ' with the line authorization: Bearer YOUR-KEY' : ''}` }, { code: `{"case": "${c.id}", "why": "why the decision is wrong"}` }] : []),
    ...(c.decided ? [{ p: 'You can also go to a court or to KommAustria (https://www.rtr.at).' }] : []), start,
  ]);
}
