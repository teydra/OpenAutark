// Where a message's fences stand, by the one rule its readers share: the screen (blocks/parse.ts), the lines an agent
// reads (elideApps), the key finder (secrets/token-patterns.ts appRanges) and the files a message brings (media/outputs.ts).
// A fence opens at the start of a line and closes on a line that holds nothing but the same mark, at least as long. A
// sentence that only names one ("write ```app at the start") opens nothing.
// Owns: that rule, appFences and elideApps. Never: what stands inside a fence (blocks/parse.ts).

/** A fence's opening line: its mark, then its info string (to be trimmed). One way through any line: a long one costs its length, once. */
export const FENCE_OPEN = /^[ \t]*(`{3,}|~{3,}(?!~))([^\n`]*)$/;

/** Whether `line` closes the fence that `mark` opened. */
export function closesFence(line: string, mark: string): boolean {
  const candidate = line.trim();
  return candidate.length >= mark.length && candidate[0] === mark[0] && /^(`+|~+)$/.test(candidate);
}

/** Whether a fence of this language is a mini-app. */
export const isAppLang = (lang: string): boolean => lang === 'app' || lang === 'wf-app';

/** A mini-app's fence in a text: [from, to) from its mark to the end of its closing line (never closed: to the text's end). */
export interface AppFence { from: number; to: number; info: string; closed: boolean }

/** Every mini-app fence of `text` in reading order; one that stands inside another fence is that fence's text. */
export function appFences(text: string): AppFence[] {
  if (!/(?:`{3}|~{3})\s*(?:wf-)?app/i.test(text)) return [];
  const LINE_END = /[\r\n]/g;
  const found: AppFence[] = [];
  let open: { mark: string; from: number; info: string; app: boolean } | undefined;
  for (let at = 0; at <= text.length;) {
    LINE_END.lastIndex = at;
    const end = LINE_END.exec(text)?.index ?? text.length;
    const line = text.slice(at, end);
    if (open) {
      if (closesFence(line, open.mark)) {
        if (open.app) found.push({ from: open.from, to: end, info: open.info, closed: true });
        open = undefined;
      }
    } else {
      const match = FENCE_OPEN.exec(line);
      if (match) {
        const info = match[2].trim();
        open = { mark: match[1], from: at + line.indexOf(match[1]), info, app: isAppLang((info.split(/\s+/)[0] ?? '').toLowerCase()) };
      }
    }
    at = end + (text.startsWith('\r\n', end) ? 2 : 1);
  }
  if (open?.app) found.push({ from: open.from, to: text.length, info: open.info, closed: false });
  return found;
}

/** A body with each ```app fence elided to `[mini-app "title"]` (the lines an agent reads: context/render.ts bodyText,
 *  agents/dispatch-steer.ts). A sentence that only names such a fence stays as written, as on the screen. */
export function elideApps(body: string): string {
  let out = '';
  let at = 0;
  for (const { from, to, info } of appFences(body)) {
    const title = /title="([^"]{1,80})"/.exec(info)?.[1];
    out += `${body.slice(at, from)}[mini-app${title ? ` "${title}"` : ''}]`;
    at = to;
  }
  return out + body.slice(at);
}
