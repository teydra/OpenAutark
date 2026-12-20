// The chat turns from before a fresh session (EngineTurnInput.earlier) as a transcript Claude Code resumes from, so they stand in
// the model's context as real user and assistant turns in their order. stdin takes no earlier assistant turn, and a user line of
// several blocks has no roles. Seen with Claude Code 2.1.352: `--resume <file> --fork-session --session-id <new>` copies the rows
// into the new session's own transcript, which then resumes as any other, and the front stays the same for the prompt cache.
// A transcript that ends on a user row gets an assistant turn "No response requested." from the CLI: the user turns after the last
// assistant turn are no rows, the engine puts them in front of the first message.
// Owns: the rows' form. Never: reads or writes a file, least of all one of CLAUDE_CONFIG_DIR.

import type { EarlierTurn } from '../types.ts';

/** The CLI version whose rows these are. */
const ROWS_OF = '2.1.352';

/** `transcript`: JSONL up to the last assistant turn (none without one); `rest`: the user turns after it. */
export function claudeHistory(turns: readonly EarlierTurn[], { cwd, uuid, now }: { cwd: string; uuid: () => string; now: () => number }): { transcript?: string; rest: EarlierTurn[] } {
  const end = turns.findLastIndex((turn) => turn.role === 'assistant') + 1;
  const rest = turns.slice(end);
  if (!end) return { rest };
  const sessionId = uuid(), timestamp = new Date(now()).toISOString();
  let parentUuid: string | null = null;
  const rows = turns.slice(0, end).map(({ role, text }) => {
    const id = uuid();
    const content = [{ type: 'text', text }];
    const message = role === 'user' ? { role, content }
      : { id: `msg_${id}`, type: 'message', role, model: '<synthetic>', content, stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } };
    const row = { parentUuid, isSidechain: false, userType: 'external', cwd, sessionId, version: ROWS_OF, type: role, uuid: id, timestamp, message };
    parentUuid = id;
    return JSON.stringify(row);
  });
  return { transcript: `${rows.join('\n')}\n`, rest };
}
