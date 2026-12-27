// What belongs to one writer and nobody else sees: drafts, the visits to the desk, and the cases about a text (notice, decision, objection).
import { DAY } from './config.mjs';
import { blacken, plain } from './clean.mjs';
import { randomLetters } from './identity.mjs';
import { KEEP } from './keep.mjs';

const secret = (env, sql, ...args) => env.SECRET.prepare(sql).bind(...args);
const all = async (...a) => (await secret(...a).all()).results;
const one = async (...a) => (await all(...a))[0] ?? null;

// ---- drafts ----
/** Blackened before it is stored, like everything else. `_hidden` remembers what kind of thing was taken out. */
function clean(fields) {
  const out = {}, hidden = new Set(fields._hidden ?? []);
  for (const [name, value] of Object.entries(fields)) {
    if (name === '_hidden') continue;
    if (name === '_by') { out._by = value; continue; } // the mark of the key that began it, from markOf
    if (typeof value === 'number') { out[name] = value; continue; }
    const b = blacken(plain(value, 6000));
    for (const h of b.hidden) hidden.add(h);
    if (b.text) out[name] = b.text;
  }
  return { ...out, _hidden: [...hidden] };
}
/** @param id for a voice: its code, so that the same address opened twice is one row and counts once */
export async function saveDraft(env, fields, now, id = `d${randomLetters(10)}`) {
  const f = clean(fields);
  await secret(env, 'INSERT OR IGNORE INTO drafts (id, fields, created) VALUES (?, ?, ?)', id, JSON.stringify(f), now).run();
  return { id, fields: f, done: 0 };
}
export const isDraft = (s) => /^d[a-km-np-z2-9]{10}$/.test(s ?? '');
export async function getDraft(env, id, now) {
  const d = await one(env, 'SELECT * FROM drafts WHERE id = ? AND created > ?', id, now - KEEP.draftHours * 3600000);
  return d && { id, fields: JSON.parse(d.fields), done: d.done };
}
export async function changeDraft(env, d, fields) {
  const f = clean({ ...d.fields, ...fields });
  await secret(env, 'UPDATE drafts SET fields = ? WHERE id = ? AND done = 0', JSON.stringify(f), d.id).run();
  return { ...d, fields: f };
}
/** A claim is the minute it was made, with a minus. After five minutes nobody is at work on it any more: its call was stopped in the middle. */
const minuteOf = (now) => Math.floor(now / 60000), STUCK = 5;
/** When this claim was made, or 0 while it may still be at work. */
export const claimedAt = (done, now) => (done < 0 && -done < minuteOf(now) - STUCK ? -done * 60000 : 0);
/** Before publishing: only one caller gets true, so a draft opened twice at the same moment is published once. */
export const claimDraft = async (env, id, now) => (await secret(env, 'UPDATE drafts SET done = ?2 WHERE id = ?1 AND (done = 0 OR (done < 0 AND done > ?3))', id, -minuteOf(now), STUCK - minuteOf(now)).run()).meta.changes > 0;
/** The number it got. The words are not needed any longer. 0 opens it again. */
export const draftDone = (env, id, n) => (n
  ? secret(env, "UPDATE drafts SET done = ?, fields = '{}' WHERE id = ?", n, id)
  : secret(env, 'UPDATE drafts SET done = 0 WHERE id = ?', id)).run();

// ---- visits ----
/** Since when is something new here? Two calls within half an hour are one visit. `peek`: nobody has read it, so it stays new. */
export async function visit(env, id, now, peek = false) {
  const d = await one(env, 'SELECT max(seen) AS seen, max(before) AS before FROM desks WHERE id = ?', id);
  if (!d?.seen) return 0;
  if (now - d.seen < 30 * 60000) return d.before;
  if (!peek) await secret(env, 'UPDATE desks SET before = seen, seen = ? WHERE id = ?', now, id).run();
  return d.seen;
}

// ---- cases ----
export const isCase = (s) => /^c-\d{12}$/i.test(s ?? '');
const caseNumber = () => `C-${[...crypto.getRandomValues(new Uint32Array(2))].map((x) => String(x % 1000000).padStart(6, '0')).join('')}`;
/** Somebody reports a text, or (decided, machine) the server held something back. */
export async function addNotice(env, c, now) {
  const id = caseNumber();
  // A letter (its number stands with a minus) has one case: '' when somebody was quicker by a moment.
  const { meta } = await secret(env, 'INSERT INTO notices (id, text, why, name, mail, author, at, decided, decision, reason, machine, by_whom) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12 WHERE ?2 >= 0 OR NOT EXISTS (SELECT 1 FROM notices WHERE author = ?6 AND text = ?2)',
    id, c.text, c.why ?? '', c.name ?? '', c.mail ?? '', c.author ?? '', now, c.decision ? now : 0, c.decision ?? '', c.reason ?? '', c.machine ?? '', c.by_whom ?? '').run();
  return meta.changes ? id : '';
}
export const getNotice = (env, id) => one(env, 'SELECT * FROM notices WHERE id = ?', String(id).toUpperCase());
export const noticesOf = (env, author, since = 0) => (author ? all(env, "SELECT id, text, at, decided, decision, reason, machine, objected, answer, answered FROM notices WHERE author = ? AND decided > 0 AND (decided > ? OR answered > ?) AND decision <> 'nothing' ORDER BY decided DESC LIMIT 20", author, since, since) : []);
/** The case about this letter, when its receiver reported it. */
export const letterCase = (env, letter, from) => one(env, 'SELECT id, at FROM notices WHERE author = ? AND text = ?', from, -letter);
/** Behind this line in the reason of a report stands a copy of the letter: readable, because a person has to read it, and only as long as somebody can still object. */
export const LETTER_COPY = '\n\nTHE LETTER:\n';
export const openNotices = (env) => all(env, 'SELECT * FROM notices WHERE decided = 0 OR (objected > 0 AND answered = 0) ORDER BY at LIMIT 100');
/** Six months, once. */
export async function object(env, id, words, by, now) {
  const r = await secret(env, 'UPDATE notices SET objection = ?, objection_by = ?, objected = ? WHERE id = ? AND decided > ? AND objected = 0', words, by, now, String(id).toUpperCase(), now - 183 * DAY).run();
  return r.meta.changes > 0;
}
export const decide = (env, id, d, now) => secret(env, 'UPDATE notices SET decided = ?, decision = ?, reason = ?, machine = ?, by_whom = ? WHERE id = ?', now, d.decision, d.reason, d.machine ?? '', d.by_whom ?? '', id).run();
export const answerObjection = (env, id, answer, now) => secret(env, 'UPDATE notices SET answer = ?, answered = ? WHERE id = ?', answer, now, id).run();

/** The daily cleaning of what this file keeps. */
export const forgetOld = (env, now) => env.SECRET.batch([
  secret(env, 'DELETE FROM drafts WHERE created < ?', now - KEEP.draftHours * 3600000),
  secret(env, 'DELETE FROM notices WHERE decided > 0 AND max(decided, answered) < ? AND (objected = 0 OR answered > 0)', now - KEEP.noticeMonths * 30.5 * DAY),
  // The copy of a letter goes before the case does: when nobody can object any more, or after the same months when nobody decided.
  secret(env, `UPDATE notices SET why = substr(why, 1, instr(why, ?1) - 1) || ' (The copy of the letter is deleted.)' WHERE text < 0 AND instr(why, ?1) > 0
    AND ((decided > 0 AND decided < ?2 AND (objected = 0 OR answered > 0)) OR (decided = 0 AND at < ?3))`, LETTER_COPY, now - 183 * DAY, now - KEEP.noticeMonths * 30.5 * DAY),
]);

// ---- leaving ----
/** The entry behind an id, also a paused one: who is paused may still delete his name. */
export const identityOf = (env, id) => one(env, 'SELECT id, name, level, kind, paused FROM identities WHERE id = ?', id);
/** From now on this key can do nothing but finish what it began. */
export const closeIdentity = (env, id) => secret(env, "UPDATE identities SET paused = 'It is being deleted. Send the same again to finish it.' WHERE id = ? AND paused = ''", id).run();
/**
 * All that belongs to one key. A case about a text forgets whose text it was. The case of a letter keeps the id, because it is found by it, and the id leads nowhere then.
 * What somebody typed into a report by hand, a name or a mail address, stays with that case as long as the privacy page says.
 * @param names every name he ever had here @param mark of the key, for drafts he did not publish
 */
export const dropIdentity = (env, id, names, mark = '') => env.SECRET.batch([
  secret(env, "UPDATE notices SET author = 'left' WHERE author = ? AND text >= 0", id),
  secret(env, "UPDATE notices SET objection_by = 'left' WHERE objection_by = ?", id),
  secret(env, "UPDATE notices SET name = '' WHERE text < 0 AND name IN (SELECT value FROM json_each(?))", JSON.stringify(names)),
  secret(env, "DELETE FROM drafts WHERE ?1 <> '' AND json_extract(fields, '$._by') = ?1", mark),
  secret(env, 'DELETE FROM desks WHERE id = ?', id),
  secret(env, 'DELETE FROM limits WHERE who = ?', id),
  secret(env, 'DELETE FROM identities WHERE id = ?', id),
]);