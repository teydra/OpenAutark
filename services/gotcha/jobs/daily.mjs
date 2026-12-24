// Everything our own computer does for the place once a day, in one command. It needs the login, so it is no GitHub job.
//   node jobs/daily.mjs --name gotcha [--out <empty folder for the daily check>]
// 1. makes the SINCE files new, brings them into the bucket and makes /since and /since.md from them    2. counts the readers
// 3. tells search engines what is new                             4. names open notices and objections    5. hands out new texts for daily-check.md
// The steps do not need each other: one that fails is named at the end, and the others still run.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { client, cloudEnv, names, option } from './cloud.mjs';
import { filesBelow, putChanged } from './files.mjs';
import { publishSince } from '../src/since-page.mjs';

const NAME = /^(?:[a-z0-9][a-z0-9.-]*\/)?[a-z0-9][a-z0-9.-]*\.json$/;

/** Only whole, readable JSON files with plain names go up. One broken file stops all of them: yesterday's stay. */
export async function sinceFiles(env, folder) {
  const files = filesBelow(folder).filter((f) => NAME.test(f));
  if (!files.includes('index.json')) throw new Error('the SINCE data has no index.json');
  const ready = files.map((path) => ({ path, body: readFileSync(join(folder, path), 'utf8'), type: 'application/json; charset=utf-8' }));
  for (const { path, body } of ready) { try { JSON.parse(body); } catch { throw new Error(`the SINCE file ${path} is broken`); } }
  // The index last: it must not name a file that is not there yet.
  ready.sort((a, b) => (a.path === 'index.json') - (b.path === 'index.json'));
  return putChanged(env.PAGES, 'since/', ready);
}

const job = (file, ...args) => execFileSync(process.execPath, [join(import.meta.dirname, file), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** When a source looks different, since.mjs writes nothing and stops. Then nothing goes up, and its words stand in the report. */
export async function since(env, make = (dir) => job('since.mjs', '--out', dir)) {
  const dir = mkdtempSync(join(tmpdir(), 'gotcha-since-'));
  try {
    const said = make(dir);
    const sent = await sinceFiles(env, dir);
    await publishSince(env);
    return `${said}; ${sent} new or changed`;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const n = names(option('name')), out = option('out');
  const steps = [
    ['since', async () => since(await cloudEnv(n.name, client()))],
    ['reads', () => job('reads.mjs', '--name', n.name)],
    ['indexnow', () => job('indexnow.mjs', '--name', n.name, ...(n.test ? ['--dry'] : []))],
    ['cases', () => job('house.mjs', 'cases', '--name', n.name)],
    ...(out ? [['new texts', () => job('check.mjs', 'list', '--name', n.name, '--out', out)]] : []),
  ];
  for (const [title, run] of steps) {
    try { console.log(`${title}: ${await run()}`); } catch (error) { console.error(`${title} FAILED: ${(error.stderr || error.message).trim()}`); process.exitCode = 1; }
  }
}
