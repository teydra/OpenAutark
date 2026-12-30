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
import { DROP_GRACE_MS, type CallShareKind } from '../../../shared/model/call-share.ts';
import { liveInChat } from '../../calls/call-live-store.ts';
import { pickedScope } from '../../lib/local-file-store.ts';
import { rpc } from '../../lib/rpc.ts';
import { sessionConfirmed, sessionConnection } from '../../lib/session.ts';
import { pushToast, toastError } from '../../lib/toasts.ts';
import { callLinkLost } from './call-link.ts';
import { callShare, callShares, lookFrames, shareState, showing, showingToPeople, stopShare } from './call-view.ts';
import { seatOf } from './member-camera.ts';
import { inCall } from './quiet-here.ts';
import { realtimeChat } from './realtime-call.ts';

/** The newest look at what this device shows now; null: nobody has looked since the share began. */
export const lastLook = signal<{ by: string; at: number; kinds: CallShareKind[] } | null>(null);

/** The agents that see what this device shows, by name, for as long as they chose it (the PC's live state says so). */
export const shareSeenBy = signal<Partial<Record<CallShareKind, readonly string[]>>>({});

/** How long this device may be out of the chat's call before its share ends: a live voice that falls back to the free one is out for a moment. */
export const SHARE_GONE_MS = 3_000;

type Share = NonNullable<typeof callShare.value>;
/** What the PC was told. held: its live state has named this device's share since – only then can it be gone there. */
interface Told { shares: readonly Share[]; device?: string; held: Set<CallShareKind> }
let told: Told | undefined;

/** Tells the PC once per share and call: a change of voice keeps this device's leg there, and the share is on it. */
function tell(shares: readonly Share[]): void {
  if (told?.shares === shares) return;
  const share = shares[0];
  const before = told?.shares[0];
  // Update the two roles in one go: stopping one must not clear a choice of the other.
  const retained = told?.shares.filter((one) => shares.includes(one)) ?? [];
  if (before && !retained.length && !callLinkLost.peek() && sessionConfirmed() && pickedScope() === before.scope) {
    void rpc.call('calls.share', { callId: before.callId, kind: null }).catch(() => undefined);
  }
  if (told) shareSeenBy.value = Object.fromEntries(retained.map(({ kind }) => [kind, shareSeenBy.peek()[kind]]));
  const held = new Set(retained.filter((one) => told?.held.has(one.kind)).map((one) => one.kind));
  told = undefined;
  if (!share || !showing(share, share.callId)) return;
  const mine: Told = { shares, held };
  told = mine;
  void rpc.call('calls.share', { callId: share.callId, kind: shares.length > 1 ? 'both' : share.kind }).then(
    ({ device }) => { mine.device = device; heedPc(); }, // its state may have come before this answer
    (error: unknown) => {
      if (told !== mine) return;
      if (shareState(share) === 'paused') { told = undefined; return; } // retry after the handshake
      toastError(error, 'Agents cannot look at this share');
      // the live voice sends no lines a picture could go with: without the PC knowing, the share would reach nobody
      if (realtimeChat.peek() === share.conversationId) {
        const added = retained.length === 1 ? shares.find((one) => !retained.includes(one)) : undefined;
        stopShare(share.conversationId, added?.kind ?? (shares.length > 1 ? 'camera' : undefined));
      }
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
  if (!share || !mine?.device || mine.shares !== callShares.peek() || !showing(share, share.callId)) return;
  const state = liveInChat(share.conversationId);
  if (state?.callId !== share.callId) return;
  if (mine.held.size && mine.shares.length > 1 && !state.shares?.some((item) => item.device === mine.device)) {
    stopShare(share.conversationId); // never re-announce a surviving role after the entire leg was lost
    pushToast({ title: 'Your screen and camera are no longer shared', body: 'Share them again if you still want to.', tone: 'info' });
    return;
  }
  const watchers: typeof shareSeenBy.value = {};
  for (const one of mine.shares) {
    const held = state.shares?.find((item) => item.device === mine.device && item.kind === one.kind);
    if (held?.seenBy?.length) watchers[one.kind] = held.seenBy;
    if (held) mine.held.add(one.kind);
    else if (mine.held.has(one.kind)) {
      stopShare(one.conversationId, one.kind);
      pushToast({ title: `Your ${one.kind} is no longer shared`, body: 'Share it again if you still want to.', tone: 'info' });
    }
  }
  if (mine === told && JSON.stringify(watchers) !== JSON.stringify(shareSeenBy.peek())) shareSeenBy.value = watchers;
}

/** Older requests have no kind. Never guess which of two videos they meant. */
export function requested(kind?: CallShareKind): Share | undefined {
  const shares = callShares.peek();
  return kind ? shares.find((one) => one.kind === kind) : shares.length === 1 ? shares[0] : undefined;
}

/**
 * The PC holding a meeting asks what this member's window shows to its people (never announced, linked-look.ts): the
 * window in the call answers, with no picture when it shows nothing, so nobody waits.
 */
async function answerAway(ask: EventMap['calls.look']): Promise<void> {
  if (!seatOf(ask.callId)?.me.endsWith(`/device:${ask.device}`)) return;
  const share = requested(ask.kind);
  const mine = share?.seat && share.callId === ask.callId ? share : undefined;
  const link = sessionConnection();
  // the first answer counts: a second window of this PC without the share leaves the one with it the time to be first
  if (!mine) await new Promise((done) => setTimeout(done, 1_000));
  const frames = mine ? await lookFrames(mine.conversationId, ask.frames, showingToPeople, mine) : [];
  const still = () => !!mine && link === sessionConnection() && showingToPeople(mine, ask.callId);
  const sent = await rpc.call('calls.lookFrame', { requestId: ask.requestId, frames: still() ? frames.map((frame) => ({ ...frame, kind: mine!.kind })) : [] }).catch(() => undefined);
  if (sent?.taken && frames.length && still()) lastLook.value = { by: ask.by, at: Date.now(), kinds: [mine!.kind] };
}

async function answer(ask: EventMap['calls.look']): Promise<void> {
  if (ask.away) return answerAway(ask);
  const mine = told;
  const share = requested(ask.kind);
  if (ask.tiles) return; // others' videos too: seen-video.ts draws them
  if (!mine?.device || !share || !mine.shares.includes(share) || mine.device !== ask.device || !showing(share, ask.callId)) return;
  const link = sessionConnection();
  const frames = await lookFrames(share.conversationId, ask.frames, showing, share);
  const still = () => told?.device === ask.device && told.shares.includes(share) && link === sessionConnection() && showing(share, ask.callId);
  if (!frames.length || !still()) return;
  const sent = await rpc.call('calls.lookFrame', { requestId: ask.requestId, frames }).catch(() => undefined);
  // only a look that got its pictures counts (not one that came too late), and only while that share still shows
  if (sent?.taken && still()) lastLook.value = { by: ask.by, at: Date.now(), kinds: [share.kind] };
}

/**
 * Keeps the PC told about this page's share and answers its looks; returns the undo. What was told and who looked stay
 * with the share: the layout switching between PC and phone width mounts the call layer anew.
 */
export function watchShare(): () => void {
  const offLook = rpc.on('calls.look', (ask) => { void answer(ask); });
  const offTell = effect(() => {
    const shares = callShares.value;
    const share = shares[0];
    const state = share && shareState(share); // follows session, chat references and every new live state
    untracked(() => {
      if (!lastLook.peek()?.kinds.some((kind) => shares.some((one) => one.kind === kind))) lastLook.value = null;
      if (!share) tell(shares); // a member's share is never told, its look ends with it
      else if (state === 'gone') stopShare(share.conversationId);
      else if (state === 'ready') { tell(shares); heedPc(); }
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
    if (!lost && inCall(here)) return undefined;
    const timer = setTimeout(() => stopShare(here), lost ? DROP_GRACE_MS : SHARE_GONE_MS);
    return () => clearTimeout(timer);
  });
  return () => { offLook(); offTell(); offFollow(); offEnd(); };
}
