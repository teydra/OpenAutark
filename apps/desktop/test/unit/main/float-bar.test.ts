// Owner 18.11.2026: the floating to-do button (src/main/float-bar.ts, float-bar-window.ts readAction) with a fake window
// and a fake RPC: the dot, panel and tab stay inside the work area; opening takes a screenshot; Send uploads every shot
// and posts one quick task with them; a failed post keeps the words, the shots and the clientId (a retry never makes a
// second task); Call opens the picked agent's 1:1 with its call asked for, a task without an agent opens the task;
// dictation adds the heard words; the page's JSON is checked before it becomes an action. Owner 19.11.2026: one
// automatic shot per draft (close + open shows the draft as it was), removing a shot removes exactly that one, the
// bubble hides and comes back (kept in float-bar.json; the shortcut opens it), and Call starts the call in the app's page
// without showing the window – the pill shows it and ends it. Einfach-Runde 29.11.2026: a recording nobody could hear is
// kept, heard again by itself (shared/flow/again.ts), and goes along with Send / a hold as dictation-<n>.wav.
// Owns: these assertions only. Never: Electron or real windows.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { againIn, PACE } from '../../../src/shared/flow/again.ts';
import { KEPT_NOTE } from '../../../src/main/float-held.ts';
import { CALL_START_MS, FloatBar, SHOT_MS } from '../../../src/main/float-bar.ts';
import type { FloatDeps, FloatPlace } from '../../../src/main/float-bar-types.ts';
import { CALL_W, DOT, PANEL_H, PANEL_W, TAB_W, inside, panelAt, tabAt, type FloatLook, type Rect } from '../../../src/main/float-bar-place.ts';
import { MAX_BODY, readAction } from '../../../src/main/float-bar-window.ts';
import { trayMenu } from '../../../src/main/tray.ts';
import { TAKE_MS, floatPage } from '../../../src/main/float-bar-page.ts';
import { isId } from '../../../src/shared/ids.ts';
import { AUDIO_DECODE_LIMITS } from '../../../src/shared/api/host-bridge.ts';
import { readFileSync } from 'node:fs';
import type { NavigateRequest } from '../../../src/shared/api/desktop.ts';

const AREA: Rect = { x: 0, y: 0, width: 1920, height: 1040 };

function rig(options: { fail?: number; assignee?: { kind: string; id?: string }; kept?: FloatPlace; heard?: string; by?: { small?: true; fallback?: true }; deaf?: number; home?: { x: number; y: number }; shot?: 'never' | 'once'; lose?: number; moon?: () => void } = {}) {
  let bounds: Rect = { x: 0, y: 0, width: DOT, height: DOT };
  const looks: FloatLook[] = [];
  const calls: Array<{ method: string; params: any }> = [];
  const opened: NavigateRequest[] = [];
  const called: string[] = [];
  const ended: string[] = [];
  const shown: boolean[] = [];
  const timers: Array<{ ms: number; fn: () => void; cancelled: boolean }> = [];
  let visible = true;
  let cursor = { x: 0, y: 0 };
  let saved: FloatPlace | null = null;
  let failures = options.fail ?? 0, posts = 0;
  let deaf = options.deaf ?? 0;
  let shots = 0;
  const deps: FloatDeps = {
    rpc: {
      call: (async (method: string, params: any) => {
        calls.push({ method, params });
        if (method === 'files.upload') return { id: `f${calls.length}`, name: params.name, mime: params.mime, size: 1, createdAt: 0 };
        if (method === 'files.uploadChunk') return { received: params.index + 1, ...(params.final ? { file: { id: `f${calls.length}`, name: params.name, mime: params.mime, size: 1, createdAt: 0 } } : {}) };
        if (method === 'voice.transcribe') {
          if (deaf-- > 0) throw new Error('no ears');
          return { text: options.heard ?? 'fix the header', ...options.by };
        }
        if (method === 'tasks.addLine') {
          if (++posts === options.lose || failures-- > 0) throw new Error('runtime away');
          const who = options.assignee ?? { kind: 'agent', id: 'ag_konrad' };
          return { tasks: [{ id: 'task_1', assigneeKind: who.kind, ...(who.id ? { assigneeId: who.id } : {}) }], failed: [] };
        }
        if (method === 'chats.direct') return { id: 'ch_konrad' };
        throw new Error(`unexpected ${method}`);
      }) as FloatDeps['rpc']['call'],
    },
    shot: async () => (options.shot === 'never' || (options.shot === 'once' && shots > 0)) ? new Promise(() => {}) : ({ data: new Uint8Array([++shots]), mime: 'image/jpeg', thumb: `data:image/jpeg;base64,${shots}` }),
    load: () => options.kept ?? null,
    save: (place) => { saved = place; },
    open: (request) => { opened.push(request); },
    call: (id) => { called.push(id); },
    endCall: (id) => { ended.push(id); },
    ...(options.moon ? { moon: options.moon } : {}),
    shownChanged: (on) => { shown.push(on); },
    after: (ms, fn) => { const timer = { ms, fn, cancelled: false }; timers.push(timer); return () => { timer.cancelled = true; }; },
    primaryArea: () => AREA,
    home: () => options.home ?? null,
    log: () => {},
  };
  const bar = new FloatBar(deps, {
    bounds: () => bounds,
    setBounds: (rect) => { bounds = rect; },
    workArea: () => AREA,
    show: (look) => { looks.push(look); visible = true; },
    hide: () => { visible = false; },
    redraw: () => {},
    cursor: () => cursor,
  });
  return { bar, setCursor: (x: number, y: number) => { cursor = { x, y }; }, calls, opened, called, ended, shown, timers, looks, bounds: () => bounds, saved: () => saved, visible: () => visible };
}

test('placement: the panel opens towards the middle, the tab sits on the nearest edge, all inside the work area', () => {
  const nearRight: Rect = { x: 1900, y: 1020, width: DOT, height: DOT };
  const panel = panelAt(nearRight, AREA);
  assert.deepEqual(panel, { x: AREA.width - PANEL_W, y: AREA.height - PANEL_H, width: PANEL_W, height: PANEL_H });
  const tab = tabAt({ x: 1800, y: 500, width: DOT, height: DOT }, AREA);
  assert.equal(tab.x, AREA.width - TAB_W);
  assert.equal(tabAt({ x: 40, y: 500, width: DOT, height: DOT }, AREA).x, 0);
  assert.deepEqual(inside({ x: -50, y: 5000, width: 10, height: 10 }, AREA), { x: 0, y: 1030, width: 10, height: 10 });
});

test('a first start shows the dot inside the primary work area; a kept tab comes back as a tab', () => {
  const fresh = rig();
  assert.deepEqual(fresh.looks, ['dot']);
  assert.ok(fresh.bounds().x + DOT <= AREA.width && fresh.bounds().width === DOT);
  const kept = rig({ kept: { x: 1800, y: 300, look: 'tab' } });
  assert.deepEqual(kept.looks, ['tab']);
  assert.equal(kept.bounds().width, TAB_W);
});

test('open takes a screenshot; Send uploads it and posts one quick task; the bar goes back to the dot', async () => {
  const { bar, calls, opened } = rig();
  const view = await bar.act({ act: 'open' });
  assert.equal(view.look, 'panel');
  assert.equal(view.shots.length, 1);
  await bar.act({ act: 'shot' });
  const done = await bar.act({ act: 'send', text: 'The header looks broken here' });
  assert.equal(done.look, 'dot');
  assert.equal(done.done, true);
  assert.deepEqual(done.shots, []);
  const post = calls.find((call) => call.method === 'tasks.addLine')!;
  assert.equal(post.params.text, 'The header looks broken here');
  assert.deepEqual(post.params.attachments.map((file: any) => file.name), ['screen-1.jpg', 'screen-2.jpg']);
  assert.equal(post.params.target, undefined); // the door's own default picks the owner
  assert.equal(post.params.from, 'float', 'rebuild tasks P7: the float bar names itself – the task\'s origin');
  assert.deepEqual(opened, []); // Send alone opens nothing
});

test('a failed post keeps everything and its clientId; the retry posts the same id', async () => {
  const { bar, calls } = rig({ fail: 1 });
  await bar.act({ act: 'open' });
  const failed = await bar.act({ act: 'send', text: 'do it' });
  assert.equal(failed.look, 'panel');
  assert.match(failed.note ?? '', /Not sent/);
  assert.equal(failed.shots.length, 1);
  await bar.act({ act: 'send', text: 'do it' });
  const ids = calls.filter((call) => call.method === 'tasks.addLine').map((call) => call.params.clientId);
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
});

test('Call starts the picked agent\'s 1:1 call in the page without opening the window; without an agent it opens the task', async () => {
  const agent = rig();
  const done = await agent.bar.act({ act: 'send', text: 'call me about the site', call: true });
  assert.deepEqual(agent.calls.find((call) => call.method === 'chats.direct')?.params, { memberId: 'ag_konrad' });
  assert.deepEqual(agent.called, ['ch_konrad']);
  assert.deepEqual(agent.opened, [], 'the app window stays where it is');
  assert.equal(done.look, 'call');
  assert.equal(done.call?.title, 'Calling…');
  assert.equal(agent.bounds().width, CALL_W);
  const human = rig({ assignee: { kind: 'human' } });
  await human.bar.act({ act: 'send', text: 'remind me', call: true });
  assert.deepEqual(human.opened, [{ taskId: 'task_1' }]);
});

test('nothing to post asks for words; dictation adds the heard words', async () => {
  const { bar, calls } = rig();
  const empty = await bar.act({ act: 'send', text: '  ' });
  assert.match(empty.note ?? '', /what should be done/);
  assert.equal(calls.length, 0);
  await bar.act({ act: 'text', text: 'Please' });
  const heard = await bar.act({ act: 'hear', wav: Buffer.alloc(2000).toString('base64') });
  assert.equal(heard.text, 'Please fix the header');
});

test("the panel's × while a take is heard (unhear): its words go nowhere, the typed text stays", async () => {
  const { bar } = rig();
  await bar.act({ act: 'text', text: 'Please' });
  const heard = bar.act({ act: 'hear', wav: Buffer.alloc(2000).toString('base64') });
  await bar.act({ act: 'unhear' });
  assert.equal((await heard).text, 'Please');
  assert.equal((await bar.act({ act: 'hear', wav: Buffer.alloc(2000).toString('base64') })).text, 'Please fix the header', 'the next take is heard again');
  assert.deepEqual(readAction({ act: 'unhear' }), { act: 'unhear' });
  const page = floatPage();
  assert.match(page, /\$\('close'\)\.onclick = \(\) => \{ if \(!cancelTake\(\)\) act\(\{ act: 'close' \}\); \};/, 'the × cancels a running take first, else closes the panel');
  assert.match(page, /if \(rec\) await micToggle\(\); else if \(hearing\) await hearing\.done;/, 'Send takes the words along');
});

test('fold and unfold keep the place; the place is saved', async () => {
  const { bar, bounds, saved } = rig();
  await bar.act({ act: 'fold' });
  assert.equal(bounds().width, TAB_W);
  assert.equal(saved()?.look, 'tab');
  const back = await bar.act({ act: 'unfold' });
  assert.equal(back.look, 'dot');
  assert.equal(bounds().width, DOT);
  assert.equal(saved()?.look, 'dot');
});

const WAV = Buffer.alloc(4000).toString('base64');

test('a hold sends at the release: the hold shot and the heard words, without opening anything', async () => {
  const { bar, calls, looks } = rig();
  await bar.act({ act: 'hold' });
  const done = await bar.act({ act: 'quick', wav: WAV });
  assert.equal(done.look, 'dot');
  assert.equal(done.done, true);
  assert.ok(!looks.includes('panel'));
  const post = calls.find((call) => call.method === 'tasks.addLine')!;
  assert.equal(post.params.text, 'fix the header');
  assert.deepEqual(post.params.attachments.map((file: any) => file.name), ['screen-1.jpg', 'dictation-1.wav']);
  assert.deepEqual(post.params.marks, { dictated: [{ start: 0, end: 'fix the header'.length, file: post.params.attachments[1].fileId }] }, 'which words are the recording\'s: the hearing model writes them anew');
});

test('2.1.114: heard words go with their recording, changed ones without; a failed post keeps both for the retry, a sent one is done', async () => {
  const r = rig({ fail: 1 });
  const wav = Buffer.alloc(2000).toString('base64');
  await r.bar.act({ act: 'text', text: 'Please' });
  await r.bar.act({ act: 'hear', wav });
  const text = 'Please fix the header today';
  await r.bar.act({ act: 'send', text });
  await r.bar.act({ act: 'send', text });
  const posts = r.calls.filter((call) => call.method === 'tasks.addLine').map((call) => call.params);
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], posts[0], 'the retry is the same line');
  const [{ start, end, file }] = posts[1].marks.dictated;
  assert.equal(text.slice(start, end), 'fix the header');
  assert.equal(posts[1].attachments.at(-1).fileId, file);
  await r.bar.act({ act: 'send', text: 'fix the header' });
  assert.equal(r.calls.at(-1)!.params.marks, undefined, 'typed this time');

  const changed = rig();
  await changed.bar.act({ act: 'hear', wav });
  await changed.bar.act({ act: 'send', text: 'fix the footer' });
  const post = changed.calls.find((call) => call.method === 'tasks.addLine')!.params;
  assert.equal(post.marks, undefined);
  assert.deepEqual(post.attachments.filter((one: any) => one.name.endsWith('.wav')), []);
});

test('a hold keeps an open draft apart; nothing heard opens the panel with the hold shot', async () => {
  const kept = rig();
  await kept.bar.act({ act: 'open' });
  await kept.bar.act({ act: 'text', text: 'my draft' });
  await kept.bar.act({ act: 'close' });
  await kept.bar.act({ act: 'hold' });
  await kept.bar.act({ act: 'quick', wav: WAV });
  const after = kept.bar.view();
  assert.equal(after.text, 'my draft'); // the panel's draft stays for later
  assert.equal(after.shots.length, 1);
  const silent = rig({ heard: '' });
  await silent.bar.act({ act: 'hold' });
  const opened = await silent.bar.act({ act: 'quick', wav: WAV });
  assert.equal(opened.look, 'panel');
  assert.equal(opened.shots.length, 1);
  assert.match(opened.note ?? '', /Nothing heard/);
  assert.equal(silent.calls.some((call) => call.method === 'tasks.addLine'), false);
});

test('a hold during a send waits for it: the sent draft does not come back', async () => {
  const { bar, calls } = rig();
  await bar.act({ act: 'open' });
  const sending = bar.act({ act: 'send', text: 'buy milk', bare: true });
  await bar.act({ act: 'hold' });
  await Promise.all([sending, bar.act({ act: 'quick', wav: WAV })]);
  assert.equal(bar.view().text, '');
  assert.equal(calls.filter((call) => call.method === 'tasks.addLine').length, 2);
});

test('a hold whose own post fails keeps its words, also right after another send', async () => {
  const { bar } = rig({ lose: 2 });
  await bar.act({ act: 'open' });
  const sending = bar.act({ act: 'send', text: 'buy milk', bare: true });
  await bar.act({ act: 'hold' });
  await Promise.all([sending, bar.act({ act: 'quick', wav: WAV })]);
  assert.deepEqual([bar.view().text, bar.view().look], ['fix the header', 'panel']);
});

test('a drag keeps the look\'s own size even when the window reports a grown one', async () => {
  const { bar, bounds } = rig();
  await bar.act({ act: 'move', x: 500, y: 300 });
  assert.deepEqual(bounds(), { x: 500, y: 300, width: DOT, height: DOT });
  await bar.act({ act: 'moved' });
  const reopened = await bar.act({ act: 'open' });
  assert.equal(reopened.look, 'panel');
  assert.equal(bounds().width, PANEL_W);
});

test('the page\'s JSON becomes an action only when it has the right shape', () => {
  assert.deepEqual(readAction({ act: 'send', text: 'x', call: true }), { act: 'send', text: 'x', call: true });
  assert.deepEqual(readAction({ act: 'move', x: 1, y: 2 }), { act: 'move', x: 1, y: 2 });
  assert.equal(readAction({ act: 'move', x: 'a', y: 2 }), null);
  assert.equal(readAction({ act: 'rm -rf' }), null);
  assert.equal(readAction(null), null);
  assert.equal(readAction({ act: 'send' }), null);
});

test('one automatic shot per draft: close and open show the draft as it was; the camera adds more; a sent draft starts again', async () => {
  const { bar } = rig();
  assert.equal((await bar.act({ act: 'open' })).shots.length, 1);
  await bar.act({ act: 'close' });
  await bar.act({ act: 'open' });
  await bar.act({ act: 'close' });
  const again = await bar.act({ act: 'open' });
  assert.deepEqual(again.shots, ['data:image/jpeg;base64,1'], 'no pile of shots from close + open');
  assert.equal((await bar.act({ act: 'shot' })).shots.length, 2, 'the camera still adds one');
  await bar.act({ act: 'text', text: 'x' });
  await bar.act({ act: 'send', text: 'x' });
  assert.equal((await bar.act({ act: 'open' })).shots.length, 1, 'the next draft gets its own automatic shot');
});

test('a draft whose automatic shot was removed stays without one when it opens again', async () => {
  const { bar } = rig();
  await bar.act({ act: 'open' });
  await bar.act({ act: 'drop', index: 0 });
  await bar.act({ act: 'close' });
  assert.deepEqual((await bar.act({ act: 'open' })).shots, []);
});

test('removing a shot removes exactly that one', async () => {
  const { bar } = rig();
  await bar.act({ act: 'open' });
  await bar.act({ act: 'shot' });
  await bar.act({ act: 'shot' });
  const left = await bar.act({ act: 'drop', index: 1 });
  assert.deepEqual(left.shots, ['data:image/jpeg;base64,1', 'data:image/jpeg;base64,3']);
});

test('hide: the bubble goes, the state is kept; the shortcut brings it back with the panel open; the tray shows and hides it', async () => {
  const one = rig();
  await one.bar.act({ act: 'hide' }); // the dot's × (15.12.2026: no native right-click menu any more)
  assert.equal(one.visible(), false);
  assert.equal(one.saved()?.hidden, true);
  assert.deepEqual(one.shown, [true, false], 'the tray hears it');
  const back = await one.bar.toggle();
  assert.equal(back.look, 'panel');
  assert.equal(one.visible(), true);
  assert.equal(one.saved()?.hidden, undefined);
  assert.equal(one.bar.shown, true);
  // a start with float-bar.json saying hidden stays hidden; the tray's Show brings the dot
  const kept = rig({ kept: { x: 100, y: 100, look: 'dot', hidden: true } });
  assert.equal(kept.visible(), false);
  assert.deepEqual(kept.shown, [false]);
  assert.equal(kept.bar.setHidden(false).look, 'dot');
  assert.equal(kept.visible(), true);
  kept.bar.setHidden(true);
  assert.equal(kept.visible(), false);
});

test('a hidden bubble keeps the draft; the page\'s call does not bring it up', async () => {
  const { bar, visible } = rig();
  await bar.act({ act: 'open' });
  await bar.act({ act: 'text', text: 'half a thought' });
  await bar.act({ act: 'hide' });
  bar.setCall({ conversationId: 'ch_a', title: 'Konrad' });
  assert.equal(visible(), false);
  const back = await bar.toggle();
  assert.equal(back.text, 'half a thought');
  assert.equal(back.shots.length, 1, 'no second automatic shot');
});

test('the pill: the page\'s call replaces "Calling…", End ends it in the page, Open opens the app at the chat', async () => {
  const { bar, ended, opened, timers, bounds } = rig();
  await bar.act({ act: 'send', text: 'call me', call: true });
  bar.setCall({ conversationId: 'ch_konrad', title: 'Konrad' });
  assert.equal(bar.view().call?.title, 'Konrad');
  assert.equal(timers[0]!.cancelled, true, 'the start wait ends once the page reports the call');
  await bar.act({ act: 'app' });
  assert.deepEqual(opened, [{ conversationId: 'ch_konrad' }]);
  const after = await bar.act({ act: 'hangup' });
  assert.deepEqual(ended, ['ch_konrad']);
  assert.equal(after.look, 'dot');
  assert.equal(after.call, undefined);
  assert.equal(bounds().width, DOT);
});

test('a call that never starts drops "Calling…"; a call started in the app shows too; a folded tab stays folded', async () => {
  const { bar, timers } = rig();
  await bar.act({ act: 'send', text: 'call me', call: true });
  assert.equal(timers[0]!.ms, CALL_START_MS);
  timers[0]!.fn();
  assert.equal(bar.view().look, 'dot');
  assert.equal(bar.view().call, undefined);
  bar.setCall({ conversationId: 'ch_b', title: 'Mia' });
  assert.equal(bar.view().look, 'call');
  bar.setCall(null);
  assert.equal(bar.view().look, 'dot');
  await bar.act({ act: 'fold' });
  bar.setCall({ conversationId: 'ch_b', title: 'Mia' });
  assert.equal(bar.view().look, 'tab');
  assert.equal(bar.view().call?.title, 'Mia');
  assert.equal((await bar.act({ act: 'unfold' })).look, 'call');
});

test('the moon beside the call button: only where the live panel is, and a tap puts the bubble\'s panel away for it', async () => {
  assert.equal((await rig().bar.act({ act: 'open' })).moon, undefined);
  let moons = 0;
  const { bar } = rig({ moon: () => { moons++; } });
  assert.equal((await bar.act({ act: 'open' })).moon, true);
  assert.equal((await bar.act(readAction({ act: 'moon' })!)).look, 'dot');
  assert.equal(moons, 1);
  assert.match(floatPage(), /id="call"[^\n]*\n\s*<button id="moon" data-icon="moon" title="Moonwalk"/);
});

test('the new actions are read from the page', () => {
  for (const act of ['hide', 'app', 'hangup']) assert.deepEqual(readAction({ act }), { act });
  assert.equal(readAction({ act: 'menu' }), null, 'no pop-up menu: the × and the panel do it');
  assert.doesNotMatch(floatPage(), /act: 'menu'/);
});

test('the tray offers Hide bubble while it shows and Show bubble while hidden; nothing before the bubble runs', () => {
  const asked: boolean[] = [];
  const deps = { onOpen: () => {}, onQuit: () => {}, onBubble: (show: boolean) => { asked.push(show); } };
  assert.deepEqual(trayMenu(deps, null).map((item) => item.label ?? item.type), ['Open', 'separator', 'Quit']);
  const shown = trayMenu(deps, null, true);
  assert.equal(shown[1]!.label, 'Hide bubble');
  (shown[1]!.click as () => void)();
  const hidden = trayMenu(deps, null, false);
  assert.equal(hidden[1]!.label, 'Show bubble');
  (hidden[1]!.click as () => void)();
  assert.deepEqual(asked, [false, true]);
});

test('the page: every id is unique and every id the script looks up is in the page', () => {
  const page = floatPage();
  const ids = [...page.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]!);
  assert.deepEqual(ids.filter((id, index) => ids.indexOf(id) !== index), [], 'duplicate ids');
  const looked = new Set([...page.matchAll(/\$\('([^']+)'\)/g)].map((match) => match[1]!));
  for (const id of looked) assert.ok(ids.includes(id), `$('${id}') has no element`);
  assert.ok(ids.includes('pill') && ids.includes('call'), 'the pill and the panel\'s Call button are two elements');
});

test('the app page gone (window closed, renderer died) ends the pill and a call still starting; End waits for a loading page', async () => {
  const live = rig();
  live.bar.setCall({ conversationId: 'ch_a', title: 'Konrad' });
  live.bar.pageGone();
  assert.equal(live.bar.view().look, 'dot');
  assert.equal(live.bar.view().call, undefined);
  const starting = rig();
  await starting.bar.act({ act: 'send', text: 'call me', call: true });
  starting.bar.pageGone();
  assert.equal(starting.bar.view().call, undefined);
  assert.equal(starting.timers[0]!.cancelled, true);
  const source = readFileSync(new URL('../../../src/main/float-bar-window.ts', import.meta.url), 'utf8');
  assert.match(source, /endCall: \(conversationId\) => renderer\.sendWhenLoaded\(IPC\.bubbleEnd, conversationId\)/);
  assert.match(source, /window\.onPageGone\(\(\) => opened\.bar\.pageGone\(\)\)/);
});

// 0.3.20 (owner 24.11.2026): the rail icon of the app pulls the floating bubble out under the pointer (handle).
test('the rail icon: pull puts the dot under the pointer, move follows it, drop keeps the place; a hidden bubble comes out', () => {
  const r = rig({ kept: { x: 100, y: 100, look: 'dot', hidden: true } });
  assert.equal(r.visible(), false);
  r.setCursor(700, 400);
  r.bar.handle('pull');
  assert.equal(r.visible(), true);
  assert.equal(r.bar.shown, true);
  assert.deepEqual(r.bounds(), { x: 700 - DOT / 2, y: 400 - DOT / 2, width: DOT, height: DOT });
  assert.deepEqual(r.shown, [false, true], 'the tray and the icon hear that it is out');
  r.setCursor(900, 520);
  r.bar.handle('move');
  assert.deepEqual(r.bounds(), { x: 900 - DOT / 2, y: 520 - DOT / 2, width: DOT, height: DOT });
  r.setCursor(1000, 560);
  r.bar.handle('drop');
  assert.deepEqual([r.saved()?.x, r.saved()?.y, r.saved()?.hidden], [1000 - DOT / 2, 560 - DOT / 2, undefined], 'kept where it was let go');
  r.setCursor(50, 50);
  r.bar.handle('move'); // no pull running: the bubble stays
  assert.equal(r.bounds().x, 1000 - DOT / 2);
});

test('the rail icon: a click (press) brings a hidden bubble back to its last place; one that is out comes to the front, in place', () => {
  const r = rig({ kept: { x: 300, y: 200, look: 'dot', hidden: true } });
  r.bar.handle('press');
  assert.equal(r.visible(), true);
  assert.deepEqual([r.bounds().x, r.bounds().y], [300, 200]);
  const before = r.shown.length, looks = r.looks.length;
  r.bar.handle('press');
  assert.equal(r.shown.length, before);
  assert.deepEqual(r.looks.slice(looks), ['dot'], 'shown once more: to the front');
  assert.deepEqual([r.bounds().x, r.bounds().y], [300, 200]);
  assert.equal(r.bar.view().here, undefined, 'it pulses for the click alone');
});

test('the rail icon: a pull let go before the bubble was here puts it where it was let go, not where the pointer is now', () => {
  const r = rig({ kept: { x: 300, y: 200, look: 'dot', hidden: true } });
  r.setCursor(1500, 900);
  r.bar.handle('pull', { x: 700, y: 400 });
  r.bar.handle('drop', { x: 700, y: 400 });
  assert.deepEqual([r.bounds().x, r.bounds().y, r.saved()?.x, r.bar.shown], [700 - DOT / 2, 400 - DOT / 2, 700 - DOT / 2, true]);
});

// Owner 26.11.2026: pulled back onto the icon's own place the bubble clicks in – off as with Hide, and kept off.
test('the rail icon: a pull lifted on the icon (park) hides the bubble and keeps it hidden; park without a pull does nothing', () => {
  const r = rig({ kept: { x: 300, y: 200, look: 'dot' } });
  r.bar.handle('park');
  assert.equal(r.visible(), true, 'no pull running: nothing to park');
  r.setCursor(40, 30);
  r.bar.handle('pull');
  r.bar.handle('move');
  r.bar.handle('park');
  assert.equal(r.visible(), false);
  assert.equal(r.bar.shown, false);
  assert.equal(r.shown.at(-1), false, 'the tray and the icon hear that it is in');
  assert.equal(r.saved()?.hidden, true, 'a restart keeps it in');
  r.setCursor(900, 500);
  r.bar.handle('move');
  assert.equal(r.visible(), false, 'the pull ended with the park');
  r.bar.handle('press');
  assert.equal(r.visible(), true, 'a click brings it back');
  assert.deepEqual([r.bounds().x, r.bounds().y], [300, 200], 'at its place from before the pull');
});

// 15.12.2026 (CEO): near its home spot (the rail icon) the dot snaps onto it; let go there it is put away, like the ×.
const HOME = { x: 30, y: 60 };
const ON_HOME = { x: HOME.x - DOT / 2, y: HOME.y - DOT / 2, width: DOT, height: DOT };
test('home snap: a pull dragged near the icon sits on it; dropped there it is put away and comes back at its old place', () => {
  const r = rig({ kept: { x: 800, y: 300, look: 'dot' }, home: HOME });
  r.setCursor(400, 400);
  r.bar.handle('pull');
  r.setCursor(HOME.x + 12, HOME.y - 10); // 16 px off the middle
  r.bar.handle('move');
  assert.deepEqual(r.bounds(), ON_HOME, 'snapped onto the icon');
  assert.equal(r.bounds().width, DOT, 'the same size while dragged');
  r.bar.handle('drop');
  assert.equal(r.visible(), false, 'a drop on the icon puts it away');
  assert.equal(r.saved()?.hidden, true);
  r.bar.handle('press');
  assert.deepEqual([r.bounds().x, r.bounds().y], [800, 300], 'ready again at its place from before');
});

test('home snap: far from the icon nothing snaps and a drop keeps the place', () => {
  const r = rig({ home: HOME });
  r.setCursor(400, 400);
  r.bar.handle('pull');
  r.setCursor(HOME.x + 40, HOME.y + 40);
  r.bar.handle('move');
  assert.deepEqual([r.bounds().x, r.bounds().y], [HOME.x + 40 - DOT / 2, HOME.y + 40 - DOT / 2]);
  r.bar.handle('drop');
  assert.equal(r.visible(), true);
});

test('home snap: the dot dragged by itself snaps onto the icon and is put away when let go there; the same size all along', async () => {
  const r = rig({ kept: { x: 800, y: 300, look: 'dot' }, home: { x: 200, y: 200 } });
  await r.bar.act({ act: 'move', x: 600, y: 300 });
  assert.deepEqual(r.bounds(), { x: 600, y: 300, width: DOT, height: DOT });
  await r.bar.act({ act: 'move', x: 200 - DOT / 2 + 10, y: 200 - DOT / 2 + 8 });
  assert.deepEqual(r.bounds(), { x: 200 - DOT / 2, y: 200 - DOT / 2, width: DOT, height: DOT }, 'snapped, same size');
  await r.bar.act({ act: 'moved' });
  assert.equal(r.visible(), false, 'let go on the icon: put away');
  await r.bar.act({ act: 'open' });
  await r.bar.act({ act: 'close' });
  assert.deepEqual([r.bounds().x, r.bounds().y], [800, 300], 'back at its place from before the drag');
});

test('home snap: without a known icon place (window hidden) the dot moves freely and stays out', async () => {
  const r = rig({ kept: { x: 800, y: 300, look: 'dot' } });
  await r.bar.act({ act: 'move', x: 10, y: 40 });
  await r.bar.act({ act: 'moved' });
  assert.equal(r.visible(), true);
  assert.deepEqual([r.saved()?.x, r.saved()?.y], [10, 40]);
});

test('the dot has a × that puts the bubble away (act hide)', async () => {
  const html = floatPage();
  assert.match(html, /<div id="dot"[^>]*>[\s\S]*?<span id="hide"[^>]*>×<\/span><\/div>/);
  assert.match(html, /\$\('hide'\)\.onclick = \(e\) => \{ e\.stopPropagation\(\); act\(\{ act: 'hide' \}\); \}/);
  const r = rig();
  await r.bar.act({ act: 'hide' });
  assert.equal(r.visible(), false);
  assert.match(html, /\$\('close'\)\.onclick = \(\) => \{ if \(!cancelTake\(\)\) act\(\{ act: 'close' \}\); \}/);
  const panel = rig(); // CEO 18.12.2026: the panel's × closes only the panel, the dot stays
  await panel.bar.act({ act: 'open' });
  await panel.bar.act({ act: 'close' });
  assert.equal(panel.visible(), true);
  assert.equal(panel.bounds().width, DOT);
});

test('a press that rests, then moves, drags (CEO 17.12.2026: "manchmal nicht bewegen"); panel and pill drag from their free space', () => {
  const html = floatPage();
  assert.match(html, /if \(holding\) \{ holding = false; onHold\.cancel\(\); \}/, 'moving ends the hold');
  assert.match(html, /addEventListener\('lostpointercapture'/, 'a lost capture ends the drag');
  assert.match(html, /draggable\(\$\('panel'\)/);
  assert.match(html, /draggable\(\$\('pill'\)/);
  assert.match(html, /closest\('button, textarea, img, #quick, #hide'\)/, 'controls never start a drag');
  assert.match(html, /prefers-color-scheme: dark/, 'the app\'s light and dark tokens');
});

test('the rail icon: a pull near the screen edge stays inside the work area', () => {
  const r = rig();
  r.setCursor(5000, -40);
  r.bar.handle('pull');
  assert.ok(r.bounds().x + DOT <= AREA.width && r.bounds().y >= 0);
});

// 19.12.2026: a long dictation was lost: the window refused it above 16 MB, files.upload above 25 MB.
test('a long take goes up in pieces of at most 4 MB, whole and in order, and is heard', async () => {
  const r = rig();
  const long = Buffer.alloc(30 * 1024 * 1024 + 7, 'abcdefghijklm');
  const view = await r.bar.act({ act: 'hear', wav: long.toString('base64') });
  assert.equal(view.text, 'fix the header');
  assert.equal(r.calls.filter((call) => call.method === 'files.upload').length, 0);
  const pieces = r.calls.filter((call) => call.method === 'files.uploadChunk').map((call) => call.params);
  const bytes = pieces.map((piece) => Buffer.from(piece.dataBase64, 'base64'));
  assert.ok(bytes.every((piece) => piece.length <= 4 * 1024 * 1024));
  assert.ok(Buffer.concat(bytes).equals(long));
  assert.deepEqual(pieces.map((piece) => piece.index), pieces.map((_, index) => index));
  assert.deepEqual(pieces.map((piece) => piece.final === true), pieces.map((_, index) => index === pieces.length - 1));
  assert.ok(isId(pieces[0].uploadId, 'up') && pieces.every((piece) => piece.uploadId === pieces[0].uploadId));
  const heard = r.calls.findIndex((call) => call.method === 'voice.transcribe');
  assert.equal(r.calls[heard]!.params.fileId, `f${heard}`, 'the file of the last piece');
});

test('the longest take the page records passes the window and is heard to its end', () => {
  const wav = TAKE_MS / 1000 * AUDIO_DECODE_LIMITS.rate * 2 + 44;
  assert.ok(Math.ceil(wav / 3) * 4 + 1000 < MAX_BODY);
  assert.ok(TAKE_MS < AUDIO_DECODE_LIMITS.maxMs);
});

// Einfach-Runde 29.11.2026: a recording nobody could hear is kept.
test('a failed transcribe keeps the audio and says so calmly; the retry (5 s, then doubling) hears it and appends the words', async () => {
  const r = rig({ deaf: 2 });
  await r.bar.act({ act: 'text', text: 'Please' });
  const kept = await r.bar.act({ act: 'hear', wav: WAV });
  assert.equal(kept.note, KEPT_NOTE);
  assert.doesNotMatch(kept.note ?? '', /Not heard/);
  assert.equal(kept.text, 'Please');
  assert.equal(r.timers.length, 1);
  assert.equal(r.timers[0]!.ms, againIn(1, PACE.send));
  r.timers[0]!.fn();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(r.bar.view().text, 'Please');
  assert.equal(r.timers.length, 2);
  assert.equal(r.timers[1]!.ms, againIn(2, PACE.send));
  r.timers[1]!.fn();
  await new Promise((resolve) => setImmediate(resolve));
  const view = r.bar.view();
  assert.equal(view.text, 'Please fix the header');
  assert.equal(view.note, undefined);
  assert.equal(r.timers.length, 2, 'nothing held, no new timer');
});

test('Send takes held audio along as dictation-<n>.wav, with no text; it is cleared only after the post succeeded', async () => {
  const r = rig({ deaf: 2, fail: 1 });
  await r.bar.act({ act: 'hear', wav: WAV });
  await r.bar.act({ act: 'hear', wav: WAV });
  const failed = await r.bar.act({ act: 'send', text: '' });
  assert.match(failed.note ?? '', /Not sent/);
  const done = await r.bar.act({ act: 'send', text: '' });
  assert.equal(done.done, true);
  const posts = r.calls.filter((call) => call.method === 'tasks.addLine');
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1]!.params.attachments.map((file: any) => file.name), ['dictation-1.wav', 'dictation-2.wav'], 'kept after the failed post');
  assert.equal(posts[0]!.params.clientId, posts[1]!.params.clientId);
  assert.equal(r.timers[r.timers.length - 1]!.cancelled, true, 'nothing held, the timer is cleared');
  const uploads = r.calls.filter((call) => call.method === 'files.upload' && call.params.mime === 'audio/wav' && /^dictation-\d\.wav$/.test(call.params.name));
  assert.ok(uploads.length >= 2);
  await r.bar.act({ act: 'send', text: 'again' });
  assert.deepEqual(r.calls.filter((call) => call.method === 'tasks.addLine').pop()!.params.attachments, [], 'the sent audio is gone');
});

test('a hold whose words could not be heard posts at once with the audio; a failed post opens the panel with it kept', async () => {
  const ok = rig({ deaf: 1 });
  await ok.bar.act({ act: 'hold' });
  const done = await ok.bar.act({ act: 'quick', wav: WAV });
  assert.equal(done.done, true);
  assert.equal(done.look, 'dot');
  const post = ok.calls.find((call) => call.method === 'tasks.addLine')!;
  assert.equal(post.params.text, '');
  assert.deepEqual(post.params.attachments.map((file: any) => file.name), ['screen-1.jpg', 'dictation-1.wav']);
  const bad = rig({ deaf: 1, fail: 1 });
  await bad.bar.act({ act: 'hold' });
  const panel = await bad.bar.act({ act: 'quick', wav: WAV });
  assert.equal(panel.look, 'panel');
  assert.match(panel.note ?? '', /Not sent/);
  assert.equal(panel.shots.length, 1);
  await bad.bar.act({ act: 'send', text: '' });
  const last = bad.calls.filter((call) => call.method === 'tasks.addLine').pop()!;
  assert.deepEqual(last.params.attachments.map((file: any) => file.name), ['screen-1.jpg', 'dictation-1.wav']);
});

test('dispose clears the retry timer; a cancelled take (unhear) is not kept', async () => {
  const r = rig({ deaf: 5 });
  await r.bar.act({ act: 'hear', wav: WAV });
  assert.equal(r.timers[0]!.cancelled, false);
  r.bar.dispose();
  assert.equal(r.timers[0]!.cancelled, true);
  const late = rig({ deaf: 1 });
  const hearing = late.bar.act({ act: 'hear', wav: WAV });
  await late.bar.act({ act: 'unhear' });
  await hearing;
  assert.equal(late.timers.length, 0);
});

// 18.12.2026 (CEO: the bubble on the PC can no longer be moved or opened): nothing the bubble waits for lasts forever.
test('a screenshot that never comes: the panel says so and the hold still sends its words', async () => {
  const open = rig({ shot: 'never' });
  const opening = open.bar.act({ act: 'open' });
  assert.equal(open.timers.at(-1)!.ms, SHOT_MS);
  open.timers.at(-1)!.fn();
  const view = await opening;
  assert.equal(view.look, 'panel');
  assert.match(view.note ?? '', /No screenshot/);
  const hold = rig({ shot: 'never' });
  const holding = hold.bar.act({ act: 'hold' });
  hold.timers.at(-1)!.fn();
  await holding;
  assert.equal((await hold.bar.act({ act: 'quick', wav: WAV })).done, true);
  assert.deepEqual(hold.calls.find((call) => call.method === 'tasks.addLine')!.params.attachments.map((file: any) => file.name), ['dictation-1.wav'], 'the words with their sound, no screen');
  const well = rig();
  await well.bar.act({ act: 'open' });
  assert.equal(well.timers[0]!.cancelled, true, 'no timer stays behind a shot that came');
});

test('a hold never sends the screen of the hold before it', async () => {
  const r = rig({ shot: 'once' });
  await r.bar.act({ act: 'hold' }); // this one became a drag: its shot was not sent
  const second = r.bar.act({ act: 'hold' });
  r.timers.at(-1)!.fn();
  await second;
  await r.bar.act({ act: 'quick', wav: WAV });
  assert.deepEqual(r.calls.find((call) => call.method === 'tasks.addLine')!.params.attachments.map((file: any) => file.name), ['dictation-1.wav']);
});

test('the page: a drag outlives a lost move (its limit: float-bar-page.test.ts), one the system takes over ends, a microphone that never opens is given up', () => {
  const page = floatPage();
  assert.match(page, /finally \{ flight = false; \}/, 'the next move goes out after a lost one');
  assert.match(page, /addEventListener\('pointercancel'/);
  assert.match(page, /taking = openMic\(\)/);
  assert.match(page, /if \(late\) take\.stop\(\)/, 'one that opens too late is closed again');
});

test('the typed words reach main while typing, so a page that dies does not take them along', () => {
  const page = floatPage();
  assert.match(page, /\$\('text'\)\.addEventListener\('input', keepText\)/);
  assert.match(page, /async function post\(call\) \{[\s\S]{0,60}clearTimeout\(typed\)/, 'a sent draft is not written back');
});

test('one place for the bubble per person, whichever company holds it (desktop.ts)', () => {
  const source = readFileSync(new URL('../../../src/main/desktop.ts', import.meta.url), 'utf8');
  assert.match(source, /\bfile: [^\n]*bubblePlaceFile\(app\.getPath\('appData'\), productName, app\.isPackaged\)/, 'in no company\'s folder (float-bar-kept.ts)');
  assert.match(source, /oldFile: path\.join\(companies\?\.first \?\? paths\.data, 'float-bar\.json'\)/, 'the one from before');
  assert.match(source, /powerMonitor\.on\('resume', \(\) => \{[^}]*bubble\.wake\(\)/);
  assert.match(source, /powerMonitor\.on\('unlock-screen', \(\) => \{[^}]*bubble\.wake\(\)/);
  assert.match(source, /wireBubble\([\s\S]*?closing: \(\) => stop\.closing\(\)/);
});

test('words added while a post runs stay, and a post without the unseen keeps the screenshot', async () => {
  const r = rig();
  await r.bar.act({ act: 'open' }); // one screenshot
  await r.bar.act({ act: 'close' });
  const posting = r.bar.act({ act: 'send', text: 'buy milk', bare: true });
  assert.equal(r.bar.view().sending, true);
  await r.bar.act({ act: 'text', text: 'buy milk and bread' }); // a second order, heard meanwhile
  await posting;
  const line = r.calls.find((one) => one.method === 'tasks.addLine')!;
  assert.deepEqual([line.params.text, line.params.attachments], ['buy milk', []]);
  assert.deepEqual([r.bar.view().text, r.bar.view().shots.length, r.bar.view().sending], ['and bread', 1, undefined]);
  await r.bar.act({ act: 'send', text: 'and bread' }); // the button: the screenshot goes along
  assert.equal(r.calls.filter((one) => one.method === 'tasks.addLine')[1]!.params.attachments.length, 1);
  assert.deepEqual([r.bar.view().text, r.bar.view().shots.length], ['', 0]);
});

test('Moonwalk hears whether only the small model heard it, also from an older runtime that says fallback', async () => {
  const take = { before: '', live: false };
  assert.deepEqual(await rig().bar.moonWords('AAAA', take), { words: 'fix the header' });
  assert.deepEqual(await rig({ by: { small: true } }).bar.moonWords('AAAA', take), { words: 'fix the header', small: true });
  assert.deepEqual(await rig({ by: { fallback: true } }).bar.moonWords('AAAA', take), { words: 'fix the header', small: true });
});
