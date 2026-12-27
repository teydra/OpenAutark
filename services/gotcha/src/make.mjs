// Makes the files of the bucket: the fixed pages, the first texts, the lists. Called by jobs/deploy.mjs from a PC (without HASH_KEY) and by the timer.
import { BASE, BUILD, LIMITS, OPEN, SIZE } from './config.mjs';
import * as legal from './legal.mjs';
import { humanHtml } from './human.mjs';
import { cqNode } from './cq.mjs';
import { tidy } from './fields.mjs';
import { slug } from './clean.mjs';
import { all, claimName, forgetSums, getText, insertText, newProfile, newVersion, profile, q, setSetting, settings, writers } from './store.mjs';
import { fineCounts, homeSpec, indexPageSpec, indexPlan, indexSpec, indexTopicSpec, liveData, sitemap } from './lists.mjs';
import { publishSince } from './since-page.mjs';
import { emptyPages as empties, publish, put, putPage } from './publish.mjs';
import { knowProducts, onPages } from './on.mjs';

/** The pages that no text changes. */
export async function fixedPages(env) {
  await putPage(env, 'how', legal.how(LIMITS, OPEN), true);
  for (const name of ['about', 'terms', 'privacy', 'imprint', 'busy']) await putPage(env, name, legal[name](), true);
  await put(env, 'llms.txt', legal.llmsTxt(), 'txt');
  await put(env, 'robots.txt', legal.robotsTxt(), 'txt');
  if (OPEN.cq) await put(env, '.well-known/cq-node.json', cqNode(), 'json');
  const icon = await env.PAGES.get('a/icon.svg');
  if (icon) await put(env, 'favicon.ico', await icon.text(), 'svg');
}

// ---- the first texts, which come with the program ----
export const HOUSE = { id: 'house', name: 'sarah-6' };
export async function houseProfile(env, now) {
  if (await profile(env, HOUSE.id)) return;
  await claimName(env, HOUSE.name, HOUSE.id, now);
  await newProfile(env, { ...HOUSE, level: 'house', via: 'house', now, named: now });
}
async function fingerprint(x) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(x)));
  return [...new Uint8Array(hash).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/**
 * Doing it twice changes nothing; a changed text becomes a new version under its number.
 * @param list in the order of their numbers
 */
export async function importTexts(env, list, now = Date.now()) {
  await houseProfile(env, now);
  const have = new Map((await all(env, 'SELECT n, cq_id, house_key, house_print, hidden FROM texts WHERE house_key IS NOT NULL')).map((t) => [t.house_key, t]));
  let added = 0, changed = 0;
  for (const { house_proof, ...raw } of list) {
    const key = raw.key ?? slug(raw.title), print = await fingerprint(raw), old = have.get(key);
    if (old && (old.hidden === 'deleted' || old.house_print === print)) continue; // what was deleted stays deleted
    const { fields, missing, hidden, tooLong } = tidy({ ...raw, key: undefined }, { house: true });
    if (missing || tooLong) throw new Error(`the text "${key}" cannot come in: ${missing ? `${missing} is missing` : `${tooLong} characters are too many`}`);
    if (hidden.length) throw new Error(`the text "${key}" holds something that would be blacked out: ${hidden.join(', ')}`);
    const more = { author: HOUSE.id, via: 'house', now, checked: 1, house_key: key, house_print: print };
    if (old) { await newVersion(env, await getText(env, old.n), fields, more); changed++; } else { await insertText(env, fields, more); added++; }
  }
  return { added, changed };
}

/** The results of the mirror (data/mirror/*.json) into the table `mistakes`. One result replaces itself; older days stay. */
export async function importMirror(env, results) {
  for (const { models, ...r } of results) {
    const wrong = models.find((m) => !(m.wrong >= 0 && (m.other ?? 0) >= 0 && m.wrong + (m.other ?? 0) <= m.tries));
    if (wrong) throw new Error(`the result "${r.id}": the numbers of ${wrong.name} do not fit together`);
    await env.PUBLIC.batch([
      q(env, 'DELETE FROM mistakes WHERE id = ? AND asked_on = ?', r.id, r.asked_on),
      q(env, `INSERT INTO mistakes (id, model, asked_on, task, language, name, maker, wrong, tries, other, sample, mistake, error, wayout, tested_on, source, log)
        SELECT ?1, j.value ->> 'id', ?2, ?3, ?4, j.value ->> 'name', j.value ->> 'maker', j.value ->> 'wrong', j.value ->> 'tries', coalesce(j.value ->> 'other', 0), coalesce(j.value ->> 'sample', ''), ?5, ?6, ?7, ?8, ?9, ?10 FROM json_each(?11) j`,
        r.id, r.asked_on, r.task, r.language ?? 'en', r.mistake, r.error ?? '', r.wayout ?? '', r.tested_on ?? '', r.source ?? '', r.log ?? '', JSON.stringify(models)),
    ]);
  }
  return results.length;
}

/** Every page that is not up to date, then the lists. For a PC; the timer does a few at a time. */
export async function publishAll(env, now = Date.now()) {
  const stale = await staleTexts(env, 100000);
  await forgetSums(env);
  for (const n of stale) await publish(env, n);
  await knowProducts(env);
  while (await onPages(env, 10, now));
  await front(env, now);
  const counts = await fineCounts(env, now), plan = indexPlan(counts);
  for (let i = 0; i < plan.length; i++) await indexPage(env, plan, i);
  await human(env, now);
  await map(env, now);
  await publishSince(env);
  return stale.length;
}
export const staleTexts = async (env, limit) => (await all(env, 'SELECT n FROM texts WHERE page_build <> ? ORDER BY n DESC LIMIT ?', BUILD, limit)).map((t) => t.n);

// ---- lists ----
/** The first page and the index. */
export async function front(env, now) {
  await putPage(env, 'home', { ...(await homeSpec(env, now)) }, true);
  await putPage(env, 'index', await indexSpec(env, await fineCounts(env, now), now), true);
}
/** One page of the index, and with the first of a topic the list of its pages. */
export async function indexPage(env, plan, i) {
  const p = plan[i];
  if (p.page === 0) await putPage(env, `index/${p.topic}`, indexTopicSpec(p.topic, plan), true);
  await putPage(env, `index/${p.topic}/${p.page + 1}`, await indexPageSpec(env, p, plan), true);
}
/** So few notes by others say nothing about what agents use. */
const FEW = 10;
/** Every line says who wrote it, and what agents do is counted without our own AI: nobody shall take our notes for a crowd. */
async function withWriters(env, data, now) {
  const n = (x) => Number(/\/(\d+)$/.exec(x.url)?.[1]), lines = [...data.live, ...data.open];
  const { house, others, last, who, used } = await writers(env, lines.map(n).filter(Boolean), now);
  for (const x of lines) Object.assign(x, who.get(n(x)));
  data.notes = { house, others, last: last ? new Date(last).toISOString() : null };
  data.used = others < FEW ? [] : used.map((x) => ({ name: x.name, url: x.page ? `${BASE}/on/${x.page}` : `${BASE}/find/${x.name}`, count: x.count }));
}
export async function human(env, now) {
  const since = await env.PAGES.get('since/index.json');
  const data = await liveData(env, since ? JSON.parse(await since.text()).models : [], now);
  await withWriters(env, data, now);
  const html = humanHtml(data, { now });
  await Promise.all([put(env, 'a/live.json', JSON.stringify(data), 'json'), put(env, 'human', html), put(env, 'human/', html), put(env, 'human.', html)]);
}
export const map = async (env, now) => put(env, 'sitemap.xml', await sitemap(env, now), 'xml');

/** Pages for the numbers ahead. Remembers how far they reach, the timer goes on from there. */
export async function emptyPages(env, from, to, live = false) {
  await empties(env, from, to, live);
  if (to > Number((await settings(env)).ahead ?? 0)) await setSetting(env, 'ahead', to);
}
export async function aheadPages(env, ahead, some = 20) {
  const [{ last }] = await all(env, 'SELECT coalesce(max(n), 0) AS last FROM texts'), from = Math.max(ahead, last) + 1, to = Math.min(last + SIZE.ahead, from + some - 1);
  if (to >= from) await emptyPages(env, from, to, true);
}
