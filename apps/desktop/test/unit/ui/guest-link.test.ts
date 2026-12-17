import assert from 'node:assert/strict';
import test from 'node:test';
import { guestLink, type GuestLine, type GuestSession } from '../../../src/ui/meeting/guest-link.ts';
import { startRelay } from '../rendezvous/rig.ts';

test('a guest link reaches just its meeting, never another room, and dies with the host', { timeout: 12_000 }, async (t) => {
  const relay = await startRelay();
  const sessions: GuestSession[] = [];
  t.after(async () => { for (const s of sessions) s.close(); await relay.close(); });
  async function endpoint(fragment?: string) {
    const lines: GuestLine[] = [];
    const arrived = Promise.withResolvers<string | undefined>();
    const ended = Promise.withResolvers<void>();
    const first = Promise.withResolvers<GuestLine>();
    const session = await guestLink({
      ready: arrived.resolve, ended: ended.resolve, count() {},
      line(line) { lines.push(line); first.resolve(line); },
    }, fragment ? { fragment, name: 'Jo' } : undefined, relay.url);
    sessions.push(session);
    return { session, lines, ready: arrived.promise, ended: ended.promise, first: first.promise };
  }
  const a = await endpoint();
  const b = await endpoint();
  const link = new URL((await a.ready)!);
  assert.equal(link.href.split('#')[0], 'https://openautark.com/meet/');
  const fragment = link.hash.slice(1);
  const other = new URL((await b.ready)!).hash.slice(1);
  const rejected = async (invite: string) => {
    const bad = await endpoint(invite);
    assert.equal(await Promise.race([bad.ended.then(() => 'closed'), bad.ready.then(() => 'ready')]), 'closed');
    assert.equal(bad.session.send('not allowed'), false);
    assert.deepEqual(bad.lines, []);
  };
  await rejected(fragment.slice(0, -43) + other.slice(-43));
  const guest = await endpoint(fragment);
  await guest.ready;
  assert.ok(guest.session.send('Hello'));
  assert.deepEqual(await a.first, { name: 'Guest · Jo', text: 'Hello' });
  assert.equal((await guest.first).text, 'Hello');
  const second = await endpoint(fragment);
  await second.ready;
  assert.ok(a.session.send('Welcome'));
  assert.deepEqual(await second.first, { name: 'Host', text: 'Welcome' });
  assert.deepEqual(b.lines, []);
  assert.equal(b.session.send('not shared'), false);
  a.session.close();
  await Promise.all([guest.ended, second.ended]);
  await rejected(fragment);
});
