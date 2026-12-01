// Sending the composer's draft (split from Composer.tsx): Send, and /important or /silent with text
// (composer/slash.ts) and the Plus menu's levels send the whole draft – the text (or the command's text), its
// files, secret handles, how it was dictated (SM8) and its hidden marks (B-082 `marks`, only when it has some) and the message it replies to – at one level.
// B-083 (owner 08.11.: "Die soll es einfach selbst erkennen"): no Ultra hint any more – the agent splits itself when it pays.
// The field empties at once and the draft is fresh for the next message (level back to normal); a failed
// send keeps its retry payload and gives back the draft if the field was untouched. Owner 24.11.2026 (task_ec8e4ztn): the sent line stands in the chat
// from the tap on (pending-sends.ts) until its stored message takes its place; a failed one stays marked, with Send again.
// Mika 29.11.2026 (task_9nehrs6z, "like WhatsApp"): a send that met no connection – nothing went out,
// or the connection broke under it – is no failure: the line keeps its clock in the outbox (pending-sends.ts
// holdPending, kept on the device by outbox-store.ts) and flushHeld sends it again by itself, oldest first, with the same
// clientId as soon as the connection is open again (rpc.onOpen; also right after a start restored kept lines). The PC
// keeps one message per clientId (runtime/chat/service.ts send), so it arrives exactly once. Send again is for what the
// PC refused, or a send that cannot reach its PC from here.
// The composer sends `silent: true` only for a silent message, never `silent: false`.
// 16.11.2026: a key in the text is stored by the runtime before the message (runtime/secrets/text-capture.ts); the
// message comes back with its handle, and one notice in the status line says so (message-keys.ts noteSavedKeys).
// Owns: that one send path, Send again and the outbox's flush. Never: parses commands (slash.ts), or renders.

import { effect } from '@preact/signals';
import { platform } from '../../lib/platform.ts';
import { checkedPhoneSession, phoneContentEpoch } from '../../pwa/phone-session-gate.ts';
import { pageStoreReady } from '../../pwa/idb.ts';
import { newId } from '../../../shared/ids.ts';
import type { MessageLevel } from '../../../shared/model/chat.ts';
import { connectionFailure, rpc } from '../../lib/rpc.ts';
import { messagesFor, systemInfo } from '../../lib/store.ts';
import { session } from '../../lib/session.ts';
import { toastError } from '../../lib/toasts.ts';
import { clearDraft, draftFor, stageDraftSend, updateDraft, type Draft } from './draft.ts';
import { takeDraftSpeech } from './draft-speech.ts';
import { marksFor } from './draft-marks.ts';
import { heldKey } from '../../lib/take-store.ts';
import { noteSavedKeys } from '../message-keys.ts';
import type { ParamsOf } from '../../../shared/api/methods.ts';
import {
  addPending, beginRetry, confirmedSend, failPending, heldIds, holdPending, keepPending, removePending, resolvePending, restoreHeld,
  type Retry,
} from '../pending-sends.ts';

export interface DraftSend {
  conversationId: string;
  /** The text to send: the draft's, or a level command's text. */
  body: string;
  level: MessageLevel;
  /** The agents the sent text @mentions (composer/target.ts mentionsIn). */
  mentions: (body: string) => string[];
}

/** B-082: true (with a notice) while the draft still holds a recording that waits in this page for the connection –
 *  it is no file yet, so the draft stays as it is until it has uploaded. */
export function heldWaiting(conversationId: string): boolean {
  if (!draftFor(conversationId).peek().attachments.some((a) => heldKey(a.fileId))) return false;
  toastError(new Error('A recording is still waiting for the connection.'), 'Not sent yet');
  return true;
}

// An untouched restored draft retries its original request. Equal-looking new drafts are independent.
const restored = new WeakMap<Draft, { clientId: string; body: string; level: MessageLevel }>();

/** No connection to the PC right now: the send waits for it (the original PC is checked once it is open). */
class NoConnection extends Error {}
/** Connected, but to another PC than the one the send went to: its clientId deduplicates only there. */
class OtherPC extends Error {}

/** The send only waits for its PC (held, goes by itself) – a lost or unsent call, or no connection; an automatic try also waits out another PC. */
const readyToSend = () => rpc.status.peek() === 'open' && (platform === 'desktop' || checkedPhoneSession.peek());
const sameContent = (epoch: number) => platform === 'desktop' || epoch === phoneContentEpoch();
const waitsForPC = (error: unknown, auto: boolean): boolean =>
  connectionFailure(error) !== null || error instanceof NoConnection || (auto && error instanceof OtherPC);

/** Shows the line before the RPC. clientId can name the line already shown while dictating. */
export async function sendDraft(send: DraftSend & { clientId?: string }): Promise<boolean> {
  const { conversationId, level } = send;
  const clientId = send.clientId ?? newId('req');
  if (platform !== 'desktop' && typeof window !== 'undefined' && !pageStoreReady()) {
    removePending(clientId);
    toastError(new Error('Verify this phone’s account before sending.'), 'Not sent yet');
    return false;
  }
  const epoch = phoneContentEpoch();
  if (heldWaiting(conversationId)) { removePending(clientId); return false; }
  const draft = draftFor(conversationId);
  const saved = draft.peek();
  const body = send.body.trim();
  const before = restored.get(saved);
  if (before && before.body === body && before.level === level) {
    if (send.clientId) removePending(send.clientId);
    return resendPending(before.clientId);
  }
  const attachments = saved.attachments;
  const deviceId = systemInfo.peek()?.deviceId;
  const remote = session.peek()?.kind === 'device';
  const spoken = takeDraftSpeech(conversationId);
  addPending({ clientId, conversationId, body, attachments, state: 'sending' });
  const empty = stageDraftSend(conversationId);
  const marks = marksFor(saved.text, saved.marks, body);
  const params: ParamsOf<'messages.send'> = {
    conversationId, body,
    attachments: attachments.length ? attachments : undefined,
    secrets: saved.secrets?.length ? saved.secrets : undefined,
    mentions: send.mentions(body),
    priority: level === 'important' ? 'important' : 'normal', ...(level === 'silent' ? { silent: true } : {}),
    clientId, replyTo: saved.replyTo,
    ...(spoken.speech ? { speech: spoken.speech } : {}),
    ...(marks ? { marks } : {}),
  };
  const retry: Retry = { params, deviceId, remote, staged: empty };
  if (platform !== 'desktop' && !readyToSend()) { holdPending(clientId, retry); return false; }
  if (platform === 'desktop' && rpc.status.peek() !== 'open') keepPending(clientId, retry);
  try {
    const sent = await rpc.call('messages.send', params);
    if (!sameContent(epoch)) return false;
    resolvePending(clientId, sent);
    if (draft.peek() === empty) clearDraft(conversationId);
    noteSavedKeys(body, sent?.body ?? body);
    return true;
  } catch (error) {
    if (!sameContent(epoch)) return false;
    const sent = confirmedSend(messagesFor(conversationId).peek(), clientId, conversationId);
    if (sent) {
      resolvePending(clientId, sent);
      if (draft.peek() === empty) clearDraft(conversationId);
      noteSavedKeys(body, sent.body);
      return true;
    }
    if (waitsForPC(error, false)) { holdPending(clientId, retry); return false; } // its words stand in the chat, not in the field
    if (draft.peek() === empty) {
      updateDraft(conversationId, saved);
      restored.set(draft.peek(), { clientId, body, level });
      spoken.restore();
    }
    failPending(clientId, errorText(error), { params, deviceId, remote });
    toastError(error, 'Message not confirmed');
    return false;
  }
}

/**
 * Retries with the original request id. That key deduplicates only on the originating PC. `auto`: the outbox's own try
 * (flushHeld) – a line that meets another PC keeps waiting for its own instead of failing.
 */
export async function resendPending(clientId: string, auto = false): Promise<boolean> {
  const epoch = phoneContentEpoch();
  const retry = beginRetry(clientId);
  if (!retry) return false; // also guards against a second tap during the await
  if (platform !== 'desktop' && !readyToSend()) { holdPending(clientId, retry); return false; }
  const { params, deviceId, remote } = retry;
  const { conversationId, body } = params;
  const draft = draftFor(conversationId);
  const saved = draft.peek();
  const clearRestored = () => {
    if (draft.peek() === saved && restored.get(saved)?.clientId === clientId) clearDraft(conversationId);
    else if (retry.staged && draft.peek() === retry.staged) clearDraft(conversationId); // the field it emptied is still untouched
  };
  const confirmed = () => confirmedSend(messagesFor(conversationId).peek(), clientId, conversationId);
  try {
    let sent = confirmed();
    if (!sent && remote && !deviceId) throw new Error('The original PC could not be identified. Check the chat before sending a new message.');
    if (!sent && deviceId) {
      if (rpc.status.peek() !== 'open') throw new NoConnection('Reconnect to the original PC and try again.');
      const pc = await rpc.call('system.info');
      if (!sameContent(epoch)) return false;
      if (platform !== 'desktop' && !readyToSend()) throw new NoConnection();
      if (pc.deviceId !== deviceId || rpc.status.peek() !== 'open') {
        throw new OtherPC('This send was started on another PC. Reconnect to that PC before retrying.');
      }
      sent = confirmed();
    }
    sent ??= await rpc.call('messages.send', params);
    if (!sameContent(epoch)) return false;
    resolvePending(clientId, sent);
    clearRestored();
    noteSavedKeys(body, sent?.body ?? body);
    return true;
  } catch (error) {
    if (!sameContent(epoch)) return false;
    const sent = confirmed();
    if (sent) {
      resolvePending(clientId, sent);
      clearRestored();
      noteSavedKeys(body, sent.body);
      return true;
    }
    if (waitsForPC(error, auto)) { holdPending(clientId, retry); return false; }
    failPending(clientId, errorText(error), retry);
    toastError(error, 'Message not confirmed');
    return false;
  }
}

let flushing: Promise<void> | null = null;
let again = false; // a connection opened while a round ran: one more round after it

async function flushRounds(): Promise<void> {
  do {
    again = false;
    for (const clientId of heldIds()) {
      if (rpc.status.peek() !== 'open' || (platform !== 'desktop' && !checkedPhoneSession.peek())) return; // gone again: the next open flushes
      await resendPending(clientId, true);
    }
  } while (again);
}

/** Sends the held lines again, oldest first, while the connection is open; one round at a time. */
export function flushHeld(): Promise<void> {
  if (flushing) { again = true; return flushing; }
  flushing = flushRounds().finally(() => { flushing = null; }); // finally runs later, never before this assignment
  return flushing;
}

const errorText = (error: unknown): string => (error instanceof Error && error.message ? error.message : 'Not confirmed');

// Every (re)connect sends what waits; a start first brings back what the device kept (outbox-store.ts).
effect(() => {
  const accountReady = checkedPhoneSession.value;
  if (rpc.status.value === 'open' && (platform === 'desktop' || accountReady)) void flushHeld();
});
if (typeof indexedDB !== 'undefined') void restoreHeld().then(() => flushHeld(), () => undefined);
