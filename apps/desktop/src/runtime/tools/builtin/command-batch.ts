// shell.exec's lists of commands (20.12.2026, Stanislaus: an agent runs commands side by side or one after another in one
// call, as Orca's agents run terminals side by side – no more one call per command). `commands` with mode 'parallel' runs
// them at the same time, at most MAX_PARALLEL at once (this PC has 12 GB RAM: four builds or test runs at once already fill
// it), the rest start as one ends; mode 'sequence' (the default) runs them in the order given, each after the one before
// ended, and stops at the first failure unless keepGoing. Each command runs through runCommand (command.ts) as a single one
// does – its own time limit, the run's abort, masking – and gets its own block in the result: its number, the command, its
// duration, then runCommand's text (exit and output), capped at its share of MAX_RESULT; `structured.results` gives index,
// exit, ms and ok per command. Every command is checked by files.ts's own check of a single command (runList's check)
// before any starts; one refused command and nothing runs. A list that takes longer goes on by itself as one call (waits/late.ts):
// what ran and what runs of it shows in the answer, its output goes to one log, and the whole result comes when its last one ended.
// Owns: a list's arguments (BATCH_PROPERTIES, BATCH_HINT), its step as the person is asked about it, the order, the cap on
// commands at once, the blocks and their shares. Never: its own check of a command, or a spawn of its own.

import type { ActionDescription, ToolContext, ToolOutput } from '../types.ts';
import { failure } from '../types.ts';
import { safeRedact } from '../outputs.ts';
import { clip } from './util.ts';
import { commandWords, MAX_COMMAND_SECONDS, runCommand } from './command.ts';
import type { Runs } from '../../waits/late.ts';
import { MAX_RESULT, ShellOutput } from './shell-output.ts';
import type { ShellSpawn } from './files.ts';
import { shellPhoneRefusal } from '../../files/shell-phone.ts';

/** The most commands one call takes, and the most of them running at once. */
export const MAX_BATCH = 16;
export const MAX_PARALLEL = 4;
export type BatchMode = 'parallel' | 'sequence';
/** shell.exec's arguments as the model gives them (files.ts); a list is commands, with mode and keepGoing. */
export interface ShellArgs {
  command?: string; why?: string; cwd?: string; timeoutSeconds?: number; env?: Record<string, string>; background?: boolean; stop?: string; wait?: string; seconds?: number;
  commands?: Array<{ command: string; cwd?: string; timeoutSeconds?: number }>; mode?: BatchMode; keepGoing?: boolean;
}
export interface BatchItem { command: string; cwd: string; timeoutSeconds?: number }
/** One command's outcome. */
export interface BatchResult { index: number; exit: string; ms: number; ok: boolean; skipped?: string }

/** What shell.exec's description says of lists. */
export const BATCH_HINT = `With commands, one call runs a list: mode "parallel" for independent steps (reads, searches, separate test files), at most ${MAX_PARALLEL} at once; "sequence" (default) for steps that build on each other, stopping at the first failure unless keepGoing. Each command gets its own exit, output and duration.`;

/** shell.exec's schema properties for a list. */
export const BATCH_PROPERTIES = {
  commands: {
    type: 'array', minItems: 1, maxItems: MAX_BATCH,
    description: `Up to ${MAX_BATCH} commands in one call, instead of command; each with its own cwd and timeoutSeconds, else the call's.`,
    items: {
      type: 'object',
      properties: { command: { type: 'string', minLength: 1, maxLength: 8000 }, cwd: { type: 'string' }, timeoutSeconds: { type: 'integer', minimum: 1, maximum: MAX_COMMAND_SECONDS } },
      required: ['command'], additionalProperties: false,
    },
  },
  mode: { type: 'string', enum: ['parallel', 'sequence'], description: 'With commands: side by side, or one after another (default).' },
  keepGoing: { type: 'boolean', description: 'With mode sequence: true runs the rest after a failure too.' },
};

/** A list goes alone (without command, stop or wait); else why not. */
function batchConflict(args: ShellArgs): string | undefined {
  if (!Array.isArray(args.commands) || !args.commands.length) return 'Nothing ran: commands lists at least one command.';
  if (args.command || args.stop || args.wait) return 'Nothing ran: commands runs alone – without command, stop or wait.';
  return undefined;
}

/** The first Autark that runs a list; an older linked PC gets no call (registry: wire's since). */
export const BATCH_SINCE = '0.3.71';

/** The call as a linked PC knows it: a list only from BATCH_SINCE on, and how long its agent stays with it is kept here. */
export function batchWire(args: ShellArgs): { name: string; args: Record<string, unknown>; since?: string } {
  const { background: _background, seconds: stays, ...sent } = args;
  return { name: 'shell.exec', args: { ...sent, ...(args.wait && stays !== undefined ? { seconds: stays } : {}) }, ...(args.commands !== undefined ? { since: BATCH_SINCE } : {}) };
}

/** Why a list does not start, as refusedNow says it before the gate: its shape or a phone command in it. */
export function batchRefusal(args: ShellArgs, agentId?: string): string | undefined {
  return batchConflict(args) ?? args.commands?.map((item, index) => { const why = shellPhoneRefusal(item.command, agentId); return why ? `Command ${index + 1}: ${why}` : ''; }).find(Boolean);
}

/** The folders a call names – its own cwd and each listed command's – as given. */
export function batchFolders(args: ShellArgs): string[] {
  const named = [args.cwd, ...(Array.isArray(args.commands) ? args.commands.map((item) => item?.cwd) : [])];
  return [...new Set(named.filter((cwd): cwd is string => typeof cwd === 'string' && !!cwd.trim()).map((cwd) => cwd.trim()))];
}

/** A list's step as the person is asked about it: every command, one per line; resource as a single command's (files.ts shellResource). */
export function batchAction(args: ShellArgs, resource: (command: string, cwd: string | undefined) => string): ActionDescription {
  const commands = (args.commands ?? []).map((item) => item.command);
  const how = args.mode === 'parallel' ? 'side by side' : 'one after another';
  const summary = clip(`Run ${commands.length} commands ${how}: ${commands.map((command) => command.trim().replace(/\s+/g, ' ')).join(' · ')}`, 200);
  return { summary, resource: resource(commands.join(' ; '), args.cwd), reversible: false, external: false, ask: { detail: commands.join('\n'), ...(args.why ? { why: args.why } : {}) } };
}

/** shell.exec with commands: each command's folder (check.cwd: its own, else the call's) and check (check.refusal, as a single
 *  command's) before any starts; then runBatch. */
export async function runList(shell: ShellSpawn, ctx: ToolContext, args: ShellArgs, check: { cwd: (given: string | undefined) => string; refusal: (command: string, cwd: string) => string | undefined }): Promise<ToolOutput> {
  const conflict = batchConflict(args);
  if (conflict) return failure(conflict);
  const items = (args.commands ?? []).map((item) => ({ command: item.command, cwd: check.cwd(item.cwd ?? args.cwd), timeoutSeconds: item.timeoutSeconds ?? args.timeoutSeconds }));
  for (const [index, item] of items.entries()) {
    const refused = check.refusal(item.command, item.cwd);
    if (refused) return failure(`Nothing ran. Command ${index + 1}: ${refused}`);
  }
  return runBatch(shell, ctx, { items, mode: args.mode ?? 'sequence', keepGoing: args.keepGoing, env: args.env, why: args.why });
}

const clipLine = (command: string) => { const line = command.trim().split(/\r?\n/)[0]; return line.length > 120 || line !== command.trim() ? `${line.slice(0, 117)}…` : line; };
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const exitOf = (text: string) => /(?:^|\n)exit (\S+)\n?/.exec(text)?.[1] ?? '';

export async function runBatch(shell: ShellSpawn, ctx: ToolContext, input: { items: BatchItem[]; mode: BatchMode; keepGoing?: boolean; env?: Record<string, string>; why?: string }): Promise<ToolOutput> {
  const { items, mode } = input;
  const share = Math.floor(MAX_RESULT / items.length);
  const blocks: string[] = new Array(items.length);
  const results: BatchResult[] = new Array(items.length);
  const began = Date.now();
  const lines = items.map((item) => clipLine(safeRedact(ctx.services.secrets, item.command))); // masked before it is cut: half a secret is not found any more
  const head = (index: number) => `[${index + 1}/${items.length}] ${lines[index]}`;
  const skip = (index: number, why: string) => { results[index] = { index: index + 1, exit: '', ms: 0, ok: false, skipped: why }; blocks[index] = `${head(index)} – not run: ${why}`; };
  const running = new Map<number, Runs>();
  let log: ((masked: string) => void) | undefined; // once the list goes on by itself: one for all of it
  const toLog = (index: number, run: Runs) => { if (log) { log(`${head(index)}\n`); run.move?.(log); } };
  const sofar = (index: number) => { const run = running.get(index); return blocks[index] ?? (run && `${head(index)} – ${run.started?.() === undefined ? 'waits for memory' : `running\n${run.sofar?.() ?? ''}`}`); };
  const command = `${items.length} commands: ${lines.join(' · ')}`;
  ctx.late?.began({
    command, words: commandWords(ctx, command, input.why), started: () => began, spawned: () => running.size > 0 || results.some((item) => !item.skipped),
    sofar: () => items.map((_, index) => sofar(index)).filter(Boolean).join('\n\n'),
    move: (to) => { log = to; for (const block of blocks) if (block) to(`${block}\n\n`); for (const [index, run] of running) toLog(index, run); },
  });
  const one = async (index: number): Promise<boolean> => {
    if (ctx.signal.aborted) { skip(index, 'the run was stopped'); return false; }
    const { command, cwd, timeoutSeconds } = items[index];
    const start = Date.now();
    const late = ctx.late && { ...ctx.late, began: (run: Runs) => { running.set(index, run); toLog(index, run); } };
    const out = await runCommand(shell, { ...ctx, late }, { command, cwd, why: input.why, ...(timeoutSeconds ? { timeoutSeconds } : {}), ...(input.env ? { env: input.env } : {}) });
    running.delete(index);
    const ms = Date.now() - start;
    const text = out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
    results[index] = { index: index + 1, exit: exitOf(text), ms, ok: !out.isError };
    blocks[index] = `${head(index)} – ${seconds(ms)}\n${ShellOutput.cap(text, share)}`; // runCommand's text is masked already
    return !out.isError;
  };
  if (mode === 'parallel') {
    let next = 0;
    const lane = async () => { while (next < items.length) await one(next++); };
    await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, items.length) }, lane));
  } else {
    let failed = 0;
    for (let index = 0; index < items.length; index++) {
      if (failed && !input.keepGoing && !ctx.signal.aborted) skip(index, `command ${failed} failed`);
      else if (!(await one(index))) failed ||= index + 1;
    }
  }
  const ok = results.filter((item) => item.ok).length;
  const notRun = results.filter((item) => item.skipped).length;
  const failures = items.length - ok - notRun;
  const how = mode === 'parallel' ? `side by side (at most ${MAX_PARALLEL} at once)` : 'one after another';
  const summary = `${items.length} commands ${how}: ${ok} ok, ${failures} failed, ${notRun} not run – ${seconds(Date.now() - began)} in all.`;
  return { content: [{ type: 'text', text: [summary, ...blocks].join('\n\n') }], isError: failures > 0 || notRun > 0, structured: { mode, results } };
}
