// The ports this app opens by a fixed number, each for something of its own.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RELAY_PORT } from '../../../src/runtime/calls/relay/relay-host.ts';
import { DISCOVERY_PORT } from '../../../src/runtime/devices/discovery.ts';
import { DEFAULT_PORT } from '../../../src/runtime/http/listen.ts';
import { DEFAULT_PEER_PORT } from '../../../src/runtime/http/peer-server.ts';
import { NEAR_PORT } from '../../../src/runtime/person/near.ts';

test('no two parts of the app ask for the same port', () => {
  // The relay and the search for a person's own devices both had 47814 until 2 January 2027: the relay always found it taken.
  const ports = { runtime: DEFAULT_PORT, peers: DEFAULT_PEER_PORT, discovery: DISCOVERY_PORT, near: NEAR_PORT, relay: RELAY_PORT };
  assert.equal(new Set(Object.values(ports)).size, Object.keys(ports).length, JSON.stringify(ports));
  assert.equal(Math.max(...Object.values(ports)), RELAY_PORT, 'the relay goes on to the next free ones, so nothing of ours stands above it');
});
