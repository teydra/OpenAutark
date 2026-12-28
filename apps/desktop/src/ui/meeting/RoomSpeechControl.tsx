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
import { roomTurns } from './room-turns.ts';

type End = 'off' | 'changed' | 'unavailable';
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
  const [state, set] = useState<End | 'asking' | 'on' | 'voice' | 'stopping'>('off');
  const end = useRef<(then?: End) => void>();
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
    const revoke = (then: End = 'off') => {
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
    const sent = Date.now();
    const reply = await rpc.call('calls.roomSpeech', { ...grant, chatRef, action: 'allow' }).catch(() => undefined);
    if (end.current !== revoke) return; // stopped while waiting
    if (!reply) { revoke(); return; }
    if (!reply.active) { end.current = undefined; set('unavailable'); return; }
    const turns = roomTurns((turn) => rpc.call('calls.roomSpeech', { ...grant, action: 'turn', ...turn }), revoke);
    const renew = (epoch: number | undefined, sent: number) => {
      if (end.current !== revoke) return;
      set(epoch ? 'on' : 'voice');
      turns.renew(epoch, sent);
    };
    const leave = keepSharing({ ...grant, chatRef }, reply.stamp, async (now) => {
      const sent = Date.now();
      const answer = await rpc.call('calls.roomSpeech', { ...grant, action: 'here', ...now });
      if (answer.active) renew(answer.turnEpoch, sent);
      return answer;
    }, () => {
      turns.close();
      end.current = undefined; // the PC let go of it
      set('unavailable');
    });
    release = () => { turns.close(); leave(); };
    renew(reply.turnEpoch, sent);
  };

  const sharing = state === 'on' || state === 'voice' || state === 'asking';
  const unavailable = tabSoundPlaying.value || callLinkLost.value || callMuted.value || state === 'stopping';
  return <div class="meeting-notice room-speech">
    <span>{state === 'on' ? 'Using your microphone for topic invitations.' :
      state === 'voice' ? 'Only Live or included dictation can supply words now. Live waits for quiet and skips one turn.' :
      'For private invitations, your AI provider compares your words with colleagues’ and agents’ names and roles. Even without Live, short clips from your mic may go to ChatGPT for transcription. Anyone nearby may be heard. Autark saves no recording or transcript for invitations.'}</span>
    <button type="button" aria-pressed={sharing} disabled={!sharing && unavailable} onClick={sharing ? stop : allow}>
      {sharing ? 'Stop using my words' : state === 'stopping' ? 'Stopping…' : 'Use my words for invitations'}
    </button>
    <span role="status">{STATUS[tabSoundPlaying.value ? 'tab' : state] ?? ''}</span>
  </div>;
}
