// What a waiting step waits for, in plain words (23.12.2026, 2.1.189 – Stanislaus saw a step clock at 17 and 21 minutes
// and could not tell work from hanging: the line said "Wait for command run_7dbaa38e"). One rule for every wait: a wait on
// a command by its id, a command that itself only waits (gh run watch, a loop that sleeps), one that waits for memory.
// The command's own `why` – a sentence its agent wrote for the person, in their language – comes first; without one the
// command is read kindly (command-thing.ts): "the checks of PR 975 on GitHub", "tests", at last its own short line.
// The words come from the whole command, before anyone cuts it, and whoever makes them masks its secrets first
// (runtime/tools/outputs.ts, safeRedact): cut or read first, a key is no longer known as one.
// Owns: these sentences. Never: runs, looks up or masks a command.
import { commandThing } from './command-thing.ts';

const flat = (value: string): string => value.replace(/\s+/g, ' ').trim();

/** The agent's own sentence as the line: "Waits for the checks" → "Waiting for the checks"; a German "Wartet auf …" stands
 *  as it is; any other says what the awaited command does: "Waiting: Runs the tests". */
function ownWords(why: string): string {
  const said = flat(why).replace(/\.$/, '');
  if (/^(?:ich\s+)?(?:wartet?|warten)\b/i.test(said)) return said.charAt(0).toUpperCase() + said.slice(1);
  const wait = /^(?:I(?:'m| am)?\s+)?wait(?:s|ing)?\b\s*(.*)$/i.exec(said);
  if (wait) return `Waiting ${wait[1].replace(/^on\s/i, 'for ')}`.trim();
  return `Waiting: ${said}`;
}

/** The running line of a wait: what it waits for, from the awaited command's `why`, else from the command; with neither
 *  "Waiting for a command". `queued`: the command has not started, it waits for memory. */
export function waitWords(command?: string, why?: string, queued = false): string {
  if (queued) return `Waiting for free memory to start ${command?.trim() ? commandThing(command) : 'a command'}`;
  if (why?.trim()) return ownWords(why);
  return `Waiting for ${command?.trim() ? commandThing(command) : 'a command'}`;
}

/** The same for a part that waits for a job it gave the cloud machine. */
export const cloudWaitWords = (name: string): string => `Waiting for the cloud job "${flat(name)}"`;

/** A wait's line in a step's three pieces: [done, running, what] – "Waited for" / "Waiting for" "tests". The person's own
 *  language stands whole. A journal row from before 2.1.189 ("Wait for command run_…") waits for "a command". */
export function waitPieces(line: string): [string, string, string] {
  if (/^Wait for command\b/.test(line) || !line.trim()) return ['Waited for', 'Waiting for', 'a command'];
  const split = /^Waiting(:| for| until)?\s+(.+)$/.exec(flat(line));
  return split ? [`Waited${split[1] ?? ''}`, `Waiting${split[1] ?? ''}`, split[2]] : ['', '', flat(line)];
}

/** What the next start of Autark tells an agent of a background command it did not see end (`name`: "my background command …"); `waits`: last recorded waiting for memory; the write at start can fail. */
export const afterRestart = (name: string, waits?: boolean): string => (waits
  ? `Before Autark restarted, the last record of ${name} was that it waited for memory. It may have started since – I check its result before running it again.`
  : `Autark restarted while ${name} ran; its outcome is unknown – I check its result before running it again.`);
