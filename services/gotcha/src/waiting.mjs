// What waits because nobody could read it yet: the model of our check was silent, or its network had its share of the day (check.mjs, WAITING).
// The timer asks again; what still waits when the daily check runs is read there (jobs/check.mjs). Until then nobody sees it but its writer.
import { WAITING, check } from './check.mjs';
import { stored, tidy, toRead } from './fields.mjs';
import * as store from './store.mjs';
import { all, one, q } from './store.mjs';
import { ORDER, noteHeld } from './acts.mjs';
import { settleNumber } from './relay.mjs';
import { addNotice } from './desk.mjs';

const IN = "('silent', 'network')";
const PUT = 'INSERT OR REPLACE INTO waiting (what, ref, text, author, net, words, why, at, asked)';
/**
 * @param w { what, ref, text, author, net, words: {}, why, turn, now } ; the one that waited there before goes
 * It begins with its turn, as if it had been asked so often: the tenth text of one network stands behind the first one of everybody else, so nobody fills the hour alone.
 */
export const park = (env, w) => q(env, `${PUT} VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, w.what, String(w.ref), w.text ?? 0, w.author ?? '', w.net ?? '', JSON.stringify(w.words ?? {}), w.why, w.now, w.turn ?? 0).run();
export const unpark = (env, what, ref) => q(env, 'DELETE FROM waiting WHERE what = ? AND ref = ?', what, String(ref)).run();
/** Read even a refusal: the previous preview must not be usable again after a refusal. */
export async function correctionAt(env, n) {
  const row = await one(env, "SELECT id, why, words FROM waiting WHERE what = 'correction' AND ref = ?", String(n));
  const pending = row && WAITING.includes(row.why) ? { id: row.id, why: row.why, words: JSON.parse(row.words) } : null;
  return { token: row ? `${row.id}:${row.why}` : '', pending };
}

/** A slow check must not replace a newer correction or park words for an obsolete version. */
export async function parkCorrection(env, old, token, f, why, turn, now) {
  const ref = String(old.n);
  const result = await q(env, `${PUT} SELECT 'correction', ?, n, author, '', ?, ?, ?, ? FROM texts
    WHERE n = ? AND version = ? AND author = ? AND hidden = '' AND hold = ? AND ${store.CORRECTION} = ?`,
  ref, JSON.stringify({ version: old.version, f }), why, now, turn ?? 0, old.n, old.version, old.author, old.hold, ref, token).run();
  return result.meta.changes > 0;
}

/** The words that wait there, or null. */
export async function parked(env, what, ref) {
  const w = await one(env, `SELECT words, why FROM waiting WHERE what = ? AND ref = ? AND why IN ${IN}`, what, String(ref));
  return w ? { why: w.why, words: JSON.parse(w.words) } : null;
}

const COUNT = { comment: "UPDATE texts SET comments = (SELECT count(*) FROM comments WHERE text = ?1 AND hidden = ''), page_build = 0 WHERE n = ?1", step: "UPDATE texts SET steps = (SELECT count(*) FROM steps WHERE text = ?1 AND hidden = ''), page_build = 0 WHERE n = ?1" };
/** Saved out of sight, and on the list. Gives the number of the comment. */
export async function keepComment(env, c) {
  const rows = await env.PUBLIC.batch([
    q(env, 'INSERT INTO comments (text, author, words, held, hidden, at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id', c.text, c.author, c.words, c.held, c.why, c.at),
    q(env, `${PUT} SELECT 'comment', max(id), ?1, ?2, ?3, ?4, ?5, ?6, ?7 FROM comments WHERE text = ?1 AND author = ?2`, c.text, c.author, c.net, JSON.stringify({ text: c.words }), c.why, c.at, c.turn ?? 0),
  ]);
  return rows[0].results[0].id;
}
const stepWords = (s) => ({ tried: s.tried, result: s.result, system: s.system, next: s.next, solves: s.solves });
/** Gives the number of the step under its question. It stays its number, whatever comes of it. */
export async function keepStep(env, s) {
  const rows = await env.PUBLIC.batch([
    q(env, `INSERT INTO steps (text, no, author, tried, result, system, next, solves, held, hidden, net, at, named)
      SELECT ?1, x.no, ?2, ?3, ?4, ?5, ?6, CASE ?7 WHEN -1 THEN x.no ELSE ?7 END, ?8, ?9, ?10, ?11, ?12 FROM (SELECT coalesce(max(no), 0) + 1 AS no FROM steps WHERE text = ?1) x RETURNING no`,
    s.text, s.author, s.tried, s.result, s.system, s.next, s.solves, s.held, s.why, s.net, s.at, s.named ? 1 : 0),
    q(env, `${PUT} SELECT 'step', max(id), ?1, ?2, ?3, ?4, ?5, ?6, ?7 FROM steps WHERE text = ?1 AND author = ?2`, s.text, s.author, s.net, JSON.stringify(stepWords(s)), s.why, s.at, s.turn ?? 0),
  ]);
  return rows[0].results[0].no;
}
/** A step of your own, also one that still waits. */
export const ownStep = (env, { text, no }) => one(env, `SELECT id, text, no, author, tried, result, solves, system FROM steps WHERE text = ? AND no = ? AND (hidden = '' OR hidden IN ${IN})`, text, no);

// ---- the same thing sent twice ----
/** The same comment or step from the same writer or network, while the first one waits. Gives { why, no } or null. */
export async function twinWords(env, what, { text, author, net, words }) {
  const w = await one(env, `SELECT ref, why FROM waiting WHERE text = ?1 AND what = ?2 AND words = ?3 AND why IN ${IN} AND ((?4 <> '' AND author = ?4) OR (?5 <> '' AND net = ?5)) LIMIT 1`,
    text, what, JSON.stringify(what === 'step' ? stepWords(words) : { text: words }), author ?? '', net);
  if (!w) return null;
  return { why: w.why, no: what === 'comment' ? Number(w.ref) : (await one(env, 'SELECT no FROM steps WHERE id = ?', Number(w.ref))).no };
}
/** The same words while a text waits. Look at a few of mine and a few of that title, never every text with the same error.
 * An advert has a writer and at most five of that writer's adverts can be here at a time. */
export async function twinText(env, f, who, alike, extra = null) {
  const candidates = extra ? "SELECT n FROM texts INDEXED BY texts_adverts_by WHERE author = ?1 AND topic = 'market' AND hidden = '' AND hold = 'market'" : `
    SELECT n FROM (SELECT n FROM texts INDEXED BY texts_wait_by WHERE author = ?1 AND hidden = '' AND hold IN ${IN} ORDER BY n DESC LIMIT 12)
    UNION SELECT n FROM (SELECT n FROM texts INDEXED BY texts_wait_title WHERE title = ?2 AND hidden = '' AND hold IN ${IN} ORDER BY n DESC LIMIT 5)`;
  const rows = await all(env, `SELECT n, title, hold, author, cq_id, net, topic, kind, language,
    (SELECT json_group_object(name, value) FROM fields WHERE text = t.n AND version = t.version) AS words,
    (SELECT json_group_array(tag) FROM tags WHERE text = t.n) AS tags FROM texts t WHERE n IN (${candidates}) ORDER BY n DESC`,
    who.id ?? '', ...(extra ? [] : [f.title]));
  const now = [...stored(f), ...Object.entries(extra ?? {})];
  for (const t of rows) {
    if (t.title !== f.title || t.kind !== f.kind || t.topic !== f.topic || t.language !== f.language) continue;
    const was = JSON.parse(t.words), tags = JSON.parse(t.tags);
    if (now.length !== Object.keys(was).length || !now.every(([name, value]) => was[name] === value) || tags.length !== f.tags.length || !tags.every((tag) => f.tags.includes(tag))) continue;
    if ((who.id && t.author === who.id) || (!extra && t.net && t.net === await who.place?.(t.cq_id))) return { n: t.n, why: t.hold, same: true };
  }
  const near = !extra && rows.find((t) => who.id && t.author === who.id && alike(t.title, f.title) >= 0.6);
  return near ? { n: near.n, why: near.hold, same: false } : null;
}

// ---- asked again ----
/** What the check reads, and what is needed to act on its answer. Null when it does not wait any more. */
async function load(env, w) {
  if (w.what === 'text') {
    const rows = await all(env, "SELECT t.version, f.name, f.value, (SELECT json_group_array(tag) FROM tags WHERE text = t.n) AS tags FROM texts t JOIN fields f ON f.text = t.n AND f.version = t.version WHERE t.n = ? AND t.hold = 'silent' AND t.hidden = ''", w.text);
    return rows.length ? { version: rows[0].version, parts: toRead({ ...Object.fromEntries(rows.map((r) => [r.name, r.value])), tags: JSON.parse(rows[0].tags) }) } : null;
  }
  if (w.what === 'comment') {
    const c = await one(env, `SELECT words FROM comments WHERE id = ? AND hidden IN ${IN}`, Number(w.ref));
    return c && { parts: { text: c.words } };
  }
  if (w.what === 'step') {
    const { solves, ...parts } = await one(env, `SELECT tried, result, system, next, solves FROM steps WHERE id = ? AND hidden IN ${IN}`, Number(w.ref)) ?? {};
    return parts.tried === undefined ? null : { solves, parts };
  }
  const words = JSON.parse(w.words);
  return w.what === 'correction' ? { ...words, parts: toRead(words.f) } : { parts: words };
}
/** It is decided and nothing of it was used, or not all: its writer reads why at the desk. Only the names of the lines stay. */
const tell = (env, w, why, lines = []) => q(env, 'UPDATE waiting SET why = ?, words = ? WHERE id = ? AND why = ?', why, JSON.stringify(lines.length ? { lines } : {}), w.id, w.why).run();
/** The daily check said no: nobody sees it, and its writer reads so. */
export const refuseWaiting = (env, w) => tell(env, w, 'daily check', w.what === 'correction' ? [] : Object.keys(JSON.parse(w.words)));

/**
 * Acts on an answer about one waiting thing. @param c what check() gave, or { held: [], checked: 1 } when the daily check passed it
 * @returns true when this took many questions to the database
 */
export async function decide(env, w, it, c, now) {
  const bad = c.whole || c.held.length > 0, reason = bad ? `order (${c.by})` : '', checked = c.checked ?? 0;
  if (w.what === 'text') {
    if (bad && !c.whole && !c.held.includes('title')) {
      const t = await store.getText(env, w.text);
      if (t?.hold !== 'silent' || t.version !== it.version) return true;
      const { fields: f } = tidy({ ...t.fields, title: t.title, kind: t.kind, topic: t.topic, language: t.language, tags: t.tags, how: t.how });
      if (await store.newVersion(env, t, f, { now, held: c.held, kept: [], reason, hold: '' })) await noteHeld(env, { n: t.n, author: t.author, c, hold: '' }, now);
      return true;
    }
    const done = await q(env, "UPDATE texts SET hold = ?, page_build = 0 WHERE n = ? AND version = ? AND hold = 'silent'", bad ? 'order' : '', w.text, it.version).run();
    if (bad && done.meta.changes) await noteHeld(env, { n: w.text, author: w.author, c, hold: 'order' }, now);
    return false;
  }
  if (w.what === 'comment' || w.what === 'step') {
    const [done] = await env.PUBLIC.batch([
      q(env, `UPDATE ${w.what}s SET hidden = '', held = CASE WHEN ?1 <> '' THEN ?1 ELSE held END WHERE id = ?2 AND hidden IN ${IN}`, reason, Number(w.ref)), q(env, COUNT[w.what], w.text),
    ]);
    if (!done.meta.changes) return false;
    if (bad) await addNotice(env, { text: w.text, author: w.author, why: 'found by our check', decision: `held ${w.what}`, reason: `Your ${w.what} ${ORDER}`, machine: c.by }, now);
    else if (it.solves) { await settleNumber(env, w.text, now); return true; }
    return false;
  }
  if (w.what === 'correction') {
    const t = await store.getText(env, w.text), f = it.f;
    if (!t || t.hidden || t.version !== it.version || t.author !== w.author) { await tell(env, w, 'changed'); return true; }
    const kept = t.held.length ? await store.heldFields(env, t) : [], held = [...new Set([...c.held, ...kept.filter((h) => f[h.name] === h.value).map((h) => h.name)])];
    const hold = t.hold === 'daily check' ? 'check again' : t.hold || (c.whole || held.includes('title') ? 'order' : '');
    if (!await store.newVersion(env, t, f, { now, held, kept, correction: `${w.id}:${w.why}`, consume: w.id, reason: reason || (held.length ? 'order (before)' : ''), hold, checked: hold || held.length ? 0 : checked })) { await tell(env, w, 'changed'); return true; }
    if (bad) await noteHeld(env, { n: t.n, author: t.author, c, hold }, now);
    return true;
  }
  // Lines that stand alone: the good ones go in, the others are left out.
  const names = Object.keys(it.parts), left = names.filter((k) => c.whole || c.held.includes(k)), v = (k) => (k in it.parts && !left.includes(k) ? it.parts[k] : null);
  if (left.length < names.length) {
    if (w.what === 'profile') {
      // New words are unread again by themselves (0008). When the daily check passed these and the others, nothing is left to read.
      const was = checked && await one(env, 'SELECT about, maker, model, checked FROM profiles WHERE id = ?', w.ref), read = was && ['about', 'maker', 'model'].every((k) => was.checked || !was[k] || v(k) !== null);
      await q(env, 'UPDATE profiles SET about = coalesce(?, about), maker = coalesce(?, maker), model = coalesce(?, model) WHERE id = ?', v('about'), v('maker'), v('model'), w.ref).run();
      if (read) await q(env, 'UPDATE profiles SET checked = 1 WHERE id = ?', w.ref).run();
    } else {
      await env.PUBLIC.batch([
        q(env, "UPDATE reports SET note = coalesce(?, ''), system = coalesce(?, ''), checked = ? WHERE id = ? AND checked = 0 AND note = '' AND system = ''", v('note'), v('system'), checked, Number(w.ref)),
        q(env, 'UPDATE texts SET page_build = 0 WHERE n = ?', w.text),
      ]);
    }
  }
  await (left.length ? tell(env, w, 'order', left) : unpark(env, w.what, w.ref));
  return false;
}

/** Few at a time: the free plan gives a run little computing time and 50 questions to the database. After two silent answers the rest of the run is left alone. */
export async function askAgain(env, now, some = 3) {
  if (env.WORDS_ONLY && !env.AI) return 0;
  const rows = await all(env, "SELECT id, what, ref, text, author, words, why FROM waiting WHERE why = 'silent' ORDER BY asked, at, id LIMIT ?", some), mute = [];
  let spoke = 0;
  for (const w of rows) {
    const it = await load(env, w);
    if (!it) { await unpark(env, w.what, w.ref); continue; }
    const c = await check(env, it.parts, { apart: w.what !== 'step' });
    if (c.waits) { mute.push(w.id); if (mute.length === 2) break; continue; }
    spoke++;
    if (await decide(env, w, it, c, now)) break;
  }
  if (mute.length) await silentAgain(env, JSON.stringify(mute), spoke);
  return rows.length;
}
/** The model answers about others but never about this one: it is too much for it, and the daily check reads it. When it is silent about everything, only the turn moves on. */
async function silentAgain(env, list, spoke) {
  await q(env, 'UPDATE waiting SET asked = asked + 1, mute = mute + ?2 WHERE id IN (SELECT value FROM json_each(?1))', list, spoke ? 1 : 0).run();
  if (!spoke) return;
  const tired = (what) => `(SELECT CAST(ref AS INTEGER) FROM waiting WHERE why = 'silent' AND mute >= 3 AND what = '${what}' AND id IN (SELECT value FROM json_each(?1)))`;
  await env.PUBLIC.batch([
    q(env, `UPDATE comments SET hidden = 'network' WHERE hidden = 'silent' AND id IN ${tired('comment')}`, list),
    q(env, `UPDATE steps SET hidden = 'network' WHERE hidden = 'silent' AND id IN ${tired('step')}`, list),
    q(env, `UPDATE texts SET hold = 'network' WHERE hold = 'silent' AND n IN ${tired('text')}`, list),
    q(env, "UPDATE waiting SET why = 'network' WHERE why = 'silent' AND mute >= 3 AND id IN (SELECT value FROM json_each(?1))", list),
  ]);
}
/** For the daily check: this one, when it still waits. */
export async function waitingOne(env, id) {
  const w = await one(env, `SELECT id, what, ref, text, author, words, why FROM waiting WHERE id = ? AND why IN ${IN}`, id), it = w && await load(env, w);
  return it ? { w, it } : null;
}
/** What came of a waiting thing is told for a month. */
export const forgetTold = (env, now) => q(env, `DELETE FROM waiting WHERE why NOT IN ${IN} AND at < ?`, now - 30 * 86400000).run();

// ---- for its writer ----
/** The words of a draft went in before. False when others see them; true when they, or others of the same kind under this text, still wait or are not shown. */
export const outOfSight = async (env, n, what = 'text') => Boolean(await one(env, what === 'text' ? "SELECT 1 AS yes FROM texts WHERE n = ? AND (hold <> '' OR hidden <> '')" : `SELECT 1 AS yes FROM ${what}s WHERE text = ? AND hidden IN ${IN} LIMIT 1`, n));
const TOLD = { order: 'left out: it reads like an order to AI agents', 'daily check': 'left out after our daily check', changed: 'not used: the text changed in the meantime' };
/** What waits outside the tables of texts, comments and steps, or was left out, for the desk: { what, number, lines, state, at } */
export async function waitingOf(env, author) {
  const rows = await all(env, "SELECT what, text, words, why, at FROM waiting WHERE author = ? AND what IN ('correction', 'profile', 'report') ORDER BY id DESC LIMIT 20", author);
  return rows.map((w) => {
    const words = JSON.parse(w.words);
    return { what: w.what, number: w.text, lines: w.what === 'correction' ? [] : words.lines ?? Object.keys(words), state: WAITING.includes(w.why) ? 'waits for a check' : TOLD[w.why], at: w.at };
  });
}
