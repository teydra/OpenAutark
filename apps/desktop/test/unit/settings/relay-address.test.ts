import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relayAddress } from '../../../src/shared/model/relay.ts';

test('plain ws relay accepts loopback and home hosts, including fd00 IPv6', () => {
  for (const address of ['ws://localhost:80', 'ws://127.0.0.1:80', 'ws://[::1]:80', 'ws://10.0.0.1:80', 'ws://172.16.0.1:80', 'ws://192.168.1.1:80', 'ws://ha.local:80', 'ws://nas.lan:80', 'ws://100.64.0.1:80', 'ws://[fd00::5]:80']) {
    assert.ok(relayAddress(address), address);
  }
  assert.equal(relayAddress('ws://example.com:80'), undefined);
});
