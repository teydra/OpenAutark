// The proof of pairing without our server, on a throwaway Linux CI machine: two instances of the packaged app, each
// with its own data, network namespace and screen, with our meeting server really blocked, over the public relays.
//
//   node test/proof-pairing/run.mjs <packaged executable> <output folder> [story ids, e.g. a,c]
//
// PROOF_REQUIRE_ALL=1: a story that waits for a screen fails the run.
// Owns: the network around the stories, what both sides must hold after each, and the report. Never: a step
// (stories.mjs) or a selector (screens.mjs). Needs root through sudo; never runs on a person's PC.

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { build } from '../../scripts/esbuild-api.mjs';
import { screens } from './screens.mjs';
import { PERSON, scrub, Side } from './sides.mjs';
import { STORIES } from './stories.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const [app, out, only] = process.argv.slice(2);
if (!app || !out || process.platform !== 'linux' || !process.env.CI) throw new Error('usage, on a CI machine only: run.mjs <packaged executable> <output folder> [stories]');

const MEETING = 'telecoding-relay.onrender.com';
const relays = JSON.parse(await readFile(path.join(here, '..', '..', 'src', 'shared', 'link', 'find', 'relays-v1.json'), 'utf8'));
const shots = path.resolve(out, 'pictures');
await mkdir(shots, { recursive: true });

function net(...args) {
  const done = spawnSync('bash', [path.join(here, 'net.sh'), ...args], { stdio: 'inherit' });
  if (done.status !== 0) throw new Error(`net.sh ${args[0]} failed`);
}

// One run only, never for main: the stories the other way round. The public relays are blocked and our live meeting
// server is open, so the two apps can only be introduced by it.
function throughServer() {
  net('block', ...relays);
  net('apart');
  for (const ns of ['ppa', 'ppb']) {
    const ask = (...args) => spawnSync('sudo', ['ip', 'netns', 'exec', ns, ...args], { encoding: 'utf8' }).stdout?.trim();
    const code = ask('curl', '-s', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '60', `https://${MEETING}/autark/healthz`);
    const open = relays.filter((name) => !/^(127\.0\.0\.1|::1)\s/.test(ask('getent', 'ahosts', name) ?? ''));
    console.log(`  PROOF ${new Date().toISOString()} ${ns}: meeting server HTTP ${code}; relays not blocked: ${open.length} of ${relays.length}`);
    if (code !== '200' || open.length) throw new Error('the network is not as this run needs it');
  }
}

function network({ id, together, relaysBlocked }) {
  if (id) return throughServer();
  net('block', MEETING, ...(relaysBlocked ? relays : []));
  net(together ? 'together' : 'apart');
  net('check', together ? 'together' : 'apart', ...(relaysBlocked ? relays.slice(0, 3) : []));
}

// ---------------------------------------------------------------- does the built app reach the relays?

async function relayReach() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pp-probe-'));
  const probe = path.join(dir, 'probe.mjs');
  await build({ entryPoints: [path.join(here, 'probe-entry.ts')], outfile: probe, bundle: true, minify: true, platform: 'node', format: 'esm', target: 'node24', external: ['electron'], logLevel: 'warning',
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });
  const [root, a, b] = [32, 32, 32].map((size) => randomBytes(size).toString('hex'));
  const one = (ns, mine, theirs) => new Promise((resolve) => {
    const child = spawn('sudo', ['ip', 'netns', 'exec', ns, 'sudo', '-u', os.userInfo().username, 'env', `HOME=${dir}`, 'ELECTRON_RUN_AS_NODE=1', app, probe, root, mine, theirs], { stdio: ['ignore', 'pipe', 'pipe'] });
    let result;
    let errors = '';
    createInterface({ input: child.stdout }).on('line', (line) => { if (line.startsWith('@@')) result = JSON.parse(line.slice(2)); });
    child.stderr.on('data', (chunk) => { errors += chunk; });
    child.once('close', (code) => resolve(result ?? { failed: `the probe ended with ${code}: ${scrub(errors).slice(-800)}` }));
  });
  const [ppa, ppb] = await Promise.all([one('ppa', a, b), one('ppb', b, a)]);
  return { ppa, ppb, ok: [ppa, ppb].every((side) => side.heard > 0 && side.listed === side.relays) };
}

// ---------------------------------------------------------------- what both sides must hold after a story

/** The devices a side lists besides itself, as the app says. */
async function others(side, holds) {
  if (holds === 'own') {
    const mine = await side.rpc('myId.get');
    return mine.devices.filter((device) => !device.here).map((device) => ({ connected: !!device.online, state: `My ID ${mine.is}, ${device.link ?? 'no reason named'}` }));
  }
  const devices = await side.rpc('devices.list');
  return devices.filter((device) => !device.self && device.status !== 'revoked').map((device) => ({ connected: device.status === 'online', state: device.status }));
}

async function held(side, holds) {
  await side.until('new device', async () => (await others(side, holds)).length > 0, 60_000);
  await side.until('connection', async () => (await others(side, holds)).every((device) => device.connected), 60_000).catch(() => undefined);
  await side.pause(5_000); // a second entry for the same device would be there by now
  const list = await others(side, holds);
  let why = '';
  if (list.some((device) => !device.connected)) {
    const remote = await side.rpc('remote.state').catch(() => undefined);
    why = `; not connected after 60 s (${list[0].state}${remote?.self ? `, this side's meeting server: ${scrub(remote.self.relay ?? remote.self.status ?? 'not said')}` : ''})`;
  }
  return { ok: list.length === 1, connected: !why, line: `${side.role}: ${list.length} new device(s)${list.length === 1 && !why ? ', connected' : why}` };
}

/** What a person connects a second device for: their name there, and their companies to open. Read off the new device's screen. */
async function arrived(old, fresh) {
  const there = async () => {
    const text = await fresh.read('homeMenu');
    return { name: text.includes(PERSON.name), company: text.includes(PERSON.company) };
  };
  await fresh.until('name and company', async () => { const now = await there(); return now.name && now.company; }, 60_000).catch(() => undefined);
  await fresh.shot('in-the-end');
  await old.shot('in-the-end');
  const now = await there();
  return { ok: now.name && now.company, line: `${fresh.role}: the person's name ${now.name ? 'arrived' : 'is MISSING'}, their company ${now.company ? 'arrived' : 'is MISSING'}` };
}

// ---------------------------------------------------------------- one story

async function play(story) {
  console.log(`\nStory ${story.id}: ${story.title}`);
  const shared = { id: story.id, count: 0, notes: [] };
  const roles = story.holds === 'company' ? ['company', story.fresh ?? 'joiner'] : ['old', 'new'];
  const [old, fresh] = roles.map((role, i) => new Side({ ns: ['ppa', 'ppb'][i], role, story: shared, app, shots }));
  const waits = story.needs.filter((key) => screens[key] === null);
  const result = { id: story.id, title: story.title, status: 'passed', lines: [], ways: [], waits };
  try {
    network(story);
    await story.run({ old, fresh });
    if (story.holds) {
      for (const side of [old, fresh]) {
        const state = await held(side, story.holds);
        result.lines.push(state.line);
        if (!state.ok) result.status = 'failed';
        else if (!state.connected && result.status === 'passed') result.status = 'added, NOT connected';
      }
    }
    if (result.status === 'added, NOT connected') for (const side of [old, fresh]) await side.shot('what-it-says-then'); // the reason, for the person
    if (story.holds === 'own' && result.status === 'passed') {
      const state = await arrived(old, fresh);
      result.lines.push(state.line);
      if (!state.ok) result.status = 'failed';
    }
  } catch (error) {
    result.status = 'failed';
    result.lines.push(scrub(error.message).split('\n').slice(0, 6).join(' | '));
    for (const side of [old, fresh]) await side.shot('where-it-stops').catch(() => undefined);
  } finally {
    if (story.holds) {
      for (const side of [old, fresh]) {
        const said = await side.call('ways').catch(() => undefined);
        result.ways.push(`${side.role}: ${said ? `${said.files} log files, ${said.lines.length || 'no'} lines about the way` : 'log not read'}`, ...(said?.lines ?? []).map((line) => `  ${line}`));
      }
    }
    await old.stop();
    await fresh.stop();
  }
  if (result.status === 'failed' && waits.length) result.status = 'waits';
  result.lines.push(...shared.notes);
  result.pictures = shared.count;
  console.log(`Story ${story.id}: ${result.status}`);
  for (const line of [...result.lines, ...result.ways]) console.log(`  ${line}`);
  return result;
}

// ---------------------------------------------------------------- the run

const chosen = only ? STORIES.filter((story) => only.split(',').includes(story.id)) : STORIES;
const results = [];
let reach;
let sameExit = 'not looked at';
let passes = 'not looked at';
try {
  net('up');
  // Whether the two sides have one public address decides what a failed direct connection between them can mean.
  sameExit = spawnSync('bash', [path.join(here, 'net.sh'), 'exit'], { encoding: 'utf8' }).stdout?.trim() || 'not known';
  console.log(`Both sides leave by the same public address: ${sameExit}`);
  network({});
  passes = spawnSync('bash', [path.join(here, 'net.sh'), 'passes'], { encoding: 'utf8' }).stdout?.trim() || 'not known';
  console.log(`One side reaches the other by that address: ${passes}`);
  // This runner passes nothing back to its own address, so no two apps could connect here: another one is asked.
  if (passes !== 'yes') { net('down'); process.exit(3); }
  reach = await relayReach();
  console.log(`Relays from the packaged app: ${JSON.stringify(reach)}`);
  for (const story of chosen) results.push(await play(story));
} finally {
  net('down');
}

const failed = results.filter((story) => story.status === 'failed');
const waiting = results.filter((story) => story.status === 'waits');
const apart = results.filter((story) => story.status === 'added, NOT connected');
const side = (name) => reach[name].failed ?? `heard the other side: ${reach[name].heard > 0 ? `yes, after ${reach[name].seconds} s` : 'no'}; relays open ${reach[name].open}; relay names in the app's runtime ${reach[name].listed} of ${reach[name].relays}`;
const report = [
  '## Pairing without our server',
  '',
  `The public relays were blocked on both sides for every story; our meeting server (${MEETING}) was open.`,
  '',
  `Relays from the packaged app: ${reach.ok ? 'reached' : 'NOT reached'}. Side one: ${side('ppa')}. Side two: ${side('ppb')}.`,
  '',
  '| story | what | result | pictures | said |',
  '|---|---|---|---|---|',
  ...results.map((story) => `| ${story.id} | ${story.title} | ${story.status}${story.status === 'waits' ? ` for ${story.waits.join(', ')}` : ''} | ${story.pictures} | ${story.lines.join('<br>').replaceAll('|', '/')} |`),
  '',
  waiting.length ? `**PROOF NOT COMPLETE: ${waiting.length} stories wait for selectors in test/proof-pairing/screens.mjs.**` : failed.length || apart.length ? '' : '**Every chosen story passed.**',
  apart.length ? `
**Added but not connected: ${apart.map((story) => story.id).join(', ')}. The pictures "what-it-says-then" show what the two screens say.${passes === 'no' ? ' This machine\'s network passes nothing from one side to the other, so no app could connect them directly: run it again, on another machine.' : ''}**` : '',
  '',
  `Both sides leave by the same public address: ${sameExit}. One side reaches the other by it: ${passes}.`,
  '',
  '### What the two logs say about the way',
  '',
  ...results.filter((story) => story.ways.length).flatMap((story) => [`**${story.id}**`, '', '```', ...story.ways, '```', '']),
].join('\n');
await writeFile(path.resolve(out, 'results.md'), report);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report);
console.log(`\n${report}`);
process.exit(!reach.ok || failed.length || apart.length || (waiting.length && process.env.PROOF_REQUIRE_ALL === '1') ? 1 : 0);
