// The media relay's login as the meeting server answers it (shared/model/media-relay.ts, serverRelayLogin): a call uses the
// hosts such a server really hands out logins for – its own, its hosted provider's and those in this app's own STUN list –
// and no other. A PC of the company names its own address in its answer; that one is read by mediaRelayLogin.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mediaRelayLogin, serverRelayLogin } from '../../../../src/shared/model/media-relay.ts';

const SERVER = 'https://meet.example.com';
const entry = (...urls: string[]) => ({ urls, username: '1766600000:x', credential: 'word' });
const answer = (...urls: string[]) => ({ servers: [entry(...urls)], ttl: 3600 });
const taken = (urls: string[], server = SERVER, stun: string[] = []) => serverRelayLogin(answer(...urls), server, stun)?.servers.flatMap((one) => one.urls) ?? [];

test('the hosted relay and the meeting server\'s own host are taken, with every port and transport they name', () => {
  const hosted = ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:80?transport=tcp', 'turns:turn.cloudflare.com:443?transport=tcp'];
  assert.deepEqual(serverRelayLogin(answer(...hosted), SERVER), { servers: [entry(...hosted)], ttl: 3600 });
  assert.deepEqual(taken(['turn:meet.example.com:3478', 'turns:MEET.example.com:5349']), ['turn:meet.example.com:3478', 'turns:MEET.example.com:5349']);
  assert.deepEqual(taken(['turn:192.168.1.20:3478'], 'http://192.168.1.20:47200'), ['turn:192.168.1.20:3478'], 'a meeting server at home relays on its own host');
  assert.deepEqual(taken(['turn:[2001:db8::7]:3478'], 'https://[2001:db8::7]:8443'), ['turn:[2001:db8::7]:3478']);
});

test('a relay of one\'s own counts once this app\'s STUN list names its host', () => {
  assert.deepEqual(taken(['turn:relay.example.net:3478']), []);
  assert.deepEqual(taken(['turn:relay.example.net:3478'], SERVER, ['stun:stun.cloudflare.com:3478', 'stun:relay.example.net:3478']), ['turn:relay.example.net:3478']);
});

test('any other host is left out: on the internet, at home, on this PC, or written to look like a known one', () => {
  const others = [
    'turn:203.0.113.9:3478', 'turn:other.example.org:3478', 'turn:192.168.1.1:3478', 'turn:10.0.0.1:80?transport=tcp', 'turn:172.16.0.1:3478',
    'turn:100.64.0.1:3478', 'turn:169.254.169.254:80?transport=tcp', 'turn:127.0.0.1:3478', 'turn:localhost:3478', 'turn:[::1]:3478', 'turn:[fd00::1]:3478',
    'turn:turn.cloudflare.com.other.example.org:3478', 'turn:xturn.cloudflare.com:3478', 'turn:turn.cloudflare.com@10.0.0.1:3478', 'turn:10.0.0.1/turn.cloudflare.com',
    'turn:10.0.0.1#turn.cloudflare.com', 'turn://turn.cloudflare.com', 'turn:meet.example.com.:3478@10.0.0.1',
  ];
  for (const url of others) assert.equal(serverRelayLogin(answer(url), SERVER, ['stun:stun.cloudflare.com:3478']), undefined, url);
  const good = 'turn:turn.cloudflare.com:3478?transport=udp';
  assert.deepEqual(serverRelayLogin({ servers: [entry(others[0]!, good, others[2]!), entry(others[7]!)], ttl: 3600 }, SERVER), { servers: [entry(good)], ttl: 3600 }, 'beside a good one only that one stays');
});

test('without a meeting server\'s address nothing but the hosted relay fits; a STUN list that names nothing readable adds no host', () => {
  for (const server of ['', 'not an address']) {
    assert.deepEqual(taken(['turn:10.0.0.1:3478'], server, ['', 'stun:', 'stun:]']), []);
    assert.deepEqual(taken(['turn:turn.cloudflare.com:3478'], server), ['turn:turn.cloudflare.com:3478']);
  }
});

test('a PC of the company names its own address, at home or on the internet, and that is read as it is', () => {
  for (const url of ['turn:192.168.1.30:49152?transport=udp', 'turn:203.0.113.9:49152?transport=udp']) {
    assert.deepEqual(mediaRelayLogin(answer(url)), { servers: [entry(url)], ttl: 3600 });
  }
});
