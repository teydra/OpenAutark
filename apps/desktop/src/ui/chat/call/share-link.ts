// The page's side of call.look. What call-view.ts shows is told to the PC that holds the
// call (calls.share), a look it asks for (calls.look) is answered by this page only when it is the device named and still
// shows on that call (calls.lookFrame), and the person sees who looked. The share outlives the chat view: it ends with
// the person's Stop, with this device's talking there, when the link to the PC stays down as long as the PC keeps the leg (DROP_GRACE_MS), or
// when the PC's live state names it no longer (CallLiveState.shares): "sharing" here is never more than call.look sees.
// Mounted once per window by the call layer (calls/CallPill.tsx).
// Owns: telling, answering, `lastLook`, `shareSeenBy` and when a share ends by itself. Never: takes a picture itself (call-view.ts) or
// decides who may look (the runtime's tool).

import { effect, signal, untracked } from '@preact/signals';
import type { EventMap } from '../../../shared/api/events.ts';
import { DROP_GRACE_MS } from '../../../shared/model/call-share.ts';
import { liveInChat } from '../../calls/call-live-store.ts';
import { pickedScope } from '../../lib/local-file-store.ts';
import { rpc } from '../../lib/rpc.ts';
import { sessionConfirmed, sessionConnection } from '../../lib/session.ts';
import { pushToast, toastError } from '../../lib/toasts.ts';
import { callLinkLost } from './call-link.ts';
import { callShare, lookFrames, shareState, showing, showingToPeople, stopShare } from './call-view.ts';
import { seatOf } from './member-camera.ts';
import { realtimeChat, talking } from './realtime-call.ts';

/** The newest look at what this device shows now; null: nobody has looked since the share began. */
export const lastLook = signal<{ by: string; at: number } | null>(null);

/** The agents that see what this device shows, by name, for as long as they chose it (the PC's live state says so). */
export const shareSeenBy = signal<readonly string[]>([]);

/** How long this device may be out of the chat's call before its share ends: a live voice that falls back to the free one is out for a moment. */
export const SHARE_GONE_MS = 3_000;

type Share = NonNullable<typeof callShare.value>;
/** What the PC was told. held: its live state has named this device's share since – only then can it be gone there. */
interface Told { share: Share; device?: string; held?: true }
let told: Told | undefined;

/** Tells the PC once per share and call: a change of voice keeps this device's leg there, and the share is on it. */
function tell(share: Share | null): void {
  if (told?.share === share) return;
  if (told) {
    // Withdraw only from the original call, never queue a Stop onto somebody else's link.
    if (!callLinkLost.peek() && sessionConfirmed() && pickedScope() === told.share.scope) {
      void rpc.call('calls.share', { callId: told.share.callId, kind: null }).catch(() => undefined);
    }
    lastLook.value = null;
    shareSeenBy.value = [];
    told = undefined;
  }
  if (!share || !showing(share, share.callId)) return;
  const mine: Told = { share };
  told = mine;
  void rpc.call('calls.share', { callId: share.callId, kind: share.kind }).then(
    ({ device }) => { mine.device = device; heedPc(); }, // its state may have come before this answer
    (error: unknown) => {
      if (told !== mine) return;
      if (shareState(share) === 'paused') { told = undefined; return; } // retry after the handshake
      toastError(error, 'Agents cannot look at this share');
      // the live voice sends no lines a picture could go with: without the PC knowing, the share would reach nobody
      if (realtimeChat.peek() === share.conversationId) stopShare(share.conversationId);
    },
  );
}

/**
 * The PC held this share and holds it no longer – this device's leg ended and came in again without it: it ends here too,
 * so the strip claims nothing nobody can look at and no picture goes on with the person's lines. They share again by a tap.
 */
function heedPc(): void {
  const share = callShare.peek();
  const mine = told;
  if (!share || !mine?.device || mine.share !== share || !showing(share, share.callId)) return;
  const state = liveInChat(share.conversationId);
  if (state?.callId !== share.callId) return;
  const held = state.shares?.find((one) => one.device === mine.device);
  if ((held?.seenBy ?? []).join() !== shareSeenBy.peek().join()) shareSeenBy.value = held?.seenBy ?? [];
  if (held) mine.held = true;
  else if (mine.held) {
    stopShare(share.conversationId);
    pushToast({ title: `Your ${share.kind} is no longer shared`, body: 'Share it again if you still want to.', tone: 'info' });
  }
}

/**
 * The PC holding a meeting asks what this member's window shows to its people (never announced, linked-look.ts): the
 * window in the call answers, with no picture when it shows nothing, so nobody waits.
 */
async function answerAway(ask: EventMap['calls.look']): Promise<void> {
  if (!seatOf(ask.callId)?.me.endsWith(`/device:${ask.device}`)) return;
  const share = callShare.peek();
  const mine = share?.seat && share.callId === ask.callId ? share : undefined;
  const link = sessionConnection();
  // the first answer counts: a second window of this PC without the share leaves the one with it the time to be first
  if (!mine) await new Promise((done) => setTimeout(done, 1_000));
  const frames = mine ? await lookFrames(mine.conversationId, ask.frames, showingToPeople) : [];
  const still = () => !!mine && link === sessionConnection() && showingToPeople(mine, ask.callId);
  const sent = await rpc.call('calls.lookFrame', { requestId: ask.requestId, frames: still() ? frames.map((frame) => ({ ...frame, kind: mine!.kind })) : [] }).catch(() => undefined);
  if (sent?.taken && frames.length && still()) lastLook.value = { by: ask.by, at: Date.now() };
}

async function answer(ask: EventMap['calls.look']): Promise<void> {
  if (ask.away) return answerAway(ask);
  const mine = told;
  const share = callShare.peek();
  if (ask.tiles) return; // others' videos too: seen-video.ts draws them
  if (!mine?.device || !share || mine.share !== share || mine.device !== ask.device || !showing(share, ask.callId)) return;
  const link = sessionConnection();
  const frames = await lookFrames(share.conversationId, ask.frames);
  if (!frames.length || told !== mine || link !== sessionConnection() || !showing(share, ask.callId)) return;
  const sent = await rpc.call('calls.lookFrame', { requestId: ask.requestId, frames }).catch(() => undefined);
  // only a look that got its pictures counts (not one that came too late), and only while that share still shows
  if (sent?.taken && told === mine && showing(share, ask.callId)) lastLook.value = { by: ask.by, at: Date.now() };
}

/**
 * Keeps the PC told about this page's share and answers its looks; returns the undo. What was told and who looked stay
 * with the share: the layout switching between PC and phone width mounts the call layer anew.
 */
export function watchShare(): () => void {
  const offLook = rpc.on('calls.look', (ask) => { void answer(ask); });
  const offTell = effect(() => {
    const share = callShare.value;
    const state = share && shareState(share); // follows session, chat references and every new live state
    untracked(() => {
      if (!share) { tell(null); lastLook.value = null; } // a member's share is never told, its look ends with it
      else if (state === 'gone') stopShare(share.conversationId);
      else if (state === 'ready') { tell(share); heedPc(); }
    });
  });
  // a phone app follows only the open chat: while it shows, this chat's call state has to arrive from any screen
  const offFollow = effect(() => {
    const here = callShare.value?.conversationId;
    if (!here) return undefined;
    untracked(() => rpc.subscribe([`chat:${here}`]));
    return () => rpc.unsubscribe([`chat:${here}`]);
  });
  const offEnd = effect(() => {
    const share = callShare.value;
    if (!share) return undefined;
    const here = share.conversationId;
    const lost = callLinkLost.value;
    if (!lost && talking(here)) return undefined;
    const timer = setTimeout(() => stopShare(here), lost ? DROP_GRACE_MS : SHARE_GONE_MS);
    return () => clearTimeout(timer);
  });
  return () => { offLook(); offTell(); offFollow(); offEnd(); };
}
