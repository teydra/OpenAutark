// Moonwalk's ear on the PC: hears the person while they speak. The live line hears them without a break, pauses too, and only its text is cut
// into parts: sound cut at a pause loses the words around the cut and the sense that makes them clear. A pause ends a part once the words
// stand still: how long that takes the ear learns from how late the line's last words came.
// Without the line, or where it has no words for what was said, the sound since the last part is read with the sound before it in front,
// and only the words that are new count. The phone does the same (MoonEar.java).
// Owns: where a part begins and ends. Never: the microphone (moon-page.ts), the connection (runtime voice/live-hearing.ts), what the words mean (moon-talk.ts).

/** The live line as the ear sees it; its words come back through MoonEar.heard. */
export interface MoonLine {
  up(): boolean;
  sound(samples: Float32Array): void;
  /** What was sent since the last end is one piece. Told after a long silence only, never at a pause. */
  end(): void;
  /** It took sound and gave no words: a new connection, please. */
  dead(): void;
}

/** How words came, for the job's log (moonwalk.heard): never the words. `firm`: ms from the end of the speech until they stood;
 *  `late`: until the line's last word came (0: it was there already). */
export interface MoonHow { way: 'line' | 'pieces' | 'typed'; read?: 'whole' | 'line'; firm?: number; late?: number }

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
  /** How late the line's last words came lately, in ms, newest last. The ear fills it; whoever keeps it hands it to the next ear. */
  lags?: number[];
}

export interface MoonEar {
  /** The next samples of the microphone, 16 kHz mono. */
  sound(samples: Float32Array): void;
  /** The line's words for its nth piece (from 0 since it was opened): all of them so far. */
  heard(piece: number, words: string): void;
  /** The line is gone; the next one counts from 0. */
  lost(): void;
  /** Someone speaks, or a part of theirs is not out yet. */
  speaking(): boolean;
  /** Keys are being pressed: their clicks are no speech. */
  rest(): void;
  close(): void;
}

/** Self-contained: the page carries it as text (Function.toString). */
export function moonEar(deps: MoonEarDeps): MoonEar {
  const MS = 16, FRAME = 512; // samples in a millisecond; 32 ms
  const PAUSE = 600 * MS, EVERY = 1000 * MS, SOON = 500 * MS, LONG = 6000 * MS, CUT = 2000 * MS, TAIL = 200 * MS, LEAD = 300 * MS, REST = 1000 * MS;
  const HINT = 128 * MS, OPEN = 1000 * MS, LATE_MS = 2000;
  // On the line. SETTLE: so long without a new word, and the words stand. STALL: they spoke for so long and no word came. LATE: a word so long
  // after the last voice was never said. HUSH: so much silence ends a piece; BREAK is enough once the piece holds FULL.
  // How long a silence after the voice before the line's words stand (lastWord): its last word comes late, Deepgram's by 200-365 ms, OpenAI's by 400-500 ms.
  // So: the second highest lateness of the last ORDERS, one outlier aside, and SPARE. It starts at 750 ms, as if each had come after USUAL.
  // Never under SOONEST: a shorter pause is a breath within a sentence. Never over LATEST: a line gone bad must not hold up every order, and STALL is near.
  const ORDERS = 8, USUAL = 500, SPARE = 250, SOONEST = 600, LATEST = 1250;
  const SETTLE = 250 * MS, STALL = 1500 * MS, LATE = 2000 * MS, HUSH = 8000 * MS, BREAK = 1500 * MS, FULL = 60_000 * MS;
  const NEAR = 8000 * MS, APART = 3000 * MS; // a reading holds up to NEAR of sound, the part itself included; after APART something new begins
  // Words that end like this go on after a breath.
  const GOES_ON = /(?:[,;:–-]|(?:^|[^\p{L}])(?:und|oder|aber|dann|dass|weil|wenn|mit|auf|in|im|am|zu|zum|zur|bei|von|vom|für|nach|der|die|das|den|dem|ein|eine|einen|and|or|but|then|that|because|if|with|at|to|for|from|the|a|of|äh|ähm|uh|um))[.…\s]*$/iu;
  // One word; in scripts that leave no space between them, one character.
  const WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}])[\p{L}\p{N}\p{M}])+/gu;
  const FLOORS = 156, WORD = 5, TRIES = 3, AGAIN_MS = 500, BEFORE = 2000;
  const NONE = new Float32Array(0);
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  let held = new Float32Array(16 * 16_000), size = 0, framed = 0; // framed: so far it was looked at
  let marks: number[] = []; // where the frames with a voice end
  let levels: number[] = [];
  let x1 = 0, y1 = 0, x2 = 0, y2 = 0; // two high-passes at 100 Hz: hum and table knocks are no voice
  let take = 0, asked = 0, resting = 0, before = '', busy = false, closed = false;
  type Said = { raw: string; joined: boolean }; // joined: with the words of the sound in front
  // say: the line's words, final; without it the sound is read, and words (the line's so far) stand in when that fails.
  // piece, given: where those words stand on the line, -1 when no more come. alone: nothing was said just before.
  type Part = { say?: string; words: string; take: number; to: number; sound: Float32Array; front: Float32Array; alone: boolean; piece: number; given: string; up: boolean; spoken: number; late?: number };
  let seen: { take: number; to: number; said: Said } | undefined; // the last reading of a sentence so far
  const parts: Part[] = [], reads: Array<{ take: number; to: number; done: Promise<Said | undefined> }> = [];
  let near: Float32Array = NONE, old = '', ended = 0; // the sound of the parts before, the words in it, and when the last of them ended
  let piece = 0, open = false, sent = 0, poured = 0, mute = 0;
  let flow = '', given = '', text = ''; // the line's words in this piece, those a part has already, and the rest
  let clock = 0, fell = 0, spoke = 0; // samples heard in all, until the line's words last changed, until the last voice
  const lags = deps.lags ?? [];
  while (lags.length < ORDERS) lags.push(USUAL);
  let worded = 0, learned = -1; // until its newest word (a comma set later is none), and the last voice the newest lag was taken for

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

  const like = (a: string, b: string): number => (a === b ? 2 : a.length > 2 && b.length > 2 && (a.startsWith(b) || b.startsWith(a)) ? 1 : -1);
  /** What `now` holds behind the words of `known`, which it may spell differently. `same`: both begin with the same word; else `now` begins somewhere in `known`. */
  const since = (known: string, now: string, same: boolean): string => {
    const had = (known.toLowerCase().match(WORDS) ?? []).slice(same ? 0 : -60), words = [...now.matchAll(WORDS)], n = words.length;
    if (!had.length) return now;
    let row = Array.from({ length: n + 1 }, (_, j) => (same ? -j : 0));
    had.forEach((one, i) => {
      const next = [same ? -i - 1 : 0];
      for (let j = 1; j <= n; j++) next[j] = Math.max(row[j - 1]! + like(one, words[j - 1]![0].toLowerCase()), row[j]! - 1, next[j - 1]! - 1);
      row = next;
    });
    let at = 0;
    for (let j = 1; j <= n; j++) if (row[j]! > row[at]!) at = j;
    if (row[at]! < 2) at = same ? Math.min(had.length, n) : 0; // nothing in common
    return at < n ? now.slice(words[at]!.index) : '';
  };
  /** The words of a piece that no part has yet. The last one given may have been half a word: then it comes whole. */
  const rest = (had: string, now: string): string => {
    let left: string;
    if (now.startsWith(had)) {
      const half = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]+$/u.exec(had);
      left = now.slice(half && /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]/u.test(now.slice(had.length)) ? half.index : had.length);
    } else left = since(had, now, true);
    return /[\p{L}\p{N}]/u.test(left) ? left.replace(/^[\s.,;:!?…]+/u, '').trim() : '';
  };

  const lastWord = (): number => Math.max(SOONEST, Math.min(LATEST, [...lags].sort((a, b) => b - a)[1]! + SPARE)) * MS;
  /** Keeps how late the last word came, once for each time they fall silent: a word that comes after the cut corrects it. */
  const learn = (): number | undefined => {
    if (worded - spoke > LATE) return undefined;
    const late = Math.round(Math.max(0, worded - spoke) / MS);
    if (learned === spoke) lags.pop(); else lags.shift();
    lags.push(late);
    learned = spoke;
    return late;
  };
  const letters = (words: string): string => words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

  const join = (a: Float32Array, b: Float32Array): Float32Array => {
    const both = new Float32Array(a.length + b.length);
    both.set(a);
    both.set(b, a.length);
    return both;
  };
  const alone = (): boolean => !near.length || clock - framed + (marks[0] ?? framed) - ended >= APART;
  const front = (own: number): Float32Array => (alone() ? NONE : near.slice(Math.max(0, near.length - Math.max(0, NEAR - own))));
  const drop = (n: number): void => {
    held.copyWithin(0, n, size);
    size -= n;
    framed = Math.max(0, framed - n);
    marks = marks.filter((mark) => mark > n).map((mark) => mark - n);
    sent = Math.max(0, sent - n);
    asked = 0;
    take++;
  };
  /** Everything held up to `end` is a part. */
  const cut = (end: number, part: Pick<Part, 'say' | 'words' | 'to' | 'piece' | 'spoken' | 'late'>): void => {
    const sound = held.slice(0, end), first = alone(), toRead = part.say === undefined;
    parts.push({ ...part, take, sound: toRead ? sound : NONE, front: toRead ? front(end) : NONE, alone: first, given, up: open });
    near = join(first ? NONE : near, sound).slice(-NEAR);
    ended = clock - framed + end;
    drop(end);
  };
  /** The piece on the line ends; the next voice begins a new one. */
  const shut = (): void => { deps.line!.end(); piece++; open = false; sent = poured = 0; flow = given = text = ''; };
  /** A part whose sound has to be read. */
  const finish = (end: number, voice: number): void => {
    const past = voice === Infinity; // cut in the middle: the line has heard past the cut, so its further words don't count and it gets the rest again
    cut(end, { words: text, to: voice, piece: open && !past ? piece : -1, spoken: Date.now() - (framed - Math.min(voice, end)) / MS });
    if (open) shut();
  };
  /** The line's words are a part, up to `upto`; the line hears on. */
  const tell = (words: string, upto: string, end: number, late?: number): void => {
    cut(end, { say: words, words, to: end, piece: -1, spoken: Date.now() - (clock - spoke) / MS, late });
    given = upto;
    text = rest(given, flow);
    mute = 0;
  };
  /** Once there is a word, the line gets everything that follows, pauses too. */
  const pour = (): void => {
    if (!open && marks.length >= WORD && deps.line?.up()) { open = true; fell = clock; }
    if (open && framed > sent) { deps.line!.sound(held.slice(sent, framed)); poured += framed - sent; sent = framed; }
  };
  /** How long, up to `till`, the line has had something said and no word for it. */
  const waits = (till: number): number => (marks.length < WORD ? 0 : till - Math.max(fell, clock - framed + marks[0]!));
  /** What is said and not finished yet: a part still being read stays in sight while the next one begins. */
  const show = (now: string): void => {
    const all = [...parts.map((part) => part.words.trim()), now.trim()].filter(Boolean).join(' ');
    if (all) deps.live(all);
  };
  const readTo = (at: number, to: number): Said | undefined => (seen?.take === at && seen.to >= to + HINT / 2 ? seen.said : undefined);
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
  const breath = (): void => { if (framed > LEAD) drop(framed - LEAD); }; // nothing said: only the breath before the next word stays
  /** On the line: is what stands there a part? */
  const follow = (last: number): void => {
    const said = marks.length >= WORD, quiet = clock - spoke;
    if (text && !said && fell - spoke > LATE) { given = flow; text = ''; }
    if (said && (!text || waits(spoke) > STALL)) { // no words for this, or none for the end of it
      if (framed >= 2 * LONG) finish(quietest(), Infinity);
      else if (quiet >= STALL) finish(last + TAIL, last);
    } else if (text) {
      const still = clock - fell >= SETTLE && quiet >= lastWord();
      if (still && (quiet >= OPEN || framed >= LONG || !GOES_ON.test(text))) tell(text, flow, said ? last + TAIL : Math.max(0, framed - LEAD), learn());
      else if (framed >= 2 * LONG) { // not one pause: the newest word may be half of one
        const upto = flow.slice(0, Math.max(0, flow.trimEnd().lastIndexOf(' '))), words = rest(given, upto);
        tell(words || text, words ? upto : flow, quietest());
      }
    } else {
      if (!marks.length || framed - last >= PAUSE) breath();
      if (quiet >= HUSH || (quiet >= BREAK && poured >= FULL)) shut();
    }
  };
  const look = (): void => {
    const last = marks.at(-1) ?? 0, quiet = framed - last;
    if (open) follow(last);
    else if (!marks.length || (marks.length < WORD && quiet >= PAUSE)) breath();
    else if (quiet >= (GOES_ON.test(readTo(take, last)?.raw ?? '') ? OPEN : PAUSE) || (framed >= LONG && quiet >= TAIL)) finish(last + TAIL, last);
    else if (framed >= LONG) finish(quietest(), Infinity); // what was read so far goes past the cut
  };
  /** The sentence so far is worth reading (again): a second went by, or a pause begins that may be its end. Never while the line gives the words. */
  const wanted = (): boolean => {
    const last = marks.at(-1) ?? 0;
    if (open && waits(clock) < STALL) return false;
    return marks.length >= WORD && last > asked - TAIL && (framed - asked >= EVERY || (framed - last >= TAIL && framed - asked >= SOON));
  };

  const ask = async (sound: Float32Array, ahead: Float32Array, live: boolean): Promise<Said> => {
    const raw = await deps.hear(ahead.length ? join(ahead, sound) : sound, before, live);
    return { raw: raw.trim(), joined: ahead.length > 0 };
  };
  const fresh = (said: Said, known: string): string => (said.joined ? since(known, said.raw, false) : said.raw);
  /** Reads the sentence so far, beside whatever is still being read: its end must not wait for an older question. */
  const peek = (): void => {
    if (closed || reads.length > 3 || reads.some((one) => one.take === take) || !wanted()) return;
    const at = take, to = asked = framed;
    const one = { take: at, to, done: ask(held.slice(0, to), front(to), true).then((said) => {
      if (!seen || seen.take < at || (seen.take === at && seen.to < to)) seen = { take: at, to, said };
      if (!closed && at === take && (!open || waits(clock) >= STALL)) {
        const words = fresh(said, [old, ...parts.map((part) => part.words)].join(' '));
        if (words) show(words);
      }
      return said;
    }).catch(() => undefined).finally(() => { reads.splice(reads.indexOf(one), 1); peek(); }) };
    reads.push(one);
  };
  const whole = async (part: Part): Promise<Said | undefined> => {
    let said = readTo(part.take, part.to); // read already, to its end
    said ??= await reads.find((one) => one.take === part.take && one.to >= part.to + HINT / 2)?.done;
    for (let n = 0; !said && n < TRIES && !closed; n++) {
      if (n) await wait(AGAIN_MS);
      try { said = await ask(part.sound, part.front, false); } catch { /* once more */ }
    }
    return said;
  };
  const read = async (part: Part): Promise<void> => {
    if (part.alone) old = '';
    let words = part.say, own = words !== undefined; // own: the line's words count
    if (words === undefined) {
      const best = whole(part), ways = [best];
      if (part.up) ways.push(wait(LATE_MS).then(() => (part.words ? undefined : best)));
      const said = await Promise.race(ways);
      if (closed) return;
      if (said) words = fresh(said, old);
      else if (part.words) { words = part.words; own = true; }
      if (part.up) mute = part.words || !words ? 0 : mute + 1;
      if (mute > 1) { mute = 0; deps.line?.dead(); }
      if (words === undefined) { deps.unheard(); return; }
      if (said?.raw) old = said.raw;
    }
    if (own) old = `${old} ${words}`.slice(-BEFORE);
    if (words) before = `${before} ${words}`.trim().slice(-BEFORE);
    deps.part(words, { way: part.up ? 'line' : 'pieces', read: own ? 'line' : 'whole', firm: Math.max(0, Math.round(Date.now() - part.spoken)), late: part.late });
  };
  const work = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try { for (let part = parts[0]; part && !closed; part = parts[0]) { await read(part); parts.shift(); if (!closed) show(text); } } finally { busy = false; }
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
        if (loud) { marks.push(framed); spoke = clock; }
        pour();
        look();
      }
      peek();
      void work();
    },
    heard(n, words) {
      if (closed) return;
      const told = parts.find((part) => part.piece === n);
      if (told) told.words = rest(told.given, words);
      else if (!open || n !== piece || words === flow) return;
      else {
        if (letters(words) !== letters(flow)) { worded = clock; if (learned === spoke) learn(); }
        flow = words;
        text = rest(given, flow);
        fell = clock;
      }
      show(text);
    },
    lost() {
      if (closed) return;
      for (const part of parts) if (part.say === undefined) { part.piece = -1; part.up = false; }
      if (text && marks.length < WORD) tell(text, flow, Math.max(0, framed - LEAD)); // nothing is left to read it from
      piece = sent = poured = 0;
      open = false;
      flow = given = text = '';
      void work();
    },
    speaking: () => !closed && (marks.length >= WORD || parts.length > 0 || !!text),
    rest() { resting = REST; },
    close() { closed = true; parts.length = 0; marks = []; near = NONE; old = text = ''; open = false; size = framed = 0; },
  };
}
