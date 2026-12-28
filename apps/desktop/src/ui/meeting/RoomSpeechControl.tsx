// The personal choice is separate from the room's matching switch. Leaving
// the meeting screen, muting, another microphone or losing the connection
// ends this permission.
// Owns: notice and opt-in for this person. Never: changes room settings.

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { newId } from '../../shared/ids.ts';
import { roomMatching } from '../../shared/model/room-topics.ts';
import { microphonePicks } from '../chat/call/audio-devices.ts';
import { callLinkLost } from '../chat/call/call-link.ts';
import { microphoneChanges, tabSoundPlaying } from '../chat/call/call-sound.ts';
import { callMuted } from '../chat/call/mute.ts';
import { endSharing, keepSharing } from '../chat/call/room-speech.ts';
import { dropThisLink, rpc } from '../lib/rpc.ts';
import { conversationMap } from '../lib/store.ts';

interface Room { conversationId: string; callId: string }

const STATUS: Record<string, string> = {
  asking: ' Connecting…',
  tab: ' Shared tab sound is playing. Tap again when it stops.',
  changed: ' Your microphone changed. Tap again to share.',
  unavailable: ' Not available on this connection, or because others speak into this microphone.',
};

export function RoomSpeechControl(room: Room) {
  const chat = conversationMap.value.get(room.conversationId);
  if (!chat?.chatRef || !roomMatching(chat)) return null;
  return <Choice key={JSON.stringify([room.callId, chat.chatRef])} {...room} chatRef={chat.chatRef} />;
}

function Choice({ conversationId, callId, chatRef }: Room & { chatRef: string }) {
  const [state, set] = useState<'off' | 'asking' | 'on' | 'stopping' | 'unavailable' | 'changed'>('off');
  const end = useRef<(then?: 'changed') => void>();
  const stop = () => end.current?.();

  useLayoutEffect(() => {
    const mute = callMuted.subscribe((muted) => { if (muted) stop(); });
    const tab = tabSoundPlaying.subscribe((playing) => { if (playing) stop(); });
    const lost = callLinkLost.subscribe((away) => { if (away) stop(); });
    const other = microphoneChanges.subscribe(() => end.current?.('changed'));
    const pick = microphonePicks.subscribe(() => end.current?.('changed')); // also where no microphone runs yet to change
    return () => { mute(); tab(); lost(); other(); pick(); stop(); };
  }, []);

  const allow = async () => {
    if (end.current || tabSoundPlaying.peek() || callMuted.peek() || callLinkLost.peek()) return;
    const grant = { conversationId, callId, ticket: newId('msg') };
    const drop = dropThisLink();
    let release: (() => void) | undefined;
    const revoke = (then: 'off' | 'changed' = 'off') => {
      end.current = undefined;
      release?.();
      const takeBack = () => rpc.call('calls.roomSpeech', { ...grant, action: 'stop' });
      // On a phone the PC keeps the link when this page loses it: the stop goes out as soon as it is back.
      if (callLinkLost.peek()) { void takeBack().catch(() => undefined); set(then); return; }
      set('stopping');
      void endSharing(takeBack, drop).then(() => set(then));
    };
    end.current = revoke;
    set('asking');
    const reply = await rpc.call('calls.roomSpeech', { ...grant, chatRef, action: 'allow' }).catch(() => undefined);
    if (end.current !== revoke) return; // stopped while waiting
    if (!reply) { revoke(); return; }
    if (!reply.active) { end.current = undefined; set('unavailable'); return; }
    release = keepSharing({ ...grant, chatRef }, reply.stamp, (now) => rpc.call('calls.roomSpeech', { ...grant, action: 'here', ...now }), () => {
      end.current = undefined; // the PC let go of it: the call moved, or its voice cannot be shared
      set('unavailable');
    });
    set('on');
  };

  const sharing = state === 'on' || state === 'asking';
  const unavailable = tabSoundPlaying.value || callLinkLost.value || callMuted.value || state === 'stopping';
  return <div class="meeting-notice">
    <span>AI can use your words from Live or included dictation to privately suggest this room to colleagues and agents. Live starts after a few quiet seconds and skips one turn. Others who speak into this microphone may be heard too. </span>
    <button type="button" aria-pressed={sharing} disabled={!sharing && unavailable} onClick={sharing ? stop : allow}>
      {sharing ? 'Stop using my words' : state === 'stopping' ? 'Stopping…' : 'Use my words for invitations'}
    </button>
    <span role="status">{STATUS[tabSoundPlaying.value ? 'tab' : state] ?? ''}</span>
  </div>;
}
