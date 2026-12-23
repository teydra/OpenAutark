// 7.1.6: what a device talking in a call does when the PC that runs the call is gone (its power is off, its network dead).
// A live voice runs from this device straight to the provider, so it goes on without the PC, and the microphone with it:
// nobody is left who could say that the call is over. The device waits as long as a PC keeps a device whose link is down
// (DROP_GRACE_MS), then its call ends here. The PC may still live and hold this device in the call, so a hang-up that did not
// reach it is said once more when the link is back.
// Owns: that wait and that second word. Never: ends a voice itself (realtime-call.ts, composer/pwa-conversation.ts) or writes
// a call record.

import { effect, untracked } from '@preact/signals';
import { DROP_GRACE_MS } from '../../../shared/model/call-share.ts';
import type { rpc } from '../../lib/rpc.ts';
import { connectionFailure } from '../../lib/rpc-error.ts';
import { callLinkLost } from './call-link.ts';

/** Runs `gone` once the link to the PC, up before, was down for DROP_GRACE_MS without a break; returns the end of the watch. */
export function watchLostPc(gone: () => void): () => void {
  let up = false;
  return effect(() => {
    if (!callLinkLost.value) { up = true; return undefined; }
    if (!up) return undefined;
    const timer = setTimeout(gone, DROP_GRACE_MS);
    return () => clearTimeout(timer);
  });
}

/** Tells the PC that this device left the call; one that the connection lost is said again, once, when the link is back. */
export async function leaveCall(call: typeof rpc.call, callId: string): Promise<unknown> {
  try { return await call('calls.end', { callId }); } catch (error) {
    if (connectionFailure(error)) onceLinked(() => { void call('calls.end', { callId }).catch(() => undefined); });
    throw error;
  }
}

/** Runs `then` as soon as the link is up – ahead of what the person asked for meanwhile (rpc.ts onOpen sends that after it). */
function onceLinked(then: () => void): void {
  if (!callLinkLost.peek()) { then(); return; }
  const off: () => void = effect(() => {
    if (callLinkLost.value) return;
    off();
    untracked(then);
  });
}
