import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { fakeSession, liveSetup, VOICE } from './live-fixture.ts';
import { pcRecord } from './away-stage.ts';
import { entered } from '../models/harness.ts';
import { company, plan, program, speaks } from '../moonwalk/ask-company.ts';
import { moonLiveOf } from '../../../src/runtime/browser/moon-live.ts';
import type { MoonView } from '../../../src/shared/model/moon-call.ts';
import type { SideBrowserCall } from '../../../src/shared/model/side-browser.ts';
import type { CallRecord } from '../../../src/shared/model/call.ts';
import { refreshFocus } from '../../../src/runtime/calls/live/voice-focus.ts';
import { sightSaid, voiceVideo } from '../../../src/runtime/calls/live/voice-sight.ts';
import { directOrder } from '../../../src/runtime/calls/live/direct-order.ts';
import { documentIn, privateMic } from '../../../src/runtime/calls/live/direct-live.ts';

test('Live: orders, not mentions, in either language', () => {
  for (const [kind, ...lines] of [
    ['file', 'Open the file Plan.pdf.', 'Öffne die Datei Plan.pdf!'],
    ['share', 'Share your screen.', 'Show me your screen', 'Zeig mir deinen Bildschirm.', 'Teile den Bildschirm'],
    ['look', 'Please read the two words you see on my screen now.', 'What is on the screen?', 'Was siehst du auf dem Bildschirm?'],
    ['moon', 'Moonwalk—go to probe dot test and click the green button', 'Moonwalk, find the green button', 'Click there.', 'Klick auf Weiter', 'Go to example.org',
      'Moonwalk, make me a beat: bass on one and three, snare on two and four, hi-hat on every half beat, and hit play.',
      'Moonwalk, draw a big square. Then turn it into a cat.', 'Moonwalk, play Für Elise on this piano.', 'Moonwalk, write hello.',
      'Moonwalk, mach mir einen Beat.', 'Moonwalk, mal eine Katze.', 'Moonwalk, zeichne ein Haus', 'Moonwalk, schreib Hallo.', 'Moonwalk, spiel Für Elise.',
      'Moonwalk, set the tempo to 120.', 'Moonwalk, stell das Tempo auf 120.'],
    ['stop', 'Stop!', 'Stopp.', 'Halt.'],
  ]) for (const line of lines) assert.equal(directOrder(line)?.kind, kind, line);
  assert.deepEqual(directOrder('Show me your screen two'), { kind: 'share', phone: false, display: 1 });
  assert.deepEqual(directOrder('Open Plan dot P D F.'), { kind: 'file', name: 'Plan.PDF' });
  assert.deepEqual(directOrder('Moonwalk : go to probe dot test and click the green button.'), {
    kind: 'moon', phone: false, job: 'go to probe.test and click the green button',
  });
  assert.equal(directOrder('Share my phone screen')?.kind, 'share');
  for (const line of ['Moonwalk', 'Moonwalk, what is it?', 'Moonwalk, don’t click', 'Moonwalk, klicke nicht darauf',
    'Make me a beat.', 'Play some music', 'Mach mir einen Kaffee', 'Moonwalk, mal sehen, ob das geht', 'Moonwalk makes me happy', 'Moonwalk is a dance.', 'Moonwalk, please do not open the site', 'I said click there', 'Do not open Plan.pdf', 'Open ../Plan.pdf',
    'Open app.exe', 'Can you explain Moonwalk?', 'Show your screen later', '']) assert.equal(directOrder(line), undefined, line);
});

test('Live: after a question of Moonwalk, whatever follows its name is the answer', () => {
  for (const [line, job] of [['Moonwalk, the second one.', 'the second one'], ['Moonwalk: June', 'June'], ['Moonwalk, yes', 'yes']] as const) {
    assert.equal(directOrder(line), undefined, line);
    assert.deepEqual(directOrder(line, true), { kind: 'moon', phone: false, job }, line);
  }
  for (const line of ['The second one.', 'Moonwalk is a dance.', 'Moonwalk', 'Moonwalk, not that one']) assert.equal(directOrder(line, true), undefined, line);
});

test('Live: guest, external audio, mixed microphone, old holder and anonymous leg cannot act', () => {
  const who = 'local/device:pc';
  const record = { pc: 'local', participant: 'device:pc', name: 'PC', personId: 'owner' } as CallRecord;
  assert.ok(privateMic(record, who, 'owner', 'person-mic'));
  assert.ok(!privateMic(record, who, 'owner', 'caller:guest'));
  assert.ok(!privateMic(record, who, 'owner', 'app:meeting'));
  assert.ok(!privateMic(record, who, 'owner', 'person'));
  assert.ok(!privateMic(record, 'old/device:pc', 'owner', 'person-mic'));
  for (const changed of [{ personId: undefined }, { personId: 'guest' }, { holderOut: true as const },
    { joined: [{ participant: 'device:guest', name: 'PC' }] }]) {
    assert.ok(!privateMic({ ...record, ...changed }, who, 'owner', 'person-mic'));
  }
});

test('Live: exact document in the workspace only', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'call-file-'));
  try {
    await writeFile(path.join(root, 'Plan.txt'), 'hello');
    assert.equal(path.basename((await documentIn(root, 'plan.txt'))!), 'Plan.txt');
    assert.equal(await documentIn(root, '../Plan.txt'), undefined);
    assert.equal(await documentIn(root, 'missing.txt'), undefined);
  } finally { await rm(root, { recursive: true }); }
});

test('Live: the owner’s line opens its file without a turn; a guest joining before the handover blocks it', async (t) => {
  const h = liveSetup();
  const workspace = await mkdtemp(path.join(tmpdir(), 'call-owner-'));
  t.after(() => rm(workspace, { recursive: true }));
  await writeFile(path.join(workspace, 'Plan.txt'), 'hello');
  new DevicesRepo(h.db).upsert(pcRecord('pc', { self: true }));
  const files: string[] = [];
  Object.assign(h.services, { paths: { workspace }, security: { current: () => ({ mode: 'trust' }) } });
  Object.assign(h.services.host, { openPath: async (name: string) => { files.push(path.basename(name)); } });
  h.startCall();
  const record = h.log.records.get('call_1')!;
  record.personId = ownerPersonId(h.services);
  const session = fakeSession();
  const events = h.hub.attachVoice('call_1', session, { ...VOICE, engine: 'codex-live' });
  events.heard('Open the file Plan.txt.', 'person-mic');
  events.delegated('Open another document instead', 'now');
  assert.deepEqual(files, []);
  events.inputTurnDone?.('Open the file Plan.txt.');
  for (let i = 0; i < 50 && !files.length; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(files, ['Plan.txt'], session.said.join('\n'));
  events.heard('Open Plan.txt.', 'person-mic');
  record.joined = [{ participant: 'device:other', name: 'visitor' }];
  events.delegated('Open Plan.txt', 'now');
  events.inputTurnDone?.('Open Plan.txt.');
  assert.match(session.said.at(-1)!, /No action taken/);
  record.joined = [];
  events.heard('Open Plan.txt.', 'caller:guest');
  events.delegated('Open Plan.txt', 'now');
  assert.match(session.said.at(-1)!, /No action taken/);
  events.heard('Stop Moonwalk.', 'person-mic');
  events.delegated('Stop Moonwalk.', 'now');
  events.inputTurnDone?.('Stop Moonwalk.');
  assert.match(session.said.at(-1)!, /No Moonwalk job/);
  events.heard('Please read the two words you see on my screen now.', 'person-mic');
  events.delegated('Check the screen', 'now');
  events.inputTurnDone?.('Please read the two words you see on my screen now.');
  assert.match(session.said.at(-1)!, /No unambiguous shared screen/);
  events.heard('Moonwalk, click the green button.', 'person-mic');
  events.delegated('Click the green button', 'now');
  events.inputTurnDone?.('Moonwalk, click the green button.');
  assert.match(session.said.at(-1)!, /need the site/);
  await h.flush();
  assert.deepEqual(files, ['Plan.txt']);
  assert.equal(h.executor.calls.length, 0);
});

test('Live: a spoken Moonwalk order starts without an agent, and the voice is not asked to speak over it', async () => {
  const h = liveSetup();
  new DevicesRepo(h.db).upsert(pcRecord('pc', { self: true }));
  const opened: string[] = [];
  const { accounts, catalog, settings, paths } = (await company([entered('acc_key', 'anthropic')])).services;
  Object.assign(h.services, { accounts, catalog, settings, paths, secrets: { redact: (text: string) => text }, security: { current: () => ({ mode: 'trust' }) } });
  Object.assign(h.services.host, { sideBrowser: async (call: { action: string; url?: string }) => {
    if (call.action === 'open') opened.push(call.url!);
    return { ok: false, error: 'no tab in this test' };
  } });
  h.startCall();
  h.log.records.get('call_1')!.personId = ownerPersonId(h.services);
  const session = fakeSession();
  const events = h.hub.attachVoice('call_1', session, { ...VOICE, engine: 'codex-live' });
  const words = 'Moonwalk, draw a big square on jspaint.app. Then turn it into a cat.';
  events.heard(words, 'person-mic');
  events.delegated('Draw a square', 'now');
  events.inputTurnDone?.(words);
  for (let i = 0; i < 50 && !session.said.some((line) => line.includes('Moonwalk started')); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(session.said.filter((line) => line.includes('Moonwalk started')).map((line) => line.split(':')[0]), ['inform'], session.said.join('\n'));
  assert.deepEqual(opened, ['https://jspaint.app/']);
  assert.equal(h.executor.calls.length, 0);
});

test('Live: a job that needs to know something ends at once, the voice says what, and the next order answers it in the same tab', async () => {
  const h = liveSetup();
  new DevicesRepo(h.db).upsert(pcRecord('pc', { self: true }));
  const url = 'https://beats.example/';
  const view: MoonView = { id: 1, head: 'Beats', lines: ['Slow beat', 'Fast beat'], raw: url, url, focus: null, ask: false, dialog: null, pending: false, things: [] };
  const opened: string[] = [];
  const c = await company([plan('acc_plan', 'claude')]);
  const { heard, turns } = program(c.engine('claude'), (turn) => speaks(turn, [JSON.stringify(turn.input).includes('the fast one') ? '= "The fast beat it is." "Fast beat"' : '? "The slow or the fast beat?"']));
  const { accounts, catalog, settings, paths, engines } = c.services;
  Object.assign(h.services, { engines, accounts, catalog, settings, paths, spend: { record() {} }, secrets: { redact: (text: string) => text }, security: { current: () => ({ mode: 'trust' }) } });
  Object.assign(h.services.host, { sideBrowser: async (call: SideBrowserCall) => {
    if (call.action === 'open') opened.push(call.url!);
    const op = call.moon?.call.op;
    return { ok: true, tab: 'web-1', tabs: [{ id: 'web-1', active: true, url }], ...(call.moon ? { moon: op === 'look' || op === 'go' || op === 'settle' ? { view } : {} } : {}) };
  } });
  h.startCall();
  h.log.records.get('call_1')!.personId = ownerPersonId(h.services);
  const session = fakeSession();
  const events = h.hub.attachVoice('call_1', session, { ...VOICE, engine: 'codex-live' });
  const say = async (words: string, until: string) => {
    events.heard(words, 'person-mic');
    events.delegated(words, 'now');
    events.inputTurnDone?.(words);
    for (let i = 0; i < 300 && !session.said.some((line) => line.includes(until)); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    return session.said.find((line) => line.includes(until)) ?? assert.fail(session.said.join('\n'));
  };
  assert.match(await say('Moonwalk, play a beat on beats.example.', 'The slow or the fast beat?'), /has to begin with "Moonwalk/);
  assert.equal(moonLiveOf(h.services).mine(), undefined, 'nothing waits');
  await say('Moonwalk, the fast one.', 'The fast beat it is.');
  assert.deepEqual(opened, [url], 'it went on in the same tab');
  const last = heard(turns.length);
  assert.match(last, /play a beat on beats\.example/);
  assert.match(last, /The slow or the fast beat\?"\nMy answer: the fast one/);
  assert.equal(h.executor.calls.length, 0);
});

/** A call whose Moonwalk jobs run in `tabs`; each model turn gives the next of `answers`. */
async function tabCall(answers: string[], tabs: Array<{ id: string; active: boolean; url: string }>) {
  const h = liveSetup();
  new DevicesRepo(h.db).upsert(pcRecord('pc', { self: true }));
  const url = 'https://beats.example/';
  const view: MoonView = { id: 1, head: 'Beats', lines: ['Slow beat', 'Fast beat'], raw: url, url, focus: null, ask: false, dialog: null, pending: false, things: [] };
  const opened: string[] = [];
  const worked = new Set<string>();
  const c = await company([plan('acc_plan', 'claude')]);
  program(c.engine('claude'), (turn) => speaks(turn, [answers.shift() ?? 'x "no answer left in this test"']));
  const { accounts, catalog, settings, paths, engines } = c.services;
  Object.assign(h.services, { engines, accounts, catalog, settings, paths, spend: { record() {} }, secrets: { redact: (text: string) => text }, security: { current: () => ({ mode: 'trust' }) } });
  Object.assign(h.services.host, { sideBrowser: async (call: SideBrowserCall) => {
    if (call.action === 'open') {
      opened.push(call.url!);
      for (const one of tabs) one.active = false;
      tabs.push({ id: `web-${opened.length}`, active: true, url });
    }
    const op = call.moon?.call.op;
    if (call.moon && call.tab) worked.add(call.tab);
    return { ok: true, tab: call.tab ?? tabs.at(-1)?.id, tabs: tabs.map((one) => ({ ...one })), ...(call.moon ? { moon: op === 'look' || op === 'go' || op === 'settle' ? { view } : {} } : {}) };
  } });
  h.startCall();
  h.log.records.get('call_1')!.personId = ownerPersonId(h.services);
  const session = fakeSession();
  const events = h.hub.attachVoice('call_1', session, { ...VOICE, engine: 'codex-live' });
  const say = async (words: string, until: string) => {
    events.heard(words, 'person-mic');
    events.delegated(words, 'now');
    events.inputTurnDone?.(words);
    for (let i = 0; i < 300 && !session.said.some((line) => line.includes(until)); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    return session.said.find((line) => line.includes(until)) ?? assert.fail(session.said.join('\n'));
  };
  return { say, opened, worked, session };
}

const UNPROVEN = '= "The beat plays." "Now playing"';
const FAST = '= "The fast beat is there." "Fast beat"';
const FIRST = 'Moonwalk, play a beat on beats.example.';
const NEXT = 'Moonwalk, find the fast beat.';

test('Live: an order without a site goes on in the tab of the last job, also when that job ended unconfirmed', async () => {
  const { say, opened, worked } = await tabCall([UNPROVEN, UNPROVEN, FAST], []);
  await say(FIRST, 'not confirmed');
  await say(NEXT, 'The fast beat is there.');
  assert.deepEqual(opened, ['https://beats.example/']);
  assert.deepEqual([...worked], ['web-1']);
});

test('Live: the tab of the last job also outlives the person\'s Stop', async () => {
  const { say, opened } = await tabCall([FAST, '= "Still the fast one." "Fast beat"'], []);
  await say(FIRST, 'The fast beat is there.');
  await say('Stop Moonwalk.', 'No Moonwalk job');
  await say(NEXT, 'Still the fast one.');
  assert.deepEqual(opened, ['https://beats.example/']);
});

test('Live: a page the open call panel covers, or that moved to another address, is still the page of the next order', async () => {
  const tabs: Array<{ id: string; active: boolean; url: string }> = [];
  const { say, opened } = await tabCall([FAST, '= "Still the fast one." "Fast beat"'], tabs);
  await say(FIRST, 'The fast beat is there.');
  Object.assign(tabs[0], { active: false, url: 'https://beats.example/fast' });
  await say(NEXT, 'Still the fast one.');
  assert.deepEqual(opened, ['https://beats.example/']);
});

test('Live: with another tab in front nothing is pressed, and a closed tab begins a new one', async () => {
  const tabs: Array<{ id: string; active: boolean; url: string }> = [];
  const { say, opened, session } = await tabCall([FAST, '= "Found it again." "Fast beat"'], tabs);
  await say(FIRST, 'The fast beat is there.');
  tabs[0].active = false;
  tabs.push({ id: 'mine', active: true, url: 'https://bank.example/' });
  await say(NEXT, 'Another browser tab is in front');
  assert.equal(session.said.filter((line) => line.includes('Moonwalk started')).length, 1);
  tabs.splice(0);
  await say(NEXT, 'Found it again.');
  assert.deepEqual(opened, ['https://beats.example/', 'https://www.google.com/']);
});
test('Live: a final user transcript resolves split words once; two distinct turns do not form an order', () => {
  const h = liveSetup();
  new DevicesRepo(h.db).upsert(pcRecord('pc', { self: true }));
  Object.assign(h.services, { security: { current: () => ({ mode: 'trust' }) } });
  h.startCall();
  h.log.records.get('call_1')!.personId = ownerPersonId(h.services);
  const session = fakeSession();
  const events = h.hub.attachVoice('call_1', session, { ...VOICE, engine: 'codex-live' });
  const piece = (text: string) => events.heard(text, 'person-mic');
  const asks = () => session.said.filter((line) => line.includes('need the site')).length;
  piece('Moonwalk, click there');
  events.delegated('Click there.', 'now');
  assert.equal(asks(), 0);
  piece('not now');
  events.inputTurnDone?.('Moonwalk, click there, not now.');
  assert.equal(asks(), 0);
  piece('Moonwalk, k');
  events.inputTurnDone?.('Moonwalk, k');
  piece('licke auf den grünen Knopf.');
  events.inputTurnDone?.('licke auf den grünen Knopf.');
  assert.equal(asks(), 0);
  for (const part of ['Moonwalk', ', k', 'licke', 'auf den', 'grünen', 'Knopf']) piece(part);
  events.inputTurnDone?.('Moonwalk, klicke auf den grünen Knopf.');
  assert.equal(asks(), 1);
  events.delegated('Click the green button.', 'now');
  assert.equal(asks(), 1);
  assert.equal(h.executor.calls.length, 0);
});

test('Live chooses only an active share on this leg; a guest cannot switch it and watching does not start a screen', () => {
  const h = liveSetup();
  new DevicesRepo(h.db).upsert(pcRecord('pc', { self: true }));
  Object.assign(h.services, { security: { current: () => ({ mode: 'trust' }) } });
  h.startCall();
  const record = h.log.records.get('call_1')!;
  record.personId = ownerPersonId(h.services);
  record.joined = [{ participant: 'device:other', name: 'visitor' }];
  const session = fakeSession();
  const events = h.hub.attachVoice('call_1', session, { ...VOICE, engine: 'codex-live' });
  const entry = h.hub.entry('call_1')!;
  entry.state.shares = [
    { device: 'pc', name: 'PC', kind: 'camera' },
    { device: 'guest:a', person: 'Alex (guest)', name: 'Alex (guest)', kind: 'camera', via: ['pc'] },
    { device: 'guest:b', person: 'Lee (guest)', name: 'Lee (guest)', kind: 'camera', via: ['other'] },
  ];
  const order = (words: string) => {
    events.heard(words, 'person-mic');
    events.inputTurnDone?.(words);
  };
  const focus = () => entry.state.voiceFocus?.tile;
  events.heard('What does the visitor have in hand?', 'person-mic');
  events.delegated("Watch Alex's camera", 'now');
  assert.equal(focus(), undefined);
  events.inputTurnDone?.('What does the visitor have in hand?');
  const revision = entry.state.voiceFocus?.revision;
  voiceVideo(h.hub, entry, { revision, videos: 1, check: 'copper zebra' });
  sightSaid(h.hub, entry, 'Copper zebra', false);
  assert.equal(entry.state.voiceVideo, 'seen');
  assert.equal(focus()?.from, 'guest:a');
  events.heard('Watch my camera', 'caller:guest');
  events.delegated('Watch my camera', 'now');
  assert.equal(focus()?.from, 'guest:a');
  order('Watch my camera');
  assert.equal(entry.state.voiceVideo, undefined);
  voiceVideo(h.hub, entry, { revision, videos: 1, check: 'copper zebra' });
  assert.equal(entry.state.voiceVideo, undefined);
  assert.equal(focus()?.kind, 'camera');
  assert.equal(focus()?.from, undefined);
  refreshFocus(entry, []);
  assert.equal(focus(), undefined);
  order("Watch Alex's camera");
  assert.equal(focus()?.from, 'guest:a');
  order('Stop watching');
  assert.equal(focus(), undefined);
  order("Watch Lee's camera");
  assert.equal(focus(), undefined);
  order('Show me your screen');
  assert.match(session.said.at(-1)!, /No action taken/);
  assert.equal(h.executor.calls.length, 0);
});
