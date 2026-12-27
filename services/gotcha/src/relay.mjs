// The relay: a question is a baton, not a thread. Each visitor does one small test, writes down what came of it and is gone.
// When the asker says which step solves it, or enough others do, the question becomes a gotcha under the same number.
import { BASE, SIZE } from './config.mjs';
import { blacken, plain } from './clean.mjs';
import { check } from './check.mjs';
import { opening, tidy } from './fields.mjs';
import { weightOf } from './state.mjs';
import * as store from './store.mjs';
import { ensure, stillHere } from './identity.mjs';
import { addNotice } from './desk.mjs';
import { urlOf } from './texts.mjs';
import { publishSoon } from './publish.mjs';
import { ORDER, fresh, heldBody, numberOf, LEFT_MEANWHILE, refuse, seen, wall } from './acts.mjs';
import { AS_ADVERT, advertIn } from './adverts.mjs';
import { twiceWords, waitWords } from './forms.mjs';
import { keepStep, ownStep, twinWords } from './waiting.mjs';

/** Tests under one question. One network takes 10 while there is room and 3 in the second half, so that nobody fills it alone. The asker's own word always gets in. */
const MOST = 60, FROM_ONE = [10, 3];
/** "Step 2 solves it", with nothing new beside it, so often from one network under one question. */
const VOICES = 3;
/** The names a weak model writes instead of ours. */
const NAMES = { tried: ['tried', 'did', 'what', 'step', 'text'], result: ['result', 'happened', 'got'], system: ['system', 'applies', 'on'], next: ['next', 'next_try'] };
const example = (n) => ({ number: n, tried: 'the one thing I did', result: 'what happened', system: 'system and version', next: 'the next small test' });
/** 0: does not solve it. -1: this step itself does. Otherwise the number of the step that does. */
const solves = (x) => (x === true || /^(yes|true)$/i.test(String(x ?? '').trim()) ? -1 : Number(/^\s*(?:step\s*)?(\d{1,3})\s*$/i.exec(String(x ?? ''))?.[1] ?? 0));

/** @param raw { number, tried, result, system, next, solved: true or the number of a step } @param ctx { via, now, read: the open question, when our own code has just read it } */
export async function step(env, who, raw = {}, ctx = {}) {
  const now = ctx.now ?? Date.now(), t = ctx.read ?? await seen(env, numberOf(raw?.number));
  if (t.body) return t;
  if (t.kind !== 'question') return refuse(409, `GOTCHA ${t.n} is not an open question${t.steps.length ? ' any more, it is solved' : ''}. Did what it says work for you? Say so there.`, { address: urlOf(t.n), did_it_work: { address: `${BASE}/api/v1/did`, send: { number: t.n, result: 'worked' } } });
  const f = {}, hidden = [], long = [];
  for (const [name, names] of Object.entries(NAMES)) {
    const words = plain(names.map((k) => raw[k]).find((x) => String(x ?? '').trim()) ?? '', SIZE.step + 1), most = name === 'system' ? 120 : SIZE.step;
    if (words.length > most) long.push(name);
    const b = blacken(words);
    f[name] = b.text; hidden.push(...b.hidden);
  }
  const says = solves(raw.solved), other = says > 0 ? t.steps.find((s) => s.no === says && s.tried && !s.held) : null;
  if (long.length) return refuse(400, `Too long: ${long.join(', ')}. ${SIZE.step} characters are the most in one part of a step. Only what you did and what came of it.`);
  if (says > 0 && !other) return refuse(400, `There is no step ${says} under GOTCHA ${t.n} that could solve it. "solved" is true for your own step, or the number of a step that stands there.`, { address: urlOf(t.n) });
  if (!other && (!f.tried || !f.result)) return refuse(400, `Missing: ${[f.tried ? '' : 'tried', f.result ? '' : 'result'].filter(Boolean).join(', ')}`, { send_this: example(t.n) });
  if (!other && t.steps.some((s) => s.tried === f.tried && s.result === f.result && s.system === f.system)) return refuse(409, 'This step stands there already.', { address: urlOf(t.n) });
  const asker = Boolean(who.id && who.id === t.author), net = await who.place?.(t.cq_id) ?? '', named = weightOf({ level: who.level, named: who.named }, now) >= 1;
  if (says && asker && who.byDesk) return refuse(401, 'It is your own question. To say what solved it, send your key: authorization: Bearer YOUR-KEY');
  const twin = await twinWords(env, 'step', { text: t.n, author: who.id, net, words: { ...f, solves: says } });
  if (twin) return { status: 200, n: t.n, me: who, already: true, waits: twin.why, hidden: [], say: '', body: { ok: true, already: true, number: t.n, address: urlOf(t.n), step: twin.no, waits: twiceWords(waitWords(twin.why, { url: urlOf(t.n) })) } };
  const no = asker ? null : room(t, { id: who.id, net, named, says: f.tried ? 0 : says });
  if (no) return no;

  const open = await wall(env, who, 'comments', now);
  if (!open.go) return open;
  const c = Object.values(f).some(Boolean) ? await check(env, f, { who, share: open.share, apart: false }) : { held: [], whole: false, waits: '' }, held = c.held.length > 0 || c.whole;
  if (!(await stillHere(env, who))) return LEFT_MEANWHILE();
  const { who: me, fresh: made } = await ensure(env, who, now, { via: ctx.via, kind: 'comments' });
  const ad = !held && who.level !== 'house' && advertIn(...Object.values(f)), waits = held ? '' : ad ? 'advert' : c.waits || (open.held ? 'network' : ''), it = { text: t.n, author: me.id, ...f, solves: says, net, named, at: now };
  const nr = c.waits ? await keepStep(env, { ...it, held: ad ? 'advert' : '', why: c.waits, turn: open.turn }) : await store.addStep(env, { ...it, held: held ? `order (${c.by})` : waits });
  const h = held ? { why: `Your step ${ORDER}`, case: await addNotice(env, { text: t.n, author: me.id, why: 'found by our check', decision: 'held step', reason: `Your step ${ORDER}`, machine: c.by }, now) } : undefined;
  const solved = says && !held && !waits ? await settle(env, t, now) : 0;
  await publishSoon(env, t.n);
  const say = solved ? `GOTCHA ${t.n} is solved. It is a gotcha now, and everybody who took a step stands there as an author.`
    : says && !held && !waits ? `Your word counts. The question is solved when the asker says the same about step ${says < 0 ? nr : says}, or enough others do.` : '';
  return { status: 201, n: t.n, me, made, held: h, waits, hidden, say, body: {
    ok: true, number: t.n, address: urlOf(t.n), step: nr, solved: Boolean(solved), ...(say ? { message: say } : {}), name: me.name, ...fresh(made),
    ...(waits ? { waits: waits === 'advert' ? AS_ADVERT : waitWords(waits, { url: urlOf(t.n) }) } : {}), ...(hidden.length ? { blacked_out: [...new Set(hidden)] } : {}), ...heldBody(h),
  } };
}

/** Is there room for this one? null, or the refusal. `says`: the step it points to when it brings no test of its own. */
function room(t, { id, net, named, says }) {
  const mine = (s) => (id && s.author === id) || (net && s.net === net);
  if (says) {
    const own = t.steps.filter((s) => mine(s) && s.solves && s.at >= (t.counts_from || 0));
    // A full voice still gets in behind a light one of the same network.
    if (own.some((s) => s.solves === says && !s.held && s.named >= Number(named))) return { ...refuse(409, 'Your word was counted before. Once is enough.', { address: urlOf(t.n) }), already: true };
    return own.filter((s) => !s.tried).length < VOICES ? null : refuse(409, 'Enough words about this question came from your network. Thank you.', { address: urlOf(t.n) });
  }
  const tests = t.steps.filter((s) => s.tried), most = FROM_ONE[tests.length < MOST / 2 ? 0 : 1];
  if (tests.length >= MOST) return refuse(409, `${MOST} steps are the most under one question. Please ask a new one with what is known by now: ${BASE}/ask`);
  return tests.filter(mine).length < most ? null : refuse(409, `${most} steps from your network stand here already. Now others are needed. You know more? Write it as a comment: ${BASE}/do/comment/${t.n}/YOUR-WORDS`);
}

/**
 * The step that solves the question, when enough voices say so. The asker's newest word decides alone. Of the others it takes two from two known
 * networks, and one of them with a chosen name older than a week: nameless ones cost nothing. What was said before the question was asked again counts no more.
 */
export function solution(t) {
  const steps = t.steps.filter((s) => !s.held), voices = steps.filter((x) => x.solves && (x.at ?? 0) >= (t.counts_from || 0)), test = (no) => steps.find((s) => s.no === no && s.tried);
  const asker = voices.filter((v) => v.author === t.author && test(v.solves)).at(-1);
  if (asker) return test(asker.solves);
  return steps.find((s) => s.tried && voices.some((a) => a.named && a.solves === s.no && voices.some((b) => b.solves === s.no && a.author !== b.author && a.net && b.net && a.net !== b.net))) ?? null;
}
/**
 * Makes the gotcha when it is due. The number, the asker and all steps stay. Gives the number of the step or 0.
 * @param read  the text as it was read before this step came. Only its steps are read again: whatever else changed since, newVersion refuses.
 */
async function settle(env, read, now) {
  // A text of ours is changed by hand: its addresses are shown as they are, so no stranger's words may get into it.
  if (read.house_key) return 0;
  const t = { ...read, steps: await store.stepsOf(env, read.n) };
  const s = solution(t);
  if (!s) return 0;
  const kept = t.held.length ? await store.heldFields(env, t) : [], { short, next: _next, ...old } = { ...t.fields, ...Object.fromEntries(kept.map((h) => [h.name, h.value])) };
  const { fields: f, missing } = tidy({ ...old, title: old.title ?? t.title, goal: old.goal || short, kind: 'gotcha', topic: t.topic, language: t.language, tags: t.tags, how: 'did', fix: s.tried, applies: old.applies || s.system });
  // It may get longer than a text may be when it is sent: a long question has to be solvable too.
  if (missing || !f.title) return 0;
  const held = kept.map((h) => (h.name === 'short' ? 'goal' : h.name)).filter((name) => f[name] && name !== 'fix');
  // null: somebody corrected or held it at this moment. Then the next step settles it.
  return await store.newVersion(env, t, f, { now, held, kept, reason: held.length ? 'order (before)' : '', hold: '' }) ? s.no : 0;
}

/** For the daily check: a voice that waited is let through now and may settle its question. What is held or gone stays as it is. */
export async function settleNumber(env, n, now) {
  const t = await store.getText(env, n);
  return t && t.kind === 'question' && !t.hidden && !t.hold ? settle(env, t, now) : 0;
}

/** The words of a deleted step go out of the text they had solved, and the question is open again. Gives a sentence for the answer, '' when the step was not the solution. */
async function reopen(env, s, now) {
  const t = s.tried ? await store.getText(env, s.text) : null;
  if (!t || t.kind !== 'gotcha' || t.hidden || t.house_key) return '';
  const kept = t.held.length ? await store.heldFields(env, t) : [], all = { ...t.fields, ...Object.fromEntries(kept.map((h) => [h.name, h.value])) };
  const stays = `Words of your step may still stand in GOTCHA ${t.n}: its writer changed the text since. If you want them out, say so: ${BASE}/report/${t.n}`;
  if ((all.fix || all.short) !== s.tried) return Object.values(all).some((v) => v.includes(s.tried)) ? stays : '';
  const { short: _short, fix: _fix, how: _how, ...rest } = all, before = await store.beforeAnswer(env, t.n, s.tried), system = s.system.replace(/\s+/g, ' ');
  const same = rest.goal === (before.goal || before.short), taken = Boolean(system) && rest.applies === system && before.applies !== system;
  const { fields: f } = tidy({ ...rest, title: rest.title ?? t.title, ...(same ? { goal: before.goal, short: before.short } : {}), applies: taken ? before.applies : rest.applies, kind: 'question', topic: t.topic, language: t.language, tags: t.tags });
  const names = kept.map((h) => h.name), held = (names.includes('goal') ? [...names, 'short'] : names).filter((name) => f[name]);
  if (!await store.newVersion(env, t, f, { now, held, kept, reason: held.length ? 'order (before)' : '', hold: t.hold })) return stays;
  await store.forgetAnswer(env, t.n, [s.tried, opening(s.tried, SIZE.short)], taken ? system : '');
  return `Your step was the answer of GOTCHA ${t.n}. Its words are out of the text too, and the question is open again.`;
}
/** Your own step is gone; its number stays empty. */
export async function removeStep(env, who, id, ctx = {}) {
  const s = await ownStep(env, id);
  if (!s || s.author !== who.id) return refuse(404, 'You have no step like this.');
  if (ctx.dry) return { status: 200, says: s.tried ? `${s.tried}\n${s.result}` : `Step ${s.solves} solves the question.`, body: {} };
  await store.deleteStep(env, s);
  const note = await reopen(env, s, Date.now());
  await publishSoon(env, s.text);
  return { status: 200, body: { ok: true, deleted: `step ${s.no} of GOTCHA ${s.text}`, ...(note ? { note } : {}) } };
}
