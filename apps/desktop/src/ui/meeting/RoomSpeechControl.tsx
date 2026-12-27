// The personal choice is separate from the room's matching switch. Leaving
// the meeting screen, muting or losing the connection ends this permission.
// Owns: notice and opt-in for this person. Never: changes room settings.

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { newId } from '../../shared/ids.ts';
import { roomMatching } from '../../shared/model/room-topics.ts';
import { callLinkLost } from '../chat/call/call-link.ts';
import { callMuted } from '../chat/call/mute.ts';
import { endSharing, shareHere } from '../chat/call/room-speech.ts';
import { dropThisLink, rpc } from '../lib/rpc.ts';
import { conversationMap } from '../lib/store.ts';

interface Room { conversationId: string; callId: string }

export function RoomSpeechControl(room: Room) {
  const chat = conversationMap.value.get(room.conversationId);
  if (!chat?.chatRef || !roomMatching(chat)) return null;
  return <Choice key={JSON.stringify([room.callId, chat.chatRef])} {...room} chatRef={chat.chatRef} />;
}

function Choice({ conversationId, callId, chatRef }: Room & { chatRef: string }) {
  const [state, set] = useState<'off' | 'asking' | 'on' | 'stopping' | 'unavailable'>('off');
  const end = useRef<() => void>();
  const stop = () => end.current?.();

  useLayoutEffect(() => {
    const mute = callMuted.subscribe((muted) => { if (muted) stop(); });
    const lost = callLinkLost.subscribe((away) => { if (away) stop(); });
    return () => { mute(); lost(); end.current?.(); };
  }, []);

  const allow = async () => {
    if (end.current || callMuted.peek() || callLinkLost.peek()) return;
    const grant = { conversationId, callId, ticket: newId('msg') };
    const drop = dropThisLink();
    let release: (() => void) | undefined;
    const revoke = () => {
      end.current = undefined;
      release?.();
      if (callLinkLost.peek()) { set('off'); return; }
      set('stopping');
      void endSharing(() => rpc.call('calls.roomSpeech', { ...grant, action: 'stop' }), drop).then(() => set('off'));
    };
    end.current = revoke;
    set('asking');
    const reply = await rpc.call('calls.roomSpeech', { ...grant, chatRef, action: 'allow' }).catch(() => undefined);
    if (end.current !== revoke) return; // stopped while waiting
    if (!reply) { revoke(); return; }
    if (!reply.active) { end.current = undefined; set('unavailable'); return; }
    release = shareHere({ ...grant, chatRef });
    set('on');
  };

  const sharing = state === 'on' || state === 'asking';
  const unavailable = callLinkLost.value || callMuted.value || state === 'stopping';
  return <div class="meeting-notice">
    <span>AI can use your words from Live or included dictation to privately suggest this room to colleagues and agents. Live skips the first turn. </span>
    <button type="button" aria-pressed={sharing} disabled={!sharing && unavailable} onClick={sharing ? stop : allow}>
      {sharing ? 'Stop using my words' : state === 'stopping' ? 'Stopping…' : 'Use my words for invitations'}
    </button>
    <span role="status">{state === 'unavailable' ? ' Not available on this connection.' : state === 'asking' ? ' Connecting…' : ''}</span>
  </div>;
}
