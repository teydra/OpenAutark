// The plain words of a mail (24.12.2026): lines a mail program broke for its own width are joined again ("format=flowed"), quoted
// lines are told apart from the answer, and web and mail addresses become links.
// Owns: that. Never: draws, or makes a link of anything but http, https, mailto.

/** Lines broken only for the width, joined again. `dropSpace`: the space at the break belongs to the packing (delsp=yes). */
export function unflow(text: string, dropSpace: boolean): string {
  const out: string[] = [];
  let open = false;
  let depth = 0;
  for (const line of text.split('\n')) {
    let quote = 0;
    while (line[quote] === '>') quote++;
    const words = line.slice(line[quote] === ' ' ? quote + 1 : quote);
    const soft = words.endsWith(' ') && words !== '-- '; // "-- " opens a signature
    const put = soft && dropSpace ? words.slice(0, -1) : words;
    if (open && quote === depth && words !== '-- ') out[out.length - 1] += put;
    else out.push(quote ? `${'>'.repeat(quote)} ${put}` : put);
    open = soft;
    depth = quote;
  }
  return out.join('\n');
}

interface TextRun { text: string; href?: string }
export interface TextBlock { quoted: boolean; runs: TextRun[] }

const LINK = /https?:\/\/[^\s<>"]{1,4000}|www\.[^\s<>"]{1,4000}|[\w.+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,6}/gi;

/** An address ends before the sentence's own signs, and before a bracket it did not open. */
function trimmed(address: string): string {
  let end = address.length;
  let spare = address.split(')').length - address.split('(').length; // closing brackets without an opening one
  for (; end > 0; end--) {
    const last = address[end - 1]!;
    if (last === ')') { if (spare-- <= 0) break; } else if (!".,;:!?'*]}".includes(last)) break;
  }
  return address.slice(0, end);
}

export function linked(text: string): TextRun[] {
  const runs: TextRun[] = [];
  let at = 0;
  for (const match of text.matchAll(LINK)) {
    const shown = trimmed(match[0]);
    if (shown.length < 5) continue;
    if (match.index > at) runs.push({ text: text.slice(at, match.index) });
    runs.push({ text: shown, href: /^https?:/i.test(shown) ? shown : /^www\./i.test(shown) ? `https://${shown}` : `mailto:${shown}` });
    at = match.index + shown.length;
  }
  if (at < text.length) runs.push({ text: text.slice(at) });
  return runs;
}

/** The words in blocks: what was written, and what it quotes (without its first ">"). */
export function textBlocks(text: string): TextBlock[] {
  const blocks: { quoted: boolean; lines: string[] }[] = [];
  for (const line of text.split('\n')) {
    const quoted = line.startsWith('>');
    if (blocks.at(-1)?.quoted !== quoted) blocks.push({ quoted, lines: [] });
    blocks.at(-1)!.lines.push(quoted ? line.replace(/^> ?/, '') : line);
  }
  return blocks.map((block) => ({ quoted: block.quoted, runs: linked(block.lines.join('\n')) }));
}
