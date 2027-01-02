// This person's words for meeting invitations. They answer one question once (RoomInviteQuestion.tsx,
// Settings › Preferences); from then on this runs by itself for the whole call, on whatever screen they are.
// A mute, shared tab sound, another microphone, a lost link or leaving takes the permission back in that same
// step; each start after it asks the PC anew, under a new ticket.
// Owns: when this device shares its words. Never: shares any before the person's yes, changes the room or writes a transcript.

import { computed, effect, signal, untracked } from '@preact/signals';
import { newId } from '../../shared/ids.ts';
import { roomMatching } from '../../shared/model/room-topics.ts';
import { microphonePicks } from '../chat/call/audio-devices.ts';
import { callLinkLost } from '../chat/call/call-link.ts';
import { microphoneChanges, tabSoundPlaying } from '../chat/call/call-sound.ts';
import { callMuted } from '../chat/call/mute.ts';
import { endSharing, keepSharing } from '../chat/call/room-speech.ts';
import { dropThisLink, rpc } from '../lib/rpc.ts';
import { conversationMap, settings } from '../lib/store.ts';
import { roomTurns } from './room-turns.ts';

interface Room { conversationId: string; callId: string }

/** After another microphone, or when the PC let go because the voice in the call changed. */
const SOON_MS = 1_000;
/** The PC says no for now: no plan to listen with, several people at this microphone, or it could not write the words down. */
const REFUSED_MS = 10_000;

/** "Only this meeting": the call it was said in. Not kept: a restart ends it. */
export const onlyThisCall = signal<string | undefined>(undefined);
const callHere = signal<string | undefined>(undefined);
/** That meeting is still on here: Settings shows the answer while it counts. */
export const onlyThisNow = computed(() => onlyThisCall.value !== undefined && onlyThisCall.value === callHere.value);

/** Whether this person said yes, for always or for this call. */
export function invitesFrom(callId: string): boolean {
  return settings.value?.preferences.meetingInvites === 'always' || onlyThisCall.value === callId;
}

/** `here`: the running call this device speaks in. Returns the way to end it. */
export function watchRoomWords(here: () => Room | undefined): () => void {
  let end: ((wait?: number) => void) | undefined;
  let shared = '';
  let ending = false;
  let refused = false; // the microphone did not open: asking again by itself would only bring up its prompt again
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const target = computed(() => {
    const room = here();
    const chat = room && conversationMap.value.get(room.conversationId);
    if (!room || !chat?.chatRef || !roomMatching(chat) || !invitesFrom(room.callId)) return '';
    return JSON.stringify([room.conversationId, room.callId, chat.chatRef]);
  });
  const free = computed(() => !callMuted.value && !tabSoundPlaying.value && !callLinkLost.value);
  const later = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => void start(), ms); };

  const start = async (): Promise<void> => {
    clearTimeout(timer);
    const room = target.peek();
    if (closed || end || ending || refused || !room || !free.peek()) return;
    const [conversationId, callId, chatRef] = JSON.parse(room) as [string, string, string];
    const grant = { conversationId, callId, ticket: newId('msg') };
    const drop = dropThisLink();
    let release: (() => void) | undefined;
    const revoke = (wait?: number) => {
      end = undefined;
      release?.();
      const takeBack = () => rpc.call('calls.roomSpeech', { ...grant, action: 'stop' });
      // On a phone the PC keeps the link when this page loses it: the stop goes out as soon as it is back.
      if (callLinkLost.peek()) { void takeBack().catch(() => undefined); return; }
      ending = true;
      void endSharing(takeBack, drop).then(() => {
        ending = false;
        if (closed) return;
        if (wait) later(wait); else void start();
      });
    };
    end = revoke;
    shared = room;
    const letGo = (wait: number) => { end = undefined; later(wait); }; // the PC holds nothing of this ticket
    const sent = Date.now();
    const reply = await rpc.call('calls.roomSpeech', { ...grant, chatRef, action: 'allow' }).catch(() => undefined);
    if (end !== revoke) return; // stopped while waiting
    if (!reply) { revoke(REFUSED_MS); return; }
    if (!reply.active) { letGo(REFUSED_MS); return; }
    const turns = roomTurns((turn) => rpc.call('calls.roomSpeech', { ...grant, action: 'turn', ...turn }), (why) => {
      if (end !== revoke) return;
      refused = why === 'refused';
      revoke(why === 'changed' ? SOON_MS : REFUSED_MS);
    });
    const renew = (epoch: number | undefined, sent: number) => { if (end === revoke) turns.renew(epoch, sent); };
    const leave = keepSharing({ ...grant, chatRef }, reply.stamp, async (now) => {
      const sent = Date.now();
      const answer = await rpc.call('calls.roomSpeech', { ...grant, action: 'here', ...now });
      if (answer.active) renew(answer.turnEpoch, sent);
      return answer;
    }, () => { turns.close(); if (end === revoke) letGo(SOON_MS); });
    release = () => { turns.close(); leave(); };
    renew(reply.turnEpoch, sent);
  };

  const offCall = effect(() => { callHere.value = here()?.callId; });
  const off = effect(() => {
    const room = target.value;
    const open = free.value;
    untracked(() => {
      refused = false;
      if (!end) void start();
      else if (room !== shared || !open) end();
    });
  });
  const changed = () => {
    refused = false;
    if (end) end(SOON_MS); else if (target.peek()) later(SOON_MS);
  };
  const follow = [microphoneChanges, microphonePicks].map((one) => { // also where no microphone runs yet to change
    let first = true;
    return one.subscribe(() => { if (first) first = false; else changed(); });
  });
  return () => {
    closed = true;
    off();
    offCall();
    callHere.value = undefined;
    follow.forEach((stop) => stop());
    clearTimeout(timer);
    end?.();
  };
}
