// Moonwalk's ear on the PC: hears the person while they speak. The sentence so far comes about once a second; at a short pause, or
// after some seconds without one, it is a finished part.
// Owns: where a part begins and ends, and one hearing at a time. Never: the microphone (moon-page.ts), what the words mean (moon-talk.ts).

export interface MoonEarDeps {
  /** Samples at 16 kHz to words. `before`: what was said just before. `live`: the sentence is still being spoken. */
  hear(samples: Float32Array, before: string, live: boolean): Promise<string>;
  /** The sentence as far as it is heard. */
  live(words: string): void;
  /** A finished part; '' when it held no words. */
  part(words: string): void;
  /** A finished part could not be read. */
  unheard(): void;
  wait?(ms: number): Promise<void>;
}

export interface MoonEar {
  /** The next samples of the microphone, 16 kHz mono. */
  sound(samples: Float32Array): void;
  /** Someone speaks, or a part of theirs is still being read. */
  speaking(): boolean;
  /** Keys are being pressed: their clicks are no speech. */
  rest(): void;
  close(): void;
}

/** Self-contained: the page carries it as text (Function.toString). */
export function moonEar(deps: MoonEarDeps): MoonEar {
  const MS = 16, FRAME = 512; // samples in a millisecond; 32 ms
  const PAUSE = 600 * MS, EVERY = 1000 * MS, SOON = 500 * MS, LONG = 6000 * MS, CUT = 2000 * MS, TAIL = 200 * MS, LEAD = 300 * MS, REST = 1000 * MS;
  const FLOORS = 156, WORD = 5, TRIES = 3, AGAIN_MS = 500, BEFORE = 2000;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  let held = new Float32Array(16 * 16_000), size = 0, framed = 0; // framed: so far it was looked at
  let marks: number[] = []; // where the frames with a voice end
  let levels: number[] = [];
  let x1 = 0, y1 = 0, x2 = 0, y2 = 0; // two high-passes at 100 Hz: hum and table knocks are no voice
  let take = 0, asked = 0, resting = 0, before = '', busy = false, closed = false;
  let seen: { take: number; to: number; words: string } | undefined; // the last live words
  const parts: Array<{ take: number; to: number; sound: Float32Array }> = [];

  const level = (from: number): number => {
    let sum = 0;
    for (let i = from; i < from + FRAME; i++) {
      const x = held[i]!;
      const a = 0.9615 * (y1 + x - x1);
      x1 = x; y1 = a;
      const b = 0.9615 * (y2 + a - x2);
      x2 = a; y2 = b;
      sum += b * b;
    }
    return Math.sqrt(sum / FRAME);
  };
  const voiced = (now: number): boolean => {
    if (now === 0) return false; // silence of our own making says nothing about the room
    levels.push(now);
    if (levels.length > FLOORS) levels.shift();
    const floor = levels.length < 16 ? Math.min(now, 0.005) : Math.min(0.025, [...levels].sort((a, b) => a - b)[Math.floor(levels.length / 5)]!);
    return now >= Math.max(0.004, floor * 2.2);
  };
  const drop = (n: number): void => {
    held.copyWithin(0, n, size);
    size -= n;
    framed = Math.max(0, framed - n);
    marks = marks.filter((mark) => mark > n).map((mark) => mark - n);
    asked = 0;
    take++;
  };
  const finish = (end: number, voice: number): void => {
    parts.push({ take, to: voice, sound: held.slice(0, end) });
    drop(end);
  };
  /** The quietest moment of the last two seconds: there a long sentence is cut. */
  const quietest = (): number => {
    let best = framed, low = Infinity;
    for (let at = Math.max(0, framed - CUT); at + FRAME <= framed; at += FRAME / 2) {
      let sum = 0;
      for (let i = at; i < at + FRAME; i++) sum += held[i]! * held[i]!;
      if (sum < low) { low = sum; best = at + FRAME / 2; }
    }
    return best;
  };
  const look = (): void => {
    const last = marks.at(-1) ?? 0;
    if (!marks.length || (marks.length < WORD && framed - last >= PAUSE)) {
      if (framed > LEAD) drop(framed - LEAD); // nothing said: only the breath before the next word stays
    } else if (framed - last >= PAUSE) finish(last + TAIL, last);
    else if (framed >= LONG) { const at = quietest(); finish(at, at); }
  };
  /** The sentence so far is worth reading again: a second went by, or a pause begins that may be its end. */
  const wanted = (): boolean => {
    const last = marks.at(-1) ?? 0;
    return marks.length >= WORD && last > asked - TAIL && (framed - asked >= EVERY || (framed - last >= TAIL && framed - asked >= SOON));
  };

  const read = async (part: { take: number; to: number; sound: Float32Array }): Promise<void> => {
    let words: string | undefined = seen?.take === part.take && seen.to >= part.to + TAIL / 2 ? seen.words : undefined; // read already, to its end
    for (let n = 0; words === undefined && n < TRIES && !closed; n++) {
      if (n) await wait(AGAIN_MS);
      try { words = (await deps.hear(part.sound, before, false)).trim(); } catch { /* once more */ }
    }
    if (closed) return;
    if (words === undefined) { deps.unheard(); return; }
    if (words) before = `${before} ${words}`.trim().slice(-BEFORE);
    deps.part(words);
  };
  const work = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      while (!closed) {
        const part = parts[0];
        if (part) { await read(part); parts.shift(); continue; }
        if (!wanted()) break;
        const at = take, to = asked = framed;
        try {
          const words = (await deps.hear(held.slice(0, to), before, true)).trim();
          seen = { take: at, to, words };
          if (!closed && at === take && words) deps.live(words);
        } catch { /* the finished part is read again */ }
      }
    } finally { busy = false; }
  };

  return {
    sound(samples) {
      if (closed) return;
      if (size + samples.length > held.length) {
        const wider = new Float32Array((size + samples.length) * 2);
        wider.set(held.subarray(0, size));
        held = wider;
      }
      if (resting > 0) { held.fill(0, size, size + samples.length); resting -= samples.length; } else held.set(samples, size);
      size += samples.length;
      while (size - framed >= FRAME) {
        const loud = voiced(level(framed));
        framed += FRAME;
        if (loud) marks.push(framed);
        look();
      }
      void work();
    },
    speaking: () => !closed && (marks.length >= WORD || parts.length > 0),
    rest() { resting = REST; },
    close() { closed = true; parts.length = 0; marks = []; size = framed = 0; },
  };
}
