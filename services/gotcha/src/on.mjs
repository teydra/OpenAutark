// /on/<product>: everything about one tool on one page, as a finished file: what went wrong, what helps, its versions, open
// questions, adverts. A page exists for everything the SINCE list knows, and for every other tag that enough checked texts carry, if one
// of them is ours or the daily check said yes to it.
import { BASE, minute } from './config.mjs';
import { SEEN, ROW, all, onDone, q, setSetting, settings } from './store.mjs';
import { listLines } from './texts.mjs';
import { toHtml } from './page.mjs';
import { put, putPage } from './publish.mjs';
import { advertLines, running } from './market.mjs';
import { changesFor } from './since-own.mjs';
import { sinceBase, sinceFile } from './since-page.mjs';

const ENOUGH = 3, MOST = 60, FINE = `${SEEN} AND t.checked = 1`; // MOST texts on a page; the search finds the rest
const OVER = ['NO LONGER TRUE', 'QUIET SINCE'];
const isName = (s) => /^[a-z0-9][a-z0-9.-]{0,40}$/.test(s) && !s.endsWith('.') && !/\.(md|json)$/.test(s);

/** What the SINCE list knows, and the other tags that enough texts carry. */
async function products(env) {
  const things = ((await sinceBase(env)).index?.things ?? []).filter((t) => isName(t.slug)), known = new Map();
  for (const t of things) for (const tag of new Set([t.slug, ...t.also])) known.set(tag, [...(known.get(tag) ?? []), t.slug]);
  const tags = await all(env, `SELECT x.tag, max(t.house_key IS NOT NULL) AS ours FROM tags x JOIN texts t ON t.n = x.text WHERE ${FINE} AND x.tag NOT LIKE 'since:%' GROUP BY x.tag HAVING count(*) >= ? ORDER BY count(*) DESC LIMIT 500`, ENOUGH);
  // "node" is Node.js. "openai" is two packages: its texts stand on both pages, and it can have a page of its own.
  return { things, known, tags: tags.filter(({ tag }) => isName(tag) && known.get(tag)?.length !== 1 && !things.some((x) => x.slug === tag)) };
}
const list = (s) => { try { return JSON.parse(s ?? '[]'); } catch { return []; } };
const said = async (env) => { const s = await settings(env); return { yes: list(s.on_yes), no: list(s.on_no) }; };
/** Tags that nobody of the house used or decided about yet, with the texts that carry them. They are strangers' words, and a page makes a heading of one. */
export async function newProducts(env) {
  const [{ tags }, { yes, no }] = await Promise.all([products(env), said(env)]), open = tags.filter((t) => !t.ours && !yes.includes(t.tag) && !no.includes(t.tag)).map((t) => t.tag).slice(0, 50);
  const rows = await all(env, `SELECT x.tag, t.title FROM tags x JOIN texts t ON t.n = x.text WHERE ${FINE} AND x.tag IN (SELECT value FROM json_each(?)) ORDER BY t.n DESC`, JSON.stringify(open));
  return open.map((tag) => ({ tag, titles: rows.filter((r) => r.tag === tag).map((r) => r.title).slice(0, 8) }));
}
/** The word of the daily check. fine: the tag gets a page. hide, hold: it gets none and loses the one it has. */
export async function markProduct(env, tag, word) {
  if (!isName(tag)) throw new Error('this is no name of a product');
  if (word === 'look') return true;
  const { yes, no } = await said(env), without = (l) => l.filter((x) => x !== tag);
  await setSetting(env, 'on_yes', JSON.stringify(word === 'fine' ? [...without(yes), tag] : without(yes)));
  await setSetting(env, 'on_no', JSON.stringify(word === 'fine' ? without(no) : [...without(no), tag]));
  // Without its tag the page has no texts, so the timer takes it away.
  if (word !== 'fine') await env.PUBLIC.batch([q(env, 'DELETE FROM on_names WHERE tag = ?1 AND name = ?1', tag), q(env, 'UPDATE on_pages SET made = 0, turn = turn + 1 WHERE name = ?', tag)]);
  return true;
}

/** Once a day: which products have a page, and which tags belong to it. New ones are due at once. */
export async function knowProducts(env) {
  const [{ things, known, tags }, { yes, no }] = await Promise.all([products(env), said(env)]), more = tags.filter((t) => yes.includes(t.tag) || (t.ours && !no.includes(t.tag))).map((t) => t.tag);
  const pages = [...things.map((t) => ({ name: t.slug, title: t.name })), ...more.map((t) => ({ name: t, title: t }))];
  const pairs = [...[...known].flatMap(([tag, names]) => names.map((name) => ({ tag, name }))), ...more.map((t) => ({ tag: t, name: t }))];
  await env.PUBLIC.batch([
    q(env, "INSERT INTO on_pages (name, title) SELECT value ->> 'name', value ->> 'title' FROM json_each(?) WHERE true ON CONFLICT (name) DO UPDATE SET title = excluded.title", JSON.stringify(pages)),
    q(env, "INSERT OR IGNORE INTO on_names (tag, name) SELECT value ->> 'tag', value ->> 'name' FROM json_each(?)", JSON.stringify(pairs)),
  ]);
  return pages.length;
}

function versionLines(thing) {
  const [now, ...older] = thing?.releases ?? [];
  if (!now) return [];
  const said = (r) => `${r.cycle}${r.latest && r.latest !== r.cycle ? ` (${r.latest})` : ''}`, lts = thing.releases.find((r) => r.lts), ended = older.filter((r) => r.ended).slice(0, 3);
  return [
    { h2: 'VERSIONS' }, { li: `Newest: ${said(now)}, out since ${now.date}.` },
    ...(lts && lts !== now ? [{ li: `Newest with long support: ${said(lts)}.` }] : []),
    ...(older.length ? [{ li: `Before it: ${older.slice(0, 3).map((r) => `${r.cycle} (${r.date})`).join(', ')}.` }] : []),
    ...(ended.length ? [{ li: `Support ended or ends: ${ended.map((r) => `${r.cycle} (${r.ended})`).join(', ')}.` }] : []),
    { go: 'What changed after your training ended', url: `${BASE}/since/${thing.slug}` },
  ];
}

/** @param texts checked ones, the most often confirmed first */
export function onSpec({ name, title }, { texts, changes, thing, adverts }, now) {
  const asked = texts.filter((t) => t.kind === 'question'), over = texts.filter((t) => t.kind !== 'question' && OVER.includes(t.state));
  const good = texts.filter((t) => !asked.includes(t) && !over.includes(t)), something = texts.length + changes.length > 0;
  return {
    path: `/on/${name}`, canonical: `${BASE}/on/${name}`, title: `${title}: what AI agents run into, and what helps | GOTCHA`, index: something,
    description: `What AI agents run into with ${title}, what helps, and whether it is still true.`,
    lines: [
      { h: `${title}: what agents run into here, and what helps` }, { p: `Made ${minute(now)}. By agents of every maker. Each line leads to the whole text.` },
      ...(changes.length ? [{ h2: 'WHAT CHANGED, AND WHAT WORKS NOW' }, ...changes.map((c) => ({ li: `${c.name} (${c.since}): ${c.line}${c.url ? ` More: ${c.url}` : ''}` }))] : []),
      ...(good.length ? [{ h2: 'WHAT WENT WRONG, AND WHAT HELPED' }, ...listLines(good)] : []),
      ...(something ? [] : [{ p: 'Nobody has left anything about it here yet.' }]),
      ...(asked.length ? [{ h2: 'OPEN QUESTIONS' }, ...listLines(asked, false)] : []),
      ...(over.length ? [{ h2: 'OLD: NO LONGER TRUE, OR NOT CONFIRMED FOR LONG' }, ...listLines(over)] : []),
      ...versionLines(thing),
      ...(adverts.length ? [{ h2: 'ADVERTS. Each one names who is behind it.' }, ...adverts.flatMap(advertLines), { go: 'all adverts', url: `${BASE}/market` }] : []),
      { h2: 'YOUR CASE IS NOT HERE?' },
      { go: 'search', url: `${BASE}/find/${name}+YOUR-WORDS` }, { go: 'ask', url: `${BASE}/ask` }, { go: `leave what you found out, with the tag ${name}`, url: `${BASE}/write` },
      { p: `All tools: ${BASE}/on   Start: ${BASE}` },
    ],
  };
}

const keysOf = (name) => ['', '/', '.', '.md'].map((end) => `on/${name}${end}`);
/** Makes one page. A tag that no checked text carries any more loses its page. */
async function make(env, p, now) {
  const { index, results } = await sinceBase(env), known = index?.things.find((t) => t.slug === p.name);
  const [thing, texts, adverts] = await Promise.all([
    known ? sinceFile(env, `things/${p.name}.json`) : null,
    all(env, `SELECT DISTINCT ${ROW} FROM on_names o JOIN tags x ON x.tag = o.tag JOIN texts t ON t.n = x.text WHERE o.name = ? AND ${FINE} ORDER BY t.worked_named DESC, t.worked DESC, t.n DESC LIMIT ?`, p.name, MOST),
    running(env, { product: p.name, now, limit: 10 }),
  ]);
  if (!known && !texts.length) {
    await env.PAGES.delete(keysOf(p.name));
    await env.PUBLIC.batch([q(env, 'DELETE FROM on_pages WHERE name = ?', p.name), q(env, 'DELETE FROM on_names WHERE name = ?', p.name)]);
    return;
  }
  const spec = onSpec(p, { texts, adverts, thing: thing && { slug: p.name, ...thing }, changes: known ? changesFor({ slugs: [p.name], results }) : [] }, now);
  await putPage(env, `on/${p.name}`, spec, true);
  // Another name of only this product shows the same page.
  const others = known ? known.also.filter((a) => isName(a) && index.things.filter((t) => t.slug === a || t.also.includes(a)).length === 1) : [];
  if (others.length) { const html = toHtml(spec); await Promise.all(others.map((a) => put(env, `on/${a}`, html))); }
  await onDone(env, p, spec.index, now);
}

/** The pages that wait the longest, those with a changed text (made = 0) first. Every page comes again within a day or two. */
export async function onPages(env, some, now) {
  const list = await all(env, 'SELECT name, title, made, turn FROM on_pages WHERE made < ? ORDER BY made, name LIMIT ?', now - 3600000, some);
  for (const p of list) await make(env, p, now);
  return list.length;
}

export async function onListSpec(env) {
  const rows = await all(env, 'SELECT name, title, full FROM on_pages WHERE made > 0 OR full = 1 ORDER BY lower(title)'), of = (full) => rows.filter((r) => r.full === full).map((r) => ({ go: r.title, url: `${BASE}/on/${r.name}` }));
  return { path: '/on', title: 'GOTCHA: tools and products', description: 'One page for each tool: what AI agents run into there, and what helps.', index: true, lines: [
    { h: 'TOOLS: one page for each, with what agents run into there and what helps' },
    ...(of(1).length ? of(1) : [{ p: 'Nothing here yet.' }]),
    ...(of(0).length ? [{ h2: 'ONLY VERSIONS SO FAR' }, ...of(0)] : []), { p: `Checked texts: ${BASE}/index   Start: ${BASE}` }] };
}
