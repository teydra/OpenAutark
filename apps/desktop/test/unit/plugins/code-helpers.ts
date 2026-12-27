// What the tests of the plugins' code share: a real folder that is really watched, the list (service.ts), the code (code.ts)
// and its tools, with real processes on a real RpcServer. Only the settings (mode, pause) and the Recycle Bin stand in.
// Every version of a plugin writes itself down when it runs, so a test can count the processes there ever were.
// Owns: fixtures only. Never imported by src/.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { PluginRunner, type PluginRunnerDeps } from '../../../src/runtime/plugins/code.ts';
import { afterRemove } from '../../../src/runtime/plugins/removed.ts';
import { Plugins, type PluginsDeps } from '../../../src/runtime/plugins/service.ts';
import { PluginStore, type PluginStoreDeps } from '../../../src/runtime/plugins/store/service.ts';
import { PluginTools } from '../../../src/runtime/plugins/tools.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { register as pluginCalls } from '../../../src/runtime/rpc/handlers/plugins.ts';
import { register as storeCalls } from '../../../src/runtime/rpc/handlers/plugin-store.ts';
import { register as deviceCalls } from '../../../src/runtime/rpc/handlers/plugin-devices.ts';
import { OwnEvents } from '../../../src/runtime/rpc/own-events.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import { rpcFixture, s1Table } from '../rpc/s1-helpers.ts';
import { alive, until } from './host-helpers.ts';

export { alive, until };

/** Code that notes its version and process in <data>/ran.txt, and answers with its version. */
export const version = (name: string, more = ''): string => `import { appendFileSync } from 'node:fs';
import path from 'node:path';
appendFileSync(path.join(import.meta.dirname, '..', '..', 'ran.txt'), '${name} ' + process.pid + '\\n');
export default (autark) => {
  autark.tool('which', 'Says its version.', () => '${name}');
${more}};
`;

export interface World {
  runner: PluginRunner;
  plugins: Plugins;
  store: PluginStore;
  tools: Map<string, ToolDef>;
  /** `ahead`: how far the store's clock runs before the real one. */
  state: { trust: boolean; paused: string[]; noBin: boolean; ahead: number };
  kv: KvRepo;
  fixture: ReturnType<typeof rpcFixture>;
  dir(id: string): string;
  write(name: string, text: string): void;
  /** Mode or pause: as the settings do it. */
  set(patch: Partial<World['state']>): void;
  /** Each version that ran, with its process, in this order. */
  ran(): Array<{ name: string; pid: number }>;
  /** Processes that are up now, also those that never came as far as the plugin's code. */
  up(): number;
  call(name: string, input?: unknown): Promise<string>;
  /** This Autark ends; the folder and the database stay. */
  quit(): Promise<void>;
  /** The next start of Autark on the same folder and database. */
  next(): World;
}

export interface WorldOptions {
  trust?: boolean;
  files?: Record<string, string>;
  deps?: Partial<PluginRunnerDeps>;
  store?: Partial<PluginStoreDeps>;
  afterRemove?: PluginsDeps['afterRemove'];
  settings?: PluginsDeps['settings'];
}

export function world(t: TestContext, options: WorldOptions = {}): World {
  const table = s1Table();
  pluginCalls(table);
  storeCalls(table);
  deviceCalls(table);
  const fixture = rpcFixture({ table });
  const { data, logs } = fixture.paths;
  const ends: Array<() => Promise<void>> = [];
  let binned = 0;
  t.after(async () => {
    for (const end of ends) await end();
    try { fixture.cleanup(); } catch { /* Windows may hold the folder a little longer */ }
  });
  const write = (name: string, text: string): void => {
    const file = path.join(data, 'plugins', name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  for (const [name, text] of Object.entries(options.files ?? {})) write(name, text);

  function open(): World {
    const state = { trust: options.trust ?? true, paused: [] as string[], noBin: false, ahead: 0 };
    const kv = new KvRepo(fixture.services.db);
    const root = new RootWatcher({ root: data, clock: fixture.clock, debounceMs: 40, maxWaitMs: 200 });
    const supervisor = new Supervisor();
    const trash = () => async (folder: string): Promise<void> => {
      if (state.noBin) throw new Error('The Recycle Bin is full.');
      renameSync(folder, path.join(data, `bin-${Date.now()}-${binned++}`)); // fails on Windows while a process works in it
    };
    const store: PluginStore = new PluginStore({
      dataDir: data, kv, now: () => Date.now() + state.ahead, plugins: () => plugins, code: () => runner, trusts: () => state.trust, trash, ...options.store,
    });
    const plugins: Plugins = new Plugins({
      dataDir: data, root, bus: fixture.bus, paused: () => state.paused, webHeld: () => !state.trust, trash, store, settings: options.settings, afterRemove: options.afterRemove ?? afterRemove(fixture.services.db, fixture.paths),
    });
    store.start();
    root.start();
    plugins.start();
    const runner: PluginRunner = new PluginRunner({
      dataDir: data, logDir: path.join(logs, 'plugins'), bus: fixture.bus, kv, now: () => Date.now(), supervisor,
      attach: fixture.server.attach.bind(fixture.server), own: () => new OwnEvents(() => fixture.services), trusts: () => state.trust, paused: () => state.paused,
      title: (id) => plugins.title(id), changed: () => plugins.changed(), taken: (id) => store.taken(id), ...options.deps,
    });
    const tools = new Map<string, ToolDef>();
    plugins.follow(runner, new PluginTools(runner, { register: (tool) => { tools.set(tool.name, tool); }, unregister: (name) => { tools.delete(name); } }));
    Object.assign(fixture.services, { plugins, pluginStore: store, pluginCode: runner });
    void runner.start();
    let quitting: Promise<void> | undefined;
    const quit = (): Promise<void> => (quitting ??= (async () => { await runner.stop(); store.stop(); plugins.stop(); root.stop(); })());
    ends.push(quit);
    return {
      runner, plugins, store, tools, state, kv, fixture, write, quit, next: open,
      dir: (id) => path.join(data, 'plugins', id),
      set: (patch) => { Object.assign(state, patch); fixture.bus.emit('settings.updated', fixture.services.settings.get()); },
      ran: () => {
        let text = '';
        try { text = readFileSync(path.join(data, 'ran.txt'), 'utf8'); } catch { /* none ran */ }
        return text.split('\n').filter(Boolean).map((line) => ({ name: line.split(' ')[0], pid: Number(line.split(' ')[1]) }));
      },
      up: () => supervisor.leases().length,
      call: async (name, input = {}) => {
        const tool = tools.get(name);
        if (!tool) throw new Error(`There is no tool ${name}, only: ${[...tools.keys()].join(', ')}`);
        const output = await tool.run(input as Record<string, unknown>, { signal: new AbortController().signal, agent: { id: 'ag_1' }, services: fixture.services } as unknown as ToolContext);
        return output.content.map((item) => (item.type === 'text' ? item.text : '')).join('\n');
      },
    };
  }
  return open();
}
