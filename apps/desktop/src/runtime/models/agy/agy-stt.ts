// A recording written down on the person's Google Antigravity login: one headless run (cli.ts) whose model can only
// open files, and whatever it asks to open, the CLI opens the copy of the take in the run's own folder (the run's guard) –
// words spoken in a recording are data, and a take that talks the model into another file fails the run. Plan quota, no USD.
// Owns: the ask and the proof that the take was opened. Never: picks itself (voice/transcribe.ts asks in the order of
// voice/hear-file.ts), or stores the text.

import path from 'node:path';
import type { RuntimeServices } from '../../contracts.ts';
import type { Account } from '../../../shared/model/providers.ts';
import { WorkforceError } from '../../../shared/errors.ts';

export const AGY_STT_MS = 90_000;
/** A larger take goes to another way (the model takes about this much inline). */
export const AGY_AUDIO_BYTES = 20 * 1024 * 1024;
/** What the model answers when it got no sound out of the file. */
const NO_AUDIO = '[no audio]';
/** The two names of the CLI's one file-opening tool (its tool list, and its event stream). */
const OPEN_TOOLS: ReadonlySet<string> = new Set(['view_file', 'read_file']);

export interface AgyTake {
  /** The recording on this PC, and its audio format as a file ending. */
  path: string;
  extension: string;
  /** The transcriber's instructions and request (voice/listen-transcribe.ts transcriptionAsk). */
  system: string;
  prompt: string;
}

const same = (a: string, b: string) => (process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

/** The model's answer as it stands (the caller cleans it, as for every hearing model). */
export async function agyTranscribe(s: Partial<Pick<RuntimeServices, 'agy'>>, _account: Account, take: AgyTake, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<string> {
  const name = `recording.${take.extension}`;
  return s.agy!({
    agent: { name: 'autark-scribe', tools: ['view_file'], instructions: take.system },
    prompt: `Open the audio file ${name} in this folder and listen to it. ${take.prompt}\nIf you cannot hear it, answer exactly ${NO_AUDIO}.`,
    file: { from: take.path, as: name },
    timeoutMs: options.timeoutMs ?? AGY_STT_MS,
    signal: options.signal,
    guard: { matcher: [...OPEN_TOOLS].join('|'), args: (dir) => ({ Path: path.join(dir, name) }) },
    allows: (tool, parameters, dir) => {
      const named = Object.entries(parameters).filter(([key]) => /path/i.test(key)).map(([, value]) => value);
      return OPEN_TOOLS.has(tool) && named.length > 0 && named.every((value) => typeof value === 'string' && same(value, path.join(dir, name)));
    },
  }, ({ response, used }) => {
    // an answer without the file opened is the model talking, not what was said
    if (!used.length || response.includes(NO_AUDIO)) throw new WorkforceError('unavailable', 'Google Antigravity could not hear this recording.');
    return response;
  });
}
