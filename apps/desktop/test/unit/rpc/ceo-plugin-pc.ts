// The PC of one CEO of a company that has two (ceo-pc.ts) with the plugin "weather" on it: the plugin's session, what
// autark.on brings it, and Otto at work in both CEOs' chats. Used by the ceo-plugins-*door tests.
// Owns: fixtures only. Never imported by src/.

import type { TestContext } from 'node:test';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import { PluginEars } from '../../../src/runtime/plugins/host/events.ts';
import { OwnEvents } from '../../../src/runtime/rpc/own-events.ts';
import { createSecurity } from '../../../src/runtime/security/service.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { SettingsPatch } from '../../../src/shared/model/system.ts';
import { type At, MARA, OTTO, pc } from './ceo-pc.ts';
import { TestClient } from './s1-helpers.ts';

export const SCOPE: ClientScope = { kind: 'owner', guest: true, plugin: 'weather' };

/** The PC of that CEO with the plugin "weather" on it, and the plugin's session. */
export function withPlugin(t: TestContext, user: 1 | 2, users?: UserEntry[]) {
  const at = pc(t, user, users);
  at.services.settings.update({ security: securityDefaults('trust') } as SettingsPatch);
  const weather = { id: 'weather', title: 'Weather' };
  Object.assign(at.services, {
    security: createSecurity(() => at.services), host: { app: { dataDir: at.paths.data } },
    plugins: { list: async () => [weather], get: async () => weather },
  });
  return { ...at, weather: new TestClient(at.server, SCOPE) };
}

/** What autark.on brings the plugin, by the event's name. */
export function ears(t: TestContext, at: At, names: string[]) {
  const got: Array<{ event: string; data: unknown }> = [];
  const own = new PluginEars(at.bus, SCOPE, (event, data) => { got.push({ event, data }); }, undefined, new OwnEvents(() => at.services));
  own.hear(names);
  t.after(() => own.close());
  return <T>(name: string): T[] => got.filter((one) => one.event === name).map((one) => one.data as T);
}

/** Otto works in both chats, and Mara in none. */
export function work(at: At): AgentActivity[] {
  const run = (runId: string, agentId: string, conversationId?: string): AgentActivity =>
    ({ agentId, runId, note: `step of ${runId}`, startedAt: 5, ...(conversationId ? { conversationId, chats: [conversationId] } : {}) }) as AgentActivity;
  return [run('run_mine', OTTO, at.mine.id), run('run_theirs', OTTO, at.theirs.id), run('run_free', MARA)];
}
/** The chat and the step of the turn in the other CEO's chat, where `told` holds them. */
export const tells = (at: At, told: unknown) => [at.theirs.id, 'step of run_theirs'].filter((word) => JSON.stringify(told).includes(word));
export const startRuns = (at: At) => {
  for (const [id, conversationId] of [['run_mine', at.mine.id], ['run_theirs', at.theirs.id]] as const) {
    at.services.runs.start({ id, agentId: OTTO, trigger: 'message', conversationId });
  }
};
