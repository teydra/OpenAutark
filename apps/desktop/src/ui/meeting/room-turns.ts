// Short pieces of this person's microphone for topic invitations. Only while the PC asks this page
// to transcribe (no Live), and never alongside a dictation or the conversation's own turn detector.
// Owns: the tap, silence/echo gate and one in-flight WAV. Never: files, retries or a transcript.

import { effect, signal } from '@preact/signals';
import type { SpeechReply } from '../../shared/model/room-speech.ts';
import { pcm16Samples, pcm16Wav } from '../../shared/voice/wav.ts';
import { chosenAudio, inputConstraints } from '../chat/call/audio-devices.ts';
import { callMicrophone, callSounds } from '../chat/call/call-sound.ts';
import { playMeter, SPEAKER_FLOOR } from '../chat/call/levels.ts';
import { analyserMeter } from '../chat/call/speaking.ts';
import { deviceSpeech } from '../chat/composer/device-speech.ts';
import { dictating, dictationStarting, transcribing } from '../chat/composer/take-wait.ts';
import { toBase64 } from '../lib/chunk-upload.ts';
import { openMicrophone, type Microphone } from '../lib/microphone.ts';
import { PCM_RATE, Pcm16Encoder } from '../lib/pcm.ts';
import { voiceSessions } from '../lib/shell-state.ts';
import { createTurnDetector } from '../lib/turn-detect.ts';

const PRE_ROLL = PCM_RATE * 2 * 0.3;
const LIMIT = PCM_RATE * 2 * 8;
const ECHO_MS = 450;
const FRESH_MS = 4_000; // from the request, not the reply; shorter than PageThere's five seconds

/** Same local voice detector as conversation-audio, without waiting for any model downloads. */
class Turn {
  private readonly detector = createTurnDetector({ silenceMs: 650 });
  private readonly encoder: Pcm16Encoder;
  private readonly chunks: Uint8Array[] = [];
  private bytes = 0;

  constructor(rate: number) { this.encoder = new Pcm16Encoder(rate, PCM_RATE, { lowPass: true }); }

  add(samples: Float32Array): string | undefined {
    const pcm = this.encoder.push(samples).subarray(0, LIMIT - this.bytes);
    const edge = this.detector.feed(pcm16Samples(pcm));
    this.chunks.push(pcm);
    this.bytes += pcm.length;
    if (edge === 'end' || this.bytes === LIMIT) return toBase64(pcm16Wav(this.chunks, PCM_RATE));
    if (!this.detector.speaking) {
      while (this.bytes > PRE_ROLL) this.bytes -= this.chunks.shift()!.length;
    }
  }
}

/** Remote audio is only metered. If we cannot measure it we cannot rule out speaker echo. */
function speakerGuard() {
  let reads: (() => number)[] = [];
  let until = 0;
  const close = effect(() => {
    const streams = [...callSounds.value.values()];
    reads = [];
    if (!streams.length) return;
    let context: AudioContext;
    try { context = new AudioContext(); } catch { reads = [() => 1]; return; }
    void context.resume().catch(() => undefined);
    reads = streams.map(({ stream }) => {
      const meter = analyserMeter(context, stream);
      return () => context.state === 'running' && meter ? meter() : 1;
    });
    return () => { void context.close().catch(() => undefined); };
  });
  return { close, audible(now: number) {
    if (playMeter.playing(performance.now()) || reads.some((read) => read() >= SPEAKER_FLOOR)) until = now + ECHO_MS;
    return now < until || deviceSpeech.speaking(ECHO_MS);
  } };
}

type Send = (turn: { epoch: number; wav: string }) => Promise<SpeechReply>;

export function roomTurns(send: Send, stop: (reason: 'changed' | 'unavailable' | 'refused') => void) {
  const source = signal<number | undefined>(undefined);
  let expires = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let closed = false;

  const off = effect(() => {
    const epoch = source.value;
    if (!epoch || voiceSessions.value.length || dictationStarting.value || dictating.value || transcribing.value.size) return;
    // Like own-microphone.ts, but the tap never mixes audio or follows a replacement microphone.
    // openMicrophone leaves a supplied stream alone on close. Alone in the room we open the chosen input.
    const from = callMicrophone.peek();
    let mic: Microphone | undefined;
    let gone = false;
    let turn: Turn | undefined;
    const guard = speakerGuard();
    const changed = () => { if (!gone) stop('changed'); };
    const unfollow = callMicrophone.subscribe((current) => { if (current !== from) changed(); });

    void openMicrophone((samples, rate) => {
      if (gone || !mic) return;
      const now = Date.now();
      if (now >= expires || now < expires - FRESH_MS) { stop('unavailable'); return; }
      if (guard.audible(now) || busy) { turn = undefined; return; }
      turn ??= new Turn(rate);
      const wav = turn.add(samples);
      if (!wav) return;
      turn = undefined;
      busy = true;
      void send({ epoch, wav }).then((reply) => {
        if (!gone && !reply.active) stop('unavailable');
      }, () => { if (!gone) stop('unavailable'); }).finally(() => { busy = false; });
    }, { sampleRate: PCM_RATE, blockMs: 32, sinkless: true,
      ...(from ? { stream: from } : { constraints: inputConstraints(chosenAudio.peek().input) }),
    }).then((opened) => {
      if (gone) { opened.close(); return; }
      mic = opened;
      const track = mic.stream.getAudioTracks()[0];
      if (!track || track.readyState === 'ended') { changed(); return; }
      track.addEventListener('ended', changed);
    }, () => { if (!gone) stop('refused'); });
    return () => {
      gone = true;
      turn = undefined;
      unfollow();
      guard.close();
      mic?.stream.getAudioTracks()[0]?.removeEventListener('ended', changed);
      mic?.close();
    };
  });

  return {
    renew(epoch: number | undefined, sent: number) {
      if (closed) return;
      clearTimeout(timer);
      if (epoch) {
        expires = sent + FRESH_MS;
        const remaining = expires - Date.now();
        if (remaining <= 0 || remaining > FRESH_MS) { stop('unavailable'); return; }
        timer = setTimeout(() => stop('unavailable'), remaining);
      }
      source.value = epoch;
    },
    close() { closed = true; clearTimeout(timer); off(); },
  };
}
