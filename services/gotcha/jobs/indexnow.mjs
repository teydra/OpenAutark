// Tells Bing and the other search engines of IndexNow which of our pages are new or changed.
//   node jobs/indexnow.mjs --name gotcha [--days 2] [--dry]
// It reads our own public sitemap, so it can never tell anyone about a page that search engines may not see.
// The key is no secret: it lies in a public file and only shows that the sender may write to this host.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { cloudEnv, names, option } from './cloud.mjs';

/** Always the same for one host. It begins with 9, because addresses that begin with a digit are files here. */
export const keyOf = (host) => `9${createHash('sha256').update(`indexnow:${host}`).digest('hex').slice(0, 31)}`;

export function changedIn(sitemap, host, since) {
  const out = [];
  for (const [, block] of sitemap.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const address = /<loc>\s*([^<\s]+)\s*<\/loc>/.exec(block)?.[1];
    const when = Date.parse(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/.exec(block)?.[1] ?? '');
    if (address && when >= since && new URL(address).host === host) out.push(address.replaceAll('&amp;', '&'));
  }
  return [...new Set(out)].slice(0, 10_000);
}

export async function tell({ base, host, days = 2, dry = false, env, fetch: go = fetch, now = Date.now() }) {
  const key = keyOf(host);
  const r = await go(`${base}/sitemap.xml`);
  if (!r.ok) throw new Error(`the sitemap answers ${r.status}`);
  const urlList = changedIn(await r.text(), host, now - days * 864e5);
  if (!urlList.length || dry) return { told: 0, urlList };
  await env.PAGES.put(`${key}.txt`, key, { httpMetadata: { contentType: 'text/plain; charset=utf-8', cacheControl: 'public, max-age=120' } });
  const answer = await go('https://api.indexnow.org/indexnow', { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ host, key, keyLocation: `${base}/${key}.txt`, urlList }) });
  if (![200, 202].includes(answer.status)) throw new Error(`IndexNow answered ${answer.status}`);
  return { told: urlList.length, urlList };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const n = names(option('name')), dry = process.argv.includes('--dry');
    if (n.test && !dry) throw new Error('a test place is never told to search engines: use --dry');
    const done = await tell({ base: n.base, host: n.host, days: Number(option('days', 2)), dry, env: dry ? null : await cloudEnv(n.name) });
    console.log(dry ? `would tell ${done.urlList.length} addresses\n${done.urlList.join('\n')}` : `told ${done.told} addresses`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
