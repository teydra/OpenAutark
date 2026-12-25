// Check the words behind the cards without relying on the machine's time zone.
// Owns: examples of clock changes, folding, privacy and limits. Never: reads a user's calendar.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CannotShow } from '../../../../src/ui/workspace/file-view/view-file.ts';
import { dates } from '../../../../src/ui/workspace/file-view/cards/dates.ts';
import { details } from '../../../../src/ui/workspace/file-view/cards/details.ts';
import { parseCards } from '../../../../src/ui/workspace/file-view/cards/read.ts';
import { repeats } from '../../../../src/ui/workspace/file-view/cards/repeat.ts';
import { files } from './cards-files.ts';

const examples = files();
const calendar = dates('en-GB', 'UTC');
const cards = (bytes: Uint8Array) => parseCards(bytes).entries.map((entry) => details(entry, calendar));
const read = (text: string) => cards(new TextEncoder().encode(text));

test('a folded invitation shows both clocks, people, place, notes and the weekly pattern', () => {
  const [event] = cards(examples[0].bytes);
  assert.equal(event.title, 'Choir rehearsal');
  const row = (label: string) => event.rows.find((r) => r.label === label)!;
  assert.match(row('Starts').text, /^Tuesday.*16:00 · UTC\n.*18:00 · W. Europe Standard Time$/);
  assert.match(row('Ends').text, /17:30 · UTC\n.*19:30 · Europe\/Berlin/);
  assert.equal(row('Location').text, 'Room 7, East wing');
  assert.equal(row('Repeats').text, 'Every week on Tuesday · 8 occurrences');
  assert.equal(row('Organizer').text, 'Choir: Office\noffice@example.invalid');
  assert.equal(row('Guest').href, 'mailto:alto@example.invalid');
  assert.equal(row('Notes').text, 'Bring your score.\nWe start with the new piece.');
});

test('three generations of contacts, two embedded photos and no remote photo', () => {
  const [a, b, c] = cards(examples[1].bytes);
  assert.equal(a.title, 'Léa Möwe');
  assert.equal(a.subtitle, 'Conductor · Song;bird · Studio');
  assert.equal(a.rows[0].label, 'Stage');
  assert.equal(a.rows[0].href, 'tel:+12025550118');
  assert.equal(a.rows[1].href, 'mailto:studio@example.invalid');
  assert.equal(a.rows[2].text, 'Tower, 4\nSpring\nNorth');
  assert.match(a.rows[3].text, /17 April 1982/);
  assert.equal(b.rows[0].href, 'tel:+12025550116;ext=8');
  assert.equal(b.rows[1].text, '29 February');
  assert.equal(a.photo?.type, 'image/png');
  assert.equal(b.photo?.type, 'image/png');
  assert.equal(c.photo, undefined);
});

test('the last whole day is before the end date, and an alarm does not become a note', () => {
  const [event, task] = cards(examples[2].bytes);
  assert.equal(event.status, 'Cancelled');
  assert.equal(event.rows.length, 1);
  assert.match(event.rows[0].text, /31 July 2026 – .*1 August 2026/);
  assert.equal(task.kind, 'Task');
  assert.match(task.rows[0].text, /2 August 2026.*14:30$/);
  assert.equal(cards(examples[3].bytes)[0].rows[0].text, 'Wednesday, 2 December 2026, 09:00–10:00');
  assert.equal(read('BEGIN:VCALENDAR\nMETHOD:CANCEL\nBEGIN:VEVENT\nSUMMARY:Cancelled\nEND:VEVENT\nEND:VCALENDAR')[0].status, 'Cancelled');
});

test('unknown and skipped times stay as written, the first repeated hour wins, and UTC moves to the reader', () => {
  assert.match(calendar.when('20260401T120000', 'Moon'), /12:00 · Moon$/);
  assert.match(calendar.when('20260329T023000', 'Europe/Berlin'), /^[^\n]+02:30 · Europe\/Berlin$/);
  assert.match(calendar.when('20261025T023000', 'Europe/Berlin'), /00:30 · UTC\n/);
  assert.match(dates('en-GB', 'Asia/Tokyo').when('20260401T230000Z'), /^[^\n]*2 April 2026.*08:00$/);
  const rule = 'FREQ=MONTHLY;BYDAY=-1WE';
  assert.equal(repeats(rule, calendar.when), rule);
});

test('a second clock stands there only where it differs from the reader\'s', () => {
  const vienna = dates('en-US', 'Europe/Vienna');
  assert.match(vienna.when('20260609T180000', 'W. Europe Standard Time'), /^Tuesday, June 9, 2026 at 6:00.PM$/);
  assert.match(vienna.when('20260609T180000', 'Europe/London'), /7:00.PM · Europe\/Vienna\n.*6:00.PM · Europe\/London$/);
  assert.match(vienna.when('20260609T180000', 'Moon'), /6:00.PM · Moon$/);
  // Lagos keeps Vienna's winter time all year: one evening in January is the same, a weekly one is not
  assert.match(vienna.when('20260113T180000', 'Africa/Lagos'), /6:00.PM$/);
  assert.match(vienna.when('20260113T180000', 'Africa/Lagos', true), /Vienna\n.*Lagos$/);
  // half a year after 1 April it is summer time again, the winter between them an hour off
  assert.match(vienna.when('20260401T180000', 'Africa/Johannesburg', true), /6:00.PM · Europe\/Vienna\n.*6:00.PM · Africa\/Johannesburg$/);
  assert.match(vienna.when('20260401T180000', 'Europe/Berlin', true), /^[^\n]*6:00.PM$/);
  // every week at 16:00 UTC is 18:00 in summer and 17:00 in winter; where no clock changes, one is enough
  assert.match(vienna.when('20260401T160000Z', '', true), /6:00.PM · Europe\/Vienna\n.*4:00.PM · UTC$/);
  assert.match(dates('en-US', 'Asia/Tokyo').when('20260401T160000Z', '', true), /^[^\n]*1:00.AM$/);
  // Lebanon and Egypt change to summer time weeks apart, and are together before and after
  assert.match(dates('en-US', 'Asia/Beirut').when('20240105T100000', 'Africa/Cairo', true), /Beirut\n.*Cairo$/);
  // Morocco leaves its summer time for the weeks of Ramadan only
  assert.match(dates('en-US', 'Africa/Lagos').when('20260401T180000', 'Africa/Casablanca', true), /Lagos\n.*Casablanca$/);
});

test('a span names its day once, both days over midnight, and hides no zone it cannot read', () => {
  const vienna = dates('en-GB', 'Europe/Vienna');
  const plain = (text: string) => text.replaceAll('\u2009', '');
  assert.equal(plain(vienna.range('20261202T090000Z', '20261202T100000Z')), 'Wednesday, 2 December 2026, 10:00–11:00');
  assert.match(plain(vienna.range('20261202T223000Z', '20261202T233000Z')), /2 December 2026.*23:30\s?–\s?Thursday, 3 December 2026.*00:30$/);
  assert.match(plain(vienna.range('20261202T100000', '20261202T110000', 'Europe/London')), /11:00–12:00 · Europe\/Vienna\n.*10:00–11:00 · Europe\/London$/);
  assert.match(plain(vienna.range('20261202T100000', '20261202T110000', 'Moon')), /10:00–11:00 · Moon$/);
  // the hour that comes twice: 02:30 to 02:30 is an hour, not a moment
  assert.match(vienna.range('20261025T003000Z', '20261025T013000Z'), /02:30 – .*02:30$/);
  // 02:00 to 02:30 that night is 90 minutes, 01:00 to 04:00 in March two hours: the UTC line shows it
  assert.match(plain(vienna.range('20261025T000000Z', '20261025T013000Z')), /02:00–02:30 · Europe\/Vienna\n.*00:00–01:30 · UTC$/);
  assert.match(plain(vienna.range('20260329T000000Z', '20260329T020000Z')), /01:00–04:00 · Europe\/Vienna\n.*00:00–02:00 · UTC$/);
  assert.equal(vienna.range('soon', 'later'), 'soon – later');
});

test('ordinary phone and mail links cannot be extended to send other content', () => {
  const [card] = read('BEGIN:VCARD\nFN:Test\nTEL:tel:12#\nEMAIL:a@example.invalid?bcc=x@example.invalid\nEND:VCARD');
  assert.equal(card.rows.length, 2);
  assert.ok(card.rows.every((row) => !row.href));
});

test('contacts and invitations as phones and offices really write them', () => {
  const [card] = read('BEGIN:VCARD\nFN:Test\nBDAY;X-APPLE-OMIT-YEAR=1604:1604-04-17\nTEL:0664/1234567\nTEL:+43 (0) 664 123\u00a045-67\nTEL:0664/1234567/0664/7654321\nEND:VCARD');
  assert.deepEqual(card.rows.map((row) => row.href ?? row.text), ['17 April', 'tel:06641234567', 'tel:+436641234567', '0664/1234567/0664/7654321']);
  assert.equal(repeats('FREQ=WEEKLY;WKST=SU;BYDAY=TU', calendar.when), 'Every week on Tuesday');
  const second = 'FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=TU,SU';
  assert.equal(repeats(second, calendar.when), second);
  const [event] = read('BEGIN:VEVENT\nSUMMARY:Test\nATTENDEE;CN=Nicol\u00e0:mailto:n@example.invalid\nEND:VEVENT');
  assert.equal(event.rows[0].text, 'Nicol\u00e0\nn@example.invalid');
});

test('an event that gives its length instead of an end says it in words', () => {
  const length = (value: string) => read('BEGIN:VEVENT\nSUMMARY:Test\nDTSTART:20260609T160000Z\nDURATION:' + value + '\nEND:VEVENT')[0].rows[1].text;
  assert.deepEqual(['PT1H30M', 'P1D', 'P2W', 'PT0S', '-PT5M'].map(length), ['1 hour 30 minutes', '1 day', '2 weeks', 'PT0S', '-PT5M']);
  const [busy] = read('BEGIN:VFREEBUSY\nFREEBUSY:20261202T090000Z/PT2H\nEND:VFREEBUSY');
  assert.match(busy.rows[0].text, /09:00 · 2 hours$/);
});

test('a large list is searchable before formatting any dates or pictures', () => {
  const result = parseCards(examples[4].bytes);
  assert.equal(result.entries.length, 3000);
  assert.equal(result.limited, false);
  assert.match(result.entries[2999].search, /desk3000@/);
});

test('broken and excessive records are reported', () => {
  assert.throws(() => parseCards(examples[5].bytes), CannotShow);
  const result = parseCards(new TextEncoder().encode('BEGIN:VCARD\nFN:A\nEND:VCARD\n'.repeat(10001)));
  assert.equal(result.entries.length, 10000);
  assert.equal(result.limited, true);
  assert.equal(read('BEGIN:VCARD\nFN:A\nNOTE:' + 'b'.repeat(40000) + '\nEND:VCARD')[0].rows[0].label, 'Preview');
});
