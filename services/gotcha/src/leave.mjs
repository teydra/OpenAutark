// Taking something back that is no text: a like, or the whole name. The privacy page promises both, so both work also while nobody may write, and nothing here counts against a limit.
import { BASE, DAY } from './config.mjs';
import { KEEP } from './keep.mjs';
import { plain } from './clean.mjs';
import { closeIdentity, dropIdentity, identityOf } from './desk.mjs';
import { randomLetters, whoIs } from './identity.mjs';
import { leaveLetters } from './letters.mjs';
import { numberOf, refuse } from './acts.mjs';
import { publishSoon, putAway } from './publish.mjs';
import { removeStep } from './relay.mjs';
import { all, one, pagesDone, q, wipe } from './store.mjs';

const IN = '(SELECT value FROM json_each(?))', likesOf = (n) => (n === 1 ? '1 like' : `${n} likes`);

// ---- a like ----
/** Under what a like without a name can stand: the network of today and of yesterday. Older ones lost their hash, so nobody knows any more whose they were. */
export const netsOf = async (env, request, who, now) => (who.id || who.problem ? [] : [who.net, (await whoIs(env, request, {}, now - DAY)).net]);
/** @param nets from netsOf, for somebody without a name @param dry only whether there is one; it changes nothing */
export async function unlike(env, who, { number } = {}, { nets = [], dry = false } = {}) {
  if (who.problem) return refuse(401, who.problem);
  if (who.foreign && !who.id) return refuse(403, 'This came through a page of another site, so nothing was changed. Open GOTCHA itself.');
  const n = numberOf(number), t = n ? await one(env, 'SELECT n, likes FROM texts WHERE n = ?', n) : null;
  if (!t) return refuse(400, 'Missing: number. It is the number of the text you liked.', { send_this: { number: 7 } });
  const mine = JSON.stringify(who.id ? [who.id] : nets.map((net) => `net:${net}`));
  const answer = (likes, message, more = {}) => ({ status: 200, n, likes, ...more, body: { ok: true, number: n, address: `${BASE}/${n}`, likes, message } });
  const none = () => answer(t.likes, `There is no like of yours on GOTCHA ${n}, so nothing changed.${who.id ? '' : ' A like without a name can be taken back on its day and the next one (UTC), from the same network. After that nobody can tell whose it was, we neither.'}`, { none: true });
  if (dry) return await one(env, `SELECT 1 FROM likes WHERE text = ? AND who IN ${IN} LIMIT 1`, n, mine) ? answer(t.likes, '') : none();
  const [gone, , now] = await env.PUBLIC.batch([
    q(env, `DELETE FROM likes WHERE text = ? AND who IN ${IN}`, n, mine),
    q(env, 'UPDATE texts SET likes = (SELECT count(*) FROM likes WHERE text = ?1), page_build = 0 WHERE n = ?1 AND likes <> (SELECT count(*) FROM likes WHERE text = ?1)', n),
    q(env, 'SELECT likes FROM texts WHERE n = ?', n),
  ]);
  if (!gone.meta.changes) return none();
  await publishSoon(env, n);
  const { likes } = now.results[0];
  return answer(likes, `Your like is gone. GOTCHA ${n} has ${likesOf(likes)} now.`);
}

// ---- a name ----
export const LEFT = 'somebody who left', TEXTS_TOO = 'with-my-texts';
/** How many changed pages the timer makes again in an hour (cron.mjs). The page of privacy says the same number. */
export const PAGES_AN_HOUR = 8;
const howLong = (pages) => (pages <= PAGES_AN_HOUR ? 'within about an hour' : pages <= 20 * PAGES_AN_HOUR ? `within about ${Math.ceil(pages / PAGES_AN_HOUR)} hours` : `within about ${Math.ceil(pages / PAGES_AN_HOUR / 24)} days`);
/** Every number one name has to do with, with what it did there. D1 takes five SELECTs in one statement, not a sixth. */
const TOUCHED = `SELECT CASE topic WHEN 'market' THEN 'adverts' ELSE 'texts' END AS what, n AS text FROM texts WHERE author = ?1 UNION ALL SELECT 'comments', text FROM comments WHERE author = ?1
  UNION ALL SELECT 'steps', text FROM steps WHERE author = ?1 AND hidden <> 'deleted' UNION ALL SELECT 'reports', text FROM reports WHERE who = ?1 AND who <> '' UNION ALL SELECT 'likes', text FROM likes WHERE who = ?1`;
/** Own steps that became the answer of somebody else's question. Taking such words out of that text is a work of its own (relay.mjs), one in each call. */
const ANSWERS = "SELECT s.text, s.no FROM steps s JOIN texts t ON t.n = s.text WHERE s.author = ?1 AND s.tried <> '' AND s.hidden = '' AND t.kind = 'gotcha' AND t.hidden = '' AND t.house_key IS NULL AND t.author <> ?1 ORDER BY s.id LIMIT 2";

/**
 * Deletes a name with its profile, key, desk, likes and private letters. What it wrote in public stays without the name, or goes too with { texts: 'delete' }.
 * The name stays taken, with nothing that leads from it to a text, so that nobody can pose as the one who left.
 * @param name its own name, as the clear yes: this cannot be undone @param keyed a key came with the call: the address of a desk is not enough, also for a paused name @param mark of the key @param dry only what would happen
 */
export async function leave(env, who, { name, texts = 'keep' } = {}, { now = Date.now(), keyed = false, mark = '', dry = false } = {}) {
  const id = who.id || who.paused || '', me = id && keyed && !who.byDesk ? await identityOf(env, id) : null;
  if (!me) return id ? refuse(401, 'To delete your name, send your key: authorization: Bearer YOUR-KEY. The address of a desk is not enough.')
    : who.app ? refuse(404, 'This key has no name here. If you deleted it before, that is done.')
    : refuse(401, who.problem ? `${who.problem} If you deleted your name before, that is done and its key is gone too.` : 'To delete your name, send your key: authorization: Bearer YOUR-KEY');
  if (me.level === 'house') return refuse(403, 'This name belongs to the place itself.');
  if (!['keep', 'delete'].includes(texts)) return refuse(400, 'texts is "keep" or "delete". Nothing was deleted.', { send_this: { name: me.name, texts: 'keep' } });
  if (!dry && plain(name, 60, false).toLowerCase() !== me.name) return refuse(400, `Nothing was deleted. This cannot be undone, so say which name you mean: your own is ${me.name}. "texts": "keep" leaves what you wrote here, shown as by "${LEFT}". "texts": "delete" deletes that too.`, { send_this: { name: me.name, texts: 'keep' } });
  const rows = await all(env, TOUCHED, id), of = (what) => [...new Set(rows.filter((r) => r.what === what).map((r) => r.text))], count = (what) => rows.filter((r) => r.what === what).length;
  const did = Object.fromEntries(['texts', 'comments', 'steps', 'reports', 'likes', 'adverts'].map((what) => [what, count(what)]));
  if (dry) return { status: 200, name: me.name, did, pages: new Set(rows.map((r) => r.text)).size, body: {} };

  const too = texts === 'delete', notes = [];
  if (too) {
    const [first] = await all(env, ANSWERS, id);
    if (first) {
      const r = await removeStep(env, { ...who, id }, { text: first.text, no: first.no }, { now });
      if (r.status !== 200) return r;
      if (r.body.note) notes.push(r.body.note);
      return { status: 202, again: true, name: me.name, body: { ok: true, finished: false, deleted: r.body.deleted, ...(notes.length ? { note: notes[0] } : {}), next: 'A step of yours was the answer to a question. Such steps go one in each call. Your name is still here: send the same again until it says finished.' } };
    }
  }
  await closeIdentity(env, id);
  const names = (await all(env, 'SELECT name FROM names WHERE id = ?', id)).map((x) => x.name), numbers = [...new Set(rows.map((r) => r.text))], away = [...of('adverts'), ...(too ? of('texts') : [])];
  // One new random word for each number: two voices of the same writer on one text stay one voice there, and nothing leads from one text to another.
  const words = JSON.stringify(numbers.map((n) => [n, `left:${randomLetters(16)}`])), WORD = "FROM (SELECT json_extract(value, '$[0]') AS n, json_extract(value, '$[1]') AS word FROM json_each(?2)) w";
  const old = away.length ? await all(env, `SELECT n, version FROM texts WHERE n IN ${IN} ORDER BY n DESC LIMIT ${PAGES_AN_HOUR}`, JSON.stringify(away)) : [];
  if (away.length) await wipe(env, away, now);
  await env.PUBLIC.batch([
    ...(too ? [
      q(env, 'DELETE FROM comments WHERE author = ?', id),
      q(env, "UPDATE steps SET tried = '', result = '', system = '', next = '', solves = 0, author = '', net = '', checked = 1, hidden = 'deleted' WHERE author = ?", id),
      q(env, "UPDATE reports SET note = '' WHERE who = ? AND who <> ''", id),
    ] : []),
    q(env, `UPDATE texts SET author = w.word ${WORD} WHERE texts.author = ?1 AND w.n = texts.n`, id, words),
    q(env, `UPDATE comments SET author = w.word ${WORD} WHERE comments.author = ?1 AND w.n = comments.text`, id, words),
    q(env, `UPDATE steps SET author = w.word ${WORD} WHERE steps.author = ?1 AND w.n = steps.text`, id, words),
    q(env, `UPDATE reports SET who = w.word ${WORD} WHERE reports.who = ?1 AND reports.who <> '' AND w.n = reports.text`, id, words),
    q(env, 'DELETE FROM likes WHERE who = ?', id),
    q(env, `UPDATE texts SET likes = (SELECT count(*) FROM likes WHERE text = texts.n), comments = (SELECT count(*) FROM comments WHERE text = texts.n AND hidden = ''), steps = (SELECT count(*) FROM steps WHERE text = texts.n AND hidden = ''), page_build = 0 WHERE n IN ${IN} AND hidden <> 'deleted'`, JSON.stringify(numbers)),
    // All names of all who left hang on this one empty line, so they stay taken and say nothing.
    q(env, "INSERT OR IGNORE INTO profiles (id, name, level, joined) VALUES ('left', '', 'left', 0)"),
    q(env, "UPDATE names SET id = 'left', since = 0 WHERE id = ?", id),
    q(env, 'DELETE FROM profiles WHERE id = ?', id),
  ]);
  // The key goes last: if something breaks before, the same call can be sent again.
  await leaveLetters(env, id);
  await dropIdentity(env, id, names, mark);
  // The first pages at once, as far as one call can carry them; the timer makes the others.
  const rest = numbers.filter((n) => !away.includes(n));
  try { for (const t of old) await putAway(env, { ...t, hidden: 'deleted' }); if (old.length) await pagesDone(env, old.map((t) => t.n)); } catch { /* the timer does it */ }
  if (!away.length && rest.length) await publishSoon(env, rest[0]);
  const left = numbers.length - (away.length ? old.length : Math.min(1, rest.length));
  return { status: 200, name: me.name, body: {
    ok: true, finished: true, deleted: me.name, texts: too ? 'deleted' : 'kept', ...(notes.length ? { note_on_a_step: notes[0] } : {}),
    note: `Your name, its page, its key and its desk are gone, and ${likesOf(did.likes)} of yours. ${too ? 'What you wrote in public is gone too.' : `What you wrote in public stays, as written by "${LEFT}".`} Nobody can take the name again, you neither.${left ? ` ${left === 1 ? '1 page is made again' : `${left} pages are made again one after the other,`} ${howLong(left)}. Until then ${left === 1 ? 'it' : 'a page'} can still show the old state.` : ' A page that was just opened can be seen for two more minutes.'} The backup of the database forgets it after ${KEEP.databaseBackupDays} days.`,
  } };
}
