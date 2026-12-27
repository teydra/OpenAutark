// The phone's microphone and loudspeaker for voice.mjs, from the machine beside it: starts voice/PhoneSound.java as a program of adb's
// shell, and speaks and listens over its line. The clock is the phone's: a sentence is said once the phone has taken it in.
// Owns: sound in and out. Never: taps, or what the sound means.

import { spawn } from 'node:child_process';
import net from 'node:net';
import { until } from './company.mjs';
import { adb, quoted, shell } from './emulator-page.mjs';
import { clip } from './stand-in.mjs';

const RATE = 48_000, FRAME = 4, STEP = RATE / 100 * FRAME; // as PhoneSound.java has them
const JAR = '/data/local/tmp/sound.jar', LATE_MS = 15_000;

/** Mono samples at half the line's rate as the line takes them: two channels, 48 kHz, whole steps. */
export function toLine(samples) {
  const out = Buffer.alloc(Math.ceil(samples.length * 2 * FRAME / STEP) * STEP);
  for (let i = 0; i < samples.length; i += 1) {
    const now = samples[i], half = (now + (samples[i + 1] ?? now)) >> 1;
    for (const [frame, sample] of [[2 * i, now], [2 * i + 1, half]]) for (const side of [0, 2]) out.writeInt16LE(sample, frame * FRAME + side);
  }
  return out;
}
/** And back. */
export function fromLine(bytes) {
  const out = new Int16Array(Math.floor(bytes.length / (2 * FRAME)));
  for (let i = 0; i < out.length; i += 1) out[i] = [0, 2, 4, 6].reduce((sum, at) => sum + bytes.readInt16LE(i * 2 * FRAME + at), 0) / 4;
  return out;
}

export class PhoneSound {
  async open(jar) {
    await adb('push', jar, JAR); await shell(`chmod 444 ${JAR}`);
    let said = '';
    // adbd is root here, and Android asks each recording for its app: root has none, the shell has a package of its own.
    this.program = spawn('adb', ['shell', `su 2000 sh -c ${quoted(`CLASSPATH=${JAR} exec app_process /data/local/tmp PhoneSound`)}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    for (const pipe of [this.program.stdout, this.program.stderr]) pipe.on('data', (some) => { said = (said + some).slice(-4000); });
    this.why = () => clip(said.replace(/^ready\s*/, '') || 'it said nothing', 1500);
    this.program.on('error', (error) => { said += error.message; this.ended ??= 'did not start'; });
    this.program.on('close', (code) => { this.ended ??= `ended with ${code}`; });
    await until(() => this.ended ?? /^ready/m.test(said), Boolean, 'the phone’s sound to be led here', 60_000);
    if (this.ended) throw new Error(`the program for the phone’s sound ${this.ended}: ${this.why()}`);
    this.got = 0; this.ears = new Set();
    this.line = net.connect(Number(await adb('forward', 'tcp:0', 'localabstract:phone-sound')), '127.0.0.1');
    this.line.on('error', () => undefined);
    this.line.on('close', () => { this.ended ??= 'closed its line'; });
    this.line.on('data', (some) => { this.got += some.length; for (const parts of this.ears) parts.push(some); });
    await this.passes(STEP * 10);
  }
  /** Back when that much more sound has passed on the phone. */
  async passes(bytes) {
    const to = this.got + bytes;
    await until(() => this.ended ?? this.got >= to, Boolean, 'the phone’s sound to go on', bytes / FRAME / RATE * 1000 + LATE_MS, 50);
    if (this.ended) throw new Error(`the program for the phone’s sound ${this.ended}: ${this.why()}`);
  }
  /** Said into the phone's microphone as fast as somebody speaks, whether the phone listens or not; back when the last of it is over. */
  async say(samples) { const bytes = toLine(samples); this.line.write(bytes); await this.passes(bytes.length + STEP * 30); }
  /** What the phone's apps play from now until the returned function is called. */
  ear() { const parts = []; this.ears.add(parts); return () => { this.ears.delete(parts); return fromLine(Buffer.concat(parts)); }; }
  close() { this.line?.destroy(); this.program?.kill(); }
}
