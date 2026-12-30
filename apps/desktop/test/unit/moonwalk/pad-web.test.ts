// A key pad on a web page: its keys go by their signs, and Send is held against the display, as on a phone (phone/moon-pad.test.ts).
// Owns: that the browser has both. Never: which numbers count as the same (display.test.ts), or a pad on a PC (computer/moon-pad-pc.test.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { A, B, F, play } from './job-stage.ts';
import type { Played, Site } from './job-stage.ts';

const SEND = 112;
/** An amount pad with its display. `miss`: this tap does not land. `field`: the amount can be written, too. */
function pad(field = false, miss = 0): { site: Site; sent: string[] } {
  let sum = '';
  let taken = 0;
  const sent: string[] = [];
  const keys = [...'123456789.0'].map((sign) => B(sign));
  const items = () => [...keys, B('Delete'), B('Send'), ...(field ? [F('Amount', sum)] : [])];
  const text = () => (field ? [] : [`${sum || '0'} EUR`]);
  const site = A(items(), {
    text: text(),
    onPress: (now, _i, item) => {
      const name = item?.name ?? '';
      if (name === 'Send') { sent.push(sum); now.same({ items: [B('Done')], text: [`You sent ${sum} EUR`] }); return; }
      if (name === 'Delete') sum = sum.slice(0, -1);
      else if (++taken !== miss) sum += name;
      now.same({ items: items(), text: text() });
    },
    onType: (now, _i, words) => { sum = words; now.same({ items: items() }); },
  });
  return { site, sent };
}
const heard = (r: Played): string => r.messages.slice(2).map((m) => m.content).join(' ');
const job = 'Send Lena 264.90 euros.';

test('the keys go by their signs, then Send, in one answer', async () => {
  const { site, sent } = pad();
  await play(site, [`n "264.90"\n${SEND}`, '= "264.90 euros went to Lena." "You sent 264.90 EUR"'], { job, url: null });
  assert.deepEqual(sent, ['264.90']);
});

test('a key by its row number does not go, nor the Send behind it: 107 for the 9 sent 264.80 (30.12.2026)', async () => {
  const { site, sent } = pad();
  const r = await play(site, [`101\n105\n103\n109\n107\n110\n${SEND}`, 'x "enough"'], { job, url: null });
  assert.deepEqual([sent, r.done], [[], []]);
  assert.match(heard(r), /is the key 2 of a pad: type there with n/);
});

test('a key that did not land: nothing is sent, and the worker hears both numbers', async () => {
  const { site, sent } = pad(false, 2);
  const r = await play(site, [`n "264.90"\n${SEND}`, 'x "enough"'], { job, url: null });
  assert.deepEqual(sent, []);
  assert.match(heard(r), /the display shows 24.90 EUR, but you typed 264.90/);
});

test('an amount written into a field beside the pad is seen before Send goes', async () => {
  const { site, sent } = pad(true);
  await play(site, [`t 113 "264.90"\n${SEND}`, '= "264.90 euros went to Lena." "You sent 264.90 EUR"'], { job, url: null });
  assert.deepEqual(sent, ['264.90']);
});

test('pages of a list are no pad: 3 goes by its number', async () => {
  const site = A([...'123456789'].map((sign) => B(sign)));
  const r = await play(site, ['102', 'x "enough"'], { job: 'Open page 3.', url: null });
  assert.equal(r.done.length, 1);
});
