// <data>/STATUS.md and the prompt's one "System:" line (root/status.ts, Einfach-Runde 29.11.2026):
// - statusText names every state word (ok, fallback, waits, needs you), the empty case and the recent problems;
// - the writer writes once per gather and only when the text changed, follows the watched bus events (a run only when
//   it failed), the log ring, and never throws (a failure logs one warn that does not wake it again);
// - environmentNow opens with "System: all parts ok (details: …)" or the first part that is not (+N more) – from the
//   same facts.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { STATUS_GATHER_MS, StatusMap, statusFacts, statusLines, statusText, systemLine, type StatusFacts } from '../../../src/runtime/root/status.ts';
import { ProblemRing } from '../../../src/runtime/system/log.ts';
import { environmentNow } from '../../../src/runtime/context/environment.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { recordingBus, tempDir } from '../store/helpers.ts';

const log = (warns: string[] = []) => ({ debug() {}, info() {}, warn: (message: string) => { warns.push(message); }, error() {} });

const ALL_OK: StatusFacts = {
  boot: { phase: 'stable', attempts: 0 },
  engines: [{ name: 'Claude Code (Main)', state: 'ok' }, { name: 'Codex', state: 'ok' }],
  retries: 0,
  devices: [{ n: 2, name: 'Laptop', kind: 'pc', state: 'linked', since: Date.UTC(2026, 10, 30, 8, 5), rttMs: 42 }],
  meeting: { status: 'connected' },
  phones: [{ name: 'Pixel', via: 'app', use: 'on' }],
  apps: [{ name: 'Notion', status: 'ok' }],
  voice: 'ready',
  settings: { held: [] },
  problems: [],
};

const NOT_OK: StatusFacts = {
  ...ALL_OK,
  boot: { phase: 'stable', attempts: 2, lastError: 'database busy' },
  engines: [{ name: 'Claude Code (Main)', state: 'needs_login' }, { name: 'Codex', state: 'ok', hold: 'at its limit until 30 Nov 07:00' }, { name: 'Gemini', state: 'error' }],
  retries: 3,
  devices: [
    { n: 2, name: 'Laptop', kind: 'pc', state: 'waiting', since: Date.UTC(2026, 10, 29, 18, 2) },
    { n: 3, name: 'Desk', kind: 'pc', state: 'linked', rttMs: 900, slow: true },
  ],
  meeting: { status: 'connected', held: 'quota' },
  phones: [{ name: 'Pixel', via: 'app', use: 'off' }],
  apps: [{ name: 'Notion', status: 'signin', error: 'sign in again' }],
  voice: 'missing',
  settings: { held: ['voice'], notice: 'In settings.json the voice section was not used.' },
  disk: { freeGb: 1.2 },
  problems: [
    { at: Date.UTC(2026, 10, 29, 14, 3, 22), level: 'warn', message: 'connector slow', fields: { id: 'notion' } },
    { at: Date.UTC(2026, 10, 29, 14, 4, 0), level: 'error', message: 'turn failed' },
  ],
};

test('statusText: all parts ok, no problems', () => {
  const text = statusText(ALL_OK);
  assert.match(text, /^# System status/);
  assert.match(text, /^ok – Engines & accounts: Claude Code \(Main\), Codex signed in$/m);
  assert.match(text, /^ok – Devices: 2 Laptop: linked since 11-30 08:05 UTC \(42 ms\)$/m);
  assert.match(text, /^ok – Meeting server: connected$/m);
  assert.doesNotMatch(text, /^(fallback|waits|needs you) –/m);
  assert.match(text, /## Recent problems\n\nnone since this start/);
  assert.ok(text.split('\n').length <= 60);
});

test('statusText: every state word, with the part and a short reason', () => {
  const text = statusText(NOT_OK);
  console.log(`\n${text}`); // the sample in the report
  assert.match(text, /^needs you – Engines & accounts: Claude Code \(Main\): sign-in lapsed – accounts\.sign_in starts it/m);
  assert.match(text, /^waits – Engines & accounts: Codex: at its limit until 30 Nov 07:00$/m);
  assert.match(text, /^needs you – Engines & accounts: Gemini: error and no other account runs$/m); // the others hold or lapsed
  assert.match(text, /^waits – Work waiting to retry: 3 wakes – each runs again by itself$/m);
  assert.match(text, /^waits – Devices: 2 Laptop: waiting since 11-29 18:02 UTC – work for it waits until it is back$/m);
  assert.match(text, /^fallback – Devices: 3 Desk: linked, slow link \(900 ms\)/m);
  assert.match(text, /^fallback – Meeting server: connected, its fallback tunnel is used up for today/m);
  assert.match(text, /^needs you – Phones: Pixel: phone use is off/m);
  assert.match(text, /^needs you – Connectors: Notion: needs a sign-in – sign in again – apps\.reconnect/m);
  assert.match(text, /^needs you – Voice: no speech to text/m);
  assert.match(text, /^needs you – Settings: section voice of settings\.json not applied .*settings\.rejected\.json/m);
  assert.match(text, /^needs you – Disk: only 1\.2 GB free/m);
  assert.match(text, /^fallback – Start: up after 2 attempts; last error: database busy$/m);
  assert.match(text, /- 2026-11-29 14:03:22 warn: connector slow \(id=notion\)\n- 2026-11-29 14:04:00 error: turn failed/);
  assert.ok(text.split('\n').length <= 60);
  assert.doesNotMatch(text, /@|token|secret/i);
});

test('parts waiting for the budget: STATUS.md says it is Autark\'s own limit', () => {
  const memory = { waiting: 2, waitedMs: 6 * 60_000, freeMiB: 5000, short: 'budget' } as StatusFacts['memory'];
  const line = statusLines({ problems: [], memory }).find((entry) => entry.part === 'Memory');
  assert.equal(line?.word, 'waits');
  assert.match(line!.reason, /^2 turns wait .*Autark uses all the memory it may/);
});

test('an account in error with another account running is a fallback', () => {
  const lines = statusLines({ problems: [], engines: [{ name: 'A', state: 'error' }, { name: 'B', state: 'ok' }] });
  assert.deepEqual(lines.map((entry) => entry.word), ['ok', 'fallback']);
  assert.deepEqual(statusLines({ problems: [], engines: [] }).map((entry) => entry.word), ['needs you']);
});

test('the empty case: nothing readable says so, and the prompt has no line', () => {
  assert.match(statusText({ problems: [] }), /No part could be read yet\./);
  assert.equal(systemLine({ problems: [] }, '/d/STATUS.md'), '');
});

test('the prompt line: all ok, or the first part that is not + how many more', () => {
  const file = path.join('/d', 'STATUS.md');
  assert.equal(systemLine(ALL_OK, file), `System: all parts ok (details: ${file})`);
  const one = systemLine({ ...ALL_OK, voice: 'missing' }, file);
  assert.equal(one, `System: needs you – Voice: no speech to text – the person connects an account in Settings › Models, or asks the AI to download a speech model (details: ${file})`);
  const many = systemLine(NOT_OK, file);
  assert.match(many, /^System: fallback – Start: up after 2 attempts; last error: database busy \(\+\d+ more; details: /);
  assert.ok(many.length < 330);
});

// 02.12.2026 (no WebRTC on phones): the per-phone counters are the health signal of the phones' relay bytes.
test('a phone past its share of the meeting server\'s daily tunnel budget: one fallback line naming every such phone', () => {
  const phone = (name: string, relay: number, overShare?: true) => ({ deviceId: `dev_${name}`, name, direct: 0, relay, since: 0, ...(overShare ? { overShare } : {}) });
  const facts = statusFacts(fakeServices(path.join('/nowhere', 'data'), []), {
    relay: () => ({ status: 'connected', peersOnline: 0, relayed: [], phones: [phone('Pixel 8', 70 * 2 ** 20, true), phone('Galaxy', 5 * 2 ** 20), phone('iPhone', 90 * 2 ** 20, true)] }),
    disk: () => undefined, problems: () => [],
  });
  assert.deepEqual(facts.meeting, { status: 'connected', phonesOver: [{ name: 'Pixel 8', mb: 70 }, { name: 'iPhone', mb: 90 }] });
  const lines = statusLines(facts).filter((entry) => entry.part === 'Meeting server');
  assert.deepEqual(lines.map((entry) => entry.word), ['ok', 'fallback']);
  assert.match(lines[1].reason, /^Pixel 8 \(70 MB\), iPhone \(90 MB\) through its tunnel today – past 25 % of its daily budget per device \(256 MB\); a phone goes direct/);
  assert.deepEqual(statusLines({ problems: [], meeting: { status: 'connected' } }).map((entry) => entry.word), ['ok'], 'no phone over: no line');
});
// ---- the writer

function fakeServices(data: string, accounts: Array<{ label: string; state: string }>): RuntimeServices {
  return {
    paths: { data, workspace: data }, clock: { now: () => 0 },
    accounts: { list: () => accounts.map((account, index) => ({ id: `ac_${index}`, provider: 'claude', enabled: true, email: '', ...account })) },
  } as unknown as RuntimeServices;
}

test('the writer writes once per gather, only when the text changed, and follows the watched events', (t) => {
  const temp = tempDir('wf-status-');
  t.after(temp.cleanup);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const accounts = [{ label: 'Main', state: 'ok' }];
  const recorder = recordingBus();
  const ring = new ProblemRing();
  const writes: string[] = [];
  const map = new StatusMap({
    services: () => fakeServices(temp.dir, accounts), bus: recorder.bus, log: log(), ring,
    writes: { wrote: (file) => { writes.push(path.basename(file)); } },
  });
  const file = path.join(temp.dir, 'STATUS.md');
  map.start();
  assert.equal(existsSync(file), false, 'the first write waits for the gather');
  t.mock.timers.tick(STATUS_GATHER_MS);
  assert.equal(writes.length, 1);
  assert.match(readFileSync(file, 'utf8'), /^ok – Engines & accounts: Main signed in$/m);

  // Three events inside one gather: one gather; the text did not change: nothing written.
  recorder.bus.emit('account.upserted', {} as never);
  recorder.bus.emit('settings.updated', {} as never);
  recorder.bus.emit('apps.changed', { id: 'x' });
  t.mock.timers.tick(STATUS_GATHER_MS);
  assert.equal(writes.length, 1, 'unchanged text is not written again');

  // A change that shows: one more write.
  accounts[0].state = 'needs_login';
  recorder.bus.emit('account.upserted', {} as never);
  t.mock.timers.tick(STATUS_GATHER_MS);
  assert.equal(writes.length, 2);
  assert.match(readFileSync(file, 'utf8'), /^needs you – Engines & accounts: Main: sign-in lapsed/m);

  // A run wakes it only when it failed or was interrupted; an unwatched event never.
  accounts[0].state = 'ok';
  recorder.bus.emit('run.upserted', { status: 'done' } as never);
  recorder.bus.emit('space.upserted', {} as never); // (P9: agent.upserted is watched – an agent's device is a Devices line)
  t.mock.timers.tick(STATUS_GATHER_MS);
  assert.equal(writes.length, 2, 'a finished run and an unwatched event wake nothing');
  recorder.bus.emit('run.upserted', { status: 'failed' } as never);
  t.mock.timers.tick(STATUS_GATHER_MS);
  assert.equal(writes.length, 3);

  // A new log problem is gathered too and shows under "Recent problems".
  ring.add(Date.UTC(2026, 10, 29, 9, 0, 0), 'warn', 'engine slow', { id: 'codex' });
  ring.add(Date.UTC(2026, 10, 29, 9, 0, 1), 'error', 'turn failed');
  t.mock.timers.tick(STATUS_GATHER_MS);
  assert.equal(writes.length, 4, 'two problems, one write');
  assert.match(readFileSync(file, 'utf8'), /- 2026-11-29 09:00:00 warn: engine slow \(id=codex\)\n- 2026-11-29 09:00:01 error: turn failed/);

  map.stop();
  recorder.bus.emit('account.upserted', {} as never);
  accounts[0].state = 'needs_login';
  t.mock.timers.tick(STATUS_GATHER_MS);
  assert.equal(writes.length, 4, 'stopped: no more writes');
});

test('a write that fails logs one warn, never throws, and does not wake itself', (t) => {
  const temp = tempDir('wf-status-fail-');
  t.after(temp.cleanup);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const warns: string[] = [];
  const ring = new ProblemRing();
  const map = new StatusMap({
    services: () => fakeServices(path.join(temp.dir, 'a\0b'), []), bus: recordingBus().bus, log: { ...log(warns), warn: (message: string) => { warns.push(message); ring.add(1, 'warn', message); } }, ring,
  });
  map.start();
  t.mock.timers.tick(STATUS_GATHER_MS);
  assert.deepEqual(warns, ['STATUS.md not written']);
  t.mock.timers.tick(STATUS_GATHER_MS * 3);
  assert.equal(warns.length, 1, 'its own warning does not start another gather');
  map.stop();
});

// ---- the prompt line

const agent = { id: 'ag_a', name: 'Ada' } as Agent;

test('environmentNow: "System: all parts ok" and, with one problem, the first not-ok line', (t) => {
  const temp = tempDir('wf-status-env-');
  t.after(temp.cleanup);
  const accounts = [{ label: 'Main', state: 'ok' }];
  const services = fakeServices(temp.dir, accounts);
  services.status = new StatusMap({ services: () => services, bus: recordingBus().bus, log: log(), ring: new ProblemRing(), sources: { disk: () => undefined } });
  const file = path.join(temp.dir, 'STATUS.md');
  const now = () => environmentNow(services, { agent }).split('\n');
  assert.deepEqual(now(), ['## My environment now', `System: all parts ok (details: ${file})`, 'Engines connected in this Autark system: Claude Code.']);
  accounts[0].state = 'needs_login';
  const lines = now();
  assert.equal(lines[1], `System: needs you – Engines & accounts: Main: sign-in lapsed – accounts.sign_in starts it, the person finishes it (details: ${file})`);
  // The same facts as the page: its first not-ok line is that line.
  assert.ok(services.status.text().includes('needs you – Engines & accounts: Main: sign-in lapsed'));
  // Without the status map (fakes) the section is as before.
  delete services.status;
  assert.ok(!now().some((entry) => entry.startsWith('System:')));
});
