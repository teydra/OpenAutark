// CEO 15.12.2026: the PC bubble's panel follows the phone's (src/main/float-quick.ts, float-bar.ts acts 'details' and
// 'go', float-bar-page.ts): the important chats of android phoneuse/BubbleQuick and the phone's words (its list is what is up now
// since 19.12.2026, without a heading since 20.12.2026, TodoButton.renderNow), the same head (arrow, "To: Your tasks", Call, ×) and input (attach, text, Dictate, Send task); no grip, no fold block.
// Owns: these assertions only. Never: Electron, a real runtime or the Android build.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { QUICK_WORDS, quickLines, quickMore, quickTarget, type QuickLine } from '../../../src/main/float-quick.ts';
import { FloatBar } from '../../../src/main/float-bar.ts';
import type { FloatDeps, FloatView } from '../../../src/main/float-bar-types.ts';
import { DOT, type Rect } from '../../../src/main/float-bar-place.ts';
import { readAction } from '../../../src/main/float-bar-window.ts';
import { floatPage } from '../../../src/main/float-bar-page.ts';
import type { NavigateRequest } from '../../../src/shared/api/desktop.ts';

const PHONE = '../android/app/src/main/java/com/teydralab/autark/android/phoneuse/';
const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

const chat = (id: string, unread: number, at: number, extra: Record<string, unknown> = {}) =>
  ({ id, title: `Chat ${id}`, importantUnread: unread, lastMessageAt: at, lastPreview: { text: `preview ${id}`, at }, ...extra });

function fakeRpc(chats: unknown, messages: Record<string, unknown> = {}) {
  return { call: (async (method: string, params: any) => {
    if (method === 'chats.list') { if (chats instanceof Error) throw chats; return chats; }
    if (method === 'messages.list') return messages[params.conversationId] ?? [];
    throw new Error(`unexpected ${method}`);
  }) as FloatDeps['rpc']['call'] };
}

const plain = (lines: QuickLine[]) => JSON.parse(JSON.stringify(lines));

test('the lines: Important, up to three chats newest first, "… and N more in the chats", then Tasks', async () => {
  const chats = [chat('a', 1, 10), chat('b', 2, 30), chat('c', 1, 20), chat('d', 3, 5), chat('e', 4, 40, { archivedAt: 1 }), chat('f', 0, 50)];
  const lines = await quickLines(fakeRpc(chats, { b: [
    { seq: 1, priority: 'important', body: 'old', authorKind: 'agent' },
    { seq: 2, priority: 'important', body: '**Build** is `green`', authorKind: 'agent' },
    { seq: 3, priority: 'important', body: 'mine', authorKind: 'human' },
  ] }));
  assert.deepEqual(plain(lines), [
    { text: 'Important', kind: 'head' },
    { text: '● Chat b · Build is green', kind: 'row', go: 'chat:b' },
    { text: '● Chat c · preview c', kind: 'row', go: 'chat:c' },
    { text: '● Chat a · preview a', kind: 'row', go: 'chat:a' },
    { text: '… and 4 more in the chats', kind: 'row', go: 'chats' }, // 1+2+1+3 important unread, 3 shown
    { text: 'Tasks', kind: 'link', go: 'tasks' },
  ]);
});

test('the lines: an important message marked finished does not stand before the one that is still open', async () => {
  const lines = await quickLines(fakeRpc([chat('a', 1, 10)], { a: [
    { seq: 1, priority: 'important', body: 'Which address?', authorKind: 'agent', meta: { level: 'push' } },
    { seq: 2, priority: 'important', body: '✅ The invoice is sent.', authorKind: 'agent', meta: { level: 'push', finished: true } },
  ] }));
  assert.equal(lines[1].text, '● Chat a · Which address?');
});

test('the lines: nothing unread says so, a failed list says so, Tasks is always there', async () => {
  assert.deepEqual(plain(await quickLines(fakeRpc([chat('a', 0, 1)]))).map((line: QuickLine) => line.text), ['Important', 'Nothing important unread.', 'Tasks']);
  assert.deepEqual(plain(await quickLines(fakeRpc(new Error('away')))).map((line: QuickLine) => line.text), ['Important', 'Not available right now.', 'Tasks']);
});

test('the lines come within the page\'s wait for them: each question has a limit, the chats are asked at once', async () => {
  const limits: Array<[string, number | undefined]> = [];
  let open = 0, most = 0;
  const { call } = fakeRpc([chat('a', 1, 10), chat('b', 2, 30), chat('c', 1, 20)]);
  await quickLines({ call: (async (method: any, params: any, timeoutMs?: number) => {
    limits.push([method, timeoutMs]);
    most = Math.max(most, ++open);
    await new Promise((resolve) => setImmediate(resolve));
    open--;
    return call(method, params);
  }) as FloatDeps['rpc']['call'] });
  assert.equal(limits.length, 4);
  for (const [method, limit] of limits) assert.ok(limit! > 0 && limit! <= 8_000, `${method}: ${limit}`);
  assert.equal(most, 3);
});

test('a tapped line opens that chat, the chats or Tasks; anything else goes nowhere', () => {
  assert.deepEqual(quickTarget('chat:ch_1'), { conversationId: 'ch_1' });
  assert.deepEqual(quickTarget('tasks'), { view: 'tasks' });
  assert.deepEqual(quickTarget('chats'), { view: 'chats' });
  assert.equal(quickTarget('chat:'), null);
  assert.equal(quickTarget('settings'), null);
  assert.deepEqual(readAction({ act: 'details' }), { act: 'details' });
  assert.deepEqual(readAction({ act: 'go', to: 'tasks' }), { act: 'go', to: 'tasks' });
  assert.equal(readAction({ act: 'go' }), null);
  assert.match(read('src/ui/boot/desktop.ts'), /request\.view === 'tasks' \|\| request\.view === 'chats'/, 'the app opens the view');
});

test('the panel: the arrow shows the lines, a tap opens, the arrow again or close hides them', async () => {
  let bounds: Rect = { x: 0, y: 0, width: DOT, height: DOT };
  const opened: NavigateRequest[] = [];
  const area: Rect = { x: 0, y: 0, width: 1920, height: 1040 };
  const deps: FloatDeps = {
    rpc: fakeRpc([chat('a', 1, 1)]),
    shot: async () => ({ data: new Uint8Array([1]), mime: 'image/jpeg', thumb: 'data:image/jpeg;base64,1' }),
    load: () => null, save: () => {}, open: (request) => { opened.push(request); }, call: () => {}, endCall: () => {},
    shownChanged: () => {}, after: () => () => {}, primaryArea: () => area, home: () => null, log: () => {},
  };
  const bar = new FloatBar(deps, {
    bounds: () => bounds, setBounds: (rect) => { bounds = rect; }, workArea: () => area,
    show: () => {}, hide: () => {}, redraw: () => {}, cursor: () => ({ x: 0, y: 0 }),
  });
  await bar.act({ act: 'open' });
  const shown: FloatView = await bar.act({ act: 'details' });
  assert.deepEqual(shown.quick?.map((line) => line.text), ['Important', '● Chat a · preview a', 'Tasks']);
  await bar.act({ act: 'go', to: 'chat:a' });
  await bar.act({ act: 'go', to: 'tasks' });
  assert.deepEqual(JSON.parse(JSON.stringify(opened)), [{ conversationId: 'a' }, { view: 'tasks' }]);
  assert.equal((await bar.act({ act: 'details' })).quick, undefined, 'the arrow again hides them');
  await bar.act({ act: 'details' });
  await bar.act({ act: 'close' });
  assert.equal((await bar.act({ act: 'open' })).quick, undefined, 'a closed panel opens without them');
});

test('the PC panel says what the phone says: same head, same input, same panel words; no grip, no fold block', () => {
  const page = floatPage();
  const head = /<div id="panel"[^>]*>\s*<div class="row">([\s\S]*?)<\/div>/.exec(page)?.[1] ?? '';
  assert.deepEqual([...head.matchAll(/id="([^"]+)"/g)].map((m) => m[1]), ['details', 'note', 'call', 'moon', 'close'], 'head: arrow, To, Call, Moonwalk, ×');
  assert.match(head, /title="Show details"/);
  assert.match(head, /To: Your tasks/);
  const input = /<div class="row" id="input">([\s\S]*?)<\/div>/.exec(page)?.[1] ?? '';
  assert.deepEqual([...input.matchAll(/id="([^"]+)"/g)].map((m) => m[1]), ['shot', 'text', 'mic', 'send'], 'input: attach, text, Dictate, Send');
  assert.match(input, /title="Dictate"/);
  assert.match(input, /aria-label="Send task"/);
  assert.match(page, /<div id="quick"[^>]*hidden><\/div>/);
  assert.match(page, /act\(\{ act: 'go', to: line\.go \}\)/);
  assert.match(page, /\$\('details'\)\.onclick = \(\) => act\(\{ act: 'details' \}\);/);
  for (const gone of ['id="grip"', 'id="fold"', "act: 'menu'"]) assert.ok(!page.includes(gone), `${gone} is gone`);

  const todo = read(`${PHONE}TodoButton.java`), now = read(`${PHONE}BubbleNow.java`), chatJava = read(`${PHONE}BubbleChat.java`);
  for (const word of [QUICK_WORDS.show, QUICK_WORDS.hide, 'Dictate', 'Send task']) assert.ok(todo.includes(`"${word}"`), `the phone says "${word}"`);
  // The phone's list is what is up now, to-dos and chats (19.12.2026), its own empty line, not "Important". Since
  // Stanislaus 20.12.2026 (PR 864: no hint texts, never out of the bubble into the app) it has no heading, no
  // loading row, no "Tasks" link and no "… and N more in the chats"; the PC panel keeps those for now. On the locked phone it lists nothing (23.12.2026).
  assert.match(todo, /private void renderNow\(\) \{\s*if \(!quickReadable\) return;\s*List<BubbleNow\.Row> up = [^;]+;\s*if \(quickProblem != null\) \{/);
  for (const gone of ['quickHeading("Up now")', `quickHeading("${QUICK_WORDS.important}")`, `quickLink("${QUICK_WORDS.tasks}"`, `"${QUICK_WORDS.loading}"`, '" more in the chats"'])
    assert.ok(!todo.includes(gone), `the phone's list has no ${gone}`);
  assert.ok(now.includes('"Nothing is up right now."'), 'the phone says that nothing is up');
  assert.equal(quickMore(2), '… and 2 more in the chats', 'the PC panel counts the rest');
  assert.ok(chatJava.includes(`"${QUICK_WORDS.to}"`), 'the phone names the destination the same way');
});
