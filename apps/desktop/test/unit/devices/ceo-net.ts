// A company with two CEOs on the fake mesh (sync-net.ts): both are `human` on their own PCs, and one agent, Otto, runs on
// `dev_host`. Used by ceo-directs.test.ts and ceo-phones.test.ts.
// Owns: fixtures only. Never imported by src/.

import type { TestContext } from 'node:test';
import { findDirect, findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import { agent } from '../chat/harness.ts';
import { makePc, Net, type Pc, settle } from './sync-net.ts';

export const LENA = 'per_lena000001';
export const BEN = 'per_ben0000001'; // an employee
export const AGENT = 'ag_office';
export const PAIR: ConversationSettings = { direct: true, directPair: [AGENT, 'human'] };

export function company(t: TestContext, twoCEOs = true) {
  const net = new Net();
  if (twoCEOs) net.users.set(2, { n: 2, kind: 'human', name: 'Lena', role: 'ceo', ref: LENA, status: 'active' });
  t.after(async () => {
    await settle();
    for (const pc of net.pcs.values()) {
      pc.detach();
      pc.h.db.close();
    }
  });
  /** A PC of user 1 (the first CEO) or 2 (Lena); the agent runs on `dev_host`. */
  const make = (id: string, user: number) => {
    const pc = makePc(net, id, { user });
    const { db, clock, org } = pc.h;
    if (twoCEOs) {
      db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at)
              VALUES (?, 'Lena', 'active', '{"spaces":"all","role":"ceo"}', 0, 0)`, [LENA]);
    }
    const row = agent(AGENT, 'Otto', { deviceId: 'dev_host', createdAt: clock.now() - 20_000 });
    new AgentRepo(db).save(row);
    org.add(row);
    return pc;
  };
  return { net, make };
}

/** Ben works in the company: every PC made so far knows him, `pc` has him among its people. Returns his user number. */
export function employee(net: Net, pc: Pc): number {
  pc.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Ben', 'active', 0, 0)`, [BEN]);
  return net.member(BEN, 'Ben').n;
}

export const settled = async () => { for (let i = 0; i < 4; i++) await settle(); };
export const open = (pc: Pc) => findOrCreateDirect(pc.h.services, 'human', AGENT);
export const find = (pc: Pc) => findDirect(pc.h.services, 'human', AGENT);
export const ownOf = (pc: Pc, id: string) => pc.h.chats.get(id)?.settings.ownOf;
export const lines = (pc: Pc, id: string) => pc.h.chats.messages(id).filter((m) => m.kind === 'text').map((m) => [m.authorId, m.body]);
export function say(pc: Pc, conversationId: string, body: string, by = 'human'): void {
  pc.h.clock.advance(1000);
  pc.h.chats.send({ conversationId, authorId: by, authorKind: by === 'human' ? 'human' : 'agent', body });
}
