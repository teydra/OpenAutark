// Files from a folder into the bucket, and our first texts out of their folder.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const FRESH = 'public, max-age=120';

/** Every file below a folder, as paths with "/". */
export const filesBelow = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => join(f.parentPath, f.name).slice(folder.length + 1).replaceAll('\\', '/')).sort();

/** Sends only what is new or different, in the order given. `list` = [{ path, body, type }]. Returns how many it sent. */
export async function putChanged(bucket, prefix, list) {
  const mark = (etag, type, cache) => `${etag} ${type} ${cache}`; // Cloudflare's etag of a file is the md5 of its content
  const there = new Map();
  for (let cursor; ;) {
    const page = await bucket.list({ prefix, cursor });
    for (const o of page.objects) there.set(o.key, mark(o.etag, o.http_metadata?.contentType, o.http_metadata?.cacheControl));
    if (!page.truncated || !page.cursor) break;
    cursor = page.cursor;
  }
  let sent = 0;
  for (const { path, body, type } of list) {
    if (there.get(prefix + path) === mark(createHash('md5').update(body).digest('hex'), type, FRESH)) continue;
    await bucket.put(prefix + path, body, { httpMetadata: { contentType: type, cacheControl: FRESH } });
    sent++;
  }
  return sent;
}

/** The results of the mirror, one file each. */
export const mirrorResults = (folder) => (existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(folder, f), 'utf8'))) : []);

/**
 * Our first texts in the order of _order.json: their place there is their number.
 * `house_proof` is for us only. It ends here: no program, database, page or message behind this line ever has it.
 */
export function firstTexts(folder) {
  if (!existsSync(join(folder, '_order.json'))) return [];
  const read = (name) => {
    // The message of JSON.parse quotes the file, so it must not get out.
    try { return JSON.parse(readFileSync(join(folder, `${name}.json`), 'utf8')); } catch { throw new Error(`the text ${name} is missing or broken`); }
  };
  const order = read('_order');
  const extra = readdirSync(folder).filter((f) => f.endsWith('.json') && f !== '_order.json' && !order.includes(f.slice(0, -5)));
  if (extra.length || new Set(order).size !== order.length) throw new Error(`_order.json does not fit the folder: ${extra.join(', ') || 'a name stands there twice'}`);
  return order.map((name) => { const { house_proof, ...text } = read(name); return text; });
}
