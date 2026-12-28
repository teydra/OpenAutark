// What the work view says and draws for one running job: what the small helper chose for it in this chat (runtime/chat/glance.ts),
// as a sentence, an amount in words and at most one picture (WorkPicture.tsx). And the call that asks the helper: only while the
// person is at this window with the chat before them and work runs in it, a few minutes on after their last move, and at once
// when they come back. A window nobody sits at asks for nothing.
// Owns: these texts, the pictures' numbers and when this page asks. Never: a number of its own, or a picture over what waits for the person.

import { useEffect, useRef } from 'preact/hooks';
import '../../shared/api/methods-chat-work.ts'; // chats.look (module augmentation)
import type { AgentActivity, GlancePart } from '../../shared/model/runs.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { atDevice } from '../lib/at-device.ts';
import { WAITS_FOR_YOU } from '../tasks/asks.ts';
import { capital, plainText } from './live-text.ts';

/** What the view can draw. `part` (0..1): how full a bar is; at a milestone, how far the current one is, where that is known. */
export type Picture =
  | { kind: 'bar'; part: number }
  | { kind: 'steps'; names: string[]; at: number; part?: number }
  | { kind: 'parts'; parts: GlancePart[] }
  | { kind: 'chart'; values: Array<{ label: string; value: number }> };

export interface Said { stage?: string; amount?: string; picture?: Picture }

/** The sentence, the amount and the picture of one job here; undefined when the helper said nothing that still holds. */
export function glanceLine(run: AgentActivity, chatId: string): Said | undefined {
  const glance = run.glances?.find((entry) => entry.chatId === chatId);
  if (!glance || run.fold || plainText(run) === WAITS_FOR_YOU) return undefined;
  const group = glance.scope === 'group';
  if (run.waiting && !group) return undefined;
  const { done, total, percent, steps, parts, chart } = glance;
  const counts = done !== undefined && total !== undefined && total > 0;
  const part = counts ? Math.min(done / total, 1) : percent !== undefined ? percent / 100 : undefined;
  const far = counts ? `${done} of ${total}${glance.unit ? ` ${glance.unit}` : ''}` : percent !== undefined ? `${percent}%` : '';
  const stage = run.waiting ? plainText(run) : glance.stage ? capital(glance.stage) : undefined;
  const picture: Picture | undefined = steps?.names.length ? { kind: 'steps', ...steps, ...(part === undefined ? {} : { part }) }
    : parts?.length ? { kind: 'parts', parts }
    : chart?.length ? { kind: 'chart', values: chart }
    : part === undefined ? undefined : { kind: 'bar', part };
  if (!picture && (!stage || run.waiting)) return undefined;
  return { ...(stage ? { stage } : {}), ...(far ? { amount: group ? `Group: ${far}` : far } : {}), ...(picture ? { picture } : {}) };
}

const PART_WORDS: Record<GlancePart['state'], string> = { open: 'not started', now: 'at work', done: 'done', off: 'stopped' };

/** The picture in one sentence. */
export function pictureWords(picture: Picture, amount?: string): string {
  if (picture.kind === 'steps') return `${picture.names[picture.at]}, step ${picture.at + 1} of ${picture.names.length}${amount ? `, ${amount}` : ''}`;
  if (picture.kind === 'parts') return picture.parts.map((part) => `${part.name}: ${PART_WORDS[part.state]}`).join(', ');
  if (picture.kind === 'chart') return picture.values.map((entry) => `${entry.label}: ${entry.value.toLocaleString()}`).join(', ');
  return amount ?? `${Math.round(picture.part * 100)}%`;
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
