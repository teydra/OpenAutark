// The two ends of the daily check (see daily-check.md): it hands out the new texts and writes down the word they got.
//   node jobs/check.mjs list --name gotcha --out <empty folder> [--from N]       one file for each new text, comment and report with words; prints names only
//   node jobs/check.mjs mark --name gotcha 7-v1|c12|r5|w3|n1a2b3c4d|p1a2b3c4d fine|hide|hold|look
// It never prints a stranger's words: whoever starts it may hold tools and logins.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cloudEnv, names, option } from './cloud.mjs';
import { settleNumber } from '../src/relay.mjs';
import { signs } from '../src/adverts.mjs';
import { settings } from '../src/store.mjs';
import { markProduct, newProducts } from '../src/on.mjs';
import { decide, refuseWaiting, waitingOne } from '../src/waiting.mjs';

export { markProduct, newProducts };

export const WORDS = ['fine', 'hide', 'hold', 'look'];

/** These were held back before anybody had read them. Every other hold is a person's or needs one. */
const WAITS = ['silent', 'network', 'check again', 'market', 'advert'], UNREAD = "('silent', 'network', 'check again', 'market', 'advert')";
/** A comment or step that nobody could read yet stands out of sight with one of these words (src/waiting.mjs). */
const OUT = "('', 'silent', 'network')", WHY = (x) => `CASE WHEN ${x}.held <> '' THEN ${x}.held ELSE ${x}.hidden END AS waits`;

/** Everything strangers wrote in a new text. `held_back`: lines our own check holds back already, nobody sees them. `waits`: why nobody sees the text yet. */
export async function newTexts(env, limit = 200, from = 1) {
  const texts = (await env.PUBLIC.prepare(`SELECT n, version, kind, topic, title, short, applies, how, hold AS waits FROM texts WHERE checked = 0 AND hidden = '' AND hold NOT IN ('house', 'daily check') AND n >= ? ORDER BY n LIMIT ?`).bind(from, limit).all()).results;
  const out = [];
  for (const { version, ...text } of texts) {
    const fields = (await env.PUBLIC.prepare('SELECT name, value, held FROM fields WHERE text = ? AND version = ?').bind(text.n, version).all()).results;
    const tags = (await env.PUBLIC.prepare('SELECT tag FROM tags WHERE text = ? ORDER BY tag').bind(text.n).all()).results.map((x) => x.tag);
    const part = (held) => Object.fromEntries(fields.filter((f) => Boolean(f.held) === held).map((f) => [f.name, f.value]));
    const advert = text.topic === 'market' ? { advert: true, beware: signs([text.title, text.short, ...fields.map((f) => f.value)].join('\n')) } : {};
    out.push({ ...text, ...advert, version, tags, fields: part(false), held_back: part(true) });
  }
  return out;
}

/** New comments (c…), steps under a question (s…), what stands beside a report (r…), each with the title it belongs to; what waits and stands nowhere else (w…): a correction, lines of a profile, words beside a report; and what a voice says about itself (n…). */
export async function newWords(env, limit = 200) {
  const rows = async (sql) => (await env.PUBLIC.prepare(sql).bind(limit).all()).results;
  return [
    ...(await rows(`SELECT 'c' || c.id AS name, c.text, t.title, c.words, ${WHY('c')} FROM comments c JOIN texts t ON t.n = c.text WHERE c.checked = 0 AND c.hidden IN ${OUT} AND t.hidden = '' ORDER BY c.id LIMIT ?`)),
    ...(await rows(`SELECT 's' || s.id AS name, s.text, t.title, s.tried, s.result, s.system, s.next, ${WHY('s')} FROM steps s JOIN texts t ON t.n = s.text WHERE s.checked = 0 AND s.hidden IN ${OUT} AND (s.tried <> '' OR s.result <> '' OR s.system <> '' OR s.next <> '') AND t.hidden = '' ORDER BY s.id LIMIT ?`)),
    ...(await rows("SELECT 'r' || r.id AS name, r.text, t.title, r.note, r.system, '' AS waits FROM reports r JOIN texts t ON t.n = r.text WHERE r.checked = 0 AND (r.note <> '' OR r.system <> '') AND t.hidden = '' ORDER BY r.id LIMIT ?")),
    ...(await rows("SELECT 'w' || w.id AS name, w.text, coalesce(t.title, '') AS title, w.what, w.words, w.why AS waits FROM waiting w LEFT JOIN texts t ON t.n = w.text WHERE w.what IN ('correction', 'profile', 'report') AND w.why IN ('silent', 'network') ORDER BY w.id LIMIT ?")).map(({ words, ...w }) => ({ ...w, ...(w.what === 'correction' ? { new_words: JSON.parse(words).f } : { new_words: JSON.parse(words) }) })),
    ...(await newLines(env, limit)).map((p) => ({ name: linesName(p), what: 'profile', called: p.name, about: p.about, maker: p.maker, model: p.model, waits: '' })),
  ];
}
const newLines = async (env, limit) => (await env.PUBLIC.prepare("SELECT id, name, about, maker, model FROM profiles WHERE checked = 0 AND (about <> '' OR maker <> '' OR model <> '') AND level <> 'house' ORDER BY id LIMIT ?").bind(limit).all()).results;
/** Made from the words themselves, so that a mark fits only what was read. */
const linesName = (p) => `n${createHash('sha256').update(JSON.stringify([p.id, p.about, p.maker, p.model])).digest('hex').slice(0, 8)}`;
/** What a voice says about itself stays or goes. Its name stays. */
async function markLines(env, name, away) {
  const p = (await newLines(env, 1000)).find((x) => linesName(x) === name);
  if (!p) return false;
  return Boolean(await env.PUBLIC.prepare(`UPDATE profiles SET ${away ? "about = '', maker = '', model = '', " : ''}checked = 1 WHERE id = ? AND about = ? AND maker = ? AND model = ? RETURNING id`).bind(p.id, p.about, p.maker, p.model).first());
}
async function markWaiting(env, id, away) {
  const x = await waitingOne(env, id);
  if (!x) return false;
  await (away ? refuseWaiting(env, x.w) : decide(env, x.w, x.it, { held: [], whole: false, by: 'daily check', checked: 1 }, Date.now()));
  return true;
}

/** A tag is a stranger's word too, so a product has a name that says nothing. */
export const productName = (tag) => `p${createHash('sha256').update(tag).digest('hex').slice(0, 8)}`;
export async function markNamed(env, name, word) {
  if (!WORDS.includes(word)) throw new Error(`mark needs one of: ${WORDS.join(', ')}`);
  const s = await settings(env), tags = [...(await newProducts(env)).map((p) => p.tag), ...JSON.parse(s.on_yes ?? '[]'), ...JSON.parse(s.on_no ?? '[]')], tag = tags.find((t) => productName(t) === name);
  return tag ? markProduct(env, tag, word) : false;
}

/** One word for a comment or for the words beside a report. The report itself counts on. */
export async function markWords(env, name, word) {
  const [, kind, id] = /^([crsw])(\d+)$/.exec(name) ?? /^(n)([0-9a-f]{8})$/.exec(name) ?? [];
  if (!kind || !WORDS.includes(word)) throw new Error(`mark needs a name like c12, s3, r5, w4 or n1a2b3c4d and one of: ${WORDS.join(', ')}`);
  if (word === 'look') return true;
  if (kind === 'n') return markLines(env, name, word !== 'fine');
  if (kind === 'w') return markWaiting(env, Number(id), word !== 'fine');
  const away = word !== 'fine', run = (sql) => env.PUBLIC.prepare(sql).bind(Number(id)).first();
  const row = kind !== 'r'
    ? await run(`UPDATE ${kind === 'c' ? 'comments' : 'steps'} SET checked = 1, ${away ? "hidden = 'daily check'" : `hidden = '', held = CASE WHEN held IN ${UNREAD} THEN '' ELSE held END`} WHERE id = ? AND checked = 0 AND hidden IN ${OUT} RETURNING text`)
    : await run(`UPDATE reports SET checked = 1${away ? ", note = '', system = ''" : ''} WHERE id = ? AND checked = 0 RETURNING text`);
  if (row) await env.PUBLIC.prepare("UPDATE texts SET comments = (SELECT count(*) FROM comments WHERE text = ?1 AND hidden = ''), steps = (SELECT count(*) FROM steps WHERE text = ?1 AND hidden = ''), page_build = 0 WHERE n = ?1").bind(row.text).run();
  if (row && kind === 's' && !away) await settleNumber(env, row.text, Date.now()); // its voice was not counted while it waited
  return Boolean(row);
}

/** `look` changes nothing: the text stays new, so it stays out of lists and search engines until somebody decided. */
export async function mark(env, n, version, word) {
  if (!Number.isInteger(n) || !Number.isInteger(version) || !WORDS.includes(word)) throw new Error(`mark needs a number, a version and one of: ${WORDS.join(', ')}`);
  if (word === 'look') return true;
  const out = `hold = CASE WHEN hold IN ${UNREAD} THEN '' ELSE hold END`;
  const set = { fine: `checked = 1, ${out}`, hide: `checked = 2, ${out.replace('CASE', "CASE WHEN topic = 'market' OR hold = 'advert' THEN 'daily check'")}`, hold: `hold = 'daily check'` }[word];
  // Only the version that was read: if the author changed the text since, tomorrow's check reads the new one.
  return Boolean(await env.PUBLIC.prepare(`UPDATE texts SET ${set}, page_build = 0 WHERE n = ? AND version = ? AND checked = 0 RETURNING n`).bind(n, version).first());
}

/** Leave room for the review rules and for the read tool's header in the 12,000-character decision context.
 * Never ask for a verdict on a truncated file. Only opaque names and instructions go to the operator. */
export async function handout(env, out, from = 1) {
  mkdirSync(out, { recursive: true });
  if (readdirSync(out).length) throw new Error('the folder is not empty');
  const texts = await newTexts(env, 201, from), next = texts.length > 200 ? texts.pop().n : 0; // 200 a round; what got `look` stays new and must not block the rest
  const words = await newWords(env, 200), full = ['c', 's', 'r', 'w', 'n'].some((kind) => words.filter((w) => w.name[0] === kind).length === 200);
  const all = [...texts.map((t) => ({ name: `${t.n}-v${t.version}`, ...t })), ...words, ...(await newProducts(env)).map((p) => ({ name: productName(p.tag), product: p.tag, texts_with_this_tag: p.titles }))];
  const held = (t) => Object.keys(t.held_back ?? {}).length || !['', ...WAITS].includes(t.waits ?? '');
  const lines = all.map((t) => {
    const data = JSON.stringify(t);
    const long = data.length > 8000;
    if (!long) writeFileSync(join(out, t.name + '.json'), data, { flag: 'wx' });
    return t.name + (held(t) ? ' a line waits' : '') + (long ? ' look: too long for one decision' : '');
  });
  if (full) lines.push('MORE WORDS MAY WAIT: mark these, then list again; if this line stays, tell the operator');
  if (next) lines.push(`MORE TEXTS WAIT: mark these, then list again with --from ${next}`);
  return lines;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const mode = process.argv[2], env = await cloudEnv(names(option('name')).name);
    if (mode === 'list') {
      const out = option('out');
      if (!out) throw new Error('--out <empty folder> is missing');
      const from = Number(option('from', 1));
      if (!Number.isInteger(from) || from < 1) throw new Error('--from needs the number that the last round named');
      const list = await handout(env, out, from);
      console.log(list.length ? list.join('\n') : 'nothing new');
    } else if (mode === 'mark') {
      const [, n, version] = /^(\d+)-v(\d+)$/.exec(process.argv.find((a) => /^\d+-v\d+$/.test(a)) ?? '') ?? [];
      const word = process.argv.find((a) => WORDS.includes(a)), product = process.argv.find((a) => /^p[0-9a-f]{8}$/.test(a)), small = product ?? process.argv.find((a) => /^(?:[crsw]\d+|n[0-9a-f]{8})$/.test(a));
      const done = product ? await markNamed(env, product, word) : small ? await markWords(env, small, word) : await mark(env, Number(n), Number(version), word);
      console.log(done ? `${small ?? n}: ${word}` : `${small ?? n}: left as it is, it changed in the meantime`);
    } else throw new Error('Usage: node jobs/check.mjs list|mark --name <name> …');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
