// Puts a program into Cloudflare over its API: every file as it is, each as a part of its own.
// Nothing is bundled, so no foreign program has to run here. That works because our files import only each other.
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = resolve(import.meta.dirname, '..');
const MOST = 3 * 1024 * 1024; // what the free plan takes, after gzip
const START = 'start.mjs';
const IMPORT = /(?:^|[;}\n])\s*(?:import|export)\b(?:[^'"`;()]*?\bfrom)?\s*(['"])([^'"\n]+)\1/g;

/** The file a program starts with and all it imports: their text by their path below `root`. */
export function programFiles(main, root = ROOT) {
  const files = new Map(), open = [main];
  while (open.length) {
    const file = open.pop(), name = relative(root, file).split(sep).join('/');
    if (files.has(name)) continue;
    if (name.startsWith('../') || isAbsolute(name)) throw new Error('the program imports a file outside its folder');
    const text = readFileSync(file, 'utf8');
    files.set(name, text);
    for (const [, , from] of text.matchAll(IMPORT)) {
      if (!/^\.\.?\//.test(from)) throw new Error(`${name} imports "${from}": without a bundler only our own files go along`);
      open.push(resolve(dirname(file), from));
    }
  }
  return files;
}

/** What Cloudflare takes: one part that says what the program is and may use, then a part for each file. `settings` are named as in a wrangler file. */
export function programForm(settings, root = ROOT) {
  const files = programFiles(settings.main, root), [first] = files.keys();
  // Cloudflare's own tool always names the first file without a folder. So a line of ours comes first, and every file keeps its place.
  files.set(START, `export { default } from './${first}';\n`);
  const size = gzipSync([...files.values()].join('\n')).length;
  if (size > MOST) throw new Error(`the program has ${size} bytes after gzip, the free plan takes ${MOST}`);
  const form = new FormData();
  form.set('metadata', JSON.stringify({
    main_module: START,
    compatibility_date: settings.compatibility_date,
    bindings: [
      ...Object.entries(settings.vars ?? {}).map(([name, text]) => ({ type: 'plain_text', name, text })),
      ...(settings.d1_databases ?? []).map((d) => ({ type: 'd1', name: d.binding, id: d.database_id })),
      ...(settings.r2_buckets ?? []).map((b) => ({ type: 'r2_bucket', name: b.binding, bucket_name: b.bucket_name })),
      ...(settings.ai ? [{ type: 'ai', name: settings.ai.binding }] : []),
    ],
    keep_bindings: ['secret_text', 'secret_key'], // a new version keeps HASH_KEY and TOKEN
    observability: settings.observability,
  }));
  for (const [name, text] of files) form.set(name, new File([text], name, { type: 'application/javascript+module' }));
  return form;
}

/** The program, then its second addresses closed, then its timer. Safe to run again. */
export async function putProgram(cf, account, settings, root = ROOT) {
  if (settings.workers_dev !== false || settings.preview_urls !== false) throw new Error('a program of ours has no second address');
  const path = `/accounts/${account}/workers/scripts/${settings.name}`;
  await cf.raw('PUT', path, { body: programForm(settings, root) });
  const open = await cf.json('POST', `${path}/subdomain`, { enabled: false, previews_enabled: false });
  if (open?.enabled !== false || open?.previews_enabled !== false) throw new Error('Cloudflare did not close the second address of the program');
  await cf.json('PUT', `${path}/schedules`, settings.triggers.crons.map((cron) => ({ cron })));
}
