// The background commands of shell.exec (`background: true`, files.ts; 16.12.2026): the call returns at once, and the agent is
// woken on its task when the command ends; one kv row per running one, so a restart before its end wakes the agent once with
// "outcome unknown" (recoverBackground).
// Round 18: each has an id; its agent stops it by id, the person's Stop or a drop of its task stops it too (no wake then),
// and its output, masked line by line, goes to a log file named in the start result.
// 23.12.2026 (2.1.177): one that a part of an agent started reports to that part, never to the agent's main turn – who reads
// its end, and when, is splits/commands.ts, which keeps its row too.
// Owns: which of them run, their stop, their log and the words of their end. Never: spawns a command (command.ts runCommand).

import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { RuntimeServices } from '../../contracts.ts';
import { KvRepo } from '../../store/kv.ts';
import type { ToolContext, ToolOutput } from '../types.ts';
import { SPLIT_TERMINAL } from '../../../shared/model/splits.ts';
import type { ShellSpawn } from './files.ts';
import { runCommand, stopHeld, stopHeldOf } from './command.ts';

/** `part`: the part that started it and reads its end; `comesBack`: whether that part still works; `byItself`: it stopped the command. */
type Running = { agentId: string; taskId?: string; controller: AbortController; stopped?: string; part?: { splitId: string; comesBack: () => boolean; byItself?: boolean } };
/** Background commands running now, by their id (round 18: each can be stopped – by its agent, the person's Stop, a drop). */
const background = new Map<string, Running>();
/** Its end brings the agent back: it wakes it, or the part that goes on with it does as it ends. What a finished part left running wakes nobody. */
const comesBack = (run: Running): boolean => run.part?.comesBack() ?? true;
/** The turn-end check: something will still wake that task. */
export function backgroundRunning(agentId: string, taskId?: string): boolean {
  return [...background.values()].some((run) => run.agentId === agentId && run.taskId === taskId && comesBack(run));
}
/** Whether any background command of this agent that will bring it back runs, on whatever task. */
export function anyBackground(agentId: string): boolean {
  return [...background.values()].some((run) => run.agentId === agentId && comesBack(run));
}
/** Ends one background or held command of this agent by its id (`splitId`: the part that asks); false when none such runs. It
 *  wakes nobody when it ends; a part whose command its origin or another part ended reads that. */
export function stopBackground(id: string, agentId: string, splitId?: string): boolean {
  if (stopHeld(id, agentId)) return true;
  const run = background.get(id);
  if (!run || run.agentId !== agentId) return false;
  const byItself = !run.part || run.part.splitId === splitId;
  run.stopped = byItself ? 'I stopped it' : splitId ? 'another part of me stopped it' : 'my origin stopped it';
  if (run.part) run.part.byItself = byItself;
  run.controller.abort();
  return true;
}
/** The person stopped the task or it was dropped (tasks/ownership.ts): its background and held commands end, waking nobody. */
export function stopBackgroundOf(taskId: string, why: string): number {
  const runs = [...background.values()].filter((run) => run.taskId === taskId);
  for (const run of runs) { run.stopped = why; run.controller.abort(); }
  return runs.length + stopHeldOf(taskId);
}

const BACKGROUND_NS = 'shell.background';
type BackgroundRow = { agentId: string; command: string; taskId?: string; conversationId?: string };

/** At start (tasks/ownership.ts recover): each background command the last run of Autark did not see end wakes its agent
 *  once – its outcome is unknown, never rerun blindly – and its row goes. Returns how many woke. */
export function recoverBackground(s: Pick<RuntimeServices, 'db' | 'wakes'> & Partial<Pick<RuntimeServices, 'log'>>): number {
  const kv = new KvRepo(s.db);
  let woken = 0;
  for (const { key, value } of kv.list<BackgroundRow>(BACKGROUND_NS)) {
    try {
      if (value?.agentId) {
        s.wakes.wake({ agentId: value.agentId, reason: 'retry', ...(value.taskId ? { taskId: value.taskId } : value.conversationId ? { conversationId: value.conversationId } : {}),
          note: `Autark restarted while my background command "${value.command}" ran; its outcome is unknown – I check its result before running it again.` });
        woken++;
      }
      kv.delete(BACKGROUND_NS, key);
    } catch (error) { s.log?.warn('background command not recovered', { error: String(error) }); }
  }
  return woken;
}

/** Starts the command without waiting; when it ends, its agent is woken on the task it came from with the exit code and
 *  last lines; a part's reports to that part (splits/commands.ts). Same limits as a waited command, not ended with the turn. No polling. */
export function runInBackground(shell: ShellSpawn, ctx: ToolContext, input: { command: string; cwd: string; timeoutSeconds?: number; env?: Record<string, string> }): ToolOutput {
  const agentId = ctx.agent.id;
  const taskId = ctx.taskId ?? ctx.split?.parentTaskId;
  const id = `bg_${randomUUID().slice(0, 8)}`;
  const run: Running = { agentId, ...(taskId ? { taskId } : {}), controller: new AbortController() };
  background.set(id, run);
  const target = taskId ? { taskId } : ctx.conversationId ? { conversationId: ctx.conversationId } : {};
  const command = input.command.slice(0, 120);
  const { splits } = ctx.services;
  const splitId = ctx.split?.splitId;
  if (splitId) {
    try {
      const stop = (why: string) => { run.stopped = why; run.controller.abort(); };
      if (splits?.commandStarted?.(splitId, { id, command, stop })) run.part = { splitId, comesBack: () => { const part = splits.get(splitId); return part !== undefined && !SPLIT_TERMINAL.includes(part.split.status); } };
    } catch (error) { ctx.services.log?.warn('background command not handed to its part', { splitId, error: String(error) }); }
  }
  // Round 18: its output, masked line by line before the write, goes to a log file files.read can follow while it runs.
  const dir = path.join(ctx.services.paths?.data ?? os.tmpdir(), 'logs', 'background');
  const file = path.join(dir, `${id}.log`);
  let writing = mkdir(dir, { recursive: true }).then(() => writeFile(file, `$ ${command}\n`)).catch(() => {});
  const log = (text: string) => { writing = writing.then(() => appendFile(file, text)).catch(() => {}); };
  // One kv row while it runs: a restart before it ends wakes its agent once (recoverBackground) instead of never. A part's has its own.
  const row = `${agentId} ${taskId ?? ''} ${id}`;
  const kv = ctx.services.db ? new KvRepo(ctx.services.db) : undefined;
  if (!run.part) try { kv?.set(BACKGROUND_NS, row, { agentId, command, ...target }, Date.now()); } catch (error) { ctx.services.log?.warn('background command not recorded', { error: String(error) }); }
  const ended = (text: string) => {
    background.delete(id);
    const lines = text.split('\n');
    log(`\n[ended: ${run.stopped ?? lines[0]}]\n`);
    const tail = [lines[0], ...lines.slice(1).slice(-20)].join('\n').slice(-2000);
    try {
      // 'schedule': automatic, as a watch's wake – it counts against the task's brake. A stopped one wakes nobody:
      // its agent or the person ended it on purpose, and a wake would restart work the person stopped.
      const note = `My background command "${command}" (${id}) ${run.stopped ? `was stopped: ${run.stopped}.` : `ended – ${tail}`}`;
      if (run.part && splits?.commandEnded?.(run.part.splitId, id, run.part.byItself ? undefined : note)) return;
      if (!run.stopped) ctx.services.wakes.wake({ agentId, reason: 'schedule', ...target, note });
      kv?.delete(BACKGROUND_NS, row); // only after the wake is stored: a wake lost in shutdown leaves the row for the next start
    } catch (error) { ctx.services.log?.warn('background command wake failed', { error: String(error) }); }
  };
  void runCommand(shell, { ...ctx, signal: run.controller.signal }, { ...input, log })
    .then((out) => ended(out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n')), (error: unknown) => {
      ctx.services.log?.warn('background command failed', { id, error: String(error) });
      ended('Could not run the command.');
    });
  const then = run.part
    ? 'When it ends I read its exit code and last lines at my next step – no need to check on it. If nothing else is left to do, I end my turn: I wait for it then and go on with it. Last words that open with "Finished", or agents.split_tell with end, end me at once; it runs on and my origin reads how it ended.'
    : `When it ends I am woken${taskId ? ` on ${taskId}` : ''} with its exit code and last lines – no need to check on it.`;
  return { content: [{ type: 'text', text: `Started in the background as ${id}; its output goes to ${file} (files.read follows it). ${then} shell.exec with stop: "${id}" ends it.` }] };
}
