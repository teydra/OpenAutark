// Mounted only while joined; MeetingView keys this by call. A change to the live state
// wakes a private read. A voice, the caller's words and the Enter key never choose End.
// Owns: the host's question. Never: decides who may see it, or hangs up on its own.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { RoomEndPrompt } from '../../shared/model/room-end.ts';
import { SheetFrame } from '../calls/CallSheet.tsx';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';

export function RoomEnd({ conversationId, callId }: { conversationId: string; callId: string }) {
  const enabled = can('calls.roomEnd') && rpc.status.value === 'open';
  const [prompt, show] = useState<RoomEndPrompt>();
  const [busy, setBusy] = useState(false);
  const dismissed = useRef('');
  useEffect(() => {
    show(undefined);
    if (!enabled) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reading = false, again = false;
    const read = async () => {
      timer = undefined;
      if (reading) { again = true; return; }
      reading = true;
      const start = Date.now();
      try {
        const { pending } = await rpc.call('calls.roomEnd', { conversationId, callId, action: 'read' });
        if (!active) return;
        const remainingMs = pending ? pending.remainingMs - (Date.now() - start) : 0;
        show(pending && pending.requestId !== dismissed.current && remainingMs > 0 ? { ...pending, remainingMs } : undefined);
      } catch {
        if (active) show(undefined); // older PC or no longer connected
      } finally {
        reading = false;
        if (active && again) { again = false; wake(); }
      }
    };
    // A burst of captions wakes at most one read a second; a quiet meeting makes none.
    const wake = () => { timer ??= setTimeout(read, 1000); };
    const off = rpc.on('calls.state', state => { if (state.callId === callId) wake(); });
    void read();
    return () => { active = false; off(); clearTimeout(timer); };
  }, [enabled, conversationId, callId]);
  useEffect(() => {
    if (!prompt) return;
    const expiry = setTimeout(() => show(undefined), prompt.remainingMs);
    return () => clearTimeout(expiry);
  }, [prompt]);

  if (!enabled || !prompt) return null;
  const { requestId } = prompt;
  const answer = (action: 'end' | 'keep') => {
    if (busy || requestId === dismissed.current) return;
    dismissed.current = requestId;
    setBusy(true);
    void rpc.call('calls.roomEnd', { conversationId, callId, action, requestId })
      .then(result => {
        if (action === 'end') pushToast(result.ended ? { title: 'Meeting ended for everyone' }
          : { title: 'Meeting end not confirmed', body: 'The request is no longer active.', tone: 'error' });
      }, (error: unknown) => toastError(error, 'Meeting decision not confirmed'))
      .finally(() => { show(undefined); setBusy(false); });
  };
  return (
    <SheetFrame open onClose={() => answer('keep')} label="End for everyone?">
      <header class="call-sheet-head"><strong>End this meeting for everyone?</strong></header>
      <div class="guest-sheet">
        <p class="call-sheet-note">An agent asked to end this session. Everyone will leave the Autark meeting. The room and its chat will stay.</p>
        <Button disabled={busy} onClick={() => answer('keep')}>Keep meeting open</Button>
        <Button disabled={busy} variant="danger" onClick={() => answer('end')}>End for everyone</Button>
      </div>
    </SheetFrame>
  );
}
