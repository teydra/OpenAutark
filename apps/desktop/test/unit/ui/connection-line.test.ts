// The connection's quiet state (src/ui/shell/connection-line.ts, Sicher-Runde 19.11.2026 D3–D5, owner 27.11.2026): one
// calm line while the PC is away – the same through the retries' connecting/closed flips, after a short grace –, "as of"
// the time the shown data is from, with no button (the page reconnects by itself; every online PC is linked, there is
// nothing to pick) but one: on a phone that can start Autark on that PC itself, Start (23.12.2026); in an open chat the chat header's sub line says it instead, so nothing lies over the chat. A PC
// that does not know (4404) or no longer accepts (4401) this phone is a line with Pair again in the phone apps, never a
// pairing screen and never Forget; the desktop names its engine.
// Owns: these assertions only. Never: a real socket, window or phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import { COLD_GRACE_MS, DOWN_GRACE_MS, awayPc, awayText, connectionLine, down, downSince, graceMs, headerAway, startOffered, unloadedText, watchConnection } from '../../../src/ui/shell/connection-line.ts';
import type { ConnectionFacts } from '../../../src/ui/shell/connection-line.ts';
import type { ConnectionStatus } from '../../../src/ui/lib/rpc.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { time } from '../../../src/ui/lib/format.ts';

const NOW = new Date(2026, 10, 19, 14, 30).getTime();
const AT = new Date(2026, 10, 19, 14, 2).getTime();
const LOST = 'Connection to the runtime was lost.';

const facts = (extra: Partial<ConnectionFacts> = {}): ConnectionFacts => ({
  status: 'closed', loaded: true, loadError: null, refused: null, down: true, downSince: AT, cachedAt: null, pc: 'Office-PC', outdated: null,
  desktop: false, phoneApp: false, chatOpen: false, lostText: LOST, now: NOW, ...extra,
});
const act = { pairAgain: () => 'pair' };
const labels = (extra: Partial<ConnectionFacts>) => connectionLine(facts(extra), act)?.actions?.map((action) => action.label);
const text = (extra: Partial<ConnectionFacts>) => connectionLine(facts(extra), act)?.text;

test('the PC away: one calm line, the same while connecting and closed, with the time of the shown data', () => {
  assert.equal(text({}), `Office-PC not reachable · reconnecting by itself · as of ${time(AT)}`);
  assert.equal(text({ status: 'connecting' }), text({ status: 'closed' }), 'a retry does not change the line');
  assert.equal(connectionLine(facts({ status: 'connecting' }), act)?.tone, 'info');
  assert.equal(connectionLine(facts({ status: 'closed' }), act)?.tone, 'info');
  assert.equal(text({ cachedAt: AT - 3_600_000, downSince: NOW }), `Office-PC not reachable · reconnecting by itself · as of ${time(AT - 3_600_000)}`, 'the saved copy\'s time first');
  assert.equal(text({ loaded: false, cachedAt: null }), 'Office-PC not reachable · reconnecting by itself', 'no data shown: no "as of"');
  assert.equal(text({ pc: '' }), `Your PC not reachable · reconnecting by itself · as of ${time(AT)}`);
  assert.equal(connectionLine(facts({ down: false }), act), null, 'within the grace nothing shows');
});

test('Konrad #1425: while the meeting server’s daily limit holds, the away line names it and when it ends at the latest', () => {
  const until = NOW + 3 * 3_600_000;
  assert.equal(text({ limit: until }), `Office-PC not reachable · the meeting server’s daily limit is used up · normal again by ${time(until)} at the latest · as of ${time(AT)}`);
  assert.equal(awayText(facts({ limit: until, chatOpen: true })), text({ limit: until }), 'the chat header says the same');
  assert.doesNotMatch(text({ limit: until }) ?? '', /reconnecting by itself/);
  assert.equal(text({ limit: NOW - 1 }), `Office-PC not reachable · reconnecting by itself · as of ${time(AT)}`, 'a limit that ended is not named');
  assert.equal(text({ limit: null }), text({}), 'no limit: the calm line as before');
  assert.equal(awayText(facts({ limit: until, down: false })), null, 'within the grace nothing shows');
  assert.equal(awayText(facts({ limit: until, desktop: true, chatOpen: true })), 'Autark’s engine is not answering · reconnecting by itself', 'the desktop has no meeting server between it and its engine');
});

test('the PC away: no button at all – no Try now, no Choose PC – in every app', () => {
  for (const extra of [{}, { phoneApp: true }, { desktop: true }, { desktop: true, loaded: false }, { status: 'connecting' as const }]) {
    assert.deepEqual(labels(extra), [], `no button (${JSON.stringify(extra)})`);
  }
});

test('a phone that can start Autark on that PC: Start on the line; the start under way without a button; why it brought nothing, with Start again', () => {
  const pressed: string[] = [];
  const may = { ...act, start: () => pressed.push('start') };
  const line = (extra: Partial<ConnectionFacts>) => connectionLine(facts({ phoneApp: true, start: { busy: false }, ...extra }), may);
  assert.equal(line({})?.text, text({}), 'the same calm words: nobody knows from here whether the PC is on');
  assert.deepEqual(line({})?.actions?.map((action) => action.label), ['Start']);
  line({})?.actions?.[0].run();
  assert.deepEqual(pressed, ['start']);

  assert.equal(line({ start: { busy: true } })?.text, 'Starting Autark on Office-PC…');
  assert.deepEqual(line({ start: { busy: true } })?.actions, [], 'never a second start');
  assert.equal(line({ start: { busy: true }, pc: '' })?.text, 'Starting Autark on your PC…');
  const why = 'Office-PC does not answer: it is off, asleep or offline, or Autark was not closed normally there.';
  assert.equal(line({ start: { busy: false, error: why } })?.text, why);
  assert.deepEqual(line({ start: { busy: false, error: why } })?.actions?.map((action) => action.label), ['Start']);

  assert.equal(line({ chatOpen: true }), null, 'an open chat\'s header says it');
  assert.equal(headerAway(facts({ start: { busy: true }, chatOpen: true })), 'Starting Autark on Office-PC…');
});

test('a start that brought nothing in an open chat: the whole reason on the line with Start and a way to close it, the header stays calm', () => {
  const pressed: string[] = [];
  const may = { ...act, start: () => pressed.push('start'), letGo: () => { pressed.push('let go'); } };
  const why = 'Office-PC does not answer: it is off, asleep or offline, or Autark was not closed normally there.';
  const failed = facts({ phoneApp: true, chatOpen: true, start: { busy: false, error: why } });
  const line = connectionLine(failed, may);
  assert.equal(line?.text, why, 'a phone\'s chat header would show one word of it');
  assert.deepEqual(line?.actions?.map((action) => action.label), ['Start']);
  line?.onDismiss?.();
  assert.deepEqual(pressed, ['let go']);
  assert.equal(headerAway(failed), `Office-PC not reachable · reconnecting by itself · as of ${time(AT)}`);
  assert.equal(connectionLine({ ...failed, chatOpen: false }, may)?.onDismiss, undefined, 'elsewhere the line is the only place that says it');
  assert.equal(connectionLine({ ...failed, start: { busy: true } }, may), null, 'pressed again: the header says "Starting…"');
  assert.equal(connectionLine({ ...failed, status: 'open' }, may), null, 'the PC is back');
});

test('no Start where a start is not the answer', () => {
  const none = (extra: Partial<ConnectionFacts>, why: string) => assert.equal(startOffered(facts({ start: { busy: false }, ...extra })), null, why);
  none({ start: null }, 'a browser, an older phone app, an employee\'s PC');
  none({ start: undefined }, 'nothing known');
  none({ down: false }, 'within the grace');
  none({ status: 'open' }, 'connected');
  none({ desktop: true }, 'the desktop window ships with its engine');
  none({ refused: 4404 }, 'the PC answered: it does not know this phone');
  none({ outdated: 'Laptop' }, 'it runs, and is too old');
  none({ floor: { side: 'pc', pc: 'Laptop' } as ConnectionFacts['floor'] }, 'the same, said by the phone app');
  none({ limit: NOW + 1 }, 'the meeting server takes nothing today');
  assert.deepEqual(startOffered(facts({ start: { busy: false }, limit: NOW - 1 })), { busy: false }, 'a limit that ended');
  assert.deepEqual(connectionLine(facts({ start: { busy: false } }), act)?.actions, [], 'no way to press it: no button');
});

test('the PC the line speaks of: by the name the phone knows, else the one that answered last', () => {
  const pc = (id: string, extra: Partial<Device> = {}): Device => ({ id, name: id, kind: 'pc', role: 'home', fingerprint: id, addresses: [], caps: {}, status: 'online', self: false, ...extra });
  const list = [pc('Laptop', { self: true }), pc('Tower'), { ...pc('Tower'), id: 'phone', kind: 'phone' as const }];
  assert.equal(awayPc(list, 'Tower')?.id, 'Tower');
  assert.equal(awayPc(list, 'Renamed')?.id, 'Laptop');
  assert.equal(awayPc(list, '')?.id, 'Laptop');
  assert.deepEqual([awayPc(list, '')?.self, awayPc(list, '')?.status], [false, 'offline'], 'none is its own or online from here');
  assert.equal(awayPc([pc('Tower')], ''), undefined);
  assert.equal(awayPc(undefined, 'Tower'), undefined, 'no list kept');
});

test('an open chat: its header says the away state (awayText), nothing lies over the chat; it is gone once open', () => {
  assert.equal(connectionLine(facts({ chatOpen: true }), act), null, 'no status line over the chat');
  assert.equal(awayText(facts({ chatOpen: true })), `Office-PC not reachable · reconnecting by itself · as of ${time(AT)}`);
  assert.equal(awayText(facts({ down: false })), null, 'a short drop shows nothing');
  assert.equal(awayText(facts({ status: 'open', down: false, downSince: null })), null, 'gone the moment the link is back');
  assert.equal(awayText(facts({ status: 'open' })), null, 'open wins even before the down flag is reset');
  assert.equal(awayText(facts({ desktop: true, chatOpen: true })), 'Autark’s engine is not answering · reconnecting by itself');
});

test('a PC that does not know this phone (4404) or no longer accepts it (4401): a line, at once, with Pair again in the phone apps', () => {
  assert.equal(text({ refused: 4404, down: false }), 'Office-PC doesn\'t know this phone yet');
  assert.equal(text({ refused: 4401, down: false, status: 'connecting' }), 'Office-PC no longer accepts this phone');
  assert.equal(text({ refused: 4401, chatOpen: true }), 'Office-PC no longer accepts this phone', 'it needs the person: shown in a chat too');
  assert.equal(awayText(facts({ refused: 4404, chatOpen: true })), null, 'the header never says "reconnecting by itself" for a refusal');
  assert.deepEqual(labels({ refused: 4404, phoneApp: true }), ['Pair again']);
  assert.deepEqual(labels({ refused: 4401, phoneApp: true }), ['Pair again']);
  assert.deepEqual(labels({ refused: 4404 }), [], 'a plain browser');
  assert.deepEqual(connectionLine(facts({ refused: 4401, phoneApp: true }), act)!.actions!.map((action) => action.run()), ['pair']);
  for (const extra of [{}, { refused: 4401 as const }, { refused: 4404 as const, phoneApp: true }]) {
    assert.ok(!labels(extra)?.some((label) => /forget/i.test(label)), `no Forget on this path (${JSON.stringify(extra)})`);
  }
});

test('a PC older than this interface works with: "Update Autark on <its name>" at once, quiet, no button, in a chat too', () => {
  assert.equal(text({ outdated: 'Laptop', down: false, status: 'connecting' }), 'Update Autark on Laptop', 'no grace: a fact, not a blip');
  assert.equal(connectionLine(facts({ outdated: 'Laptop' }), act)?.tone, 'info');
  assert.deepEqual(labels({ outdated: 'Laptop', phoneApp: true }), []);
  assert.equal(awayText(facts({ outdated: 'Laptop', chatOpen: true })), 'Update Autark on Laptop', 'the chat header says it');
  assert.equal(awayText(facts({ outdated: 'Laptop', status: 'open' })), null, 'a fitting PC answered: gone');
  assert.equal(text({ outdated: 'Laptop', desktop: true }), 'Autark’s engine is not answering · reconnecting by itself', 'the window ships with its engine');
});

test('open: nothing, or the load error as words – never the lost connection\'s text as a line of its own', () => {
  assert.equal(connectionLine(facts({ status: 'open', down: false, downSince: null }), act), null);
  assert.equal(connectionLine(facts({ status: 'open', loadError: LOST }), act), null);
  const error = connectionLine(facts({ status: 'open', loadError: 'Something went wrong. It was logged.' }), act)!;
  assert.equal(error.tone, 'error');
  assert.deepEqual(error.actions, [], 'the page loads again by itself (lib/store.ts loadAll)');
});

test('the desktop names Autark\'s engine: starting before the first load, not answering after', () => {
  assert.equal(text({ desktop: true, loaded: false }), 'Autark’s engine is starting…');
  assert.deepEqual(labels({ desktop: true, loaded: false }), []);
  assert.equal(text({ desktop: true }), 'Autark’s engine is not answering · reconnecting by itself');
  assert.equal(text({ desktop: true, refused: 4401 }), 'Autark’s engine is not answering · reconnecting by itself', 'refusals are a phone matter');
});

test('watchConnection: the first moment not open stays through the flips; down after the grace; open resets it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 1_000;
  const status = signal<ConnectionStatus>('open');
  const stop = watchConnection(status, () => now);
  try {
    assert.equal(downSince.value, null);
    status.value = 'closed';
    assert.equal(downSince.value, 1_000);
    now = 1_500;
    status.value = 'connecting';
    status.value = 'closed';
    assert.equal(downSince.value, 1_000, 'the retries do not move it');
    t.mock.timers.tick(DOWN_GRACE_MS - 1);
    assert.equal(down.value, false);
    t.mock.timers.tick(1);
    assert.equal(down.value, true);
    status.value = 'open';
    assert.equal(down.value, false);
    assert.equal(downSince.value, null);
    status.value = 'connecting';
    status.value = 'open'; // a resume's quick new socket
    t.mock.timers.tick(DOWN_GRACE_MS);
    assert.equal(down.value, false, 'a short drop never shows the line');
  } finally {
    stop();
    downSince.value = null;
    down.value = false;
  }
});

test('a cold start without the PC: the line after COLD_GRACE_MS, a later drop keeps the long grace (Juri 27.11.2026)', (t) => {
  assert.ok(COLD_GRACE_MS <= 2_000, `the cold start says it within 2 s (${COLD_GRACE_MS})`);
  assert.equal(graceMs(false), COLD_GRACE_MS);
  assert.equal(graceMs(true), DOWN_GRACE_MS);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const status = signal<ConnectionStatus>('connecting'); // the page's start: never open yet
  const stop = watchConnection(status, () => 1_000);
  try {
    status.value = 'closed';
    status.value = 'connecting';
    t.mock.timers.tick(COLD_GRACE_MS - 1);
    assert.equal(down.value, false);
    t.mock.timers.tick(1);
    assert.equal(down.value, true, 'never open: the line comes after the short grace');
    assert.equal(text({ loaded: false, status: 'connecting', down: down.value }), 'Office-PC not reachable · reconnecting by itself');
    status.value = 'open';
    assert.equal(down.value, false, 'the PC answers: the line goes');
    status.value = 'closed'; // once open, a drop is a blip until DOWN_GRACE_MS
    t.mock.timers.tick(COLD_GRACE_MS);
    assert.equal(down.value, false, 'after it was open once the short grace is over');
    t.mock.timers.tick(DOWN_GRACE_MS - COLD_GRACE_MS);
    assert.equal(down.value, true);
  } finally {
    stop();
    downSince.value = null;
    down.value = false;
  }
});

test('lists never loaded say they wait instead of claiming nothing; shown data (live or the copy) says nothing', () => {
  const base = { loaded: false, status: 'closed' as ConnectionStatus, down: true, pc: 'Office-PC', desktop: false };
  assert.equal(unloadedText(base), 'Waiting for Office-PC…');
  assert.equal(unloadedText({ ...base, pc: '' }), 'Waiting for your PC…');
  assert.equal(unloadedText({ ...base, down: false }), 'Loading…', 'within the grace: a neutral loading word');
  assert.equal(unloadedText({ ...base, status: 'open' }), 'Loading…', 'connected, the first load on its way');
  assert.equal(unloadedText({ ...base, desktop: true }), 'Loading…', 'the desktop window names no PC');
  assert.equal(unloadedText({ ...base, loaded: true }), null, 'data shown (a live load or this device\'s copy): the lists speak for themselves');
});