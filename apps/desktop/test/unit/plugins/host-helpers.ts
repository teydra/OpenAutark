// What the tests of a plugin's own process share: a folder with the plugin's files (its path has a space in it), a real
// supervisor, a real RpcServer, and the end of every process a test started, also when it failed.
// Owns: fixtures only. Never imported by src/.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { PluginProcess, type PluginProcessDeps, type PluginRunState, type PluginTimes } from '../../../src/runtime/plugins/host/process.ts';
import { register as pluginCalls } from '../../../src/runtime/rpc/handlers/plugins.ts';
import { OwnEvents } from '../../../src/runtime/rpc/own-events.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import { rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

export interface Running {
  plugin: PluginProcess;
  states: PluginRunState[];
  scopes: ClientScope[];
  fixture: ReturnType<typeof rpcFixture>;
  /** The plugin's log as it is in the file now. */
  printed(): Promise<string>;
  dir: string;
  /** A new process over the same folder, as Autark's next start makes one: a stopped one stays stopped. */
  again(): PluginProcess;
}

/** One plugin with these files; nothing runs before start() or ask(). */
export function plugin(t: TestContext, files: Record<string, string>, times: Partial<PluginTimes> = {}, id = 'my dice', more: Partial<PluginProcessDeps> = {}): Running {
  const table = s1Table();
  pluginCalls(table);
  const fixture = rpcFixture({ table });
  Object.assign(fixture.services, { plugins: { get: async (name: string) => ({ id: name }) } });
  const dir = path.join(fixture.paths.data, 'plugins', id);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  const states: PluginRunState[] = [];
  const scopes: ClientScope[] = [];
  const made: PluginProcess[] = [];
  const make = (): PluginProcess => made[made.push(new PluginProcess({ id, dir, data: path.join(fixture.paths.data, 'plugin-data', id), file: 'plugin.js' in files ? 'plugin.js' : 'plugin.ts' }, {
    supervisor: new Supervisor(),
    attach: (connection, scope) => { scopes.push(scope); return fixture.server.attach(connection, scope); },
    bus: fixture.bus,
    own: () => new OwnEvents(() => fixture.services),
    logDir: path.join(fixture.paths.logs, 'plugins'),
    onChange: (state) => states.push(state),
    times,
    ...more,
    ...(process.env.PLUGIN_HOST_FILE ? { program: process.env.PLUGIN_HOST_FILE } : {}), // to try the built app/plugin-host.mjs
  })) - 1];
  const one = make();
  t.after(async () => {
    await Promise.all(made.map((each) => each.stop()));
    try { fixture.cleanup(); } catch { /* a folder Windows still holds must not keep the next plugin of this test from its end */ }
  });
  return { plugin: one, states, scopes, fixture, dir, again: make, printed: async () => { await one.log.flush(); return readFileSync(one.log.file, 'utf8'); } };
}

export function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** Waits until it is so; this PC may be slow, so the limit is wide. */
export async function until(what: string, so: () => boolean | Promise<boolean>, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!await so()) {
    if (Date.now() > end) throw new Error(`Not within ${ms / 1000} s: ${what}`);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
}
