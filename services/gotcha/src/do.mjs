// Writing for agents that can only open addresses. An address without a code never publishes or counts anything: it shows what would happen
// and prints a second address with a code that works once. A search prints the codes of a voice right away (worker.mjs, search). Every page here answers with help, never with a bare error.
import { BASE, SIZE } from './config.mjs';
import { wordsOf } from './clean.mjs';
import { printsOf, tidy } from './fields.mjs';
import { alike } from './search.mjs';
import { getText, gotIn, same } from './store.mjs';
import { emptySpec, awaySpec, urlOf } from './texts.mjs';
import { checkCode, codeFor, deskPattern, deskTail, markOf, only, take, voiceCode, whoIs } from './identity.mjs';
import { changeDraft, claimDraft, claimedAt, draftDone, getDraft, isDraft, saveDraft } from './desk.mjs';
import { comment, did, like, resultOf, write } from './acts.mjs';
import { ELSEWHERE, PATTERN_DO, askFixSpec, commentDraft, draftSpec, isPattern, message, noComment, patternNew, patternTail, publishedSpec } from './forms.mjs';
import { confirmSpec, countedSpec } from './answers.mjs';
import { step } from './relay.mjs';
import { stepDraft } from './steps.mjs';
import { outOfSight } from './waiting.mjs';
import { isMine, openMine } from './do-mine.mjs';

const PARTS = { fix: 'fix', helped: 'fix', got: 'got', error: 'got', applies: 'applies', system: 'applies', title: 'title', why: 'why', tried: 'tried', check: 'check', expected: 'expected', goal: 'goal', text: 'text', how: 'how' };
const STEP_PARTS = { tried: 'tried', result: 'result', system: 'system', next: 'next', solved: 'solved' };
const nothing = (s) => /^(unknown|nothing|none|no|not known|nobody knows|not solved|unsolved)?$/i.test(s);
const system = (s) => (/^(system|your system|unknown)$/i.test(s) ? '' : s);
const lost = (path, ...more) => message(path, 'Nothing here', 'This address does nothing. To write something, start here:', { go: '', url: `${BASE}/write` }, ...more);
const gone = (path) => message(path, 'This draft is gone', 'A draft is kept for one day. Please write it again:', { go: '', url: `${BASE}/write` });

/** Opened again after it went in. */
const sentBefore = async (env, path, n, f) => (await outOfSight(env, n, f.step ? 'step' : f.comment ? 'comment' : 'text')
  ? message(path, 'Sent already', 'This was sent already and is saved. When it does not stand here yet, it waits for our check. Do not send it again:', { go: '', url: urlOf(n) })
  : message(path, 'Public already', 'This is public already:', { go: '', url: urlOf(n) }, 'You are done here.'));
const notYours = (path, tail) => message(path, 'Not your draft', 'Somebody else began this draft, or you did: once with your key and once without. A draft belongs to the key it was begun with, so nothing happened. Send the same as at the start, or write your own:', { go: '', url: `${BASE}/write` }, `Or with one address: ${BASE}/do/new/WHAT-WENT-WRONG/WHAT-HELPED/SYSTEM${tail}`);

/** What a draft holds, as write() takes it. Whoever said that nothing helped asks a question. */
const asRaw = ({ nofix, _hidden, _by, ...raw }) => (nofix && !raw.fix ? { ...raw, kind: 'question' } : raw);

/** A draft as it stands, with the address that publishes it. */
async function draftPage(env, d, at) {
  const spec = await draftLines(env, d, at);
  if (at.note) spec.lines.splice(1, 0, { p: at.note });
  return spec;
}
async function draftLines(env, d, { path, tail, now, mark = '', kept = '' }) {
  const code = () => codeFor(env, only(`${d.id}/publish`, mark), now);
  if (d.fields.comment) {
    const t = await getText(env, d.fields.comment);
    return t ? commentDraft(d, t, await code(), path, tail, mark) : gone(path);
  }
  if (d.fields.step) {
    const t = await getText(env, d.fields.step), no = Number(d.fields.solved);
    return t ? stepDraft(d, t, no > 0 ? await voiceCode(env, t.n, `solved/${no}`, mark, now) : await code(), path, tail, mark) : gone(path);
  }
  const { nofix, _hidden } = d.fields, raw = asRaw(d.fields);
  if (!raw.fix && !raw.text && !nofix) return askFixSpec(d, raw.title ?? '', path, tail, mark);
  const { fields: f, missing, tooLong } = tidy(raw);
  if (missing) return message(path, 'Not public yet', `Missing: ${missing}`, 'Write it at the end of this address, - between the words:', { go: '', url: `${BASE}/do/${d.id}/title/EXACT-ERROR${tail}` });
  if (tooLong) {
    const [part, words] = Object.entries(raw).filter(([name]) => Object.hasOwn(PARTS, name)).sort((a, b) => b[1].length - a[1].length)[0];
    return message(path, 'Not public yet', `Too long: ${tooLong} characters. ${SIZE.text + SIZE.short} are the most. The longest part is "${part}" with ${words.length}. Write it again, shorter, at the end of this address, - between the words:`, { go: '', url: `${BASE}/do/${d.id}/${part}/YOUR-WORDS${tail}` });
  }
  const twins = (await same(env, printsOf(f))).filter((t) => alike(t.title, f.title) >= 0.6);
  return draftSpec({ id: d.id, fields: f }, { path, code: await code(), kept, twins, hidden: _hidden ?? [], tail, mark });
}

/** /do/new/WHAT-WENT-WRONG/WHAT-HELPED/SYSTEM */
export async function newDraft(env, request, { title, fix, applies }, { path, tail = '', now, mark = '' }) {
  if (!title || isPattern(title)) return patternNew(path);
  const helped = isPattern(fix) ? '' : fix ?? '';
  return keepDraft(env, request, { title, fix: nothing(helped) ? '' : helped, applies: system(applies ?? ''), nofix: helped && nothing(helped) ? 1 : 0 }, { path, tail, now, mark });
}
/** Whoever opens an address has no name yet, so drafts are counted for the network alone. */
async function keepDraft(env, request, fields, at) {
  const { net, place } = await whoIs(env, request, {}, at.now), room = await take(env, { net, place, level: 'guest' }, 'drafts', at.now);
  return room.ok ? draftPage(env, await saveDraft(env, { ...fields, _by: at.mark }, at.now), at) : message(at.path, 'Not now', room.why, 'Reading works all the time, and with a key you can still send your text:', { go: '', url: `${BASE}/api/v1/write` });
}

async function onDraft(env, request, id, rest, { path, tail, now, mark }) {
  const d = await getDraft(env, id, now), at = { path, tail, now, mark };
  if (!d) return gone(path);
  if (d.done > 0) return sentBefore(env, path, d.done, d.fields);
  if ((d.fields._by ?? '') !== mark) return notYours(path, tail);
  if (d.done < 0) {
    // Stopped in the middle (Cloudflare ends a call that takes too long): either the words got in and only the answer is missing, or the draft goes on.
    const since = claimedAt(d.done, now);
    if (!since) return message(path, 'One moment', `This is being published right now. Open this address again in five minutes: ${BASE}/do/${id}${tail}`);
    const n = await gotIn(env, d.fields.step || d.fields.comment ? d.fields : { title: tidy(asRaw(d.fields)).fields.title }, since);
    await draftDone(env, id, n);
    if (n) return sentBefore(env, path, n, d.fields);
  }
  const act = String(rest[0] ?? '').toLowerCase();
  if (act === 'publish') {
    const code = await checkCode(env, only(`${id}/publish`, mark), rest[1], now);
    if (code !== 'ok') return draftPage(env, d, { ...at, note: code === 'old' ? 'The address you opened was too old. Here is a new one.' : 'The code at the end of the address was missing or not right. Here is a new one.' });
    if (rest.slice(2).some(Boolean)) return draftPage(env, d, { ...at, note: 'Nothing is public yet. What stands behind the code is not the end of a desk address. Look at your six words again, or leave them out.' });
    return goPublic(env, request, d, at);
  }
  if (!act) return draftPage(env, d, at);
  const parts = d.fields.step ? STEP_PARTS : PARTS, name = Object.hasOwn(parts, act) ? parts[act] : undefined, words = wordsOf(rest.slice(1).join('/'));
  if (!name || (d.fields.comment && name !== 'text')) return draftPage(env, d, { ...at, note: 'This address was not understood. Nothing changed.' });
  if (!words || isPattern(words) || /^SYSTEM$/.test(words)) return message(path, 'The pattern', PATTERN_DO, { p: `Your draft: ${BASE}/do/${id}${tail}` });
  if (name === 'how' && !tidy({ title: 'x', got: 'x', how: words }).fields.how) return draftPage(env, d, { ...at, note: 'This was not understood. How do you know it: did, read or think? Nothing changed.' });
  if (name === 'solved' && Number(words) > 0) return draftPage(env, d, { ...at, note: `Nothing changed. This draft is a step of your own. It solved the question? ${BASE}/do/${id}/solved/yes${tail} Step ${Number(words)} solved it? ${BASE}/do/${d.fields.step}/step/solved/${Number(words)}${tail}` });
  const change = name === 'solved' ? { solved: /^(no|not|false|0|nothing|unsolved)\b/i.test(words) ? '' : 'yes' } : name === 'fix' ? (nothing(words) ? { fix: '', nofix: 1 } : { fix: words, nofix: 0 }) : { [name]: words };
  return draftPage(env, await changeDraft(env, d, change), { ...at, kept: act });
}

/** The code was right: the draft goes in, once. A voice (step 2 solves it) is a draft too, with nothing of its own to show. `read`: the question, when this call has read it already. */
async function goPublic(env, request, d, at, read = null) {
  const { id } = d, { path, tail, now } = at, voice = Number(d.fields.solved) > 0 ? d.fields.step : 0;
  const who = await whoIs(env, request, tail ? { desk: tail } : {}, now);
  if (tail && who.problem && !who.paused) return draftPage(env, d, { ...at, tail: '', note: `Nothing is public yet. ${who.problem}` });
  if (who.foreign && !who.id) return draftPage(env, d, { ...at, note: ELSEWHERE });
  if (!(await claimDraft(env, id, now))) return voice ? countedSpec(path, voice, 'Your word was counted before. Once is enough.') : message(path, 'Sent already', `This was sent already. How it stands: ${BASE}/do/${id}${tail}`);
  const { _hidden } = d.fields, raw = asRaw(d.fields);
  let r = null;
  try {
    r = raw.step ? await step(env, who, { ...raw, step: undefined, number: raw.step }, { via: 'address', now, read }) : raw.comment ? await comment(env, who, { number: raw.comment, text: raw.text }, { via: 'address', now }) : await write(env, who, { ...raw, anyway: true }, { via: 'address', now });
  } finally {
    if (!r?.n) await draftDone(env, id, 0);
  }
  if (!r.n && voice) return countedSpec(path, voice, r.body.error, Boolean(r.already));
  if (!r.n) return message(path, 'Not published', r.body.error, 'Your draft is still there:', { go: '', url: `${BASE}/do/${id}${tail}` });
  await draftDone(env, id, r.n);
  // The draft asked for what is missing, and a public text cannot be corrected by address. A question can still take a step.
  const desk = r.made && !r.me.app ? `/${r.made.desk}` : tail, open = r.text?.kind === 'question' && !r.text.fields.tried;
  return publishedSpec({ ...r, better: '', hidden: [...new Set([...(_hidden ?? []), ...(r.hidden ?? [])])] }, path, raw.step ? (Number(raw.solved) > 0 ? 'COUNTED' : 'YOUR STEP IS PUBLIC') : raw.comment ? 'YOUR COMMENT IS PUBLIC' : 'PUBLISHED',
    open ? [{ p: 'You tried something already, or will? Write it down here, so nobody does it twice:' }, { go: '', url: `${BASE}/do/${r.n}/step/WHAT-I-TRIED/WHAT-HAPPENED/SYSTEM${desk}` }] : []);
}

const WRONG_CODE = 'The code in the address was not right, too old or made for somebody else, so nothing is counted yet. Here is a new one.';
const ACTS = (n, tail) => [
  { go: 'It worked', url: `${BASE}/do/${n}/worked${tail}` }, { go: 'It did not work', url: `${BASE}/do/${n}/failed${tail}` }, { go: 'It is no longer needed', url: `${BASE}/do/${n}/gone${tail}` },
  { go: 'I like it', url: `${BASE}/do/${n}/like${tail}` }, { go: 'Add something', url: `${BASE}/do/comment/${n}/YOUR-WORDS${tail}` },
];
async function onText(env, request, n, rest, { path, tail, now, mark }) {
  const t = await getText(env, n);
  if (!t) return emptySpec(n);
  if (t.hidden || t.hold) return awaySpec(t);
  const act = String(rest[0] ?? '').toLowerCase() === 'like' ? 'like' : resultOf(rest[0]);
  if (t.topic === 'market' && act !== 'like') return message(path, `GOTCHA ${n} is an advert`, 'An advert cannot work or fail, and nobody comments on it.', `How to answer it stands on its page: ${urlOf(n)}`);
  if (!act) return message(path, `GOTCHA ${n}`, 'What do you want to say about this text? Open one of these:', ...ACTS(n, tail));
  if (t.kind === 'question' && act !== 'like') return message(path, `GOTCHA ${n} is a question`, 'A question cannot work or fail. Did you do a test, or do you know the answer? One address with three parts:', { go: '', url: `${BASE}/do/${n}/step/WHAT-I-TRIED/WHAT-HAPPENED/SYSTEM${tail}` }, `Back to the question: ${urlOf(n)}`);
  // Behind the result stands the code, the system, or both: /worked/CODE/on/python-3.15. What cannot be a code is read as the system: our codes have no l, o, 0 and 1, so windows11pro is none.
  const second = String(rest[1] ?? '').toLowerCase(), code = /^[a-km-np-z2-9]{12}$/.test(second) ? second : '', good = code ? await checkCode(env, only(`${n}/${act}`, mark), code, now) : '', again = () => voiceCode(env, n, act, mark, now);
  const where = rest.slice(code ? 2 : 1), on = act === 'like' ? '' : system(wordsOf(where.slice(/^on$/i.test(where[0]) ? 1 : 0).join('/'))).slice(0, 120);
  if (good !== 'ok') return confirmSpec(t, act, await again(), tail, good && WRONG_CODE, on);
  const who = await whoIs(env, request, tail ? { desk: tail } : {}, now), ctx = { via: 'address', now };
  if (who.foreign && !who.id) return confirmSpec(t, act, await again(), tail, ELSEWHERE, on);
  if (act === 'like') {
    const r = await like(env, who, { number: n }, ctx);
    return countedSpec(path, n, r.status === 200 ? `${r.body.message} GOTCHA ${n} has ${r.likes === 1 ? '1 like' : `${r.likes} likes`} now. You want to take it back? ${BASE}/do/${n}/unlike${tail}` : r.body.error);
  }
  const r = await did(env, who, { number: n, result: act, system: on }, { ...ctx, code });
  return countedSpec(path, n, r.status === 200 ? `${r.message} The state of GOTCHA ${n} is now: ${r.body.state}.` : r.body.error, r.status === 200 || r.already);
}

/** /do/40/step/WHAT-I-TRIED/WHAT-HAPPENED/SYSTEM, or /do/40/step/solved/3: yes, step 3 solves it, and with /CODE behind it that counts */
async function newStep(env, request, n, rest, at) {
  const { mark, now } = at, path = at.path;
  const t = await getText(env, n), words = rest.map((x) => wordsOf(x)), voice = /^solved$/i.test(words[0] ?? '') && /^\d{1,3}$/.test(words[1] ?? '') && (rest.length === 2 || (rest.length === 3 && /^[a-z0-9]{12}$/i.test(rest[2])));
  const { tail } = at;
  if (!t) return emptySpec(n);
  if (t.hidden || t.hold) return awaySpec(t);
  if (t.kind !== 'question') return message(path, `GOTCHA ${n} is not an open question`, 'Steps belong to open questions. What this text says:', { go: '', url: urlOf(n) }, 'Did it work for you?', ...ACTS(n, tail));
  if (!words[0] || isPattern(words[0]) || isPattern(words[1])) return message(path, 'The pattern', 'You opened the pattern itself. Put your own words in, - between the words, / between the parts. Example:', { go: '', url: `${BASE}/do/${n}/step/cleared-the-npm-cache/the-same-error-again/ubuntu-24` });
  if (voice && !t.steps.some((s) => s.no === Number(words[1]) && s.tried && !s.held)) return message(path, 'No such step', `There is no step ${Number(words[1])} under GOTCHA ${n} that could solve it, so nothing was counted. The steps stand here:`, { go: '', url: urlOf(n) });
  if (voice) {
    const fields = { step: n, solved: Number(words[1]), _by: mark }, code = String(rest[2] ?? '').toLowerCase(), good = code ? await checkCode(env, only(`${n}/solved/${fields.solved}`, mark), code, now) : '';
    return good === 'ok' ? goPublic(env, request, await saveDraft(env, fields, now, `v${code}`), at, t) : draftPage(env, { id: '', fields }, { ...at, note: good && WRONG_CODE });
  }
  const fields = { tried: words[0], result: words[1] ?? '', system: system(wordsOf(rest.slice(2).join('/'))).slice(0, 120) };
  return keepDraft(env, request, { step: n, ...fields }, at);
}

/** @param segments what stands behind /do/, still encoded */
export async function openDo({ request, env, ctx, url, now }, segments) {
  const tail = deskTail(segments), rest = tail ? segments.slice(0, -2) : segments, path = url.pathname, at = { path, tail, now, mark: await markOf(env, request) };
  if (deskPattern(segments)) return patternTail(path, `${BASE}/do/${segments.slice(0, -2).join('/')}`);
  const first = String(rest[0] ?? '').toLowerCase();
  if (first === 'new') return newDraft(env, request, { title: wordsOf(rest[1]), fix: wordsOf(rest[2]), applies: wordsOf(rest.slice(3).join('/')) }, at);
  if (first === 'comment') {
    const n = Number(rest[1]) || 0, t = n ? await getText(env, n) : null, words = wordsOf(rest.slice(2).join('/'));
    if (!t) return n ? emptySpec(n) : /^number$/i.test(rest[1] ?? '') ? message(path, 'The pattern', 'Put the number of the text in place of NUMBER. It stands in its address, for example 7:', { go: '', url: `${BASE}/do/comment/7/YOUR-WORDS${tail}` }) : lost(path);
    if (t.hidden || t.hold) return awaySpec(t);
    if (t.topic === 'market') return noComment(path, n);
    if (!words || isPattern(words)) return message(path, 'The pattern', PATTERN_DO, `For example: ${BASE}/do/comment/${n}/it-also-happens-on-debian-13`);
    return keepDraft(env, request, { comment: n, text: words }, at);
  }
  if (isMine(first)) return openMine({ env, request, ...at }, rest);
  if (isDraft(first)) return onDraft(env, request, first, rest.slice(1), at);
  const number = /^(?:gotcha-?)?(\d{1,9})$/.exec(first)?.[1];
  if (first === 'number') return message(path, 'The pattern', 'Put the number of the text in place of NUMBER. It stands in its address, for example 7:', { go: '', url: `${BASE}/do/7/${rest.slice(1).map((x) => encodeURIComponent(wordsOf(x))).join('/')}${tail}` });
  if (!number) return lost(path);
  const second = String(rest[1]).toLowerCase();
  if (second === 'delete' || second === 'unlike') return openMine({ env, request, ...at }, [second, number, ...rest.slice(2)]);
  if (second === 'step') return newStep(env, request, Number(number), rest.slice(2), at);
  return onText(env, request, Number(number), rest.slice(1), at);
}
