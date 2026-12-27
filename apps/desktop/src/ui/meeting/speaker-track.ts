// Podcast sound (14.1.39): one person's (or the agents') sound of a recorded meeting on its way into the mix, and once more
// alone into its own file – mono Opus at 48 kHz, fine enough to edit and publish. Silence stays in, so the file runs on the
// recording's clock from the moment it began. Owns: these nodes and this recorder. Never: where the bytes go (recorder.ts).

/** Speech alone, mono: about 29 MB an hour. */
const TRACK_BITS = 64_000;

export class SpeakerTrack {
  /** The sound goes in here; it reaches the mix from here too. */
  readonly input: GainNode;
  private readonly out: MediaStreamAudioDestinationNode;
  private recorder: MediaRecorder | undefined;
  private done: Promise<void> = Promise.resolve();

  constructor(context: AudioContext, mix: AudioNode) {
    this.input = context.createGain();
    this.out = context.createMediaStreamDestination();
    this.out.channelCount = 1;
    this.input.connect(mix);
    this.input.connect(this.out);
  }

  start(type: string, slice: number, piece: (data: Blob) => void): void {
    const recorder = new MediaRecorder(this.out.stream, { mimeType: type, audioBitsPerSecond: TRACK_BITS });
    recorder.ondataavailable = ({ data }) => { if (data.size) piece(data); };
    const done = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); recorder.onerror = () => resolve(); });
    recorder.start(slice); // may throw: then there is nothing to wait for
    this.done = done;
    this.recorder = recorder;
  }

  /** Resolves once the browser handed over its last piece. */
  end(): Promise<void> {
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    this.input.disconnect();
    return this.done;
  }
}
