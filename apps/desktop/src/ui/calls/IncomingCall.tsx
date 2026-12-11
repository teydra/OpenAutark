// Calls rebuilt (DESIGN 07.12.2026 §2.5, owner: "an agent should be able to call me – ring or only show it, as the
// situation needs"): the incoming-call screen while the app is open and an agent rings this device. The agent's face,
// "Ava calls", why, "With: Ben" when another agent joined the ring, the opening sentence greyed, and Decline / Accept /
// Answer by text (opens the chat; the ring ends as declined). A display-only ring says so ("Display only – no sound") and
// plays no tone (chat/call/call-notices.ts ringsAloud). Phone: a full-screen card over everything; PC: a card at the top
// right beside the status line's ring notice. Accept is one tap: it answers and the in-call screen follows.
// A ring the Android app shows itself (call-notices.ts pageRings) has no card here.
// Owns: the card. Never: rings or decides a ring's loudness (the runtime's RingPolicy), plays sound.

import { useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { AI_VOICE_NOTICE } from '../../shared/model/call.ts';
import { navigate } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { isMobile, knownAgentMap } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';
import { answerCall, talking } from '../chat/call/CallHeader.tsx';
import { isTaken } from './accepted-call.ts';
import { pageRings } from '../chat/call/call-notices.ts';
import { demo, rings } from './call-live-store.ts';
import { incomingView, ringingNow, type RingingCall } from './calls-page-model.ts';
import { useNow } from './InCall.tsx';
import { Face } from './Roster.tsx';

/** The calling agent's id by its name (calls.live names it; its face is then its own picture). */
function agentIdOf(name: string | undefined): string | undefined {
  if (!name) return undefined;
  for (const [id, agent] of knownAgentMap.value) if (agent.name === name) return id;
  return undefined;
}

/** Declines a ring (the demo only hides it). */
export function declineRing(callId: string): Promise<unknown> {
  if (demo) return Promise.resolve();
  return rpc.call('calls.decline', { callId }).catch((error: unknown) => toastError(error, 'Call not declined'));
}

/** Accepts a ring: opens its chat and answers there (one tap). */
export function acceptRing(call: RingingCall): void {
  navigate({ view: 'chat', id: call.conversationId });
  if (!demo) void answerCall(call.conversationId, call.callId);
}

export function IncomingCall() {
  const now = useNow();
  const [gone, setGone] = useState<readonly string[]>([]);
  const call = pageRings(ringingNow(rings.value, now, talking)).find((entry) => !gone.includes(entry.callId) && !isTaken(entry.callId));
  if (!call) return null;
  const view = incomingView(call);
  const hide = () => setGone([...gone, call.callId]);
  const phone = isMobile.value;
  return createPortal(
    <section class={`incoming-call ${phone ? 'phone' : 'pc'} alert-${view.alert}`} role="alertdialog" aria-label={view.title}>
      <span class="incoming-face"><Face agentId={agentIdOf(call.agentName) ?? call.agentName ?? 'agent'} name={call.agentName ?? 'Agent'} size={phone ? 96 : 48} /></span>
      <div class="incoming-words">
        <strong class="incoming-title">{view.title}</strong>
        {view.why && <p class="incoming-why">{view.why}</p>}
        {view.with && <p class="incoming-with">{view.with}</p>}
        {view.opening && <p class="incoming-opening">{view.opening}</p>}
        <p class="call-ai-voice">{AI_VOICE_NOTICE}{view.quietNote ? ` · ${view.quietNote}` : ''}</p>
      </div>
      <div class="incoming-actions">
        <button type="button" class="call-round decline" aria-label="Decline" onClick={() => { hide(); void declineRing(call.callId); }}>
          <span class="call-round-dot"><Icon name="phone-disconnect" size={22} /></span><span>Decline</span>
        </button>
        <button type="button" class="call-round text" aria-label="Answer by text" onClick={() => { hide(); navigate({ view: 'chat', id: call.conversationId }); void declineRing(call.callId); }}>
          <span class="call-round-dot"><Icon name="chat-text" size={22} /></span><span>Answer by text</span>
        </button>
        <button type="button" class="call-round accept" aria-label="Accept" onClick={() => { hide(); acceptRing(call); }}>
          <span class="call-round-dot"><Icon name="phone" size={22} /></span><span>Accept</span>
        </button>
      </div>
    </section>,
    document.body,
  );
}
