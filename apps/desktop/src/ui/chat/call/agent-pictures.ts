// What the agents show in this window's calls (22.12.2026): an agent's picture is a leg of the call that only sends
// (calls.peers names its agent), so this window takes it on connections of their own – no microphone, camera or voice of
// ours goes there, and a call with one agent opens nothing for it. The picture is for the call's screens (agentPictures), its
// words come over the connection's side line, a video's sound plays at the call's volume and is part of a recording.
// Owns: those connections, that signal and Stop. Never: when a call runs (people-call.ts) or what an agent may show.

import { computed, effect, signal, type ReadonlySignal } from '@preact/signals';
import type { CallPeer } from '../../../shared/model/call.ts';
import { rpc } from '../../lib/rpc.ts';
import { soundArrived } from './call-sound.ts';
import { askMediaRelay, iceServers, mediaRelayServers } from './media-relay.ts';
import { PeopleAudio, type PeerLike, type PeopleAudioDeps } from './people-audio.ts';
import { vp8Codecs } from './people-media.ts';
import { Players } from './players.ts';
import { quietHere } from './quiet-state.ts';

export interface AgentPicture {
  conversationId: string; callId: string;
  agentId: string; name: string;
  /** The picture's leg in the call. */
  peerId: string;
  /** What it is, in words with its size: `the window “Budget” (1280×720)`; '' until it said so. */
  shown: string;
  stream: MediaStream;
}

const all = signal<ReadonlyMap<string, AgentPicture>>(new Map());
/** What the agents in this window's calls show now. */
export const agentPictures: ReadonlySignal<readonly AgentPicture[]> = computed(() => [...all.value.values()]);

/** Ends what the agent shows, for everyone in the call. */
export async function stopPicture({ conversationId, callId, peerId }: AgentPicture): Promise<void> {
  await rpc.call('calls.signal', { conversationId, callId, to: peerId, data: { op: 'stop' } });
}

/** What a picture's side line says of it (picture-page.ts), else undefined. */
export function shownOf(text: string): string | undefined {
  try {
    const shown = (JSON.parse(text) as { shown?: unknown } | null)?.shown;
    return typeof shown === 'string' ? shown.slice(0, 300) : undefined;
  } catch { return undefined; }
}

export interface PictureCircleInput {
  conversationId: string; callId: string;
  peer(peerId: string): CallPeer | undefined;
  send: PeopleAudioDeps['send'];
  /** The same line carries the signals of a guest link's guests (meeting/guest-host.ts). */
  side: NonNullable<PeopleAudioDeps['side']>;
}

/** The connections with the call's agents' pictures: `audio` takes their peers and signals. */
export function pictureCircle(input: PictureCircleInput): { audio: PeopleAudio; stop(): void } {
  const { conversationId, callId } = input;
  const players = new Players(callId);
  const offQuiet = effect(() => players.silence(quietHere(conversationId)));
  const words = new Map<string, string>();
  const streams = new Map<string, MediaStream>();
  const key = (peerId: string) => `${callId} ${peerId}`;
  const show = (peerId: string) => {
    const stream = streams.get(peerId), peer = input.peer(peerId), shown = words.get(peerId) ?? '';
    const last = all.peek().get(key(peerId));
    if (stream ? last?.stream === stream && last.shown === shown : !last) return;
    const next = new Map(all.peek());
    if (stream && peer?.agent) next.set(key(peerId), { conversationId, callId, agentId: peer.agent, name: peer.name, peerId, shown, stream });
    else next.delete(key(peerId));
    all.value = next;
  };
  const audio = new PeopleAudio({
    peer: () => new RTCPeerConnection({ iceServers: iceServers(), bundlePolicy: 'max-bundle' }) as unknown as PeerLike,
    relayed: () => mediaRelayServers().length > 0,
    state: (_peerId, state) => { if (state === 'connecting') void askMediaRelay(); },
    mic: () => Promise.reject(new Error('A picture hears nobody.')),
    play: (peerId, stream) => { players.play(peerId, stream); soundArrived(key(peerId), stream && { callId, stream }); },
    media: (peerId, media) => {
      if (media?.video) streams.set(peerId, media.video.stream); else streams.delete(peerId);
      show(peerId);
    },
    videoCodecs: vp8Codecs,
    send: input.send,
    side: {
      open: (peerId, send) => { if (!send) words.delete(peerId); input.side.open(peerId, send); },
      message: (peerId, text) => {
        const shown = shownOf(text);
        if (shown === undefined) return input.side.message(peerId, text);
        words.set(peerId, shown);
        show(peerId);
      },
    },
  });
  return {
    audio,
    stop() {
      offQuiet();
      audio.close();
      players.stop();
      for (const peerId of [...streams.keys()]) { streams.delete(peerId); show(peerId); }
    },
  };
}
