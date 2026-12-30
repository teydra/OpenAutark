// What a call with a friend shows: a ring over whatever is open, and while it runs one small bar with name, time and hang up.
// Owns: those two. Never: a step of the call (call.ts), the calls of a company (ui/calls).

import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../../lib/icons.tsx';
import { IconButton } from '../../lib/ui.tsx';
import { Badge } from '../LocalProfile.tsx';
import { acceptCall, friendCall, hangUp, muteCall } from './call-here.ts';
import type { CallView } from './call.ts';
import { show } from './state.ts';
import { CALL_ENDED, CALLING, CALLS_YOU, CONNECTING, WEAK } from './words.ts';

export function clockLine(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1_000));
  const two = (n: number) => String(n).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}:${two(seconds % 60)}` : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(seconds % 60)}`;
}

/** The sentence of a call as it stands. The running time is drawn beside it, so a screen reader does not read every second. */
export const callLine = (call: CallView): string => call.said ?? (call.is === 'calls' ? CALLING : call.is === 'connects' ? CONNECTING
  : call.is === 'over' ? CALL_ENDED : call.weak ? WEAK : call.is === 'rings' ? CALLS_YOU : '');

function Lasts({ since }: { since: number }) {
  const [, draw] = useState(0);
  useEffect(() => { const timer = setInterval(() => draw((n) => n + 1), 1_000); return () => clearInterval(timer); }, []);
  return <span class="friend-call-time" role="timer">{clockLine(Date.now() - since)}</span>;
}

/** The running call. `floats`: People is closed, so the bar stands by itself and leads back to the chat. */
export function CallBar({ floats }: { floats?: boolean }) {
  const call = friendCall.value;
  if (!call || call.is === 'rings') return null;
  const line = callLine(call);
  const bar = (
    <section class={`friend-call${floats ? ' floats' : ''}`} aria-label={`Call with ${call.name}`}>
      <Icon name={call.is === 'over' ? 'phone-disconnect' : 'phone'} size={18} />
      <span class="friends-words">
        {floats ? <button type="button" class="friend-call-name" onClick={() => show({ at: 'chat', id: call.id })} dir="auto">{call.name}</button> : <span class="friends-name" dir="auto">{call.name}</span>}
        <span class="friend-call-line" role="status">{line}</span>
        {call.is === 'on' && call.since !== undefined && !line && <Lasts since={call.since} />}
      </span>
      {call.is === 'on' && <IconButton icon={call.muted ? 'microphone-slash' : 'microphone'} label={call.muted ? 'Unmute' : 'Mute'} pressed={!!call.muted} onClick={() => muteCall()} />}
      {call.is === 'over' ? <IconButton icon="x" label="Close" onClick={() => hangUp()} />
        : <IconButton class="friend-hang" icon="phone-disconnect" label="Hang up" onClick={() => hangUp()} />}
    </section>
  );
  return floats ? createPortal(bar, document.body) : bar;
}

export function RingCard({ phone }: { phone: boolean }) {
  const call = friendCall.value;
  const card = useRef<HTMLElement>(null);
  const rings = call?.is === 'rings' ? call.call : undefined;
  useEffect(() => { if (rings) card.current?.focus(); }, [rings]); // said aloud at once; no button is under a key being typed
  if (!call || !rings) return null;
  return createPortal(
    <section ref={card} tabIndex={-1} class={`incoming-call ${phone ? 'phone' : 'pc'} alert-sound`} role="alertdialog" aria-label={`${call.name} ${CALLS_YOU}`}>
      <span class="incoming-face"><Badge name={call.name} size={phone ? 96 : 48} /></span>
      <div class="incoming-words">
        <strong class="incoming-title" dir="auto">{call.name}</strong>
        <p class="incoming-why">{CALLS_YOU}</p>
      </div>
      <div class="incoming-actions">
        <button type="button" class="call-round decline" aria-label="Decline" onClick={() => hangUp()}>
          <span class="call-round-dot"><Icon name="phone-disconnect" size={22} /></span><span>Decline</span>
        </button>
        <button type="button" class="call-round accept" aria-label="Accept" onClick={() => { show({ at: 'chat', id: call.id }); acceptCall(); }}>
          <span class="call-round-dot"><Icon name="phone" size={22} /></span><span>Accept</span>
        </button>
      </div>
    </section>, document.body);
}
