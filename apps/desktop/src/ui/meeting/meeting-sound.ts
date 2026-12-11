// 3.1.184 (owner 10.12.2026, like Discord: "a short sound tells who came or went"): the meeting's two soft tones – join
// rises, leave falls (two notes of ~120 ms, gain ≤ 0.08) – played when the set of people in the meeting changes while this
// device is in it and its screen shows. Not for this device's own person, never more than once a second (several at once
// make one sound). Agents coming and going make no sound.
// Owns: when a tone is due and how it sounds. Never: decides who is in (the call's live state) or plays call audio.

export type MeetingCue = 'join' | 'leave';

/**
 * The tone a change of the people in calls for: null for the first sight of a meeting, for this device's own person and
 * when nothing changed; a join wins over a leave at the same moment.
 */
export function meetingCue(before: ReadonlySet<string> | null, now: ReadonlySet<string>, self: string): MeetingCue | null {
  if (!before) return null;
  if ([...now].some((id) => id !== self && !before.has(id))) return 'join';
  return [...before].some((id) => id !== self && !now.has(id)) ? 'leave' : null;
}

/** At most one tone per `gap` ms. */
export function cueGate(gap = 1000): (now: number) => boolean {
  let last = Number.NEGATIVE_INFINITY;
  return (now) => {
    if (now - last < gap) return false;
    last = now;
    return true;
  };
}

const NOTES: Readonly<Record<MeetingCue, readonly [number, number]>> = { join: [523.25, 783.99], leave: [783.99, 523.25] };
const NOTE_S = 0.12;
const GAIN = 0.07;

let context: AudioContext | undefined;

/** Plays the cue's two notes (the AudioContext pattern of chat/call/call-notices.ts); silent where there is no audio. */
export function playCue(cue: MeetingCue): void {
  if (typeof AudioContext === 'undefined') return;
  try {
    context ??= new AudioContext();
    void context.resume?.().catch(() => undefined);
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(context.destination);
    const start = context.currentTime + 0.03;
    NOTES[cue].forEach((frequency, index) => {
      const oscillator = context!.createOscillator();
      oscillator.frequency.value = frequency;
      oscillator.connect(gain);
      const at = start + index * NOTE_S;
      gain.gain.setTargetAtTime(GAIN, at, 0.012);
      gain.gain.setTargetAtTime(0, at + NOTE_S * 0.65, 0.015);
      oscillator.start(at);
      oscillator.stop(at + NOTE_S);
    });
    setTimeout(() => gain.disconnect(), 600);
  } catch {
    context = undefined; // no audio here: the tiles still show who came and went
  }
}
