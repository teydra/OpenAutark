// 17.11.2026 (the owner: three stacked "Due: …" cards that stay far too long), Einfach-Runde 2 point 17 (30.11.2026): the
// runtime builds the one due notice (runtime/notify/due.ts) and the worker only replaces the notice under its tag and closes
// it after its closeAfterMs – a newer notice under the tag has its own timer, other notices are not touched, and the worker
// never reads the title (a reworded title still replaces).
// Owns: these assertions only. Never: a real browser or push service.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildSync, esbuildBlocked } from '../../helpers/esbuild-gate.ts';
import { pushTarget } from '../../../src/runtime/pwa/push.ts';
import { DUE_SHOW_MS, DUE_TAG } from '../../../src/runtime/notify/due.ts';

interface Notice { title?: string; body?: string; tag?: string; data?: { url?: string; stamp?: number }; close(): void }

function worker() {
  const code = buildSync({ entryPoints: ['src/ui/pwa/sw.ts'], bundle: true, write: false, format: 'iife', platform: 'browser', logLevel: 'silent' }).outputFiles[0].text;
  const handlers = new Map<string, (event: Record<string, unknown>) => void>();
  const tray: Notice[] = [];
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const registration = {
    scope: 'https://phone.example/', getNotifications: async (filter?: { tag?: string }) => tray.filter((notice) => !filter?.tag || notice.tag === filter.tag),
    showNotification: async (title: string, options: Notice) => { const notice = { ...options, title, close: () => { const at = tray.indexOf(notice); if (at >= 0) tray.splice(at, 1); } }; tray.push(notice); },
    pushManager: { getSubscription: async () => null },
  };
  const scope = { registration, navigator: {}, location: new URL('https://phone.example/sw.js'), clients: { matchAll: async () => [], openWindow: async () => undefined }, addEventListener: (type: string, fn: (event: Record<string, unknown>) => void) => { handlers.set(type, fn); } };
  vm.runInNewContext(code, { self: scope, URL, Promise, Date: { now: () => 1_700_000_000_000 }, console, setTimeout: (fn: () => void, ms: number) => { timers.push({ fn, ms }); return timers.length; } });
  const send = async (payload: unknown) => {
    handlers.get('push')!({ data: { json: () => payload }, waitUntil: () => undefined });
  };
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  return { tray, timers, send, flush };
}

/** The payload the runtime pushes for a due notice (pwa/push.ts: tag and url from pushTarget, closeAfterMs as is). */
const due = (title: string, body: string, id: string) => ({
  kind: 'todo', title, body, id, closeAfterMs: DUE_SHOW_MS, ...pushTarget({ kind: 'todo', tag: DUE_TAG, route: '#/tasks' }),
});

test('the due notice pushes under the tag "due" and opens the Tasks page', () => {
  assert.deepEqual(pushTarget({ kind: 'todo', tag: DUE_TAG, route: '#/tasks', taskId: 'ta_1' }), { url: '/#/tasks', tag: 'due' }, 'its own tag before the to-do\'s');
});

test('the runtime\'s second due notice replaces the first: one card says 3 to-dos due; it closes by itself after closeAfterMs', { skip: esbuildBlocked }, async () => {
  const sw = worker();
  await sw.send(due('Due: 2 minutes at the PC', 'notes', 'n1'));
  await sw.flush();
  await sw.send(due('3 to-dos due', '2 minutes at the PC · Recording · At the server', 'n2'));
  await sw.flush();
  assert.equal(sw.tray.length, 1, 'not two cards');
  assert.deepEqual([sw.tray[0]!.tag, sw.tray[0]!.title, sw.tray[0]!.body], ['due', '3 to-dos due', '2 minutes at the PC · Recording · At the server']);
  assert.equal(sw.tray[0]!.data?.url, '/#/tasks', 'a tap opens Tasks');
  assert.deepEqual(sw.timers.map((timer) => timer.ms), [6_000, 6_000]);
  sw.timers[0]!.fn(); // the first push's timer: a newer notice stands, so it stays
  await sw.flush();
  assert.equal(sw.tray.length, 1);
  sw.timers[1]!.fn(); // the newest push's timer closes it
  await sw.flush();
  assert.equal(sw.tray.length, 0, 'gone by itself');
});

test('a reworded title still replaces: the worker goes by the tag, never by "Due: "', { skip: esbuildBlocked }, async () => {
  const sw = worker();
  await sw.send(due('Fällig: Steuerbüro anrufen', '', 'n1'));
  await sw.send(due('2 Aufgaben fällig', 'Steuerbüro anrufen · Aufnahme', 'n2'));
  await sw.flush();
  assert.deepEqual(sw.tray.map((notice) => notice.title), ['2 Aufgaben fällig']);
});

test('other notices are left alone: a chat message stays when the due notice closes; a notice without closeAfterMs has no timer', { skip: esbuildBlocked }, async () => {
  const sw = worker();
  await sw.send({ kind: 'reply', title: 'Ida', body: 'Hello', tag: 'chat:one', id: 'm1', url: '/#/chat/one' });
  await sw.send(due('Due: Call', '', 'n1'));
  await sw.flush();
  assert.deepEqual(sw.tray.map((notice) => notice.tag).sort(), ['chat:one', 'due']);
  assert.equal(sw.timers.length, 1);
  sw.timers[0]!.fn();
  await sw.flush();
  assert.deepEqual(sw.tray.map((notice) => notice.tag), ['chat:one']);
});
