// R77 A+B: a mistyped IPv6 address is refused, and a phone connected under another spelling of
// the same IPv6 endpoint is not offered again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notConnected, parseAddress } from '../../../src/runtime/phone/connect.ts';

test('parseAddress refuses malformed IPv6 and keeps valid forms', () => {
  for (const bad of ['[2001:db8:::1]:5555', '[1:2:3:4:5:6:7:8:9]:5555', '[::1::2]:5555', '[fe80::1%eth0]:5555', '[1.2.3.4]:5555']) {
    assert.throws(() => parseAddress(bad), { code: 'bad_request' }, bad);
  }
  assert.equal(parseAddress('[2001:db8::1]:5555').address, '[2001:db8::1]:5555');
  assert.equal(parseAddress('[::1]:1').port, 1);
  assert.equal(parseAddress('[2001:db8:0:0:0:0:0:1]:65535').host, '2001:db8:0:0:0:0:0:1');
  assert.equal(parseAddress('192.168.1.20:37099').address, '192.168.1.20:37099');
  assert.equal(parseAddress('pixel.tailnet.ts.net:5555').host, 'pixel.tailnet.ts.net');
  assert.throws(() => parseAddress('[2001:db8::1]:65536'), { code: 'bad_request' });
});

test('notConnected treats equivalent IPv6 spellings as one endpoint', () => {
  const nearby = [
    { name: 'a', service: 'connect' as const, address: '[2001:db8::1]:5555' },
    { name: 'b', service: 'connect' as const, address: '[2001:db8::1]:6666' },
    { name: 'c', service: 'pairing' as const, address: '[2001:db8::1]:5555' },
    { name: 'd', service: 'connect' as const, address: '[2001:db8::2]:5555' },
  ];
  const left = notConnected(nearby, [{ serial: '[2001:0db8:0:0:0:0:0:1]:5555' }]);
  assert.deepEqual(left.map((item) => item.name), ['b', 'c', 'd']);
  assert.deepEqual(notConnected(nearby, [{ serial: '[2001:DB8::1]:5555.' }]).map((item) => item.name), ['b', 'c', 'd']);
  assert.deepEqual(notConnected(nearby, [{ serial: 'adb-x._adb-tls-connect._tcp' }, { serial: 'd._adb-tls-connect._tcp.' }]).map((item) => item.name), ['a', 'b', 'c']);
});
