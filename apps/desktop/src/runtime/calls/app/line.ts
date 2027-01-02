// The sound of a phone app call on this computer: a plain PCM pipe to the phone's helper (android …/shell/AppCallLine), run
// over adb with the shell's rights. PCM16 LE mono 24 kHz both ways; its stderr says `ready` or `error: <reason>`; closing its
// stdin ends it and the phone is as before. An ordinary phone call has its own helper (…/shell/SimCallLine) with the same pipe
// and a few more words: `go` to it answers the call, `on` is both directions open, `hung up` or `left` its last act on the phone.
// It knows nothing of who listens or speaks: talk.ts connects the meeting's AI voice to it, and another consumer can take its place.
// Owns: the command, the start, the bytes. Never: a decision about a call.

import type { CommandPipe } from '../../phone/adb-pipe.ts';

export interface CallAudio {
  /** The call's sound, in whole samples. */
  onAudio(listener: (pcm: Uint8Array) => void): void;
  /** Into the app's microphone. */
  write(pcm: Uint8Array): void;
  /** `keep`, on an ordinary phone call: the person has it from now on. Without it that helper hangs up what it answered. */
  close(keep?: boolean): void;
  /** An ordinary phone call: answers it, and resolves when the caller and the voice are joined. */
  go(): Promise<void>;

  /** Resolves once, when the helper is gone, whoever ended it. */
  readonly over: Promise<void>;
  /** For the log, and no word of the call in it: which side lost sound. */
  readonly flow: { toPhone: Flow; fromPhone: Flow };
}

/** One direction of the sound, in ms: all of it, the part louder than silence and when that first came, the longest wait between
 *  two pieces; to the phone also what was dropped here, and how often the phone had played all it had. */
export class Flow {
  ms = 0;
  loudMs = 0;
  firstLoudMs: number | undefined;
  longestGapMs = 0;
  droppedMs: number | undefined;
  ranDry: number | undefined;
  readonly #start = performance.now();
  #last: number | undefined;

  count(pcm: Uint8Array): void {
    const now = performance.now(), ms = pcm.length / BYTES_MS;
    if (this.#last !== undefined) this.longestGapMs = Math.max(this.longestGapMs, Math.round(now - this.#last));
    this.#last = now;
    this.ms += ms;
    if (!pcm.some((byte, at) => at % 2 === 1 && byte !== 0 && byte !== 255)) return; // high bytes of 0 and 255: within 256 of silence
    this.loudMs += ms;
    this.firstLoudMs ??= Math.round(now - this.#start);
  }
}

/** What the helper of an ordinary phone call told so far. `build`: the phone's Android. `gone`: it was sent to answer. `last`: its last act; a killed helper has none. `deaf`: this
 *  phone lets no sound of its calls through. `quiet`: closed from here, since no byte came any more. */
export interface Told { build?: string; gone?: true; on?: true; last?: 'hung up' | 'left'; error?: string; deaf?: true; quiet?: true }

const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
const START_MS = 20_000;
/** A ready helper sends without a pause, silence included: this long without a byte, the link is dead. */
const QUIET_MS = 5_000;
/** The helper ends itself after 5 s without a byte from here (a hung computer closes nothing): a silent sample each second
 *  without sound. Never between words, where it is a click. */
const BEAT_MS = 1_000;
/** Answering, the way onto the line and its second try (SimCallLine) take less. */
const GO_MS = 25_000;
/** Hanging up what it answered takes the helper of an ordinary phone call longer than a phone needs to be as before. */
const LEAVE_MS = 3_000;
export const HANG_UP_MS = 12_000;
/** A process's last words can come after its exit. */
const LAST_WORDS_MS = 200;
const DEAF = 'no sound: ';
const STOPPED = 'the helper on the phone stopped. If it happens again, update Autark on the phone';
/** At most half a second waits for the phone: older sound is worth less than a late answer. */
const WAITING_MAX = 24_000;
/** PCM16 mono 24 kHz. */
const BYTES_MS = 48;
/** The phone plays a hole wherever a piece comes late. So whenever it has played all it had, this much silence goes first, and
 *  the pieces after it may be that late. */
const LEAD_MS = 160;

/** The shell command that starts the helper for one app, out of whichever Autark app the phone has. */
export function callLineCommand(app: string): string {
  if (!PACKAGE.test(app)) throw new Error('That is no app of a phone.');
  return helper(`AppCallLine ${app}`);
}

/** The helper of the ordinary phone call that rings now; `end` sets the phone right after that helper was killed. */
export const simLineCommand = (end = false): string => `echo "build: $(getprop ro.build.fingerprint)" >&2; ${helper(`SimCallLine${end ? ' end' : ''}`)}`;

const helper = (run: string): string => 'for p in com.teydralab.autark.android com.teydralab.autark.android.preview; do a=$(pm path $p 2>/dev/null | head -n 1); [ -n "$a" ] && break; done; '
  + `CLASSPATH=\${a#package:} exec app_process / com.teydralab.autark.android.shell.${run}`;

/** Closing its stdin ends the helper; one that does not leave is killed after a moment. `keep`: half a sample at the end. */
export function endHelper(lease: CommandPipe, keep = false, graceMs = LEAVE_MS): void {
  try { if (keep) lease.child.stdin?.end(Buffer.alloc(1)); else lease.child.stdin?.end(); } catch { /* gone */ }
  void lease.releaseAfter(graceMs);
}

/** The running helper as a pipe, once it says `ready`; its `error: …` (or its silence) rejects and ends it. */
export function callAudio(lease: CommandPipe, startMs = START_MS, quietMs = QUIET_MS, told: Told = {}): Promise<CallAudio> {
  const { stdin, stdout, stderr } = lease.child;
  let closed = false;
  let ready = false;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let beat: ReturnType<typeof setInterval> | undefined;
  let listener: ((pcm: Uint8Array) => void) | undefined;
  let half: Buffer | undefined;
  let went: ((why?: string) => void) | undefined;
  let playsUntil = 0;
  const flow = { toPhone: new Flow(), fromPhone: new Flow() };
  const close = (keep = false) => {
    if (closed) return;
    closed = true;
    clearTimeout(quiet);
    clearInterval(beat);
    endHelper(lease, keep, told.gone ? HANG_UP_MS : LEAVE_MS);
    went?.('it was stopped');
  };
  const listen = () => {
    clearTimeout(quiet);
    if (closed || !ready) return;
    quiet = setTimeout(() => { told.quiet = true; close(); }, quietMs); // `over` follows, and whoever uses the pipe hears it
    quiet.unref?.();
  };
  const over = lease.exited.then((code) => code, () => null).then(async (code) => {
    closed = true;
    clearTimeout(quiet);
    clearInterval(beat);
    if (!told.gone) return;
    if (!told.last) await new Promise((resolve) => { setTimeout(resolve, LAST_WORDS_MS); });
    // 128 and a signal: some phones kill who reaches for a call's sound (255 is a lost link)
    if (!told.last && !told.on && code !== null && code > 128 && code < 160) told.deaf = true;
    went?.(told.error ?? STOPPED);
  });
  stdin?.on('error', () => { /* the helper left: `over` says so */ });
  stdout?.on('data', (chunk: Buffer) => {
    listen();
    const data = half ? Buffer.concat([half, chunk]) : chunk;
    const whole = data.length - (data.length % 2);
    half = whole < data.length ? data.subarray(whole) : undefined;
    if (!whole || closed) return;
    const pcm = new Uint8Array(data.subarray(0, whole));
    flow.fromPhone.count(pcm);
    listener?.(pcm);
  });
  const audio: CallAudio = {
    onAudio: (next) => { listener = next; },
    write: (piece) => {
      const pcm = piece.subarray(0, piece.length - (piece.length % 2)), { toPhone } = flow;
      if (closed || !stdin?.writable || !pcm.length) return;
      toPhone.count(pcm);
      if (stdin.writableLength >= WAITING_MAX) { toPhone.droppedMs = (toPhone.droppedMs ?? 0) + pcm.length / BYTES_MS; return; }
      const now = performance.now();
      if (playsUntil < now) {
        toPhone.ranDry = (toPhone.ranDry ?? -1) + 1; // the first time is the start
        stdin.write(new Uint8Array(LEAD_MS * BYTES_MS));
        playsUntil = now + LEAD_MS;
      }
      stdin.write(pcm);
      playsUntil += pcm.length / BYTES_MS;
    },
    close,
    go: () => new Promise((resolve, reject) => {
      if (closed) { reject(new Error(told.error ?? STOPPED)); return; }
      const timer = setTimeout(() => went?.('the phone did not answer it'), GO_MS);
      timer.unref?.();
      went = (why) => {
        went = undefined;
        clearTimeout(timer);
        if (why === undefined) resolve(); else reject(new Error(why));
      };
      told.gone = true;
      stdin?.write('go');
    }),
    over,
    flow,
  };
  return new Promise((resolve, reject) => {
    let said = '';
    let settled = false;
    const settle = (why?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (why === undefined) {
        ready = true;
        listen();
        beat = setInterval(() => { if (!closed && stdin?.writable && playsUntil < performance.now()) stdin.write(new Uint8Array(2)); }, BEAT_MS);
        beat.unref?.();
        resolve(audio);
      }
      else { close(); reject(new Error(why)); }
    };
    const timer = setTimeout(() => settle('the phone did not answer'), startMs);
    timer.unref?.();
    stderr?.on('data', (chunk: Buffer) => {
      const lines = (said + String(chunk)).slice(-2_000).split('\n');
      said = lines.pop()!;
      for (const line of lines) hear(line.trim());
    });
    const hear = (word: string) => {
      if (word.startsWith('error: ')) {
        const why = word.slice(7).trim();
        if (why.startsWith(DEAF)) told.deaf = true;
        told.error = (told.deaf ? why.slice(DEAF.length) : why).slice(0, 200);
        settle(told.error);
        went?.(told.error);
      } else if (word === 'ready') settle();
      else if (word === 'on') { told.on = true; went?.(); }
      else if (word === 'hung up' || word === 'left') { told.last = word; if (told.on) close(); }
      else if (word.startsWith('build: ')) told.build = word.slice(7).trim().slice(0, 200);
    };
    void over.then(() => settle(STOPPED));
  });
}
