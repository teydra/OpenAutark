// The sign-in page an official CLI prints while its browser sign-in runs (B-051 L4: `codex login`,
// `claude auth login --claudeai` – when the CLI cannot open the browser, the person opens this page).
// Only complete lines are read, and only the first https:// URL on a known sign-in host counts
// (auth.openai.com, chatgpt.com, openai.com, claude.ai, claude.com, anthropic.com, console.anthropic.com; 2.1.110:
// kimi.ai, kimi.com, accounts.x.ai, accounts.google.com, and github.com only below /login/, since anyone can put a page there;
// their subdomains too; no user name, password or port). After that URL, or SCAN_CHARS of output, every
// further chunk is dropped unread – the stream keeps draining so the CLI never blocks on a full pipe.
// A sign-in URL is not a token, but it opens the person's sign-in: the caller keeps it in memory only.
// B-091: a device sign-in (`codex login --device-auth`) also prints a one-time code after its "one-time code" label
// (shape ABCD-EFGHI; Copilot CLI: "enter code"); with `code` the scan reads on until both the URL and that code showed –
// a page that already holds the code (Kimi Code, Grok Build: `user_code=` in its address, holdsCode) needs none.
// Owns: the host allow-list, the line scan and its caps.
// Never: logs, stores or forwards anything it reads.

import type { Readable } from 'node:stream';

const HOSTS = ['auth.openai.com', 'chatgpt.com', 'openai.com', 'claude.ai', 'claude.com', 'anthropic.com', 'console.anthropic.com', 'kimi.ai', 'kimi.com', 'accounts.x.ai', 'accounts.google.com', 'github.com'] as const;
/** Output read per stream before the scan gives up. */
export const SCAN_CHARS = 64 * 1024;
/** A line longer than this is dropped (no sign-in URL is that long). */
const LINE_CHARS = 8 * 1024;
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
const URL_LIKE = /https:\/\/[^\s"'<>`\u0000-\u001f\u007f]+/gi;

export function isSignInHost(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/, '');
  return HOSTS.some((host) => name === host || name.endsWith(`.${host}`));
}

/** The first sign-in page URL in this text, undefined without one. */
export function findSignInUrl(text: string): string | undefined {
  for (const match of text.replace(ANSI, '').matchAll(URL_LIKE)) {
    const raw = match[0].replace(/[).,;:!?\]}>]+$/, '');
    let url: URL;
    try { url = new URL(raw); } catch { continue; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) continue;
    if (/(^|\.)github\.com$/.test(url.hostname) && !url.pathname.startsWith('/login/')) continue;
    if (isSignInHost(url.hostname)) return url.href;
  }
  return undefined;
}

/** Whether a device sign-in's page already holds its code (RFC 8628 verification_uri_complete): the person only confirms there. */
export function holdsCode(page: string): boolean {
  return URL.canParse(page) && Boolean(new URL(page).searchParams.get('user_code'));
}

const CODE_LABEL = /one-time code|enter code/i;
const CODE = /\b[A-Z0-9]{4,5}-[A-Z0-9]{4,6}\b/;

/**
 * Reads the streams' complete lines until the first sign-in URL (then `found` once) – and with `code` also the one-time
 * code on the line(s) after its label (then `code` once; none when the page holds it) – or the cap; the rest is dropped.
 */
export function watchSignInUrl(streams: ReadonlyArray<Readable | null | undefined>, found: (url: string) => void, code?: (code: string) => void): void {
  let done = false;
  let url: string | undefined;
  let labelled = false;
  let shown: string | undefined;
  for (const stream of streams) {
    if (!stream) continue;
    let pending = '';
    let seen = 0;
    stream.on('data', (chunk: Buffer | string) => {
      if (done || seen > SCAN_CHARS) return; // drained, never read again
      const text = chunk.toString();
      seen += text.length;
      pending += text;
      const end = Math.max(pending.lastIndexOf('\n'), pending.lastIndexOf('\r'));
      if (end >= 0) {
        const lines = pending.slice(0, end);
        pending = pending.slice(end + 1);
        if (!url && (url = findSignInUrl(lines))) found(url);
        const needed = code !== undefined && !(url && holdsCode(url));
        if (needed && !shown) {
          const plain = lines.replace(ANSI, '');
          const at = labelled ? 0 : plain.search(CODE_LABEL);
          labelled = at >= 0;
          if (labelled && (shown = CODE.exec(plain.slice(at))?.[0])) code(shown);
        }
        if (url && (!needed || shown)) { done = true; pending = ''; return; }
      }
      if (pending.length > LINE_CHARS || seen > SCAN_CHARS) pending = '';
    });
    stream.on('error', () => {});
  }
}
