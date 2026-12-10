// phone.open links: what a tel: link may hold and how it reaches the dialer, which only fills it in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneLink } from '../../../src/runtime/phone/link.ts';
import { fakeAdb } from './fakes.ts';

test('a tel: link keeps its code: # raw or as %23 leaves as %23, separators go', () => {
  for (const given of ['tel:**61*00431234567**30#', 'tel:**61*00431234567**30%23', 'TEL:**61*0043 123-45.67**30%23']) assert.equal(phoneLink(given), 'tel:**61*00431234567**30%23', given);
  assert.equal(phoneLink('tel:*%2361%23'), 'tel:*%2361%23');
  assert.equal(phoneLink('tel:+43 (1) 234567,12;3'), 'tel:+431234567%2C12%3B3');
  for (const given of ['tel:+43 (0) 664 1234567', 'tel:+43(0)6641234567', 'tel:+43 ( 0 ) 664-123 45 67']) assert.equal(phoneLink(given), 'tel:+436641234567', given); // the (0) is not dialled after +43
  assert.equal(phoneLink('tel:(0)664 1234567'), 'tel:06641234567'); // without a + the 0 is dialled
  assert.equal(phoneLink('https://example.com/x?y=1'), 'https://example.com/x?y=1');
});

test('a + inside a code is refused with the way to write it: the dialer would drop it', () => {
  for (const given of ['tel:**61*+431234567**30#', 'tel:*31#+431234567', 'tel:++431234567']) assert.throws(() => phoneLink(given), /Write the prefix as 00/, given);
});

test('anything else in a tel: link is refused without echoing it, as are other schemes', () => {
  for (const given of ['tel:', 'tel:#', 'tel:abc', 'tel:123;am start', "tel:1'$(reboot)", 'tel:12%0a34x', 'tel:%zz', 'tel://123']) {
    assert.throws(() => phoneLink(given), /digits, \+ \* # , ; and nothing else/, given);
  }
  for (const given of ['intent://evil', 'file:///sdcard/x', 'voicemail:1']) assert.throws(() => phoneLink(given), /Only http, https and tel/, given);
});

test('over ADB a tel: link opens the dialer filled in and never calls', async () => {
  const { phone, calls } = fakeAdb();
  await phone.open('192.168.1.20:37099', { url: 'tel:*#61#' });
  const started = calls.filter((call) => call.includes('am')).map((call) => call.slice(call.indexOf('shell')));
  assert.deepEqual(started, [['shell', 'am', 'start', '-a', 'android.intent.action.DIAL', '-d', "'tel:*%2361%23'"]]);
});
