// 25.12.2026 (7.1.19): the doors into a call that a second tap could open twice. "Call again" and Join in the calls list and a
// meeting's Join each ask for one call while the first tap is on its way, and the call sheet's call to picked agents goes to the
// call it has just opened, so that a start that fails leaves that call again (call-start.ts startOpened).
// The real CallsPage.tsx, open-meeting.ts, call-live-store.ts and start-turn.ts run here (bundled with esbuild, in node:vm over a
// small DOM stand-in); every other module of the page is a stand-in that has its names and does nothing.
// Owns: these assertions. Never: what a start does (call-start tests) or how the list looks.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build, test } from '../../helpers/esbuild-gate.ts';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

/** What a module exports by name, read from its source: its stand-in has the same names. */
function namesOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const own = [...text.matchAll(/^export (?:async )?(?:function|const|let|class) (\w+)/gm)].map((one) => one[1]!);
  const passed = [...text.matchAll(/^export \{([^}]*)\}/gm)].flatMap((one) => one[1]!.split(',').map((name) => name.trim().split(/\s+as\s+/).at(-1)!));
  return [...new Set([...own, ...passed.filter((name) => /^\w+$/.test(name))])];
}

/** The page's modules in `real`, with stand-ins for all others: `given` by module and name, else a function that does nothing. */
async function page(contents: string, real: readonly string[], given: Record<string, unknown>) {
  const bundle = await build({
    stdin: { resolveDir: UI, loader: 'ts', contents }, bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
    plugins: [{
      name: 'stand-ins',
      setup(esbuild) {
        esbuild.onResolve({ filter: /^\.\.?\/.*\.tsx?$/ }, (args) => {
          const file = path.resolve(args.resolveDir, args.path);
          const name = path.relative(UI, file).split(path.sep).join('/');
          return name.startsWith('..') || real.includes(name) ? { path: file } : { path: name, namespace: 'stand-in' };
        });
        esbuild.onLoad({ filter: /.*/, namespace: 'stand-in' }, (args) => ({
          loader: 'js', contents: namesOf(path.join(UI, args.path)).map((name) => `export const ${name} = globalThis.standIn(${JSON.stringify(`${args.path} ${name}`)});`).join('\n') || 'export {};',
        }));
      },
    }],
  });
  const standIn = (name: string): unknown => (name in given ? given[name] : function nothing() { return undefined; });
  const context = vm.createContext({ standIn, document: tinyDocument, location: { search: '', hash: '' }, URLSearchParams, setTimeout, clearTimeout, queueMicrotask, console });
  vm.runInContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  return (context as unknown as { page: Record<string, (...args: never[]) => unknown> }).page;
}

const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve)); };
const signalOf = (value: unknown) => ({ value, peek: () => value });

/** A start or join that waits until the test lets it go. */
function door() {
  const asked: unknown[][] = [], open: (() => void)[] = [];
  return { asked, enter: (...args: unknown[]) => { asked.push(args); return new Promise<void>((resolve) => { open.push(resolve); }); }, letGo: async () => { open.splice(0).forEach((one) => one()); await settle(); } };
}

/** The calls list with one entry whose end is `trail`. */
async function list(trail: 'again' | 'join') {
  const start = door(), join = door();
  const entry = { conversationId: 'ch_1', state: 'ended', variant: 'row', count: 1, line: 'Yesterday', last: { callId: 'call_1', title: 'Ada', itemId: 'm_1' } };
  const { draw, joinMeeting } = await page(`
    import { h, render } from 'preact';
    import { CallsPage } from './calls/CallsPage.tsx';
    export { joinMeeting } from './meeting/open-meeting.ts';
    export const draw = (root) => render(h(CallsPage, null), root);`, ['calls/CallsPage.tsx', 'meeting/open-meeting.ts', 'meeting/meeting-time.ts', 'chat/call/start-turn.ts'], {
    'lib/store.ts conversationMap': signalOf(new Map()), 'lib/store.ts conversations': signalOf([]), 'lib/store.ts isMobile': signalOf(true),
    'lib/store.ts route': signalOf({ view: 'calls' }), 'lib/context-menu.tsx useContextMenu': () => ({}), 'lib/toasts.ts toastError': (error: unknown) => { throw error; },
    'chat/call/call-notices.ts liveCalls': signalOf([]), 'chat/call/call-notices.ts offeredCalls': signalOf([]),
    'chat/call/CallHeader.tsx inCallHere': () => false, 'chat/call/CallHeader.tsx joinRoom': join.enter,
    'calls/call-live-store.ts demo': false, 'calls/call-live-store.ts startScoped': start.enter,
    'calls/calls-list-store.ts recentCalls': signalOf([]), 'calls/calls-list-store.ts callsSeenAt': signalOf(0), 'calls/calls-list-store.ts loadCalls': async () => {},
    'calls/calls-list-model.ts callSections': () => [{ title: 'Yesterday', entries: [entry] }], 'calls/calls-list-model.ts entryTrail': () => trail,
    'calls/calls-list-model.ts notCalledYet': () => [], 'calls/calls-list-model.ts roomList': () => [],
  }) as { draw(root: Node): void; joinMeeting(chat: string): Promise<void> };
  const root = new Node('main');
  draw(root);
  const button = root.all('button').find((one) => (one.attributes.class ?? '').split(' ').includes(trail === 'join' ? 'join' : 'calls-again'));
  assert.ok(button, 'the entry has its button'); // Preact names the event 'Click' here: the DOM stand-in has no onclick
  return { start, join, tap: () => button.fire('Click'), joinMeeting };
}

test('7.1.19: "Call again" tapped twice calls once, and calls again once the first start is done', async () => {
  const { start, tap } = await list('again');
  tap(); tap(); await settle();
  assert.deepEqual(start.asked.map(([asked]) => ({ ...asked as object })), [{ conversationId: 'ch_1' }]);
  await start.letGo(); tap(); await settle();
  assert.equal(start.asked.length, 2, 'the next call is asked for');
});

test('7.1.19: Join in the calls list tapped twice joins once', async () => {
  const { join, tap } = await list('join');
  tap(); tap(); await settle();
  assert.deepEqual(join.asked, [['ch_1', 'call_1']]);
});

test("7.1.19: a meeting's Join tapped twice joins once", async () => {
  const { join, joinMeeting } = await list('again');
  void joinMeeting('ch_room'); void joinMeeting('ch_room'); await settle();
  assert.equal(join.asked.length, 1);
  await join.letGo(); void joinMeeting('ch_room'); await settle();
  assert.equal(join.asked.length, 2);
});

test('7.1.19: a call to picked agents goes on in the call the sheet has opened; a call of the chat itself starts as ever', async () => {
  const started: unknown[] = [];
  const { startScoped } = await page(`export { startScoped } from './calls/call-live-store.ts';`, ['calls/call-live-store.ts'], {
    'chat/call/call-target.ts scopeOrigin': () => ({ author: 'owner', chatRef: 'source' }),
    'chat/call/call-target.ts openedTarget': async (conversationId: string, chatRef: string, author: string) => ({ conversationId, chatRef, author }),
    'lib/rpc.ts rpc': { call: async (_method: string, params: { chatRef: string }) => ({ callId: 'call_7', chatRef: params.chatRef === 'source' ? 'returned' : undefined, live: { callId: 'call_7', conversationId: 'ch_calls', seq: 1 } }), on: () => () => {} },
    'chat/call/call-start.ts startCall': async (...args: unknown[]) => { started.push(['start', ...args]); },
    'chat/call/call-start.ts startOpened': async (...args: unknown[]) => { started.push(['opened', ...args]); },
    'chat/call/call-notices.ts liveCalls': signalOf([]), 'lib/store.ts settings': signalOf(null), 'lib/store.ts systemInfo': signalOf(null),
  }) as unknown as { startScoped(params: { conversationId: string; scope?: object }): Promise<string> };
  assert.equal(await startScoped({ conversationId: 'ch_1', scope: { kind: 'agents', agentIds: ['ag_ada'] } }), 'ch_calls');
  assert.equal(await startScoped({ conversationId: 'ch_1' }), 'ch_1');
  assert.deepEqual(started, [['opened', 'ch_calls', 'call_7', { conversationId: 'ch_calls', chatRef: 'returned', author: 'owner' }], ['start', 'ch_1']]);
});

test('the Meetings page: company meetings on top, yours below, each once, and New for the kind of its group', async () => {
  const company = { id: 'ch_plan', title: 'Weekly plan', unread: 0, settings: { room: true } };
  const lounge = { id: 'ch_lounge', title: 'Lounge', unread: 0, settings: { room: true } };
  const own = { id: 'ch_own', title: 'Budget', unread: 0, settings: { meeting: 'restricted' } };
  const planned = { meetingId: 'ch_plan', title: 'Weekly plan', start: 2_000, end: 3_000, access: 'company' };
  const away = { meetingId: 'ch_away', title: 'Not here yet', start: 2_000, end: 3_000, access: 'restricted' };
  const show = async (chats: Array<typeof company | typeof own>, meetings: object[]) => {
    const newMeeting: { value: unknown } = signalOf(false);
    const { draw } = await page(`
      import { h, render } from 'preact';
      import { CallsPage } from './calls/CallsPage.tsx';
      export const draw = (root) => render(h(CallsPage, null), root);`, ['calls/CallsPage.tsx', 'meeting/open-meeting.ts', 'meeting/meeting-time.ts'], {
      'lib/store.ts conversationMap': signalOf(new Map(chats.map((chat) => [chat.id, chat]))), 'lib/store.ts conversations': signalOf(chats), 'lib/store.ts isMobile': signalOf(true),
      'lib/store.ts route': signalOf({ view: 'calls' }), 'lib/context-menu.tsx useContextMenu': () => ({}), 'lib/session.ts can': () => true,
      'lib/rpc.ts rpc': { call: async () => ({ meetings }) }, 'calls/InCall.tsx useNow': () => 1_000,
      'chat/call/call-notices.ts liveCalls': signalOf([]), 'chat/call/call-notices.ts offeredCalls': signalOf([]), 'chat/call/CallHeader.tsx inCallHere': () => false,
      'calls/call-live-store.ts demo': false, 'calls/calls-list-store.ts recentCalls': signalOf([]), 'calls/calls-list-store.ts callsSeenAt': signalOf(0),
      'calls/calls-list-store.ts loadCalls': async () => {}, 'calls/calls-list-model.ts callSections': () => [], 'calls/calls-list-model.ts notCalledYet': () => [],
      'calls/calls-list-model.ts roomList': () => chats, 'meeting/meeting-model.ts whoIsIn': () => [], 'meeting/NewMeeting.tsx newMeeting': newMeeting,
    }) as { draw(root: Node): void };
    const root = new Node('main');
    draw(root);
    await new Promise((resolve) => setTimeout(resolve, 200)); await settle();
    const lists = root.all('ul').filter((one) => ['Company', 'Yours'].includes(one.attributes['aria-label'] ?? ''));
    return {
      groups: Object.fromEntries(lists.map((one) => [one.attributes['aria-label'], one.all('li').map((row) => row.attributes['data-chat'])])),
      cards: root.all('li').filter((one) => (one.attributes.class ?? '').includes('meeting-card')).map((one) => one.attributes['data-chat']),
      tap(css: string, index = 0) { newMeeting.value = false; root.all('button').filter((one) => (one.attributes.class ?? '').includes(css))[index]!.fire('Click'); return { ...newMeeting.value as object }; },
      count: (css: string) => root.all('button').filter((one) => (one.attributes.class ?? '').includes(css)).length,
    };
  };

  const full = await show([own, lounge, company], [planned, away]);
  assert.deepEqual(full.groups, { Company: ['ch_plan', 'ch_lounge'], Yours: ['ch_away', 'ch_own'] }, 'a time first, everything once');
  assert.deepEqual(full.cards, ['ch_plan', 'ch_lounge', 'ch_own'], 'with Join and settings, where this device holds the chat');
  assert.deepEqual([full.tap('meeting-add', 0), full.tap('meeting-add', 1)], [{ access: 'company' }, { access: 'restricted' }]);
  assert.equal(full.count('meeting-first'), 0);

  const none = await show([], []);
  assert.deepEqual(none.groups, {});
  assert.deepEqual([none.tap('meeting-first', 0), none.tap('meeting-first', 1)], [{ access: 'company' }, { access: 'restricted' }], 'an empty group offers its first meeting');
  assert.equal(none.count('meeting-add'), 0, 'one way in, not two');
});
