// Quiet in-window toasts (attention items and action errors). Max 3 at once (the oldest goes first); they expire,
// except one pushed with ttl 0 – a to-do or a blocker that has something to open – which stays until Open or Dismiss,
// or until the person reaches where Open leads or the to-do is finished another way (lib/store-events.ts). Feedback
// 16.11.2026 (F10): an important message (an agent's line, a mention, a link) leaves after NOTICE_ONLY_MS – it stays
// unread in its chat and the OS/phone push still goes. F25: a start notice saying an update did not install stays too –
// until its PC says something else (23.12.2026: it stood red on the phone for half an hour after the good install): each PC
// has one start line, a newer one replaces it, and the failed one goes once that PC runs another version (settleStartNotice).
// They show as lines of the status line (shell/StatusLine.tsx). B-082: a toast may carry one `action` (its button, e.g.
// a kept recording's "Transcribe again"); such a toast is the last one a newer toast pushes out. A notice with its own
// `tag` replaces the toast shown under it and goes after its `closeAfterMs` – the due notice, which the runtime builds
// once (runtime/notify/due.ts: "3 to-dos due", Open → its route, the Tasks page; feedback c0b0a7d6, 17.11.2026). 7.1.10:
// why a call ended by itself (toastError `callEnded`) stays until Dismiss or the next call, shows whole, and no newer
// toast pushes it out.
// Konrad 24.11.2026: an action that failed only because the connection was away is no toast (toastError, `unsent`).
// Owns: the toast queue. Never: OS notifications (main process), their look or persistent state, or a notice's wording.

import { signal } from '@preact/signals';
import type { EventMap } from '../../shared/api/events.ts';
import { connectionFailure } from './rpc-error.ts';

export interface Toast {
  id: number;
  title: string;
  body?: string;
  conversationId?: string;
  /** The to-do the attention item is about (Open opens it on the Tasks page). */
  taskId?: string;
  tone?: 'info' | 'error';
  /** B-082: the toast's own button (it closes the toast). */
  action?: { label: string; run: () => void };
  /** The notice's in-app place ('#/tasks'): Open goes there when the toast has no chat or to-do. */
  route?: string;
  /** The notice's own tag: a newer toast with it replaces this one (the due notice, a PC's start notice). */
  tag?: string;
  /** A failed start notice: the version its PC ran then. It is true only as long as that PC runs it. */
  still?: string;
  /** 7.1.10: says why a call ended by itself. */
  callEnded?: true;
}

export const toasts = signal<Toast[]>([]);
let nextId = 1;

/** A toast; `ttlMs` 0 keeps it until Open or Dismiss (0, never Infinity: so long a timer fires at once). */
export function pushToast(toast: Omit<Toast, 'id'>, ttlMs = 6000): void {
  const id = nextId++;
  const list = [...toasts.value, { ...toast, id }];
  while (list.length > 3) { const plain = list.findIndex((entry) => !entry.action && !entry.callEnded); list.splice(plain >= 0 ? plain : list.findIndex((entry) => !entry.callEnded), 1); }
  toasts.value = list;
  if (ttlMs > 0) setTimeout(() => dismissToast(id), ttlMs);
}

export function dismissToast(id: number): void {
  toasts.value = toasts.value.filter((toast) => toast.id !== id);
}

/** Drops the toasts that `test` picks, e.g. those about a chat just opened (peek: an effect calling it does not follow the toasts). */
export function dismissToastsWhere(test: (toast: Toast) => boolean): void {
  const list = toasts.peek();
  const kept = list.filter((toast) => !test(toast));
  if (kept.length !== list.length) toasts.value = kept;
}

/** Kinds that ask something of the person: their toast stays until Open or Dismiss. */
const LASTING: ReadonlySet<EventMap['notify']['kind']> = new Set(['todo', 'blocker']);

/**
 * Feedback F09/F10 (16.11.2026): an important notice – an agent's message, a mention, "office-pc is now linked" – and
 * a to-do or blocker with nothing to open stay a while longer than a reply and then go by themselves.
 */
export const NOTICE_ONLY_MS = 20_000;

/**
 * A runtime notification as a toast: to-dos and blockers stay (one with nothing to open expires late), important lines
 * expire late, replies and results expire. A notice with its own tag replaces the toast under that tag, and one with
 * closeAfterMs goes after it (the due notice: one toast, never three stacked – feedback c0b0a7d6, 17.11.2026).
 */
export function toastNotification(note: EventMap['notify']): void {
  const toast = {
    title: note.title, body: note.body, conversationId: note.conversationId,
    ...(note.taskId ? { taskId: note.taskId } : {}), ...(note.route ? { route: note.route } : {}), ...(note.tag ? { tag: note.tag } : {}),
  };
  if (note.tag) dismissToastsWhere((shown) => shown.tag === note.tag);
  const opens = Boolean(note.conversationId || note.taskId);
  pushToast(toast, note.closeAfterMs && note.closeAfterMs > 0 ? note.closeAfterMs
    : LASTING.has(note.kind) ? (opens ? 0 : NOTICE_ONLY_MS) : note.kind === 'important' ? NOTICE_ONLY_MS : undefined);
}

/** The PC (with its company) a start notice is from, as system.info names it, and the version it runs. */
export interface StartedPc { deviceId: string; version: string }
const startTag = (pc: StartedPc): string => `start:${pc.deviceId}`;

/** RC1: the start notice ("Updated to X · …") as a toast, in place of the same PC's older one; F25: one saying an update did not install stays until Dismiss or settleStartNotice. */
export function toastStartNotice(notice: { text: string; failed?: true }, pc: StartedPc): void {
  const tag = startTag(pc);
  dismissToastsWhere((shown) => shown.tag === tag);
  if (notice.failed) pushToast({ title: notice.text, tone: 'error', tag, still: pc.version }, 0);
  else pushToast({ title: notice.text, tag });
}

/** "did not install · still on X" goes once its PC runs another version, also when that start has no notice to show. */
export function settleStartNotice(pc: StartedPc): void {
  const tag = startTag(pc);
  dismissToastsWhere((shown) => shown.tag === tag && shown.still !== undefined && shown.still !== pc.version);
}

/**
 * What did not go out while the connection was away (connectionFailure 'unsent'): the titles of those failed actions,
 * each once. The connection line's watch (shell/connection-line.ts reportUnsent) says them in one quiet toast once the
 * connection is back, and empties this – never a red toast per action while it is away.
 */
export const unsent = signal<string[]>([]);

/** Shows a short error toast for a failed action – but a failure that only says the connection was away is no toast
 *  (Konrad 24.11.2026: one quiet line for all of them, the status line's connection line): 'lost' (it was on its way and
 *  may have arrived) says nothing more, 'unsent' is said once afterwards (unsent). `callEnded`: a call ended by itself –
 *  whoever was not looking reads why later, so it stays (clearCallEnded takes it away); there is one, the newest: three would fill the line. */
export function toastError(error: unknown, title = 'Action failed', callEnded = false): void {
  const failure = connectionFailure(error);
  if (failure) {
    if (failure === 'unsent' && !unsent.peek().includes(title)) unsent.value = [...unsent.peek(), title];
    return;
  }
  const body = error instanceof Error ? error.message : typeof error === 'string' ? error : undefined;
  if (!callEnded) { pushToast({ title, body, tone: 'error' }); return; }
  clearCallEnded();
  pushToast({ title, body, tone: 'error', callEnded: true }, 0);
}

/** The next call starts: what said why the last one ended goes. */
export function clearCallEnded(): void {
  dismissToastsWhere((shown) => shown.callEnded === true);
}
