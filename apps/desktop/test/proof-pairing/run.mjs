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

/** One word of net.sh's answer. */
const asked = (...args) => spawnSync('bash', [path.join(here, 'net.sh'), ...args], { encoding: 'utf8' }).stdout?.trim();

function network({ together, relaysBlocked, directClosed, meeting }) {
  // Where this machine's network leads nothing from one side to the other, the host gets an address of its own instead: with no
  // direct way at all between the two, a story about the direct way would say nothing about the app.
  net('direct', directClosed ? 'closed' : meeting && passes !== 'yes' ? 'public' : 'open');
  if (meeting) net('wall');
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

// ---------------------------------------------------------------- what host and guest must have of each other

const GUEST_LINK = 'https://openautark.com/meet/#3-'; // LINK_START in src/shared/link/find/links.ts
const GUEST_PAGE = 'https://openautark.com/meet/3/'; // where the page behind it sends this kind of link
const CONTROL = 'api.github.com';

/** The guest's browser finds names its own way, so it is asked itself whether the block holds for it. */
async function guestBrowser(guest) {
  const { server, other, version } = await guest.browser(MEETING, CONTROL);
  if (server) throw new Error('the meeting server answers the guest\'s browser, so the block does not hold');
  if (!other) throw new Error('the guest\'s browser has no way out, so the block shows nothing');
  const packets = Number(asked('walled'));
  return `guest: Chromium ${version.split('.')[0]}; the meeting server does not answer it, the internet does; ${packets ? `it found the server's address by itself, and ${packets} packets were dropped there` : 'the name alone was enough to block it'}`;
}

const SECONDS = 5;
const grew = (before, now) => now.audio > before.audio + 50 && now.energy > before.energy && now.frames > before.frames + 20 && now.picture;

/** Each one hears and sees the other: what arrives must go on rising, a tile alone counts for nothing. */
async function met(host, guest, { directClosed }) {
  const sides = [[host, 'hostSeesGuest'], [guest, 'guestSeesHost']];
  const lines = [];
  let ok = true;
  for (const [side, key] of sides) {
    let before, now;
    await side.until('sound and picture of the other one', async () => {
      before = await side.media(key);
      if (!before.frames || !before.audio) return false;
      await side.pause(SECONDS * 1000);
      now = await side.media(key);
      return grew(before, now);
    }, 60_000).catch(() => undefined);
    now ??= await side.media(key);
    const fine = grew(before, now);
    const ways = now.ways.map((way) => `${way.for}: ${way.mine} to ${way.theirs}${way.protocol ? `, ${way.protocol}` : ''}`);
    const passedOn = now.ways.length > 0 && now.ways.every((way) => way.mine === 'relay' || way.theirs === 'relay');
    const direct = now.ways.length > 0 && now.ways.every((way) => way.mine !== 'relay' && way.theirs !== 'relay');
    lines.push(`${side.role}: ${fine ? 'hears and sees' : 'does NOT hear and see'} the other; in ${SECONDS} s ${now.audio - before.audio} sound packets, ${now.frames - before.frames} pictures of ${now.width}x${now.height}, ${Math.round((now.bytes - before.bytes) / 1024)} KB more; ${passedOn ? 'passed on by a PC' : direct ? 'direct' : 'ways mixed or none'} (${ways.join('; ') || 'no connection'})`);
    ok &&= fine && (directClosed ? passedOn : direct);
    await side.shot('in-the-end');
  }
  const sockets = await guest.sockets();
  const ours = sockets.filter(({ host: name }) => name.startsWith(MEETING)).length;
  const known = new Set(relays.map((name) => String(name).replace(/^wss:\/\//, '').replace(/\/$/, '')));
  const listed = sockets.filter(({ host: name }) => known.has(name)).length;
  lines.push(`guest: its page opened lines to ${sockets.length} servers: ${listed} public relays of our list, ${ours} our meeting server, ${sockets.length - listed - ours} others`, `packets to the meeting server's own addresses, both sides, whole story: ${asked('walled')}`);
  return { ok: ok && listed > 0, lines };
}

// ---------------------------------------------------------------- one story

async function play(story) {
  console.log(`\nStory ${story.id}: ${story.title}`);
  const shared = { id: story.id, count: 0, notes: [] };
  const roles = story.meeting ? ['host', 'guest'] : story.holds === 'company' ? ['company', story.fresh ?? 'joiner'] : ['old', 'new'];
  const [old, fresh] = roles.map((role, i) => new Side({ ns: ['ppa', 'ppb'][i], role, story: shared, app, shots }));
  const waits = story.needs.filter((key) => screens[key] === null);
  const result = { id: story.id, title: story.title, status: 'passed', lines: [], ways: [], waits };
  try {
    network(story);
    if (story.meeting) result.lines.push(await guestBrowser(fresh));
    await story.run({ old, fresh, opened: (link, page) => {
      if (!link.startsWith(GUEST_LINK)) throw new Error('the guest link is not one to the page on our website');
      if (page !== GUEST_PAGE) throw new Error('the guest link opened another page than the one for guests');
      result.lines.push(`guest: the link from the host's screen opened ${GUEST_PAGE}`);
    } });
    if (story.meeting) {
      const state = await met(old, fresh, story);
      result.lines.push(...state.lines);
      if (!story.directClosed) result.lines.push(passes === 'yes' ? 'the direct way: both behind the router of this machine' : 'the direct way: the guest behind a router, the host with a public address of its own');
      if (!state.ok) result.status = 'failed';
    }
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
    if (story.holds || story.meeting) {
      for (const side of story.meeting ? [old] : [old, fresh]) {
        const said = await side.call('ways').catch(() => undefined);
        if (story.meeting) for (const one of [old, fresh]) result.ways.push(`${one.role}'s page:`, ...(await one.call('tries').catch(() => ['not read'])).map((line) => `  ${line}`));
        if (story.meeting) result.ways.push(`packets from the guest to the host's address: ${asked('passed')}`);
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
  `Our meeting server (${MEETING}) was blocked on both sides for every story.`,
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
