// The sound of a phone app call on this computer: a plain PCM pipe to the phone's helper (android …/shell/AppCallLine), run
// over adb with the shell's rights. PCM16 LE mono 24 kHz both ways; its stderr says `ready` or `error: <reason>`; closing its
// stdin ends it and the phone is as before. It knows nothing of who listens or speaks: talk.ts connects the meeting's AI
// voice to it, and another consumer can take its place.
// Owns: the command, the start, the bytes. Never: a decision about a call.

import type { Lease } from '../../system/supervisor.ts';

export interface CallAudio {
  /** The call's sound, in whole samples. */
  onAudio(listener: (pcm: Uint8Array) => void): void;
  /** Into the app's microphone. */
  write(pcm: Uint8Array): void;
  close(): void;
  /** Resolves once, when the helper is gone, whoever ended it. */
  readonly over: Promise<void>;
}

const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
const START_MS = 20_000;
/** A ready helper sends without a pause, silence included: this long without a byte, the link is dead. */
const QUIET_MS = 5_000;
/** The helper ends itself after 5 s without a byte from here (a hung computer closes nothing): a silent sample a second. */
const BEAT_MS = 1_000;
/** At most half a second waits for the phone: older sound is worth less than a late answer. */
const WAITING_MAX = 24_000;

/** The shell command that starts the helper for one app, out of whichever Autark app the phone has. */
export function callLineCommand(app: string): string {
  if (!PACKAGE.test(app)) throw new Error('That is no app of a phone.');
  return 'for p in com.teydralab.autark.android com.teydralab.autark.android.preview; do a=$(pm path $p 2>/dev/null | head -n 1); [ -n "$a" ] && break; done; '
    + `CLASSPATH=\${a#package:} exec app_process / com.teydralab.autark.android.shell.AppCallLine ${app}`;
}

/** Closing its stdin ends the helper; one that does not leave is killed after a moment. */
export function endHelper(lease: Lease): void {
  try { lease.child.stdin?.end(); } catch { /* gone */ }
  lease.releaseAfter(3_000);
}

/** The running helper as a pipe, once it says `ready`; its `error: …` (or its silence) rejects and ends it. */
export function callAudio(lease: Lease, startMs = START_MS, quietMs = QUIET_MS): Promise<CallAudio> {
  const { stdin, stdout, stderr } = lease.child;
  let closed = false;
  let ready = false;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let beat: ReturnType<typeof setInterval> | undefined;
  let listener: ((pcm: Uint8Array) => void) | undefined;
  let half: Buffer | undefined;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(quiet);
    clearInterval(beat);
    endHelper(lease);
  };
  const listen = () => {
    clearTimeout(quiet);
    if (closed || !ready) return;
    quiet = setTimeout(close, quietMs); // `over` follows, and whoever uses the pipe hears it
    quiet.unref?.();
  };
  const over = lease.exited.then(() => undefined, () => undefined).then(() => { closed = true; clearTimeout(quiet); clearInterval(beat); });
  stdin?.on('error', () => { /* the helper left: `over` says so */ });
  stdout?.on('data', (chunk: Buffer) => {
    listen();
    const data = half ? Buffer.concat([half, chunk]) : chunk;
    const whole = data.length - (data.length % 2);
    half = whole < data.length ? data.subarray(whole) : undefined;
    if (whole && !closed) { lease.touch(); listener?.(new Uint8Array(data.subarray(0, whole))); }
  });
  const audio: CallAudio = {
    onAudio: (next) => { listener = next; },
    write: (pcm) => { if (!closed && stdin?.writable && stdin.writableLength < WAITING_MAX) stdin.write(pcm); },
    close,
    over,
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
        beat = setInterval(() => audio.write(new Uint8Array(2)), BEAT_MS);
        beat.unref?.();
        resolve(audio);
      }
      else { close(); reject(new Error(why)); }
    };
    const timer = setTimeout(() => settle('the phone did not answer'), startMs);
    timer.unref?.();
    stderr?.on('data', (chunk: Buffer) => {
      if (settled) return;
      said = (said + String(chunk)).slice(-2_000);
      const error = /^error: (.*)$/m.exec(said);
      if (error) settle(error[1]!.trim().slice(0, 200));
      else if (/^ready\r?$/m.test(said)) settle();
    });
    void over.then(() => settle('the helper on the phone stopped. If it happens again, update Autark on the phone'));
  });
}
