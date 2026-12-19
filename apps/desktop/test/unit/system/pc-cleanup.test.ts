// The regular cleaning of the PC (19.12.2026, system/pc-cleanup.ts): when a run happens, what it leaves alone, and what the
// person can read afterwards. Every program here is made up; nothing on the PC is read or closed.
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { EVERY_MS, isShort, judgement, noteClosing, PcCleanup, STAYED_MS, TICK_MS, type CleanupDeps, type ClosingNote } from '../../../src/runtime/system/pc-cleanup.ts';
import type { Program } from '../../../src/runtime/system/unused-programs.ts';

const GIB = 1024 ** 3;
const program = (name: string, pid: number, bytes: number, keep?: string): Program => ({
  name, bytes, pids: [pid, pid + 1], windows: [{ hwnd: pid * 100, pid, title: `${name} window`, enabled: true }], ...(keep ? { keep } : {}),
});

function rig(t: TestContext, over: Partial<CleanupDeps> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'pc-cleanup-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls: string[] = [];
  const notes: ClosingNote[] = [];
  const pc = { now: Date.UTC(2026, 11, 19, 12), free: 1.2 * GIB, programs: [program('chrome', 10, 1.5 * GIB), program('spotify', 20, 0.5 * GIB)] };
  const deps: CleanupDeps = {
    timers: { set: () => 0, clear: () => undefined },
    now: () => pc.now,
    allowed: () => true,
    idleMs: async () => 60 * 60_000,
    agentAtWork: () => false,
    room: async () => ({ ram: { free: pc.free, total: 12 * GIB } }),
    programs: async () => { calls.push('programs'); return pc.programs; },
    judge: async (one) => { calls.push(`judge ${one.name}`); return true; },
    close: async (one) => { calls.push(`close ${one.name}`); return 'closed'; },
    leftovers: async () => { calls.push('leftovers'); },
    stateFile: path.join(dir, '.memory', 'cleanup.state'),
    note: (entry) => { notes.push(entry); },
    warn: () => undefined,
    ...over,
  };
  return { pc, calls, notes, deps, cleanup: new PcCleanup(deps), took: () => calls.splice(0) };
}

test('short is less than 2 GiB or 15 % of the RAM, and Windows\' commit counts like free RAM', () => {
  const room = (free: number, total: number, commit?: number) => ({ ram: { free: free * GIB, total: total * GIB }, ...(commit === undefined ? {} : { commit: commit * GIB }) });
  assert.deepEqual([isShort(room(1.7, 12)), isShort(room(1.9, 12)), isShort(room(1.9, 64)), isShort(room(2.1, 64))], [true, false, true, false]);
  assert.equal(isShort(room(6, 12, 0.5)), true, 'RAM looks free, but programs get no more memory');
});

test('memory is fine: only the own leftovers go, every 30 minutes, and no program is read and no model asked', async (t) => {
  const r = rig(t);
  r.pc.free = 5 * GIB;
  await r.cleanup.tick();
  assert.deepEqual(r.took(), ['leftovers']);
  r.pc.now += TICK_MS;
  await r.cleanup.tick();
  assert.deepEqual(r.took(), []);
  r.pc.now += EVERY_MS;
  await r.cleanup.tick();
  assert.deepEqual(r.took(), ['leftovers']);
});

test('memory is short: the biggest unused program closes, then the next only while memory is still short', async (t) => {
  const r = rig(t);
  r.deps.close = async (one) => { r.calls.push(`close ${one.name}`); r.pc.free += one.bytes; return 'closed'; };
  await r.cleanup.tick();
  assert.deepEqual(r.took(), ['leftovers', 'programs', 'judge chrome', 'close chrome'], 'chrome gave enough back, spotify stays');
  assert.deepEqual(r.cleanup.last(), { at: r.pc.now, names: ['chrome'], bytes: 1.5 * GIB });
  assert.deepEqual(r.notes.map((note) => [note.program.name, note.result, note.by]), [['chrome', 'closed', 'the regular cleaning, 1.2 GB of memory was free']]);
});

test('a run asks three programs at most, and the next one comes after 30 minutes, below 1 GiB with the next tick', async (t) => {
  const r = rig(t);
  r.pc.programs = [1, 2, 3, 4].map((n) => program(`app${n}`, n * 10, GIB));
  await r.cleanup.tick();
  assert.deepEqual(r.took().filter((call) => call.startsWith('close')), ['close app1', 'close app2', 'close app3']);
  r.pc.now += TICK_MS;
  await r.cleanup.tick();
  assert.deepEqual(r.took(), [], 'short, but the last run was 5 minutes ago');
  r.pc.free = 0.8 * GIB;
  await r.cleanup.tick();
  assert.equal(r.took()[0], 'programs', 'turns wait now');
});

test('what the rule keeps is never judged; what the model keeps or what stayed open is left alone for twelve hours', async (t) => {
  const r = rig(t, {});
  r.pc.programs = [program('winword', 30, 2 * GIB, 'it may hold work that Windows does not show'), program('chrome', 10, GIB), program('steam', 20, GIB)];
  r.deps.judge = async (one) => { r.calls.push(`judge ${one.name}`); return one.name !== 'chrome'; };
  r.deps.close = async (one) => { r.calls.push(`close ${one.name}`); return 'open'; };
  await r.cleanup.tick();
  assert.deepEqual(r.took(), ['leftovers', 'programs', 'judge chrome', 'judge steam', 'close steam']);
  assert.deepEqual(r.notes.map((note) => [note.program.name, note.result]), [['steam', 'open']]);
  assert.equal(r.cleanup.last(), undefined, 'nothing was closed');
  r.pc.now += EVERY_MS;
  await r.cleanup.tick();
  assert.deepEqual(r.took(), ['leftovers', 'programs']);
  r.pc.now += STAYED_MS;
  await r.cleanup.tick();
  assert.deepEqual(r.took(), ['leftovers', 'programs', 'judge chrome', 'judge steam', 'close steam']);
});

test('a program that runs on without its window gave no memory back: it stands so in the list, not as closed, and is not asked again', async (t) => {
  const r = rig(t);
  r.pc.programs = [program('player', 20, GIB)];
  r.deps.close = async (one) => { r.calls.push(`close ${one.name}`); return 'hidden'; };
  await r.cleanup.tick();
  assert.deepEqual(r.notes.map((note) => [note.program.name, note.result]), [['player', 'hidden']]);
  assert.equal(r.cleanup.last(), undefined, 'Settings names only what closed');
  r.took();
  r.pc.now += EVERY_MS;
  await r.cleanup.tick();
  assert.deepEqual(r.took(), ['leftovers', 'programs']);
});

test('nothing is read or closed while the person uses the PC, an agent works at it, or the switch or the mode says no', async (t) => {
  for (const over of [{ idleMs: async () => 29 * 60_000 }, { agentAtWork: () => true }, { allowed: () => false }] satisfies Partial<CleanupDeps>[]) {
    const r = rig(t, over);
    await r.cleanup.tick();
    assert.deepEqual(r.took(), ['leftovers']);
  }
});

test('no answer from a model, or an agent that starts to work meanwhile: nothing closes, and the next run asks again', async (t) => {
  const r = rig(t);
  r.deps.judge = async (one) => { r.calls.push(`judge ${one.name}`); return undefined; };
  await r.cleanup.tick();
  assert.deepEqual(r.took(), ['leftovers', 'programs', 'judge chrome']);
  r.pc.now += EVERY_MS;
  let working = false;
  r.deps.agentAtWork = () => working;
  r.deps.judge = async (one) => { r.calls.push(`judge ${one.name}`); working = true; return true; };
  await r.cleanup.tick();
  assert.deepEqual(r.took(), ['leftovers', 'programs', 'judge chrome']);
  assert.deepEqual(r.notes, []);
});

test('the companies of one PC share a run: the second one finds it taken and shows what it closed', async (t) => {
  const r = rig(t);
  const other = rig(t, { stateFile: r.deps.stateFile });
  await r.cleanup.tick();
  await other.cleanup.tick();
  assert.deepEqual(other.took(), ['leftovers']);
  assert.deepEqual(other.cleanup.last()?.names, ['chrome', 'spotify']);
});

test('it starts itself again after each tick, also a failed one, and not after stop', async (t) => {
  const set: (() => void)[] = [];
  const cleared: unknown[] = [];
  const warned: string[] = [];
  const r = rig(t, { timers: { set: (run) => set.push(run), clear: (timer) => { cleared.push(timer); } }, room: async () => { throw new Error('no reading'); }, warn: (message) => { warned.push(message); } });
  const beat = async () => { set.at(-1)!(); await new Promise((resolve) => setImmediate(resolve)); };
  r.cleanup.start();
  await beat();
  assert.deepEqual([set.length, warned], [2, ['PC cleanup failed']]);
  r.cleanup.stop();
  assert.deepEqual(cleared, [2]);
  await beat();
  assert.equal(set.length, 2);
});

test('the list: newest first, 500 lines at most, titles without secrets; the model gets them masked too', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pc-cleanup-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'pc-cleanup.md');
  const redact = (text: string) => text.replaceAll('hunter2', '•••');
  const secret: Program = { ...program('chrome', 10, 1.5 * GIB), windows: [{ hwnd: 1, pid: 10, title: 'Login\nhunter2 – Chrome', enabled: true }] };
  for (let n = 0; n < 502; n += 1) noteClosing(file, { at: Date.UTC(2026, 11, 19) + n * 60_000, by: n === 501 ? 'Mira' : 'the regular cleaning', program: secret, result: n === 501 ? 'open' : 'closed' }, redact);
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n').filter((line) => line.startsWith('- '));
  assert.equal(lines.length, 500);
  assert.match(lines[0]!, /^- 2026-12-\d\d \d\d:\d\d · chrome, 1\.5 GB · asked to close, stayed open · by Mira · windows: Login ••• – Chrome$/);
  assert.match(lines[1]!, / · closed · by the regular cleaning · /);
  assert.match(text, /^# Programs Autark asked to close\n/);
  const asked = judgement(secret, redact);
  assert.deepEqual([asked.options, asked.purpose], [['keep', 'close'], 'classify']);
  assert.doesNotMatch(JSON.stringify(asked), /hunter2/);
});
