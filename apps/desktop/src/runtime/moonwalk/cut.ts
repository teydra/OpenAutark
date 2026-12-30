// Whether what a person said so far is a finished command: "Open Paint" is, "Open Paint and" is not. A small model of our own
// (resources/moonwalk/cut.bin, 1 MB) answers in about a millisecond, on this machine, from the words alone. The ears ask it with every
// word that falls and end a finished command after a shorter silence (main/moon-ear.ts, MoonEar.java).
// Its features, their hashes and its weights belong together: a change here needs new weights.
// Owns: the model and its answer. Never: hears, waits for the silence or starts anything.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';

const SIZE = 1 << 20;
/** So many words after a place still count for whether a command ended there. */
const AFTER = 3;
/** Of a long talk only the newest words count. */
const NEWEST = 60;
/** What silence adds (log-odds): people pause to think in the middle of a command too, so little at first. */
const PAUSES = [{ ms: 200, adds: 1 }, { ms: 400, adds: 2 }] as const;
/** These begin a correction of what was just said, never a new command. */
const NO = new Set('no nope sorry wait stop actually cancel instead rather oops nein nee halt warte stopp moment doch lieber sondern falsch'.split(' '));
// Numbers all count as one word: a hearing writes "vierhundertfünfzig" or "450".
const NUMBER = /^(?:(?:ein|zwei|zwo|drei|vier|fünf|sechs|sech|sieben|sieb|acht|neun|null|zehn|elf|zwölf|hundert|tausend|und|zig|ßig)+|two|three|four|five|six|seven|eight|nine|zero|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:two|three|four|five|six|seven|eight|nine|one)?|hundred|thousand)$/;

/** A word as the model reads it, and whether a sentence mark follows it. */
interface Word { w: string; mark: '' | '.' | ',' }
/** One byte per weight, and what one step of it is worth. */
export interface CutNet { step: number; weights: Int8Array }

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) % SIZE;
}

function wordOf(text: string): Word {
  const mark = /[.,!?;:…]+["”“'»]*$/.exec(text)?.[0];
  const low = text.toLowerCase();
  const bare = low.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$|(?<=\p{L})-(?=\p{L})/gu, '');
  const w = /^\d/.test(bare) || (NUMBER.test(bare) && bare !== 'ein' && bare !== 'und') ? '0' : bare;
  return { w, mark: !mark ? '' : /[.!?…]/.test(mark) ? '.' : ',' };
}

/** How surely (log-odds) a command that began at `from` ends before the word `end`, with `after` words heard behind it. */
function score({ step, weights }: CutNet, words: readonly Word[], from: number, end: number, after: number): number {
  let sum = 0;
  const add = (feature: string): void => { sum += weights[hash(`${after}#${feature}`)]!; };
  const at = (i: number): string => (i < from ? '<' : i >= end + after ? '>' : words[i]!.w);
  const mark = (i: number): string => (i < from || i >= end + after ? '' : words[i]!.mark);
  const n = Math.min(9, end - from);
  const [last, second, third] = [at(end - 1), at(end - 2), at(end - 3)];
  const [next, then, later] = [at(end), at(end + 1), at(end + 2)];
  const first = at(from);
  add('bias'); add(`n${n}`); add(`f${first}`); add(`f2${first} ${from + 1 < end ? at(from + 1) : '-'}`);
  add(`n&${n}|${last}`); add(`f&${first}|${last}`); add(`f&n${first}|${n}`);
  add(`m${mark(end - 1)}`); add(`m&${mark(end - 1)}|${last}`); add(`m2${mark(end - 1)}${mark(end - 2)}${mark(end - 3)}`);
  for (let d = 1; d <= 4; d += 1) {
    const x = at(end - d);
    add(`-${d}=${x}`); add(`-${d}e${x.slice(-3)}`); add(`-${d}s${x.slice(0, 4)}`);
  }
  add(`p1${second} ${last}`); add(`p2${third} ${second}`); add(`t${third} ${second} ${last}`);
  add(`pe${second.slice(-3)} ${last.slice(-3)}`); add(`pg${second} ${last.slice(-3)}`);
  for (let i = Math.max(from, end - 14); i < end - 1; i += 1) {
    const x = at(i);
    add(`in${x}`); add(`in&${x}|${last}`);
    if (after) add(`in>${x}|${next}`);
  }
  if (after) {
    add(`m>${mark(end - 1)}|${next}`);
    for (let d = 0; d < after; d += 1) {
      const x = at(end + d);
      add(`+${d}=${x}`); add(`+${d}e${x.slice(-3)}`); add(`+${d}s${x.slice(0, 4)}`); add(`+${d}m${mark(end + d)}`);
    }
    add(`x${last} ${next}`); add(`xe${last.slice(-3)} ${next}`); add(`xt${second} ${last} ${next}`); add(`n>${n}|${next}`); add(`f>${first}|${next}`);
  }
  if (after > 1) { add(`y${next} ${then}`); add(`yt${last} ${next} ${then}`); }
  if (after > 2) { add(`z${then} ${later}`); add(`zt${next} ${then} ${later}`); }
  return sum * step;
}

/** How surely (log-odds) the command that is being said ends with the last of these words; undefined without a word. */
export function sureOf(net: CutNet, said: string): number | undefined {
  const words = said.split(/\s+/).filter((one) => /[\p{L}\p{N}]/u.test(one)).slice(-NEWEST).map(wordOf);
  if (!words.length) return undefined;
  let from = 0; // the commands before it ended where the words after them show it
  for (let end = 1; end < words.length; end += 1) {
    if (!NO.has(words[end]!.w) && score(net, words, from, end, Math.min(AFTER, words.length - end)) > 0) from = end;
  }
  return score(net, words, from, words.length, 0);
}

/** The file: the step as a float, then the weights. */
export function readNet(file: string): CutNet {
  const bytes = readFileSync(file);
  if (bytes.length !== SIZE + 4) throw new Error(`${path.basename(file)} has ${bytes.length} bytes`);
  return { step: bytes.readFloatLE(0), weights: new Int8Array(bytes.buffer, bytes.byteOffset + 4, SIZE) };
}

const nets = new Map<string, CutNet | null>(); // null: it could not be read, and every command ends as without it

/** After how many ms of silence the command in these words is over; undefined: it may go on, so only a longer pause ends it. */
export function overAfter(s: Pick<RuntimeServices, 'paths' | 'log'>, said: string): number | undefined {
  const file = path.join(s.paths.resources, 'moonwalk', 'cut.bin');
  let net = nets.get(file);
  if (net === undefined) {
    try { net = readNet(file); } catch (error) {
      net = null;
      s.log.warn('moonwalk hears commands end by silence alone', { error: String(error) });
    }
    nets.set(file, net);
  }
  const sure = net ? sureOf(net, said) : undefined;
  return sure === undefined ? undefined : PAUSES.find(({ adds }) => sure + adds >= 0)?.ms;
}
