// Two PCs whose networks block each other, joined by the real TURN server of a third: over UDP, and over TCP alone.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Pass } from '../../../src/shared/link/find/messages.ts';
import { listen } from '../../../src/runtime/calls/relay/sockets.ts';
import { Relay } from '../../../src/runtime/calls/relay/turn.ts';
import { PcRtc } from '../../../src/runtime/devices/rendezvous/pc-rtc.ts';
import { silentLog } from '../../unit/devices/fakes.ts';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const clean of cleanups.splice(0)) await clean(); });

async function office() {
  const relay = new Relay();
  const door = await listen(relay, { addresses: ['127.0.0.1'], port: 47914 });
  cleanups.push(() => door.stop());
  const login = (name: string, transport: 'udp' | 'tcp'): Pass => ({ urls: [`turn:127.0.0.1:${door.port}?transport=${transport}`], user: name, word: `word-of-${name}`, until: 2_000_000_000 });
  const room = (name: string, users: string[]) => relay.hold(name, users.map((user) => ({ name: user, word: `word-of-${user}` })));
  return { relay, login, room };
}

/** An SDP after a network that lets nothing through directly: only what runs over the third PC is left. */
const strict = (sdp: string) => sdp.split('\r\n').filter((line) => !/^a=candidate:.* typ (?:host|srflx)/.test(line)).join('\r\n');

function pair() {
  const types: unknown[] = [];
  const log = { ...silentLog, info: (line: string, data?: Record<string, unknown>) => { if (line === 'direct rtc' && data?.outcome === 'ok') types.push(data.local, data.remote); } };
  const [a, b] = [new PcRtc({ log, stun: () => [], dialMs: 9_000 }), new PcRtc({ log, stun: () => [], dialMs: 9_000 })];
  cleanups.push(() => { a.stop(); b.stop(); });
  const join = async (mine?: Pass, theirs?: Pass) => {
    let there = (_text: string): void => undefined;
    const heard = new Promise<string>((resolve) => { there = resolve; });
    const socket = await a.dial((sdp) => new Promise<string>((resolve, reject) => {
      b.answer('a', {
        sdp: strict(sdp), pass: theirs,
        reply: (answer) => { if (answer) resolve(strict(answer)); else reject(new Error('no answer')); return true; },
        accept: (other) => { other.onMessage((data) => there(String(data))); },
      });
    }), undefined, mine);
    socket.send('hello over there');
    return heard;
  };
  return { join, types };
}

for (const transport of ['udp', 'tcp'] as const) {
  test(`the link stands through a third PC over ${transport}`, async () => {
    const { login, room, relay } = await office();
    room('link', ['anna', 'bert']);
    const { join, types } = pair();
    assert.equal(await join(login('anna', transport), login('bert', transport)), 'hello over there');
    assert.ok(types.length >= 2 && types.every((type) => type === 'relay'), String(types));
    assert.ok(relay.use().packets > 0);
  });
}

test('without the logins the same two do not reach each other', async () => {
  await assert.rejects(pair().join(), /no direct path/);
});

test('logins of two rooms do not meet', async () => {
  const { login, room } = await office();
  room('one', ['anna']);
  room('two', ['bert']);
  await assert.rejects(pair().join(login('anna', 'udp'), login('bert', 'udp')), /no direct path/);
});
