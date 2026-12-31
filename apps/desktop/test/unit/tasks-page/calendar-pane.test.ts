// TasksPage's real Calendar, range hook, day store and EventPane in Preact. Invented rows, in-memory DOM and transport only.
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';

const ui = path.resolve(import.meta.dirname, '../../../src/ui');
const stubs: Record<string, string> = {
  'lib/rpc.ts': `export const desktopPort = globalThis.desktop ? {} : undefined, errorText = String;
    export class RpcError extends Error {}
    export const rpc = { status: { value: globalThis.waiting ? 'closed' : 'open' }, on: () => () => {}, onOpen: () => () => {}, call: globalThis.call };`,
  'lib/store.ts': 'export const isMobile = { value: false }, todoClock = { value: 0 }, agentName = String;',
  'lib/header.tsx': 'export const Header = () => null;',
  'lib/ui.tsx': `import { h } from 'preact';
    export const Icon = () => null, IconButton = p => h('button', { 'aria-label': p.label, onClick: p.onClick }), Spinner = () => h('span', {}, 'LOADER');`,
  'shell/connection-line.ts': 'export const notLoaded = { value: globalThis.waiting };',
  'tasks/TaskInput.tsx': 'export const TaskInput = () => null;',
  'tasks/line-sync.ts': 'export const activeLineSync = () => undefined;',
  'lib/field/auto-height.ts': 'export const fitHeight = () => {};',
  'tasks/TodoRow.tsx':'export const TodoRow = () => null;',
  'tasks/TaskChat.tsx': 'export const TaskChat = () => null;',
  'tasks/jump.ts': 'export const openTask = () => {};',
  'meeting/open-meeting.ts': 'export const openMeeting = (id) => { globalThis.opened.push(id); };',
};
const bundle = await build({
  stdin: { resolveDir: ui, contents: `export { h, render } from 'preact'; export { act } from 'preact/test-utils';
    export { TasksPage } from './tasks/TasksPage.tsx'; export { calendarMode, calendarDate, waitingLines } from './tasks/page-state.ts';
    export { session } from './lib/session.ts'; export { people } from './lib/people.ts'; export { calendarSourceList } from './tasks/calendar-sources.ts';
    export { dayRange, calendarWindow, setDaySession, setDayZone } from './lib/day-store.ts';` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact',
  plugins: [{ name: 'fixture', setup(esbuild) {
    esbuild.onLoad({ filter: /\.tsx?$/ }, ({ path: file }) => {
      const contents = stubs[path.relative(ui, file).split(path.sep).join('/')];
      if (contents) return { contents };
    });
  } }],
});

const date = '2040-03-05';
const row = { id: 'dot', kind: 'event', ownerId: 'human', sourceId: 'local', createdAt: 1, rev: 1, title: 'Dot',
  startAt: Date.UTC(2040, 2, 5, 9), endAt: Date.UTC(2040, 2, 5, 10) };

const list = (events: object[]) => ({ tz: 'UTC', events, tasks: [] });
const grants = { kind: 'device', allowedMethods: ['calendar.list', 'calendar.add', 'calendar.move'] };

/** Another person in the company: only then are its calendar and the person's own two. */
const colleague = { id: 'per_1', name: 'Kim', status: 'active', joinedAt: 1 };

function fixture(desktop = false, waiting: string | null = null) {
  const document = { ...tinyDocument, createElementNS: (_: string, name: string) =>
    Object.assign(new Node(name), { style: {}, value: '', onclick: null, oninput: null, onsubmit: null }) };
  const calls: { method: string; params: Record<string, unknown>; resolve: (value: object) => void }[] = [];
  const call = (method: string, params: Record<string, unknown>) => new Promise((resolve) => calls.push({ method, params, resolve }));
  const opened: string[] = [];
  const page = vm.runInNewContext(bundle.outputFiles[0].text + '\npage', { document, desktop, waiting, call, opened, setTimeout, clearTimeout, queueMicrotask,
    crypto: { getRandomValues: (bytes: Uint8Array) => bytes.fill(1) } });
  const { h, render, act, TasksPage, session, calendarDate, calendarMode, calendarWindow, dayRange, setDaySession, setDayZone } = page;
  session.value = grants;
  page.people.value = [colleague];
  calendarDate.value = date;
  calendarMode.value = 'day';
  const windowOf = (events: object[]) => ({ ...dayRange(date, 'UTC'), list: list(events) });
  if (desktop) { setDayZone('UTC'); setDaySession(() => true); }
  else calendarWindow.value = windowOf([]);
  const show = (events: object[]) => act(() => { calendarWindow.value = windowOf(events); });
  const answer = async (result: object) => {
    const next = calls.shift()!;
    await act(async () => { next.resolve(result); await new Promise((done) => setImmediate(done)); });
    return next;
  };
  function mount(scope = 'main') {
    const root = new Node('div');
    const draw = () => act(() => render(h(TasksPage, { scope }), root));
    draw();
    const entry = () => root.all('button').find((b) => b.attributes.class?.startsWith('cal-entry '));
    const field = (tag: string, label: string) => root.all(tag).find((node) => node.attributes['aria-label'] === label) as (Node & { value: string }) | undefined;
    const title = () => field('input', 'Title');
    const click = (button = entry()) => act(() => button!.fire('click', { stopPropagation() {} }));
    const type = (text: string) => act(() => {
      const field = title()!;
      field.value = text;
      field.fire('input', { currentTarget: field });
    });
    const save = () => act(() => root.all('form')[0]!.fire('submit', { preventDefault() {} }));
    return { root, draw, entry, title, field, click, type, save };
  }
  return { page, mount, show, act, windowOf, calls, answer, opened };
}

test('a meeting stands once in the calendar, also after it moved, and opens the meeting instead of a form', () => {
  const { mount, show, opened } = fixture();
  const { root, click } = mount();
  const entries = () => root.all('button').filter((b) => b.attributes.class?.startsWith('cal-entry '));
  const meeting = { ...row, id: 'ch_1', ownerId: 'company', meetingId: 'ch_1', readOnly: true, title: 'Weekly plan' };
  show([meeting]);
  assert.equal(entries().length, 1);
  click();
  assert.deepEqual([...opened], ['ch_1']);
  assert.equal(root.all('form').length, 0);
  show([{ ...meeting, startAt: Date.UTC(2040, 2, 5, 13), endAt: Date.UTC(2040, 2, 5, 14), rev: 2 }]);
  assert.equal(entries().length, 1);
  show([]);
  assert.equal(entries().length, 0);
});

test('an empty list says "Nothing to do." only once data was shown; before that it loads or says what it waits for', () => {
  const said = (waiting: string | null) => fixture(false, waiting).mount().root.all('p').find((p) => p.attributes.class === 'tasks-empty')?.textContent;
  assert.equal(said('Waiting for Office-PC…'), 'Waiting for Office-PC…');
  assert.equal(said(''), 'LOADER');
  assert.equal(said(null), 'Nothing to do.');
});

test('a task given without a connection stands on the page until the PC has it, never "Nothing to do."', () => {
  const { page, mount, act } = fixture(false, 'Waiting for Office-PC…');
  const { root } = mount();
  const rows = () => root.all('li').filter((li) => li.attributes.class === 'todo-row waiting');
  const waits = () => rows().map((li) => [li.textContent, li.all('button').map((b) => b.attributes.title).join()]);
  const empty = () => root.all('p').some((p) => p.attributes.class === 'tasks-empty');
  assert.deepEqual([waits(), empty()], [[], true]);
  const file = { fileId: 'picked/a/up_1', name: 'list.pdf' };
  const entry = { at: 1, id: 'up_2', text: 'Sort the seed boxes', attachments: [file], picked: null, dropped: [], sound: { files: [] } };
  act(() => { page.waitingLines.value = [entry, { ...entry, id: 'up_3', text: '' }]; });
  assert.deepEqual([waits(), empty()], [[['Sort the seed boxeslist.pdfnot sent yet', ''], ['list.pdfnot sent yet', '']], false], 'they go by themselves: nothing to press');
  act(() => { page.waitingLines.value = [{ ...entry, refused: true, attachments: [] }]; });
  assert.deepEqual(waits(), [['Sort the seed boxesnot sent yet', 'Put into the field']], 'one that only he can send is a tap');
  act(() => { page.waitingLines.value = []; });
  assert.deepEqual([waits(), empty()], [[], true]);
});

test('an open entry leaves the pane with its row', () => {
  const { mount, show, page, windowOf, act } = fixture();
  const { root, entry, click, title } = mount();
  show([row]);
  click();
  assert.equal(title()?.value, 'Dot');
  act(() => {
    page.calendarWindow.value = windowOf([]);
    page.render(page.h(page.TasksPage, {}), root);
    assert.equal(entry(), undefined);
    assert.equal(root.all('form').length, 0, 'removed row left its detail open');
  });
  show([row]);
  assert.equal(title(), undefined);
});

test('loss before the next render, chip changes and a new shared session retire the selection', () => {
  const { page, mount, show, act, windowOf } = fixture();
  const { root, click, title, entry } = mount();
  show([row]);
  click();
  act(() => {
    page.calendarWindow.value = windowOf([]);
    page.calendarWindow.value = windowOf([{ ...row, title: 'Ring' }]);
  });
  assert.equal(title(), undefined);
  click();
  assert.equal(title()?.value, 'Ring');
  const mine = root.all('button').find((b) => b.textContent === 'Mine')!;
  click(mine);
  assert.equal(title(), undefined);
  click(mine);
  assert.equal(title(), undefined);
  click();
  act(() => { page.calendarDate.value = '2040-03-06'; });
  assert.equal(title(), undefined);
  act(() => { page.calendarDate.value = date; });
  assert.equal(title(), undefined);
  click();
  act(() => { page.session.value = { ...grants }; });
  assert.equal(title(), undefined);
  click();
  act(() => { page.session.value = { ...grants, allowedMethods: [] }; });
  assert.equal(title(), undefined);
  assert.equal(entry(), undefined);
});

test('alone in the company there is one calendar: no chips, and its entries are the person’s own', () => {
  const { page, mount, show, act } = fixture();
  const { root, entry, click } = mount();
  const chips = () => root.all('button').filter((b) => b.attributes.class?.startsWith('cal-chip')).map((b) => b.textContent);
  const heading = () => root.all('h3').map((h) => h.textContent).find((text) => text.endsWith('calendar'));
  const seen = () => [chips(), entry()?.attributes.class, heading()];
  show([{ ...row, ownerId: 'company' }]);
  click();
  assert.deepEqual(seen(), [['Mine', 'Company'], 'cal-entry event company', 'Company calendar']);
  act(() => { page.people.value = []; });
  assert.deepEqual(seen(), [[], 'cal-entry event', 'My calendar']);
});

test('read-only details follow a revision but never transfer to a different source, owner or replacement', () => {
  const { page, mount, show, calls, act } = fixture();
  const { root, title, field, click } = mount();
  const mirror = { ...row, sourceId: 'shape', notes: 'Blue' };
  const source = { id: 'shape', ownerId: 'human', label: 'Shapes', visible: true, status: 'ok' };
  act(() => page.calendarSourceList.put(source));
  show([mirror]);
  click();
  assert.equal(title()?.attributes.disabled, 'true');
  assert.equal(root.all('button').some((b) => b.textContent === 'Save'), false);
  show([{ ...mirror, rev: 2, title: 'Ring', notes: 'Red' }]);
  assert.equal(title()?.value, 'Ring');
  assert.equal(field('textarea', 'Notes')?.value, 'Red');
  act(() => page.calendarSourceList.put({ ...source, visible: false }));
  assert.equal(title(), undefined);
  act(() => page.calendarSourceList.put(source));
  for (const change of [{ sourceId: 'other' }, { ownerId: 'company' }, { createdAt: 2 }, { kind: 'todo' }]) {
    show([mirror]);
    assert.equal(title(), undefined);
    click();
    assert.equal(title()?.value, 'Dot');
    show([{ ...mirror, ...change }]);
    assert.equal(title(), undefined);
  }
  assert.deepEqual(calls.map((c) => c.method), ['calendar.list']);
});

for (const desktop of [false, true]) {
  test(`${desktop ? 'scoped' : 'shared'} range keeps local new and edit typing through refresh and saves each once`, async () => {
    const { mount, answer, calls, show } = fixture(desktop);
    const { root, draw, title, click, type, save } = mount();
    const add = root.all('button').find((b) => b.attributes['aria-label'] === 'New entry')!;
    click(add);
    type('Square');
    draw();
    assert.equal((await answer(list([row]))).method, 'calendar.list');
    assert.equal(title()?.value, 'Square');
    save();
    const added = await answer({});
    assert.equal(added.method, 'calendar.add');
    assert.equal(added.params.text, 'Square');
    assert.equal(title(), undefined);
    click();
    assert.equal(title()?.value, 'Dot');
    const current = desktop ? row : { ...row, rev: 2, title: 'Circle' };
    if (!desktop) show([current]);
    assert.equal(title()?.value, current.title);
    type('Triangle');
    if (!desktop) show([{ ...current }]);
    draw();
    assert.equal(title()?.value, 'Triangle');
    save();
    const moved = await answer({});
    assert.equal(moved.method, 'calendar.move');
    assert.deepEqual([moved.params.id, moved.params.rev, moved.params.title], ['dot', current.rev, 'Triangle']);
    assert.equal(title(), undefined);
    assert.deepEqual(calls, []);
  });
}

test('desktop mounts own their ranges, including when a retired answer arrives after same-ID reuse', async () => {
  const { mount, page, act, answer, calls } = fixture(true);
  const main = mount(), side = mount('pane');
  await answer(list([row]));
  const late = calls.shift()!;
  main.click();
  assert.equal(main.title()?.value, 'Dot');
  assert.equal(side.title(), undefined);
  act(() => page.setDaySession(() => true));
  assert.equal(main.title(), undefined);
  const fresh = list([{ ...row, title: 'New' }]);
  await answer(fresh);
  await answer(fresh);
  await act(async () => { late.resolve(list([row])); await new Promise((done) => setImmediate(done)); });
  assert.equal(main.title(), undefined);
  assert.equal(side.title(), undefined);
  main.click();
  assert.equal(main.title()?.value, 'New');
  assert.equal(side.title(), undefined);
  side.click();
  assert.equal(side.title()?.value, 'New');
  act(() => { page.calendarMode.value = 'week'; });
  assert.equal(main.title(), undefined);
  assert.equal(side.title(), undefined);
  assert.deepEqual(calls.map((c) => c.method), ['calendar.list', 'calendar.list']);
});
