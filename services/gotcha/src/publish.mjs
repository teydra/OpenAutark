// Puts finished pages into the bucket. A page there is served without this program, so reading costs nothing and never fails.
import { getText, commentsOf, pageDone, versionOf } from './store.mjs';
import { toHtml, toMarkdown } from './page.mjs';
import { awaySpec, commentsSpec, emptySpec, linksSpec, oldSpec, textJson, textSpec } from './texts.mjs';

export const TYPE = { html: 'text/html; charset=utf-8', md: 'text/markdown; charset=utf-8', json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8', xml: 'application/xml; charset=utf-8', svg: 'image/svg+xml' };
const KEPT = 'public, max-age=120';
export const put = (env, key, body, type = 'html') => env.PAGES.put(key, body, { httpMetadata: { contentType: TYPE[type], cacheControl: KEPT } });

/** A weak agent adds a slash, an address at the end of a sentence takes the dot along: both find the page. */
export async function putPage(env, key, spec, md = false) {
  const html = toHtml(spec);
  await Promise.all([put(env, key, html), put(env, `${key}/`, html), put(env, `${key}.`, html), ...(md ? [put(env, `${key}.md`, toMarkdown(spec), 'md')] : [])]);
}

/** Lines that a part adds to a text, for example the open steps of a question. Set by the worker, so that this file needs no part. */
let extraLines = async () => [];
export const addLines = (f) => { extraLines = f; };
export const linesOf = (env, t) => extraLines(env, t);

const olds = (t) => Array.from({ length: t.version - 1 }, (_, i) => `${t.n}.v${i + 1}`);
/** What is waiting, hidden or deleted: its number answers, everything else of it goes. */
export async function putAway(env, t) {
  await putPage(env, String(t.n), awaySpec(t), true);
  await put(env, `${t.n}.json`, `${JSON.stringify(textJson(t), null, 1)}\n`, 'json');
  await env.PAGES.delete([`${t.n}.links`, `${t.n}.comments`, ...olds(t)]);
}

/** Makes all pages of one number again. Returns the text, or null when the number does not exist. */
export async function publish(env, n) {
  const t = await getText(env, n);
  if (!t) return null;
  if (t.hidden || t.hold) await putAway(env, t);
  else {
    // An advert has no old versions: what was corrected in it, a pay or a name, is over at once.
    const data = `${JSON.stringify(textJson(t), null, 1)}\n`, advert = t.topic === 'market', before = t.version > 1 && !advert ? await versionOf(env, t, t.version - 1) : null;
    if (advert && t.version > 1) await env.PAGES.delete(olds(t));
    await Promise.all([
      putPage(env, String(n), textSpec(t, await extraLines(env, t)), true),
      put(env, `${n}.json`, data, 'json'),
      put(env, `${n}.links`, toHtml(linksSpec(t))),
      ...(t.comments > t.comments_shown.length ? [commentsOf(env, n).then((list) => put(env, `${n}.comments`, toHtml(commentsSpec(t, list))))] : [env.PAGES.delete(`${n}.comments`)]),
      ...(before ? [put(env, `${n}.v${t.version - 1}`, toHtml(oldSpec(before, t.version - 1)))] : []),
    ]);
  }
  await pageDone(env, t);
  return t;
}
/** For answers: what was written is safe in the database, so a failing bucket only means that the timer makes the page later. */
export async function publishSoon(env, n) {
  try { return await publish(env, n); } catch { return null; }
}

/** The numbers ahead say that nothing is written there yet, instead of a bare error. Nobody keeps such a page: whoever looked at a number just before it was written would see "not written yet" for two more minutes. */
export async function emptyPages(env, from, to, live = false) {
  // On the timer somebody can publish even after the last number was read. Never overwrite either page.
  const onlyIf = live ? new Headers({ 'if-none-match': '*' }) : undefined;
  for (let n = from; n <= to; n += 10) {
    await Promise.all(Array.from({ length: Math.min(10, to - n + 1) }, (_, i) => {
      const html = toHtml(emptySpec(n + i));
      return Promise.all([String(n + i), `${n + i}/`].map((key) => env.PAGES.put(key, html, { onlyIf, httpMetadata: { contentType: TYPE.html, cacheControl: 'no-store' } })));
    }));
  }
}
