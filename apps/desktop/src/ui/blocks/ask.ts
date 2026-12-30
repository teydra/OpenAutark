// Answering ask blocks from anywhere (chat, "For you" list, PWA): where the answer goes,
// whether a block is already answered, and the one-line receipt text. An 'approve' answer is a plain
// answer like any other ({approved, note?}) – nothing is binding. B-076: a click is the person's own line
// (shared/blocks/answer-text.ts); an answered block in the chat shows what it asked, their line below what they picked.
// 04.12.2026 (A3 rule 4): which to-do is an ask (isAskTask – drawn by AskCard.tsx away from its line, by its message in
// the room), the block as a card draws it under its own question and context (shownBlock) and the card's receipt words
// ("You answered: …"). The scroll to an ask's line is the one jump of every surface (tasks/jump.ts openTask,
// jumpToMessage – MessageList pages back to it).
// Owns: AskTarget, submitAnswer(), answerFromNotice() (a phone notice's button), submitSnooze(), useAnswered(), receipt summaries, the asked text and those readings.
// Never: draws anything, scrolls, or decides where an ask stands on a page.

import { useEffect, useState } from 'preact/hooks';
import type { UiBlock } from '../../shared/blocks/catalog.ts';
import { appWidgetOf } from '../../shared/blocks/app-todo.ts';
import { answerText, oneLine } from '../../shared/blocks/answer-text.ts';
import { blockKey } from '../../shared/blocks/parse.ts';
import { HUMAN_ID, newId } from '../../shared/ids.ts';
import type { AskView } from '../../shared/model/ask-view.ts';
import { isFinished, type Task, ownerOf } from '../../shared/model/tasks.ts';
import { durationClock } from '../../shared/text/media-ref.ts';
import { rpc } from '../lib/rpc.ts';
import { onNative } from '../pwa/native-port.ts';

export type AskTarget =
  | { kind: 'block'; messageId: string; blockIndex: number }
  | { kind: 'task'; taskId: string; messageId?: string; blockIndex?: number };

export function targetKey(target: AskTarget): string {
  if (target.kind === 'block') return blockKey(target.messageId, target.blockIndex);
  return target.messageId !== undefined && target.blockIndex !== undefined ? blockKey(target.messageId, target.blockIndex) : `task_${target.taskId}`;
}

/**
 * Sends the human's answer. Idempotent per click via clientId (double-tap guard). 22.12.2026: a to-do its agent already
 * ended takes no late answer – then this answers what stands on it instead (undefined: the answer counts). 30.12.2026:
 * `asked` is the id of the block they saw; null: the question had changed, the answer went to its agent and the new one is open.
 */
export async function submitAnswer(target: AskTarget, given: unknown, asked?: string): Promise<string | undefined | null> {
  const clientId = newId('up');
  const answer = asked && given && typeof given === 'object' && !Array.isArray(given) ? { ...given, asked } : given;
  const task = target.kind === 'task' ? await rpc.call('tasks.finish', { id: target.taskId, answer, clientId })
    : (await rpc.call('blocks.answer', { messageId: target.messageId, blockIndex: target.blockIndex, answer, clientId })).task;
  if (asked && task && !isFinished(task.status) && task.widget?.id !== asked) return null;
  return task && isFinished(task.status) && task.result?.answer === undefined ? standing(task) : undefined;
}

type Ended = Pick<Task, 'status' | 'result'>;
const standing = (task: Ended): string => task.result?.summary || (task.status === 'dropped' ? 'Dropped' : 'Done');

/** The same for a plain to-do's one "Done", which carries no answer: what stands when it was over before the tap. */
export function overBefore(task: Ended): string | undefined {
  return isFinished(task.status) && (task.status === 'dropped' || task.result?.verification !== 'reported_by_human') ? standing(task) : undefined;
}

/**
 * A to-do answered by a button on its phone notice – the iPhone app's {t:'notice.answer', id: <to-do>, answer: <label>}
 * (the Android app answers over its own link, NoticeAnswer.java): the same line as a click here. Anything else: nothing.
 */
export function answerFromNotice(msg: Record<string, unknown>): Promise<unknown> | undefined {
  if (typeof msg.id !== 'string' || typeof msg.answer !== 'string') return undefined;
  return submitAnswer({ kind: 'task', taskId: msg.id }, { choice: msg.answer }).catch(() => undefined);
}
onNative('notice.answer', (msg) => { void answerFromNotice(msg); });

/** Snoozes the to-do behind a widget until `until` (F03); answers the time it got (an ask's deadline caps it). */
export async function submitSnooze(target: AskTarget, until: number): Promise<number> {
  const ref = target.kind === 'task' ? { id: target.taskId } : { messageId: target.messageId, blockIndex: target.blockIndex };
  return (await rpc.call('todos.snooze', { ...ref, until })).at ?? until;
}

/** Answered state shared by every mounted widget of the same block (chat + list at once). */
const answered = new Map<string, string>();
const listeners = new Set<() => void>();
let listening = false;

function markAnswered(key: string, summary: string): void {
  answered.set(key, summary);
  for (const fn of [...listeners]) fn();
}

function listen(): void {
  if (listening) return;
  listening = true;
  // A receipt message (kind 'answer') names the block it answers.
  rpc.on('message.created', message => {
    const meta = message.meta?.answer;
    if (message.kind === 'answer' && meta?.blockKey) markAnswered(meta.blockKey, meta.summary);
  });
}

/** Local optimistic receipt after a successful submit. */
export function noteAnswered(target: AskTarget, summary: string): void {
  markAnswered(targetKey(target), summary);
}

/** The receipt held for a target now (no subscription – useAnswered reads it and redraws on a change). */
export const answeredOf = (target: AskTarget): string | undefined => answered.get(targetKey(target));

/**
 * Receipt text if the block is answered (undefined while open). Block targets ask the runtime
 * once (`blocks.state`); task targets are open by definition (answered tasks leave the list).
 */
export function useAnswered(target: AskTarget): string | undefined {
  const key = targetKey(target);
  const [, force] = useState(0);
  useEffect(() => {
    listen();
    const fn = () => force(n => n + 1);
    listeners.add(fn);
    if (target.kind === 'block' && !answered.has(key)) {
      rpc.call('blocks.state', { messageId: target.messageId, blockIndex: target.blockIndex }).then(({ state }) => {
        const value = state as { answered?: boolean; answer?: unknown; summary?: string } | null | undefined;
        if (value && (value.answered || value.answer !== undefined)) markAnswered(key, value.summary ?? 'Answered');
      }).catch(() => undefined);
    }
    return () => { listeners.delete(fn); };
  }, [key]);
  return answeredOf(target);
}

/**
 * One-line receipt: the person's own line on one line – "Approved", "Recorded 0:48", the picked option's text
 * (shared/blocks/answer-text.ts, the same words the chat shows as their line).
 */
export function receiptFor(block: UiBlock, answer: unknown): string {
  return oneLine(answerText(block, answer), 160);
}

/**
 * What an answered block asked (its title, question, action, label or first instruction line) – shown in its place in
 * the chat, where the person's own line below says what they picked (B-076: the click appears once). Undefined: none.
 */
export function askedText(block: UiBlock): string | undefined {
  for (const value of [block.title, block.question, block.action, block.label, block.instructions]) {
    const line = typeof value === 'string' ? value.split('\n')[0].replace(/[*_`#>]/g, '').trim() : '';
    if (line) return line.length > 120 ? `${line.slice(0, 119)}…` : line;
  }
  return undefined;
}

/** The receipt a card turns into after the person's answer. */
export const youAnswered = (summary: string): string => `You answered: ${summary}`;

/**
 * An ask: someone else's open to-do for `person` with a widget to answer it by – not a timer (the person's own reminder),
 * not a mini-app (its own work surface). The room draws it by its message; AskCard.tsx wherever it stands away from it.
 */
export function isAskTask(task: Pick<Task, 'kind' | 'assigneeKind' | 'assigneeId' | 'createdBy' | 'status' | 'widget'>, person: string = HUMAN_ID): boolean {
  return madeAsAsk(task, person) && !isFinished(task.status);
}

/** Made as an ask, open or answered: someone else's to-do for `person` with a widget to answer it by (isAskTask without its state). */
export function madeAsAsk(task: Pick<Task, 'kind' | 'assigneeKind' | 'assigneeId' | 'createdBy' | 'widget'>, person: string = HUMAN_ID): boolean {
  const widget = task.widget;
  return Boolean(widget) && widget!.type !== 'timer' && !appWidgetOf(widget) && task.kind !== 'quest' && task.assigneeKind === 'human'
    && ownerOf(task) === person && task.createdBy !== person;
}

/** A block a list row answers in place (buttons, one field); anything richer (a recording, a form of several fields …) opens in its chat. */
export const answersInPlace = (block: UiBlock | undefined): boolean => block !== undefined
  && (['choice', 'confirm', 'approve'].includes(block.type) || (block.type === 'form' && Array.isArray(block.fields) && block.fields.length === 1));

/**
 * The block as a card draws it under its own question and context: without the title, question or confirm instructions
 * that repeat the card's question and without a `why` its context already holds, so nothing stands twice.
 */
export function shownBlock(block: UiBlock, view: Pick<AskView, 'question' | 'context'>): UiBlock {
  const repeats = (value: unknown) => typeof value === 'string' && value.trim() === view.question.trim();
  const said = (value: unknown) => typeof value === 'string' && value.trim() !== '' && view.context.includes(value.trim());
  const shown: UiBlock = { ...block };
  if (repeats(shown.title)) delete shown.title;
  if (repeats(shown.question)) delete shown.question;
  if (repeats(shown.instructions)) shown.instructions = ''; // a confirm's Done stands alone then
  if (said(shown.why)) delete shown.why;
  return shown;
}

/** A recording's length or position, to the nearest second. */
export const duration = (seconds: number): string => durationClock(Math.round(seconds) * 1000);
