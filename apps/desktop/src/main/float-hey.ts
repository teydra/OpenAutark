// "Hey Autark" on this PC: the bubble's page holds the microphone (only while this says so, with its mark on the dot) and
// hands the audio over in small pieces. Only the phone's small wake net (shared/voice/word-ear.ts) hears them, in memory.
// When it takes some for the words, that one utterance is read by this PC's own speech model (voice.hearWake: nothing is
// stored, nothing leaves the PC) and only the words "Hey Autark" at its start count (shared/voice/wake-words.ts).
// What follows is read by calls.said as on the phone: a call starts; anything else becomes the bubble's draft, which
// the person sends. Only an order to send to Tasks posts. "Moonwalk, …" starts a personal browser job. The answer to "Which one?" comes with the
// next "Hey Autark". A locked PC hears nothing.
// Owns: when the PC listens, where an utterance ends and what its words do. Never: opens a microphone, draws, or posts.

import { END_WORD, type SpokenAsk, type SpokenCommand } from '../shared/model/call-spoken.ts';
import type { MoonwalkState } from '../shared/model/moonwalk.ts';
import { pcm16Wav } from '../shared/voice/wav.ts';
import { afterWords, heardWords } from '../shared/voice/wake-words.ts';
import { WordEar } from '../shared/voice/word-ear.ts';
import type { FloatDeps, FloatView } from './float-bar-types.ts';

const RATE = 16_000;
const FRAME = 320; // 20 ms
const KEPT = 2 * RATE; // what stands before the net's answer
const GAP = 15; // quiet frames (0.3 s) that separate what was said before from the words
const NAME_FRAMES = 60; // the words themselves end at most 1.2 s before the net answers
const END_QUIET = 60; // 1.2 s of quiet end an utterance
const LONGEST = 600; // 12 s
const WAIT_SPEECH = 300; // 6 s for the request after a bare "Hey Autark"
const VOICE = 250; // the least loudness (rms of 16-bit samples) that counts as somebody speaking
const NOTE_MS = 10_000;
const ASK_MS = 60_000; // how long a question back waits for its answer
const ENDS = new RegExp(`[\\s,;:]*${END_WORD}[\\s.!?]*$`, 'i'); // the end word is no part of a draft

export interface PcEarDeps {
  /** The wake net's file. */
  net(): Uint8Array;
  /** Switched on, unlocked, the bubble out, no call, nothing being recorded. */
  allowed(): boolean;
  /** Locked or switched off: what is being read is dropped. Without it, whenever it is not allowed. */
  off?(): boolean;
  /** A take's words, by this PC's own speech model only (base64 WAV). */
  hear(wav: string): Promise<string>;
  /** What was asked for after "Hey Autark". */
  said(words: string, clear: boolean): Promise<void>;
  /** "Hey Autark" with nothing after it: it listens on (true), or no longer (false). */
  listening(on: boolean): void;
  log(line: string): void;
}

interface Frame { samples: Int16Array; voiced: boolean }

export class PcEar {
  private clear = false;
  private ear: WordEar | null = null;
  private state: 'idle' | 'taking' | 'judging' | 'following' = 'idle';
  private kept: Frame[] = []; // idle: the last KEPT samples
  private take: Frame[] = [];
  private after: Frame[] = []; // judging: what is said meanwhile
  private rest = new Int16Array(0); // samples short of a frame
  private floor = -1;
  private quiet = 0;
  private frames = 0;
  private spoke = false;
  private round = 0; // a reset drops what is still being read
  private broken = false;
  private readonly deps: PcEarDeps;

  constructor(deps: PcEarDeps) { this.deps = deps; }

  /** Audio from the page: 16 kHz mono. False: it must not listen (the page closes its microphone). */
  feed(block: Int16Array): boolean {
    if (this.broken || !this.deps.allowed()) {
      if (this.broken || this.state !== 'judging' || this.off()) this.reset(); // words already said are still read
      return false;
    }
    const all = new Int16Array(this.rest.length + block.length);
    all.set(this.rest);
    all.set(block, this.rest.length);
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) this.frame(all.slice(at, at + FRAME));
    this.rest = all.slice(at);
    return true;
  }

  /** Forgets every sample it holds. */
  reset(): void {
    if (this.state === 'following') this.deps.listening(false);
    this.round++;
    this.state = 'idle';
    this.kept = [];
    this.take = [];
    this.after = [];
    this.rest = new Int16Array(0);
    this.ear?.clear();
  }

  private frame(samples: Int16Array): void {
    const voiced = this.voiced(samples);
    const frame = { samples, voiced };
    if (this.state === 'idle') {
      this.kept.push(frame);
      if (this.kept.length > KEPT / FRAME) this.kept.shift();
      try {
        this.ear ??= new WordEar(this.deps.net());
      } catch (error) {
        this.broken = true;
        this.deps.log(`"Hey Autark" cannot listen: ${error instanceof Error ? error.message : 'error'}`);
        return;
      }
      if (!this.ear.heard(samples)) return;
      this.state = 'taking';
      this.take = this.kept.slice(start(this.kept));
      this.kept = [];
      this.quiet = 0;
      this.frames = this.take.length;
      this.spoke = true;
    } else if (this.state === 'taking') {
      this.add(frame);
      if (this.quiet >= END_QUIET || this.frames >= LONGEST) void this.judge();
    } else if (this.state === 'judging') {
      if (this.after.length < LONGEST) this.after.push(frame);
    } else {
      this.follow(frame);
    }
  }

  private voiced(samples: Int16Array): boolean {
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    const rms = Math.sqrt(sum / samples.length);
    if (this.floor < 0 || rms < this.floor) this.floor = rms;
    else if (this.state === 'idle') this.floor += (rms - this.floor) * 0.002; // the room, learnt while nobody is asked for
    return rms > Math.max(VOICE, this.floor * 3);
  }

  private add(frame: Frame): void {
    this.take.push(frame);
    this.frames++;
    this.quiet = frame.voiced ? 0 : this.quiet + 1;
    if (frame.voiced) this.spoke = true;
  }

  private follow(frame: Frame): void {
    this.add(frame);
    if (!this.spoke) {
      if (this.frames >= WAIT_SPEECH) { this.deps.listening(false); this.reset(); }
      else if (this.take.length > GAP) this.take.shift(); // only a short lead-in is kept
      return;
    }
    if (this.quiet >= END_QUIET || this.frames >= LONGEST) void this.request();
  }

  /** The utterance the net fired in: read, and only "Hey Autark" at its start counts. */
  private async judge(): Promise<void> {
    const take = this.take, round = this.round;
    this.state = 'judging';
    this.take = [];
    this.after = [];
    // No automatic job from the middle of talk, a garbled greeting, or the 12-second cut.
    const complete = this.quiet >= END_QUIET;
    const text = await this.read(take);
    if (round !== this.round) return;
    // The name on its own and "Hey Alter" are common false hits. Keep a request after a swallowed "Hey".
    if (/^[\s\p{P}]*(?:autark|hey[\s\p{P}]+alter)[\s\p{P}]*$/iu.test(text) || !heardWords(text)) {
      this.reset();
      return;
    }
    this.clear = complete && /^[\s\p{P}]*(?:hey|hei|hay|hi|hallo|herr|k)[\s\p{P}]+(?:au|o|ar)th?a(?:rk|rch)\b/iu.test(text);
    const words = afterWords(text);
    if (words) { this.reset(); await this.act(words); return; }
    if (!this.deps.allowed()) { this.reset(); return; } // taken meanwhile: it waits for no request
    const meanwhile = this.after;
    this.after = [];
    this.state = 'following';
    this.frames = this.quiet = 0;
    this.spoke = false;
    this.deps.listening(true);
    for (const frame of meanwhile) if (this.state === 'following') this.follow(frame);
  }

  private async request(): Promise<void> {
    const take = this.take, round = this.round;
    this.state = 'judging';
    this.take = [];
    const text = await this.read(take);
    if (round !== this.round) return;
    this.clear &&= this.quiet >= END_QUIET;
    this.deps.listening(false);
    this.reset();
    const words = heardWords(text) ? afterWords(text) : text;
    if (words) await this.act(words);
  }

  private off(): boolean { return this.deps.off?.() ?? !this.deps.allowed(); }

  private async read(take: Frame[]): Promise<string> {
    const samples = new Int16Array(take.length * FRAME);
    take.forEach((frame, index) => samples.set(frame.samples, index * FRAME));
    const wav = pcm16Wav([new Uint8Array(samples.buffer)]); // 16 kHz; the PCs this runs on are little-endian
    try {
      return (await this.deps.hear(Buffer.from(wav).toString('base64'))).trim();
    } catch (error) {
      this.deps.log(`"Hey Autark" could not read the words: ${error instanceof Error ? error.message : 'error'}`);
      return '';
    }
  }

  private async act(words: string): Promise<void> {
    if (this.off()) return; // locked or switched off meanwhile
    try { await this.deps.said(words, this.clear); } catch (error) { this.deps.log(`"Hey Autark" failed: ${error instanceof Error ? error.message : 'error'}`); }
  }
}

/** Where the kept audio starts: behind the last pause that lies before the words, so talk before them stays out. */
function start(kept: readonly Frame[]): number {
  let quiet = 0;
  for (let index = kept.length - NAME_FRAMES; index >= 0; index--) {
    quiet = kept[index].voiced ? 0 : quiet + 1;
    if (quiet >= GAP) return index;
  }
  return 0;
}

export interface HeyBar {
  readonly shown: boolean;
  readonly inHand: boolean;
  view(): FloatView;
  act(action: { act: 'open' } | { act: 'close' } | { act: 'text'; text: string } | { act: 'send'; text: string; bare: boolean }): Promise<FloatView>;
}

export interface HeyDeps {
  /** Open the controls for this spoken job, not for one already started on screen. */
  spokenMoon?: (state: MoonwalkState) => void;
  /** The setting "“Hey Autark” on this PC". */
  on(): boolean;
  /** The screen is locked. */
  locked(): boolean;
  net(): Uint8Array;
}

export interface Hey {
  /** The view as the page draws it: whether to listen, and what it waits for. */
  seen(view: FloatView): FloatView;
  /** A piece of audio (base64, 16-bit, 16 kHz mono); false: close the microphone. */
  feed(pcm: string): boolean;
}

export function heyOnPc(hey: HeyDeps, bar: HeyBar, deps: Pick<FloatDeps, 'rpc' | 'call' | 'log' | 'after'>, redraw: () => void): Hey {
  let note: string | undefined;
  let cancelNote = () => {};
  const say = (text: string | undefined, ms?: number) => {
    cancelNote();
    note = text;
    if (ms) cancelNote = (deps.after ?? timer)(ms, () => { note = undefined; redraw(); });
    redraw();
  };
  const allowed = () => hey.on() && !hey.locked() && bar.shown && !bar.inHand && !bar.view().call;
  const open = () => { void bar.act({ act: 'open' }).then(redraw); };
  const off = () => !hey.on() || hey.locked();
  const free = () => new Promise<void>((done) => { const look = () => { if (bar.inHand) (deps.after ?? timer)(500, look); else done(); }; look(); });
  let newest = 0;
  let line: Promise<unknown> = Promise.resolve(); // takes are carried out in the order they were said
  let added: { n: number; words: string } | undefined;
  const add = (words: string) => { added = { n: (added?.n ?? 0) + 1, words }; };
  let told = false; // why it cannot read is said once, not at every sound the net takes for the words
  let question: SpokenAsk | undefined;
  let forget = () => {};
  const remember = (ask?: SpokenAsk) => {
    forget();
    question = ask;
    if (ask) forget = (deps.after ?? timer)(ASK_MS, () => { question = undefined; });
  };
  // of words that were sent or deleted meanwhile no answer is taken
  const pending = () => (question && (!question.text || bar.view().text.includes(question.text)) ? question : undefined);
  const ear = new PcEar({
    net: hey.net, allowed, off, log: deps.log,
    hear: async (wav) => {
      try {
        return (await deps.rpc.call('voice.hearWake', { wav }, 60_000)).text;
      } catch (error) {
        if (!told) { told = true; say(`“Hey Autark”: ${error instanceof Error ? error.message : 'error'}`, NOTE_MS); open(); }
        throw error;
      }
    },
    // The panel opens, so that the person sees the PC heard them and waits for the rest.
    listening: (on) => { say(on ? 'Listening…' : undefined); if (on) open(); },
    said: (words, clear) => {
      const mine = ++newest, seen = inSight(bar.view());
      const turn = line.then(async () => remember(await doSpoken(words, { clear, spokenMoon: hey.spokenMoon, rpc: deps.rpc, bar, call: deps.call, allowed, off, free, seen, overtaken: () => mine !== newest, say: (text) => say(text, NOTE_MS), log: deps.log, redraw, add, asked: pending() })));
      line = turn.catch(() => {});
      return turn;
    },
  });
  return {
    seen: (view) => ({ ...view, ...(allowed() ? { ear: true } : {}), ...(added ? { add: added } : {}), ...(note && !view.note ? { note } : {}) }),
    feed: (pcm) => {
      const bytes = Buffer.from(pcm, 'base64');
      return ear.feed(new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + (bytes.length & ~1))));
    },
  };
}

const timer = (ms: number, fn: () => void): (() => void) => { const id = setTimeout(fn, ms); id.unref?.(); return () => clearTimeout(id); };

/** The draft can be read: the panel is open and nothing lies over it. */
const inSight = (view: FloatView): boolean => view.look === 'panel' && !view.quick;

/** The order to send to Tasks, if that is what was read. */
const toTasks = (command?: SpokenCommand) => ((command?.kind === 'send' || command?.kind === 'note') && command.tasks && !command.hold ? command : undefined);

/** Whether the words say more than a name: then they are kept, whatever else is made of them. */
const beyond = (words: string, name: string): boolean => words.trim().split(/\s+/).length - name.trim().split(/\s+/).length > 1;

/** Whether words read as the answer to "Which one?" pick one: a name asked about, or another name and nothing more – never "tell Clara I am late". */
function answers(words: string, to: { id: string; name: string; chatRef?: string }, asked: SpokenAsk): boolean {
  const more = beyond(words, to.name);
  if (more && /(^|\s)(tell|sag|sage|schreib|schreibe|write)\s/i.test(words)) return false;
  return offered(asked, to.id, to.chatRef) || !more;
}

function offered(asked: SpokenAsk, id: string, ref?: string): boolean {
  return asked.chatRefs ? !!ref && asked.chatRefs.includes(ref) : asked.among.includes(id);
}

/** A chat number can be reused while the app loads. Only an old opaque id can stand alone. */
function spokenTarget(id: string, chatRef?: string): boolean {
  if (typeof id !== 'string' || !/^[A-Za-z0-9._~-]{1,200}$/.test(id)) return false;
  if (chatRef === undefined) return !/^\d+\.\d+\.\d+$/.test(id);
  return typeof chatRef === 'string' && /^[A-Za-z0-9._~:-]{1,200}$/.test(chatRef);
}

export interface SpokenDeps {
  spokenMoon?: HeyDeps['spokenMoon'];
  clear?: boolean;
  rpc: FloatDeps['rpc'];
  bar: HeyBar;
  call: FloatDeps['call'];
  allowed(): boolean;
  /** Locked or switched off: nothing is kept. Without it, whenever it is not allowed. */
  off?(): boolean;
  /** Resolves when no recording or drag holds the bubble. */
  free?(): Promise<void>;
  /** The draft was in sight when the words were said. */
  seen?: boolean;
  /** Something more was said since. */
  overtaken?(): boolean;
  say(note: string): void;
  log(line: string): void;
  redraw(): void;
  add?(words: string): void;
  asked?: SpokenAsk;
}

/** The words after "Hey Autark", as calls.said reads them for this person. `asked`: the question back they may answer; the result is the one that is open now. */
export async function doSpoken(words: string, deps: SpokenDeps): Promise<SpokenAsk | undefined> {
  let command: SpokenCommand | undefined;
  try {
    const answer = await deps.rpc.call('calls.said', { words, final: true, places: true, tasksDestination: true, moonwalk: deps.clear === true, draft: !!deps.bar.view().text.trim(), ...(deps.asked ? { asked: deps.asked } : {}) }, 30_000);
    if (answer.kind !== 'named' && answer.kind !== 'other') command = answer;
  } catch (error) {
    deps.log(`"Hey Autark": the words were not read: ${error instanceof Error ? error.message : 'error'}`); // they become the draft
  }
  const order = toTasks(command), gone = deps.asked?.text; // what a question was about stands in the field already, or he took it from there
  if (order && gone) command = { ...order, text: order.text.replace(gone, '').trim() };
  const off = () => deps.off?.() ?? !deps.allowed();
  const taken = !deps.allowed(); // the bubble is in use or away since they were said
  if (taken) {
    if (off()) return; // locked or switched off while they were read
    await deps.free?.(); // a recording sets the draft aside and would take the words with it
    if (off()) return;
  }
  const about = deps.asked?.text; // what a question back was about stands in the draft already
  const fresh = (text?: string) => (text && text !== about ? text : undefined);
  const draft = async (text: string) => {
    await deps.bar.act({ act: 'text', text: [deps.bar.view().text.trim(), text].filter(Boolean).join(' ') });
    deps.add?.(text); // before the panel opens: what is typed meanwhile must not overwrite them
    deps.redraw();
    if (taken && (!deps.bar.shown || deps.bar.view().call)) return; // hidden, or the pill of a call: it stays so
    await deps.bar.act({ act: 'open' });
    deps.redraw();
  };
  // a dictation for the tasks loses its end word; words for a chat keep the name of whom they are for
  const dictated = () => ((command?.kind === 'send' || command?.kind === 'note') && !command.to && command.text ? command.text : words.replace(ENDS, ''));
  if ((taken || deps.overtaken?.()) && command?.kind !== 'stop') { // too late to call or send: the words wait
    const order = toTasks(command);
    const kept = order ? order.text : dictated();
    if (kept) await draft(kept);
    if (order || command?.kind === 'call' || command?.kind === 'join' || command?.kind === 'ask' || (command?.kind === 'send' && about)) deps.say(order ? 'Nothing was sent. Say “send to Tasks” again.' : 'Nothing was called or sent. Say it again.');
    return;
  }
  if (command?.kind === 'moonwalk') {
    if (!deps.clear || deps.asked || deps.bar.view().text.trim()) { await draft(words); return; }
    let state: MoonwalkState;
    try {
      state = await deps.rpc.call('moonwalk.start', { job: command.text });
    } catch (error) {
      if (off()) return;
      await draft(words);
      deps.say(error instanceof Error ? error.message : 'Check Moonwalk before trying again.');
      return;
    }
    if (!off()) deps.spokenMoon?.(state);
    return;
  }
  if (command?.kind === 'call' || command?.kind === 'join') {
    const { conversationId, chatRef } = command;
    const ready = spokenTarget(conversationId, chatRef);
    if (ready) deps.call(conversationId, chatRef);
    const before = command.byModel ? words : fresh(command.text);
    if (before) await draft(before); // what was said before "call …" is not lost
    if (!ready) {
      if (!before) await deps.bar.act({ act: 'open' });
      deps.say('No call started. I could not confirm the chat. Say it again.');
    }
  } else if (command?.kind === 'stop') {
    const before = fresh(command.text);
    if (before) await draft(before); // the words stay for later
    await deps.bar.act({ act: 'close' });
  } else if (command?.kind === 'ask') {
    // While a question is open, words that are not just a name may be a new message, which must not get lost.
    const other = command.byModel || (about && !command.among.some((one) => offered(deps.asked!, one.conversationId, one.chatRef)));
    const message = other ? words : fresh(command.text);
    if (message) await draft(message); // the message waits while he says whom
    await deps.bar.act({ act: 'open' });
    const names = command.among.map((one) => one.name);
    deps.say(`Which one: ${names.join(', ')}? Say “Hey Autark” and the full name.`);
    const chatRefs = command.among.map((one) => one.chatRef ?? '');
    return { action: command.action, among: command.among.map((one) => one.conversationId), names, ...(chatRefs.some(Boolean) ? { chatRefs } : {}), ...(command.text ? { text: command.text } : {}) };
  } else if (command?.kind === 'send' && command.to && about && command.text === about && answers(words, command.to, deps.asked!)) {
    // The answer to "Which one?": the waiting words are for this one. What was said beside the name stays too.
    await draft(command.byModel ? `@${command.to.name} ${words}` : `@${command.to.name}`);
  } else if (toTasks(command)) {
    const send = toTasks(command)!, said = send.text;
    const alone = send.kind === 'note' && !send.done; // the PC asks for a final reading: only "send to Tasks" over a draft marks a note done
    const old = deps.bar.view().text.trim();
    const whole = [old, said].filter(Boolean).join(' ');
    const seen = (deps.seen ?? true) && inSight(deps.bar.view());
    if (deps.bar.view().sending) {
      if (said) await draft(said);
      deps.say('Still sending the last one. The draft waits.');
    } else if (old && said && alone) { // "Moonwalk, …" goes by itself, but says nothing about an older draft
      await draft(said);
      deps.say('Your draft is still open. Say “send to Tasks” to send all of it.');
    } else if (!whole) {
      deps.say('Nothing to send to your tasks.');
    } else if (old && !seen) { // nothing goes out that nobody has in sight
      if (said) await draft(said);
      else { await deps.bar.act({ act: 'open' }); deps.redraw(); }
      deps.say('Your draft was not in sight. Say “send to Tasks” again to send all of it.');
    } else {
      const bare = alone || !seen; // no old screenshot or recording goes along with a Moonwalk order
      await deps.bar.act({ act: 'text', text: whole });
      if (said) deps.add?.(said); // a field being typed in gets them before the post
      const sending = deps.bar.act({ act: 'send', text: whole, bare });
      deps.redraw(); // the field waits while it goes
      if (!(await sending).done) { // not sent: it waits in sight, with the bar's own line why
        const why = deps.bar.view().note;
        await deps.bar.act({ act: 'open' });
        if (why) deps.say(why);
      }
      deps.redraw();
    }
  } else {
    await draft(dictated());
  }
}
