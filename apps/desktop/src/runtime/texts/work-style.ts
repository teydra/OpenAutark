
// The one prompt document the text feed may supply: a flat, structured text fragment, not a security policy.
// Owns: the work-style path, size cap and grammar. Never: reads files, checks signatures or grants permissions.
export const WORK_STYLE_PATH = 'prompts/work-style.md';
export const MAX_WORK_STYLE_CHARS = 9_000;
const HEADINGS = ['## Judgment', '## Carrying work', '## Chats'] as const;

export interface WorkStyle {
  judgment: string;
  carrying: string;
  chats: string;
}

/** Input is already decoded as strict UTF-8 by the feed. Accept every section once, in order, as flat prose bullets. */
export function parseWorkStyle(input: string): WorkStyle | undefined {
  const text = input.replace(/\r\n/g, '\n');
  if (text.length > MAX_WORK_STYLE_CHARS || /<!--|-->|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text.replaceAll('\n', ''))) return undefined;
  // This is the only placeholder used in the existing How I work text; no conditionals or nested templates.
  if (/\{\{|\}\}/.test(text.replaceAll('{{user_name}}', ''))) return undefined;
  let section = -1;
  const bodies: string[][] = [[], [], []];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    if (line === HEADINGS[section + 1]) { section++; continue; }
    // No alternative Markdown headings, nested blocks or continuation lines.
    if (section < 0 || !/^- [\p{L}\p{N}"'“‘][^\n]*$/u.test(line)) return undefined;
    bodies[section]!.push(line.trimEnd());
  }
  if (bodies.some((lines) => !lines.length)) return undefined;
  return { judgment: bodies[0]!.join('\n'), carrying: bodies[1]!.join('\n'), chats: bodies[2]!.join('\n') };
}
