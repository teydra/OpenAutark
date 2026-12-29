// The call with a friend in this browser: microphone, connection, speaker and tone for the steps of call.ts. The way between
// the two devices is found with public STUN servers alone; no relay of a company and nothing of ours stands between them.
// Owns: the one RTCPeerConnection of such a call, the element that plays it, the page's end. Never: a step by itself.

import { signal } from '@preact/signals';
import type { FriendCalled } from '../../../shared/model/friends.ts';
import { FRIEND_RING_MS } from '../../../shared/model/friends.ts';
import { DEFAULT_STUN } from '../../../shared/model/relay.ts';
import { friendlyError } from '../../blocks/ui/recorder.ts';
import { choiceNow, inputConstraints } from '../../chat/call/audio-devices.ts';
import { playRing, stopRing } from '../../chat/call/ring-tone.ts';
import { openMicrophone } from '../../lib/microphone.ts';
import { pushToast } from '../../lib/toasts.ts';
import { askMyId, friendTalk } from '../my-id/door.ts';
import { friendCalls } from './call.ts';
import type { CallMic, CallPeer, CallView, PeerState } from './call.ts';
import { IN_CALL, missedLine } from './words.ts';

export const friendCall = signal<CallView | null>(null);

/** Whether a call of a company holds the person here. The shell with a company says so (FriendsLayer.tsx `busy`). */
let busyHere = (): boolean => false;
export function setBusy(busy: () => boolean): void { busyHere = busy; }

/** How long the own addresses may be looked for before the offer goes without the rest. */
const GATHER_MS = 3_000;

function peer(mic: CallMic, heard: (state: PeerState) => void): CallPeer {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: DEFAULT_STUN }] });
  const player = new Audio();
  player.autoplay = true;
  const tracks = mic.stream.getAudioTracks();
  tracks.forEach((track) => pc.addTrack(track, mic.stream));
  pc.ontrack = (event) => {
    player.srcObject = event.streams[0] ?? new MediaStream([event.track]);
    const output = choiceNow().output;
    if (output) Promise.resolve(player.setSinkId?.(output)).catch(() => {}); // gone: the default
    player.play().catch(() => {});
  };
  pc.onconnectionstatechange = () => {
    const state = pc.connectionState;
    if (state === 'connected' || state === 'disconnected' || state === 'failed') heard(state);
  };
  /** The description with every address found in time: there is no later word for another one. */
  const whole = async (own: RTCSessionDescriptionInit): Promise<string> => {
    const gathered = new Promise<void>((done) => {
      pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') done(); };
      setTimeout(done, GATHER_MS);
    });
    await pc.setLocalDescription(own);
    if (pc.iceGatheringState !== 'complete') await gathered;
    return pc.localDescription?.sdp ?? own.sdp ?? '';
  };
  return {
    offer: async () => whole(await pc.createOffer()),
    async answer(sdp) {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      return whole(await pc.createAnswer());
    },
    accept: (sdp) => pc.setRemoteDescription({ type: 'answer', sdp }),
    mute: (on) => tracks.forEach((track) => { track.enabled = !on; }),
    close() {
      pc.ontrack = pc.onconnectionstatechange = pc.onicegatheringstatechange = null;
      pc.close();
      player.pause();
      player.srcObject = null;
    },
  };
}

const calls = friendCalls({
  tell: (step) => askMyId('myId.friendCall', step),
  mic: () => openMicrophone(undefined, { constraints: inputConstraints(choiceNow().input) }),
  peer,
  busy: () => busyHere(),
  ring: (on) => { if (on) playRing(Date.now() + FRIEND_RING_MS, undefined); else stopRing(); },
  talk: friendTalk,
  show: (next) => { friendCall.value = next; },
  missed: (_id, name) => pushToast({ title: missedLine(name) }, 0),
  why: friendlyError,
  id: () => crypto.randomUUID(),
  now: () => Date.now(),
  after: (ms, fn) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
});

export const friendHeard = (step: FriendCalled): void => calls.heard(step);
export function callFriend(friend: { id: string; name: string }): void {
  if (busyHere()) { pushToast({ title: IN_CALL }); return; }
  void calls.call(friend);
}
export const acceptCall = (): void => { void calls.accept(); };
export const hangUp = calls.hang;
export const callsStill = calls.still;
export const muteCall = calls.mute;

if (typeof window !== 'undefined') window.addEventListener('pagehide', () => calls.leave());
