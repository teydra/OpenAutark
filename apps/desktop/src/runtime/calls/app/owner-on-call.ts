// The owner in the meeting of a phone call their AI talks on: each of their devices there hears the caller and the AI, and both hear
// the owner. The devices reach the Audio Port's leg as they reach any device of a meeting (calls.signal); this is who answers
// there: one connection per device, and a mixer that gives everybody the others' sound. Nobody in: the two go straight through.
// Who may: call-peer.ts callPeers, asked at every signal and once a second.
// Owns: those connections and the mixer. Never: the phone's line (line.ts), the voice's own leg, or who may join.

import type { RuntimeServices } from '../../contracts.ts';
import { AUDIO_PORT_LEG, type CallSignal } from '../../../shared/model/call.ts';
import { rtcStun } from '../../devices/rendezvous/rtc.ts';
import { RuntimeLeg } from '../audio-port/rtc-leg.ts';
import { callPeers, sendSignal, type LiveLegs } from '../call-peer.ts';

const FRAME_MS = 20;
const FRAME = 480; // samples of 24 kHz in 20 ms
/** After a gap a side is heard again once it holds this much: what comes late then leaves no new one. */
const LEAD = 3 * FRAME;
/** What waits longer than this is dropped, oldest first: a call stays live. */
const MOST = 15 * FRAME;
/** After a stall at most this many frames are made up (500 ms). */
const MAX_BURST = 25;
const SILENCE = new Uint8Array(FRAME * 2);

/** What one side said and nobody heard yet. */
class Side {
  private held = new Int16Array(0);
  private flowing = false;

  push(pcm: Uint8Array): void {
    const more = new Int16Array(Uint8Array.from(pcm).buffer, 0, pcm.byteLength >> 1);
    const all = new Int16Array(this.held.length + more.length);
    all.set(this.held);
    all.set(more, this.held.length);
    this.held = all.length > MOST ? all.slice(-MOST) : all;
  }

  next(): Int16Array | undefined {
    this.flowing = this.held.length >= (this.flowing ? FRAME : LEAD);
    if (!this.flowing) return undefined;
    const frame = this.held.slice(0, FRAME);
    this.held = this.held.slice(FRAME);
    return frame;
  }
}

/** Their sum, or undefined when none of them has sound now. */
function mix(frames: Array<Int16Array | undefined>): Uint8Array | undefined {
  const sound = frames.filter((frame) => frame !== undefined);
  if (!sound.length) return undefined;
  const sum = new Int16Array(FRAME);
  for (let i = 0; i < FRAME; i++) sum[i] = Math.max(-32_768, Math.min(32_767, sound.reduce((all, frame) => all + frame[i]!, 0)));
  return new Uint8Array(sum.buffer);
}

export interface OwnerOnCall { caller(pcm: Uint8Array): void; ai(pcm: Uint8Array): void; close(): void }

export function ownerOnCall(s: RuntimeServices, log: LiveLegs, call: { conversationId: string; callId: string }, to: { voice(pcm: Uint8Array): void; phone(pcm: Uint8Array): void }): OwnerOnCall {
  const { conversationId, callId } = call;
  const devices = new Map<string, { leg: RuntimeLeg; side: Side; in: boolean }>();
  let caller = new Side(), ai = new Side();
  let clock: ReturnType<typeof setInterval> | undefined;

  const around = () => callPeers(s, conversationId, callId, AUDIO_PORT_LEG, log);
  const out = (id: string, leg = devices.get(id)?.leg) => {
    if (!leg || devices.get(id)?.leg !== leg) return; // another connection of that device took its place
    devices.delete(id);
    leg.close();
    if (![...devices.values()].some((device) => device.in)) { clearInterval(clock); clock = undefined; }
  };
  const frame = () => {
    const callerSaid = caller.next(), aiSaid = ai.next();
    const owners = [...devices.values()].filter((device) => device.in).map((device) => ({ device, said: device.side.next() }));
    const said = owners.map((owner) => owner.said);
    const voice = mix([callerSaid, ...said]), phone = mix([aiSaid, ...said]);
    if (voice) to.voice(voice);
    if (phone) to.phone(phone);
    for (const { device } of owners) device.leg.send(mix([callerSaid, aiSaid, ...owners.filter((other) => other.device !== device).map((other) => other.said)]) ?? SILENCE);
  };
  const run = () => {
    if (clock) return;
    caller = new Side(), ai = new Side();
    const start = performance.now();
    let slot = 0;
    // counted from the clock: a 20 ms timer fires about every 35 ms on Windows
    clock = setInterval(() => {
      const due = Math.floor((performance.now() - start) / FRAME_MS), before = slot;
      for (slot = Math.max(slot, due - MAX_BURST); slot < due; slot++) frame();
      if (Math.floor(before / 50) === Math.floor(slot / 50)) return;
      const { peers } = around();
      for (const id of [...devices.keys()]) if (!peers.some((peer) => peer.id === id)) out(id);
    }, FRAME_MS);
    clock.unref();
  };

  const greet = async (id: string): Promise<void> => {
    out(id);
    const side = new Side();
    const leg = new RuntimeLeg({ stun: rtcStun(s.settings.get().devices) ?? [], onAudio: (pcm) => side.push(pcm), onClosed: () => out(id, leg) });
    devices.set(id, { leg, side, in: false });
    const sdp = await leg.offer();
    if (devices.get(id)?.leg !== leg) return;
    if (!await sendSignal(s, conversationId, callId, AUDIO_PORT_LEG, id, { op: 'offer', sdp }, log)) out(id, leg);
  };
  const answered = async (id: string, sdp: string): Promise<void> => {
    const device = devices.get(id);
    if (!device || device.in) return;
    await device.leg.answer(sdp);
    if (devices.get(id) !== device) return;
    device.in = true;
    for (let i = 0; i < LEAD / FRAME; i++) device.leg.send(SILENCE); // both ends count from the clock: this much keeps the two apart
    run();
    s.log.info('app call: the owner is on the line', { meetingId: conversationId, callId });
  };
  const signal = (from: string, data: CallSignal) => {
    if (data.op === 'bye') return out(from);
    // a device that offers gets this side's offer instead, which its page always answers: only this one fits the telephone codec
    const act = data.op === 'answer' ? answered(from, data.sdp) : data.op === 'stop' ? undefined : greet(from);
    void act?.catch((error: unknown) => { s.log.warn('app call: a device of the owner did not reach the line', { callId, error: String(error) }); out(from); });
  };
  const off = s.bus.on('calls.signal', ({ callId: id, from, to: leg, data }) => {
    if (id !== callId) return;
    const { me, peers } = around();
    if (leg === me && peers.some((peer) => peer.id === from)) signal(from, data);
  });

  return {
    caller: (pcm) => { if (clock) caller.push(pcm); else to.voice(pcm); },
    ai: (pcm) => { if (clock) ai.push(pcm); else to.phone(pcm); },
    close: () => { off(); for (const id of [...devices.keys()]) out(id); },
  };
}
