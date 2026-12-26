// Owns: hearing "Hey Autark" in 16 kHz sound, on this PC (main/float-hey.ts) – the phone's ear ported line by line: every
// 20 ms 40 numbers of how the sound is spread over the pitches, set against how loud it was just before, then the same small
// net (apps/android …/res/raw/hey_autark.bin, made by apps/android/hotword/train.py) that looks back about 1.7 s and says how
// likely the words just ended. Keep it in step with apps/android …/phoneuse/WordEar.java and hotword/front.py: the net was
// trained on exactly these numbers. Pure; the one net file is the caller's. Never: keeps sound or sends anything.
// The ear alone takes some talk and music for the words (hotword/README.md): what it hears is checked on the PC's own
// transcript (wake-words.ts) before anything happens.

export const HOP = 320;
export const WINDOW = 512;
export const MELS = 40;
const RATE = 16_000;
const BINS = WINDOW / 2 + 1;

const HANN = new Float32Array(WINDOW);
const COS = new Float32Array(WINDOW / 2);
const SIN = new Float32Array(WINDOW / 2);
const FILTERS: Float32Array[] = [];
const FROM = new Int32Array(MELS), TO = new Int32Array(MELS); // the bins a filter lets through
const REVERSED = new Int32Array(WINDOW); // 9 bits for 512

const mel = (hertz: number): number => 2595 * Math.log10(1 + hertz / 700);

for (let i = 0; i < WINDOW; i++) {
  HANN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW);
  let reversed = 0;
  for (let bit = 0; bit < 9; bit++) reversed |= ((i >> bit) & 1) << (8 - bit);
  REVERSED[i] = reversed;
}
for (let i = 0; i < WINDOW / 2; i++) {
  COS[i] = Math.cos(2 * Math.PI * i / WINDOW);
  SIN[i] = -Math.sin(2 * Math.PI * i / WINDOW);
}
{
  const low = mel(80), high = mel(7600);
  const hertz = Array.from({ length: MELS + 2 }, (_, i) => 700 * (10 ** ((low + (high - low) * i / (MELS + 1)) / 2595) - 1));
  for (let m = 0; m < MELS; m++) {
    const filter = new Float32Array(BINS);
    for (let b = 0; b < BINS; b++) {
      const f = b * RATE / WINDOW;
      filter[b] = Math.max(0, Math.min((f - hertz[m]!) / (hertz[m + 1]! - hertz[m]!), (hertz[m + 2]! - f) / (hertz[m + 2]! - hertz[m + 1]!)));
      if (filter[b]! > 0) {
        if (TO[m] === 0) FROM[m] = b;
        TO[m] = b + 1;
      }
    }
    FILTERS.push(filter);
  }
}

/** Reads hey_autark.bin from its start to its end, little-endian. */
class NetFile {
  private at = 0;
  private readonly view: DataView;

  constructor(bytes: Uint8Array) { this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }

  byte(): number { return this.view.getUint8(this.at++); }
  int(): number { const value = this.view.getInt32(this.at, true); this.at += 4; return value; }
  float(): number { const value = this.view.getFloat32(this.at, true); this.at += 4; return value; }

  tensor(): Float32Array {
    const scale = this.float();
    const out = new Float32Array(this.int());
    for (let i = 0; i < out.length; i++, this.at += 2) out[i] = this.view.getInt16(this.at, true) * scale;
    return out;
  }
}

/** One layer that looks back: `size` rows of its input, `step` rows apart; each channel alone (`own`) or all of them. */
class Layer {
  readonly out: Float32Array;
  readonly past: Float32Array[];
  private readonly weights: Float32Array;
  private readonly bias: Float32Array;
  private readonly width: number;
  private readonly size: number;
  private readonly step: number;
  private readonly own: boolean;
  private at = 0;

  constructor(file: NetFile, width: number, size: number, step: number, own: boolean) {
    this.weights = file.tensor();
    this.bias = file.tensor();
    this.out = new Float32Array(this.bias.length);
    this.width = width;
    this.size = size;
    this.step = step;
    this.own = own;
    this.past = Array.from({ length: (size - 1) * step + 1 }, () => new Float32Array(width));
    if (this.weights.length !== this.out.length * size * (own ? 1 : width)) throw new Error('hey_autark.bin does not fit');
  }

  next(row: Float32Array): Float32Array {
    const { out, past, weights, size, width } = this;
    past[this.at]!.set(row.subarray(0, width));
    out.set(this.bias);
    for (let k = 0; k < size; k++) { // weight 0 belongs to the oldest row
      const then = past[(this.at + past.length - (size - 1 - k) * this.step) % past.length]!;
      if (this.own) {
        for (let c = 0; c < out.length; c++) out[c] = out[c]! + weights[c * size + k]! * then[c]!;
      } else {
        for (let c = 0; c < out.length; c++) {
          let sum = 0;
          for (let i = 0, w = c * width * size + k; i < width; i++, w += size) sum += weights[w]! * then[i]!;
          out[c] = out[c]! + sum;
        }
      }
    }
    this.at = (this.at + 1) % past.length;
    return out;
  }
}

const relu = (x: Float32Array): Float32Array => { for (let i = 0; i < x.length; i++) if (x[i]! < 0) x[i] = 0; return x; };
const halfEven = (x: number): number => { const f = Math.floor(x), d = x - f; return d > 0.5 || (d === 0.5 && f % 2 !== 0) ? f + 1 : f; }; // Java's rint

export class WordEar {
  private readonly limit: number;
  private readonly first: Layer;
  private readonly last: Layer;
  private readonly depth: Layer[] = [];
  private readonly point: Layer[] = [];
  /** So many of the latest rows decide what next() answers. */
  private readonly reach: number;
  private readonly window = new Float32Array(WINDOW);
  private filled = 0;
  private readonly re = new Float32Array(WINDOW);
  private readonly im = new Float32Array(WINDOW);
  private readonly level = new Float32Array(MELS);
  private readonly row = new Float32Array(MELS);
  private started = false;
  private readonly lately = [0, 0, 0];
  private rows = 0;

  /** `net`: hey_autark.bin. `limit`: from how likely on the words count (0 to 1); 0: the file's own. */
  constructor(net: Uint8Array, limit = 0) {
    const file = new NetFile(net);
    if ([file.byte(), file.byte(), file.byte(), file.byte()].join() !== '72,65,48,49') throw new Error('not hey_autark.bin'); // "HA01"
    const own = file.float();
    this.limit = limit > 0 ? limit : own;
    const channels = file.int();
    const steps = Array.from({ length: file.int() }, () => 0).map(() => file.int());
    this.first = new Layer(file, MELS, 3, 1, false);
    for (const step of steps) {
      this.depth.push(new Layer(file, channels, 5, step, true));
      this.point.push(new Layer(file, channels, 1, 1, false));
    }
    this.last = new Layer(file, channels, 1, 1, false);
    this.reach = this.depth.reduce((back, layer) => back + layer.past.length - 1, this.first.past.length + this.lately.length - 1);
  }

  /** The next samples (PCM16, 16 kHz mono); true when the words just ended in them. */
  heard(block: Int16Array): boolean {
    let sure = 0;
    for (let i = 0; i < block.length; i++) {
      const numbers = this.add(block[i]!);
      if (numbers) sure = Math.max(sure, this.next(numbers));
    }
    return sure >= this.limit;
  }

  /** The next sample; every 20 ms the numbers of the last 32 ms (the same array each time), else null. */
  add(sample: number): Float32Array | null {
    this.window[this.filled++] = sample / 32768;
    if (this.filled < WINDOW) return null;
    this.numbers();
    this.window.copyWithin(0, HOP);
    this.filled = WINDOW - HOP;
    return this.row;
  }

  /** As if just made: what was heard before is forgotten. */
  clear(): void {
    this.filled = this.rows = 0;
    this.started = false;
    this.lately.fill(0);
    for (const layer of [this.first, this.last, ...this.depth, ...this.point]) for (const then of layer.past) then.fill(0);
  }

  // How likely the words just ended: the mean of the last three rows. The first row counts as if it had been so for a while:
  // a net that remembers nothing at all is deaf for its first 1.7 s.
  private next(numbers: Float32Array): number {
    if (this.rows === 0) for (let i = 0; i < this.reach; i++) this.likely(numbers);
    this.lately[this.rows++ % this.lately.length] = this.likely(numbers);
    return (this.lately[0]! + this.lately[1]! + this.lately[2]!) / 3;
  }

  private likely(numbers: Float32Array): number {
    const x = relu(this.first.next(numbers)).slice();
    for (let i = 0; i < this.depth.length; i++) {
      const add = relu(this.point[i]!.next(relu(this.depth[i]!.next(x))));
      for (let c = 0; c < x.length; c++) x[c] = x[c]! + add[c]!;
    }
    return 1 / (1 + Math.exp(-this.last.next(x)[0]!));
  }

  // The window as it stands, as the net wants it (front.py's bytes over 64), into `row`.
  private numbers(): void {
    const { re, im, window, level, row } = this;
    for (let i = 0; i < WINDOW; i++) {
      re[REVERSED[i]!] = window[i]! * HANN[i]!;
      im[REVERSED[i]!] = 0;
    }
    for (let size = 2; size <= WINDOW; size *= 2) {
      const half = size / 2, turn = WINDOW / size;
      for (let from = 0; from < WINDOW; from += size) {
        for (let k = 0; k < half; k++) {
          const a = from + k, b = a + half;
          const c = COS[k * turn]!, s = SIN[k * turn]!;
          const r = re[b]! * c - im[b]! * s, j = re[b]! * s + im[b]! * c;
          re[b] = re[a]! - r;
          im[b] = im[a]! - j;
          re[a] = re[a]! + r;
          im[a] = im[a]! + j;
        }
      }
    }
    const scale = 1 / ((WINDOW / 2) * (WINDOW / 2));
    for (let m = 0; m < MELS; m++) {
      let band = 0;
      for (let b = FROM[m]!; b < TO[m]!; b++) band += FILTERS[m]![b]! * (re[b]! * re[b]! + im[b]! * im[b]!) * scale;
      level[m] = this.started ? level[m]! + 0.04 * (band - level[m]!) : band;
      const out = Math.sqrt(band / (1e-10 + level[m]!) ** 0.98 + 2) - Math.SQRT2;
      row[m] = Math.min(255, halfEven(out * 48)) / 64;
    }
    this.started = true;
  }
}
