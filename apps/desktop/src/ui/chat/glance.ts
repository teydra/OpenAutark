// A live bar line's short progress line (27.12.2026): what the small helper chose for this job in this chat
// (runtime/chat/glance.ts) – words, a count or a percentage – as the line draws it, with a small meter for the numbers. And
// the call that asks for it: only while the person is at this window with the chat before them and work runs in it, a few
// minutes on after their last move, and at once when they come back. A window nobody sits at asks for nothing.
// Owns: these texts, the meter's numbers and when this page asks. Never: a number of its own, or a line over what waits for the person.

import { useEffect, useRef } from 'preact/hooks';
import '../../shared/api/methods-chat-work.ts'; // chats.look (module augmentation)
import type { AgentActivity } from '../../shared/model/runs.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { atDevice } from '../lib/at-device.ts';
import { WAITS_FOR_YOU } from '../tasks/asks.ts';
import { doingText } from './live-text.ts';

/** `steps`: how many pieces the meter has when each can be seen on its own; without it the meter is one bar filled to `part` (0..1). */
export interface Meter { part: number; done: number; steps?: number }

/** More pieces than this are one bar: single ones could not be told apart at this width. */
export const STEPS_MAX = 10;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Keep the count separate: the stage can end in an ellipsis without taking the count with it. */
export function glanceLine(run: AgentActivity, chatId: string): { stage?: string; amount?: string; meter?: Meter } | undefined {
  const glance = run.glances?.find((entry) => entry.chatId === chatId);
  if (!glance || run.fold || doingText(run) === WAITS_FOR_YOU) return undefined;
  const group = glance.scope === 'group';
  if (run.waiting && !group) return undefined;
  const { done, total, percent } = glance;
  const counts = done !== undefined && total !== undefined && total > 0;
  const far = counts ? `${done} of ${total}${glance.unit ? ` ${glance.unit}` : ''}` : percent !== undefined ? `${percent}%` : '';
  const stage = run.waiting ? doingText(run) : glance.stage ? capital(glance.stage) : undefined;
  if (!far && (!stage || run.waiting)) return undefined;
  const meter = counts ? { part: done / total, done, ...(total <= STEPS_MAX ? { steps: total } : {}) } : percent !== undefined ? { part: percent / 100, done: percent } : undefined;
  return { ...(stage ? { stage } : {}), ...(far ? { amount: group ? `Group: ${far}` : far, meter } : {}) };
}

/** While the person looks at the chat, this often the runtime hears it (it decides itself whether a new line is due). */
export const LOOK_MS = 30_000;
/** Somebody who reads or watches moves nothing for a while: this long after their last move they still count as looking. */
export const WATCH_MS = 5 * 60_000;

/** The page's side of the looking, apart from the component so that a test can drive it. */
export interface LookPage {
  now(): number;
  here(): boolean;
  /** The window is on the screen at all. */
  visible(): boolean;
  whenHere(fn: () => void): () => void;
  every(ms: number, fn: () => void): () => void;
  /** Rejects when this runtime does not know the call or the chat: then the page stops asking. */
  look(): Promise<unknown>;
}

/** Tells the runtime that somebody looks, until the returned stop runs. */
export function watchChat(page: LookPage, changes?: { current?: (() => void) | undefined }): () => void {
  let last = -Infinity;
  let over = false;
  const look = () => {
    if (page.here()) last = page.now();
    if (over || !page.visible() || page.now() - last >= WATCH_MS) return;
    page.look().catch((error: unknown) => {
      const code = (error as { code?: unknown } | null)?.code;
      if (code === 'not_found' || code === 'forbidden' || code === 'bad_request') over = true; // an older PC, or no chat of theirs; a lost line may come back
    });
  };
  const offs = [page.whenHere(look), page.every(LOOK_MS, look)];
  if (changes) changes.current = look;
  return () => { over = true; if (changes) changes.current = undefined; for (const off of offs) off(); };
}

/** Only a handoff, not a new step or a refreshed line, warrants another look before the next tick. */
export const liveSet = (runs: readonly AgentActivity[]) =>
  runs.filter((run) => !run.queued && !run.fold).map((run) => run.runId).sort().join(' ');

/** Keep the same watcher (including its inactivity deadline) while the work changes hands. */
export function useLook(chatId: string, runs: readonly AgentActivity[]): void {
  const may = runs.length > 0 && can('chats.look');
  const changes = useRef<(() => void) | undefined>(undefined);
  const active = liveSet(runs);
  useEffect(() => {
    if (!may || !changes.current) return;
    const timer = setTimeout(changes.current, 250); // coalesce parts finishing together
    return () => clearTimeout(timer);
  }, [chatId, may, active]);
  useEffect(() => {
    if (!may) return;
    return watchChat({
      now: () => performance.now(), here: () => atDevice().here(), visible: () => document.visibilityState === 'visible',
      whenHere: (fn) => atDevice().whenHere(fn),
      every: (ms, fn) => { const timer = setInterval(fn, ms); return () => clearInterval(timer); },
      look: () => rpc.call('chats.look', { id: chatId }),
    }, changes);
  }, [chatId, may]);
}
