// Mixed versions: before the PC-only protocol an otherwise well-formed login could be a hosted fallback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mediaRelayLogin } from '../../../../src/shared/model/media-relay.ts';

const entry = (...urls: string[]) => ({ urls, username: 'test', credential: 'word' });
const answer = (...urls: string[]) => ({ servers: [entry(...urls)], ttl: 3600 });

test('unmarked answers from older runtimes never reach ICE, even on a known host', () => {
  for (const url of ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:meet.example.com:5349', 'turn:192.168.1.30:49152']) {
    assert.equal(mediaRelayLogin(answer(url)), undefined);
    assert.equal(mediaRelayLogin({ ...answer(url), pcRelay: 'true' }), undefined);
  }
});

test('a linked PC can still host the call at home or on a public address', () => {
  for (const url of ['turn:192.168.1.30:49152?transport=udp', 'turn:203.0.113.9:49152?transport=udp', 'turn:[2001:db8::1]:49152?transport=tcp']) {
    assert.deepEqual(mediaRelayLogin({ ...answer(url), pcRelay: true }), answer(url));
  }
  assert.equal(mediaRelayLogin({ ...answer('https://example.com'), pcRelay: true }), undefined);
  assert.equal(mediaRelayLogin({ ...answer('turn:10.0.0.1:49152'), pcRelay: true, ttl: 0 }), undefined);
});
