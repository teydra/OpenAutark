// One look of a wait at its source: the agent's own tool is called as the agent would call it (tools/registry.ts, with
// `look`), so whatever it can run on this PC, a linked one or in a plugin is a source, and nobody builds a kind for it.
// A look that does not end is a failed look: each has its own time limit, counted from when its work starts – not while a
// person is still asked. What it gave comes back as plain text, already masked by the registry.
// Owns: the call, its limit and reading its result. Never: compares values (service.ts) or judges who may call what (the gate).

import { createHash, randomUUID } from 'node:crypto';
import type { RuntimeServices } from '../contracts.ts';
import { localAgentTurn, type SourceLook, type ToolContext, type ToolOutput } from '../tools/types.ts';
import { isFinished } from '../../shared/model/tasks.ts';
import { clipEnd, VALUE_MAX, type Wait } from './record.ts';

/** How long one look may take when its command names no `timeoutSeconds`. */
const LOOK_MS = 60_000;
/** A command ends by its own limit first; this is for one that does not. */
const OVER_MS = 5_000;
/** How long a person who is asked at the first look may take. */
const ASKED_MS = 10 * 60_000;

/** `failed`: it gave nothing, and why. `code`: how a command ended; its words may be 'timeout' or 'killed' (`cut`). `refused`: it never started. */
export interface Looked { value: string; code?: number; cut?: string; failed?: string; refused?: true }

export const isCommand = (wait: Pick<Wait, 'source'>): boolean => wait.source?.tool === 'shell.exec';

const limitOf = (wait: Wait): number | undefined => {
  if (wait.source?.listen) return undefined; // it runs as long as somebody waits
  const own = isCommand(wait) ? Number(wait.source?.args.timeoutSeconds) : NaN;
  return Number.isFinite(own) && own > 0 ? own * 1000 + OVER_MS : LOOK_MS;
};

/** `by`: the turn that sets it now (the first look), or a step that still stays for it (`again`); without it the look is one of Autark's own, later. */
export async function look(s: RuntimeServices, wait: Wait, signal: AbortSignal, by?: ToolContext, listens?: { output(masked: string): void; began(): void }, again = !by): Promise<Looked> {
  const source = wait.source!;
  const over = new AbortController();
  const limit = limitOf(wait);
  let began = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = Promise.withResolvers<Looked>();
  const cut = (ms: number, why: string) => {
    clearTimeout(timer);
    timer = setTimeout(() => { late.resolve({ value: '', failed: why }); over.abort(); }, ms);
    timer.unref?.();
  };
  const asks: SourceLook = {
    ...(again ? { again: true, asked: source.asked === true } : { says: saysHow(wait) }),
    began: () => { began = true; listens?.began(); clearTimeout(timer); if (limit !== undefined) cut(limit, `it did not answer within ${Math.round(limit / 1000)} s`); },
    ...(listens ? { output: listens.output } : {}),
  };
  cut(ASKED_MS, 'nobody answered whether I may look there');
  const gone = () => late.resolve({ value: '', failed: 'stopped' });
  signal.addEventListener('abort', gone, { once: true });
  try {
    const { services: _services, letGo: _letGo, ...base } = { ...(by ?? laterTurn(s, wait)), signal: AbortSignal.any([signal, over.signal]), look: asks };
    const call = s.tools.call(source.tool, source.args, base, `look-${randomUUID()}`).then(
      (out): Looked => readOutput(out, isCommand(wait), began),
      (error: unknown): Looked => ({ value: '', failed: error instanceof Error ? error.message : String(error), ...(began ? {} : { refused: true }) }),
    );
    const result = signal.aborted ? { value: '', failed: 'stopped' } : await Promise.race([call, late.promise]);
    if (by && asks.asked && !source.asked) source.asked = true;
    return result;
  } catch (error) {
    return { value: '', failed: error instanceof Error ? error.message : String(error), ...(began ? {} : { refused: true }) };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', gone);
  }
}

const saysHow = (wait: Wait): string => (wait.source?.listen ? ' (runs on until what I wait for comes)' : ` (again every ${Math.round((wait.everyMs ?? 0) / 1000)} s until it comes)`);

/** The agent's place as it was when it set the wait; a finished task is no place to work from any more. */
function laterTurn(s: RuntimeServices, wait: Wait): ToolContext {
  const agent = s.org.get(wait.agentId);
  if (!agent) throw new Error('its agent is gone');
  const task = wait.taskId ? s.tasks.get(wait.taskId) : undefined;
  return {
    ...localAgentTurn(s, agent, `look_${wait.id}`), mode: wait.mode, services: s, signal: new AbortController().signal, status: () => {},
    ...(wait.deviceId ? { deviceId: wait.deviceId } : {}), ...(wait.conversationId ? { conversationId: wait.conversationId } : {}),
    ...(task && !isFinished(task.status) ? { taskId: task.id } : {}),
  };
}

const EXIT = /^exit (\S+)[^\n]*(?:\n|$)/m;

/** Exported for its test. */
export function readOutput(out: ToolOutput, command: boolean, began = true): Looked {
  const text = clipEnd(out.content.map((part) => (part.type === 'text' ? part.text : `[${part.type} ${createHash('sha256').update(part.dataBase64).digest('hex').slice(0, 16)}]`)).join('\n'), VALUE_MAX);
  if (!began) return { value: '', failed: text || 'it was refused', refused: true };
  const exit = command ? EXIT.exec(text) : undefined;
  if (!exit) return out.isError ? { value: '', failed: text || 'it failed' } : { value: text };
  const value = text.slice(exit.index + exit[0].length).trim();
  const code = Number(exit[1]);
  return Number.isInteger(code) ? { value, code } : { value, cut: exit[1] };
}
