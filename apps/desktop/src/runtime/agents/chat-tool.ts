// The chat as a tool call (Beta; CEO 20.12.2026: a <chat> block in the final text pulls the model into an odd role and mixes
// its reasoning with its messages). With the Beta mode on (Settings → preferences.betaVersions) an agent reaches people only
// through chat.send: no <chat> block is read – no outbox (agents/chat-out.ts), no closing text spoken or posted, no partial
// text of a stopped turn –, and its final text goes to the run log alone. Without Beta all of that stays as it was ("if it
// fails we roll back").
// A send that is the turn's last step carries done: true: the tool asks the turn to end (askEnd), and the engine ends it
// without another model request where it can (EngineTurnInput.ends – Claude Code: the host's PostToolUse hook,
// engines/claude/chat-end.ts; the HTTP engines: their tool loop stops); elsewhere the model gets one more round, and its text
// goes nowhere.
// Per run, by its id (as agents/pre-send.ts noteSeen: released at the turn's end, the oldest beyond CHAT_RUNS dropped): that
// the run is a chat-tool turn, the call it speaks in (chat.send lines there carry the call's meta, so the voice speaks them and
// the transcript has them) and whether a send asked it to end.
// Owns: whether the chat tool is on, the run → chat-tool turn registry, a final text read without blocks. Never: posts a line
// (tools/builtin/chat-send.ts, agents/chat-line.ts).

import type { RuntimeServices } from '../contracts.ts';
import type { ChatBlock } from './chat-out.ts';
import { stripIdle } from './idle-mark.ts';

/** Whether the chat runs as a tool call here: the Beta mode switch; a setting that cannot be read says no. */
export function chatToolOn(services: Pick<RuntimeServices, 'settings'>): boolean {
  try { return services.settings.get().preferences?.betaVersions === true; } catch { return false; }
}

/** A chat-tool turn while it runs: the call it speaks in (that call's chat and id, the agent's name) whether a send asked it to end and whether the engine took that (`over`). */
export interface ChatRun { call?: { chatId: string; id: string; name: string }; ends?: true; over?: true }

const runs = new Map<string, ChatRun>();
const CHAT_RUNS = 200;

/** Notes run `runId` as a chat-tool turn (agents/turn.ts); the returned function releases it. */
export function noteChatRun(runId: string, run: ChatRun = {}): () => void {
  runs.delete(runId);
  runs.set(runId, run);
  while (runs.size > CHAT_RUNS) runs.delete(runs.keys().next().value!);
  return () => { if (runs.get(runId) === run) runs.delete(runId); };
}

/** Run `runId` as a chat-tool turn, while it runs; undefined: no such turn (Beta off, or not a turn of agents/turn.ts). */
export const chatRunOf = (runId: string): ChatRun | undefined => runs.get(runId);

/** A send with done: true asks run `runId` to end after this call; false when the run is no chat-tool turn. */
export function askEnd(runId: string): boolean {
  const run = runs.get(runId);
  if (run) run.ends = true;
  return run !== undefined;
}

/**
 * The engine's look (EngineTurnInput.ends) at whether a send of run `runId` asked to end it, after its last tool call: true
 * takes the ask, so a turn that goes on anyway (a steered line still to answer) ends only at its next such send.
 */
export const endsAsked = (runId: string) => (): boolean => {
  const run = runs.get(runId);
  if (!run?.ends) return false;
  delete run.ends;
  run.over = true;
  return true;
};

/** A later call of the same step has a reason to go on: the ask is taken back. Whether it came too late, the engine ends the turn. */
export function takeBackEnd(runId: string): boolean {
  const run = runs.get(runId);
  if (!run) return false;
  delete run.ends;
  return run.over === true;
}

/** A chat-tool turn's final text as the turn's end reads it: no block in it (chatBlocks without Beta), the idle mark taken out. */
export function plainText(text: string): { blocks: ChatBlock[]; rest: string; idle: boolean } {
  const { text: rest, idle } = stripIdle(text);
  return { blocks: [], rest: rest.trim(), idle };
}
