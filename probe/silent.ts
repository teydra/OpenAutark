// Throwaway: the app's own media leg (media-leg.ts) in a call with itself. A second connection in this page stands for the
// provider and sends a 700 Hz tone; what the phone really plays is measured outside, on the emulator's sound output.
import { startMedia, type LegAudio, type LegPeer, type MediaLeg, type MediaLegDeps } from '../apps/desktop/src/ui/chat/call/media-leg.ts';
import { analyserMeter } from '../apps/desktop/src/ui/chat/call/speaking.ts';
import { openVoiceOut } from '../apps/desktop/src/ui/chat/call/voice-out.ts';

declare const T: { voice(on: boolean, connected: boolean): void; log(line: string): void; mend?(why: string): void };
const say = (line: string) => T.log(line);
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const peers: RTCPeerConnection[] = [];
const fars: RTCPeerConnection[] = [];
const listeners = new Set<(data: any) => void>();
let audio: HTMLAudioElement | undefined;
let leg: MediaLeg | undefined;
let tone: MediaStream | undefined;
let output: AudioContext | undefined;
let toneContext: AudioContext | undefined;
let mix: ReturnType<typeof openVoiceOut> = null;

function makeTone(): MediaStream {
  // no output device behind it: the sender must go on when the phone's sound service falls
  try { toneContext = new AudioContext({ sinkId: { type: 'none' } } as AudioContextOptions); say('tone without a device'); }
  catch (error) { toneContext = new AudioContext(); say('tone on the default device: ' + error); }
  const wave = toneContext.createOscillator(); wave.frequency.value = 700;
  const gain = toneContext.createGain(); gain.gain.value = 0.4;
  const out = toneContext.createMediaStreamDestination();
  wave.connect(gain).connect(out); wave.start(); void toneContext.resume();
  return out.stream;
}

async function answer(sdp: string): Promise<{ sdp: string }> {
  const far = new RTCPeerConnection();
  fars.push(far);
  tone ??= makeTone();
  await far.setRemoteDescription({ type: 'offer', sdp });
  far.addTrack(tone.getAudioTracks()[0], tone);
  await far.setLocalDescription();
  for (let i = 0; i < 40 && far.iceGatheringState !== 'complete'; i++) await wait(50);
  return { sdp: far.localDescription!.sdp };
}

const deps = (): MediaLegDeps => ({
  call: (async (name: string, args: any) => {
    if (name === 'calls.voiceOffer') { say('offer' + (args.renew ? ' renew' : '')); return answer(args.sdp); }
    say('call ' + name + ' ' + JSON.stringify(args));
    return {};
  }) as unknown as MediaLegDeps['call'],
  on: ((_name: string, fn: (data: any) => void) => { listeners.add(fn); return () => listeners.delete(fn); }) as unknown as MediaLegDeps['on'],
  peer: () => { const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' }); peers.push(pc); return pc as unknown as LegPeer; },
  mic: (constraints) => navigator.mediaDevices.getUserMedia({ audio: constraints }),
  audio: () => {
    audio = new Audio();
    for (const name of ['play', 'playing', 'pause', 'error', 'stalled', 'waiting', 'suspend', 'ended', 'emptied', 'abort', 'volumechange', 'loadstart'])
      audio.addEventListener(name, () => say('element ' + name + (name === 'error' ? ' ' + audio?.error?.code + ' ' + audio?.error?.message : '')));
    return audio as unknown as LegAudio;
  },
  meter: (stream) => analyserMeter(output ?? null, stream),
  relay: (stream) => mix?.tap(stream) ?? null,
  calls: () => [{ callId: 'call_rig', state: 'running', holder: 'rig' } as never],
  watchCalls: () => () => undefined,
  now: () => performance.now(),
  every: (ms, fn) => { const timer = setInterval(fn, ms); return () => clearInterval(timer); },
  wait,
  // the repaired app alone has it: its CallSound, which logs what it says by itself
  ...(T.mend ? { phone: { watch: () => () => undefined, mend: (why: string) => { say('mend ' + why); T.mend!(why); } } } : {}),
} as MediaLegDeps);

async function facts(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = { vis: document.visibilityState, ctx: output?.state, tone: toneContext?.state };
  if (audio) Object.assign(out, { paused: audio.paused, ready: audio.readyState, net: audio.networkState, err: audio.error?.code, at: Math.round(audio.currentTime * 10) / 10, vol: audio.volume, muted: audio.muted });
  const pc = peers.at(-1);
  if (pc) {
    out.pc = pc.connectionState;
    for (const stat of (await pc.getStats()).values()) {
      if (stat.type === 'inbound-rtp') Object.assign(out, { packets: stat.packetsReceived, emitted: stat.jitterBufferEmittedCount, samples: stat.totalSamplesReceived, hidden: stat.concealedSamples, level: stat.audioLevel, energy: Math.round((stat.totalAudioEnergy ?? 0) * 100) / 100 });
      if (stat.type === 'media-playout') Object.assign(out, { playout: stat.totalSamplesCount });
    }
  }
  return out;
}

const rig = {
  async start() {
    try {
      T.voice(true, false);
      output = new AudioContext();
      output.addEventListener('statechange', () => say('context ' + output?.state));
      mix = openVoiceOut('conv_rig', output, (state) => say('mix ' + state));
      leg = await startMedia('call_rig', 'rig', deps(), { phase: (phase) => say('phase ' + phase), ended: (reason) => say('leg ended ' + reason) });
      T.voice(true, true);
      say('call stands');
    } catch (error) { say('call failed ' + error); }
  },
  async stop() {
    leg?.stop(); leg = undefined;
    mix?.close();
    await output?.close();
    for (const far of fars.splice(0)) far.close();
    peers.length = 0;
    T.voice(false, false);
    say('call over');
  },
  async restart() { await rig.stop(); await wait(1500); await rig.start(); },
  /** The same stream set on the element again. */
  replay() {
    if (!audio) return;
    const stream = audio.srcObject;
    audio.srcObject = null;
    audio.srcObject = stream;
    void audio.play().then(() => say('replay ok'), (error) => say('replay failed ' + error));
  },
  pause() { audio?.pause(); },
  play() { void audio?.play().then(() => say('play ok'), (error) => say('play failed ' + error)); },
  control(event: unknown) { for (const fn of listeners) fn({ callId: 'call_rig', event }); },
  renew() { rig.control({ type: 'autark.voice_renew' }); },
};
(globalThis as any).rig = rig;
document.addEventListener('visibilitychange', () => say('now ' + document.visibilityState));
setInterval(() => { void facts().then((all) => say('facts ' + JSON.stringify(all))); }, 2000);
say('page up ' + navigator.userAgent.replace(/.*(Chrome\/[\d.]+).*/, '$1'));
