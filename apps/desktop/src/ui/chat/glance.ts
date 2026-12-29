// What the work view says and draws for one running job: what the small helper chose for it in this chat (runtime/chat/glance.ts),
// as a graphic with about two words, a sentence, or both (WorkPicture.tsx draws). And the call that asks the helper: only while the
// person is at this window with the chat before them and work runs in it, a few minutes on after their last move, and at once
// when they come back. A window nobody sits at asks for nothing. The same call brings the few words for what the person is asked here.
// Owns: these texts, the pictures' numbers and when this page asks. Never: a number of its own, or a picture over what waits for the person.

import { useEffect, useRef } from 'preact/hooks';
import { signal } from '@preact/signals';
import '../../shared/api/methods-chat-work.ts'; // chats.look (module augmentation)
import type { AgentActivity, GlancePart } from '../../shared/model/runs.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { atDevice } from '../lib/at-device.ts';
import { taskViews } from '../lib/task-map.ts';
import { WAITS_FOR_YOU } from '../tasks/asks.ts';
import { capital, plainText } from './live-text.ts';

/** What the view can draw. `part` (0..1): how full a bar is; at a milestone, how far the current one is, where that is known.
 *  `count`: the real numbers under a bar; `group`: they are the whole split group's, not this part's. */
export type Picture =
  | { kind: 'bar'; part: number; count?: { done: number; total: number }; group?: true }
  | { kind: 'steps'; names: string[]; at: number; part?: number }
  | { kind: 'parts'; parts: GlancePart[] }
  | { kind: 'chart'; values: Array<{ label: string; value: number }> }
  | { kind: 'flow' };

/** `label`: the few words that stand beside the graphic in place of the sentence (`stage`). `amount`: how far it is, whole ("3 of 5
 *  pages"); `short`: the same behind the graphic ("3 / 5"). What the helper estimated always carries its "~". */
export interface Said { stage?: string; label?: string; amount?: string; short?: string; picture?: Picture }

/** The words, the amount and the picture of one job here; undefined when the helper said nothing that still holds. */
export function glanceLine(run: AgentActivity, chatId: string): Said | undefined {
  const glance = run.glances?.find((entry) => entry.chatId === chatId);
  if (!glance || run.fold || plainText(run) === WAITS_FOR_YOU) return undefined;
  const group = glance.scope === 'group';
  if (run.waiting && !group) return undefined;
  const { done, total, percent, estimate, steps, parts, chart, flow } = glance;
  const counts = done !== undefined && total !== undefined && total > 0;
  const share = percent ?? estimate;
  const part = counts ? Math.min(done / total, 1) : share !== undefined ? share / 100 : undefined;
  const portion = percent !== undefined ? `${percent}%` : estimate !== undefined ? `~${estimate}%` : '';
  const far = counts ? `${done} of ${total}${glance.unit ? ` ${glance.unit}` : ''}` : portion;
  const short = counts ? `${done.toLocaleString()} / ${total.toLocaleString()}` : portion;
  const stage = run.waiting ? plainText(run) : glance.stage ? capital(glance.stage) : undefined;
  const picture: Picture | undefined = steps?.names.length ? { kind: 'steps', ...steps, ...(part === undefined ? {} : { part }) }
    : parts?.length ? { kind: 'parts', parts }
    : chart?.length ? { kind: 'chart', values: chart }
    : part !== undefined ? { kind: 'bar', part, ...(counts ? { count: { done, total } } : {}), ...(group ? { group } : {}) }
    : flow ? { kind: 'flow' } : undefined;
  const label = picture && !run.waiting && glance.label ? capital(glance.label) : undefined;
  if (!picture && (!stage || run.waiting)) return undefined;
  return { ...(stage ? { stage } : {}), ...(label ? { label } : {}), ...(far ? { amount: group ? `Group: ${far}` : far, short } : {}), ...(picture ? { picture } : {}) };
}

const PART_WORDS: Record<GlancePart['state'], string> = { open: 'not started', now: 'at work', done: 'done', off: 'stopped' };

/** The picture in one sentence. */
export function pictureWords(picture: Picture, amount?: string): string {
  if (picture.kind === 'steps') return `${picture.names[picture.at]}, step ${picture.at + 1} of ${picture.names.length}${amount ? `, ${amount}` : ''}`;
  if (picture.kind === 'parts') return picture.parts.map((part) => `${part.name}: ${PART_WORDS[part.state]}`).join(', ');
  if (picture.kind === 'chart') return picture.values.map((entry) => `${entry.label}: ${entry.value.toLocaleString()}`).join(', ');
  if (picture.kind === 'flow') return 'at work';
  return amount ?? `${Math.round(picture.part * 100)}%`;
}

/** Up to this many things stand as pieces of the bar, more as one bar. */
export const DOTS_MAX = 10;
export const asDots = (picture: Picture): picture is Extract<Picture, { kind: 'bar' }> & { count: { done: number; total: number } } =>
  picture.kind === 'bar' && picture.count !== undefined && picture.count.total <= DOTS_MAX;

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

/** A new job gets its first drawing once it runs for some seconds (runtime/chat/glance.ts FIRST_MS): one look right after that. */
const FIRST_LOOK_MS = 10_000;
/** The first look has the questions shortened, this one fetches the words. */
const ASK_ANSWER_MS = 5_000;

/** Only a handoff, not a new step or a refreshed line, warrants another look before the next tick. */
export const liveSet = (runs: readonly AgentActivity[]) =>
  runs.filter((run) => !run.queued && !run.fold).map((run) => run.runId).sort().join(' ');

/** What the open questions ask, in a few words (runtime/chat/ask-words.ts), by to-do; `title`: the question they were made for. */
const asked = signal<ReadonlyMap<string, { title: string; words: string }>>(new Map());
const titleOf = (id: string) => taskViews.value.get(id)?.title ?? '';

/** What a to-do asks: its few words, until they are here its title. */
export function askLabel(id: string): string {
  const known = asked.value.get(id), title = titleOf(id);
  return known?.title === title ? known.words : title;
}

async function lookFor(chatId: string, asks: readonly string[]): Promise<void> {
  const titles = asks.map((id) => [id, titleOf(id)] as const);
  const { asks: words } = await rpc.call('chats.look', { id: chatId, ...(asks.length ? { asks: [...asks] } : {}) });
  if (words) asked.value = new Map([...asked.peek(), ...titles.flatMap(([id, title]) => (words[id] ? [[id, { title, words: words[id]! }] as const] : []))]);
}

/** Keep the same watcher (including its inactivity deadline) while the work changes hands. `asks`: the to-dos that ask the person something here. */
export function useLook(chatId: string, runs: readonly AgentActivity[], asks: readonly string[]): void {
  const open = asks.filter((id) => titleOf(id) && asked.value.get(id)?.title !== titleOf(id)).slice(0, 20);
  const may = (runs.length > 0 || open.length > 0) && can('chats.look');
  const changes = useRef<(() => void) | undefined>(undefined);
  const wanted = useRef(open);
  wanted.current = open;
  const active = `${liveSet(runs)}|${open.join(' ')}`;
  useEffect(() => {
    if (!may || !changes.current) return;
    const timers = [250, ...(open.length ? [ASK_ANSWER_MS] : []), FIRST_LOOK_MS].map((ms) => setTimeout(() => changes.current?.(), ms)); // 250: coalesce parts finishing together
    return () => timers.forEach(clearTimeout);
  }, [chatId, may, active]);
  useEffect(() => {
    if (!may) return;
    return watchChat({
      now: () => performance.now(), here: () => atDevice().here(), visible: () => document.visibilityState === 'visible',
      whenHere: (fn) => atDevice().whenHere(fn),
      every: (ms, fn) => { const timer = setInterval(fn, ms); return () => clearInterval(timer); },
      look: () => lookFor(chatId, wanted.current),
    }, changes);
  }, [chatId, may]);
}
