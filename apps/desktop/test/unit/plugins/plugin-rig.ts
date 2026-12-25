// A runtime with the whole method table, the real chat, task and calendar services, and three callers: the person's window and
// two plugins' code. In Trust AI mode, where every switch is open.
// Owns: that setup and `refused`. Never: a test.
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createCalendar, stopCalendar } from '../../../src/runtime/compose/calendar.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { createSecurity } from '../../../src/runtime/security/service.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { SettingsPatch } from '../../../src/shared/model/system.ts';
import { agent } from '../chat/harness.ts';
import { TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

export const WINDOW: ClientScope = { kind: 'owner', desktop: true, person: true };
export const plugin = (id: string): Extract<ClientScope, { kind: 'owner' }> => ({ kind: 'owner', guest: true, plugin: id });
export const HOUR = 3_600_000;
export const LINE = 'The person wrote this line';

/** A chat with a line of the person, their to-do and an agent's task. `title`: what the plugin "weather" calls itself. `db`: one that is there already; its caller closes it. */
export function rig(t: TestContext, title = 'Weather', db?: Db) {
  const f = rpcFixture({ table: createHandlerTable(), ...(db ? { db } : {}) });
  t.after(f.cleanup);
  f.services.settings.update({ security: securityDefaults('trust') } as SettingsPatch);
  const known = [{ id: 'weather', title }, { id: 'garden', title: 'Garden' }];
  Object.assign(f.services, {
    security: createSecurity(() => f.services), host: { app: { dataDir: f.paths.data } },
    plugins: { list: async () => known, get: async (id: string) => known.find((one) => one.id === id) ?? assert.fail(`no plugin ${id}`) },
  });
  createCalendar(f.services);
  t.after(() => stopCalendar(f.services));
  f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ title: 'Garden', agentIds: ['ag_ava'], createdBy: 'human' });
  const line = f.chats.send({ conversationId: chat.id, body: LINE, authorId: 'human', authorKind: 'human' });
  const todo = f.tasks.create({ title: 'Buy soil', assigneeKind: 'human', assigneeId: 'human', createdBy: 'ag_ava' });
  const work = f.tasks.create({ title: 'Draw the plan', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human' });
  return { ...f, chat, line, todo, work, weather: new TestClient(f.server, plugin('weather')), garden: new TestClient(f.server, plugin('garden')), window: new TestClient(f.server, WINDOW) };
}

/** An error of `code` whose sentence fits `words`. */
export const refused = (code: string, words?: RegExp) => (error: { code?: string; message?: string }): boolean => {
  assert.equal(error.code, code, error.message);
  if (words) assert.match(error.message ?? '', words);
  return true;
};
