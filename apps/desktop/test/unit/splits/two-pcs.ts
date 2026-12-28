// Piece D. Two PCs of one person with the real chain on each (stay-mail-rig.ts `real`): chats, tasks, wakes, dispatcher, turns
// and the split service, joined by the real sync of the rows (devices/sync), the real hand-over of the wakes and the real move
// (agents/move.ts). Each PC counts the lines of a chat by itself, so the same line has another number (seq) on each.
// Owns: this rig (stay-two-pcs*.test.ts). Never: assertions; a real channel, engine or timer.

import type { TestContext } from 'node:test';
import { HANDOVER_METHOD, startMoves } from '../../../src/runtime/agents/move.ts';
import type { DeviceService } from '../../../src/runtime/contracts.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { numberKinds } from '../../../src/runtime/devices/sync/kinds/numbers.ts';
import { rowKinds } from '../../../src/runtime/devices/sync/kinds/rows.ts';
import { LISTS_METHOD, receiveLists } from '../../../src/runtime/devices/sync/lists.ts';
import { CHANGED_METHOD, DeviceSync, PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { WAKES_METHOD, WakeHandOver } from '../../../src/runtime/devices/sync/wakes.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { stayOf } from '../../../src/runtime/splits/stays.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { agent } from '../chat/harness.ts';
import { FakeNumbers, OWNER, record } from '../devices/sync-net.ts';
import { ManualClock } from '../fakes.ts';
import type { Brain, World } from '../integration/world.ts';
import { mail, TITLE, TOM, type Given, type MailWorld } from './stay-mail-rig.ts';

export const done: Brain = async () => ({ text: 'Done.' });

type Handler = (params: unknown, from: string, signal?: AbortSignal) => Promise<unknown>;

export interface TwoPc {
  id: string;
  w: MailWorld;
  core: DeviceSync;
  numbers: FakeNumbers;
  handlers: Map<string, Handler>;
  off(): void;
}

/** A turn that got a line, and on which PC. */
export type Heard = Given & { pc: string };

export interface Two {
  a: TwoPc;
  b: TwoPc;
  /** The link between the two: down, no call goes through. */
  net: { up: boolean };
  /** What a hand-over answer holds on its way (a PC on another release sends or takes less). */
  wire: { change?: (answer: Record<string, unknown>) => Record<string, unknown>; calls: string[]; answers: Array<Record<string, unknown>> };
  link(up: boolean): Promise<void>;
  /** A turn hangs on purpose (a brain that answers `hang`): settle does not wait for it. */
  hangs: boolean;
  /** The agent moves to this PC; `first`: the PC whose row changes first (the one it leaves when left out). */
  move(to: TwoPc, first?: TwoPc): void;
  settle(): Promise<void>;
  /** Every turn on both PCs that got a line with these words. One entry = one answer. */
  got(words: string): Heard[];
  /** The same, short: 'a part input'. */
  heard(words: string): string[];
  /** The brain of both PCs. */
  think(brain: Brain): void;
  /** Forgets the turns so far. */
  clear(): void;
}

const other = (two: Pick<Two, 'a' | 'b'>, pc: TwoPc) => (pc === two.a ? two.b : two.a);

/** `up: false`: the two have not met yet, so what is there at the first link counts as the history of a PC that joins. */
export function twoPcs(t: TestContext, brain: Brain = done, up = true): Two {
  const clock = new ManualClock(Date.UTC(2026, 9, 20, 9, 0, 0));
  const net = { up };
  const wire: Two['wire'] = { calls: [], answers: [] };
  let inflight = 0;
  const pcs = new Map<string, TwoPc>();
  const copy = (value: unknown) => JSON.parse(JSON.stringify(value ?? null)) as unknown;

  const pc = (id: string, n: number): TwoPc => {
    const db = new Db(':memory:');
    migrate(db);
    const w = mail(brain, { last: { db, clock } as World, agents: [agent(TOM, 'Tom', { deviceId: 'dev_a' })], real: true, live: false });
    const repo = new DevicesRepo(db);
    repo.upsert(record(id, { self: true, lastSeenAt: clock.now() }));
    const numbers = new FakeNumbers(w.bus, { user: 1, device: n });
    numbers.know({ list: 'users', entry: OWNER });
    w.services.numbers = numbers;
    const handlers = new Map<string, Handler>();
    w.services.devices = {
      self: () => repo.self()!, list: () => repo.list(),
      online: (peer: string) => net.up && pcs.has(peer),
      call: async (peer: string, method: string, params: unknown) => {
        if (!net.up || !pcs.has(peer)) throw new WorkforceError('unavailable', 'offline');
        const handler = pcs.get(peer)!.handlers.get(method);
        if (!handler) throw new WorkforceError('not_found', `Unknown peer method ${method}.`);
        wire.calls.push(`${id}>${peer} ${method}`);
        inflight++;
        try {
          let answer = copy(await handler(copy(params), id));
          if (!net.up) throw new WorkforceError('unavailable', 'offline');
          if (method === HANDOVER_METHOD) {
            answer = wire.change?.(answer as Record<string, unknown>) ?? answer;
            wire.answers.push(answer as Record<string, unknown>);
          }
          return answer;
        } finally { inflight--; }
      },
    } as unknown as DeviceService;
    const core = new DeviceSync(w.services, numbers, [...numberKinds(w.services, numbers), ...rowKinds(w.services)], { pokeMs: 0 });
    const wakes = new WakeHandOver(w.services, core);
    handlers.set(PULL_METHOD, async (params, from) => core.serve(params, from));
    handlers.set(CHANGED_METHOD, async (params, from) => core.notices.changed(params, from));
    handlers.set(LISTS_METHOD, async (params, from) => receiveLists(core, params, from));
    handlers.set(WAKES_METHOD, async (params, from) => wakes.receive(params, from));
    const offs = [core.attach(), wakes.attach(), core.onPulled((peer) => { wakes.resume(peer); })];
    const made: TwoPc = { id, w, core, numbers, handlers, off: () => { for (const off of offs) off(); core.stop(); } };
    pcs.set(id, made);
    return made;
  };

  const a = pc('dev_a', 1);
  const b = pc('dev_b', 2);
  const entry = (id: string, n: number): DeviceEntry => ({ n, user: 1, kind: 'pc', name: id, key: `key_${id}`, commOnly: false, addedAt: clock.now() });
  for (const one of [a, b]) {
    one.numbers.know({ list: 'devices', entry: entry('dev_a', 1) });
    one.numbers.know({ list: 'devices', entry: entry('dev_b', 2) });
  }
  new DevicesRepo(a.w.db).upsert(record('dev_b', { pairedAt: clock.now() }));
  new DevicesRepo(b.w.db).upsert(record('dev_a', { joinedAs: 'ceo', pairedAt: clock.now() }));
  const moves = [a, b].map((one) => startMoves(one.w.services, { sync: one.core, mesh: { register: (method, handler) => { one.handlers.set(method, handler as unknown as Handler); } } }));
  for (const one of [a, b]) { one.w.start(); one.w.look(); }
  t.after(() => { for (const off of moves) off(); for (const one of [a, b]) { one.off(); one.w.crash(); } });

  let met = up;
  const online = () => { a.core.online('dev_b'); b.core.online('dev_a'); };
  // Both note when they were linked, by their own clock (devices/mesh.ts add).
  const meet = () => { met = true; for (const one of [a, b]) one.w.db.run('UPDATE devices SET paired_at = ? WHERE self = 0', [clock.now()]); };
  online();

  const two: Two = {
    a, b, net, wire, hangs: false,
    async link(up) {
      net.up = up;
      if (up && !met) meet();
      if (up) online(); else { a.core.offline('dev_b'); b.core.offline('dev_a'); }
      await two.settle();
    },
    move(to, first = other(two, to)) {
      for (const one of [first, other(two, first)]) {
        const moved = agent(TOM, 'Tom', { deviceId: to.id });
        (one.w.org as { add(a: typeof moved): unknown }).add(moved);
        one.w.bus.emit('agent.upserted', moved);
      }
    },
    async settle() {
      const busy = (one: TwoPc) => one.core.busy || (!two.hangs && one.w.dispatcher.activity().length > 0);
      for (let i = 0, quiet = 0; i < 600 && quiet < 8; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        quiet = inflight === 0 && !busy(a) && !busy(b) ? quiet + 1 : 0;
      }
    },
    got: (words) => [a, b].flatMap((one) => one.w.got(words).map((given) => ({ ...given, pc: one.id.slice(4) }))),
    heard: (words) => two.got(words).map(({ pc: where, lane, how }) => `${where} ${lane} ${how}`),
    think(next) { for (const one of [a, b]) one.w.state.brain = next; },
    clear() { for (const one of [a, b]) one.w.turns.length = 0; },
  };
  return two;
}

/** The agent's read mark in this chat on this PC. */
export const readMark = (w: MailWorld, chat: string) => w.chats.members(chat).find((one) => one.memberId === TOM)!.readSeq;

/** The person asks on this PC, the main part splits a part that stays with the chat, and the first turns of both are over. */
export async function begun(two: Two, on: TwoPc, chat: string, taskId?: string): Promise<string> {
  let part = '';
  two.think(async (turn) => {
    if (turn.reason === 'split' || part) return { text: 'Done.' };
    const { splits } = turn.services;
    const group = splits!.create(
      { agentId: TOM, runId: turn.runId, conversationId: chat, ...(taskId ? { taskId } : {}), thread: MAIN_THREAD, modeKey: 'general', cwd: 'workspace' },
      { goal: 'Reports for ten days', parts: [{ title: TITLE, brief: 'Write the report each day and answer here.' }] });
    part = group.splits[0]!.id;
    splits!.stayWith!(part, { conversationId: chat, ...(taskId ? { taskId } : {}), read: readMark(on.w, chat) });
    return { text: 'A part of me stays here.' };
  });
  on.w.says(chat, 'Ten days of reports, please.');
  await two.settle();
  if (!part || stayOf(on.w.db, part)?.rests !== true) throw new Error('the part does not stay');
  two.think(done);
  two.clear();
  return part;
}
