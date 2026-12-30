// One agent's own voice on this device – its "mouth", opened when the runtime asks (MOUTH,
// call-voice-keys.ts) beside the leg's shared voice (media-leg.ts), which stays the call's one ear. A mouth is a second
// peer connection that only speaks: it sends a disabled clone of the microphone track (silence – it hears nobody, and the
// leg's Mute never touches it), plays on its own audio element on the same speaker and offers with calls.voiceOffer
// {agentId}. It is never muted or renewed: one that must stop is closed (MOUTH open: false). One that cannot open, loses
// its connection or whose sound no longer comes out here (playback.ts) goes and tells the runtime (calls.voiceEvents {agentId}: session.closed), so the shared voice speaks
// for the agent. The leg holds its mouths as one set (Mouths), by agent id.
// Owns: a leg's open mouths, and each one's peer connection, deaf track, audio element and level reader. Never: who speaks
// when (the runtime).

import { choiceNow } from './audio-devices.ts';
import type { LevelReader, MediaLegDeps } from './media-leg.ts';
import type { LegAudio, LegChannel, LegPeer } from './leg-peer.ts';
import { LOOK_MS, PlaybackWatch } from './playback.ts';
import type { VoiceTap } from './voice-out.ts';
import { followCallVolume } from './call-volume.ts';

/** How long an offer waits for its candidates. */
const GATHER_MS = 1_000;

/** The offer of a leg, a renewed leg and a mouth. No trickle: it goes out once gathering completes or after GATHER_MS. */
export async function offerSdp(pc: LegPeer, wait: MediaLegDeps['wait']): Promise<string> {
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  if (pc.iceGatheringState !== 'complete') {
    await Promise.race([
      new Promise<void>((resolve) => { pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve(); }; }),
      wait(GATHER_MS),
    ]);
    pc.onicegatheringstatechange = null;
  }
  return pc.localDescription?.sdp ?? offer.sdp ?? '';
}

/** The one peer teardown of a leg, a renewed leg's old connection and a mouth: its own close is no lost voice, then channel and connection close. */
export function closePeer(pc: LegPeer | null, channel?: LegChannel | null): void {
  if (pc) { pc.onconnectionstatechange = null; pc.ontrack = null; }
  try { channel?.close(); } catch { /* closed */ }
  try { pc?.close(); } catch { /* closed */ }
}

/** Playback ends: nothing more plays on the audio element. */
export function silence(audio: LegAudio | null): void {
  if (audio) { audio.pause(); audio.srcObject = null; }
}

/** The agents' own voices beside a leg's shared one. */
export class Mouths {
  private readonly legs = new Map<string, MouthLeg>();
  private readonly callId: string;
  private readonly deps: MediaLegDeps;

  constructor(callId: string, deps: MediaLegDeps) {
    this.callId = callId;
    this.deps = deps;
  }

  /** MOUTH: an agent's own voice opens beside the shared one (`mic`: the leg's microphone), or closes. One that cannot open just goes. */
  turn(agentId: string, open: boolean, mic: MediaStream | null): void {
    if (!open) { this.close(agentId); return; }
    if (this.legs.has(agentId) || !mic) return;
    const mouth: MouthLeg = new MouthLeg(this.callId, agentId, this.deps, () => this.lost(agentId, mouth));
    this.legs.set(agentId, mouth);
    void mouth.open(mic, choiceNow().output).catch(() => this.lost(agentId, mouth));
  }

  /** This device's side of a mouth failed: it goes here, and the runtime closes its session – else posts go to a voice nobody hears. */
  private lost(agentId: string, mouth: MouthLeg): void {
    if (this.legs.get(agentId) !== mouth) return; // closed already: the runtime knows
    this.close(agentId);
    void this.deps.call('calls.voiceEvents', { callId: this.callId, agentId, events: [{ type: 'session.closed', reason: 'its connection or sound on the device was lost' }] }).catch(() => undefined); // none opened: nothing to close
  }

  private close(agentId: string): void {
    const mouth = this.legs.get(agentId);
    this.legs.delete(agentId);
    mouth?.close();
  }

  closeAll(): void {
    for (const agentId of [...this.legs.keys()]) this.close(agentId);
  }

  setMic(mic: MediaStream): void {
    for (const mouth of this.legs.values()) void mouth.setMic(mic);
  }

  async sink(output: string): Promise<void> {
    await Promise.all([...this.legs.values()].map((mouth) => mouth.sink(output))); // asked at once: a newer pick never overtakes this one
  }

  /** At every meter tick: one whose sound no longer comes out here goes, and the shared voice speaks for its agent. */
  look(): void {
    for (const mouth of [...this.legs.values()]) mouth.look();
  }

  /** The loudest mouth now (none: 0). */
  level(): number {
    return Math.max(0, ...Array.from(this.legs.values(), (mouth) => mouth.level()));
  }
}

/** One agent's mouth. */
class MouthLeg {
  private readonly callId: string;
  private readonly agentId: string;
  private readonly deps: MediaLegDeps;
  private readonly lost: () => void;
  private pc: LegPeer | null = null;
  private channel: LegChannel | null = null;
  private audio: LegAudio | null = null;
  private deaf: MediaStreamTrack | null = null;
  /** Copies on their way onto the line: once it closes, the browser may never say how their swap ended. */
  private readonly coming = new Set<MediaStreamTrack>();
  /** What carries the deaf track (the browser's RTCRtpSender). */
  private sender: { replaceTrack?(track: MediaStreamTrack): Promise<void> } | null = null;
  private voice: LevelReader | null = null;
  private tap: VoiceTap | null = null;
  private closed = false;
  private readonly playback: PlaybackWatch;

  /** `lost`: its connection failed or closed by itself, or its sound stands still. */
  constructor(callId: string, agentId: string, deps: MediaLegDeps, lost: () => void) {
    this.callId = callId;
    this.agentId = agentId;
    this.deps = deps;
    this.lost = lost;
    this.playback = new PlaybackWatch({ now: deps.now, plays: (pc, audio) => !this.closed && pc.connectionState === 'connected' && !!audio.srcObject, changed: (still) => { if (still) this.lost(); }, repair: () => undefined, patience: LOOK_MS });
  }

  /** Opens beside the shared voice: `mic` the leg's microphone, `output` its speaker. Throws when it cannot. */
  async open(mic: MediaStream, output: string | undefined): Promise<void> {
    const pc = this.deps.peer();
    this.pc = pc;
    const audio = this.deps.audio();
    audio.autoplay = true;
    this.audio = audio;
    this.deaf = deafClone(mic);
    this.sender = pc.addTrack(this.deaf, mic) as MouthLeg['sender'];
    pc.ontrack = (event) => {
      const remote = event.streams[0];
      if (!remote || this.closed) return;
      audio.srcObject = remote;
      followCallVolume(audio); // at the call's level (call-volume.ts, 8-1.18)
      void audio.play().catch(() => undefined);
      this.voice = this.deps.meter(remote);
      this.tap?.off();
      this.tap = this.deps.relay?.(remote) ?? null; // the other people in the call hear this mouth too
    };
    this.channel = pc.createDataChannel('oai-events', { ordered: true }); // Live expects it
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.lost(); };
    if (output) await this.sink(output);
    const sdp = await offerSdp(pc, this.deps.wait);
    if (this.closed) return; // closed meanwhile: the runtime opens nothing for it
    const answer = await this.deps.call('calls.voiceOffer', { callId: this.callId, sdp, agentId: this.agentId });
    if (!this.closed) await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
  }

  look(): void {
    this.playback.tick(this.pc, this.audio);
  }

  /** What it plays now, for the call card's meter. */
  level(): number {
    return this.voice?.() ?? 0;
  }

  async sink(output: string): Promise<void> {
    try { await this.audio?.setSinkId?.(output); } catch { /* gone: the default (the leg forgets the choice) */ }
  }

  /** The leg's microphone changed: a deaf clone of the new one takes over, so the old device is let go. */
  async setMic(mic: MediaStream): Promise<void> {
    if (this.closed || !this.sender?.replaceTrack) return;
    const next = deafClone(mic);
    this.coming.add(next);
    try { await this.sender.replaceTrack(next); } catch { next.stop(); return; } finally { this.coming.delete(next); }
    if (this.closed) { next.stop(); return; }
    this.deaf?.stop();
    this.deaf = next;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    closePeer(this.pc, this.channel);
    for (const one of [this.deaf, ...this.coming]) one?.stop(); // a clone holds the microphone until stopped
    this.tap?.off();
    silence(this.audio);
  }
}

/** A copy of the microphone track that sends silence for good. */
function deafClone(mic: MediaStream): MediaStreamTrack {
  const track = mic.getAudioTracks()[0].clone();
  track.enabled = false;
  return track;
}
