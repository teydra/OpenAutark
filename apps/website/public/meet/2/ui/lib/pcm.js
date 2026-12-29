// Pure audio helpers for the microphone paths:
//   dictation        – microphone floats at any sample rate → 16 kHz mono PCM16 little-endian with a
//                      windowed-sinc low-pass (`lowPass`), so 8–24 kHz content does not fold into the
//                      speech band (the take's WAV is written by shared/voice/wav.ts pcm16Wav);
//   conversation     – the block level (rms) the turn detector (turn-detect.ts) and barge-in start from;
//   realtime voice   – the same encoder at 24 kHz (`targetRate`) and PCM16 back to floats for playback;
//   level meter      – block levels as 0..1 bars (meterLevel) in a fixed-size history (LevelHistory).
// Owns: resampling, sample encoding and the level. Never: touches the DOM, the microphone or
// the bridge (lib/microphone.ts and the callers do), so tests run in Node.

export const PCM_RATE = 16_000;

/** Half the low-pass filter's length in output samples (taps on each side of a sample). */
const HALF_TAPS = 16;
const PHASES = 64;

/**
 * Turns microphone blocks into PCM16 LE bytes at 16 kHz – or `targetRate`. Without `lowPass`:
 * nearest-sample decimation (exact sample counts, the realtime call path); with it: a windowed-sinc
 * band-limited resampler (cutoff 0.45 × the target rate), delayed by HALF_TAPS output samples –
 * flush() gives the rest at the end.
 */
export class Pcm16Encoder {
                   step        ;
          phase = 0;
                   filter                      ;

  constructor(inputRate        , targetRate         = PCM_RATE, options                        = {}) {
    this.step = Math.max(1, inputRate / targetRate);
    this.filter = options.lowPass && this.step > 1 ? new SincResampler(this.step) : null;
  }

  /** Encodes one block; the fractional position carries over to the next block. */
  push(input              )             {
    if (this.filter) return encode16(this.filter.push(input));
    const picked           = [];
    for (; this.phase < input.length; this.phase += this.step) picked.push(input[Math.floor(this.phase)] || 0);
    this.phase -= input.length;
    return encode16(picked);
  }

  /** The filter's delayed tail (zero padding); empty without `lowPass`. */
  flush()             {
    return this.filter ? encode16(this.filter.flush()) : new Uint8Array(0);
  }
}

function encode16(samples                   )             {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let index = 0; index < samples.length; index++) view.setInt16(index * 2, Math.round(Math.max(-1, Math.min(1, samples[index] || 0)) * 32767), true);
  return out;
}

/** Band-limited resampling by `step` (input samples per output sample), Blackman-windowed sinc, table of PHASES fractional phases. */
export class SincResampler {
                   step        ;
                   width        ; // input samples on each side of an output position
                   table                ;
          history = new Float32Array(0);
          position        ; // the next output position, in input samples relative to history[0]

  constructor(step        ) {
    this.step = step;
    this.width = Math.ceil(HALF_TAPS * step);
    const cutoff = 0.45 / step; // cycles per input sample
    this.table = Array.from({ length: PHASES }, (_, phase) => {
      const fraction = phase / PHASES;
      const taps = new Float32Array(2 * this.width + 1);
      let sum = 0;
      for (let k = -this.width; k <= this.width; k++) {
        const x = k - fraction;
        const sinc = x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
        const w = (x + this.width + 1) / (2 * this.width + 2); // 0..1 across the window
        const blackman = 0.42 - 0.5 * Math.cos(2 * Math.PI * w) + 0.08 * Math.cos(4 * Math.PI * w);
        taps[k + this.width] = sinc * blackman;
        sum += taps[k + this.width];
      }
      for (let i = 0; i < taps.length; i++) taps[i] /= sum; // unity gain at DC
      return taps;
    });
    this.position = this.width; // the first output sample is centred on input 0 (zeros before it)
    this.history = new Float32Array(this.width); // the zeros before input 0
  }

  flush()           {
    return this.push(new Float32Array(Math.ceil(HALF_TAPS * this.step) + 1));
  }

  push(input              )           {
    const data = new Float32Array(this.history.length + input.length);
    data.set(this.history);
    data.set(input, this.history.length);
    const out           = [];
    while (this.position + this.width + 1 < data.length) {
      let base = Math.floor(this.position);
      let phase = Math.round((this.position - base) * PHASES);
      if (phase === PHASES) { base += 1; phase = 0; }
      const taps = this.table[phase];
      let sum = 0;
      for (let k = 0; k < taps.length; k++) sum += data[base - this.width + k] * taps[k];
      out.push(sum);
      this.position += this.step;
    }
    const keep = Math.max(0, Math.floor(this.position) - this.width); // samples no output position needs any more
    this.history = data.slice(keep);
    this.position -= keep;
    return out;
  }
}

/** A block's RMS as a 0..1 bar height on a dB scale (−60 dB → 0, −10 dB and louder → 1). */
export function meterLevel(level        )         {
  if (!(level > 0)) return 0;
  const db = 20 * Math.log10(level);
  return Math.max(0, Math.min(1, (db + 60) / 50));
}

/** The last `size` bar levels (oldest first) for the scrolling level meter; `version` moves on every push. */
export class LevelHistory {
           size        ;
                   values              ;
          next = 0;
  version = 0;

  constructor(size = 48) {
    this.size = size;
    this.values = new Float32Array(size);
  }

  push(level        )       {
    this.values[this.next] = Math.max(0, Math.min(1, level));
    this.next = (this.next + 1) % this.size;
    this.version += 1;
  }

  clear()       {
    this.values.fill(0);
    this.next = 0;
    this.version += 1;
  }

  /** Oldest first. */
  list()           {
    return Array.from({ length: this.size }, (_, index) => this.values[(this.next + index) % this.size]);
  }
}

/** Root mean square of one block (0..1 for normal microphone input). */
export function rms(samples              )         {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}
