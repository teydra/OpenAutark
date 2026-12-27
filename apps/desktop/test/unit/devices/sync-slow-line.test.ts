// The sync over a slow line (devices/rpc-peer.ts, 24.12.2026): past its daily budget the meeting server lets a device's bytes
// through at 16,000 a second or fewer instead of cutting it. A page of the change list is up to 1 MB and one line can be
// larger: it was given up after 120 s, thrown away and asked for again without end.
// Here two real syncs (sync-net.ts) talk through the real calls, the real encrypted channel and the real tunnel framing; only
// the meeting server between them is a line that carries so many bytes a second each way, one frame after the other. The PC
// that asks is the one that was dialed, so its tunnel is the held one (rendezvous/service.ts).
// Owns: these assertions on fake time. Never: a real meeting server (its budget: apps/rendezvous).

import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { acceptSecure, connectSecure, type SocketLike } from '../../../src/runtime/devices/channel.ts';
import { fingerprintOf, generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { HeldSocket } from '../../../src/runtime/devices/rendezvous/held-socket.ts';
import { RpcPeer } from '../../../src/runtime/devices/rpc-peer.ts';
import { POSITION_NS, PULL_METHOD, type Page } from '../../../src/runtime/devices/sync/pull.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { fromSender, newBox, toBox, Tunnel, TUNNEL_INFO } from '../../../src/shared/link/index.ts';
import { link, makePc, Net, type Pc } from './sync-net.ts';

const STEP = 250;
const MINUTE = 60_000;

/** One way of the line: frames arrive whole, one after the other, `rate` bytes a second (0: at once). */
class Way {
  rate = 0;
  bytes = 0;
  private free = 0;
  private readonly under: Array<{ at: number; frame: Uint8Array }> = [];
  private readonly to: (frame: Uint8Array) => void;
  constructor(to: (frame: Uint8Array) => void) { this.to = to; }
  send(frame: Uint8Array): void {
    this.free = Math.max(this.free, Date.now()) + (this.rate ? (frame.length / this.rate) * 1000 : 0);
    this.under.push({ at: this.free, frame });
  }
  /** Hands over what has arrived by now; whether that was anything. */
  arrive(): boolean {
    let some = false;
    while (this.under.length && this.under[0].at <= Date.now()) {
      const { frame } = this.under.shift()!;
      this.bytes += frame.length;
      some = true;
      this.to(frame);
    }
    return some;
  }
}

const signer = (deviceId: string) => {
  const keys = generateEd25519();
  return { deviceId, publicKey: rawPublic(keys.publicKey), sign: (data: Uint8Array) => signEd25519(keys.privateKey, data) };
};

/** Encrypting is real work on other threads: waits, in real time, until it is done (`ms` without a frame). */
async function rest(ms: number): Promise<void> {
  for (const end = performance.now() + ms; performance.now() < end;) await new Promise<void>((resolve) => setImmediate(resolve));
}

/** `asks` and `has` with a real link between them through a meeting server; `has` dials. */
async function slowPair(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 24) });
  const net = new Net();
  const has = makePc(net, 'dev_a');
  const asks = makePc(net, 'dev_b');
  t.after(() => { has.detach(); asks.detach(); });

  const owner = await newBox();
  const { e, cipher } = await toBox(owner.pub, TUNNEL_INFO);
  const ways = { toAsker: new Way((frame) => there.receive(frame)), toOther: new Way((frame) => here.receive(frame)) };
  const here: Tunnel = new Tunnel(7, 'fp_dev_b', { send: (frame) => ways.toAsker.send(frame), close: () => undefined }, cipher);
  const there: Tunnel = new Tunnel(7, 'fp_dev_a', { send: (frame) => ways.toOther.send(frame), close: () => undefined }, (await fromSender(owner, e, TUNNEL_INFO))!);
  const held = new HeldSocket(there as SocketLike);
  let first = true;
  there.onMessage((data, isText) => { if (first) { first = false; held.start(data, isText); } });

  const run = async (ms: number, done: () => boolean): Promise<void> => {
    for (const end = Date.now() + ms; Date.now() < end && !done();) {
      t.mock.timers.tick(STEP);
      const some = [ways.toAsker.arrive(), ways.toOther.arrive()].some(Boolean);
      await rest(some ? 8 : 0.2);
    }
  };

  const [client, server] = [signer(has.id), signer(asks.id)];
  const accepted = acceptSecure(held, server, () => client.deviceId);
  const dialed = connectSecure(here as SocketLike, client, fingerprintOf(server.publicKey));
  let open = false;
  void Promise.all([accepted, dialed]).then(() => { open = true; });
  await run(MINUTE, () => open);
  /** What `asks` was given, page by page, and how often it asked. */
  const pulled = { asked: 0, pages: [] as Page[] };
  const join = (pc: Pc, channel: Awaited<typeof accepted>) => {
    const peer = new RpcPeer(channel, (method) => pc.handlers.get(method));
    Object.assign(pc.h.services.devices, {
      call: async (_to: string, method: string, params: unknown, signal?: AbortSignal, timeoutMs?: number) => {
        const count = pc === asks && method === PULL_METHOD;
        if (count) pulled.asked++;
        const answer = await peer.call(method, params, { signal, timeoutMs });
        if (count) pulled.pages.push(answer as Page);
        return answer;
      },
    });
  };
  join(asks, await accepted);
  join(has, await dialed);
  link(has, asks);
  const position = () => new KvRepo(asks.h.db).get<{ after: number }>(POSITION_NS, has.id)?.after;
  const level = () => position() === has.sync.core.feed.latest() && !asks.sync.core.busy && !has.sync.core.busy;
  await run(5 * MINUTE, level);
  assert.ok(level(), 'the two are level before the line gets slow');
  return { has, asks, ways, pulled, run, position, level };
}

/** Writes `sizes` lines into a chat of `pc`, each so many characters; returns their ids in order. */
function write(pc: Pc, chat: string, sizes: number[]): string[] {
  return sizes.map((size, index) => {
    const id = `msg_slow${String(index).padStart(4, '0')}`;
    pc.h.db.run("INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, state, created_at) VALUES (?, ?, ?, 'human', 'human', 'text', ?, 'final', ?)",
      [id, chat, 1000 + index, `${index}:`.padEnd(size, 'x'), pc.h.clock.now()]);
    return id;
  });
}

const LINES = [...Array.from({ length: 14 }, () => 100_000), 2_000_000, 500, 500]; // two pages of over 1 MB, one line of 2 MB in the second

for (const { rate, within } of [{ rate: 16_000, within: 5 }, { rate: 4_000, within: 18 }]) {
  test(`at ${rate} bytes a second pages over 1 MB and a line of 2 MB arrive once, in order, and the position is right`, async (t) => {
    const { has, asks, ways, pulled, run, position, level } = await slowPair(t);
    const chat = has.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Launch' }).id;
    await run(5 * MINUTE, () => level() && Boolean(asks.h.chats.get(chat)));
    ways.toAsker.rate = ways.toOther.rate = rate;
    ways.toAsker.bytes = 0;
    pulled.asked = 0;
    pulled.pages = [];

    const from = Date.now();
    const ids = write(has, chat, LINES);
    has.sync.core.poke(); // "ask me"
    await run(90 * MINUTE, level); // with the closing question: nothing more?
    const came = pulled.pages.flatMap((page) => page.rows).filter((row) => row.k === 'messages').map((row) => row.id);
    const minutes = (Date.now() - from) / MINUTE;
    t.diagnostic(`${rate} bytes/s: ${came.length} of ${ids.length} lines after ${minutes.toFixed(1)} min, asked ${pulled.asked} times, ${pulled.pages.length} answers, ${(ways.toAsker.bytes / 1e6).toFixed(2)} MB came over the line`);

    assert.deepEqual(came, ids, 'every line once, in order');
    assert.deepEqual(ids.map((id) => asks.h.db.get<{ n: number }>('SELECT length(body) AS n FROM messages WHERE id = ?', [id])?.n), LINES, 'whole');
    assert.equal(position(), has.sync.core.feed.latest(), 'the position is at the end of the list');
    assert.equal(pulled.asked, pulled.pages.length, 'every question got its answer');
    const written = LINES.reduce((sum, size) => sum + size, 0);
    assert.ok(ways.toAsker.bytes < written * 1.05, `nothing came twice: ${ways.toAsker.bytes} bytes for ${written}`);
    assert.ok(minutes <= within, `within ${within} min`);
  });
}
