// The ring tone as this page sounds it: the shared samples (shared/model/ringtone.ts) looped on the audio timeline, no JS
// interval. A ring plays the person's tone until its end; Settings › Preferences plays a tone once when it is chosen. At most
// one sounds at a time, and a ring always goes first: choosing a tone meanwhile changes the ring itself.
// Owns: the one tone sounding on this page. Never: decides when a call rings or with which tone (call-notices.ts).

import { CHIME_PERIOD_S, CHIME_RATE, DEFAULT_RINGTONE, renderChime, ringGain, type RingtoneName } from '../../../shared/model/ringtone.ts';

let tone: { context: AudioContext; until: number; volume: number | undefined; name: RingtoneName; once: boolean } | null = null;

function close(): void {
  const playing = tone;
  tone = null;
  if (playing) void playing.context.close().catch(() => undefined);
}

function play(until: number, volume: number | undefined, name: RingtoneName, once: boolean): void {
  close();
  const seconds = (until - Date.now()) / 1000;
  if (seconds <= 0 || typeof AudioContext === 'undefined' || volume === 0) return;
  try {
    const context = new AudioContext();
    void context.resume?.().catch(() => undefined);
    const samples = renderChime(CHIME_RATE, name);
    const buffer = context.createBuffer(1, samples.length, CHIME_RATE);
    buffer.copyToChannel(samples, 0);
    const start = context.currentTime + 0.05;
    const end = start + seconds;
    // the agent's volume; the last 30 ms fade, so a phrase cut by the ring's end does not click
    const gain = context.createGain();
    gain.gain.setValueAtTime(ringGain(volume), start);
    gain.gain.setValueAtTime(ringGain(volume), Math.max(start, end - 0.03));
    gain.gain.linearRampToValueAtTime(0, end);
    gain.connect(context.destination);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(gain);
    source.onended = () => { if (tone?.context === context) close(); };
    source.start(start);
    source.stop(end);
    tone = { context, until, volume, name, once };
  } catch {
    tone = null; // no audio here: the line and the OS notice still ring
  }
}

/** A ring's tone until `until`, at the agent's volume (chat.call; absent = full). */
export function playRing(until: number, volume: number | undefined, name: RingtoneName = DEFAULT_RINGTONE): void {
  if (tone && !tone.once && tone.until === until && tone.volume === volume && tone.name === name) return;
  play(until, volume, name, false);
}

/** No call rings here (any more); a tone being tried out plays on to its end. */
export function stopRing(): void {
  if (!tone?.once) close();
}

/** Plays a tone once, for who chooses it; while a call rings, the ring is what they hear. */
export function tryTone(name: RingtoneName): void {
  if (!tone || tone.once) play(Date.now() + CHIME_PERIOD_S * 1000, undefined, name, true);
}
