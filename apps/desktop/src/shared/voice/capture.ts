// Einfach-Runde 29.11.2026: one recording path (lib/microphone.ts → shared/voice/wav.ts), WAV only, silence checked once.
// The one way this app opens a microphone and takes audio blocks from it: the MediaStream and, when asked, raw sample
// blocks from an AudioWorklet (the app CSP allows its module as 'self') or – where that cannot load, as on the floating
// button's page whose CSP allows no module – a ScriptProcessorNode. A caller may ask for a sample rate (16 kHz for speech: the
// browser resamples with proper filtering); a device that refuses it gets its own rate (the caller resamples). The node
// outputs silence (muted gain), so nothing is played back. Blocks are pushed by the audio clock – no timer. Given a stream
// that is already open it only listens to it and leaves its tracks to their owner. The graph (context, worklet module) is
// readied while the device opens, so speech from the moment it opens is not lost (B-058 F2).
// Three callers only: the app's ui/lib/microphone.ts (arms main's media gate, names the worklet), a meeting guest's browser page
// (ui/meeting/guest-browser.ts, only the stream) and the floating button's page
// (main/float-bar-page.ts), which has no imports and so carries this function's source (Function.toString) – therefore
// openCapture and microphoneConstraints use NOTHING outside themselves (no module constants, no imports, no platform
// global but `globalThis` – the device list comes in as `mediaDevices`), and must stay so.
// Owns: the audio graph, getUserMedia through the given device list, and their teardown. Never: encodes, sends or keeps
// audio, keeps the microphone open after close(), or knows the page it runs in.

/** The part of a MediaStream this file touches (the DOM's, which this layer's typings do not have). */
export interface CaptureStream { getTracks(): Array<{ stop(): void }> }

/** Every audio block with the sample rate it has (default ≈ 85 ms at 48 kHz). */
export type CaptureListener = (samples: Float32Array, sampleRate: number) => void;

export interface CaptureOptions {
  /** The browser's `navigator.mediaDevices` (needed unless `stream` is given). */
  mediaDevices?: { getUserMedia(constraints: any): Promise<CaptureStream> }; // any: the DOM's own constraint types must fit
  /** Arms the host's media gate first (the desktop app: main's armMedia); a rejection is ignored. */
  arm?: () => Promise<unknown> | undefined;
  /** The audio constraints (microphoneConstraints, a chosen device…). */
  constraints?: Record<string, unknown>;
  /** The rate the blocks should have (the device's when it cannot be had). */
  sampleRate?: number;
  /** Block length in milliseconds (default: 4096 frames). */
  blockMs?: number;
  /** An open stream to listen to instead of opening the microphone; close() leaves its tracks running. */
  stream?: CaptureStream;
  /** The caller watches that blocks come (ui/lib/live-microphone.ts): opened without waiting for the graph to run, as a
   *  context that never answers would hold it on "starting". Others wait, so a graph that cannot run is an error to them. */
  watched?: boolean;
  /** The graph runs without a loudspeaker behind it: one that restarts or changes (a phone's call route) cannot make it stand still. */
  sinkless?: boolean;
  /** Where the blocks go; without it only the stream is opened. */
  onSamples?: CaptureListener;
  /** The AudioWorklet module and processor name to tap with; absent or failing: the ScriptProcessorNode. */
  worklet?: { module: string; name: string };
}

export interface Capture {
  readonly stream: CaptureStream;
  close(): void;
}

/** The constraints a microphone is opened with: the voice-call set, or (plain) none of the processing. On Android the processing
 *  makes the WebView record as a call (VOICE_COMMUNICATION: the phone switches to call mode and dims other apps); dictation only
 *  needs the voice. 'echo': only the echo canceller stays off, which takes out what the device itself plays. `extra` (a chosen
 *  device) comes along. Self-contained. */
export function microphoneConstraints(plain?: boolean | 'echo', extra?: Record<string, unknown>): Record<string, unknown> {
  const on = !plain || plain === 'echo';
  return { ...extra, echoCancellation: !plain, noiseSuppression: on, autoGainControl: on };
}

/** Opens the microphone (armed first where there is a gate); see the header. Self-contained. */
export async function openCapture(options: CaptureOptions = {}): Promise<Capture> {
  const BLOCK = 4096;
  const onSamples = options.onSamples;
  const scope = globalThis as unknown as {
    AudioContext: new (init?: { sampleRate?: number; sinkId?: { type: 'none' } }) => AudioContextLike;
    AudioWorkletNode?: new (context: AudioContextLike, name: string, init: unknown) => { port: { onmessage: ((event: { data: unknown }) => void) | null; close(): void } } & AudioNodeLike;
  };
  interface AudioNodeLike { connect(to: unknown): unknown; disconnect(): void }
  interface AudioContextLike {
    readonly sampleRate: number;
    readonly destination: unknown;
    readonly audioWorklet?: { addModule(url: string): Promise<void> };
    createMediaStreamSource(stream: CaptureStream): AudioNodeLike;
    createGain(): AudioNodeLike & { gain: { value: number } };
    createScriptProcessor(size: number, inputs: number, outputs: number): AudioNodeLike & { onaudioprocess: ((event: { inputBuffer: { getChannelData(channel: number): Float32Array } }) => void) | null };
    resume(): Promise<void>;
    close(): Promise<void>;
  }
  interface Tap { node: AudioNodeLike; stop(): void }
  interface Graph { context: AudioContextLike; tap: Tap; dispose(): void }

  const log = (globalThis as unknown as { console?: { warn(...args: unknown[]): void; error(...args: unknown[]): void } }).console;
  const stopTracks = (stream: CaptureStream): void => { for (const track of stream.getTracks()) track.stop(); };

  /** The AudioWorklet tap; null where the module cannot load (no worklet support, not served, not allowed). */
  const workletTap = async (context: AudioContextLike, frames: number, deliver: (samples: Float32Array) => void): Promise<Tap | null> => {
    const worklet = options.worklet;
    if (!worklet || !context.audioWorklet || typeof scope.AudioWorkletNode === 'undefined') return null;
    try {
      await context.audioWorklet.addModule(worklet.module);
      const node = new scope.AudioWorkletNode(context, worklet.name, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { blockFrames: frames } });
      node.port.onmessage = (event) => { if (event.data instanceof Float32Array) deliver(event.data); };
      return { node, stop: () => { node.port.onmessage = null; node.port.close(); } };
    } catch (error) {
      log?.warn('[workforce] audio worklet unavailable, using the script processor', error);
      return null;
    }
  };

  /** The ScriptProcessorNode tap at about `frames` per block: its size must be a power of two (256…16384); never under 1024,
   *  so a busy page thread still keeps up. 31.12.2026: it always made 4096 – 256 ms at 16 kHz, which cost Moonwalk's ear
   *  half its wait for a late last word. Without blockMs it stays 4096. */
  const processorTap = (context: AudioContextLike, frames: number, deliver: (samples: Float32Array) => void): Tap => {
    const size = Math.min(16384, Math.max(1024, 2 ** Math.round(Math.log2(frames))));
    const processor = context.createScriptProcessor(size, 1, 1);
    processor.onaudioprocess = (event) => deliver(event.inputBuffer.getChannelData(0));
    return { node: processor, stop: () => { processor.onaudioprocess = null; } };
  };

  /** A context at `sampleRate` when the browser allows it (else the device rate) with its tap; the stream is connected later. */
  const readyGraph = async (listener: CaptureListener, sampleRate?: number): Promise<Graph> => {
    let context: AudioContextLike | null = null;
    const sink = options.sinkless ? { sinkId: { type: 'none' as const } } : {};
    if (sampleRate) {
      try { context = new scope.AudioContext({ sampleRate, ...sink }); } catch { /* this device or browser cannot: its own rate */ }
    }
    const running = context ?? new scope.AudioContext(sink);
    try {
      const rate = running.sampleRate;
      const frames = options.blockMs ? Math.max(128, Math.round(rate * options.blockMs / 1000)) : BLOCK;
      const deliver = (samples: Float32Array) => {
        try { listener(samples, rate); } catch (error) { log?.error('[workforce] audio block failed', error); }
      };
      const tap = await workletTap(running, frames, deliver) ?? processorTap(running, frames, deliver);
      return { context: running, tap, dispose: () => { tap.stop(); void running.close().catch(() => undefined); } };
    } catch (error) {
      void running.close().catch(() => undefined);
      throw error;
    }
  };

  const early = onSamples ? readyGraph(onSamples, options.sampleRate) : null;
  early?.catch(() => undefined); // awaited below
  const given = options.stream;
  let stream: CaptureStream;
  try {
    if (given) stream = given;
    else {
      await options.arm?.()?.catch(() => undefined);
      if (!options.mediaDevices) throw new Error('This browser cannot record audio.');
      stream = await options.mediaDevices.getUserMedia({ audio: options.constraints ?? true, video: false });
    }
  } catch (error) {
    void early?.then((graph) => graph.dispose(), () => undefined);
    throw error;
  }
  const release = () => { if (!given) stopTracks(stream); };
  if (!onSamples || !early) return { stream, close: release };
  let graph: Graph | null = null;
  try {
    graph = await early;
    let source: AudioNodeLike;
    try {
      source = graph.context.createMediaStreamSource(stream);
    } catch (error) {
      if (!options.sampleRate) throw error;
      graph.dispose(); // this device or browser cannot resample: its own rate
      graph = null;
      graph = await readyGraph(onSamples);
      source = graph.context.createMediaStreamSource(stream);
    }
    const { context, tap } = graph;
    const mute = context.createGain();
    mute.gain.value = 0;
    source.connect(tap.node);
    tap.node.connect(mute);
    mute.connect(context.destination);
    const running = context.resume();
    if (options.watched) void running.catch(() => undefined);
    else await running;
    return {
      stream,
      close: () => {
        tap.stop();
        try { source.disconnect(); tap.node.disconnect(); mute.disconnect(); } catch { /* already gone */ }
        release();
        void context.close().catch(() => undefined);
      },
    };
  } catch (error) {
    release();
    graph?.dispose();
    throw error;
  }
}
