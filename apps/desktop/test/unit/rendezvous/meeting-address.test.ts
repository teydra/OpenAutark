import assert from 'node:assert/strict';
import test from 'node:test';
import { meetingAddress } from '../../../src/runtime/devices/meeting-address.ts';
import { DEFAULT_RELAY } from '../../../src/shared/model/relay.ts';

const external = 'wss://relay.example.test/meeting';
const local = 'ws://127.0.0.1:8790/fixture';

test('normal profiles keep configured meeting addresses unchanged', () => {
  assert.equal(meetingAddress(DEFAULT_RELAY, {}), DEFAULT_RELAY);
  assert.equal(meetingAddress(external, {}), external);
  assert.equal(meetingAddress(undefined, {}), undefined);
});

test('both test profile markers block the default and any non-loopback meeting host', () => {
  for (const env of [{ WORKFORCE_TEST_DATA: 'C:/tmp/x' }, { WORKFORCE_FAKE_ENGINE: '1' }]) {
    for (const address of [DEFAULT_RELAY, external, 'ws://192.168.1.2:8790', 'ws://localhost:8790', 'malformed', '', undefined]) {
      assert.equal(meetingAddress(address, env), '', String(address));
    }
  }
});

test('an isolated test profile can use an explicit IPv4 or IPv6 loopback fixture', () => {
  const env = { WORKFORCE_TEST_DATA: 'C:/tmp/x' };
  assert.equal(meetingAddress(local, env), local);
  assert.equal(meetingAddress('ws://[::1]:8790', env), 'ws://[::1]:8790');
});
