// The UI must not trigger the hosted fallback on an older PC, even when a guest is waiting.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import { DEFAULT_STUN } from '../../../src/shared/model/relay.ts';
import { askMediaRelay, guestRelays, iceServers, keepMediaRelay, stunServers } from '../../../src/ui/chat/call/media-relay.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { settings } from '../../../src/ui/lib/store.ts';

test('only PC-only RPC answers can add a relay to direct ICE', async (t) => {
  const before = session.peek();
  const call = rpc.call;
  t.after(() => { rpc.call = call; session.value = before; keepMediaRelay(null); });
  const called: string[] = [];
  const login = (host: string) => [{ urls: [`turn:${host}:49152?transport=udp`], username: 'test', credential: 'word' }];
  const hosted = { servers: login('turn.cloudflare.com'), ttl: 3600, guests: { ada: login('meet.example.com') } };
  const pc = { pcRelay: true, servers: login('192.168.1.30'), ttl: 3600 };
  let current = false;
  rpc.call = (async (method: string) => { called.push(method); return current ? pc : hosted; }) as typeof rpc.call;
  const device = (method: string) => ({ kind: 'device', allowedMethods: [method] }) as unknown as SessionInfo;
  session.value = device('calls.relay');
  assert.equal(await askMediaRelay(), false);
  assert.equal(await guestRelays(['ada']), undefined);
  assert.deepEqual(called, []);

  session.value = device('calls.pcRelay');
  assert.equal(await askMediaRelay(), false);
  assert.equal(await guestRelays(['ada']), undefined);
  assert.deepEqual(iceServers(), [{ urls: [...DEFAULT_STUN] }]);
  current = true;
  assert.equal(await askMediaRelay(), true);
  assert.deepEqual(iceServers(), [{ urls: [...DEFAULT_STUN] }, ...pc.servers]);
  assert.deepEqual(called, ['calls.pcRelay', 'calls.pcRelay', 'calls.pcRelay']);
});

test('a call with a friend uses public STUN servers alone, also while a relay is known, and none where the settings turn them off', () => {
  const before = settings.value;
  const as = (devices: object) => { settings.value = { devices } as unknown as typeof settings.value; };
  try {
    keepMediaRelay({ servers: [{ urls: ['turn:192.0.2.1:3478'], username: 'u', credential: 'c' }], ttl: 60 } as unknown as Parameters<typeof keepMediaRelay>[0]);
    assert.equal(iceServers().length, 2);
    assert.deepEqual(stunServers(), [{ urls: [...DEFAULT_STUN] }]);
    as({ stun: [] });
    assert.deepEqual(stunServers(), []);
    as({ rtc: false });
    assert.deepEqual(stunServers(), []);
  } finally { settings.value = before; keepMediaRelay(null); }
});
