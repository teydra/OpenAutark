// Markdown code stays prose in an agent's control text (#503).
// Owns: quoted code offsets for chat and idle parsing. Never: matches an instruction or delivers a message.

/** Quoted code offsets in the original text, including delimiters: [start, end). */
export type CodeRange = readonly [start: number, end: number];

/** The start of a rendered chat body, after trimming whitespace following its candidate opening tag. */
export interface ChatBodyStart { tag: number; body: number }

const FENCE_CHARS = /^ {0,3}(`{3,}|~{3,})/;
const QUOTE = /^(?: {0,3}>[ \t]?)+/;
const CLOSE_STICKY = /<\/chat\s*>/iy;

function tagAt(text: string, at: number): boolean {
  CLOSE_STICKY.lastIndex = at;
  return CLOSE_STICKY.test(text);
}

function quotePrefix(line: string): { width: number; depth: number } {
  const prefix = QUOTE.exec(line)?.[0] ?? '';
  return { width: prefix.length, depth: prefix.replace(/[^>]/g, '').length };
}

function fenceAt(text: string, at: number, end: number) {
  const line = text.slice(at, end);
  const marker = FENCE_CHARS.exec(line);
  if (!marker) return;
  const ticks = marker[1]!;
  const after = at + marker[0].length;
  const tail = text.slice(after, end);
  const tagged = tagAt(text, after);
  const char = ticks[0]!;
  return {
    char, length: ticks.length, after, tagged,
    opens: !tagged && !(char === '`' && tail.includes('`')),
    closes: /^[ \t\r]*$/.test(tail),
  };
}

/**
 * Inline code can span the physical lines of a paragraph. A run of K backticks closes only on a run of exactly K.
 * At a streaming boundary its partner might not have arrived yet, or the last run might still grow.
 */
function inlineSpans(text: string, from: number, to: number, pending: boolean): CodeRange[] {
  const runs = [...text.slice(from, to).matchAll(/`+/g)];
  const next = new Map<number, number>();
  const partner: Array<number | undefined> = [];
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i]!;
    partner[i] = next.get(run[0].length);
    if (!pending || from + run.index + run[0].length < to) next.set(run[0].length, i);
  }
  const found: CodeRange[] = [];
  for (let i = 0; i < runs.length; i++) {
    const start = from + runs[i]!.index;
    const close = partner[i];
    if (close !== undefined) {
      const match = runs[close]!;
      found.push([start, from + match.index + match[0].length]);
      i = close;
    } else if (pending) {
      found.push([start, to]);
      break;
    }
  }
  return found;
}

/**
 * One scanner for chat tags and idle marks. Fences can start at a physical line (including in a blockquote)
 * or at the start of a chat body, which is trimmed before Markdown is rendered. The closing fence must match
 * the delimiter, be at least as long, and end its line. It can also end immediately before a real chat closing
 * tag. A fence without a closer consumes the rest of its container. An incomplete stream paragraph is held
 * from its first unresolved backtick run, not just from the last physical line.
 */
export function codeRanges(text: string, options: { streaming?: boolean; bodies?: readonly ChatBodyStart[] } = {}): CodeRange[] {
  const ranges: CodeRange[] = [];
  const bodies = options.bodies ?? [];
  const streaming = options.streaming === true;
  let fence: { char: string; length: number; start: number; depth: number } | undefined;
  let plain = 0; // start of this paragraph outside of fences
  let bodyIndex = 0;
  const flush = (end: number, pending = false) => {
    if (end > plain) ranges.push(...inlineSpans(text, plain, end, pending));
  };
  const blank = (line: string) => /^[ \t\r]*$/.test(line);

  // Only for a body-start fence preceded by backticks. A first-pass inline span may already quote its opener.
  const paragraphEnd = (from: number): { end: number; pending: boolean } => {
    for (let pos = from; pos < text.length;) {
      const newline = text.indexOf('\n', pos);
      const end = newline < 0 ? text.length : newline;
      const at = pos + quotePrefix(text.slice(pos, end)).width;
      if (blank(text.slice(at, end)) || fenceAt(text, at, end)?.opens) {
        return { end: pos, pending: streaming && newline < 0 };
      }
      if (newline < 0) break;
      pos = end + 1;
    }
    return { end: text.length, pending: streaming };
  };

  for (let line = 0; line < text.length;) {
    const newline = text.indexOf('\n', line);
    const end = newline < 0 ? text.length : newline;
    const next = newline < 0 ? end : end + 1;
    const provisional = streaming && newline < 0;
    const { width, depth } = quotePrefix(text.slice(line, end));
    const at = line + width;
    const physical = fenceAt(text, at, end);
    let inlineAt = at;

    // Fenced code in a blockquote is never lazy continuation: leaving the quote ends it.
    if (fence && depth < fence.depth) {
      ranges.push([fence.start, line]);
      fence = undefined;
      plain = line;
    }
    if (fence) {
      if (physical && depth === fence.depth && physical.char === fence.char && physical.length >= fence.length &&
          (physical.closes || physical.tagged)) {
        const stop = physical.tagged ? physical.after : end;
        ranges.push([fence.start, stop]);
        fence = undefined;
        plain = inlineAt = physical.tagged ? stop : next;
      } else {
        plain = next;
        line = next;
        continue;
      }
    } else if (physical?.opens) {
      flush(line, provisional);
      fence = { ...physical, start: line, depth };
      plain = next;
      line = next;
      continue;
    } else if (!provisional && blank(text.slice(at, end))) {
      flush(line);
      plain = next;
      line = next;
      continue;
    }

    while (bodyIndex < bodies.length && bodies[bodyIndex]!.body <= end) {
      const { tag, body } = bodies[bodyIndex++]!;
      if (body < inlineAt || (tag < plain && quoted(ranges, tag))) continue;
      const prefix = quotePrefix(text.slice(body, end));
      const virtual = fenceAt(text, body + prefix.width, end);
      if (!virtual?.opens) continue;
      const tick = text.indexOf('`', plain);
      if (tick >= 0 && tick < tag) {
        const paragraph = paragraphEnd(next);
        if (quoted(inlineSpans(text, plain, paragraph.end, paragraph.pending), tag)) continue;
      }
      flush(tag, provisional);
      fence = { ...virtual, start: body, depth: depth + prefix.depth };
      plain = next;
      break;
    }
    line = next;
  }
  if (fence) ranges.push([fence.start, text.length]);
  else flush(text.length, streaming);
  return ranges;
}

/** Whether position `at` lies in one of `ranges` (from codeRanges). */
export const quoted = (ranges: readonly CodeRange[], at: number): boolean => ranges.some(([start, end]) => at >= start && at < end);
