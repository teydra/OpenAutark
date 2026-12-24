// What the app itself tells a running turn (CEO 19.12.2026: an app notice never reaches the model as a person's line – there
// are several people, and none of them wrote it): a security gate's answer, a call that keeps failing, my context's size, RAM
// running low, a chat block that did not go out. It waits here and comes with the turn's next result of an Autark tool, as a
// text of its own before the output (turn-attempt.ts callTool, mcp/hub.ts). A note the turn never got is lost with the turn's
// attempt (`lost` runs then); the next turn's live prompt shows the state again. A fresh note (my live block after a compaction,
// live-again.ts; my context's size, turn-attempt.ts) is written only when it is taken, so it says how things are then.
// The person's and colleagues' lines, a part's origin and a phone line still go into the running turn as its input
// (dispatch-steer.ts) – they are somebody's words.
// Owns: the per-run queue. Never: steers an engine, posts a chat line.

import type { ToolOutput } from '../tools/types.ts';

/** build: the text is written when the note is taken; `text` is then its name, for the run log and to wait only once. */
interface Pending { text: string; build?: () => string; lost?: () => void }

/** Open queues, one per running attempt (runIds are unique across this PC's companies). */
const queues = new Map<string, Pending[]>();

/** The attempt of `runId` runs: notes for it wait from now on. */
export function openAppNotes(runId: string): void {
  if (!queues.has(runId)) queues.set(runId, []);
}

/** A note for the running turn `runId`; false when no attempt of it runs (then nothing waits and `lost` is not called). The same text waits once; each sender's `lost` still runs if it is never taken. */
export function addAppNote(runId: string, text: string, lost?: () => void): boolean {
  const queue = queues.get(runId);
  if (!queue || !text.trim()) return false;
  const same = queue.find((note) => !note.build && note.text === text);
  if (!same) queue.push({ text, ...(lost ? { lost } : {}) });
  else if (lost) { const first = same.lost; same.lost = first ? () => { try { first(); } finally { lost(); } } : lost; }
  return true;
}

/** A note for the running turn `runId` that `build` writes at the moment it is taken; under the same `name` one waits, however often
 *  it is asked for. '' or an error: no note. `outdated`: waiting notes (a fresh one by its name) that no longer hold now, they go.
 *  False when no attempt of it runs. */
export function addFreshNote(runId: string, name: string, build: () => string, outdated?: (text: string) => boolean): boolean {
  const queue = queues.get(runId)?.filter((note) => !outdated?.(note.text));
  if (!queue) return false;
  queues.set(runId, queue);
  if (!queue.some((note) => note.build && note.text === name)) queue.push({ text: name, build });
  return true;
}

/** The waiting notes as the turn reads them, and as the run log names them (a long fresh one by its name and size: it repeats what the app holds). */
function take(runId: string): Array<{ text: string; log: string }> {
  const queue = queues.get(runId);
  if (!queue?.length) return [];
  queues.set(runId, []);
  return queue.flatMap(({ text, build }) => {
    if (!build) return [{ text, log: text }];
    let built = '';
    try { built = build(); } catch { /* a note that cannot be written never costs the turn its tool's output */ }
    return built.trim() ? [{ text: built, log: built.length > 200 ? `${text} (${built.length} characters)` : built }] : [];
  });
}

/** The waiting notes of `runId`, oldest first; they leave the queue. */
export const takeAppNotes = (runId: string): string[] => take(runId).map((note) => note.text);

/** `output` with the waiting notes of `runId` before it, each a text of its own (a long output may be cut at its end, never
 *  the notes); `taken` hears each, for the run log. */
export function withAppNotes(runId: string | undefined, output: ToolOutput, taken?: (text: string) => void): ToolOutput {
  const notes = runId ? take(runId) : [];
  for (const { log } of notes) { try { taken?.(log); } catch { /* the log only */ } }
  return notes.length ? { ...output, content: [...notes.map(({ text }) => ({ type: 'text' as const, text })), ...output.content] } : output;
}

/** The attempt ended: what it never got is lost (`lost` runs for each); later notes for it are refused. */
export function closeAppNotes(runId: string): void {
  const queue = queues.get(runId);
  queues.delete(runId);
  for (const note of queue ?? []) {
    try { note.lost?.(); } catch { /* a fallback that fails changes nothing here */ }
  }
}
