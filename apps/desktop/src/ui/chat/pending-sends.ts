// The composer's outgoing lines, separate from the canonical transcript. The request's clientId
// matches the stored message, even if the server rewrote the text (e.g. saved pasted keys).
// Mika 29.11.2026 (S9 0.3.23, task_9nehrs6z): a line that only waits for its PC – the connection was away, nothing or
// maybe something went out – is held: it keeps its clock ('sending'), is kept on the device (outbox-store.ts) and goes
// again by itself with the same clientId (composer/send.ts flushHeld); the PC keeps one message per clientId. Only a
// send the PC refused is 'failed' (Send again).
// Owns: pending send state, the held lines and reconciliation. Never: renders or sends requests.
import { batch, signal } from '@preact/signals';
import type { ParamsOf } from '../../shared/api/methods.ts';
import type { Attachment, Message } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { putMessage } from '../lib/store.ts';
import { dropLine, keepLine, keptLines } from './outbox-store.ts';

export interface PendingSend {
  clientId: string;
  conversationId: string;
  body: string;
  attachments: readonly Attachment[];
  createdAt: number;
  state: 'transcribing' | 'sending' | 'failed';
  preview?: () => string;
  error?: string;
}

export const pendingSends = signal<readonly PendingSend[]>([]);

/** What a send needs to go again; `staged` is the emptied draft it left (cleared once the line is sent, if untouched). */
export type Retry = { params: ParamsOf<'messages.send'>; deviceId?: string; remote: boolean; staged?: object };
const retries = new Map<string, Retry>();
const held = new Set<string>(); // lines that wait for their PC and go by themselves (not while one is on its way)

export function addPending(line: Omit<PendingSend, 'createdAt'>): void {
  const previous = pendingSends.peek().find((item) => item.clientId === line.clientId);
  const entry = { ...line, createdAt: previous?.createdAt ?? Date.now() };
  pendingSends.value = previous
    ? pendingSends.peek().map((item) => item === previous ? entry : item)
    : [...pendingSends.peek(), entry];
}

export function updatePending(clientId: string, change: Partial<Pick<PendingSend, 'state' | 'error'>>): void {
  const list = pendingSends.peek();
  if (list.some((item) => item.clientId === clientId)) {
    pendingSends.value = list.map((item) => item.clientId === clientId ? { ...item, ...change } : item);
  }
}

export function removePending(clientId: string): void {
  retries.delete(clientId);
  held.delete(clientId);
  void dropLine(clientId);
  const list = pendingSends.peek();
  if (list.some((item) => item.clientId === clientId)) pendingSends.value = list.filter((item) => item.clientId !== clientId);
}

export function resolvePending(clientId: string, message: Message): void {
  batch(() => { putMessage(message); removePending(clientId); });
}

/** A final failure (the PC answered no, or the send cannot go to its PC at all): marked, with Send again. */
export function failPending(clientId: string, error: string, retry: Retry): void {
  retries.set(clientId, retry);
  held.delete(clientId);
  void dropLine(clientId);
  updatePending(clientId, { state: 'failed', error });
}

/** Keeps a line on the device while its first try waits for the connection (rpc's queue) – nothing is held yet. */
export function keepPending(clientId: string, retry: Retry): void {
  const line = pendingSends.peek().find((item) => item.clientId === clientId);
  if (line) void keepLine({ clientId, conversationId: line.conversationId, body: line.body, createdAt: line.createdAt, params: retry.params, deviceId: retry.deviceId, remote: retry.remote });
}

/** The line waits for its PC: its clock stays, it is kept on the device and goes by itself on the next connection. */
export function holdPending(clientId: string, retry: Retry): void {
  retries.set(clientId, retry);
  held.add(clientId);
  updatePending(clientId, { state: 'sending', error: undefined });
  keepPending(clientId, retry);
}

/** The held lines in the order they were written (composer/send.ts flushHeld sends them so). */
export function heldIds(): string[] {
  return pendingSends.peek().filter((line) => held.has(line.clientId)).map((line) => line.clientId);
}

/** A failed line (Send again) or a held one goes again: its request, or undefined while it is on its way already. */
export function beginRetry(clientId: string): Retry | undefined {
  const retry = retries.get(clientId);
  const line = pendingSends.peek().find((item) => item.clientId === clientId);
  if (!retry || !line || (line.state !== 'failed' && !held.has(clientId))) return;
  held.delete(clientId); // on its way: a second flush or tap does not send it twice at once
  updatePending(clientId, { state: 'sending', error: undefined });
  return retry;
}

/** At a start: the lines kept on the device stand in their chats again with their clock, held for the next connection. */
let restoreEpoch = 0;
export function invalidateHeldRestore(): void { restoreEpoch++; }

export async function restoreHeld(): Promise<void> {
  const epoch = restoreEpoch;
  for (const line of await keptLines()) {
    if (epoch !== restoreEpoch) return;
    if (pendingSends.peek().some((item) => item.clientId === line.clientId)) continue;
    pendingSends.value = [...pendingSends.peek(), {
      clientId: line.clientId, conversationId: line.conversationId, body: line.body,
      attachments: line.params.attachments ?? [], createdAt: line.createdAt, state: 'sending',
    }];
    retries.set(line.clientId, { params: line.params, deviceId: line.deviceId, remote: line.remote });
    held.add(line.clientId);
  }
}

export function confirmedSend(list: readonly Message[], clientId: string, conversationId: string): Message | undefined {
  return list.find((m) => m.conversationId === conversationId && m.clientId === clientId
    && m.authorKind === 'human' && m.authorId === HUMAN_ID);
}

export function unsentLines(pending: readonly PendingSend[], list: readonly Message[]): PendingSend[] {
  return pending.filter((line) => line.state === 'transcribing' || !confirmedSend(list, line.clientId, line.conversationId));
}
