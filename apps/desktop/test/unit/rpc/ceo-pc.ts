// The PC of one CEO of a company that has two, over the real RPC server: a chat of each with the agent Otto, both holding a
// line of their CEO and an answer, a window and a phone. Used by the ceo-*-door tests.
// Owns: fixtures only. Never imported by src/.

import type { TestContext } from 'node:test';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { agent } from '../chat/harness.ts';
import { FakeNumbers, OWNER as FIRST } from '../devices/sync-net.ts';
import { OWNER, PHONE, rpcFixture, TestClient } from './s1-helpers.ts';

export { FIRST };
export const LENA = 'per_lena000001';
export const SECOND: UserEntry = { n: 2, kind: 'human', name: 'Lena', role: 'ceo', ref: LENA, status: 'active' };
export const [OTTO, MARA] = ['ag_office', 'ag_mara'];

/** The PC of the first CEO (1) or of Lena (2), with both CEOs' chats with Otto on it. */
export function pc(t: TestContext, user: 1 | 2, users: UserEntry[] = [FIRST, SECOND]) {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  f.org.add(agent(OTTO, 'Otto'));
  f.org.add(agent(MARA, 'Mara'));
  const marked = users.some((user) => user.ref === LENA); // a company that never had a second CEO writes no mark
  const own = (ownOf: string, word: string) => {
    const settings: ConversationSettings = { direct: true, directPair: [OTTO, 'human'], ...(marked ? { ownOf } : {}) };
    const { id } = f.chats.create({ agentIds: [OTTO], createdBy: 'human', settings });
    const line = f.chats.send({ conversationId: id, authorId: 'human', authorKind: 'human', body: `question ${word}` });
    f.clock.advance(1000);
    const answer = f.chats.send({ conversationId: id, authorId: OTTO, authorKind: 'agent', body: `answer ${word}` });
    f.clock.advance(1000);
    return { id, line, answer };
  };
  const [first, second] = [own('human', 'walrus'), own(LENA, 'zebra')];
  // Only now does this PC know its CEOs: a chat made here would name its own one, and the other's comes by sync.
  const numbers = new FakeNumbers(f.bus, { user, device: user });
  for (const entry of users) numbers.know({ list: 'users', entry });
  for (const n of [1, 2]) numbers.know({ list: 'devices', entry: { n, user: n, kind: 'pc', name: `PC ${n}`, key: `key_${n}`, commOnly: false, addedAt: 0 } });
  f.services.numbers = numbers;
  const [mine, theirs] = user === 1 ? [first, second] : [second, first];
  return { ...f, mine, theirs, window: new TestClient(f.server, OWNER), phone: new TestClient(f.server, PHONE) };
}

export type At = ReturnType<typeof pc>;

export const listed = async (client: TestClient) => (await client.call<{ id: string }[]>('chats.list', { includeHidden: true })).map((chat) => chat.id);
export const code = async (client: TestClient, method: string, params: unknown) => (await client.request(method, params)).error?.code;
