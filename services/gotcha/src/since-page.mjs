// Brings what the SINCE pages need: the files from the bucket, the results of the mirror, and our own texts of the months after.
import { SIZE } from './config.mjs';
import { ROW, SEEN, all } from './store.mjs';
import { readSinceAddress, sheetText, sinceFiles, sincePage } from './since.mjs';
import { changesFor, measuredFor } from './since-own.mjs';
import { stateWords } from './state.mjs';
import { heading, urlOf } from './texts.mjs';
import { message } from './forms.mjs';
import { toHtml, toText } from './page.mjs';
import { put } from './publish.mjs';

export const sinceFile = async (env, name) => { const o = await env.PAGES.get(`since/${name}`); return o ? o.json() : null; };
const file = sinceFile;
/** The newest result of each task and model: SQLite takes the other columns from the row with the highest day. */
const newest = (env) => all(env, 'SELECT id, model, name, tested_on, mistake, wayout, wrong, tries, max(asked_on) AS asked_on FROM mistakes GROUP BY id, model');
let kept = { at: 0, env: null, index: null, results: [] }; // both are the same for everybody, ten minutes in memory are enough
async function same(env) {
  if (kept.env !== env.PAGES || Date.now() - kept.at > 600000) {
    const [index, results] = await Promise.all([file(env, 'index.json'), newest(env)]);
    kept = { at: Date.now(), env: env.PAGES, index, results };
  }
  return kept;
}
export const sinceBase = same;
/** Our texts about what changed after this month, the most useful first; with names only those about these things.
 * Only our own (house_key): this is the page an agent reads before every work, and no stranger may put words there. */
const later = async (env, month, names = []) => (await all(env, `SELECT DISTINCT ${ROW}, (SELECT group_concat(z.tag) FROM tags z WHERE z.text = t.n) AS words FROM tags x JOIN texts t ON t.n = x.text WHERE x.tag > ?1 AND x.tag < 'since:9' AND ${SEEN} AND t.checked = 1 AND t.house_key IS NOT NULL
  AND (?2 = '[]' OR EXISTS (SELECT 1 FROM tags y WHERE y.text = t.n AND y.tag IN (SELECT value FROM json_each(?2)))) ORDER BY t.worked_named DESC, t.worked DESC, t.n LIMIT 14`, `since:${month}`, JSON.stringify(names)))
  .map((t) => ({ number: t.n, title: t.title, line: heading(t), short: t.short, state: stateWords(t), url: urlOf(t.n), tags: (t.words ?? '').split(',') }));

const notReady = () => message('/since', 'Not ready', 'This list is not here at the moment. Please try it again later.');

export async function sinceSpec(env, rest) {
  const { index, results } = await same(env);
  if (!index) return notReady();
  const a = readSinceAddress(rest.slice(0, SIZE.ask), index), files = sinceFiles(a, index);
  const things = a.kind === 'things' ? index.things.filter((t) => a.things.includes(t.slug)) : null;
  const names = things?.flatMap((t) => [t.slug, ...t.also]);
  const [monthData, thingData, texts] = await Promise.all([files.month ? file(env, files.month) : null, Promise.all(files.things.map((f) => file(env, f))), a.month && names?.length !== 0 ? later(env, a.month, names) : []]);
  const measured = things ? undefined : measuredFor(results, a.model ? [a.model.id, a.model.name] : [a.asked]);
  const changes = changesFor({ month: a.month, slugs: things?.map((t) => t.slug), results, skip: measured?.rows.map((r) => r.id) });
  // What we watch but never tested has to say so: an agent took a page without a warning for an all-clear (24 Dec 2026).
  const untested = things?.filter((t) => !changes.some((c) => c.things.includes(t.slug)) && !texts.some((x) => [t.slug, ...t.also].some((n) => x.tags.includes(n)))).map((t) => t.name);
  return sincePage({ ...a, untested, index, monthData, thingData: thingData.filter(Boolean), texts, measured, changes }); // a file that is missing leaves its lines out, not the page
}

/** /since and /since.md as files: every session of a reader may open them, and that must not cost a call of the program. */
export async function publishSince(env) {
  const { index, results } = await same(env);
  if (!index) { // the very first time, before the data came: the addresses answer all the same
    if (!await env.PAGES.get('since')) await Promise.all([put(env, 'since', toHtml(notReady())), put(env, 'since.md', toText(notReady().lines), 'md')]);
    return false;
  }
  const monthData = await file(env, sinceFiles(readSinceAddress('', index), index).month);
  await put(env, 'since', toHtml(await sinceSpec(env, '')));
  await put(env, 'since.md', sheetText({ index, monthData, changes: changesFor({ results }) }), 'md');
  return true;
}
