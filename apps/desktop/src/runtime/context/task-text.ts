// A quest or to-do whole, as the agent reads it (Quests round 20.11.2026: "## Current quest" / "## Current to-do" and
// tasks.list with an id, context/quest-text.ts adds the quest as it stands): its id and state (open, waiting on whom
// since when, paused, done, dropped), the person's time – work among agents has none (VERGESSEN.md finding 1) –, the chat
// it was started from (its origin – rebuild tasks P2: never where it lives) or an ask's chat, who gave it, done-when, its wait, notes (whole – bounded where they are written; a plugin's quoted, plugin-label.ts), files with
// their place, what it used so far (16.12.2026), facts and the result. The goal chain for the checkpoint. Times in the live part's one
// absolute form (time.ts dueText; a day without a time by its day – todoWhen). A plugin's title, done-when and result stand as its words.
// Owns: that rendering and its caps; the walk up the parents (bounded, cycle-safe).
// Never: claims verification the task row does not record, counts turns, or prints a time on agent work.

import { repeatText } from '../../shared/model/repeat.ts';
import { watchWords } from '../../shared/text/watch-words.ts';
import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { giverOf, isFinished, isPaused, type Task, type TaskView, ownerOf } from '../../shared/model/tasks.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { dueText, todoWhen } from './time.ts';
import { attachmentLines } from './render.ts';
import { notesBlock, said } from '../../shared/text/plugin-label.ts';
import { externalName, isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { endedBy } from '../tasks/taken.ts';
import { namesFor, waitWords, type NoteNames } from '../tasks/names.ts';
import { originChat } from '../../shared/model/origin.ts';
import { spentText } from '../../shared/text/run-cost.ts';

const MAX_FACTS = 8;

/** Titles of the parent chain, nearest first (max 4), each cut at `max` signs when given. */
export function goalChain(services: RuntimeServices, task: Task, max?: number): string[] {
  const out: string[] = [];
  const seen = new Set([task.id]);
  let parentId = task.parentId;
  while (parentId && !seen.has(parentId) && out.length < 4) {
    seen.add(parentId);
    const parent = services.tasks.get(parentId);
    if (!parent) break;
    out.push(said(parent.createdBy, parent.title, max));
    parentId = parent.parentId;
  }
  return out;
}

/** The files the task was posted with, each with its place (no file reads here; media.view/media.transcribe open them). */
function fileLines(services: RuntimeServices, task: TaskView, zone: string, now: number): string[] {
  if (!task.files?.length) return [];
  try {
    return attachmentLines({ services, agentId: task.assigneeId ?? '', humanName: '', zone, now }, task.files, undefined, false).lines;
  } catch {
    return task.files.map((file) => `[Attached file: ${file.name}] (${file.mime}, ${file.fileId})`);
  }
}

/** Why a task waits, for a model. "After: <titles>" (tasks/depends.ts) names the to-dos by their ids when one of them is a plugin's. */
export function waitWhy(services: Pick<RuntimeServices, 'tasks'>, wait: NonNullable<Task['waitingOn']>): string {
  const ids = wait.on === 'task' && wait.why.startsWith('After: ') ? wait.ids ?? [] : [];
  return ids.some((id) => isPluginAuthor(services.tasks.get(id)?.createdBy)) ? `After: ${ids.join(', ')}` : wait.why;
}

/** Its state in words: "open", "waiting on Felix since Thu 12 Nov 19:41: why", "paused by Felix", "done", "dropped". */
export function stateWords(task: Pick<Task, 'status' | 'waitingOn'>, names: NoteNames, now: number, why = true): string {
  const wait = task.waitingOn;
  if (task.status !== 'waiting' || !wait) return task.status;
  if (isPaused(task)) return `paused by ${names.nameOf(wait.who ?? HUMAN_ID)}`;
  return `waiting on ${waitWords(task, names)} since ${dueText(wait.since, names.zone, now)}${why ? `: ${excerpt(wait.why, 120)}` : ''}`;
}

/** Creation is immutable; task movement is not the same as a technical row update. */
export function taskAge(task: Task, zone: string, now: number): string {
  const created = `Created on ${dueText(task.createdAt, zone, now)}`;
  return isFinished(task.status) ? created : `${created} · Stuck since ${dueText(task.ledger.movedAt ?? task.createdAt, zone, now)}`;
}

/** A command a done-when names: `in backticks`, a known runner's line ("npm test …") or "<x> exits 0". */
const COMMAND = /`([^`\n]+)`|\b((?:npm|npx|pnpm|yarn|node|tsc|pytest|python|cargo|go|make|dotnet|gradle|mvn|deno|bun)\s(?:(?! exits?\b| pass| green| in )[^,;\n])+)|([\w:./-]+) exits? (?:with )?0\b/i;

/** An open task whose done-when names a command hears, beside it, that the command's own run belongs in its evidence – a hint, no
 *  gate: nothing runs it and nothing stops a done without it (tasks.finish keeps the first close, so the hint stands before it).
 *  None for a plugin's: its words never become an order in Autark's voice. */
export function doneCommandHint(task: Pick<Task, 'doneWhen' | 'status'> & Partial<Pick<Task, 'createdBy'>>): string {
  const found = !isFinished(task.status) && task.doneWhen && !isPluginAuthor(task.createdBy) ? COMMAND.exec(task.doneWhen) : null;
  const command = found && (found[1] ?? found[2] ?? found[3]).trim().replace(/[.:]+$/, '');
  return command ? ` (it names a command: I run \`${command}\` myself and put its run and exit code in evidence as a check when I close it)` : '';
}

/** How sure a result is, as the row records it. A plugin that ends its own to-do is no agent: nobody has looked at it. */
export function resultWord(task: Pick<Task, 'createdBy' | 'ledger' | 'result'>): string {
  const by = endedBy(task);
  if (task.result?.verification === 'claimed_by_agent' && isPluginAuthor(by)) return `claimed by the plugin "${externalName(by)}", not checked`;
  return (task.result?.verification ?? '').replace(/_/g, ' ');
}

/** The whole quest or to-do under `heading`. */
export function renderTask(services: RuntimeServices, task: TaskView, zone: string, heading: string): string {
  const now = services.clock.now();
  const names = namesFor(services, zone);
  const head = [task.id, stateWords(task, names, now, false)];
  if (task.priority > 0) head.push(task.priority === 2 ? 'urgent' : 'high priority');
  if (task.at !== undefined) head.push(`at ${todoWhen({ at: task.at, minutes: task.minutes }, zone, now)}${task.minutes ? ` for ${task.minutes} min` : ''}`);
  if (task.ledger.repeat) head.push(`repeats ${repeatText(task.ledger.repeat)}`);
  if (task.ledger.watch) head.push(`wakes me ${watchWords(task.ledger.watch.on)}`);
  const from = originChat(task.origin);
  if (task.conversationId) head.push(`asked in ${task.conversationId}`); // an ask block's to-do: the chat of its message
  else if (from) head.push(`started from chat ${from}`);
  const lines = [heading, head.join(' · '), `Title: ${said(task.createdBy, task.title)}`, `Owner: ${names.nameOf(ownerOf(task))}`];
  lines.push(taskAge(task, zone, now));
  if (task.spent) lines.push(`Used so far: ${spentText(task.spent)} (its turns and its parts')`); // 16.12.2026: what this work costs
  const giver = giverOf(task);
  if (giver !== task.assigneeId && giver !== ownerOf(task)) lines.push(`Given by: ${names.nameOf(giver)}`);
  if (task.doneWhen || !isFinished(task.status)) lines.push(`Done when: ${task.doneWhen ? said(task.createdBy, task.doneWhen) : 'not set yet.'}${doneCommandHint(task)}`);
  if (task.status === 'waiting' && task.waitingOn) {
    const state = stateWords({ ...task, waitingOn: { ...task.waitingOn, why: waitWhy(services, task.waitingOn) } }, names, now);
    lines.push(`${state[0].toUpperCase()}${state.slice(1)}`);
  }
  if (task.dependsOn?.length) lines.push(`After: ${task.dependsOn.join(', ')}`);
  if (task.notes.trim()) lines.push(notesBlock(task));
  const files = fileLines(services, task, zone, now);
  if (files.length) lines.push(`Files:\n${files.join('\n')}`);
  const facts = (task.ledger.facts ?? []).slice(-MAX_FACTS);
  if (facts.length) lines.push(`Facts:\n${facts.map((fact) => `- ${excerpt(fact, 300)}`).join('\n')}`);
  if (task.result) {
    const evidence = task.result.evidence.map((item) => item.label).slice(0, 6).join('; ');
    const note = task.result.verificationNote?.trim();
    lines.push(`Result: ${said(endedBy(task), task.result.summary, 300)} (${resultWord(task)})${evidence ? ` · evidence: ${evidence}` : ''}${note ? ` – ${note}` : ''}`);
  }
  return lines.join('\n');
}
