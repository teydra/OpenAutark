// The local embedding models' tokenizers, from Hugging Face's tokenizer.json. One per model family:
//  - GraniteTokenizer: IBM's Split then ByteLevel BPE, with a CLS and a separator around the text.
//  - BpeTokenizer: Gemma's byte-fallback BPE (bekko-embedding-v1-a8m, the standard model). Spaces become the Metaspace mark, the text
//    is cut before each mark, each piece is merged by the file's merge ranks; a character the vocabulary lacks becomes its UTF-8
//    bytes (<0xHH>); ids are <bos> … <eos>.
//  - WordPieceTokenizer: BERT's lower-casing, accent-stripping WordPiece (bekko-static-embedding-v1, the small model); no
//    special tokens (the static model is fed bare ids, as the bench measured it).
// local-worker.ts embeds these classes in order in the worker thread. Keep their helpers inside the classes.
// Owns: loading the vocabulary and turning text into ids. Never: runs the model or reads anything but the file it gets.

export interface BpeFile {
  model: { type: string; vocab: Record<string, number>; merges: Array<[string, string] | string>; unk_token?: string; ignore_merges?: boolean };
  added_tokens?: Array<{ id: number; content: string; lstrip?: boolean; rstrip?: boolean; single_word?: boolean }>;
}

export class BpeTokenizer {
  ids: Map<string, number>;
  ranks: Map<string, number>;
  /** The added tokens, longest first, as one pattern; those that take the blank before / after them with them. */
  found: RegExp;
  left: Set<string>;
  right: Set<string>;
  bos: number;
  eos: number;
  unk: number;

  constructor(file: BpeFile) {
    const model = file.model;
    if (model.type !== 'BPE' || !model.vocab || !Array.isArray(model.merges)) throw new Error('not a BPE tokenizer');
    this.ids = new Map(Object.entries(model.vocab));
    for (const added of file.added_tokens ?? []) if (!this.ids.has(added.content)) this.ids.set(added.content, added.id);
    this.ranks = new Map();
    for (let rank = 0; rank < model.merges.length; rank++) {
      const merge = model.merges[rank];
      const pair = typeof merge === 'string' ? merge.split(' ') : merge;
      this.ranks.set(`${pair[0]}\u0001${pair[1]}`, rank);
    }
    const added = [...(file.added_tokens ?? [])].sort((a, b) => b.content.length - a.content.length);
    const patterns = added.map((token) => {
      const literal = token.content.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return token.single_word ? '(?<![\\p{L}\\p{N}\\p{M}_])' + literal + '(?![\\p{L}\\p{N}\\p{M}_])' : literal;
    });
    this.found = new RegExp(patterns.join('|') || '(?!)', 'gu');
    this.left = new Set(added.filter((token) => token.lstrip).map((token) => token.content));
    this.right = new Set(added.filter((token) => token.rstrip).map((token) => token.content));
    this.bos = this.ids.get('<bos>') ?? 2;
    this.eos = this.ids.get('<eos>') ?? 1;
    this.unk = this.ids.get(model.unk_token ?? '<unk>') ?? 3;
  }

  /** The ids of `text` between <bos> and <eos>, at most `max` in all (a longer text is cut at the end). */
  encode(text: string, max = 512): number[] {
    const ids = this.pieces(text, max - 2);
    return [this.bos, ...ids, this.eos];
  }

  /**
   * The ids of the text's pieces, the first `limit` of them. The file's added tokens (the line breaks, <start_of_turn> …) are cut out
   * of the text first, as Hugging Face does, and each stretch between them is tokenized on its own – so a word after a line break
   * starts with the mark ("\n▁break"), like the model was trained.
   */
  pieces(text: string, limit: number): number[] {
    const out: number[] = [];
    const found = new RegExp(this.found);
    let from = 0;
    let before = '';
    for (let match = found.exec(text); out.length < limit; match = found.exec(text)) {
      let stretch = text.slice(from, match ? match.index : text.length);
      if (match && this.left.has(match[0])) stretch = stretch.replace(/\s+$/, '');
      if (this.right.has(before)) stretch = stretch.replace(/^\s+/, '');
      for (const id of this.stretch(stretch)) out.push(id);
      if (!match) break;
      out.push(this.ids.get(match[0]) as number);
      before = match[0];
      from = match.index + match[0].length;
    }
    return out.length > limit ? out.slice(0, limit) : out;
  }

  /** One stretch of text between added tokens: spaces become the mark, the mark is put in front, and each piece is merged. */
  stretch(text: string): number[] {
    const marked = text.replaceAll(' ', '▁');
    if (!marked) return [];
    const out: number[] = [];
    for (const word of (marked.startsWith('▁') ? marked : `▁${marked}`).match(/▁[^▁]*/g) ?? []) for (const id of this.merge(word)) out.push(id);
    return out;
  }

  /** One piece: its characters merged by rank, lowest rank first; unknown characters by their bytes (fused <unk> where a byte is missing). */
  merge(word: string): number[] {
    let parts: string[] = [];
    const bytes: Array<number[] | undefined> = [];
    for (const char of word) {
      if (this.ids.has(char)) { parts.push(char); bytes.push(undefined); continue; }
      const raw = Array.from(new TextEncoder().encode(char));
      const names = raw.map((value) => `<0x${value.toString(16).toUpperCase().padStart(2, '0')}>`);
      if (names.every((name) => this.ids.has(name))) { for (const name of names) { parts.push(name); bytes.push([]); } } else { parts.push('\u0000'); bytes.push([]); }
    }
    for (;;) {
      let at = -1;
      let low = Infinity;
      for (let i = 0; i + 1 < parts.length; i++) {
        if (bytes[i] || bytes[i + 1]) continue; // byte tokens and unknowns never merge
        const rank = this.ranks.get(`${parts[i]}\u0001${parts[i + 1]}`);
        if (rank !== undefined && rank < low) { low = rank; at = i; }
      }
      if (at < 0) break;
      parts = [...parts.slice(0, at), parts[at] + parts[at + 1], ...parts.slice(at + 2)];
      bytes.splice(at + 1, 1);
    }
    const out: number[] = [];
    let unknown = false;
    for (const part of parts) {
      const id = this.ids.get(part);
      if (id === undefined) { if (!unknown) out.push(this.unk); unknown = true; continue; }
      unknown = false;
      out.push(id);
    }
    return out;
  }
}

interface GraniteFile extends BpeFile {
  pre_tokenizer: { pretokenizers: [{ type: string; pattern: { Regex: string } }, { type: string; add_prefix_space: boolean; use_regex: boolean }] };
  post_processor: { single: Array<{ SpecialToken?: { id: string } }> };
}

// Pass the base class explicitly so the worker can rebuild the subclass even after bundling renames it.
export function graniteTokenizer(Base: typeof BpeTokenizer) {
  return class GraniteTokenizer extends Base {
    split: RegExp;
    alphabet: string[] = [];
    encoder = new TextEncoder();

    constructor(file: GraniteFile) {
      super(file);
      const [split, bytes] = file.pre_tokenizer.pretokenizers;
      if (split.type !== 'Split' || !split.pattern.Regex || bytes.type !== 'ByteLevel' || bytes.add_prefix_space || bytes.use_regex || !file.model.ignore_merges) {
        throw new Error('Expected the Granite Split and ByteLevel tokenizer');
      }
      this.split = new RegExp(split.pattern.Regex, 'gu');
      // ByteLevel maps printable bytes to themselves and the others, in order, to U+0100 onwards.
      let next = 256;
      for (let b = 0; b < 256; b++) {
        const printable = (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || b >= 174;
        this.alphabet.push(String.fromCharCode(printable ? b : next++));
      }
      const [start, , end] = file.post_processor.single;
      const cls = this.ids.get(start.SpecialToken?.id ?? '');
      const sep = this.ids.get(end.SpecialToken?.id ?? '');
      if (cls !== 179934 || sep !== 179938) throw new Error('Unexpected Granite CLS or SEP token');
      this.bos = cls;
      this.eos = sep;
    }

    /** No normalization or leading space. With ignore_merges a whole vocabulary hit wins before ranked merges. */
    override stretch(text: string): number[] {
      const out: number[] = [];
      for (const [piece] of text.matchAll(this.split)) {
        let word = '';
        for (const byte of this.encoder.encode(piece)) word += this.alphabet[byte];
        const id = this.ids.get(word);
        if (id !== undefined) out.push(id);
        else for (const part of this.merge(word)) out.push(part);
      }
      return out;
    }
  };
}

export interface WordPieceFile {
  model: { type: string; vocab: Record<string, number>; unk_token?: string; continuing_subword_prefix?: string; max_input_chars_per_word?: number };
}

export class WordPieceTokenizer {
  ids: Map<string, number>;
  unk: number;
  prefix: string;
  maxChars: number;

  constructor(file: WordPieceFile) {
    const model = file.model;
    if (model.type !== 'WordPiece' || !model.vocab) throw new Error('not a WordPiece tokenizer');
    this.ids = new Map(Object.entries(model.vocab));
    this.unk = this.ids.get(model.unk_token ?? '[UNK]') ?? 1;
    this.prefix = model.continuing_subword_prefix ?? '##';
    this.maxChars = model.max_input_chars_per_word ?? 100;
  }

  /** The ids of `text`, no special tokens, at most `max` (a longer text is cut at the end). */
  encode(text: string, max = 512): number[] {
    const out: number[] = [];
    for (const word of this.words(text)) {
      for (const id of this.word(word)) out.push(id);
      if (out.length >= max) return out.slice(0, max);
    }
    return out;
  }

  /** BERT's normalizer and pre-tokenizer: control characters gone, CJK spaced apart, accents stripped, lower case; split at spaces and punctuation. */
  words(text: string): string[] {
    const spaced = text.replace(/[\u0000�\p{Cc}\p{Cf}]/gu, (char) => (/\s/u.test(char) ? ' ' : '')).replace(/\s/gu, ' ')
      .replace(/[㐀-䶿一-鿿豈-﫿\u{20000}-\u{2a6df}\u{2a700}-\u{2b73f}\u{2b740}-\u{2b81f}\u{2b820}-\u{2ceaf}\u{2f800}-\u{2fa1f}]/gu, (char) => ` ${char} `);
    const plain = spaced.normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase();
    return plain.match(/[^\s\p{P}!-/:-@[-`{-~]+|[\p{P}!-/:-@[-`{-~]/gu) ?? [];
  }

  /** Longest match first; a word with a part the vocabulary lacks is one [UNK]. */
  word(word: string): number[] {
    const chars = Array.from(word);
    if (chars.length > this.maxChars) return [this.unk];
    const out: number[] = [];
    let start = 0;
    while (start < chars.length) {
      let end = chars.length;
      let found: number | undefined;
      while (start < end) {
        const piece = (start > 0 ? this.prefix : '') + chars.slice(start, end).join('');
        found = this.ids.get(piece);
        if (found !== undefined) break;
        end--;
      }
      if (found === undefined) return [this.unk];
      out.push(found);
      start = end;
    }
    return out;
  }
}
