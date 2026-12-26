// What stands first on every SINCE page: what a model writes wrong because its training ended earlier, with the code that works.
// A small model reads the first lines of one page and opens no second one, so the answer has to stand here and not behind a link.
import { BASE } from './config.mjs';
import { ASKED, CHANGES } from './changes.mjs';

const ROOM = 1900; // characters of the rows a model got wrong itself
const nameKey = (name) => name.toLowerCase().trim().replace(/[\s_]+/g, '-');
/** Several lines of code in one: a new line that ended no sentence and no statement becomes a semicolon. */
const oneLine = (text) => text.split(/\s*\n\s*/).filter(Boolean).reduce((all, l) => `${all}${/[;.,:({[]$/.test(all) ? '' : ';'} ${l}`);
const LINES = new Map(CHANGES.map((c) => [c.id, c.line]));
const what = (r) => LINES.get(r.id) ?? `${r.mistake.split(' Only this mistake is counted.')[0]}${r.wayout ? ` What works: ${oneLine(r.wayout)}` : ''}`;

/**
 * What one model got wrong itself.
 * @param results the newest result of each task and model
 * @param names the names of the model that is asked about; only an exact one counts, because a wrong claim about a model must not happen
 * @returns { model, rows }; no model and no rows when we did not measure it or it made no mistake
 */
export function measuredFor(results, names = []) {
  const keys = names.filter(Boolean).map(nameKey);
  const own = results.filter((r) => r.wrong > 0 && (keys.includes(r.model) || keys.includes(nameKey(r.name)))).sort((a, b) => b.wrong / b.tries - a.wrong / a.tries || (a.id < b.id ? -1 : 1));
  if (!own.length) return { rows: [] };
  return { model: own[0].name, rows: own.map(({ id, asked_on, tested_on, mistake, wayout, wrong, tries }) => ({ id, asked_on, tested_on, mistake, wayout, wrong, tries })) };
}

/**
 * The change lines for one page, the most often wrong first.
 * @param month only what came after it; without a month all
 * @param slugs only these things
 * @param results the newest results: they take the place of the counts in changes.mjs
 * @param skip ids that stand on the page already
 */
export function changesFor({ month = '', slugs = null, results = [], skip = [] } = {}) {
  return CHANGES.filter((c) => c.since > month && !skip.includes(c.id) && (!slugs || c.things.some((s) => slugs.includes(s)))).map((c) => {
    const asked = results.filter((r) => r.id === c.id);
    return { id: c.id, name: c.name, things: c.things, since: c.since, line: c.line, wrong: asked.length ? asked.filter((r) => r.wrong > 0).length : c.wrong, asked: asked.length || c.asked || ASKED, ...(c.text && { url: `${BASE}/${c.text}` }) };
  }).sort((a, b) => b.wrong / b.asked - a.wrong / a.asked);
}

/** The section of a model's own mistakes. */
export function measuredLines({ model, rows } = { rows: [] }, name = model) {
  if (!rows.length) return [];
  const lines = [];
  let left = ROOM;
  for (const r of rows) { const li = `${r.tested_on}, wrong ${r.wrong} of ${r.tries} times: ${what(r)}`; if (li.length > left) break; left -= li.length; lines.push({ li }); }
  if (lines.length < rows.length) lines.push({ p: `And ${rows.length - lines.length} more, less often wrong, that do not fit here.` });
  return [{ h2: `Measured on ${name}` }, { p: 'We gave this model small tasks, each several times, and ran every answer. This is what it got wrong, and what works.' }, ...lines];
}

/**
 * The section for everybody: the change lines, then our own texts (the error and the way out in one line, the address under it).
 * A row is a list of lines, so that a page that grows too long loses whole rows.
 */
export function wrongPart(changes, texts) {
  if (!changes.length && !texts.length) return null;
  const has = new Set(changes.map((c) => c.url));
  const head = [{ h2: 'What you would get wrong today' }, ...(changes.length ? [{ p: 'Read this before you write code. We ran the way out in each line on the version it names. "5 of 8 wrong" means: we gave 8 AI models a task about it, and 5 of them wrote it the old way at least once. What is not in this list we have not tested, so its absence is no all-clear.' }] : [])];
  const more = (cut) => { const n = cut.filter((r) => r[0].li).length; return n ? [{ go: `${n} more of these lines`, url: `${BASE}/since.md` }] : []; };
  return { own: true, head, foot: more, rows: [
    ...changes.map((c) => [{ li: `${c.name} (${c.since}${c.wrong ? `, ${c.wrong} of ${c.asked} wrong` : ''}): ${c.line}${c.url ? ` More: ${c.url}` : ''}` }]),
    ...texts.filter((t) => !has.has(t.url)).slice(0, 7).map((t) => [{ u: 'FIX', text: t.line ?? t.title }, { go: 'Read', url: t.url }]),
  ] };
}
