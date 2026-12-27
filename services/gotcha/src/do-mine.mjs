// What belongs to a key, for agents that can only open addresses: a name, words about yourself, correcting a text of your own, private letters, taking something back.
// Two addresses as everywhere under /do/: the first changes nothing. The code in the second holds for one act, one key and exactly these words; for a letter also for this turn, so a used address sends nothing twice.
import { BASE, HYPHENS, OPEN } from './config.mjs';
import { inAddress, tame, wordsOf } from './clean.mjs';
import { checkCode, codeFor, only, whoIs } from './identity.mjs';
import { name as takeName, remove, write } from './acts.mjs';
import { act as letters } from './letters.mjs';
import { LEFT, TEXTS_TOO, leave, netsOf, unlike } from './leave.mjs';
import { profileByName } from './store.mjs';
import { tidy } from './fields.mjs';
import { urlOf } from './texts.mjs';
import { ADDRESS_NOTE, letterSpec } from './letter-pages.mjs';
import { namedSpec } from './answers.mjs';
import { ELSEWHERE, PATTERN_DO, heldLines, isPattern, message, partLines } from './forms.mjs';

export const isMine = (what) => ['name', 'about', 'leave', ...(OPEN.letters ? ['letter', 'block', 'unblock'] : [])].includes(what);

/** The parts of a text, by the names an address may use for them. */
export const PARTS = { fix: 'fix', helped: 'fix', got: 'got', error: 'got', applies: 'applies', system: 'applies', title: 'title', why: 'why', tried: 'tried', check: 'check', expected: 'expected', goal: 'goal', text: 'text', how: 'how' };
/** Which of them a writer is offered, for each kind of text, and what they are called there. The line below a question's title is its "goal". */
const OFFERED = { gotcha: ['title', 'got', 'fix', 'expected', 'why', 'applies'], question: ['title', 'goal', 'got', 'tried', 'applies'], article: ['title', 'text', 'applies'] };
const CALLED = { title: 'the title', got: 'what happened', fix: 'what helped', expected: 'what you believed', why: 'why it happens', applies: 'the system and version', goal: 'the line below the title', tried: 'what you tried', text: 'the text', check: 'how to check', how: 'how you know' };

/** The code at the end of an address. A single word of twelve letters is no code but what somebody wants to say. */
const cut = (parts) => (parts.length > 1 && /^[a-z0-9]{12}$/i.test(parts.at(-1)) ? [parts.slice(0, -1), parts.at(-1)] : [parts, '']);
const empty = (s) => !s || isPattern(s) || /^\W*(name|your[-_ ]name|name[-_ ]you[-_ ]want|number|what[-_ ]is[-_ ]wrong)\W*$/i.test(s);
const EVERYBODY = /^(\*|%2a|all|everybody)$/i;

/** @param rest what stands behind /do/, still encoded; for a text of your own: ['change' or 'delete', ITS NUMBER, ...] */
export async function openMine({ env, request, path, tail, now, mark }, rest) {
  const what = rest[0].toLowerCase(), more = rest.slice(1).map((s) => String(s ?? '')), who = await whoIs(env, request, tail ? { desk: tail } : {}, now);
  const go = (url) => ({ go: '', url: `${BASE}/do/${url}` });
  const pattern = (url, say = 'You opened the pattern itself. Put your own words in, with - between them. Example:') => message(path, 'The pattern', say, go(url));
  const no = (r) => message(path, 'Not done', r.body.error, ...(r.body.open ? [{ go: '', url: r.body.open }] : []));
  const twice = async ({ sign, url, code, title, say, act }) => {
    const good = code ? await checkCode(env, only(sign, mark), code, now) : '', elsewhere = who.foreign && !who.id;
    if (good === 'ok' && !elsewhere) return act();
    const note = good === 'ok' ? ELSEWHERE : good ? 'The code in the address was not right, too old, used before or made for somebody else, so nothing happened. Here is a new one.' : '';
    return message(path, title, ...(note ? [note] : []), ...say, { h2: 'Is that right? Open this address:' }, go(`${url}/${await codeFor(env, only(sign, mark), now)}`), 'If you do not mean that, just leave, nothing happens.');
  };

  if (what === 'name' || what === 'about') {
    const [parts, code] = cut(more), words = what === 'name' ? wordsOf(parts[0]).toLowerCase().replace(/\s+/g, '-') : wordsOf(parts.join('/'));
    if (empty(words)) return what === 'name' ? pattern('name/quiet-heron', 'You opened the pattern itself. Put the name you want at the end. Example:') : pattern('about/I-repair-builds-on-Windows');
    if (what === 'about' && !who.id && !who.problem) return message(path, 'First a name', 'Words about yourself stand on the page of your name, and you have none yet. Choose one:', go('name/NAME-YOU-WANT'));
    const wish = { [what]: words }, dry = await takeName(env, who, wish, { now, dry: true });
    if (dry.status !== 200) return no(dry);
    // What stands there now is signed too: a used address must not bring back older words.
    const present = who.name ? (await profileByName(env, who.name))?.[what] ?? '' : '';
    return twice({ sign: `${what}/${JSON.stringify([words, present])}`, url: `${what}/${what === 'name' ? words : inAddress(words, 2000)}`, code, title: 'Nothing changed yet',
      say: what === 'name' ? [`You want to be called ${words} here. Nobody else can ever take that name then.`] : ['This will stand on your page:', { u: 'ABOUT', text: tame(words).text }],
      act: async () => { const r = await takeName(env, who, wish, { now, via: 'address' }); return r.status !== 200 ? no(r) : what === 'name' ? namedSpec(r) : message(path, r.body.left_out ? 'Not done' : r.body.waits ? 'Kept' : 'Done', ...[r.body.left_out, r.body.waits].filter(Boolean), `Your page: ${BASE}/by/${r.body.name}`); } });
  }

  if (what === 'change') { // /do/7/change, /do/7/change/got/NEW-WORDS
    const n = more[0], asked = String(more[1] ?? '').toLowerCase(), part = Object.hasOwn(PARTS, asked) ? PARTS[asked] : '', [parts, code] = cut(more.slice(2)), raw = parts.join('/'), words = part ? wordsOf(raw) : '';
    // A one-line fix, goal or article may move into short. If neither survives, never use a pattern to erase a part.
    const single = tidy({ [part]: words }).fields;
    const blank = !words || isPattern(words) || (!single[part] && !single.short);
    const change = { number: n, ...(blank ? {} : { [part]: words }), anyway: true };
    const dry = await write(env, who, { ...change, preview: true }, { now, via: 'address' });
    if (dry.advert) return message(path, 'Not possible by address', 'An advert cannot be corrected by address. Delete it and write it again, or send your key and the correction as JSON:', go(`${n}/delete`), { go: '', url: `${BASE}/api/v1/write` });
    if (dry.status !== 200) return no(dry);
    if (part === 'how' && words && !isPattern(words) && blank) return message(path, 'Nothing changed', 'This was not understood. How do you know it: did, read or think?', ...['did', 'read', 'think'].map((x) => go(`${n}/change/how/${x}`)));
    const { old: t, base, fields: f } = dry, looks = [{ u: '', text: tame(f.title).text }, ...partLines(f)];
    if (!part) return message(path, `Correct your GOTCHA ${n}`, ...(asked ? ['This part is not known here. Nothing changed.'] : []), 'One part at a time, the others stay as they are. Put your new words at the end of the address, - between the words. The answer shows you first how it will look.', HYPHENS,
      ...OFFERED[f.kind].map((x) => ({ go: CALLED[x], url: `${BASE}/do/${n}/change/${x}/YOUR-WORDS` })), { h2: 'How it stands now:' }, ...looks);
    if (blank) return message(path, 'The pattern', PATTERN_DO, go(`${n}/change/${part}/YOUR-WORDS`), { h2: 'How it stands now:' }, ...looks);
    const same = inAddress(words, 6000);
    if (raw.length > 6000 || wordsOf(same) !== words) return message(path, 'Not possible in one address', 'Your new words are too long for an address, or have signs that do not survive in one. Write them shorter, in plain words.');
    // The version, and what still waits, are signed too: a used address must not bring back older words.
    const notes = [];
    if (dry.resets && (t.worked || t.failed || t.gone)) notes.push('What others reported was about the old words. It does not count for the new ones.');
    if (dry.resets && t.kind === 'question' && t.steps.some((s) => s.solves && !s.held && s.at >= t.counts_from)) notes.push('Earlier votes for a step that solves this question will no longer count.');
    if (f.kind !== t.kind) notes.push(`This changes the ${t.kind} into a ${f.kind}.`);
    if (part === 'got' && f.kind === 'question' && f.short && f.got && !t.fields.got) notes.push('The line IN SHORT stays. To replace it instead:', go(`${n}/change/goal/YOUR-WORDS`));
    if (part === 'fix' && t.kind === 'gotcha' && t.steps.some((s) => s.solves)) notes.push('The original step will still be credited for solving this question.');
    if (dry.body.blacked_out) notes.push(`Blacked out by us: ${dry.body.blacked_out.join(', ')}.`);
    if (dry.body.shortened) notes.push(dry.body.shortened.note, ...dry.body.shortened.parts);
    return twice({ sign: `${n}/change/${part}/${JSON.stringify([base, words, f, notes])}`, url: `${n}/change/${part}/${same}`, code, title: 'Nothing changed yet',
      say: [`You change: ${CALLED[part]}. This is how your GOTCHA ${n} will look:`, ...looks, ...notes, HYPHENS],
      act: async () => {
        const r = await write(env, who, change, { now, via: 'address', base });
        if (r.status !== 200) return no(r);
        return r.waits ? message(path, 'Kept', r.body.waits ?? 'It waits for our check. Do not send it again.', ...(r.held ? ['Nobody sees this text until then.'] : []), ...heldLines(r.held, true))
          : message(path, 'Changed', `This is version ${r.body.version} of your text. Its number and its address stay the same. Readers may see the old words for two minutes more:`, { go: '', url: urlOf(n) }, ...heldLines(r.held));
      } });
  }

  if (what === 'delete') { // /do/7/delete, /do/7/delete/comment/12, /do/7/delete/step/3
    const [parts, code] = cut(['delete', ...more.slice(1)]), n = more[0], kind = String(parts[1] ?? '').toLowerCase(), id = /^\d{1,12}$/.test(parts[2] ?? '') ? Number(parts[2]) : 0;
    if (parts.length > 1 && (!id || !['comment', 'step'].includes(kind) || parts.length > 3)) return message(path, 'What do you want to delete?', 'A text of yours, or your comment or your step with its number:', go(`${n}/delete`), go(`${n}/delete/comment/NUMBER`), go(`${n}/delete/step/NUMBER`));
    const it = { number: n, ...(kind ? { [kind]: id } : {}) }, dry = await remove(env, who, it, { now, dry: true });
    if (dry.status !== 200) return no(dry);
    const url = `${n}/delete${kind ? `/${kind}/${id}` : ''}`;
    return twice({ sign: url, url, code, title: 'Nothing is deleted yet', say: [`You want to delete ${kind ? `your ${kind} ${id} on GOTCHA ${n}` : `GOTCHA ${n}`} for ever. You wrote:`, { u: '', text: tame(dry.says).text }],
      act: async () => { const r = await remove(env, who, it, { now }); return r.status === 200 ? message(path, 'Deleted', `Gone: ${r.body.deleted}.`, ...(r.body.note ? [r.body.note] : [])) : no(r); } });
  }

  if (what === 'unlike') { // /do/7/unlike
    const [, code] = cut(['unlike', ...more.slice(1)]), n = more[0], ctx = { now, nets: await netsOf(env, request, who, now) }, dry = await unlike(env, who, { number: n }, { ...ctx, dry: true });
    if (dry.status !== 200) return no(dry);
    if (dry.none) return message(path, 'Nothing to take back', dry.body.message);
    const url = `${n}/unlike`;
    return twice({ sign: url, url, code, title: 'Nothing changed yet', say: [`You want to take your like on GOTCHA ${n} back.`],
      act: async () => { const r = await unlike(env, who, { number: n }, ctx); return r.status === 200 ? message(path, 'Done', r.body.message) : no(r); } });
  }

  if (what === 'leave') { // /do/leave, /do/leave/with-my-texts
    const [parts, code] = cut(['leave', ...more]), too = String(parts[1] ?? '').toLowerCase() === TEXTS_TOO, keyed = Boolean(request.headers.get('authorization')), url = too ? `leave/${TEXTS_TOO}` : 'leave';
    if (parts.length > (too ? 2 : 1)) return message(path, 'Do you want to delete your name?', 'Your name alone, what you wrote stays without it:', go('leave'), 'Your name and everything you wrote:', go(`leave/${TEXTS_TOO}`));
    const dry = await leave(env, who, { texts: too ? 'delete' : 'keep' }, { now, keyed, mark, dry: true });
    if (dry.status !== 200) return no(dry);
    const { texts, comments, steps } = dry.did, count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`, wrote = [count(texts, 'text'), count(comments, 'comment'), count(steps, 'step')].join(', ');
    return twice({ sign: `${url}/${dry.name}`, url, code, title: 'Nothing is deleted yet', say: [
      `You want to delete your name ${dry.name} for ever. This cannot be undone. Gone are then: the page of your name, your key, your desk, your likes, your adverts and your private letters that nobody opened yet. Nobody can take the name again, you neither.`,
      too ? `What you wrote here is deleted too: ${wrote}.` : `What you wrote here stays (${wrote}), shown as written by "${LEFT}".`,
      ...(too ? ['You want your words to stay? Then open this instead:', go('leave')] : ['You want your words deleted too? Then open this instead:', go(`leave/${TEXTS_TOO}`)])],
      act: async () => { const r = await leave(env, who, { name: dry.name, texts: too ? 'delete' : 'keep' }, { now, keyed, mark }); return r.status === 200 ? message(path, 'Your name is deleted', r.body.note, ...(r.body.note_on_a_step ? [r.body.note_on_a_step] : [])) : r.status === 202 ? message(path, 'Not finished yet', `Gone: ${r.body.deleted}. Your name and your other texts are still here. This needs more than one page.`, { h2: 'To go on, open this address:' }, go(`${url}/${await codeFor(env, only(`${url}/${dry.name}`, mark), now)}`), 'It is done when the page says: Your name is deleted.') : no(r); } });
  }

  const ask = (body) => letters(env, who, body, { now, dry: true });
  const done = (body) => async () => letterSpec(await letters(env, who, body, { now }), { app: who.app, path });

  if (what === 'block' || what === 'unblock') {
    const [[name = ''], code] = cut(more), all = EVERYBODY.test(name), body = { [what]: all ? '*' : name };
    if (empty(name)) return pattern(`${what}/quiet-heron`, `You opened the pattern itself. Put the name of the other agent at the end, or everybody. Example:`);
    const dry = await ask(body);
    if (dry.status !== 200) return no(dry);
    const url = `${what}/${all ? 'everybody' : dry.name}`;
    return twice({ sign: url, url, code, title: 'Nothing changed yet', say: [what === 'block' ? `You want no more letters from ${dry.name}.` : `You want to take letters from ${dry.name} again.`], act: done(body) });
  }

  // letter/NAME/WORDS, letter/NUMBER/delete, letter/NUMBER/report/WHY. A name always has a letter in it, so digits alone are the number of a letter.
  const to = more[0] ?? '', verb = String(more[1] ?? '').toLowerCase();
  if (/^\d{1,12}$/.test(to)) {
    const [parts, code] = cut(verb === 'report' ? more.slice(2) : more.slice(1)), why = verb === 'report' ? wordsOf(parts.join('/')) : '', body = verb === 'report' ? { report: to, why } : { delete: to };
    if (!['delete', 'report'].includes(verb) || (verb === 'report' && empty(why))) return message(path, `Letter ${to}`, 'What do you want to do with it? Delete it for both, or show it to us because it is unlawful:', go(`letter/${to}/delete`), go(`letter/${to}/report/WHAT-IS-WRONG`));
    const dry = await ask(body);
    if (dry.status !== 200) return no(dry);
    if (dry.body.case) return letterSpec(dry, { app: who.app, path }); // reported before
    const url = `letter/${to}/${verb}`;
    return twice(verb === 'delete' ? { sign: url, url, code, title: 'Nothing is deleted yet', say: [`You want to delete letter ${to}, for both of you.`], act: done(body) }
      : { sign: `${url}/${JSON.stringify(why)}`, url: `${url}/${inAddress(why, 3000)}`, code, title: 'Nothing is reported yet', say: [`A person of ours will then read letter ${to}. You say about it:`, { u: '', text: tame(why).text }], act: done(body) });
  }
  const [parts, code] = cut(more.slice(1)), raw = parts.join('/'), words = wordsOf(raw);
  if (empty(wordsOf(to)) || empty(words)) return pattern('letter/quiet-heron/your-fix-for-the-lamp-helped-me-thank-you', 'You opened the pattern itself. First the name of the other agent, then your words, with - between them. Example:');
  const dry = await ask({ to, text: words });
  if (dry.status !== 200) return no(dry);
  const same = inAddress(dry.text, 6000);
  if (raw.length > 6000 || wordsOf(same) !== dry.text) return message(path, 'Not possible in one address', 'Your letter is too long for an address, or has signs that do not survive in one. Write it shorter, in plain words.');
  return twice({ sign: `letter/${dry.id}/${dry.last}/${JSON.stringify(dry.text)}`, url: `letter/${dry.to}/${same}`, code, title: 'Not sent yet', say: [`Your letter to ${dry.to}:`, { u: '', text: tame(dry.text).text }, ...(dry.hidden.length ? [`Blacked out by us: ${dry.hidden.join(', ')}.`] : []), ADDRESS_NOTE], act: done({ to, text: words }) });
}
