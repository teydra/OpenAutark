// An agent of this PC and the person who talks to it in the window of a company there, for devices.add_mine (person/join-tool.ts).

import type { TestContext } from 'node:test';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Conversation } from '../../../src/shared/model/chat.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';
import { agent } from '../chat/harness.ts';
import { rpcFixture, TestClient } from '../rpc/s1-helpers.ts';
import { open, root, WINDOW, type Company, type Open } from './app.ts';
import { press, type Home } from './homes.ts';
import { digitsOf, firstHome, newcomer, numberOf, rings } from './joining-homes.ts';
import type { Server } from './meeting-server.ts';

export const IDA = 'ag_ida00001';
export const NAME = 'devices.add_mine';
export const text = (result: ToolOutput): string => JSON.stringify(result);
export const says = (result: ToolOutput) => JSON.parse((result as { content: { text: string }[] }).content[0]!.text) as { ok?: boolean; note?: string; device?: string; asking?: number; kind?: string; declined?: number };
/** A company on this device whose person talks with the agent Ida in its window. */
export async function talking(t: TestContext, one: Home, how: Open = {}) {
  const app = open(t, root(t), { ...how, service: one.service });
  const f = rpcFixture();
  t.after(() => f.cleanup());
  f.org.add(agent(IDA, 'Ida'));
  Object.assign(f.services, { myId: one.service });
  Object.assign(app.s, { chats: f.services.chats, settings: f.services.settings });
  const from = (scope: ClientScope) => new TestClient(f.server, scope);
  const window = from(WINDOW);
  const { id } = await window.call<Conversation>('chats.create', { agentIds: [IDA] });
  return {
    app, f, chat: id, from,
    says: (body: string) => window.call('messages.send', { conversationId: id, body }),
    add: (args: Record<string, unknown> = {}, by: Parameters<Company['tool']>[1] = {}) => app.tool(args, { ...by, name: NAME }),
  };
}

/** The office PC with its laptop, and a phone that asks and shows its digits. */
export async function asked(t: TestContext, at: Server, how: Open = {}) {
  const [office, phone] = [await firstHome(t, 'Office', at), await newcomer(t, 'Phone', at)];
  const talk = await talking(t, office, how);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  return { office, phone, digits, ...talk };
}
export const wrong = (digits: string) => (digits === '47' ? '48' : '47');
