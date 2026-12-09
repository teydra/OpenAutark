/** A quoted stretch of a text: `[start, end)` – inline code or a fenced code block, delimiters included. */
export type CodeRange = readonly [start: number, end: number];

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/;
const FENCE_CHARS = /^ {0,3}(`{3,}|~{3,})/;
const CLOSE_STICKY = /<\/chat\s*>/iy;

/** Whether a real closing tag begins at `at` (the one exception to "a closing fence ends its line"). */
const tagAt = (text: string, at: number): boolean => { CLOSE_STICKY.lastIndex = at; return CLOSE_STICKY.test(text); };

/**
 * Inline code spans of `text[from, to)` (one line), CommonMark: a run of K backticks closes with the next run of exactly K.
 * `pending`: the line is the last of a stream – a run that touches its end may still grow and a run without partner may find
 * one, so from the first unpaired run on the line is quoted to its end (the hold the streaming parser needs).
 */
function inlineSpans(text: string, from: number, to: number, pending: boolean): CodeRange[] {
  const runs = [...text.slice(from, to).matchAll(/`+/g)].map((match) => ({ start: from + (match.index ?? 0), end: from + (match.index ?? 0) + match[0].length }));
  const found: CodeRange[] = [];
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i]!;
    const close = runs.findIndex((run, j) => j > i && run.end - run.start === open.end - open.start && !(pending && run.end === to));
    if (close >= 0) { found.push([open.start, runs[close]!.end]); i = close; continue; }
    if (pending) { found.push([open.start, to]); break; }
  }
  return found;
}

/**
 * 09.12.2026 (Vera, #503): the ONE scanner for quoted text – the streaming parser, the final parser and the idle strip all ask
 * it. Ranges of what is code in `text`, in order, never overlapping: fenced blocks (CommonMark: an opening line of up to 3
 * spaces, then N ≥ 3 backticks or tildes and an info string – none with a backtick after backticks; it closes on the first
 * later line of the same character, at least N of them, nothing after but spaces – a shorter or other fence is content;
 * one that never closes quotes to the end of the text) and, outside fences, inline code spans per line.
 * One exception, the chat tag's own: a closing fence directly followed by `</chat>` still closes the fence (the range ends at
 * the fence) and the tag is real; the same fence chars at a line's start before `</chat>` open nothing.
 * `streaming`: `text` is a stream buffer – an inline run at its end waits for its partner (see inlineSpans).
 */
export function codeRanges(text: string, options: { streaming?: boolean } = {}): CodeRange[] {
  const ranges: CodeRange[] = [];
  let fence: { char: string; length: number; start: number } | undefined;
  for (let at = 0; at <= text.length;) {
    const newline = text.indexOf('\n', at);
    const end = newline < 0 ? text.length : newline;
    const line = text.slice(at, end);
    const lastLine = newline < 0;
    let inline = at; // where this line's inline scan begins
    const chars = FENCE_CHARS.exec(line);
    const tagged = chars ? tagAt(text, at + chars[0].length) : false;
    const info = FENCE_OPEN.exec(line)?.[2];
    if (fence) {
      const closing = FENCE_CLOSE.exec(line);
      if (closing && closing[1]![0] === fence.char && closing[1]!.length >= fence.length) {
        ranges.push([fence.start, end]); fence = undefined; inline = end;
      } else if (chars && tagged && chars[1]![0] === fence.char && chars[1]!.length >= fence.length) {
        ranges.push([fence.start, at + chars[0].length]); fence = undefined; inline = at + chars[0].length;
      } else inline = end;
    } else if (chars && !tagged && info !== undefined && !(chars[1]![0] === '`' && info.includes('`'))) {
      fence = { char: chars[1]![0]!, length: chars[1]!.length, start: at }; inline = end;
    } else if (chars && tagged) inline = at + chars[0].length; // fence chars before a real tag: neither fence nor code
    if (inline < end) ranges.push(...inlineSpans(text, inline, end, options.streaming === true && lastLine));
    if (lastLine) break;
    at = end + 1;
  }
  if (fence) ranges.push([fence.start, text.length]);
  return ranges;
}

/** Whether position `at` lies in one of `ranges` (from codeRanges). */
export const quoted = (ranges: readonly CodeRange[], at: number): boolean => ranges.some(([start, end]) => at >= start && at < end);

