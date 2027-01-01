// "The beat is set" came after nothing but PLAY, and after 6 of 12 hits (drum machine, 1.1.2027): the model wrote = in the same
// breath as its presses, and the page had changed. Here two rows of switches and a Play button stand in for it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { A, B, control, count, play, point, press } from './job-stage.ts';
import type { Item, Played, Site } from './job-stage.ts';
import { stepTimes } from '../../../src/runtime/moonwalk/job-times.ts';

const finish = '= "The beat is set and playing."';
const row = (name: string): Item[] => [1, 2, 3, 4].map((beat) => B(`enable beat ${beat}`, name));
/** 100 is Play, 101 to 104 the bass on beat 1 to 4, 105 to 108 the snare. A switch changes its name, as on the real page. */
const drums = (): Site => A([B('Play'), ...row('Bass'), ...row('Snare')], {
  onPress(site, i, item) {
    const name = item!.name === 'Play' ? 'Stop' : item!.name.replace('enable', 'disable');
    site.same({ items: site.cur.items.map((one, at) => (at === i ? { ...one, name } : one)) });
  },
});
const beat = { url: null, job: 'Bass on one and three, snare on two and four, and hit play.' };
const hits = ['101', '103', '106', '108'];
const answer = (...lines: string[]): string => lines.join('\n');
const sent = (r: Played): string => r.messages.filter((m) => m.role === 'user').slice(1).map((m) => m.content).join('\n');

point(900, 'presses with other words behind the number did not go: = behind them does not end the job', drums(),
  [answer('101 bass 1', '103 bass 3', '106 snare 2', '108 snare 4', '100', finish), answer(...hits, finish), finish], beat,
  (r) => r.end === 'answer' && count(r, press) === 5 && /these lines pressed nothing: "101 bass 1", "103 bass 3"/.test(sent(r)));
point(901, 'the same where nothing at all was pressed', drums(), [answer('101 bass 1', finish), answer('101', finish)], beat,
  (r) => r.end === 'answer' && count(r, press) === 1);
point(902, 'words that stood there unchanged before the press are no proof', drums(),
  [answer('100', '= "The beat is set." "enable beat 1"'), answer(...hits, finish)], beat,
  (r) => r.end === 'answer' && count(r, press) === 5 && /stood there before your presses/.test(sent(r)));
point(903, 'after many presses the order is compared with the page, and what was missing goes', drums(),
  [answer('101', '103', '106', '100', finish), answer('108', finish)], beat,
  (r) => r.end === 'answer' && r.worker === 2 && count(r, press) === 5 && /every part of the JOB/.test(sent(r)));
point(904, 'that comes once in a job', drums(), [answer('101', '103', '106', '100', finish), answer('108', '102', '104', '105', finish)], beat,
  (r) => r.end === 'answer' && r.worker === 2 && count(r, press) === 8);

control('one press and its = end at once', drums(), [answer('100', finish)], beat, (r) => r.end === 'answer' && r.worker === 1);
control('words the press changed are proof', drums(), [answer('101', '= "Bass is on one." "disable beat 1"')], beat,
  (r) => r.end === 'answer' && r.worker === 1);
control('a sentence about the thing that is pressed costs nothing', drums(), [answer('100 is the Play button', '100', finish)], beat,
  (r) => r.end === 'answer' && r.worker === 1 && count(r, press) === 1);
control('a sentence sends it back only once', drums(), [answer('101 shows the bass', finish), answer('101 shows the bass', finish)], beat,
  (r) => r.end === 'answer' && r.worker === 2 && !count(r, press));

test('the log tells how many lines were passed over, and no word of them', async () => {
  const infos: Record<string, unknown>[] = [];
  const times = stepTimes({ info: (_msg, data) => { infos.push(data as Record<string, unknown>); } }, { apps: false, pc: false });
  await play(drums(), [answer('101 bass 1', '100', finish), finish], { ...beat, log: times as never });
  assert.equal(infos[0]?.passed, 1);
  assert.deepEqual(infos[0]?.refused, ['passed_over']);
  assert.ok(infos[1] && !('passed' in infos[1]));
  assert.ok(!/bass/i.test(JSON.stringify(infos)));
});
