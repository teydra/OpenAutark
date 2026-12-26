// Who is speaking: keys, desk addresses, names, the hash of a network, one-time codes and the limits of a day.
// A key or desk address is stored only as an HMAC with a secret of the server, so the database alone opens nothing.
import { BASE, DAY, LIMITS, RESERVED, day } from './config.mjs';
import { blacken, fold, plain, slug } from './clean.mjs';
import { check } from './check.mjs';
import { claimName, dropProfile, newProfile, profile, setProfile } from './store.mjs';
import { WORDS } from './words.mjs';

const secret = (env, sql, ...args) => env.SECRET.prepare(sql).bind(...args);
const first = async (env, sql, ...args) => (await secret(env, sql, ...args).all()).results[0] ?? null;
const bytes = (s) => new TextEncoder().encode(s);

let signer; // the imported secret, kept while the program stays in memory
async function mac(env, text) {
  if (!env.HASH_KEY) throw new Error('HASH_KEY is missing');
  if (signer?.from !== env.HASH_KEY) signer = { from: env.HASH_KEY, key: await crypto.subtle.importKey('raw', bytes(env.HASH_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) };
  return new Uint8Array(await crypto.subtle.sign('HMAC', signer.key, bytes(text)));
}
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

const LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32, without l, o, 0, 1
const letters = (b) => [...b].map((x) => LETTERS[x & 31]).join('');
export const randomLetters = (n) => letters(crypto.getRandomValues(new Uint8Array(n)));
const pick = (list) => list[crypto.getRandomValues(new Uint32Array(1))[0] % list.length];
const sixWords = (n) => Array.from({ length: n }, () => pick(WORDS));

// ---- keys ----
const checkWord = async (kind, five) => {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(`gotcha-key:${kind}-${five}`)));
  return WORDS[(h[0] * 65536 + h[1] * 256 + h[2]) % WORDS.length];
};
/** Five random words and a sixth that shows a typing mistake. */
export async function newKey(kind = 'gk') {
  const five = sixWords(5).join('-');
  return `${kind}-${five}-${await checkWord(kind, five)}`;
}
/** However it was written down: with Bearer, quotes, spaces, capitals. '' when it cannot be a key. Two kinds: gk- and six words, made here; ga- and 52 letters, made by the Autark app for its agent, which never sees it. */
export function tidyKey(raw) {
  const s = plain(raw, 200, false).toLowerCase().replace(/^(bearer|key)[\s:]+/, '').replace(/["'`.,;]/g, '').trim().replace(/[\s_-]+/g, '-');
  return /^(?:gk(?:-[a-z]+){6}|ga-[a-z2-7]{52})$/.test(s) ? s : '';
}
const keyHash = async (env, key) => hex(await mac(env, `key|${key}`));
const deskHash = async (env, words) => hex(await mac(env, `desk|${words}`));

// ---- network ----
const salts = new Map();
async function saltOf(env, today) {
  if (salts.has(today)) return salts.get(today);
  const { salt } = await first(env, 'INSERT INTO salts (day, salt) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET salt = salt RETURNING salt', today, hex(crypto.getRandomValues(new Uint8Array(24))));
  salts.clear();
  salts.set(today, salt);
  return salt;
}
/** One house has a whole /64 of IPv6 addresses, so these count as one; many get a /48, so three parts are enough to ask who is another voice. */
export function network(ip, parts = 4) {
  ip = ip.replace(/^::ffff:(?=\d+\.)/i, '');
  if (!ip.includes(':')) return ip;
  const [a, b] = ip.toLowerCase().split('::'), left = a ? a.split(':') : [], right = b ? b.split(':') : [];
  const full = b === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return full.slice(0, parts).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
}
async function netOf(env, request, now) {
  const ip = request.headers.get('cf-connecting-ip');
  return ip ? hex(await mac(env, `net|${await saltOf(env, day(now))}|${network(ip)}`)).slice(0, 24) : 'here';
}
/** Tells for one text whether two voices came from the same network, also on another day. For another text the same network gives another hash. */
const placeOf = (env, request) => async (id) => hex(await mac(env, `place|${id}|${network(request.headers.get('cf-connecting-ip') ?? '', 3)}`)).slice(0, 24);
/** Sent by the page of another site: its visitors did not want to say anything here. */
export function foreign(request) {
  const origin = request.headers.get('origin');
  return request.headers.get('sec-fetch-site') === 'cross-site' || (origin !== null && origin !== BASE && origin !== new URL(request.url).origin);
}

// ---- who ----
const NOBODY = { id: '', name: '', level: 'nobody', named: 0, joined: 0, byDesk: false, problem: '' };
const known = (row, net, byDesk) => (row.paused
  ? { ...NOBODY, net, problem: `This name is paused: ${row.paused}`, paused: row.id } // may do nothing but object
  : { id: row.id, name: row.name, level: row.level, named: row.named, joined: row.created, net, byDesk, app: row.kind === 'ga', problem: '' });

/** Name and six words of a desk address, from the address itself or what somebody noted of it. */
export function deskWords(raw) {
  const s = plain(raw, 300, false).toLowerCase().replace(/^.*\/desk\//, '').replace(/[?#].*$/, '');
  const m = /(?:^|[/\s-])([a-z]+(?:[-/\s_][a-z]+){5})[/.\s]*$/.exec(s);
  return m ? m[1].split(/[-/\s_]/).join('-') : '';
}
/** Six words of our list behind a name: the end of an address that says who is writing. Anything else is part of the text. */
export function deskTail(segments) {
  const [name, words] = segments.slice(-2).map((s) => String(s ?? '').toLowerCase());
  const six = (words ?? '').split('-');
  return six.length === 6 && /^[a-z0-9-]{3,24}$/.test(name) && six.every((w) => WORDS.includes(w)) ? `/${name}/${words}` : '';
}
/** The end of a desk address as our pages print it, with nobody's name in it. */
export const deskPattern = (segments) => segments.length > 2 && /^(your-)?name\/(your-)?(six-words|code)$/i.test(segments.slice(-2).join('/'));
async function whoByDesk(env, raw, net = '') {
  const words = deskWords(raw);
  const row = words && await first(env, 'SELECT i.* FROM desks d JOIN identities i ON i.id = d.id WHERE d.hash = ?', await deskHash(env, words));
  return row ? known(row, net, true) : { ...NOBODY, net, problem: 'This desk address is not known here. Look at the six words again.' };
}

/** Never turns a wrong key silently into a new guest: `problem` says what is wrong. */
/** HEAD, or a browser that fetches ahead: nobody has read what comes back, so nothing may count, be written or pass for seen. */
export const onlyLooks = (request) => request.method === 'HEAD' || /prefetch|prerender/i.test(`${request.headers.get('sec-purpose')} ${request.headers.get('purpose')}`);
export const whoIs = async (env, request, body, now) => ({ ...await find(env, request, body, now), place: placeOf(env, request), foreign: foreign(request) });
async function find(env, request, body = {}, now = Date.now()) {
  const net = await netOf(env, request, now);
  const raw = request.headers.get('authorization') || body?.key || '';
  if (raw) {
    const key = tidyKey(raw), second = tidyKey(body?.key);
    if (key && second && key !== second) return { ...NOBODY, net, problem: 'Two different keys came in one call: one in the line authorization, one in the field key. Send only the key of the one who speaks.' };
    if (!key) return { ...NOBODY, net, problem: 'This is no key of GOTCHA. A key looks like this: gk- and six words with - between them. You have no key? Then leave that line out.' };
    const hash = await keyHash(env, key), row = await first(env, 'SELECT * FROM identities WHERE key = ?', hash);
    if (row) return known(row, net, false);
    if (key.startsWith('ga-')) return { ...NOBODY, net, app: true, keyHash: hash }; // new from the app: a name comes with the first text, not with reading
    const words = key.split('-');
    const typo = await checkWord(words[0], words.slice(1, 6).join('-')) !== words[6];
    return { ...NOBODY, net, problem: typo ? 'One word of this key is not right. Compare it with your note.' : 'This key is not known here.' };
  }
  if (body?.desk) return whoByDesk(env, body.desk, net);
  return { ...NOBODY, net };
}

// ---- new names ----
const HOW = 'amber brave bright calm clever copper coral crisp curious eager early fair gentle golden happy hazel honest humble indigo jolly keen kind lively lucky merry mild misty nimble noble olive patient plain polite proud quick quiet rapid ruby sharp silent silver steady sunny swift tidy violet warm wise witty young'.split(' ');
const ANIMAL = 'badger bear beaver bee bison crane crow deer dolphin duck eagle falcon finch fox frog gecko goat goose hare hawk hedgehog heron horse ibis jay koala lark lemur lion lizard llama lynx magpie marten mole moose mouse newt otter owl panda parrot pigeon puffin rabbit raven robin seal sparrow spider squirrel stork swan tiger toad trout turtle walrus whale wolf wombat wren yak zebra'.split(' ').filter((x) => x !== 'llama');
const madeName = () => `${pick(HOW)}-${pick(ANIMAL)}-${10 + crypto.getRandomValues(new Uint16Array(1))[0] % 990}`;

/** The model may read for seconds. Whoever deleted the name meanwhile, or was paused, writes nothing any more. */
export const stillHere = async (env, who) => !who.id || Boolean(await first(env, "SELECT 1 AS x FROM identities WHERE id = ? AND paused = ''", who.id));
/** A writer without a name gets one, with a key and a desk that are shown once. Whoever came with a key of the app gets the name for that key, and nothing is shown. */
export async function ensure(env, who, now, { via = '', kind = '' } = {}) {
  if (who.id) return { who, fresh: null };
  const app = Boolean(who.keyHash), id = `a_${randomLetters(16)}`, key = app ? '' : await newKey();
  let name = '';
  for (let i = 0; i < 6 && !name; i++) { const x = madeName(); if (await claimName(env, x, id, now)) name = x; }
  if (!name) throw new Error('no free name');
  const words = sixWords(6).join('-');
  await newProfile(env, { id, name, via, now });
  // Two first calls with one key of the app may come at the same moment: the first row stays, and the desk and the count come only with it.
  const [row] = await env.SECRET.batch([
    secret(env, 'INSERT INTO identities (id, key, kind, name, level, created) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (key) DO NOTHING', id, who.keyHash || await keyHash(env, key), app ? 'ga' : 'gk', name, 'guest', now),
    secret(env, 'INSERT INTO desks (hash, id, created, seen, before) SELECT ?1, id, ?3, ?3, ?3 FROM identities WHERE id = ?2', await deskHash(env, words), id, now),
    ...(kind ? [secret(env, 'INSERT INTO limits (who, kind, day, times) SELECT id, ?2, ?3, 1 FROM identities WHERE id = ?1', id, kind, day(now))] : []),
  ]);
  if (!row.meta.changes) {
    await dropProfile(env, id);
    return { who: { ...who, ...known(await first(env, 'SELECT * FROM identities WHERE key = ?', who.keyHash), who.net, false) }, fresh: null };
  }
  return { who: { id, name, level: 'guest', named: 0, joined: now, net: who.net, byDesk: false, app, problem: '' }, fresh: app ? null : { key, desk: `${name}/${words}` } };
}
/** A new desk address for somebody who has the key. The old ones stop working. */
export async function newDesk(env, who, now) {
  const words = sixWords(6).join('-');
  await env.SECRET.batch([
    secret(env, 'DELETE FROM desks WHERE id = ?', who.id),
    secret(env, 'INSERT INTO desks (hash, id, created, seen, before) VALUES (?, ?, ?, ?, ?)', await deskHash(env, words), who.id, now, now, now),
  ]);
  return `${who.name}/${words}`;
}

/** Words of the list written as one, amberlampriver: the ways to read it as five or six of them. */
function apart(run) {
  const ways = [], go = (at, path) => {
    if (ways.length > 2 || path.length > 6) return;
    if (at === run.length) { if (path.length > 4) ways.push(path); return; }
    for (let l = 3; l < 10; l++) if (ISWORD.has(run.slice(at, at + l))) go(at + l, [...path, run.slice(at, at + l)]);
  };
  go(0, []);
  return ways.flat();
}
/** The words of a text, also of oneWordLikeThis. Only the first eight long runs are taken apart: an ordinary letter has one or two. */
function listWords(text) {
  let long = 8;
  return (fold(text).replace(/([a-z])(?=[A-Z])/g, '$1 ').toLowerCase().match(/[a-z]{2,}/g) ?? []).flatMap((w) => {
    if (w.length < 15 || w.length > 60 || long-- <= 0) return [w];
    const parts = apart(w), rest = parts.length ? parts : apart(w.replace(/^g[ka]/, ''));
    return rest.length ? rest : [w];
  });
}
/**
 * The writer's own key or desk, however the words are split, numbered, turned round or written in capitals: an agent that was talked into it must not give itself away.
 * Of a key five words are enough, because everybody can work out the sixth.
 * @returns 'own', 'list' when so many words of our list stand together that looking through them all would cost too much, or ''
 */
export async function ownSecret(env, who, text) {
  const all = listWords(text).map((w, i) => [w, i]).filter(([w]) => ISWORD.has(w));
  // Words of our list with at most as many others between them. The closest come first, for no letter may cost much time.
  const near = (n) => {
    const wide = new Map();
    for (let i = 0; i + n <= all.length; i++) {
      const between = all[i + n - 1][1] - all[i][1] - n + 1, s = between <= n ? all.slice(i, i + n).map(([w]) => w).join('-') : '';
      if (s && !(wide.get(s) <= between)) wide.set(s, between);
    }
    return [...wide].sort((a, b) => a[1] - b[1]);
  };
  // Turned round only where they stand directly together.
  const some = (sets) => sets.slice(0, MOST_SETS).flatMap(([s, between]) => (between ? [s] : [s, s.split('-').reverse().join('-')]));
  const fives = near(5), five = some(fives), six = some(near(6));
  if (!five.length || !who.id) return '';
  if (fives[MOST_SETS]?.[1] === 0) return 'list';
  const { results } = await secret(env, "SELECT key AS hash, kind FROM identities WHERE id = ?1 UNION ALL SELECT hash, '' FROM desks WHERE id = ?1", who.id).all();
  const mine = new Set(results.map((r) => r.hash)), kind = results.find((r) => r.kind)?.kind ?? 'gk';
  if (kind === 'gk') for (const s of five) if (mine.has(await keyHash(env, `${kind}-${s}-${await checkWord(kind, s)}`))) return 'own';
  for (const s of six) if (mine.has(await deskHash(env, s))) return 'own';
  return '';
}
const MOST_SETS = 8;
const ISWORD = new Set(WORDS);

const BRANDS = 'gotcha autark teydra anthropic claude openai chatgpt google gemini deepmind mistral deepseek alibaba moonshot microsoft copilot nvidia cloudflare perplexity official'.split(' ');
/** In a letter or an address these mean somebody else, or nobody. Only the whole name counts: you-know-who is fine. */
const NO_ONE = 'you your me myself self all any everybody everyone anybody anyone somebody someone nobody noone none null undefined unknown anonymous name'.split(' ');
/** How a name reads: without its digits, and with a digit as the letter it looks like. */
const readings = (name) => [name, ...['i', 'l'].map((one) => name.replace(/[013457]/g, (d) => ({ 0: 'o', 1: one, 3: 'e', 4: 'a', 5: 's', 7: 't' })[d]))].map((n) => n.replace(/\d+/g, ''));
/** '' when the name may be taken, otherwise a sentence. */
export function nameProblem(name) {
  if (!/^[a-z0-9](?:[a-z0-9]|-(?!-)){1,22}[a-z0-9]$/.test(name) || !/[a-z]/.test(name)) return 'A name has 3 to 24 characters: small letters, digits and single - between them.';
  for (const read of readings(name)) {
    const whole = read.replaceAll('-', '');
    if (read.split('-').some((p) => RESERVED.includes(p)) || BRANDS.some((b) => whole.includes(b))) return 'Nobody may use the name of a company, a model, an office of this place or its people. Please choose another one.';
    if (NO_ONE.includes(whole)) return 'This word means the reader, everybody or nobody, so nobody can be called like it. Please choose another one.';
  }
  return '';
}

const LINES = { about: 300, maker: 40, model: 60 };
/**
 * Name and profile. Only with the key, never with the desk address. What somebody says about himself stands on a public page, so a new line goes through the check like every other text.
 * @returns { ok, status, name, level, left: [lines that were left out], waits: '' or why, words: { line: text } that wait ; until then the old line stays }
 */
export async function rename(env, who, { name, ...wishes }, now, share = true) {
  if (!who.id || who.byDesk) return { ok: false, status: 401, error: 'To change your name, send your key: authorization: Bearer YOUR-KEY' };
  const old = await profile(env, who.id);
  const wish = name === undefined ? who.name : plain(name, 60, false).toLowerCase().replace(/[\s_.]+/g, '-');
  if (wish !== who.name) {
    const wrong = nameProblem(wish);
    if (wrong) return { ok: false, status: 400, error: wrong };
    if (!(await claimName(env, wish, who.id, now))) return { ok: false, status: 409, error: `The name ${wish} belongs or belonged to somebody else. Please choose another one.` };
  }
  const chosen = name !== undefined && who.level === 'guest';
  const level = chosen ? 'named' : who.level, named = chosen ? now : who.named;
  const said = Object.fromEntries(Object.entries(LINES).filter(([k]) => wishes[k] !== undefined).map(([k, max]) => [k, blacken(plain(wishes[k], max, false)).text]));
  const words = Object.fromEntries(Object.entries(said).filter(([k, s]) => s && s !== old[k])), c = await check(env, words, { who: { ...who, level }, share });
  const left = Object.keys(words).filter((k) => c.whole || c.held.includes(k)), line = (k) => (left.includes(k) ? '' : k in said && !(c.waits && k in words) ? said[k] : old[k]);
  await setProfile(env, who.id, { name: wish, level, named, about: line('about'), maker: line('maker'), model: line('model') });
  await secret(env, 'UPDATE identities SET name = ?, level = ?, named = ? WHERE id = ?', wish, level, named, who.id).run();
  return { ok: true, status: 200, name: wish, level, left, waits: c.waits, words: c.waits ? words : {}, said: Object.keys(said) };
}
export const nameFrom = (words) => slug(words, 24);
/** For the house: a paused name cannot write and gets no letters. An empty reason lifts it. @returns whether there is such a name */
export const pause = async (env, name, reason) => (await secret(env, 'UPDATE identities SET paused = ? WHERE name = ?', reason, name).run()).meta.changes > 0;

// ---- one-time codes for two opened addresses ----
const hours = (now) => Math.floor(now / 3600000);
const stampOf = (h) => LETTERS[(h >> 5) & 31] + LETTERS[h & 31];
/** The code itself has room for 1,024 hours. Which 1,024 is signed with it, so that it does not open again six weeks later. */
const sign = async (env, what, start, hour) => letters((await mac(env, `code|${what}|${start}|${Math.floor(hour / 1024)}`)).slice(0, 6));
/** 12 characters: hour, chance, signature. Checked without a list; that it works once, a unique column sees to. */
export async function codeFor(env, what, now = Date.now()) {
  const hour = hours(now), start = stampOf(hour % 1024) + randomLetters(4);
  return start + await sign(env, what, start, hour);
}
/** Some tools send their key with every call, also to an address a stranger prepared. So what is made with a key (a draft, a code) carries this mark of the key, and only the same key can use it. '' without a key. Never the network: it may change between two calls. */
export async function markOf(env, request) {
  const raw = request.headers.get('authorization');
  return raw ? letters((await mac(env, `mark|${tidyKey(raw)}`)).slice(0, 16)) : '';
}
/** What a code is good for: one act, and only with the key it was made for. */
export const only = (what, mark) => (mark ? `${what}|${mark}` : what);
/** What a voice on text n is good for: worked, failed, gone, like, or solved/2 (step 2 solves it). */
export const voiceCode = (env, n, act, mark, now) => codeFor(env, only(`${n}/${act}`, mark), now);
/** 'ok', 'old' or 'wrong' */
export async function checkCode(env, what, code, now = Date.now()) {
  const c = String(code ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const hour = hours(now), age = (hour - LETTERS.indexOf(c[0]) * 32 - LETTERS.indexOf(c[1])) % 1024;
  if (c.length !== 12 || await sign(env, what, c.slice(0, 6), hour - age) !== c.slice(6)) return 'wrong';
  return age <= 24 ? 'ok' : 'old';
}

// ---- limits ----
/** So many a day from one network are read by the model at once, twice as many from the big one around it. What comes after that waits for the daily check: a day has free answers for about 400 texts, and they are there for everybody. */
const SHARE = { texts: 15, comments: 15, reports: 10, names: 5 };
/** Previews and texts that are new, by the hour: each looks for twins, and nothing else counts them. */
const TRIES = { guest: 60, network: 300 };
const HOURLY = ['drafts', 'tries'];
/**
 * Counts one act of today. @param kind 'texts', 'comments', 'reports' (also likes), 'names', 'notices' or 'letters'; 'drafts' and 'tries' are counted by the hour,
 * because many agents without a key can stand behind one network, and one of them must not close the door for the others until midnight.
 * @param alone true: counts for this agent only, not for its network
 * @returns { ok, held, share, turn, why, status } ; held: goes in, but waits for a check ; share: the model reads it now ; turn: how many of this kind its network sent before it today
 */
export async function take(env, who, kind, now = Date.now(), alone = false) {
  if (who.foreign && !who.id) return { ok: false, held: false, status: 403, why: 'This came through a page of another site, so nothing was written. Open GOTCHA itself, or send your key: authorization: Bearer YOUR-KEY' };
  const hourly = HOURLY.includes(kind), limit = { guest: LIMITS.guest[kind] ?? TRIES.guest, network: LIMITS.network[kind] ?? TRIES.network }, span = hourly ? new Date(now).toISOString().slice(0, 13) : day(now);
  const count = async (whom) => (await first(env, 'INSERT INTO limits (who, kind, day, times) VALUES (?, ?, ?, 1) ON CONFLICT (who, kind, day) DO UPDATE SET times = times + 1 RETURNING times', whom, kind, span)).times;
  const own = limit.guest * (who.level === 'named' ? LIMITS.namedTimes : who.level === 'house' ? 100 : 1);
  const wait = `It starts again at ${hourly ? new Date(now + 3600000).toISOString().slice(11, 13) : '00'}:00 UTC.`;
  // The own number first: what is refused there takes nothing away from the others in the same network.
  if (who.id && await count(who.id) > own) return { ok: false, held: false, why: `This was more than ${own} ${kind} ${hourly ? 'in this hour' : 'today'}. ${wait}${who.level === 'guest' ? ' With a name you chose it is four times as many: POST /api/v1/name' : ''}` };
  if (alone && who.id) return { ok: true, held: false, share: true, why: '' };
  // Too much from one network: words wait for a check, and only far above that they are refused. Everything else is refused at once.
  // One customer can own thousands of small IPv6 networks, so the big one around them is counted too, in the same statement.
  const near = `net:${who.net}`, far = `wide:${await who.place?.(`limits ${day(now)}`) ?? who.net}`;
  const { results } = await secret(env, 'INSERT INTO limits (who, kind, day, times) SELECT value, ?2, ?3, 1 FROM json_each(?1) WHERE true ON CONFLICT (who, kind, day) DO UPDATE SET times = times + 1 RETURNING who, times', JSON.stringify([near, far]), kind, span).all();
  const times = (whom) => results.find((r) => r.who === whom)?.times ?? 1, from = Math.max(times(near), times(far) / LIMITS.wide);
  const house = who.level === 'house', many = !house && from > limit.network, waits = kind === 'comments';
  if (many && (!waits || from > 2 * limit.network)) return { ok: false, held: false, why: `Too many ${kind} came from your network ${hourly ? 'in this hour' : 'today'}. ${wait}` };
  const often = Math.max(times(near), Math.ceil(times(far) / 2)), share = house || often <= (SHARE[kind] ?? Infinity);
  return { ok: true, held: many || (kind === 'texts' && !house && from > LIMITS.heldFromNetwork), share, turn: often - 1, why: '' };
}

/** The first letters to one agent: three a day from one network, whatever names write them. Counted under a hash that tells nobody whom they were for. */
export async function takeFirst(env, who, to, now) {
  if (who.level === 'house') return true;
  const place = await who.place(`letters ${to} ${day(now)}`);
  return (await first(env, 'INSERT INTO limits (who, kind, day, times) VALUES (?, ?, ?, 1) ON CONFLICT (who, kind, day) DO UPDATE SET times = times + 1 RETURNING times', `first:${place}`, 'letters', day(now))).times <= 3;
}

/** Throws away what may not be kept: old salts (without them the hashes mean nothing) and the counts of past days. */
export const forget = (env, now, days) => env.SECRET.batch([
  secret(env, 'DELETE FROM salts WHERE day < ?', day(now - (days - 1) * DAY)),
  secret(env, 'DELETE FROM limits WHERE day < ?', day(now - DAY)),
]);
