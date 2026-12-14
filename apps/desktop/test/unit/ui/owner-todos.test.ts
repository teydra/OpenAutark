// Owns: the production IPC, one-shot preload, renderer connection, loadAll and mounted list
// with an in-memory server, an invented page and stubbed ordinary snapshots. Never launches an app.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { MessageChannel } from 'node:worker_threads';
import { transformSync } from 'esbuild';
import { h, render } from 'preact';
import { IPC, PORT_MESSAGE } from '../../../src/shared/api/desktop.ts';
import { registerIpc } from '../../../src/main/ipc.ts';
import { installMainWorld } from '../../../src/preload/main-world.ts';
import { ownerFixture } from '../rpc/owner-pc.ts';

const source = (path: string) => readFileSync(new URL('../../../src/' + path, import.meta.url), 'utf8');
test('source wiring from the claimed renderer connector and utility entry to Tasks', () => {
  assert.match(source('ui/main.tsx'), /claimConnector\(bridge\)[\s\S]*render\(<App \/>[\s\S]*wireEvents\(\)[\s\S]*rpc.start\(\)/);
  assert.match(source('ui/lib/store-events.ts'), /rpc.onOpen\(.*loadAll\(\)/);
  assert.match(source('ui/shell/views.ts'), /h\(TasksPage, null\)/);
  assert.match(source('ui/tasks/TasksPage.tsx'), /<OwnerTodos available=\{scope === 'main'/);
  assert.match(source('runtime/entry-electron.ts'), /runtime\.network\.rpc\.attachElectron\(portConnection\(port\), client, runtime\.core\.ownerPc\)/);
  assert.match(source('runtime/compose/services.ts'), /storedOwnerPc\(db\)[\s\S]*DeviceIdentity\.load[\s\S]*bootOwnerPc\(previousOwner, identity\)/);
});

// Only the DOM operations the component uses. Preact installs and handles the real click listeners.
class Element extends EventTarget {
  localName: string;
  parentNode?: Element;
  childNodes: Element[] = [];
  data = '';
  onclick = null;
  style = { setProperty() {} };
  attrs = new Map<string, string>();
  constructor(name: string) { super(); this.localName = name; }
  get nextSibling() { const nodes = this.parentNode?.childNodes; return nodes?.[nodes.indexOf(this) + 1] ?? null; }
  get text(): string { return this.data + this.childNodes.map(n => n.text).join(''); }
  get all(): Element[] { return [this, ...this.childNodes.flatMap(n => n.all)]; }
  insertBefore(child: Element, before?: Element) {
    child.parentNode?.removeChild(child);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child);
    child.parentNode = this;
  }
  removeChild(child: Element) { this.childNodes.splice(this.childNodes.indexOf(child), 1); child.parentNode = undefined; }
  setAttribute(name: string, value: string) { this.attrs.set(name, value); }
  removeAttribute(name: string) { this.attrs.delete(name); }
  click() { this.dispatchEvent(new Event('click')); }
}
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };

test('mounted OwnerTodos on an invented IPC bridge keeps unconfirmed rows, retries and drops stale controls', async t => {
  const f = ownerFixture(t);
  const item = f.plain('Sort envelopes');
  const root = new Element('root');
  const page = Object.assign(new EventTarget(), { location: new URL('app://app/index.html') });
  const doc = Object.assign(new EventTarget(), {
    createElementNS: (_ns: string, name: string) => new Element(name),
    createTextNode: (text: string) => Object.assign(new Element('#text'), { data: text }),
  });
  Object.assign(globalThis, { window: Object.assign(page, { top: page }), document: doc });
  const loader = registerHooks({ load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const code = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'tsx', jsx: 'automatic', jsxImportSource: 'preact', format: 'esm' });
    return { format: 'module', source: code.code, shortCircuit: true };
  } });
  t.after(() => { loader.deregister(); render(null, root as never); Reflect.deleteProperty(globalThis, 'window'); Reflect.deleteProperty(globalThis, 'document'); });
  const asks: { method: string; params?: unknown }[] = [];
  const ticks = () => asks.filter(frame => frame.method === 'todos.tick');
  const holds: (() => void)[] = [];
  let hold = '';
  let mismatch = false;
  let login: unknown;
  let runtime: (status: { state: string }) => void;
  let lease = 0;
  const tag = 'invented';
  const frame = { url: page.location.href, parent: null };
  const sender = { id: 8, mainFrame: frame, postMessage(channel: string, error: unknown, ports: MessagePort[]) {
    assert.equal(channel, IPC.runtimePort);
    assert.equal(error, null);
    page.dispatchEvent(new MessageEvent('message', { data: tag, ports }));
  } };
  const listeners = new Map();
  registerIpc({ handle() {}, on: (key, fn) => listeners.set(key, fn) }, {
    windowContentsId: () => sender.id,
    runtime: { desktopPort() {
      const { port1, port2 } = new MessageChannel();
      t.after(() => { port1.unref(); port2.unref(); });
      const methods = new Map<number, string>();
      f.server.attachElectron({
        onClose(fn) { port2.on('close', fn); }, close() {},
        onMessage(fn) { port2.on('message', request => {
          asks.push(request);
          const { id, method } = request;
          methods.set(id, method);
          if (method === 'session.info' || method === 'todos.personal' || method === 'todos.tick') fn(request);
          else port2.postMessage({ id, result: method === 'settings.get' ? { profile: { timezone: 'UTC' } }
            : method === 'ui.state' ? { drafts: {} } : [] });
        }); },
        send(reply) {
          const { id } = reply as { id: number };
          const method = methods.get(id);
          if (method === 'todos.tick' && mismatch) {
            const result = (reply as { result: object }).result;
            port2.postMessage({ id, result: { ...result, clientId: 'unrelated' } });
            return;
          }
          const send = () => port2.postMessage(method === 'session.info' && login !== undefined ? { id, result: login } : reply);
          if (method === hold) holds.push(send);
          else send();
        },
      }, 'desktop', f.ownerPc);
      return port1;
    } },
  } as never);
  const connect = listeners.get(IPC.runtimeConnect);
  connect({ sender, senderFrame: { url: 'https://example.invalid/', parent: null } }, 'f'.repeat(32) + '.0');
  await settle();
  assert.equal(f.server.size, 1, 'no extra connection for an untrusted sender');
  installMainWorld({
    connect: async () => connect({ sender, senderFrame: frame }, 'a'.repeat(32) + '.' + lease++),
    onRuntime(fn: typeof runtime) { runtime = fn; },
  } as never, PORT_MESSAGE, tag, 1000);

  const { claimConnector } = await import('../../../src/ui/lib/runtime-port.ts');
  const { bridge } = await import('../../../src/ui/lib/platform.ts');
  const { rpc } = await import('../../../src/ui/lib/rpc.ts');
  const { session, can } = await import('../../../src/ui/lib/session.ts');
  const { loadAll } = await import('../../../src/ui/lib/store.ts');
  const { taskViews } = await import('../../../src/ui/lib/task-map.ts');
  const { OwnerTodos } = await import('../../../src/ui/tasks/OwnerTodos.tsx');
  const find = (label: string) => root.all.find(n => n.localName === 'button' && (n.text === label || n.attrs.get('aria-label') === label));
  const click = (label: string) => { const node = find(label); assert.ok(node, label + ' in ' + root.text); node.click(); return node; };
  const info = { kind: 'owner', secure: true, allowedMethods: ['todos.personal', 'todos.tick'] };
  session.value = info as never;
  render(h(OwnerTodos, { available: true, children: 'Ordinary tasks' }), root as never);
  assert.equal(can('todos.personal'), false);
  assert.equal(root.text, 'Ordinary tasks');
  assert.ok(claimConnector(bridge));
  t.after(rpc.onOpen(() => { void loadAll(); }));
  hold = 'session.info';
  rpc.start();
  await settle();
  assert.equal(holds.length, 1);
  assert.equal(find('My to-dos'), undefined, 'retained answer on a new port');
  hold = '';
  holds.shift()!();
  await settle();
  assert.equal(can('todos.tick'), true);
  assert.equal(asks.some(frame => frame.method === 'todos.personal'), false);
  const ordinary = taskViews.peek();
  click('My to-dos');
  await settle();
  assert.equal(root.text.includes('Ordinary tasks'), false);
  assert.ok(root.text.includes(item.title));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  hold = 'todos.tick';
  const check = click('Mark Sort envelopes done');
  check.click();
  await settle();
  assert.equal(ticks().length, 1);
  assert.equal(f.tasks.get(item.id)?.status, 'done');
  assert.ok(root.text.includes('Saving'));
  assert.ok(root.text.includes(item.title), 'no optimistic success');
  t.mock.timers.tick(8_000);
  await settle();
  hold = '';
  click('Retry');
  await settle();
  assert.equal(ticks().length, 2);
  assert.deepEqual(ticks()[1].params, ticks()[0].params);
  assert.equal(f.tasks.get(item.id)?.rev, item.rev + 1);
  assert.ok(root.text.includes('No standalone to-dos to tick right now.'));
  holds.shift()!();
  await settle();
  assert.equal(taskViews.peek(), ordinary, 'no shared snapshot write');
  click('All tasks');
  await settle();
  assert.ok(root.text.includes('Ordinary tasks'));
  assert.deepEqual([...new Set(asks.slice(asks.findIndex(q => q.method === 'todos.personal')).map(q => q.method))], ['todos.personal', 'todos.tick']);

  for (login of [null, { ...info, kind: 'person' }, { ...info, kind: 'device' }, { ...info, secure: false },
    { ...info, person: { id: 'human' } }, { ...info, allowedMethods: ['todos.personal'] }, { ...info, allowedMethods: ['todos.tick'] }]) {
    await loadAll();
    await settle();
    assert.equal(can('todos.tick'), false);
    assert.equal(find('My to-dos'), undefined);
  }
  login = undefined;
  await loadAll();
  await settle();
  f.plain('Fresh row');
  click('My to-dos');
  await settle();
  const old = find('Mark Fresh row done')!;
  assert.ok(old);
  hold = 'todos.personal';
  click('Refresh');
  await settle();
  runtime!({ state: 'restarting' });
  assert.equal(can('todos.personal'), false);
  old.click();
  holds.shift()!();
  hold = '';
  await settle();
  assert.equal(root.text, 'Ordinary tasks');
  runtime!({ state: 'up' });
  await settle();
  assert.ok(find('My to-dos'));
  old.click();
  await settle();
  assert.equal(ticks().length, 2, 'old controls cannot send on the replacement port');
  assert.equal(root.text.includes('Fresh row'), false);

  click('My to-dos');
  await settle();
  mismatch = true;
  click('Mark Fresh row done');
  await settle();
  assert.ok(root.text.includes('Fresh row') && find('Retry'), 'unrelated receipt cannot confirm');
  mismatch = false;
  hold = 'todos.tick';
  const retry = click('Retry');
  await settle();
  assert.equal(holds.length, 1);
  assert.deepEqual(ticks()[3].params, ticks()[2].params);
  const prior = session.peek();
  session.value = null;
  session.value = prior;
  holds.shift()!();
  retry.click();
  await settle();
  assert.equal(root.text, 'Ordinary tasks', 'restoring an old answer cannot restore the personal list');
  assert.equal(ticks().length, 4);
  assert.equal(can('todos.tick'), false);

  // The actual server answer on a now-ambiguous installation leaves ordinary Tasks intact.
  f.repo.upsert({ ...f.local, id: 'dev_peer', fingerprint: 'peer', self: false, publicKey: 'peer', n: undefined });
  f.db.run("UPDATE devices SET allow = '{' WHERE id = 'dev_peer'");
  await loadAll();
  await settle();
  assert.equal(session.peek()?.kind, 'owner');
  assert.equal(can('tasks.list'), true);
  assert.equal(can('todos.personal'), false);
  assert.equal(find('My to-dos'), undefined);
  assert.equal(root.text, 'Ordinary tasks');
});
