// Einfach-Runde 29.11.2026: one recording path (lib/microphone.ts → shared/voice/wav.ts), WAV only, silence checked once.
// The audio take of the `record` widget and the composer's RecordBar (recorder.ts): not a MediaRecorder (that stays for video)
// but the app's one capture – lib/microphone.ts listens to the recorder's open stream, the blocks become 16 kHz mono PCM16
// (lib/pcm.ts) and the take is one WAV written by shared/voice/wav.ts when it stops. It speaks the part of MediaRecorder a
// take uses (RecorderLike: state, start/stop, `start` / `dataavailable` / `stop`), so recordTake, the unsent-take store and
// the widgets work as before. 'start' fires once the audio graph runs (the widget says "Starting…" until then); a graph that
// cannot open ends the take empty ("Nothing was recorded."). 16 kHz mono is speech, which is what these takes are. In a call
// in the Android app the blocks come from the app's own microphone instead (take-microphone.ts); when that goes, the take ends.
// Owns: the audio blocks of one take and their WAV. Never: opens or stops the stream (recorder.ts does), uploads, or keeps
// audio after the take ended.

import { pcm16Wav } from '../../../shared/voice/wav.ts';
import type { Microphone, SampleListener } from '../../lib/microphone.ts';
import { PCM_RATE, Pcm16Encoder } from '../../lib/pcm.ts';
import type { RecorderLike } from './recorder.ts';
import { openTakeMicrophone } from './take-microphone.ts';

/** What a take starts and stops (a MediaRecorder's part). */
export interface TakeRecorder extends RecorderLike {
  start(timeslice?: number): void;
}

export class PcmRecorder implements TakeRecorder {
  state: 'inactive' | 'recording' = 'inactive';
  readonly mimeType = 'audio/wav';
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  onstop: ((event: Event) => void) | null = null;
  onstart: ((event: Event) => void) | null = null;
  private readonly stream: MediaStream;
  private readonly open: (onSamples: SampleListener, options: { stream: MediaStream; sampleRate: number }, lost: () => void, signal: AbortSignal) => Promise<Microphone>;
  private opening: AbortController | null = null;
  private mic: Microphone | null = null;
  private encoder: Pcm16Encoder | null = null;
  private readonly chunks: Uint8Array[] = [];

  constructor(stream: MediaStream, open: PcmRecorder['open'] = openTakeMicrophone) {
    this.stream = stream;
    this.open = open;
  }

  /** `timeslice` is MediaRecorder's (the WAV comes whole at stop, so it is not used). */
  start(_timeslice?: number): void {
    if (this.state === 'recording') return;
    this.state = 'recording';
    const opening = this.opening = new AbortController();
    this.open((samples, rate) => {
      if (this.state !== 'recording') return;
      this.encoder ??= new Pcm16Encoder(rate, PCM_RATE, { lowPass: true }); // at 16 kHz already: no resampling
      this.chunks.push(this.encoder.push(samples));
    }, { stream: this.stream, sampleRate: PCM_RATE }, () => this.stop(), opening.signal).then((mic) => {
      if (opening.signal.aborted) { mic.close(); return; } // stopped while the graph opened
      this.opening = null;
      this.mic = mic;
      this.onstart?.(new Event('start'));
    }, () => { if (!opening.signal.aborted) this.end(); });
  }

  stop(): void {
    if (this.state === 'recording') this.end();
  }

  private end(): void {
    this.opening?.abort();
    this.opening = null;
    this.mic?.close(); // lets the page filter finish; leaves the stream's tracks to recorder.ts
    this.state = 'inactive';
    this.mic = null;
    if (this.encoder) this.chunks.push(this.encoder.flush()); // the resampler's delayed tail
    const size = this.chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
    const data = size ? new Blob([pcm16Wav(this.chunks, PCM_RATE).buffer as ArrayBuffer], { type: this.mimeType }) : new Blob([], { type: this.mimeType });
    this.chunks.length = 0;
    this.encoder = null;
    this.ondataavailable?.({ data } as BlobEvent);
    this.onstop?.(new Event('stop'));
  }
}
