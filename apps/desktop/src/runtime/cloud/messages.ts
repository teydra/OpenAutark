// What Autark says to a cloud machine: messages of <autark-job> blocks, which the machine's runner
// (resources/cloud/runner.mjs) takes out of the message and answers with signed lines (cloud/marker.ts) before any model
// reads it. Bodies are base64, so nothing in a script or file can end a block early or be changed on the way; every one goes
// with its sha256. Only wait() is meant for the model there: one command to run, so that the machine stays awake.
// Owns: these texts and how a file is cut into pieces. Never: I/O.

import { createHash } from 'node:crypto';

/** Bytes of a file in one message (measured: 7.4 MB of text a message; base64 makes 4 of 3). */
export const PIECE_IN = 5 * 1024 * 1024;
/** Bytes of a file in one answer: a hook's answer is kept whole up to about 50,000 characters. */
export const PIECE_OUT = 37_000;
/** Seconds the hook waits for a short job before it says "running"; a job that ends in this time needs no model call. */
const QUICK_SECONDS = 20;
/** Seconds of one wait command: under the 600 s Claude Code gives a command at most. */
const WAIT_SECONDS = 540;

/** One message is at most this long (measured: 7.4 MB goes through). */
const MESSAGE_CHARS = 7_300_000;

export const sha256 = (bytes: string | Buffer): string => createHash('sha256').update(bytes).digest('hex');

function block(mode: string, attributes: Record<string, string | number>, body: string | Buffer = ''): string {
  const head = Object.entries({ mode, ...attributes }).map(([name, value]) => `${name}="${value}"`).join(' ');
  return `<autark-job ${head}>\n${Buffer.from(body).toString('base64')}\n</autark-job>`;
}
const names = (list: readonly string[]) => list.map(encodeURIComponent).join(',');

/** Asks for the ready line. The first message of a new machine, as one line: it stands on a command line. */
export const hello = (): string => '<autark-job mode="hello"></autark-job>';

/** The messages that carry the files over: each small enough, in order. */
export function putMessages(job: string, files: ReadonlyArray<{ name: string; bytes: Buffer }>): string[] {
  return files.flatMap(({ name, bytes }) => {
    const pieces: string[] = [];
    for (let from = 0; from === 0 || from < bytes.length; from += PIECE_IN) {
      const piece = bytes.subarray(from, from + PIECE_IN);
      pieces.push(block('put', { id: job, file: encodeURIComponent(name), from, sha256: sha256(piece) }, piece));
    }
    return pieces;
  });
}

/** The job itself. Sent twice it runs once (the runner's claim). */
export function runMessage(job: string, script: string, input: { minutes: number; files: ReadonlyArray<{ name: string; sha256: string }>; results: readonly string[] }): string {
  return block('run', {
    id: job, sha256: sha256(script), minutes: input.minutes, quick: QUICK_SECONDS,
    files: input.files.map((file) => `${encodeURIComponent(file.name)}:${file.sha256}`).join(','), results: names(input.results),
  }, script);
}

/** For the model there: its running turn keeps the machine awake while the job works, whether or not this PC is on. */
export function waitMessage(job: string): string {
  return [
    `Autark job ${job} is running on this machine. Please run this command, with a Bash timeout of 600000 ms:`,
    `node .autark/runner.mjs wait ${job} --max ${WAIT_SECONDS}`,
    'If its last line says "AUTARK1 running", run the same command again, until it says "AUTARK1 end" or "AUTARK1 lost". Then reply with the single word done.',
    block('wait', { id: job }),
  ].join('\n');
}

/** Blocks in as few messages as they fit in. */
export function inMessages(blocks: readonly string[]): string[] {
  const messages = [''];
  for (const one of blocks) {
    const last = messages.length - 1;
    if (messages[last] && messages[last].length + one.length > MESSAGE_CHARS) messages.push(one); else messages[last] += `${messages[last] ? '\n' : ''}${one}`;
  }
  return messages;
}

/** The same without a model: the hook itself waits. A cancel does not get through meanwhile. */
export const holdMessage = (job: string, seconds: number): string => block('wait', { id: job, hold: 1, max: Math.round(seconds) });

export const cancelMessage = (job: string): string => block('cancel', { id: job });

/** Asks for one piece of a result file, or without `file` of the job's output. */
export const getMessage = (job: string, from: number, length: number, file?: string): string =>
  block('get', { id: job, ...(file ? { file: encodeURIComponent(file) } : {}), from, len: Math.min(length, PIECE_OUT) });
