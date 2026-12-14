// Invented frames only. Exercise the claimed-port path, loadAll and the same mounted hook as TasksPage.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { h, render } from 'preact';
import type { DayView } from '../../../src/ui/lib/day-store.ts';

// Drain outgoing port messages and any follow-up calls started by their answers.
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const settle = async () => { await turn(); await turn(); await turn(); };
const owner = { kind: 'owner' as const, secure: true, allowedMethods: [] };
const profile = (name: string) => ({ profile: { name, timezone: 'UTC' } });
const row = (id: string) => ({ id, ownerId: 'human', kind: 'event', startAt: Date.UTC(2030, 0, 2, 10), endAt: Date.UTC(2030, 0, 2, 11) });
const list = (id: string) => ({ events: [row(id)], tasks: [], agentRuns: [], tz: 'UTC' });

class NativePort {
  channel = new MessageChannel();
  asks: { method: string; id: number; params?: unknown }[] = [];
  constructor() {
    this.channel.port2.on('message', (frame: NativePort['asks'][number]) => {
      if (['session.info', 'settings.get', 'calendar.list', 'calendar.view', 'calendar.sync', 'calendar.move'].includes(frame.method)) this.asks.push(frame);
      else this.send({ id: frame.id, result: frame.method === 'ui.state' ? { drafts: {} } : [] });
    });
  }
  unref() { this.channel.port1.unref(); this.channel.port2.unref(); }
  // Synchronous delivery lets a refresh supersede a resolved answer in the very same turn.
  send(data: unknown) { this.channel.port1.dispatchEvent(new MessageEvent('message', { data })); }
  take(method: string) {
    const index = this.asks.findIndex((ask) => ask.method === method);
    assert.notEqual(index, -1, method);
    const [{ id }] = this.asks.splice(index, 1);
    return (result: unknown, code?: string) => this.send(code ? { id, error: { code, message: 'invented failure' } } : { id, result });
  }
}

test('Electron calendar follows the current authentication and each mounted selection', async (t) => {
  let port = new NativePort();
  t.after(() => port.unref()); // closing would start another reconnect
  let runtime: (status: { state: string }) => void;
  const bridge = {
    connect() { assert.fail('public connector'); },
    claimConnector: () => (done: (port: MessagePort) => void) => done(port.channel.port1),
    onRuntime(fn: typeof runtime) { runtime = fn; },
  };
  const page = Object.assign(new EventTarget(), { workforce: bridge, location: new URL('app://app/index.html') });
  const global = globalThis as Record<string, unknown>;
  for (const [label, url, workforce, top] of [
    ['web', 'https://example.invalid/', undefined, true],
    ['hosted', 'https://example.invalid/', bridge, true],
    ['native', 'app://app/', undefined, true],
    ['subframe', 'app://app/', bridge, false],
    ['wrong-host', 'app://other/', bridge, true],
  ] as const) {
    const frame = { location: new URL(url), workforce, autarkHosted: {}, __autarkBridge: {} };
    global.window = Object.assign(frame, { top: top ? frame : page });
    const platform = await import(new URL(`../../../src/ui/lib/platform.ts?${label}`, import.meta.url).href);
    assert.equal(platform.electronWindow, false, label);
  }
  Object.assign(global, { window: Object.assign(page, { top: page }), document: new EventTarget() });
  const { claimConnector } = await import('../../../src/ui/lib/runtime-port.ts');
  const { rpc } = await import('../../../src/ui/lib/rpc.ts');
  const { loadAll, settings, loadError } = await import('../../../src/ui/lib/store.ts');
  const { session } = await import('../../../src/ui/lib/session.ts');
  const { dayRange, dayZone, daySession, loadDay, wireDay } = await import('../../../src/ui/lib/day-store.ts');
  const { usePageDays } = await import('../../../src/ui/tasks/page-data.ts');
  const { lineDays, pageLine, windowSpan } = await import('../../../src/ui/tasks/day-strip.ts');
  const { moveRow } = await import('../../../src/ui/tasks/page-actions.ts');
  assert.ok(daySession);
  const frames: (() => void)[] = [];
  let focus: () => void;
  t.after(wireDay(rpc, { flush: (fn) => frames.push(fn), timers: { set: () => 1, clear() {} },
    front: { on(fn) { focus = fn; return () => {}; } } }));
  t.after(rpc.onOpen(() => { void loadAll(); }));

  // Preact components with no DOM output. Record every render, including transients.
  const seen: string[][] = [];
  const date = '2030-01-02';
  function pane() {
    const root = { childNodes: [] } as unknown as HTMLElement;
    let view: DayView;
    let stripId: string | undefined;
    function Reader({ mode, days }: { mode: string; days: string[] }) {
      const result = usePageDays(date, date, days, dayZone.value, [mode]);
      view = result.view!;
      stripId = result.stripRows?.[0]?.id;
      seen.push(view.window.value?.list.events.map((event) => event.id) ?? []);
      return null;
    }
    const show = (mode: string, days = lineDays(date, 7, null)) => render(h(Reader, { mode, days }), root);
    show('day');
    return { show, close: () => render(null, root), view: () => view, stripId: () => stripId,
      ids: () => view.window.peek()?.list.events.map((e) => e.id) ?? [] };
  }
  const main = pane(), side = pane();
  t.after(() => { main.close(); side.close(); });
  t.after(() => { delete global.window; delete global.document; });
  rpc.status.value = 'open';
  session.value = owner;
  await loadAll();
  await loadDay();
  focus!();
  assert.equal(daySession.peek(), null, 'even an open status and retained owner cannot admit a read');
  assert.ok(claimConnector(bridge));
  rpc.start();
  await settle();
  const login = async (name: string) => {
    port.take('session.info')(owner);
    await settle();
    assert.ok(!port.asks.some((ask) => ask.method === 'calendar.list'), 'wait for snapshots');
    port.take('settings.get')(profile(name));
    await settle();
  };
  await login('A');
  port.take('calendar.list')(list('A'));
  const late = port.take('calendar.list');
  await settle();
  assert.deepEqual(main.ids(), ['A']);
  const a = main.view();
  const moving = moveRow(a.window.peek()!.list.events[0], row('A').startAt, row('A').endAt, a);
  port.send({ event: 'calendar.upserted', data: row('A-frame') });
  port.send({ event: 'calendar.removed', data: { id: 'B' } });
  assert.equal(frames.length, 2);
  focus!();
  rpc.refresh();
  assert.equal(a.window.peek(), null);
  seen.length = 0;
  await settle();
  // Resolve the pending session, then supersede it before its promise continuation can publish.
  for (const [result, code] of [[{ ...owner, kind: 'person' }], [null], [null, 'forbidden'], [null, 'unavailable']] as const) {
    port.take('session.info')(result, code);
    rpc.refresh();
    await settle();
    assert.equal(session.peek(), owner);
    assert.equal(loadError.peek(), null);
    assert.deepEqual(port.asks.map((ask) => ask.method).filter((m) => !m.startsWith('calendar.')), ['session.info']);
  }
  port.take('session.info')(owner);
  await settle();
  const staleSnapshot = port.take('settings.get');
  rpc.refresh();
  await settle();
  await login('B'); // same identity and even the same answer object
  port.take('calendar.list')(list('B'));
  port.take('calendar.list')(list('B'));
  await settle();
  staleSnapshot(profile('stale'));
  late(list('A-late'));
  port.take('calendar.move')(row('A-move'));
  port.take('calendar.view')(false); // a late focus answer must not start a sync under the replacement session
  frames.splice(0).forEach((fn) => fn());
  await moving;
  await settle();
  assert.equal(settings.peek()?.profile?.name, 'B');
  assert.deepEqual(port.asks, [] as NativePort['asks']);
  assert.deepEqual(main.ids(), ['B']);
  assert.deepEqual(side.ids(), ['B']);
  assert.ok(seen.flat().every((id) => id === 'B'), 'no transient late A row');
  assert.ok(seen.flat().includes('B'), 'fresh B was rendered');

  // Both panes were retired even though the next render sees UTC again.
  const utc = settings.peek()!;
  const utcRange = main.view().range;
  settings.value = { ...utc, profile: { ...utc.profile!, timezone: 'Europe/Vienna' } };
  settings.value = utc;
  assert.deepEqual(main.ids(), []);
  assert.deepEqual(side.ids(), []);
  await settle();
  assert.deepEqual(port.asks.map((ask) => ask.params), [utcRange, utcRange]);
  port.take('calendar.list')(list('B'));
  port.take('calendar.list')(list('B'));
  await settle();
  assert.deepEqual(main.ids(), ['B']);
  assert.deepEqual(side.ids(), ['B']);

  // Same range, changed selection. An old frame still belongs to the unchanged sibling.
  port.send({ event: 'calendar.upserted', data: row('old-mode') });
  const before = main.view();
  main.show('week');
  assert.equal(before.window.peek(), null);
  assert.deepEqual(main.ids(), []);
  await settle();
  const week = port.take('calendar.list');
  main.show('day');
  await settle();
  port.take('calendar.list')(list('new-day'));
  week(list('late-week'));
  await settle();
  frames.splice(0).forEach((fn) => fn());
  assert.deepEqual(main.ids(), ['new-day']);
  assert.deepEqual(side.ids(), ['B', 'old-mode']);
  // Eight seven-day arrows would stretch a combined request past the runtime's 62 days.
  let days = lineDays(date, 7, null);
  for (let click = 0; click < 8; click++) {
    days = lineDays(date, 7, pageLine(days, 1));
    main.show('day', days);
    await settle();
    assert.deepEqual(main.ids(), ['new-day']);
    assert.equal(main.stripId(), undefined);
    const range = dayRange(days[0], 'UTC', 7);
    assert.deepEqual(port.asks.map((ask) => ask.params), [range]);
    port.take('calendar.list')({ tz: 'UTC', events: [{ ...row(days[0]), startAt: range.from, endAt: range.from + 3_600_000 }] });
    await settle();
    assert.equal(main.stripId(), days[0]);
  }
  assert.equal(windowSpan(date, date, days).days, 63);
  assert.deepEqual(main.ids(), ['new-day']);
  port.send({ event: 'calendar.upserted', data: row('survivor') });
  main.close();
  frames.splice(0).forEach((fn) => fn());
  assert.deepEqual(main.ids(), []);
  assert.deepEqual(side.ids(), ['B', 'old-mode', 'survivor']);
  const old = port;
  old.unref();
  port = new NativePort();
  runtime!({ state: 'restarting' });
  assert.deepEqual(side.ids(), []);
  runtime!({ state: 'up' });
  await settle();
  await login('reconnected');
  const other = { ...row('other'), ownerId: 'other' };
  const appointments = (id: string) => ({ ...list(id), events: [row(id), other] });
  port.take('calendar.list')(appointments('fresh'));
  await settle();
  old.send({ event: 'calendar.upserted', data: row('old-port') });
  assert.equal(frames.length, 0);
  assert.deepEqual(side.ids(), ['fresh']);

  // Owner appointments stay in scope through both the frame and the refresh answer.
  const view = side.view();
  const owners = () => view.window.peek()?.list.events.map((event) => event.ownerId);
  assert.deepEqual(owners(), ['human']);
  const refresh = loadDay(view.range, { view });
  await settle();
  port.send({ event: 'calendar.upserted', data: row('added') });
  port.send({ event: 'calendar.upserted', data: { ...other, id: 'other-update' } });
  frames.splice(0).forEach((fn) => fn());
  assert.deepEqual(owners(), ['human', 'human']);
  port.take('calendar.list')(appointments('refreshed'));
  await refresh;
  assert.deepEqual(owners(), ['human', 'human']);
  assert.deepEqual(side.ids(), ['refreshed', 'added']);

  // A queued retry from a failed snapshot must not steal a newer attempt on the same connection.
  rpc.refresh();
  await settle();
  port.take('session.info')(owner);
  await settle();
  let retry: (() => void) | undefined;
  const timer = t.mock.method(globalThis, 'setTimeout', (fn: () => void) => { retry = fn; });
  port.take('settings.get')(null, 'unavailable');
  await settle();
  timer.mock.restore();
  assert.ok(retry);
  assert.equal(loadError.peek(), 'invented failure');
  rpc.refresh();
  retry();
  await settle();
  assert.deepEqual(port.asks.map((ask) => ask.method), ['session.info']);
  await login('after-retry');
  port.take('calendar.list')(list('after-retry'));
  await settle();
  assert.deepEqual(side.ids(), ['after-retry']);
  assert.equal(loadError.peek(), null);
  // The same calendar dates in a changed timezone need a new range, even before its answer arrives.
  const prior = side.view();
  settings.value = { ...settings.peek()!, profile: { ...settings.peek()!.profile!, timezone: 'Europe/Vienna' } };
  assert.equal(prior.window.peek(), null);
  await settle();
  port.send({ event: 'calendar.upserted', data: row('during-read') });
  port.send({ event: 'calendar.removed', data: { id: 'deleted' } });
  frames.splice(0).forEach((fn) => fn());
  port.take('calendar.list')({ ...list('deleted'), tz: 'Europe/Vienna' });
  await settle();
  assert.deepEqual(side.ids(), ['during-read']);
  session.value = { ...owner };
  session.value = owner;
  assert.deepEqual(side.ids(), []);
  assert.equal(daySession.peek(), null);
  rpc.refresh();
  await settle();
  await login('last');
  port.take('calendar.list')(list('last'));
  await settle();
  assert.deepEqual(side.ids(), ['last']);
  const disconnected = port;
  disconnected.unref();
  port = new NativePort();
  disconnected.channel.port1.dispatchEvent(new Event('close'));
  assert.deepEqual(side.ids(), []);
  runtime!({ state: 'up' });
  await settle();
  port.take('session.info')({ kind: 'device', secure: true, allowedMethods: [] });
  await settle();
  port.take('settings.get')(profile('no-calendar'));
  await settle();
  focus!();
  await settle();
  assert.deepEqual(port.asks, [], 'no calendar RPC without the existing permission');
  assert.equal(daySession.peek(), null);
});
