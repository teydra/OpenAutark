// The browser's own devices, sound and connections for a guest (guest-media.ts's GuestMedia; guest-room.ts uses it, a test
// has its own): the microphone, speaker and camera the guest picked (chat/call/device-list.ts), the players of the others'
// voices and the peer connections. The website ships this file with its types stripped (apps/website/build.mjs).
// Owns: what is open and what plays. Never: the meeting's state (guest-room.ts) or drawing.

import { DEFAULT_STUN } from '../../shared/model/relay.ts';
import { microphoneConstraints, openCapture } from '../../shared/voice/capture.ts';
import { audioChoice, AUDIO_KEY, canPickOutput, devices, deviceStore, openChosenCamera, patched } from '../chat/call/device-list.ts';
import type { PeerLike } from '../chat/call/people-audio.ts';
import { handheld } from '../chat/call/people-media.ts';
import { analyserMeter } from '../chat/call/speaking.ts';
import type { GuestMedia } from './guest-media.ts';

/** Some phones leave the level to the hardware buttons. Mute works independently of it. */
function canSetVolume(): boolean {
  try {
    const probe = new Audio();
    probe.volume = 0.5;
    return probe.volume === 0.5;
  } catch { return false; }
}

const TAB_PICKER = {
  video: { displaySurface: 'browser' }, audio: true,
  selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude', systemAudio: 'exclude',
  monitorTypeSurfaces: 'exclude', windowAudio: 'exclude',
} as const;

/** The browser's own devices. The first click that needs sound opens the audio context. */
export function browserMedia(): GuestMedia {
  const players = new Map<string, HTMLAudioElement>();
  const adjustable = canSetVolume();
  let volume = 100;
  const apply = (player: HTMLAudioElement) => {
    if (adjustable && volume) player.volume = volume / 100;
    player.muted = !volume;
  };
  /** Some browsers refuse a voice that arrives long after the last click: the next click or key starts it, and the page says so. */
  const refused = new Set<HTMLAudioElement>();
  let held: (on: boolean) => void = () => undefined;
  const mark = (player: HTMLAudioElement, no: boolean) => {
    if (no === refused.has(player)) return;
    if (no) refused.add(player); else refused.delete(player);
    held(refused.size > 0);
  };
  const start = (player: HTMLAudioElement) => void player.play().then(() => mark(player, false), (error: unknown) => {
    if ((error as DOMException | undefined)?.name !== 'NotAllowedError' || ![...players.values()].includes(player)) return;
    mark(player, true);
    for (const act of ['click', 'keydown']) globalThis.addEventListener?.(act, startRefused, true);
  });
  const forgetRefused = () => { for (const act of ['click', 'keydown']) globalThis.removeEventListener?.(act, startRefused, true); };
  const startRefused = () => {
    forgetRefused();
    for (const player of players.values()) if (player.paused && player.srcObject) start(player);
  };
  let context: AudioContext | undefined;
  let out: MediaStreamAudioDestinationNode | undefined;
  let mic: MediaStream | undefined;
  let heard: MediaStreamAudioSourceNode | undefined;
  let lost: () => void = () => undefined;
  // the guest's picks on this device, also where the browser remembers nothing
  let picked = audioChoice();
  let speaker = ''; // where the voices play ('': the standard speaker)
  const sink = (player: HTMLAudioElement) => { void player.setSinkId?.(speaker)?.catch(() => undefined); };
  const playOn = (id: string) => {
    if (id === speaker) return;
    speaker = id;
    for (const player of players.values()) sink(player);
  };
  // the voice goes through one node of its own: a microphone allowed later is heard without a new connection
  const output = () => {
    context ??= new AudioContext();
    void context.resume().catch(() => undefined);
    return out ??= context.createMediaStreamDestination();
  };
  /** Opens the picked microphone, else the standard one, and only then lets the one before go. */
  const takeMic = async (): Promise<void> => {
    const node = output();
    const { input } = picked;
    const open = async (id?: string) => (await openCapture({ mediaDevices: navigator.mediaDevices, constraints: microphoneConstraints(false, id ? { deviceId: { exact: id } } : {}) })).stream as MediaStream;
    let opened: MediaStream;
    try { opened = await open(input); } catch (error) {
      if (!input) throw error;
      opened = await open(); // unplugged: the pick stays for when it is back
    }
    const stop = () => { for (const track of opened.getTracks()) track.stop(); };
    if (node !== out) { stop(); throw new Error('Closed meanwhile'); }
    if (picked.input !== input) { stop(); return takeMic(); } // another pick came meanwhile
    let source: MediaStreamAudioSourceNode;
    try { (source = context!.createMediaStreamSource(opened)).connect(node); } catch (error) { stop(); throw error; }
    heard?.disconnect();
    for (const track of mic?.getTracks() ?? []) track.stop();
    mic = opened;
    heard = source;
    opened.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (mic !== opened) return;
      void takeMic().catch(() => { if (mic === opened) { mic = undefined; lost(); } });
    });
  };
  return {
    voice: () => output().stream,
    openMic(stopped) { lost = stopped; return takeMic(); },
    openCamera: () => openChosenCamera(picked.camera, { width: { ideal: 1280 }, height: { ideal: 720 } }),
    async devices() {
      const found = await devices();
      const outputs = canPickOutput() ? found.outputs : [];
      playOn(outputs.some((one) => one.deviceId === picked.output) ? picked.output! : ''); // an unplugged speaker: the standard one
      return { ...found, outputs, picked };
    },
    async pick(kind, id) {
      picked = patched(picked, { [kind]: id });
      try { deviceStore()?.setItem(AUDIO_KEY, JSON.stringify(picked)); } catch { /* not remembered: it holds on this page */ }
      if (kind === 'output') playOn(id);
      // the one that is open stays where the picked one cannot be opened
      if (kind === 'input' && mic) await takeMic().catch(() => undefined);
    },
    tabCapture: !handheld() && Number(/Chrom(?:e|ium)\/(\d+)/.exec(globalThis.navigator?.userAgent ?? '')?.[1]) >= 107,
    openScreen: (withSound) => navigator.mediaDevices.getDisplayMedia(withSound ? TAB_PICKER : { video: true, audio: false }),
    peer: (relays) => new RTCPeerConnection({ iceServers: [{ urls: [...DEFAULT_STUN] }, ...relays], bundlePolicy: 'max-bundle' }) as unknown as PeerLike,
    videoCodecs: () => RTCRtpReceiver.getCapabilities?.('video')?.codecs.filter((codec) => /\/(vp8|rtx)$/i.test(codec.mimeType)) ?? [],
    large: !handheld(),
    adjustable,
    setVolume(percent) {
      volume = percent;
      for (const player of players.values()) {
        apply(player);
        // A tap can also resume sound the browser blocked when the stream arrived.
        if (volume && player.paused) start(player);
      }
    },
    onHeld(tell) { held = tell; },
    play(key, stream) {
      const player = players.get(key) ?? (stream ? new Audio() : undefined);
      if (!player) return;
      if (speaker && !players.has(key)) sink(player);
      players.set(key, player);
      if (stream) apply(player);
      player.autoplay = true;
      if (player.srcObject !== stream) player.srcObject = stream;
      if (stream) start(player); else { players.delete(key); mark(player, false); }
    },
    meter: (stream) => analyserMeter(context ?? null, stream, [...players.values()].find((player) => player.srcObject === stream)),
    close() {
      for (const track of mic?.getTracks() ?? []) track.stop();
      forgetRefused();
      refused.clear();
      for (const player of players.values()) player.srcObject = null;
      players.clear();
      void context?.close().catch(() => undefined);
      mic = undefined; heard = undefined; out = undefined; context = undefined;
    },
  };
}
