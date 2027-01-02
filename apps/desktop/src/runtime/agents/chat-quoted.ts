// Markdown code stays prose in an agent's control text (#503).
// Owns: which chat tags, idle marks and answers to a call (call-mark.ts) a text shows as code. Never: matches an instruction or delivers a message.
//
// The code is what marked – the app's Markdown renderer – reads as a code block or code span. Its tokens inside quotes and
// list items carry no source offsets, so none are computed: the lexer gets a copy of the text in which each tag's `<` is a
// marker naming its offset, and a tag is quoted when its marker lands in such a token. Every other `<` is masked too: the
// app shows HTML as text, and an HTML block would hide the code inside it.

import { Lexer, Marked, Tokenizer, type Token, type Tokens } from 'marked';

/** The start of a rendered chat body, after trimming whitespace following its candidate opening tag. */
export interface ChatBodyStart { tag: number; body: number }

/** `at`: the offsets of the quoted tags (their `<`). `waiting`: some only because the stream may still close a code span over them. */
export interface QuotedTags { at: ReadonlySet<number>; waiting: boolean }

const MARK = /(\d+)/g;
const CLOSE = String.raw`\d+\/chat\s*>`;
/** marked's fence rule, but a closing fence may stand right before `</chat>`, and a run right before it opens none. */
const FENCE = new RegExp(String.raw`^ {0,3}(\`{3,}(?!\`)(?=[^\`\n]*(?:\n|$))|~{3,}(?!~))(?!${CLOSE})[^\n]*(?:\n|$)(?:|[\s\S]*?(?:\n|$))(?: {0,3}\1[~\`]* *(?=\n|$|${CLOSE})|$)`, 'i');
/** A chat body that begins with a fence, also as a list item or quote. */
const BODY_FENCE = /(?:(?:>|[-+*](?=[ \t])|\d{1,9}[.)](?=[ \t]))[ \t]*)*(?:```|~~~)/y;
/** An indented block of nothing but idle marks is the mark set off by an agent, not an example (04.12.2026: it counts). */
const ONLY_IDLE = /^(?:\s|\uE000\d+\uE001\/?idle\s*\/?>)+$/i;
/** The quote and list markers a line begins with. */
const CONTAINER = /^(?:[ \t]*(?:>|[-+*](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*/;
/** The text ends in a blank line: no code span reaches past it. */
const BLANK_END = /\n(?:[ \t]*>)*[ \t\r]*\n(?:[ \t]*>)*[ \t\r]*$/;

class ChatTokenizer extends Tokenizer {
  override fences(src: string): Tokens.Code | undefined {
    const found = FENCE.exec(src);
    return found ? { type: 'code', raw: found[0], text: '' } : undefined;
  }
}

/** Inline tokens by their source, kept over the readings of a growing stream: only its last blocks are read anew. */
export type InlineSeen = Map<string, Token[]>;

const walker = new Marked();

/** marked's two passes, the second one – by far the costlier – only for a block that can quote a tag in a code span. */
function lex(view: string, seen?: InlineSeen): Token[] {
  const lexer = new Lexer({ gfm: true, tokenizer: new ChatTokenizer() });
  lexer.blockTokens(view.includes('\r') ? view.replace(/\r\n?/g, '\n') : view, lexer.tokens);
  lexer.inlineQueue.forEach(({ src, tokens }, index) => {
    if (!src.includes('`') || !src.includes('\uE000')) return;
    const known = seen?.get(src);
    if (known) return void tokens.push(...known);
    lexer.inlineTokens(src, tokens);
    if (index < lexer.inlineQueue.length - 1) seen?.set(src, tokens); // the last one still grows
  });
  return lexer.tokens;
}

// Most tokens hold no tag, and matchAll copies its pattern each time: look first.
const marksIn = (raw: string): number[] => (raw.includes('\uE000') ? [...raw.matchAll(MARK)].map((match) => Number(match[1])) : []);

/** The lexer's copy of `text`; `gaps` (in order) replace what stands between a tag and its body. */
function viewOf(text: string, gaps: ReadonlyArray<{ from: number; to: number; with: string }>): string {
  const marked = (from: number, to: number) => text.slice(from, to).replace(/[<]/g, (char, at: number) => {
    if (char !== '<') return '\uE002';
    return /^<\/?(?:chat|idle|accept|reject)\b/i.test(text.slice(from + at, from + at + 9)) ? `${from + at}` : '';
  });
  let view = '';
  let at = 0;
  for (const gap of gaps) {
    view += marked(at, gap.from) + gap.with;
    at = gap.to;
  }
  return view + marked(at, text.length);
}

/** The block more text can still extend: the last one, inside the last list item or quote. */
function lastBlock(tokens: readonly Token[]): Token | undefined {
  const last = tokens.findLast((token) => token.type !== 'space');
  if (last?.type === 'list') return lastBlock((last as Tokens.List).items.at(-1)?.tokens ?? []);
  if (last?.type === 'blockquote') return lastBlock((last as Tokens.Blockquote).tokens);
  return last;
}

/** Adds the tags after a backtick run without a partner in the block `view` ends in: its partner may still arrive. */
function holdOpen(view: string, tokens: readonly Token[], found: Set<number>): void {
  if (BLANK_END.test(view)) return;
  const block = lastBlock(tokens);
  if (!block || (block.type === 'heading' && block.raw.endsWith('\n'))) return;
  let open = false;
  const read = (inline: readonly Token[]) => {
    for (const token of inline) {
      const inner = (token as Tokens.Generic).tokens;
      if (open) marksIn(token.raw).forEach((at) => found.add(at));
      else if (inner) read(inner);
      else if (token.type === 'text' && token.raw.includes('`')) {
        open = true;
        marksIn(token.raw.slice(token.raw.indexOf('`'))).forEach((at) => found.add(at));
      }
    }
  };
  if (block.type === 'table') {
    const table = block as Tokens.Table;
    for (const cell of table.rows.at(-1) ?? table.header) {
      open = false;
      read(cell.tokens);
    }
  } else read((block as Tokens.Generic).tokens ?? []);
}

function read(view: string, streaming: boolean, seen?: InlineSeen): QuotedTags {
  const tokens = lex(view, seen);
  const at = new Set<number>();
  walker.walkTokens(tokens, (token) => {
    if (token.type !== 'code' && token.type !== 'codespan') return;
    if (token.type === 'code' && token.codeBlockStyle === 'indented' && ONLY_IDLE.test(token.raw)) return;
    marksIn(token.raw).forEach((mark) => at.add(mark));
  });
  if (!streaming) return { at, waiting: false };
  const held = new Set<number>();
  holdOpen(view, tokens, held);
  // An unfinished last line may yet turn out to continue the paragraph above it ("#" becoming "#1"), unless it already does.
  const block = lastBlock(tokens);
  if (!view.endsWith('\n') && view.includes('`') && !(block?.type === 'paragraph' && block.raw.includes('\n'))) {
    const before = view.slice(0, view.lastIndexOf('\n') + 1);
    holdOpen(before, lex(before, seen), held);
  }
  let waiting = false;
  for (const mark of held) {
    if (at.has(mark)) continue;
    at.add(mark);
    waiting = true;
  }
  return { at, waiting };
}

/**
 * Which chat tags and idle marks of `text` stand in code. A chat body is rendered on its own, so a fence at its start opens
 * there, though the opening tag stands before it on the line. `streaming`: more text may follow.
 */
export function quotedTags(text: string, options: { streaming?: boolean; bodies?: readonly ChatBodyStart[]; seen?: InlineSeen } = {}): QuotedTags {
  if (!/<\/?(?:chat|idle|accept|reject)\b/i.test(text)) return { at: new Set(), waiting: false }; // nothing to quote
  const streaming = options.streaming === true;
  const gaps: Array<{ from: number; to: number; with: string }> = [];
  let found = read(viewOf(text, gaps), streaming, options.seen);
  for (const { tag, body } of options.bodies ?? []) {
    BODY_FENCE.lastIndex = body;
    if (!BODY_FENCE.test(text) || found.at.has(tag)) continue;
    const from = text.lastIndexOf('>', body - 1) + 1;
    const prefix = CONTAINER.exec(text.slice(text.lastIndexOf('\n', tag) + 1, tag))![0].replace(/[^>\s]/g, ' ');
    // A body on its own line inside a quote already starts there.
    if (/\S/.test(prefix) && text.slice(from, body).includes('\n')) continue;
    gaps.push({ from, to: body, with: `\n${prefix}` });
    found = read(viewOf(text, gaps), streaming, options.seen);
  }
  return found;
}
