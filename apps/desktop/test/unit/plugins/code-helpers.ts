// What the tests of the plugins' code share: a real folder that is really watched, the list (service.ts), the code (code.ts)
// and its tools, with real processes on a real RpcServer. Only the settings (mode, pause) and the Recycle Bin stand in.
// Every version of a plugin writes itself down when it runs, so a test can count the processes there ever were.
// Owns: fixtures only. Never imported by src/.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { PluginRunner, type PluginRunnerDeps } from '../../../src/runtime/plugins/code.ts';
import { Plugins } from '../../../src/runtime/plugins/service.ts';
import { PluginTools } from '../../../src/runtime/plugins/tools.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { register as pluginCalls } from '../../../src/runtime/rpc/handlers/plugins.ts';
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
  tools: Map<string, ToolDef>;
  state: { trust: boolean; paused: string[]; noBin: boolean };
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

export function world(t: TestContext, options: { trust?: boolean; files?: Record<string, string>; deps?: Partial<PluginRunnerDeps> } = {}): World {
  const table = s1Table();
  pluginCalls(table);
  const fixture = rpcFixture({ table });
  const { data, logs } = fixture.paths;
  const ends: Array<() => Promise<void>> = [];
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
    const state = { trust: options.trust ?? true, paused: [] as string[], noBin: false };
    const kv = new KvRepo(fixture.services.db);
    const root = new RootWatcher({ root: data, clock: fixture.clock, debounceMs: 40, maxWaitMs: 200 });
    const supervisor = new Supervisor();
    const plugins = new Plugins({
      dataDir: data, root, bus: fixture.bus, paused: () => state.paused, webHeld: () => !state.trust,
      trash: () => async (folder) => {
        if (state.noBin) throw new Error('The Recycle Bin is full.');
        renameSync(folder, path.join(data, `bin-${Date.now()}`)); // fails on Windows while a process works in it
      },
    });
    root.start();
    plugins.start();
    const runner = new PluginRunner({
      dataDir: data, logDir: path.join(logs, 'plugins'), bus: fixture.bus, kv, now: () => Date.now(), supervisor,
      attach: fixture.server.attach.bind(fixture.server), own: () => new OwnEvents(() => fixture.services), trusts: () => state.trust, paused: () => state.paused,
      title: (id) => plugins.title(id), changed: () => plugins.changed(), ...options.deps,
    });
    const tools = new Map<string, ToolDef>();
    plugins.follow(runner, new PluginTools(runner, { register: (tool) => { tools.set(tool.name, tool); }, unregister: (name) => { tools.delete(name); } }));
    Object.assign(fixture.services, { plugins, pluginCode: runner });
    void runner.start();
    let quitting: Promise<void> | undefined;
    const quit = (): Promise<void> => (quitting ??= (async () => { await runner.stop(); plugins.stop(); root.stop(); })());
    ends.push(quit);
    return {
      runner, plugins, tools, state, kv, fixture, write, quit, next: open,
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
