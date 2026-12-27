// The brake of stage 1, without a token from the dashboard: one run, started every 5 minutes on our own computer (timer.py).
// It takes the program out of its two routes. Then only the files answer, and they cost no call.
//   node guard/by-login.mjs --name gotcha                 one look, and the switch if needed. Near a limit it looks again every 55 seconds
//   ... --failures 2       so many runs before this one failed. From the third on it closes: whoever cannot count must not stay open.
//   ... --release          opens although it should rest until midnight (a person decided so, after changing the limits)
//   ... --pretend-calls 30000 --pretend-now 2026-12-25T00:05:00Z, or --pretend-blind      for trying it out, test names only
// Ends with 0 nothing to do, 10 switched, 12 closed because it cannot count, 1 failed (possibly partly switched).
import { pathToFileURL } from 'node:url';
import { client, names, option, r2 } from '../jobs/cloud.mjs';
import { FRONT, PROGRAM } from './addresses.mjs';
import { ALIVE, applyBrake, decide, near, NOTE_META, readDecision } from './decide.mjs';

const PATIENCE = 2; // failed looks in a row that change nothing
const AGAIN = 55_000; // from one look to the next, while a limit is near
const LAST = 220_000; // the last look of a run starts by then: with a minute for a slow answer it still ends before the next run

/** Changes a route only when it differs. The route itself stays, so there is no moment without one. */
async function setRoute(cf, zone, route, script) {
  if (!route) throw new Error('a route of the program is missing: run jobs/deploy.mjs up');
  if ((route.script ?? null) === script) return false;
  await cf.json('PUT', `/zones/${zone}/workers/routes/${route.id}`, script ? { pattern: route.pattern, script, request_limit_fail_open: true } : { pattern: route.pattern });
  return true;
}

export async function guardByLogin(cf, name, { pretend, failures = 0, release = false } = {}) {
  const n = names(name);
  if (pretend && !n.test) throw new Error('made-up numbers are only for test names');
  const { zone, account } = await cf.zone(n.zone);
  const now = pretend?.now ?? new Date();
  let want;
  try {
    if (pretend instanceof Error) throw pretend;
    want = pretend ? { ...decide(pretend), near: near(pretend) } : await readDecision(cf.graphql, { account, script: n.worker, now });
  } catch (error) {
    if (failures < PATIENCE) throw error;
    want = { open: false, until: null, blind: true, why: `the count could not be read ${failures + 1} times in a row (${error.message})` };
  }
  const bucket = r2(cf, account, n.bucket);
  const alive = () => bucket.put(ALIVE, JSON.stringify({ checked: now.toISOString() }), NOTE_META);
  if (want.waiting) {
    await alive();
    return { ...want, changed: false };
  }
  const routes = await cf.json('GET', `/zones/${zone}/workers/routes`);
  const mine = [PROGRAM, FRONT].map((path) => routes.find((r) => r.pattern === n.host + path));
  const closed = mine.some((route) => route && !route.script);
  const next = await applyBrake(bucket, { want, now, closed, release }, async (open) => {
    const done = await Promise.allSettled(mine.map((r) => setRoute(cf, zone, r, open ? n.worker : null)));
    const failed = done.find((d) => d.status === 'rejected');
    if (failed) throw failed.reason;
    return done.some((d) => d.value);
  });
  if (!want.blind) await alive();
  return { ...next, near: next.near ?? false };
}

/** One run: one look, and while a limit is near another about every minute, until shortly before the next run. */
export async function run(cf, name, { failures = 0, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), clock = Date.now, pretend, release } = {}) {
  const start = clock();
  let done = await guardByLogin(cf, name, { failures, pretend, release }), { changed } = done, missed = 0, gone;
  for (let at = start + AGAIN; done.near && at <= start + LAST; at += AGAIN) {
    if (clock() > at) continue; // the look before took long: its time is over
    await sleep(at - clock());
    try {
      done = await guardByLogin(cf, name, { failures: missed, pretend, release });
      changed ||= done.changed;
      missed = 0;
    } catch (error) { missed++; gone = error; }
  }
  if (missed && !changed) throw gone; // so that the next run goes on counting the failures
  return { ...done, changed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const calls = option('pretend-calls');
  const pretend = process.argv.includes('--pretend-blind') ? new Error('statistics: made up as unreadable')
    : calls === undefined ? undefined : { calls: Number(calls), total: Number(calls), speed: 0, now: new Date(option('pretend-now') ?? Date.now()) };
  try {
    const done = await run(client(), option('name'), { pretend, failures: Number(option('failures', 0)), release: process.argv.includes('--release') });
    console.log(`${done.waiting ? 'unchanged' : done.open ? 'open' : 'RESTS'}${done.changed ? ' (changed now)' : ''}: ${done.why}`);
    process.exitCode = done.blind ? 12 : done.changed ? 10 : 0;
  } catch (error) {
    console.error(`FAILED: ${error.message}`);
    process.exitCode = 1;
  }
}
