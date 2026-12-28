// Real Chrome meeting page and WebRTC member link. Observe the handoff to synthesis, not audible sound.
// No live provider, public relay, machine voices or built application needed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { beginGuestReading, guestReadingSide } from '../../src/ui/chat/call/guest-reading.ts';
import { hostGuests } from '../../src/ui/meeting/guest-link.ts';
import { startRelay } from '../unit/rendezvous/rig.ts';
import { channel, guestBrowser, openGuest, until } from './lib/guest-rig.mjs';

function local() {
  window.RTCPeerConnection = class extends window.RTCPeerConnection {
    constructor(config) { super({ ...config, iceServers: [] }); }
  };
  window.said = [];
  window.stops = 0;
  Object.defineProperty(window, 'speechSynthesis', { value: {
    getVoices: () => [{ localService: true, default: true, lang: 'en-US' }],
    speak: ({ text }) => { if (text) window.said.push(text); },
    cancel: () => window.stops++,
  } });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
}

test('an admitted Chrome guest receives a member reading once and stops on interruption', { skip: !channel, timeout: 75_000 }, async (t) => {
  const relay = await startRelay();
  const link = Promise.withResolvers();
  const browser = await guestBrowser();
  const seen = { asked: [], errors: [] };
  let member, host, guestId;
  const call = { conversationId: 'company', callId: 'meeting' };
  const side = guestReadingSide(call);
  t.after(async () => {
    if (guestId) side.open(guestId, null);
    await browser.close(); host?.close(); await relay.close();
  });
  const me = 'member01';
  host = await hostGuests({
    ready: link.resolve, guests(list) { guestId = list.find((g) => g.state === 'in')?.id; },
    line() {}, relay() {}, ended() {},
    signal(from, to, data) {
      if (to === me) void member.evaluate(([id, signal]) => window.memberAudio.receive(id, signal), [from, data]);
    },
  }, relay.url);
  const url = await link.promise;
  member = await openGuest(browser, relay, url, {}, seen, [local]);
  const guest = await openGuest(browser, relay, url, {}, seen, [local]);
  await member.exposeFunction('sendSignal', (to, signal) => host.signal(me, to, signal));
  await member.evaluate(async () => {
    const { PeopleAudio } = await import('/meet/ui/chat/call/people-audio.js');
    window.memberAudio = new PeopleAudio({
      peer: () => new RTCPeerConnection({ iceServers: [] }),
      mic: () => navigator.mediaDevices.getUserMedia({ audio: true }),
      play() {}, send: window.sendSignal,
      side: { open(id, send) { window.sendLine = send; }, message() {} },
    });
  });
  await guest.getByLabel('Your name', { exact: true }).fill('Jo');
  await guest.getByRole('button', { name: 'Join', exact: true }).click();
  await guest.getByText('Waiting to be let in', { exact: true }).waitFor();
  host.direct(true);
  await until('admitted', () => guestId, Boolean);
  await member.evaluate(([me, id]) => window.memberAudio.update(me, [{ id, name: 'Jo' }]), [me, guestId]);
  host.people([{ id: me, name: 'Kim', media: true }]);
  await member.waitForFunction(() => !!window.sendLine);
  const sent = [];
  side.open(guestId, (frame) => {
    sent.push(member.evaluate((text) => window.sendLine(text), frame));
    return true;
  });
  const line = { ...call, row: 'row1', text: 'Ready now.' };
  const cut = beginGuestReading(line);
  const duplicate = beginGuestReading(line);
  await guest.waitForFunction(() => window.said.length);
  await until('two copies on the wire', () => sent.length, (n) => n === 2);
  duplicate(false);
  cut(true);
  await guest.waitForFunction(() => window.stops);
  assert.deepEqual(await Promise.all(sent), [true, true, true]);
  assert.deepEqual(await guest.evaluate(() => [window.said, window.stops]), [['Ready now.'], 1]);
  assert.deepEqual(seen.errors, []);
});
