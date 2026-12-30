// One update service for every company on a PC (src/main/updates/update-share.ts over update-link.ts): one company checks
// and downloads, all show the same, a click anywhere installs; every company stops its work first and all take it back when
// one cannot, with its name in the text; an owner that goes is replaced and a pressed Update goes on; a version that failed
// once and a running install hold the next owner back; a form open in any window holds the automatic restart of all back; a company the person quits while all stop for an install brings the
// others back; foreign or broken lines change nothing.
// Real local sockets on addresses only this test uses (a named pipe, on Linux an abstract socket) with scripted updaters.
// Owns: these assertions only. Never: the address or the download folder of a running Autark.

import assert from 'node:assert/strict';
import net from 'node:net';
import { test, type TestContext } from 'node:test';
import { RendererLink } from '../../../src/main/renderer-link.ts';
import { openUpdateLink, updateLinkAddress } from '../../../src/main/updates/update-link.ts';
import { UpdateService } from '../../../src/main/updates/update-service.ts';
import { UpdateShare } from '../../../src/main/updates/update-share.ts';
import { ANSWER_WAIT_MS, DesktopUpdates } from '../../../src/main/updates-wiring.ts';
import { IPC } from '../../../src/shared/api/desktop.ts';
import type { UpdateState } from '../../../src/shared/model/system.ts';
import { desktopDeps, fakeClock, fakeUpdater, settle, until } from './update-fakes.ts';

const skip = process.platform === 'win32' || process.platform === 'linux' ? false : 'no shared update service on this platform';
let count = 0;
function testAddress(): string {
  const name = `autark-updates-test-${process.pid}-${++count}-${Math.random().toString(36).slice(2, 8)}`;
  return process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : `\0${name}`;
}

interface Options { installing?: () => boolean; faster?: number; script?: Parameters<typeof fakeUpdater>[0]; betas?: string[] }

/** One company: its own updater and service (fake clock), connected over the real socket. `faster` shortens the link's waits. */
function company(t: TestContext, address: string, id: string | null, name: string, options: Options = {}) {
  const clock = fakeClock();
  const { updater, calls, fail, emit } = fakeUpdater(options.script);
  const shown: UpdateState[] = [];
  const order: string[] = [];
  const log: string[] = [];
  const can = { refuses: '', drain: Promise.resolve() };
  const faster = options.faster ?? 1;
  const wish = { beta: options.betas?.includes(name) === true }; // this company's beta switch
  const service = new UpdateService(updater, {
    packaged: true, enabled: true, platform: 'win32', arch: 'x64', version: '0.2.0',
    autoDownload: () => true, beta: () => share.betas(),
    facts: () => share.facts(),
    prepareInstall: (to) => share.drainAll(to),
    cancelInstall: () => { share.resumeAll(); },
    openExternal: () => {},
    changed: (state) => share.changed(state),
    ...clock.hooks,
  });
  const facts = { rendererReady: true, idleSeconds: 600, runtimeReady: true, personBusy: false };
  const share: UpdateShare = new UpdateShare({
    address, companyId: id, company: () => name, beta: () => wish.beta, service,
    facts: async () => ({ ...facts }),
    windowReady: async () => {},
    drain: async (to) => { order.push(`drain:${to}`); await can.drain; if (can.refuses) throw new Error(can.refuses); },
    resume: () => { order.push('resume'); return true; },
    quit: () => { order.push('quit'); },
    installing: options.installing ?? (() => false),
    show: (state) => { shown.push(state); },
    log: (line) => { log.push(line); },
    setTimer: (fn, ms) => setTimeout(fn, ms / faster),
    clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
  });
  t.after(() => { share.leave(false); service.dispose(); });
  return {
    share, service, clock, calls, fail, emit, updater, shown, order, log, can, facts, wish,
    owns: () => log.some((line) => line.includes('this company checks')),
    follows: () => shown.length > 0,
  };
}

/** The owner and its followers, connected in this order. */
async function running(t: TestContext, names: string[], options: Options = {}) {
  const address = testAddress();
  const all: ReturnType<typeof company>[] = [];
  for (const [at, name] of names.entries()) {
    const one = company(t, address, at === 0 ? null : `c${at}`, name, options);
    one.share.start();
    await until(() => (at === 0 ? one.owns() : one.follows()), `${name} to connect`);
    all.push(one);
  }
  return { address, all };
}
const checks = async (owner: ReturnType<typeof company>) => { await owner.clock.advance(3000); await settle(); };

test('one address per person and product; none on macOS', () => {
  const scope = { home: 'C:\\Users\\Ada', product: 'Autark', packaged: true };
  const address = updateLinkAddress({ ...scope, platform: 'win32' });
  assert.match(address ?? '', /^\\\\\.\\pipe\\autark-updates-[0-9a-f]{20}$/);
  assert.equal(updateLinkAddress({ ...scope, home: 'c:\\users\\ada', platform: 'win32' }), address);
  assert.notEqual(updateLinkAddress({ ...scope, home: 'C:\\Users\\Bob', platform: 'win32' }), address);
  assert.notEqual(updateLinkAddress({ ...scope, packaged: false, platform: 'win32' }), address);
  assert.equal(updateLinkAddress({ ...scope, platform: 'darwin' }), null);
});

test('several companies: one checks and downloads, all show the same states', { skip }, async (t) => {
  const { all: [first, second, third] } = await running(t, ['Alpha', 'Beta', 'Gamma']);
  await checks(first);
  await until(() => second.share.state.status === 'downloaded' && third.share.state.status === 'downloaded', 'the same state');
  assert.deepEqual([first.calls.check, first.calls.download], [1, 1]);
  for (const other of [second, third]) {
    assert.deepEqual([other.calls.check, other.calls.download], [0, 0], 'a follower never asks or downloads');
    assert.deepEqual(other.share.state, first.share.state);
    assert.ok(other.shown.some((state) => state.status === 'downloading' && state.percent === 40), 'the live percent');
  }
  second.share.focused();
  await second.share.check();
  assert.equal(second.calls.check, 0, 'focus and a check go to the owner too');
});

test('a click in a follower installs: all stop their work first, close together, and the clicked company opens again', { skip }, async (t) => {
  const { all: [first, second, third] } = await running(t, ['Alpha', 'Beta', 'Gamma']);
  await checks(first);
  await until(() => second.share.state.status === 'downloaded', 'the download');
  assert.equal((await second.share.apply()).status, 'installing');
  assert.equal(first.calls.install, 1);
  assert.equal(second.calls.install + third.calls.install, 0, 'one installer');
  for (const one of [first, second, third]) assert.deepEqual(one.order, ['drain:0.3.0']);
  assert.equal(first.share.reopens, 'c1');
  first.share.leave(true);
  await until(() => second.order.includes('quit') && third.order.includes('quit'), 'the others to close');
  assert.ok(!first.order.includes('resume') && !second.order.includes('resume'));
});

test('one click before the download is there is enough, in any company', { skip }, async (t) => {
  const { all: [first, second] } = await running(t, ['Alpha', 'Beta']);
  let finish = () => {};
  first.updater.downloadUpdate = () => new Promise((resolve) => {
    first.calls.download += 1;
    first.emit('download-progress', { percent: 40 });
    finish = () => { first.emit('update-downloaded', { version: '0.3.0' }); resolve(null); };
  });
  await checks(first);
  await until(() => second.share.state.status === 'downloading', 'the download to show');
  await second.share.apply();
  await second.share.apply();
  assert.equal(first.calls.download, 1, 'a second click starts nothing anew');
  finish();
  await until(() => first.calls.install === 1, 'the install');
  assert.deepEqual(second.order, ['drain:0.3.0']);
});

test('clicks in every company during one download: one download, one install, and a company opened meanwhile shows it at once', { skip }, async (t) => {
  const { address, all: [first, second] } = await running(t, ['Alpha', 'Beta']);
  let finish = () => {};
  first.updater.downloadUpdate = () => new Promise((resolve) => {
    first.calls.download += 1;
    first.emit('download-progress', { percent: 40 });
    finish = () => { first.emit('update-downloaded', { version: '0.3.0' }); resolve(null); };
  });
  await checks(first);
  await until(() => second.share.state.status === 'downloading', 'the download to show');
  const third = company(t, address, 'c2', 'Gamma');
  third.share.start();
  await until(() => third.share.state.status === 'downloading', 'the company opened meanwhile to show the running download');
  assert.equal(third.share.state.percent, 40);
  await Promise.all([first.share.apply(), second.share.apply(), second.share.apply(), third.share.apply(), first.share.apply()]);
  assert.equal(first.calls.download, 1, 'no click starts the download anew');
  finish();
  await until(() => first.calls.install === 1, 'the install');
  await settle();
  assert.equal(first.calls.install, 1, 'one restart for all');
  for (const one of [second, third]) assert.deepEqual([one.calls.check, one.calls.download, one.calls.install], [0, 0, 0]);
  for (const one of [first, second, third]) assert.deepEqual(one.order, ['drain:0.3.0'], 'every company stops once');
});

/** A feed whose only news is a beta: a check that allows prereleases finds it, any other one finds nothing. */
function betaFeed(one: Pick<ReturnType<typeof company>, 'updater' | 'calls' | 'emit'>): void {
  one.updater.checkForUpdates = async () => {
    one.calls.check += 1;
    one.emit('checking-for-update');
    if (one.updater.allowPrerelease) one.emit('update-available', { version: '0.3.0-beta.1' });
    else one.emit('update-not-available');
    return null;
  };
}

test('one channel for the PC: the beta switch of a follower reaches the owner, and every company shows the same', { skip }, async (t) => {
  const { all: [first, second] } = await running(t, ['ORENDA', 'Teydra']);
  betaFeed(first);
  await checks(first);
  await until(() => second.share.state.status === 'current', 'no beta while no company wants one');
  second.wish.beta = true;
  second.share.channelChanged();
  await until(() => first.share.state.status === 'downloaded' && second.share.state.status === 'downloaded', 'the beta in both');
  assert.equal(second.share.state.availableVersion, '0.3.0-beta.1');
  assert.deepEqual([first.calls.check, first.calls.download, second.calls.check, second.calls.download], [2, 1, 0, 0], 'the owner checks again at once, the follower never');
  second.wish.beta = false;
  second.share.channelChanged();
  await until(() => first.share.state.status === 'current' && second.share.state.status === 'current', 'the beta let go in every company');
  assert.equal(second.share.state.availableVersion, undefined);
});

test('the channel stays when a company without betas takes the updates over', { skip }, async (t) => {
  const address = testAddress();
  const first = company(t, address, null, 'Alpha');
  first.share.start();
  await until(first.owns, 'Alpha to own');
  const second = company(t, address, 'c1', 'ORENDA', { faster: 10 }); // the first to take over
  second.share.start();
  await until(second.follows, 'ORENDA to follow');
  const third = company(t, address, 'c2', 'Teydra', { betas: ['Teydra'] });
  third.share.start();
  await until(third.follows, 'Teydra to follow');
  for (const one of [first, second, third]) betaFeed(one);
  await checks(first);
  await until(() => second.share.state.status === 'downloaded' && third.share.state.status === 'downloaded', 'the beta Teydra wants, in every company');
  first.share.leave(false);
  await until(second.owns, 'ORENDA to own');
  await until(() => second.share.betas(), 'Teydra to tell the new owner');
  await second.clock.advance(0);
  await until(() => third.share.state.status === 'downloaded' && second.share.state.status === 'downloaded', 'the beta again');
  assert.equal(third.share.state.availableVersion, '0.3.0-beta.1');
  assert.deepEqual([second.calls.check, third.calls.check], [1, 0]);
});

test('the only company that wants betas closes while the beta downloads: the download is kept', { skip }, async (t) => {
  const { all: [owner, teydra] } = await running(t, ['ORENDA', 'Teydra'], { betas: ['Teydra'] });
  betaFeed(owner);
  let finish = () => {};
  owner.updater.downloadUpdate = () => new Promise((resolve) => {
    owner.calls.download += 1;
    owner.emit('download-progress', { percent: 40 });
    finish = () => { owner.emit('update-downloaded', { version: '0.3.0-beta.1' }); resolve(null); };
  });
  await checks(owner);
  await until(() => owner.share.state.status === 'downloading', 'the beta download');
  teydra.share.leave(false);
  teydra.service.dispose();
  const known = (owner.share as unknown as { companies: Map<unknown, unknown> }).companies; // read only: has the owner seen it go?
  await until(() => known.size === 0, 'the owner to see Teydra go');
  finish();
  await until(() => owner.share.state.status === 'downloaded', 'the beta kept, not thrown away');
  assert.equal(owner.share.state.availableVersion, '0.3.0-beta.1');
  assert.equal(owner.calls.check, 1, 'no new check on the channel without betas');
});

test('a download that breaks off tries again by itself, and the click holds', { skip }, async (t) => {
  const { all: [first, second] } = await running(t, ['Alpha', 'Beta'], { script: { downloadFails: 2 } });
  await checks(first);
  await until(() => second.share.state.status === 'error', 'the failure to show');
  assert.match(second.share.state.message ?? '', /goes on by itself/);
  await second.share.apply(); // the second failure
  assert.equal(first.calls.install, 0);
  await first.clock.advance(60_000);
  await until(() => first.calls.install === 1, 'the install without another click');
  assert.equal(first.calls.download, 3);
});

test('one company that cannot stop brings all of them back, and the text names it and why', { skip }, async (t) => {
  const { all: [first, second, third] } = await running(t, ['Alpha', 'Beta', 'Gamma']);
  await checks(first);
  await until(() => second.share.state.status === 'downloaded', 'the download');
  third.can.refuses = 'A draft is not saved.';
  await assert.rejects(second.share.apply(), /“Gamma” cannot restart now\. A draft is not saved\./);
  await until(() => second.order.includes('resume'), 'the work to go on');
  for (const one of [first, second, third]) assert.deepEqual(one.order, ['drain:0.3.0', 'resume']);
  assert.equal(first.calls.install, 0);
  for (const one of [first, second, third]) {
    await until(() => one.share.state.failure === 'restart', 'the reason everywhere');
    assert.equal(one.share.state.status, 'downloaded', 'the download stays');
    assert.match(one.share.state.message ?? '', /“Gamma”/);
  }
  third.can.refuses = '';
  await second.share.apply();
  assert.deepEqual([first.calls.install, first.calls.download], [1, 1], 'the next click installs the same download');
});

test('a company that starts while the others stop is asked too', { skip }, async (t) => {
  const { address, all: [first] } = await running(t, ['Alpha']);
  await checks(first);
  let go = () => {};
  first.can.drain = new Promise((resolve) => { go = resolve; });
  const click = first.share.apply();
  await settle();
  const late = company(t, address, 'late', 'Late');
  late.share.start();
  await until(() => late.order.length > 0, 'the late company to be asked');
  go();
  await click;
  assert.deepEqual(late.order, ['drain:0.3.0']);
  assert.equal(first.calls.install, 1);
});

test('called off and asked again while a company still stops: it stops once and goes with the second install', { skip }, async (t) => {
  const { all: [first, second, third] } = await running(t, ['Alpha', 'Beta', 'Gamma']);
  await checks(first);
  let go = () => {};
  third.can.drain = new Promise((resolve) => { go = resolve; });
  second.can.refuses = 'A draft is not saved.';
  await assert.rejects(first.share.apply(), /“Beta” cannot restart now/);
  second.can.refuses = '';
  const again = first.share.apply();
  await first.share.facts(); // asked after the second drain on the same line: Gamma has heard it
  go();
  await again;
  assert.deepEqual(third.order, ['drain:0.3.0']);
  assert.equal(first.calls.install, 1);
});

test('the owner is asked again while it still stops for a round that was called off: it stops once', { skip }, async (t) => {
  const { all: [first, second, third] } = await running(t, ['Alpha', 'Beta', 'Gamma']);
  let go = () => {};
  first.can.drain = new Promise((resolve) => { go = resolve; });
  const file = second.share.drainAll();
  file.catch(() => {});
  await until(() => third.order.length > 0, 'the round');
  second.share.leave(false);
  await until(() => third.order.includes('resume'), 'the round to be called off');
  const click = first.share.drainAll('0.3.0');
  go();
  await click;
  await settle();
  assert.deepEqual(first.order, ['drain:undefined'], 'the end of the first round takes nothing back from the second');
  assert.deepEqual(third.order, ['drain:undefined', 'resume', 'drain:0.3.0']);
});

test('a build from a file started in a follower stops every company, and an install that does not come gives all back', { skip }, async (t) => {
  const { all: [first, second, third] } = await running(t, ['Alpha', 'Beta', 'Gamma']);
  await second.share.drainAll();
  for (const one of [first, second, third]) assert.deepEqual(one.order, ['drain:undefined']);
  second.share.resumeAll();
  await until(() => third.order.includes('resume') && first.order.includes('resume'), 'all to go on');
  third.can.refuses = 'An agent writes a file.';
  await assert.rejects(second.share.drainAll(), /“Gamma” cannot restart now\. An agent writes a file\./);
  second.share.resumeAll();
  await until(() => first.order.filter((step) => step === 'resume').length === 2, 'all to go on again');
});

for (const successor of ['the one that was clicked', 'another one', 'one that starts just then'] as const) {
  test(`the owner goes in the middle of a download, next is ${successor}: it takes over and the click goes through once`, { skip }, async (t) => {
    const address = testAddress();
    const first = company(t, address, null, 'Alpha');
    const clicked = company(t, address, 'b', 'Beta', { faster: successor === 'the one that was clicked' ? 20 : 0.5 });
    const other = company(t, address, 'c', 'Gamma', { faster: successor === 'another one' ? 20 : 0.5 });
    first.share.start();
    await until(first.owns, 'Alpha to own');
    clicked.share.start();
    await until(clicked.follows, 'Beta to follow');
    if (successor !== 'one that starts just then') { other.share.start(); await until(other.follows, 'Gamma to follow'); }
    first.updater.downloadUpdate = () => { first.emit('download-progress', { percent: 40 }); return new Promise(() => {}); };
    await checks(first);
    await until(() => clicked.share.state.status === 'downloading', 'the download to show');
    await clicked.share.apply();
    const before = clicked.shown.length;
    first.share.leave(false);
    if (successor === 'one that starts just then') other.share.start();
    await until(() => clicked.shown.length > before, 'the loss to show');
    assert.equal(clicked.shown[before].status, 'available', 'no frozen percent');
    assert.equal(clicked.shown[before].availableVersion, '0.3.0');
    const [next, rest] = successor === 'the one that was clicked' ? [clicked, other] : [other, clicked];
    await until(next.owns, 'the new owner');
    await until(() => next.calls.install === 1, 'the click to go on');
    assert.equal(next.calls.download, 1);
    assert.deepEqual([rest.owns(), rest.calls.download, rest.calls.install], [false, 0, 0], 'one owner');
  });
}

test('a click in the window of a company that just took over goes through before its first check', { skip }, async (t) => {
  const { all: [first, second] } = await running(t, ['Alpha', 'Beta']);
  first.updater.downloadUpdate = () => new Promise(() => {});
  await checks(first);
  await until(() => !!second.share.state.availableVersion, 'the offer');
  first.share.leave(false);
  await until(second.owns, 'Beta to own');
  assert.equal(second.share.state.status, 'available', 'still offered');
  await second.share.apply();
  await until(() => second.calls.install === 1, 'the install');
  assert.deepEqual([second.calls.check, second.calls.download], [1, 1]);
});

test('a version whose install failed in one company is not tried again by the owner until a click', { skip }, async (t) => {
  const address = testAddress();
  const first = company(t, address, null, 'Alpha');
  first.share.start();
  await until(first.owns, 'Alpha to own');
  const second = company(t, address, 'b', 'Beta');
  second.share.installFailed('0.3.0');
  second.share.start();
  await until(second.follows, 'Beta to follow');
  await checks(first);
  await until(() => second.share.state.status === 'available', 'the offer');
  assert.equal(first.calls.download, 0);
  await second.share.apply();
  assert.deepEqual([first.calls.download, first.calls.install], [1, 1]);
});

test('a new owner leaves the download alone while an install runs', { skip }, async (t) => {
  let installing = true;
  const one = company(t, testAddress(), null, 'Alpha', { installing: () => installing, faster: 100 });
  one.share.start();
  await until(one.owns, 'Alpha to own');
  await one.share.apply();
  await new Promise((resolve) => setTimeout(resolve, 200));
  await one.clock.advance(60_000);
  assert.equal(one.calls.check, 0);
  installing = false;
  await until(() => one.calls.install === 1, 'the click to go on afterwards');
  assert.equal(one.calls.check, 1);
});

test('automatic restart waits for the company in use', { skip }, async (t) => {
  const { all: [first, second] } = await running(t, ['Alpha', 'Beta']);
  second.facts.idleSeconds = 4;
  assert.deepEqual(await first.share.facts(), { rendererReady: true, idleSeconds: 4, runtimeReady: true, personBusy: false });
  second.facts.runtimeReady = false;
  assert.equal((await first.share.facts()).runtimeReady, false);
  second.facts.personBusy = true;
  assert.equal((await first.share.facts()).personBusy, true, 'a call in one company holds them all');
});

test('an owner that never answers holds no caller for ever', { skip }, async (t) => {
  const address = testAddress();
  const open = new Set<net.Socket>();
  const silent = net.createServer((socket) => { open.add(socket); socket.on('error', () => {}); });
  await new Promise<void>((resolve) => silent.listen(address, resolve));
  t.after(() => { for (const socket of open) socket.destroy(); silent.close(); });
  const one = company(t, address, 'b', 'Beta', { faster: 500 });
  one.share.start();
  await until(() => one.log.some((line) => line.includes('another company has them')), 'Beta to follow');
  assert.equal((await one.share.check()).status, 'idle');
  await assert.rejects(one.share.drainAll('0.3.0'), /did not answer in time/);
  assert.equal(one.calls.check, 0);
});

test('split, merged, unknown and broken lines: the good ones count, an endless one ends only its connection', { skip }, async (t) => {
  const { address, all: [first] } = await running(t, ['Alpha']);
  const socket = net.connect(address);
  t.after(() => socket.destroy());
  let heard = '';
  let closed = false;
  socket.setEncoding('utf8').on('data', (chunk) => { heard += String(chunk); }).on('close', () => { closed = true; }).on('error', () => {});
  socket.write('{"t":"hel');
  await settle();
  socket.write('lo","id":"x","company":"Raw"}\nno json\n[]\n{"t":"dance"}\n{"t":"check","id":7}\n');
  await until(() => heard.includes('"id":7'), 'the answer');
  assert.ok(heard.split('\n')[0].includes('"t":"state"'));
  assert.equal(first.calls.check, 1);
  socket.write('x'.repeat(200_000));
  await until(() => closed, 'the connection to end');
  assert.equal((await first.share.check()).status, 'downloaded', 'the owner works on');
});

// ── as the app wires it (src/main/updates-wiring.ts DesktopUpdates) ──

const SETUP = 'C:\\Users\\me\\dist\\autark-windows-x64.exe';
/** A company's DesktopUpdates on the shared line with its window's real link, as desktop.ts joins them; its real waits run 50 times faster. */
async function desktop(t: TestContext, address: string, id: string | null, name: string, setTimer = (fn: () => void, ms: number): unknown => setTimeout(fn, ms / 50), beta = () => false) {
  const { updater, calls, emit } = fakeUpdater();
  const log: string[] = [];
  const can = { stop: Promise.resolve(), installing: false, auto: false, saved: true };
  const window = new RendererLink({ onReadyChange: () => updates?.reevaluate() });
  const h = desktopDeps({
    updater, autoDownload: () => can.auto, beta, log: (line) => { log.push(line); }, renderer: window,
    now: () => Date.now() * 50, setTimer, clearTimer: (handle) => { clearTimeout(handle as NodeJS.Timeout); },
    share: { address, companyId: id, company: () => name, installing: () => can.installing, quit: () => { h.order.push('quit'); } },
    install: {
      pid: 4242, exe: 'C:\\Autark\\Autark.exe', logs: 'C:\\Autark\\logs', exists: (file) => file === SETUP,
      spawn: (_launch, _logs, events) => { h.order.push('helper'); events.started(); }, quit: () => { h.order.push('quit'); },
    },
  });
  h.deps.runtime.stop = async () => { await can.stop; h.order.push('stop'); };
  let updates: DesktopUpdates | undefined;
  window.attach({ id: 1, isDestroyed: () => false, getOSProcessId: () => 0, setBackgroundThrottling: () => {}, send: (channel, request) => { if (channel === IPC.prepareRestart) { h.order.push('drafts'); window.ack(Number(request), can.saved); } } });
  window.finishedLoading();
  window.setReady(true);
  updates = new DesktopUpdates(h.deps);
  t.after(() => updates.dispose());
  updates.start();
  await until(() => log.some((line) => /this company checks|another company has them/.test(line)), `${name} to connect`);
  return { updates, calls, can, window, order: h.order, log, updater, emit };
}
/** Three companies; the one at `slow` stays in the middle of its stop until `go`. */
async function stopping(t: TestContext, slow: 0 | 1 | 2) {
  const address = testAddress();
  const all = [await desktop(t, address, null, 'Alpha'), await desktop(t, address, 'b', 'Beta'), await desktop(t, address, 'c', 'Gamma')];
  let go = () => {};
  all[slow].can.stop = new Promise((resolve) => { go = resolve; });
  const stopped = () => until(() => all.every((one, at) => one.updates.phase === (at === slow ? 'paused' : 'drained')), 'all but one to stop');
  return { all, go: () => go(), stopped };
}
const resumed = (...some: Array<{ order: string[] }>) => until(() => some.every((one) => one.order.at(-1) === 'start'), 'the others to go on');

test("wired: a no of the owner's window stops no other company, and the log says why", { skip }, async (t) => {
  const address = testAddress();
  const all = [await desktop(t, address, null, 'Alpha'), await desktop(t, address, 'b', 'Beta')];
  const [first, second] = all;
  first.can.saved = false;
  const why = () => first.log.find((line) => line.startsWith('update not installed'));
  await first.updates.updateNow();
  await until(() => why() !== undefined, 'the refusal');
  await settle();
  assert.deepEqual([first.order, second.order], [['drafts'], []], 'no agent of the other company lost its turn');
  assert.match(why() ?? '', /\(retry\): .*“Alpha” cannot restart now\. The window did not confirm that its drafts are saved\./);
  first.can.saved = true;
  await first.updates.apply();
  assert.equal(first.calls.install, 1);
  assert.deepEqual(second.order, ['drafts', 'pause:0.3.0', 'stop']);
});

test('wired: a follower whose beta switch is on makes the owner check on the beta channel', { skip }, async (t) => {
  const address = testAddress();
  const first = await desktop(t, address, null, 'ORENDA'); // its own switch off
  betaFeed(first);
  await desktop(t, address, 'b', 'Teydra', undefined, () => true);
  for (let tries = 0; first.updates.state().availableVersion !== '0.3.0-beta.1'; tries += 1) {
    assert.ok(tries < 50, `the owner never offered the beta Teydra wants (last: ${first.updates.state().status})`);
    await first.updates.check();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
});

test('wired: Update pressed on another PC reaches a follower, and the owner checks, downloads and installs', { skip }, async (t) => {
  const address = testAddress();
  const [first, second] = [await desktop(t, address, null, 'Alpha'), await desktop(t, address, 'b', 'Beta')];
  const answer = await second.updates.updateNow();
  assert.deepEqual([answer.status, answer.availableVersion], ['available', '0.3.0']);
  await until(() => first.calls.install === 1, 'the install');
  assert.deepEqual(second.calls, { check: 0, download: 0, install: 0 });
  for (const one of [first, second]) {
    assert.deepEqual(one.order, ['drafts', 'pause:0.3.0', 'stop']);
    assert.equal(one.updates.phase, 'drained');
  }
  assert.equal(first.updates.reopens, 'b');
  first.updates.commitQuit(true);
  await until(() => second.order.at(-1) === 'quit', 'the other company to close');
});

for (const at of [0, 1] as const) {
  test(`wired: a form opened in ${at === 0 ? 'the owner' : 'another company'} calls the automatic restart of all off, and closing it lets it go`, { skip }, async (t) => {
    const address = testAddress();
    const all = [await desktop(t, address, null, 'Alpha'), await desktop(t, address, 'b', 'Beta')];
    const [first] = all;
    const counting = (on: boolean) => all.every(({ updates }) => updates.state().status === 'downloaded' && !!updates.state().restartAt === on);
    await until(() => first.updates.state().status === 'available', 'the first check');
    first.can.auto = true;
    await first.updates.check();
    await until(() => counting(true), 'the countdown in every window');
    all[at].window.setReady(false); // what the page says while a panel such as the feedback form is open (ui/boot/readiness.ts)
    await until(() => counting(false), 'the countdown to end');
    assert.equal(first.calls.install, 0);
    all[at].window.setReady(true);
    await until(() => first.calls.install === 1, 'the install');
    for (const one of all) assert.equal(one.updates.phase, 'drained');
  });
}

test('wired: the person quits the owner while another company still stops for the install: nothing installs, the others go on', { skip }, async (t) => {
  const { all: [first, second, third], go, stopped } = await stopping(t, 2);
  await first.updates.check();
  const click = first.updates.apply();
  click.catch(() => {});
  await stopped();
  first.updates.commitQuit(false);
  go();
  await resumed(second, third);
  for (const other of [second, third]) {
    assert.ok(!other.order.includes('quit'));
    assert.equal(other.updates.phase, 'active');
  }
  assert.equal(first.calls.install, 0, 'no installer starts behind the quit');
});

for (const slow of [0, 2] as const) {
  test(`wired: the person quits the follower that asked while ${slow === 0 ? 'the owner' : 'another follower'} still stops: the others go on`, { skip }, async (t) => {
    const { all: [first, second, third], go, stopped } = await stopping(t, slow);
    const install = second.updates.installFile(SETUP);
    install.catch(() => {});
    await stopped();
    second.updates.commitQuit(false);
    go();
    await assert.rejects(install);
    await resumed(first, third);
    for (const other of [first, third]) {
      assert.ok(!other.order.includes('quit'));
      assert.equal(other.updates.phase, 'active');
    }
    assert.ok(!second.order.includes('helper'), 'no installer starts behind the quit');
  });
}

test('wired: the owner goes while a follower prepares a build from a file: it does not install over the companies that go on', { skip }, async (t) => {
  const { all: [first, second, third], stopped } = await stopping(t, 0);
  const install = second.updates.installFile(SETUP);
  install.catch(() => {});
  await stopped();
  first.updates.commitQuit(false);
  await assert.rejects(install, /closed in the middle of the preparation/);
  await resumed(second, third);
  assert.ok(!second.order.includes('helper'));
});

test('wired: a quit while the installer runs on this PC still closes every company', { skip }, async (t) => {
  const { all: [first, second, third], go } = await stopping(t, 2);
  go();
  await first.updates.check();
  await first.updates.apply();
  first.can.installing = true;
  first.updates.commitQuit(false); // Windows: the installer's own close request looks like the person's quit
  await until(() => second.order.at(-1) === 'quit' && third.order.at(-1) === 'quit', 'the others to close');
});

test('wired: an owner that says nothing leaves the other PC with an answer', { skip }, async (t) => {
  const address = testAddress();
  const open = new Set<net.Socket>();
  const silent = net.createServer((socket) => { open.add(socket); socket.on('error', () => {}); });
  await new Promise<void>((resolve) => silent.listen(address, resolve));
  t.after(() => { for (const socket of open) socket.destroy(); silent.close(); });
  // Only updateNow's own limit ever runs out here.
  const one = await desktop(t, address, 'b', 'Beta', (fn, ms) => (ms === ANSWER_WAIT_MS ? setTimeout(fn, 20) : undefined));
  assert.equal((await one.updates.updateNow()).status, 'idle');
});

test('wired: a build from a file started in a follower stops and closes every company', { skip }, async (t) => {
  const address = testAddress();
  const [first, second, third] = [await desktop(t, address, null, 'Alpha'), await desktop(t, address, 'b', 'Beta'), await desktop(t, address, 'c', 'Gamma')];
  await second.updates.installFile(SETUP);
  assert.deepEqual(second.order, ['drafts', 'pause', 'stop', 'helper', 'quit']);
  for (const other of [first, third]) assert.deepEqual(other.order, ['drafts', 'pause', 'stop']);
  second.updates.commitQuit(true);
  await until(() => first.order.at(-1) === 'quit' && third.order.at(-1) === 'quit', 'the others to close');
});

test('a company that quits never takes the updates over', { skip }, async (t) => {
  const address = testAddress();
  const events: string[] = [];
  const link = (name: string) => openUpdateLink({
    address, log: () => {},
    onOwn: () => events.push(`${name} owns`), onFollow: () => events.push(`${name} follows`),
    onLost: () => events.push(`${name} lost`), onGone: () => events.push(`${name} gone`), onMessage: () => {},
  });
  const first = link('first');
  await until(() => events.includes('first owns'), 'the owner');
  const second = link('second');
  await until(() => events.includes('second follows'), 'the follower');
  second.dispose();
  await until(() => events.includes('first gone'), 'the owner to see it');
  first.dispose();
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.ok(!events.includes('second owns') && !events.includes('second lost'));
  t.diagnostic(events.join(', '));
});
