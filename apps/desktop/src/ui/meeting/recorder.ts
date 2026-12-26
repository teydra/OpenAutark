// C38: records the meeting this window is in. It hears what its person hears: their own microphone (silent while they are
// muted), everybody else as their sound arrives (chat/call/call-sound.ts) and the agents' voice – mixed into one small mono
// Opus file – and each person's own sound once more for the transcript, since the connection says who speaks. Nothing is
// taken before the runtime answered that the sign stands in the call, and it ends with the call or this window's place in it.
// Owns: those audio nodes, the one recording of this window and its lifetime. Never: who may record or what becomes of it
// (runtime/calls/recording.ts), the sign (MeetingRecording.tsx), anybody's mute.

import { effect, signal } from '@preact/signals';
import { HUMAN_ID } from '../../shared/ids.ts';
import { LEG_PERSON } from '../../shared/model/call.ts';
import { inCallHere } from '../chat/call/CallHeader.tsx';
import { liveCalls } from '../chat/call/call-notices.ts';
import { callSounds } from '../chat/call/call-sound.ts';
import { callMuted } from '../chat/call/mute.ts';
import { voiceOut } from '../chat/call/voice-out.ts';
import { openMicrophone, type Microphone, type SampleListener } from '../lib/microphone.ts';
import { PCM_RATE, Pcm16Encoder } from '../lib/pcm.ts';
import { RpcError, errorText } from '../lib/rpc-error.ts';
import { rpc } from '../lib/rpc.ts';
import { selfIdentity } from '../lib/self-identity.ts';
import { settings } from '../lib/store.ts';
import { pushToast } from '../lib/toasts.ts';
import { guestRoom } from './guest-host.ts';
import { openOwnMicrophone } from './own-microphone.ts';
import { recordingPieces } from './recording-pieces.ts';
import { RecordingFeed } from './recording-feed.ts';

const SOUND_TYPE = 'audio/webm;codecs=opus';
/** Speech in mono: about 11 MB an hour. */
const SOUND_BITS = 24_000;
const SLICE_MS = 1_000;
const BLOCK_MS = 100;
/** Nothing of a recording is played, so nothing of it waits for the loudspeaker: on a phone that one restarts with the call's route. */
const SINKLESS = { sinkId: { type: 'none' } } as AudioContextOptions;
const OWN = 'own microphone';
const AGENTS = 'own agents';

/** What this window records now. */
export const ownRecording = signal<{ conversationId: string; callId: string; id: string } | null>(null);
/**
 * The call this window is starting a recording in, until ownRecording holds it (or the start failed): the runtime's
 * 'calls.live' push with the sign comes before calls.recordStart answers, and this window's sign must not read as
 * someone else's meanwhile. One recording per call, so a sign in this call while starting is this window's own.
 */
export const startingIn = signal<string | null>(null);

export const canRecord = (): boolean => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(SOUND_TYPE);

/** The name in the transcript of who tileKey calls `person`. */
function nameOf(conversationId: string, person: string): string {
  if (person === HUMAN_ID) return selfIdentity(settings.peek()?.profile).name;
  if (person.startsWith(LEG_PERSON)) return person.slice(LEG_PERSON.length);
  const guest = guestRoom(conversationId).inside.find((one) => one.id === person);
  return guest ? `${guest.name} (guest)` : 'Guest';
}

interface Source { stream?: MediaStream; close(): void }

/** The sound of one call, ready before the recording starts; `begin` lets it out. */
class CallMix {
  private readonly conversationId: string;
  private readonly context = new AudioContext(SINKLESS);
  private readonly limit = this.context.createDynamicsCompressor(); // several voices at once do not clip
  private readonly out = this.context.createMediaStreamDestination();
  private readonly sources = new Map<string, Source>();
  private readonly offs: Array<() => void> = [];
  private feed: RecordingFeed | undefined;
  private recorder: MediaRecorder | undefined;
  private startedAt = 0;
  private closed = false;

  constructor(conversationId: string, callId: string) {
    this.conversationId = conversationId;
    this.out.channelCount = 1;
    this.limit.connect(this.out);
    void this.context.resume().catch(() => undefined);
    this.offs.push(
      effect(() => {
        const now = [...callSounds.value].filter(([, sound]) => sound.callId === callId);
        const keys = new Set(now.map(([key]) => key));
        for (const key of [...this.sources.keys()]) if (key !== OWN && key !== AGENTS && !keys.has(key)) this.drop(key);
        for (const [key, { stream, person }] of now) this.hear(key, stream, person);
      }),
      effect(() => {
        const track = voiceOut.value?.conversationId === conversationId ? voiceOut.value.track : null;
        if (!track) this.drop(AGENTS);
        else if (this.sources.get(AGENTS)?.stream?.getAudioTracks()[0] !== track) this.hear(AGENTS, new MediaStream([track]));
      }),
    );
  }

  /** This person's microphone: the call's own, or one of the recording's while the call has none (own-microphone.ts). */
  async openOwn(): Promise<void> {
    const mic = await openOwnMicrophone(this.context, this.limit, this.listener(OWN, HUMAN_ID), { sampleRate: PCM_RATE, blockMs: BLOCK_MS });
    if (this.closed) return mic.close();
    const off = effect(() => { if (callMuted.value) this.feed?.pause(OWN); });
    this.sources.set(OWN, { close: () => { off(); mic.close(); } });
  }

  begin(feed: RecordingFeed): void {
    const recorder = new MediaRecorder(this.out.stream, { mimeType: SOUND_TYPE, audioBitsPerSecond: SOUND_BITS });
    recorder.ondataavailable = ({ data }) => { if (data.size) feed.sound(async () => new Uint8Array(await data.arrayBuffer())); };
    recorder.start(SLICE_MS);
    this.recorder = recorder;
    this.startedAt = performance.now();
    this.feed = feed;
  }

  /** Lets the browser hand over its last piece, then closes every source. */
  async end(): Promise<void> {
    const { recorder } = this;
    if (recorder && recorder.state !== 'inactive') await new Promise<void>((done) => { recorder.onstop = () => done(); recorder.onerror = () => done(); recorder.stop(); });
    this.close();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const off of this.offs) off();
    for (const key of [...this.sources.keys()]) this.drop(key);
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    void this.context.close().catch(() => undefined);
  }

  /** A stream goes into the mix; a person's is also cut into turns. */
  private hear(key: string, stream: MediaStream, person?: string): void {
    if (this.sources.get(key)?.stream === stream) return;
    this.drop(key);
    const node = this.context.createMediaStreamSource(stream);
    node.connect(this.limit);
    let gone = false;
    let tap: Microphone | undefined;
    if (person) {
      void openMicrophone(this.listener(key, person), { stream, sampleRate: PCM_RATE, blockMs: BLOCK_MS, sinkless: true })
        .then((opened) => { if (gone) opened.close(); else tap = opened; }, () => undefined); // then they are in the sound alone
    }
    this.sources.set(key, { stream, close: () => { gone = true; tap?.close(); node.disconnect(); } });
  }

  private drop(key: string): void {
    const source = this.sources.get(key);
    if (!source) return;
    this.sources.delete(key);
    source.close();
    this.feed?.pause(key);
  }

  private listener(key: string, person: string): SampleListener {
    let encoder: Pcm16Encoder | undefined;
    return (samples, rate) => {
      if (!this.feed || this.closed) return;
      encoder ??= new Pcm16Encoder(rate, PCM_RATE, { lowPass: true });
      const at = performance.now() - this.startedAt - samples.length / rate * 1000;
      this.feed.speak(key, nameOf(this.conversationId, person), encoder.push(samples), Math.max(0, Math.round(at)));
    };
  }
}

let stop: (() => Promise<void>) | undefined;
let starting = false;

/** The ends everyone in the call sees for themselves: no word about them here. */
const PLAIN_ENDS = ['left', 'stopped'];
function tellEnd(error: unknown): void {
  const why = error instanceof RpcError ? (error.data.details as { recording?: string } | undefined)?.recording : undefined;
  if (!why || !PLAIN_ENDS.includes(why)) pushToast({ title: 'Recording ended', body: errorText(error), tone: 'error' });
}

/** Records the call this window is in until stopRecording(), the call's end or this window leaving it. Call from the click. */
export async function startRecording(conversationId: string, callId: string, wish: string): Promise<void> {
  if (starting || ownRecording.peek()) return;
  starting = true;
  startingIn.value = callId;
  const mix = new CallMix(conversationId, callId);
  try {
    const noMic = await mix.openOwn().then(() => false, () => true);
    const { id, numbered } = await rpc.call('calls.recordStart', { conversationId, callId, ...(wish.trim() ? { wish: wish.trim() } : {}) });
    let over = false;
    let off = () => undefined as void;
    const ended = () => { over = true; off(); stop = undefined; if (ownRecording.peek()?.id === id) ownRecording.value = null; };
    const feed = new RecordingFeed({
      ...recordingPieces(rpc.call, id, numbered),
      // A late failure of a last piece must not take away the next recording's Stop.
      failed: (error) => { if (!over) { ended(); mix.close(); tellEnd(error); } },
    });
    try { mix.begin(feed); } catch (error) { void rpc.call('calls.recordStop', { id }).catch(() => undefined); throw error; }
    ownRecording.value = { conversationId, callId, id };
    /** `left`: the runtime ends it by itself; the last piece is still tried. */
    const finish = async (left: boolean) => {
      if (over) return;
      ended();
      await mix.end();
      await feed.end();
      if (!left) await rpc.call('calls.recordStop', { id }); // also when the last piece failed: its error says why
    };
    stop = () => finish(false);
    off = effect(() => {
      const here = inCallHere(conversationId) && liveCalls.value.some((call) => call.callId === callId && call.state === 'running');
      if (!here) void finish(true).catch(() => undefined);
    });
    if (over) off();
    if (noMic) pushToast({ title: 'Your microphone is not in the recording', body: 'It could not be opened. Everybody else is recorded.', tone: 'error' });
  } catch (error) {
    mix.close();
    throw error;
  } finally { starting = false; startingIn.value = null; }
}

/** Stops it; the message comes into the meeting's chat. */
export async function stopRecording(): Promise<void> {
  if (!stop) return;
  await stop();
  pushToast({ title: 'Recording stopped', body: 'It follows in the meeting’s chat.' });
}
