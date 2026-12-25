// Puts the plugins together with the rest of Autark: the folders and their pages early (compose/services.ts), their own code
// once the open interface is there to answer it (compose/network.ts), and whatever uses what the code offers.
// Owns: this wiring and its order. Never: how a plugin is read, run or judged.

import path from 'node:path';
import { withoutPlugin } from '../../shared/model/plugins.ts';
import type { RuntimeServices } from '../contracts.ts';
import '../contracts/plugins.ts';
import { OwnEvents } from '../rpc/own-events.ts';
import type { RpcServer } from '../rpc/server.ts';
import { modeOf } from '../security/policy.ts';
import { KvRepo } from '../store/kv.ts';
import type { Supervisor } from '../system/supervisor.ts';
import { PluginRunner } from './code.ts';
import { pluginProgram } from './host/process.ts';
import { followPluginProviders } from './provider-login.ts';
import { Plugins } from './service.ts';
import { PluginTools } from './tools.ts';

/** <data>/plugins: one folder each, read where it lies. Stop step 'plugins'. */
export function createPlugins(s: RuntimeServices): Plugins {
  const plugins = new Plugins({
    dataDir: s.paths.data, root: s.rootWatcher, bus: s.bus, log: s.log, paused: () => s.settings.get().plugins?.paused ?? [],
    webHeld: () => modeOf(s.security) !== 'trust', trash: () => s.host.trash?.bind(s.host),
    forgetChoice: (id) => {
      const patch = withoutPlugin(s.settings.get().plugins, id);
      if (patch) s.settings.update({ plugins: patch });
    },
  });
  plugins.start();
  return plugins;
}

/** Their own code. stop() is the step 'plugin code': it waits until every process of theirs is gone. */
export function startPluginCode(s: RuntimeServices, by: { supervisor: Supervisor; rpc: Pick<RpcServer, 'attach'> }): { stop(): Promise<void> } | undefined {
  const { plugins } = s;
  if (!plugins) return undefined;
  const code = new PluginRunner({
    dataDir: s.paths.data, logDir: path.join(s.paths.logs, 'plugins'), bus: s.bus, kv: new KvRepo(s.db), now: () => s.clock.now(), log: s.log,
    supervisor: by.supervisor, attach: by.rpc.attach.bind(by.rpc), own: () => new OwnEvents(() => s),
    trusts: () => modeOf(s.security) === 'trust', paused: () => s.settings.get().plugins?.paused ?? [],
    title: (id) => plugins.title(id), changed: () => plugins.changed(),
  });
  if (pluginProgram() !== undefined) s.pluginCode = code;
  const tools = new PluginTools(code, s.tools, (message, details) => s.log.warn(message, details));
  plugins.follow(code, tools);
  const endLogins = followPluginProviders(s, code);
  void code.start().catch((error: unknown) => s.log.warn('the plugins\' code could not be started', { error: String(error) }));
  return { stop: () => { endLogins(); return code.stop(); } };
}
