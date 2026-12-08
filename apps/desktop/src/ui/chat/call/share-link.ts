// Calls v3 point 4 (08.12.2026): the page's side of call.look. What call-view.ts shows is told to the PC that holds the
// call (calls.share), a look it asks for (calls.look) is answered by this page only when it is the device named and still
// shows on that call (calls.lookFrame), and the person sees who looked. The share outlives the chat view: it ends with
// the person's Stop, with this device's talking there, or with the link to the PC (whose leg – and share – is gone then).
// Mounted once per window by the call layer (calls/CallPill.tsx).
// Owns: telling, answering, `lastLook` and when a share ends by itself. Never: takes a picture itself (call-view.ts) or
// decides who may look (the runtime's tool).

import { effect, signal, untracked } from '@preact/signals';
import type { EventMap } from '../../../shared/api/events.ts';
import '../../../shared/model/call-share.ts';
import { liveInChat } from '../../calls/call-live-store.ts';
import { rpc } from '../../lib/rpc.ts';
import { toastError } from '../../lib/toasts.ts';
import { callLinkLost } from './call-link.ts';
import { callShare, lookFrames, stopShare } from './call-view.ts';
import { realtimeChat, talking } from './realtime-call.ts';

/** The newest look at what this device shows now; null: nobody has looked since the share began. */
export const lastLook = signal<{ by: string; at: number } | null>(null);

/** How long this device may be out of the chat's call before its share ends: a live voice that falls back to the free one is out for a moment. */
export const SHARE_GONE_MS = 3_000;

type Share = NonNullable<typeof callShare.value>;
/** What the PC was told: `via` is the voice this device talked with then. */
interface Told { callId: string; stream: MediaStream; via?: 'live' | 'free'; device?: string }
let told: Told | undefined;

/** Tells the PC; again after a change of voice, which may put this device on a new leg there that shows nothing yet. */
function tell(share: Share | null, callId: string | undefined, via: Told['via']): void {
  const same = !!told && told.stream === share?.stream && told.callId === callId;
  if (same && (!via || told?.via === via)) return;
  if (told && !same) {
    void rpc.call('calls.share', { callId: told.callId, kind: null }).catch(() => undefined);
    if (told.stream !== share?.stream) lastLook.value = null;
    told = undefined;
  }
  if (!share || !callId || !via) return;
  const mine: Told = told ?? { callId, stream: share.stream };
  mine.via = via;
  told = mine;
  void rpc.call('calls.share', { callId, kind: share.kind }).then(
    ({ device }) => { mine.device = device; },
    (error: unknown) => {
      if (told !== mine) return;
      toastError(error, 'Agents cannot look at this share');
      // the live voice sends no lines a picture could go with: without the PC knowing, the share would reach nobody
      if (realtimeChat.peek() === share.conversationId) stopShare(share.conversationId);
    },
  );
}

async function answer(ask: EventMap['calls.look']): Promise<void> {
  const mine = told;
  const share = callShare.peek();
  if (!mine || !share || share.stream !== mine.stream || mine.callId !== ask.callId || mine.device !== ask.device) return;
  const frames = await lookFrames(share.conversationId, ask.frames);
  if (!frames.length) return;
  lastLook.value = { by: ask.by, at: Date.now() };
  await rpc.call('calls.lookFrame', { requestId: ask.requestId, frames }).catch(() => undefined);
}

/**
 * Keeps the PC told about this page's share and answers its looks; returns the undo. What was told and who looked stay
 * with the share: the layout switching between PC and phone width mounts the call layer anew.
 */
export function watchShare(): () => void {
  const offLook = rpc.on('calls.look', (ask) => { void answer(ask); });
  const offTell = effect(() => {
    const share = callShare.value;
    const callId = share ? liveInChat(share.conversationId)?.callId : undefined;
    const via = share && talking(share.conversationId) ? (realtimeChat.value === share.conversationId ? 'live' : 'free') : undefined;
    untracked(() => tell(share, callId, via));
  });
  const offEnd = effect(() => {
    const share = callShare.value;
    if (!share) return undefined;
    if (callLinkLost.value) { untracked(() => stopShare()); return undefined; }
    const here = share.conversationId;
    if (talking(here)) return undefined;
    const timer = setTimeout(() => stopShare(here), SHARE_GONE_MS);
    return () => clearTimeout(timer);
  });
  return () => { offLook(); offTell(); offEnd(); };
}
