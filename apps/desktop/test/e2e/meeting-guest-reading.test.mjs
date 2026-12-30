// Real Chrome meeting page and WebRTC member link. Observe the handoff to synthesis, not audible sound.
// No live provider, public relay, machine voices or built application needed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { beginGuestReading, guestReadingSide } from '../../src/ui/chat/call/guest-reading.ts';
import { channel, guestBrowser, openGuest, openHost, until } from './lib/guest-rig.mjs';
import { localRelays } from './lib/local-relays.mjs';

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
  const relays = await localRelays();
  const browser = await guestBrowser();
  const seen = { asked: [], errors: [] };
  let guestId;
  const call = { conversationId: 'company', callId: 'meeting' };
  const side = guestReadingSide(call);
  t.after(async () => {
    if (guestId) side.open(guestId, null);
    await browser.close(); await relays.close();
  });
  const me = 'member01';
  // Direct admission needs WebRTC on both sides. The member hosts the meeting in its browser.
  const member = await openHost(browser, relays, seen, [local]);
  const url = await member.evaluate(async (me) => {
    const { hostGuests } = await import('/meet/3/ui/meeting/guest-link.js');
    const link = Promise.withResolvers();
    window.host = await hostGuests({
      ready: link.resolve, guests(list) { window.guestId = list.find((g) => g.state === 'in')?.id; },
      line() {}, relay() {}, ended: link.reject,
      signal(from, to, data) {
        if (to === me) void window.memberAudio.receive(from, data);
      },
    }, window.guestRpc, { door: 'meeting', make: true });
    const { PeopleAudio } = await import('/meet/3/ui/chat/call/people-audio.js');
    window.memberAudio = new PeopleAudio({
      peer: () => new RTCPeerConnection({ iceServers: [] }),
      mic: () => navigator.mediaDevices.getUserMedia({ audio: true }),
      play() {}, send: async (to, signal) => window.host.signal(me, to, signal),
      side: { open(id, send) { window.sendLine = send; }, message() {} },
    });
    return link.promise;
  }, me);
  const guest = await openGuest(browser, relays.side(), url, {}, seen, [local]);
  await guest.getByLabel('Your name', { exact: true }).fill('Jo');
  await guest.getByRole('button', { name: 'Join', exact: true }).click();
  await guest.getByText('Waiting to be let in', { exact: true }).waitFor();
  await member.evaluate(() => window.host.direct(true));
  guestId = await until('admitted', () => member.evaluate(() => window.guestId), Boolean);
  await member.evaluate(([me, id]) => window.memberAudio.update(me, [{ id, name: 'Jo' }]), [me, guestId]);
  await member.evaluate((id) => window.host.people([{ id, name: 'Kim', media: true }]), me);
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
