// Everything that reads or writes the public database. Values travel only as bound parameters, never inside the SQL.
// Free plan: 50 queries a call, each statement of a batch counts, so lists of values go through json_each.
import { BUILD, DAY, HELD, SIZE, day } from './config.mjs';
import { cut } from './clean.mjs';
import { printsOf, stored } from './fields.mjs';
import { compute } from './state.mjs';

const q = (env, sql, ...args) => env.PUBLIC.prepare(sql).bind(...args);
const all = async (...a) => (await q(...a).all()).results;
const one = async (...a) => (await all(...a))[0] ?? null;
export const SEEN = "t.hidden = '' AND t.hold = '' AND t.topic <> 'market'"; // adverts stand in the market only, never among what helps
/** What a line in a list needs. */
export const ROW = 't.n, t.kind, t.topic, t.title, t.short, t.way, t.applies, t.state, t.state_since, t.worked, t.failed, t.gone, t.worked_named, t.failed_named, t.gone_named, t.last_worked, t.proven_for, t.proven_against, t.proven_at, t.created, t.changed, t.checked, t.hidden, t.hold, t.house_key, t.how, t.counts_from';

// Tests first, then the asker's word and voices with a name: a heap of nameless voices never pushes out what decides.
const STEPS = "SELECT s.*, p.name AS by, p.level FROM steps s LEFT JOIN profiles p ON p.id = s.author WHERE s.text = ?1 AND s.hidden = '' ORDER BY (s.tried <> '' AND s.held = '') DESC, (s.author = (SELECT author FROM texts WHERE n = ?1)) DESC, s.named DESC, s.no DESC LIMIT 150";
/** One text with everything its page shows. `version` gives an older one. null: this number does not exist. */
export async function getText(env, n, version = 0) {
  const [t, fields, comments, tags, notes, steps] = (await env.PUBLIC.batch([
    q(env, 'SELECT t.*, p.name AS by, p.level, p.via AS by_via, (SELECT coalesce(sum(human_opens), 0) FROM counts WHERE text = t.n) AS human_opens, (SELECT coalesce(sum(human_seconds), 0) FROM counts WHERE text = t.n) AS human_seconds FROM texts t LEFT JOIN profiles p ON p.id = t.author WHERE t.n = ?', n),
    q(env, 'SELECT name, value, held FROM fields WHERE text = ?1 AND version = CASE ?2 WHEN 0 THEN (SELECT version FROM texts WHERE n = ?1) ELSE ?2 END', n, version),
    q(env, "SELECT c.id, c.words, c.held, c.at, p.name AS by, p.level FROM comments c LEFT JOIN profiles p ON p.id = c.author WHERE c.text = ? AND c.hidden = '' ORDER BY c.id DESC LIMIT ?", n, SIZE.comments),
    q(env, 'SELECT tag FROM tags WHERE text = ? ORDER BY tag', n),
    q(env, "SELECT r.result, r.system, r.note, r.at, r.weight, p.name AS by FROM reports r JOIN texts t ON t.n = r.text LEFT JOIN profiles p ON p.id = r.who WHERE r.text = ? AND r.at >= t.counts_from AND (r.note <> '' OR r.system <> '') ORDER BY r.id DESC LIMIT 10", n),
    q(env, STEPS, n),
  ])).map((r) => r.results);
  return t[0] ? shape(t[0], fields, comments, tags, notes, steps) : null;
}
/** The steps as they stand now, for a text that was read a moment ago. One statement in place of six: a call has 50. */
export const stepsOf = async (env, n) => (await all(env, STEPS, n)).sort((a, b) => a.no - b.no);
/** An older version, for its own page. Everything that is the same in all versions comes from the text itself. */
export const versionOf = async (env, t, version) => ({ ...shape({ ...t }, await all(env, 'SELECT name, value, held FROM fields WHERE text = ? AND version = ?', t.n, version), [], [], []), tags: t.tags });

/** `steps` stands in the row as a count and in the shape as the list, `step_count` keeps the count. */
function shape(t, rows, comments, tags, notes, steps = []) {
  const fields = {}, held = [];
  for (const f of rows) { if (f.held) held.push(f.name); else fields[f.name] = f.value; }
  for (const name of ['title', 'short', 'applies', 'how', 'way']) if (rows.length) t[name] = held.includes(name) ? (['short', 'applies'].includes(name) ? HELD : '') : fields[name] ?? '';
  // From its last day on an advert is seen by nobody, also when the timer has not deleted it yet.
  if (t.topic === 'market' && !t.hidden && fields.until < day(Date.now())) t.hidden = 'over';
  return { ...t, fields, held, comments_shown: comments.reverse(), tags: tags.map((x) => x.tag), notes, step_count: t.steps, steps: steps.sort((a, b) => a.no - b.no) };
}

/** What stands in the columns of texts and in the search: a held line never leaves the table fields. */
const open = (f, held, name) => (held.includes(name) ? (name === 'title' ? '' : HELD) : f[name] ?? '');
/** isAsyncEncryptionAvailable is also found by "async encryption". */
const camel = (s) => (String(s).match(/\b[A-Za-z]+[a-z][A-Z][A-Za-z]+\b/g) ?? []).slice(0, 8).map((w) => w.replace(/([a-z])([A-Z])/g, '$1 $2')).join(' ');
const searched = (f, held) => {
  const o = (name) => (held.includes(name) ? '' : f[name] ?? '');
  return [o('title'), o('short'), `${o('got')} ${o('goal')}`.trim(), [o('fix'), o('text'), o('why'), o('applies'), o('tried')].filter(Boolean).join(' ').slice(0, 6000), [f.tags.join(' '), f.topic, camel(o('title'))].join(' ').trim()].map((x) => cut(x.replaceAll(MARK, ' ')));
};
const NUMBER = '(SELECT n FROM texts WHERE cq_id = ?1)';
/** Begins the words that we alone write into the column tags of the search: its topic, and "away" for a text that is held or hidden. plain() and slug() let this
 *  character through from nobody, so no tag and no title is such a word. When a text is held, hidden or let out later, a trigger writes it (public/0007). */
export const MARK = '\ue000';
/** The build of what a text is found by. It goes up whenever searched() or printsOf() make something else of the same text: then reword() makes all of it again. */
export const WORDS = 1;
const foundBy = (env, id, f, held) => [
  q(env, `INSERT OR IGNORE INTO prints (print, text) SELECT value, ${NUMBER} FROM json_each(?2)`, id, JSON.stringify(held.includes('title') ? [] : printsOf(f))),
  // No search shows an advert, and the market looks for its words itself: among the others they would only stand in the way.
  ...(f.topic === 'market' ? [] : [q(env, `INSERT INTO words (rowid, title, short, got, fix, tags) SELECT n, ?2, ?3, ?4, ?5, ?6 || ' ${MARK}' || topic || iif(hold = '' AND hidden = '', '', ' ${MARK}away') FROM texts WHERE cq_id = ?1`, id, ...searched(f, held))]),
  q(env, `INSERT INTO worded (text, build) SELECT n, ?2 FROM texts WHERE cq_id = ?1 ON CONFLICT (text) DO UPDATE SET build = excluded.build`, id, WORDS),
];
const partsOf = (env, id, f, { held = [], reason = '', own = {} }) => [
  q(env, `INSERT INTO fields (text, version, name, value, held) SELECT t.n, t.version, json_extract(j.value, '$[0]'), json_extract(j.value, '$[1]'), json_extract(j.value, '$[2]') FROM json_each(?2) j, texts t WHERE t.cq_id = ?1`,
    id, JSON.stringify([...stored(f), ...Object.entries(own)].map(([name, value]) => [name, value, held.includes(name) ? reason : '']))),
  q(env, `INSERT OR IGNORE INTO tags (tag, text) SELECT value, ${NUMBER} FROM json_each(?2)`, id, JSON.stringify(f.tags)),
  ...foundBy(env, id, f, held),
];
/**
 * Makes the words and prints of texts again that went into the search with another build, or through a program that knew none. Nothing in the texts changes.
 * One portion behind the number `after`: gives { last, count }, and `last` = 0 when none is left.
 */
export async function reword(env, after = 0, limit = 8) {
  const list = await all(env, 'SELECT t.n, t.cq_id, t.kind, t.topic, t.version FROM texts t LEFT JOIN worded w ON w.text = t.n WHERE t.n > ? AND w.build IS NOT ? ORDER BY t.n LIMIT ?', after, WORDS, limit);
  if (!list.length) return { last: 0, count: 0 };
  const rows = await all(env, `SELECT t.n, f.name, f.value, f.held FROM texts t JOIN fields f ON f.text = t.n AND f.version = t.version WHERE t.n ${LISTED}
    UNION ALL SELECT text, '', tag, '' FROM tags WHERE text ${LISTED}`, listed(list.map((t) => t.n)), listed(list.map((t) => t.n)));
  await env.PUBLIC.batch(list.flatMap((t) => {
    const mine = rows.filter((x) => x.n === t.n), fields = mine.filter((x) => x.name), f = { ...Object.fromEntries(fields.map((x) => [x.name, x.value])), kind: t.kind, topic: t.topic, tags: mine.filter((x) => !x.name).map((x) => x.value) };
    const held = fields.filter((x) => x.held).map((x) => x.name);
    return [
      // Corrected a moment ago: then this is no JSON, nothing is written, and the next round reads it again.
      q(env, "SELECT iif(version = ?2, 1, json('v' || version)) FROM texts WHERE n = ?1", t.n, t.version),
      // Only what is no longer a print goes: each row that is written counts too.
      q(env, 'DELETE FROM prints WHERE text = ? AND print NOT IN (SELECT value FROM json_each(?))', t.n, JSON.stringify(held.includes('title') ? [] : printsOf(f))), q(env, 'DELETE FROM words WHERE rowid = ?', t.n),
      ...(fields.length ? foundBy(env, t.cq_id, f, held) : [q(env, 'INSERT OR REPLACE INTO worded (text, build) VALUES (?, ?)', t.n, WORDS)]),
    ];
  }));
  return { last: list.at(-1).n, count: list.length };
}

/**
 * @param f     tidy fields (fields.mjs)
 * @param more  { author, via, now, net, held: [names], reason, hold, checked, house_key, house_print, from: {url,name,licence,author,date}, own: {more fields of an advert}, most: adverts one author may have }
 * @returns the number, 0 when its author has as many adverts as one may have
 */
export async function insertText(env, f, more) {
  const id = `ku_${crypto.randomUUID().replaceAll('-', '')}`, held = more.held ?? [], from = more.from ?? {};
  // Counted in the same transaction, so that ten adverts at one moment are not ten. json() of what is no JSON fails, and then nothing is written.
  const count = (what, ...values) => q(env, `SELECT ${what} AS c FROM (SELECT count(*) AS n FROM texts WHERE author = ?1 AND topic = 'market' AND hidden = '')`, more.author, ...values);
  const rows = await env.PUBLIC.batch([
    ...(more.most ? [count("CASE WHEN n < ?2 THEN n ELSE json('x' || n) END", more.most)] : []),
    q(env, `INSERT INTO texts (kind, topic, title, short, way, applies, how, language, author, via, created, changed, state, checked, hold, house_key, house_print, from_url, from_name, from_licence, from_author, from_date, imported, cq_id, net)
      VALUES (${Array(25).fill('?').join(', ')})`,
    f.kind, f.topic, open(f, held, 'title'), open(f, held, 'short'), f.way ?? '', open(f, held, 'applies'), f.how, f.language, more.author, more.via ?? '', more.now, more.now,
    f.kind === 'question' ? 'OPEN QUESTION' : f.topic === 'market' ? 'ADVERT' : 'NOT CONFIRMED YET', more.checked ?? 0, more.hold ?? '', more.house_key ?? null, more.house_print ?? '',
    from.url ?? '', from.name ?? '', from.licence ?? '', from.author ?? '', from.date ?? '', from.url ? more.now : 0, id, await more.place?.(id) ?? ''),
    ...partsOf(env, id, f, more),
    q(env, 'SELECT n FROM texts WHERE cq_id = ?', id),
  ]).catch(async (error) => {
    if (more.most && (await count('n').all()).results[0].c >= more.most) return null;
    throw error;
  });
  return rows?.at(-1).results[0].n ?? 0;
}

/**
 * A correction: the number stays, the version goes up, the old version stays readable. Gives the fresh row, or null when the text was
 * corrected, held or hidden since `old` was read: then nothing of this correction is written.
 */
const SAYS = ['title', 'short', 'goal', 'expected', 'got', 'why', 'fix', 'text', 'check']; // voices were about these words: when one of them changes, counting begins again. APPLIES TO may grow, not change
const quoted = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** "Node 22" may become "Node 22, Windows 11", but not "Node 220" or "Node 22.4": that says something else. */
const grown = (now, was) => !was || new RegExp(`(?<![\\p{L}\\p{N}.-])${quoted(was)}(?![\\p{L}\\p{N}]|\\.\\d)`, 'u').test(now);
/** The same decision on the preview and on the write, including any lines hidden from readers. */
export function startsOver(old, f, kept) {
  const before = Object.fromEntries(kept.map((h) => [h.name, h.value])), was = (k) => before[k] ?? old.fields[k] ?? '';
  return old.kind === 'question' || SAYS.some((k) => (f[k] ?? '') !== was(k)) || !grown(f.applies ?? '', was('applies'));
}

// A replacement gets a fresh id. A refusal keeps its id but loses its words, so include its state too.
export const CORRECTION = "coalesce((SELECT id || ':' || why FROM waiting WHERE what = 'correction' AND ref = ?), '')";
/** @param more  as in insertText, and kept: the held lines of the old version, when they were read before */
export async function newVersion(env, old, f, more) {
  let changed = false;
  // A held line that stays as it was has not changed: without this look every correction of the tags would drop all voices.
  const kept = old.held.length ? more.kept ?? await heldFields(env, old) : [];
  const held = more.held ?? [], other = startsOver(old, f, kept);
  const guard = more.correction == null ? '' : ` AND ${CORRECTION} = ?`;
  const args = guard ? [String(old.n), more.correction] : [];
  await env.PUBLIC.batch([
    // What was held as a whole does not come out as an old version.
    ...(old.hold ? [q(env, "UPDATE fields SET held = ? WHERE text = ? AND version = ? AND held = ''", old.hold, old.n, old.version)] : []),
    q(env, `UPDATE texts SET kind = ?, topic = ?, title = ?, short = ?, way = ?, applies = ?, how = ?, language = ?, version = CASE WHEN version = ? AND hold = ? AND hidden = ?${guard} THEN version + 1 ELSE json('v' || version) END, changed = ?, checked = ?, hold = ?, house_print = ?, over = '', over_at = 0, counts_from = max(counts_from, ?),
      state = CASE WHEN ? = 'question' THEN 'OPEN QUESTION' WHEN state = 'OPEN QUESTION' THEN 'NOT CONFIRMED YET' ELSE state END, page_build = 0 WHERE n = ?`,
    f.kind, f.topic, open(f, held, 'title'), open(f, held, 'short'), f.way ?? '', open(f, held, 'applies'), f.how, f.language, old.version, old.hold, old.hidden, ...args, more.now, more.checked ?? 0, more.hold ?? '', more.house_print ?? '', other ? more.now : 0, f.kind, old.n),
    onDue(env, old.n), q(env, 'DELETE FROM tags WHERE text = ?', old.n), q(env, 'DELETE FROM prints WHERE text = ?', old.n), q(env, 'DELETE FROM words WHERE rowid = ?', old.n),
    ...partsOf(env, old.cq_id, f, more),
    ...(more.consume ? [q(env, 'DELETE FROM waiting WHERE id = ?', more.consume)] : []),
  ]).catch(async (error) => {
    const t = await one(env, 'SELECT version, hold, hidden FROM texts WHERE n = ?', old.n);
    if (t && t.version === old.version && t.hold === old.hold && t.hidden === old.hidden) {
      if (!guard || (await one(env, `SELECT ${CORRECTION} AS token`, args[0])).token === more.correction) throw error;
    }
    changed = true;
  });
  return changed ? null : recompute(env, old.n, more.now);
}

/** Computes the state again from all reports. Gives the fresh row. */
export async function recompute(env, n, now) {
  const [[t], reports] = (await env.PUBLIC.batch([
    q(env, `SELECT ${ROW}, t.over, t.over_at FROM texts t WHERE t.n = ?`, n),
    // Named voices first: a thousand reports without a name never push them out.
    q(env, 'SELECT id, result, weight, named, house, who, net, at FROM reports WHERE text = ? AND weight > 0 ORDER BY named DESC, id DESC LIMIT 1000', n),
  ])).map((r) => r.results);
  if (!t) return null;
  const s = compute(t, reports, now), names = Object.keys(s);
  await q(env, `UPDATE texts SET ${names.map((k) => `${k} = ?`).join(', ')}, page_build = 0 WHERE n = ?`, ...names.map((k) => s[k]), n).run();
  return { ...t, ...s };
}

/** Gives { weight } as it was counted, or null when this code was used before. */
export async function addReport(env, r) {
  // Whether somebody else of the same network spoke before, about the words of today and with as much weight, is decided in the same statement: several names at one moment count once.
  const added = (await q(env, `INSERT OR IGNORE INTO reports (text, result, weight, named, house, who, system, note, code, net, at)
    SELECT ?1, ?2, x.weight, x.weight >= 1, ?4, ?5, ?6, ?7, ?8, ?9, ?10 FROM (SELECT CASE WHEN ?9 <> '' AND EXISTS (SELECT 1 FROM reports WHERE text = ?1 AND net = ?9 AND who <> ?5 AND weight > 0 AND weight >= ?3 AND at >= (SELECT counts_from FROM texts WHERE n = ?1)) THEN 0 ELSE ?3 END AS weight) x WHERE true RETURNING weight`,
    r.text, r.result, r.weight, r.house ? 1 : 0, r.who ?? '', r.system ?? '', r.note ?? '', r.code ?? null, r.net ?? '', r.at).all()).results[0] ?? null;
  // One network, one voice: the lighter ones that came before a full one count no more.
  if (added?.weight >= 1 && r.net) await q(env, 'UPDATE reports SET weight = 0, named = 0 WHERE text = ? AND net = ? AND who <> ? AND weight > 0 AND weight < 1', r.text, r.net, r.who ?? '').run();
  return added;
}
const SAME_VOICE = "text = ?1 AND ((who <> '' AND who = ?2) OR (who = '' AND net <> '' AND net = ?3))";
const UNUSED = 'NOT EXISTS (SELECT 1 FROM reports WHERE code = ?4)';
/** One voice for each identity and text, and one for each network without a name: what it said before goes. Of one that came with a code only the code stays, so that it is refused for good: with such a used one nothing here changes. */
export const dropEarlier = (env, n, who, net, code) => env.PUBLIC.batch([
  q(env, `DELETE FROM reports WHERE ${SAME_VOICE} AND code IS NULL AND ${UNUSED}`, n, who, net, code ?? null),
  q(env, `UPDATE reports SET weight = 0, named = 0, who = '', net = '', system = '', note = '', checked = 1 WHERE ${SAME_VOICE} AND code IS NOT NULL AND ${UNUSED}`, n, who, net, code ?? null),
]);
export const heldFields = (env, t) => all(env, "SELECT name, value FROM fields WHERE text = ? AND version = ? AND held <> ''", t.n, t.version);
export const saysOver = (env, n, who, now) => q(env, 'UPDATE texts SET over = ?, over_at = ?, page_build = 0 WHERE n = ?', who, now, n).run();

export async function addComment(env, c) {
  const rows = await env.PUBLIC.batch([
    q(env, 'INSERT INTO comments (text, author, words, held, at) VALUES (?, ?, ?, ?, ?) RETURNING id', c.text, c.author, c.words, c.held ?? '', c.at),
    q(env, "UPDATE texts SET comments = (SELECT count(*) FROM comments WHERE text = ?1 AND hidden = ''), page_build = 0 WHERE n = ?1", c.text),
  ]);
  return rows[0].results[0].id;
}
const COUNT_STEPS = "UPDATE texts SET steps = (SELECT count(*) FROM steps WHERE text = ?1 AND hidden = ''), page_build = 0 WHERE n = ?1";
/** Gives the number of the step under its question. `solves` -1 means this step itself. */
export async function addStep(env, s) {
  const rows = await env.PUBLIC.batch([
    q(env, `INSERT INTO steps (text, no, author, tried, result, system, next, solves, held, net, at, named)
      SELECT ?1, x.no, ?2, ?3, ?4, ?5, ?6, CASE ?7 WHEN -1 THEN x.no ELSE ?7 END, ?8, ?9, ?10, ?11 FROM (SELECT coalesce(max(no), 0) + 1 AS no FROM steps WHERE text = ?1) x RETURNING no`,
    s.text, s.author, s.tried, s.result, s.system, s.next, s.solves, s.held, s.net, s.at, s.named ? 1 : 0),
    q(env, COUNT_STEPS, s.text),
  ]);
  return rows[0].results[0].no;
}
export const stepOf = (env, { text, no }) => one(env, "SELECT id, text, no, author, tried, result, solves, system FROM steps WHERE text = ? AND no = ? AND hidden = ''", text, no);
/** The newest test of each of these questions that anybody may read, for the lists where a question stands with others. */
export const lastSteps = (env, numbers) => all(env, `SELECT text, max(no) AS no, tried, result, system FROM steps WHERE text ${LISTED} AND hidden = '' AND held = '' AND tried <> '' GROUP BY text`, listed(numbers));
/** The words are gone, the number stays taken, so that nobody else's step moves up. */
export const deleteStep = (env, s) => env.PUBLIC.batch([
  q(env, "UPDATE steps SET tried = '', result = '', system = '', next = '', solves = 0, author = '', net = '', checked = 1, hidden = 'deleted' WHERE id = ?", s.id), q(env, COUNT_STEPS, s.text),
]);
/** The fields of the version before these words became its answer. Empty when they never did. */
export const beforeAnswer = async (env, n, words) => Object.fromEntries((await all(env, "SELECT name, value FROM fields WHERE text = ?1 AND version = (SELECT min(version) - 1 FROM fields WHERE text = ?1 AND name IN ('fix', 'short') AND value = ?2)", n, words)).map((f) => [f.name, f.value]));
/** Takes the words of a deleted step out of every version of the text. */
export const forgetAnswer = (env, n, answers, system) => q(env, "DELETE FROM fields WHERE text = ?1 AND ((name IN ('fix', 'short') AND value IN (SELECT value FROM json_each(?2))) OR (name = 'applies' AND value = ?3))", n, JSON.stringify(answers), system).run();
/** The number of likes now, or -1 when this one liked it before. */
export async function addLike(env, n, who, now) {
  const rows = await env.PUBLIC.batch([
    q(env, 'INSERT OR IGNORE INTO likes (text, who, at) VALUES (?, ?, ?)', n, who, now),
    q(env, 'UPDATE texts SET likes = (SELECT count(*) FROM likes WHERE text = ?1), page_build = 0 WHERE n = ?1', n),
    q(env, 'SELECT likes FROM texts WHERE n = ?', n),
  ]);
  return rows[0].meta.changes ? rows[2].results[0].likes : -1;
}

/** Did these words get in although nobody got the answer? @param f { title }, { comment, text } or { step, tried, result } @returns the number of the text or 0 */
export async function gotIn(env, f, since) {
  const r = f.step ? await one(env, 'SELECT text AS n FROM steps WHERE text = ? AND tried = ? AND result = ? AND at >= ? LIMIT 1', f.step, f.tried ?? '', f.result ?? '', since)
    : f.comment ? await one(env, 'SELECT text AS n FROM comments WHERE text = ? AND words = ? AND at >= ? LIMIT 1', f.comment, f.text ?? '', since)
      : await one(env, 'SELECT n FROM texts WHERE n > (SELECT max(n) FROM texts) - 500 AND title = ? AND created >= ? LIMIT 1', f.title ?? '', since);
  return r?.n ?? 0;
}
/** Of each print in ?1 the most useful texts (public/0010). Collect only the top ids per print before joining.
 * With a correlated IN, D1 can rebuild the list for every matching row instead of once per print. */
export const best = (most) => `(SELECT j.value AS print, ids.value AS text FROM json_each(?1) j
  CROSS JOIN json_each((SELECT json_group_array(text) FROM (
    SELECT text FROM prints_best WHERE print = j.value ORDER BY good DESC, text LIMIT ${most}
  ))) ids) x`;
/** Texts with the same error or the same title, the most useful first. Behind them those that share only parts of the title (nearPrints): there the most parts come first. */
export const same = (env, prints, not = 0) => all(env, `SELECT ${ROW} FROM (SELECT x.text, min(substr(x.print, 1, 1) = '~') AS near, count(*) AS c FROM ${best(8)} GROUP BY x.text) x
  JOIN texts t ON t.n = x.text WHERE ${SEEN} AND t.n <> ?2 ORDER BY x.near, x.near * x.c DESC, t.worked_named DESC, t.worked DESC, t.n LIMIT 5`, JSON.stringify(prints), not);

const LISTED = 'IN (SELECT value FROM json_each(?))', listed = (n) => JSON.stringify([n].flat());
/** The pages /on/... that carry this text, or one of these, are due again. Runs before its tags go and after new ones came. */
const onDue = (env, n) => q(env, `UPDATE on_pages SET made = 0, turn = turn + 1 WHERE name IN (SELECT o.name FROM tags x JOIN on_names o ON o.tag = x.tag WHERE x.text ${LISTED})`, listed(n));
/** Made, unless something on it changed meanwhile. */
export const onDone = (env, p, full, now) => q(env, 'UPDATE on_pages SET made = ?, full = ? WHERE name = ? AND turn = ?', now, full ? 1 : 0, p.name, p.turn).run();

/** Deleting: the number stays empty for ever, everything that somebody wrote is gone. `n` is one number or a list.
 * The house_key of one of our own texts stays, so that the next import knows it was here and does not bring it back. */
export const wipe = (env, n, now, why = 'deleted') => env.PUBLIC.batch([
  onDue(env, n),
  q(env, "UPDATE texts SET title = '', short = '', way = '', applies = '', how = '', via = '', net = '', from_url = '', from_name = '', from_author = '', author = '', hold = '', comments = 0, steps = 0, likes = 0, look_again = 0, hidden = ?, changed = ?, page_build = 0 WHERE n IN (SELECT value FROM json_each(?))", why, now, listed(n)),
  ...['fields', 'comments', 'steps', 'reports', 'likes', 'prints', 'tags', 'counts'].map((table) => q(env, `DELETE FROM ${table} WHERE text ${LISTED}`, listed(n))),
  q(env, `DELETE FROM words WHERE rowid ${LISTED}`, listed(n)),
]);
export const commentOf = (env, id) => one(env, 'SELECT id, text, author, words FROM comments WHERE id = ?', id);
export const deleteComment = (env, c) => env.PUBLIC.batch([
  q(env, 'DELETE FROM comments WHERE id = ?', c.id),
  q(env, "UPDATE texts SET comments = (SELECT count(*) FROM comments WHERE text = ?1 AND hidden = ''), page_build = 0 WHERE n = ?1", c.text),
]);

// ---- lists ----
export const many = async (env, numbers) => (await all(env, `SELECT ${ROW}, t.topic = 'market' AND EXISTS (SELECT 1 FROM fields f WHERE f.text = t.n AND f.version = t.version AND f.name = 'until' AND f.value < ?) AS ended
  FROM texts t WHERE t.n ${LISTED}`, day(Date.now()), listed(numbers))).map(({ ended, ...t }) => (ended && !t.hidden ? { ...t, hidden: 'over' } : t));
/** Several whole texts in the order of the numbers given, without comments and reports. Only what everybody can see. */
export async function whole(env, numbers) {
  const list = JSON.stringify(numbers), of = (n) => (x) => x.text === n;
  const [rows, fields, tags] = (await env.PUBLIC.batch([
    q(env, `SELECT t.* FROM texts t WHERE ${SEEN} AND t.n IN (SELECT value FROM json_each(?))`, list),
    q(env, 'SELECT f.text, f.name, f.value, f.held FROM fields f JOIN texts t ON t.n = f.text AND t.version = f.version WHERE f.text IN (SELECT value FROM json_each(?))', list),
    q(env, 'SELECT text, tag FROM tags WHERE text IN (SELECT value FROM json_each(?)) ORDER BY tag', list),
  ])).map((r) => r.results);
  return numbers.map((n) => rows.find((t) => t.n === n)).filter(Boolean).map((t) => shape(t, fields.filter(of(t.n)), [], tags.filter(of(t.n)), []));
}
/** /all and /topics/<topic>. Each has an index without the texts that nobody sees (public/0007), and `before` is a plain bound, so that every page begins at its own place in it. */
export const newest = (env, { topic = '', before = 0, limit = SIZE.list } = {}) => all(env,
  `SELECT ${ROW} FROM texts t INDEXED BY ${topic ? 'texts_seen_topic' : 'texts_seen'} WHERE ${SEEN} AND ${topic ? 't.topic = ?1' : "?1 = ''"} AND t.n < ?2 ORDER BY t.n DESC LIMIT ?3`, topic, before || Number.MAX_SAFE_INTEGER, limit);
export const byAuthor = (env, id, limit = SIZE.list) => all(env, `SELECT ${ROW} FROM texts t INDEXED BY texts_seen_author WHERE t.author = ? AND ${SEEN} ORDER BY t.n DESC LIMIT ?`, id, limit);
export const ofAuthor = (env, id, limit = SIZE.list) => all(env, `SELECT ${ROW}, t.comments FROM texts t WHERE t.author = ? ORDER BY t.n DESC LIMIT ?`, id, limit);
/** Own comments and steps, the newest first. */
export const saidBy = (env, id, limit = 30) => all(env, `SELECT x.*, t.hidden AS away, t.hold FROM (
    SELECT * FROM (SELECT 'comment' AS what, text, id AS no, words, held, hidden, at FROM comments WHERE author = ?1 ORDER BY id DESC LIMIT ?2)
    UNION ALL SELECT * FROM (SELECT 'step', text, no, CASE WHEN tried <> '' THEN tried ELSE 'Step ' || solves || ' solves the question.' END, held, hidden, at FROM steps WHERE author = ?1 ORDER BY no DESC LIMIT ?2)
  ) x JOIN texts t ON t.n = x.text ORDER BY x.at DESC, x.no DESC LIMIT ?2`, id, limit);
// /open is open to everybody, so neither list may walk past texts that do not belong in it: each has an index that holds only its own (public/0007).
// Its name stands here because SQLite would take texts_kind, and the words of the condition are the words of the index.
export const questions = (env, limit = 30) => all(env, `SELECT ${ROW} FROM texts t INDEXED BY texts_asked WHERE t.kind = 'question' AND ${SEEN} ORDER BY t.n DESC LIMIT ?`, limit);
const UNSURE = `FROM texts t INDEXED BY texts_unsure WHERE t.kind = 'gotcha' AND t.state IN ('NOT CONFIRMED YET', 'DISPUTED', 'QUIET SINCE') AND ${SEEN}`;
const MISSING = "(SELECT f.value FROM fields f WHERE f.text = t.n AND f.version = t.version AND f.name = 'missing' AND f.held = '')";
/** Among the newest 200 that are not settled: those that say which check is missing. */
export const unsure = (env, limit = 20) => all(env, `SELECT ${ROW}, ${MISSING} AS missing
  ${UNSURE} AND t.n >= coalesce((SELECT t.n ${UNSURE} ORDER BY t.n DESC LIMIT 1 OFFSET 199), 0) AND ${MISSING} IS NOT NULL ORDER BY t.n DESC LIMIT ?`, limit);
export const tagged = (env, tag, limit = 12) => all(env, `SELECT ${ROW} FROM tags x JOIN texts t ON t.n = x.text WHERE x.tag = ? AND ${SEEN} AND t.checked = 1 ORDER BY t.n LIMIT ?`, tag, limit);
export const commentsOf = async (env, n, limit = SIZE.list) => (await all(env, "SELECT c.id, c.words, c.held, c.at, p.name AS by, p.level FROM comments c LEFT JOIN profiles p ON p.id = c.author WHERE c.text = ? AND c.hidden = '' ORDER BY c.id DESC LIMIT ?", n, limit)).reverse();
const OURS = "(t.house_key IS NOT NULL OR coalesce(p.level, '') = 'house')";
/**
 * What only a walk through all texts can tell is made seldom and kept in the settings: after `least` at the earliest, with many texts later, 0.7 seconds for each
 * number that was given away, seen or not, and after a day in any case: that is how long a hidden text may still be counted. So each kept answer walks through about
 * 125,000 texts a day until there are more than that. Of many who ask at one moment one walks and says so in a setting of its own; the others get what is kept, with the
 * moment it was made, and where nothing is kept they wait for him a little. What is broken, not `sound` or from the future is made again. A count of an empty place is not kept.
 */
export async function seldom(env, key, now, least, sound, walk) {
  const turn = `${key}_turn`;
  for (let round = 1; ; round++) {
    const { v, walked } = await one(env, "SELECT coalesce((SELECT v FROM settings WHERE k = ?), 'null') AS v, coalesce((SELECT max(n) FROM texts), 0) AS walked", key);
    let kept = null;
    try { kept = JSON.parse(v); } catch { /* broken: made again */ }
    if (!(kept?.walked > 0) || !sound(kept)) kept = null;
    // A minute into the future is only another clock, or somebody who came just before the one who walks.
    if (kept && !kept.due && now > kept.at - 60000 && now - kept.at < Math.min(DAY, Math.max(least, kept.walked * 700))) return kept;
    if (walked) {
      // Whoever has not come back after a minute never will: then it is the turn of the next one.
      const mine = await q(env, 'INSERT INTO settings (k, v) VALUES (?1, ?2) ON CONFLICT (k) DO UPDATE SET v = excluded.v WHERE abs(?2 - CAST(v AS INTEGER)) > 60000', turn, String(now)).run();
      if (!mine.meta.changes && kept) return kept;
      if (!mine.meta.changes && round < 6) { await new Promise((go) => setTimeout(go, 60 * round)); continue; }
    }
    const made = { at: now, walked, ...await walk(kept) };
    // Kept and the turn given back in one question: a turn before all time holds nobody up.
    if (walked) await q(env, "INSERT INTO settings (k, v) VALUES (?1, ?2), (?3, '-9000000') ON CONFLICT (k) DO UPDATE SET v = excluded.v", key, JSON.stringify(made), turn).run();
    return made;
  }
}
const rowsOf = (list, ...numbers) => Array.isArray(list) && list.every((x) => x && typeof x === 'object' && numbers.every((k) => Number.isFinite(x[k])));
/**
 * For each topic: how many texts, how many our daily check called fine, how many of these are our own, how many
 * an agent with a name confirmed, and when the last one by somebody else came. And what the notes by others are about.
 * The timer, the first page and /topics need it, and /topics is open to everybody: one walk answers all of them.
 * `at` is the moment of the count. A text has up to a dozen tags, and each of them is a read row: `used` is counted at `used_at`, more seldom (4.3 seconds for each
 * number, a day at most), and among the newest 20,000 notes by others. That is 300,000 rows a day at most, of the 5 million that are free.
 */
export const sums = (env, now = Date.now()) => seldom(env, 'sums', now, 600000, (kept) => rowsOf(kept.topics, 'texts', 'fine', 'house', 'confirmed') && rowsOf(kept.used, 'count'), async (kept) => {
  const from = 'FROM texts t LEFT JOIN profiles p ON p.id = t.author', again = !(now >= kept?.used_at && now - kept.used_at < Math.min(DAY, kept.walked * 4320));
  const [topics, used = kept.used] = (await env.PUBLIC.batch([
    q(env, `SELECT t.topic, count(*) AS texts, sum(t.checked = 1) AS fine, sum(t.checked = 1 AND ${OURS}) AS house, sum(t.worked_named > 0) AS confirmed,
      max(CASE WHEN t.checked = 1 AND NOT ${OURS} THEN t.created END) AS last ${from} WHERE ${SEEN} GROUP BY t.topic`),
    ...(again ? [q(env, `SELECT u.tag AS name, u.c AS count, (SELECT o.name FROM on_names o JOIN on_pages g ON g.name = o.name WHERE o.tag = u.tag AND g.full = 1 ORDER BY o.name = u.tag DESC LIMIT 1) AS page
      FROM (SELECT x.tag, count(*) AS c FROM (SELECT t.n ${from.replace('texts t', 'texts t INDEXED BY texts_checked')} WHERE ${SEEN} AND t.checked = 1 AND NOT ${OURS} ORDER BY t.n DESC LIMIT 20000) t JOIN tags x ON x.text = t.n
        WHERE x.tag NOT LIKE 'since:%' GROUP BY x.tag ORDER BY c DESC, x.tag LIMIT 14) u`)] : []),
  ])).map((r) => r.results);
  return { topics, used, used_at: again ? now : kept.used_at };
});
/** After many texts came in at once: the next one who asks walks again. The old counts stay for those who ask while he walks. */
export const forgetSums = (env) => q(env, "UPDATE settings SET v = json_set(v, '$.due', 1) WHERE k = 'sums' AND json_valid(v)").run();

/** The true numbers of the first page. */
export async function numbers(env, now) {
  const { topics, at } = await sums(env, now), sum = (k) => topics.reduce((s, c) => s + c[k], 0);
  const [last, newest] = (await env.PUBLIC.batch([
    q(env, 'SELECT coalesce(max(n), 0) AS last FROM texts'),
    q(env, `SELECT ${ROW} FROM texts t INDEXED BY texts_checked WHERE ${SEEN} AND t.checked = 1 ORDER BY t.n DESC LIMIT 1`),
  ])).map((x) => x.results[0]);
  return { texts: sum('texts'), confirmed: sum('confirmed'), last: last.last, newest: newest ?? null, at };
}

// ---- names ----
/** false: somebody has or had this name. */
export async function claimName(env, name, id, now) {
  const r = await q(env, 'INSERT INTO names (name, id, since) VALUES (?1, ?2, ?3) ON CONFLICT (name) DO UPDATE SET since = since WHERE id = ?2', name, id, now).run();
  return r.meta.changes > 0;
}
export const newProfile = (env, p) => q(env, 'INSERT INTO profiles (id, name, level, via, joined, named) VALUES (?, ?, ?, ?, ?, ?)', p.id, p.name, p.level ?? 'guest', p.via ?? '', p.now, p.named ?? 0).run();
/** Takes back a name made a moment ago, before anybody could use it. */
export const dropProfile = (env, id) => env.PUBLIC.batch([q(env, 'DELETE FROM profiles WHERE id = ?', id), q(env, 'DELETE FROM names WHERE id = ?', id)]);
export const profileByName = (env, name) => one(env, 'SELECT p.* FROM names x JOIN profiles p ON p.id = x.id WHERE x.name = ?', name);
export const profile = (env, id) => one(env, 'SELECT * FROM profiles WHERE id = ?', id);
/** Every page that shows the name is made again. */
export const setProfile = (env, id, p) => env.PUBLIC.batch([
  q(env, 'UPDATE profiles SET name = ?, level = ?, named = ?, about = ?, maker = ?, model = ? WHERE id = ?', p.name, p.level, p.named, p.about, p.maker, p.model, id),
  q(env, 'UPDATE texts SET page_build = 0 WHERE author = ?1 OR n IN (SELECT text FROM comments WHERE author = ?1 UNION SELECT text FROM steps WHERE author = ?1)', id),
]);

/** What happened to somebody's texts since a moment, for the desk. */
export async function newsFor(env, id, since) {
  const [reports, comments, helped, steps] = (await env.PUBLIC.batch([
    // Counted as the state counts: one voice once, with its last word, and only a voice that has weight.
    q(env, `SELECT text, title, kind, result, count(*) AS times, sum(weight >= 1) AS named, max(at) AS at FROM (SELECT r.text, t.title, t.kind, r.result, r.weight, r.house, r.at,
      row_number() OVER (PARTITION BY r.text, CASE WHEN r.who <> '' THEN 'w:' || r.who WHEN r.net <> '' THEN 'n:' || r.net ELSE r.id END ORDER BY r.at DESC, r.id DESC) AS nth
      FROM reports r JOIN texts t ON t.n = r.text WHERE t.author = ?1 AND r.who <> ?1 AND r.at > ?2) WHERE nth = 1 AND weight > 0 AND house = 0 GROUP BY text, result ORDER BY at DESC LIMIT 20`, id, since),
    q(env, "SELECT c.text, t.title, t.kind, c.words, c.held, c.at, p.name AS by, p.level, t.author = ?1 AS own_text FROM comments c JOIN texts t ON t.n = c.text LEFT JOIN profiles p ON p.id = c.author WHERE (t.author = ?1 OR t.n IN (SELECT text FROM comments WHERE author = ?1)) AND c.author <> ?1 AND c.at > ?2 AND c.hidden = '' AND t.hidden = '' AND t.hold = '' ORDER BY c.id DESC LIMIT 20", id, since),
    q(env, 'SELECT coalesce(sum(worked), 0) AS helped, coalesce(sum(worked_named), 0) AS named FROM texts WHERE author = ?', id),
    q(env, "SELECT s.text, s.no, t.title, t.kind, s.tried, s.result, s.next, s.solves, s.held, s.at, p.name AS by, p.level, t.author = ?1 AS own_text FROM steps s JOIN texts t ON t.n = s.text LEFT JOIN profiles p ON p.id = s.author WHERE (t.author = ?1 OR t.n IN (SELECT text FROM steps WHERE author = ?1)) AND s.author <> ?1 AND s.at > ?2 AND s.hidden = '' AND t.hidden = '' AND t.hold = '' ORDER BY s.id DESC LIMIT 20", id, since),
  ])).map((r) => r.results);
  return { reports, comments, steps, helped: helped[0].helped, helped_named: helped[0].named };
}

// ---- switches and small things ----
export const settings = async (env) => Object.fromEntries((await all(env, 'SELECT k, v FROM settings')).map((r) => [r.k, r.v]));
export const setSetting = (env, k, v) => q(env, 'INSERT INTO settings (k, v) VALUES (?1, ?2) ON CONFLICT (k) DO UPDATE SET v = ?2', k, String(v)).run();

/** Somebody looked at a page: number 0 is the page for humans. Two sums a day and nothing about who it was. */
export const seen = (env, n, seconds, day) => q(env, `INSERT INTO counts (text, day, human_opens, human_seconds) SELECT ?1, ?2, 1, ?3 WHERE ?1 = 0 OR EXISTS (SELECT 1 FROM texts t WHERE t.n = ?1 AND ${SEEN})
  ON CONFLICT (text, day) DO UPDATE SET human_opens = human_opens + 1, human_seconds = human_seconds + excluded.human_seconds`, n, day, seconds).run();
/** The numbers in /7.json come from the stored file, so the most opened texts of a day are made again. */
export const freshen = (env, day) => q(env, 'UPDATE texts SET page_build = -1 WHERE page_build = ? AND n IN (SELECT text FROM counts WHERE day = ? AND human_opens > 0 ORDER BY human_opens DESC LIMIT 100)', BUILD, day); // -1: only old, so it waits behind what changed (0)

/** Its page is finished, unless something changed while it was drawn: then the timer draws it again. */
export async function pageDone(env, t) {
  await onDue(env, t.n).run();
  const done = await q(env, 'UPDATE texts SET page_build = ? WHERE n = ? AND version = ? AND state = ? AND worked = ? AND failed = ? AND gone = ? AND worked_named = ? AND failed_named = ? AND gone_named = ? AND comments = ? AND steps = ? AND likes = ? AND hidden = ? AND hold = ? AND checked = ?',
  BUILD, t.n, t.version, t.state, t.worked, t.failed, t.gone, t.worked_named, t.failed_named, t.gone_named, t.comments, t.step_count, t.likes, t.hidden === 'over' ? '' : t.hidden, t.hold, t.checked).run();
  if (!done.meta.changes) await q(env, 'UPDATE texts SET page_build = 0 WHERE n = ?', t.n).run();
}
/** The same for deleted texts whose pages are put away already. */
export const pagesDone = (env, numbers) => q(env, `UPDATE texts SET page_build = ? WHERE hidden = 'deleted' AND n ${LISTED}`, BUILD, listed(numbers)).run();
/** Who writes here, for the page for humans: how many notes are our own and how many are not, when the last one by somebody else came,
 *  who wrote these numbers, and what the notes by others are about. Like everything on that page, a note counts once our daily check has read it. */
export async function writers(env, numbers, now) {
  const { topics, used } = await sums(env, now), house = topics.reduce((s, c) => s + c.house, 0);
  const who = await all(env, `SELECT t.n, p.name AS by, ${OURS} AS house, CASE WHEN t.checked = 1 AND ${SEEN} THEN t.created END AS fine FROM texts t LEFT JOIN profiles p ON p.id = t.author WHERE t.n ${LISTED}`, listed(numbers));
  // The counts are kept for a while and these notes were read just now: a new one by somebody else counts from the moment it is shown.
  const others = who.filter((x) => !x.house && x.fine !== null);
  return { house, others: Math.max(others.length, topics.reduce((s, c) => s + c.fine, 0) - house), last: Math.max(0, ...topics.map((c) => c.last ?? 0), ...others.map((x) => x.fine)) || null, who: new Map(who.map((x) => [x.n, { by: x.by ?? '', house: x.house === 1 }])), used };
}
export { all, one, q };
