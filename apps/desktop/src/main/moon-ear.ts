// Moonwalk's ear on the PC: hears the person while they speak. The live line gives the words one by one as they fall; what counts in the
// end is the whole sentence read at once, because heard in one go it is understood best. Each stands in for the other: without the line
// the sentence so far is read once a second, and without an answer to the whole sentence the line's words count. The phone does the same (MoonEar.java).
// A pause ends a part; a short one is enough where the line's words are a finished command (runtime moonwalk/cut.ts says so).
// Owns: where a part begins and ends. Never: the microphone (moon-page.ts), the connection (runtime voice/live-hearing.ts), what the words mean (moon-talk.ts).

/** The live line as the ear sees it; its words come back through MoonEar.heard. */
export interface MoonLine {
  up(): boolean;
  sound(samples: Float32Array): void;
  /** What was sent since the last end is one piece. */
  end(): void;
  /** It took sound and gave no words: a new connection, please. */
  dead(): void;
}

/** How words came, for the job's log (moonwalk.heard): never the words. `firm`: ms from the end of the speech until they stood. */
export interface MoonHow { way: 'line' | 'pieces' | 'typed'; read?: 'whole' | 'line'; firm?: number }

export interface MoonEarDeps {
  line?: MoonLine;
  /** Samples at 16 kHz to words. `before`: what was said just before. `live`: the sentence is still being spoken. */
  hear(samples: Float32Array, before: string, live: boolean): Promise<string>;
  /** The sentence as far as it is heard. It still grows and changes: nothing is pressed on it. */
  live(words: string): void;
  /** A finished part; '' when it held no words. */
  part(words: string, how: MoonHow): void;
  /** A finished part could not be read. */
  unheard(): void;
  wait?(ms: number): Promise<void>;
}

export interface MoonEar {
  /** The next samples of the microphone, 16 kHz mono. */
  sound(samples: Float32Array): void;
  /** The line's words for its nth piece (from 0 since it was opened): all of them so far. */
  heard(piece: number, words: string): void;
  /** The words `live` told are a finished command once they fall silent for so many ms. Void as soon as they speak on. */
  over(words: string, ms: number): void;
  /** The line is gone; the next one counts from 0. */
  lost(): void;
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
  const HINT = 128 * MS, OPEN = 1000 * MS, FLOWS = 1500 * MS, LATE_MS = 2000; // HINT: a pause worth reading at once while the line gives the words
  // Words that end like this go on after a breath.
  const GOES_ON = /(?:[,;:–-]|(?:^|[^\p{L}])(?:und|oder|aber|dann|dass|weil|wenn|mit|auf|in|im|am|zu|zum|zur|bei|von|vom|für|nach|der|die|das|den|dem|ein|eine|einen|and|or|but|then|that|because|if|with|at|to|for|from|the|a|of|äh|ähm|uh|um))[.…\s]*$/iu;
  const FLOORS = 156, WORD = 5, TRIES = 3, AGAIN_MS = 500, BEFORE = 2000;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  let held = new Float32Array(16 * 16_000), size = 0, framed = 0; // framed: so far it was looked at
  let marks: number[] = []; // where the frames with a voice end
  let levels: number[] = [];
  let x1 = 0, y1 = 0, x2 = 0, y2 = 0; // two high-passes at 100 Hz: hum and table knocks are no voice
  let take = 0, asked = 0, resting = 0, before = '', busy = false, closed = false;
  type Part = { take: number; to: number; sound: Float32Array; piece: number; up: boolean; words: string; spoken: number }; // piece, words: on the line; -1 without it. up: the line was there, also for a part cut in the middle
  let seen: { take: number; to: number; words: string } | undefined; // the last reading of a sentence so far
  const parts: Part[] = [], reads: Array<{ take: number; to: number; done: Promise<string | undefined> }> = [];
  let shown = '', done: { flow: string; pause: number } | undefined; // done: after this pause the line's words are a finished command
  let piece = 0, open = false, sent = 0, flow = '', clock = 0, fell = 0, mute = 0; // flow: the line's words now; fell: when the last one came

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
    sent = Math.max(0, sent - n);
    asked = 0;
    take++;
  };
  const finish = (end: number, voice: number): void => {
    const past = voice === Infinity; // cut in the middle: the line has heard past the cut, so only the reading counts and the line gets the rest again
    const spoken = Date.now() - (framed - Math.min(voice, end)) / MS; // when the speech in it ended
    parts.push({ take, to: voice, sound: held.slice(0, end), piece: open && !past ? piece : -1, up: open, words: flow, spoken });
    if (open) { piece++; deps.line!.end(); }
    open = false;
    flow = '';
    done = undefined;
    drop(end);
    sent = 0;
  };
  const flows = (): boolean => open && !!flow && clock - fell < FLOWS;
  /** Once there is a word, the line gets everything up to the end of the part, short pauses too. */
  const pour = (): void => {
    if (!open && marks.length >= WORD && deps.line?.up()) { open = true; fell = clock; }
    if (open && framed > sent) { deps.line!.sound(held.slice(sent, framed)); sent = framed; }
  };
  /** What is said and not finished yet: a part still being read stays in sight while the next one begins. */
  const show = (now: string): void => {
    const all = [...parts.map((part) => part.words.trim()), now.trim()].filter(Boolean).join(' ');
    if (all) deps.live(shown = all);
  };
  const readTo = (at: number, to: number): string | undefined => seen?.take === at && seen.to >= to + HINT / 2 ? seen.words : undefined;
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
  /** The pause that ends this part. A word still on its way counts: they spoke after the line's newest one. */
  const pause = (last: number): number => {
    if (GOES_ON.test(readTo(take, last) ?? flow)) return OPEN;
    return open && done?.flow === flow && clock - fell <= framed - last + HINT ? done.pause : PAUSE;
  };
  const look = (): void => {
    const last = marks.at(-1) ?? 0;
    if (!marks.length || (marks.length < WORD && framed - last >= PAUSE)) {
      if (framed > LEAD) drop(framed - LEAD); // nothing said: only the breath before the next word stays
    } else if (framed - last >= pause(last) || (framed >= LONG && framed - last >= TAIL)) finish(last + TAIL, last);
    else if (framed >= (open ? 2 * LONG : LONG)) finish(quietest(), Infinity); // what was read so far goes past the cut
  };
  /** The sentence so far is worth reading again: a second went by, or a pause begins that may be its end. */
  const wanted = (): boolean => {
    const last = marks.at(-1) ?? 0;
    if (flows()) return framed - last >= HINT && last > asked - HINT;
    return marks.length >= WORD && last > asked - TAIL && (framed - asked >= EVERY || (framed - last >= TAIL && framed - asked >= SOON));
  };

  /** Reads the sentence so far, beside whatever is still being read: its end must not wait for an older question. */
  const peek = (): void => {
    if (closed || reads.length > 3 || reads.filter((one) => one.take === take).length > (flows() ? 1 : 0) || !wanted()) return;
    const at = take, to = asked = framed;
    const one = { take: at, to, done: deps.hear(held.slice(0, to), before, true).then((said) => {
      const words = said.trim();
      if (!seen || seen.take < at || (seen.take === at && seen.to < to)) seen = { take: at, to, words };
      if (!closed && at === take && words && !flows()) show(words);
      return words;
    }).catch(() => undefined).finally(() => { reads.splice(reads.indexOf(one), 1); peek(); }) };
    reads.push(one);
  };
  const whole = async (part: Part): Promise<string | undefined> => {
    let words = readTo(part.take, part.to); // read already, to its end
    words ??= await reads.find((one) => one.take === part.take && one.to >= part.to + HINT / 2)?.done;
    for (let n = 0; words === undefined && n < TRIES && !closed; n++) {
      if (n) await wait(AGAIN_MS);
      try { words = (await deps.hear(part.sound, before, false)).trim(); } catch { /* once more */ }
    }
    return words;
  };
  const read = async (part: Part): Promise<void> => {
    let own = false; // the line's words count
    const told = (): string | undefined => { const line = part.words.trim(); own = !!line; return line || undefined; };
    const best = whole(part), ways = [best];
    if (part.piece >= 0) ways.push(wait(LATE_MS).then(() => told() ?? best));
    let words = await Promise.race(ways);
    words ??= told();
    if (closed) return;
    if (part.piece >= 0) mute = part.words || !words ? 0 : mute + 1;
    if (mute > 1) { mute = 0; deps.line?.dead(); }
    if (words === undefined) { deps.unheard(); return; }
    if (words) before = `${before} ${words}`.trim().slice(-BEFORE);
    deps.part(words, { way: part.up ? 'line' : 'pieces', read: own ? 'line' : 'whole', firm: Math.max(0, Math.round(Date.now() - part.spoken)) });
  };
  const work = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try { for (let part = parts[0]; part && !closed; part = parts[0]) { await read(part); parts.shift(); if (!closed) show(flow); } } finally { busy = false; }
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
        clock += FRAME;
        if (loud) marks.push(framed);
        pour();
        look();
      }
      peek();
      void work();
    },
    heard(n, words) {
      const told = parts.find((part) => part.piece === n);
      if (closed || (!told && (!open || n !== piece || words === flow))) return;
      if (told) told.words = words; else { flow = words; fell = clock; }
      show(flow);
    },
    over(words, ms) { if (!closed && open && flow && words === shown) done = { flow, pause: Math.max(TAIL, Math.min(PAUSE, ms * MS)) }; },
    lost() {
      for (const part of parts) { part.piece = -1; part.up = false; }
      piece = sent = 0;
      open = false;
      flow = '';
    },
    speaking: () => !closed && (marks.length >= WORD || parts.length > 0),
    rest() { resting = REST; },
    close() { closed = true; parts.length = 0; marks = []; open = false; size = framed = 0; },
  };
}
