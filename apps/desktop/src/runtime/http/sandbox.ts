// ```app mini-tools for the PWA: `GET /sandbox/app?m=<messageId>&i=<blockIndex>&e=…&t=…` returns
// the block's HTML wrapped in a sandbox document with the `wf` helper inlined (web-genui.md
// §3/§7.9). The URL is a short-lived capability from `blocks.sandboxUrl` (sandbox-token.ts);
// without a valid token the route answers 403. The UI frames it with sandbox="allow-scripts
// allow-forms" (no allow-same-origin); the response CSP adds `sandbox` too, so the document runs
// in an opaque origin even when opened directly.
// `GET /sandbox/plugin?p=<id>&e=…&t=…` is the same for a plugin's dashboard: the URL comes from `plugins.link`, the document
// and its policy from runtime/plugins/service.ts (the web only for a plugin that asks for it, never in Secure mode).
// Owns: loading the app HTML of a message, the sandbox document and these two answers. Never: network access for
// an app's frame (CSP connect-src 'none'), device tokens, or serving other content.

import type { ServerResponse } from 'node:http';
import { appHtmlOf } from '../../shared/blocks/parse.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { frameHeaders } from '../../shared/files/frame-headers.ts';
import { isId } from '../../shared/ids.ts';
import type { Logger, RuntimeServices } from '../contracts.ts';
import '../contracts/plugins.ts';
import { BASE_HEADERS, sendError } from './body.ts';
import { sandboxTokens } from './sandbox-token.ts';
import { SANDBOX_CSP } from './static.ts';

const META = '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">';

/** Inline <script> body: a literal `</script` would end the element early. */
function inlineScript(source: string): string {
  return `<script>${source.replace(/<\/script/gi, '<\\/script')}</script>`;
}

/** The place behind the first `<name>` / `<name …>` (`head` is never `<header>`); undefined: there is none. */
function behindTag(html: string, name: string): number | undefined {
  const at = html.search(new RegExp(`<${name}[\\s>]`, 'i'));
  const end = at === -1 ? -1 : html.indexOf('>', at);
  return end === -1 ? undefined : end + 1;
}

/** Wraps app HTML into a document that runs the `wf` helper first (full documents keep their head). */
export function sandboxDocument(html: string, helper: string | undefined): string {
  const script = helper ? inlineScript(helper) : '';
  if (/^\s*(<!doctype[^>]*>\s*)?<html[\s>]/i.test(html)) {
    const head = behindTag(html, 'head');
    if (head !== undefined) return `${html.slice(0, head)}${META}${script}${html.slice(head)}`;
    const top = behindTag(html, 'html');
    return top === undefined ? html : `${html.slice(0, top)}<head>${META}${script}</head>${html.slice(top)}`;
  }
  return `<!doctype html><html><head>${META}${script}</head><body>${html}</body></html>`;
}

export class SandboxRoute {
  private readonly services: () => RuntimeServices;
  private readonly helper: () => Promise<string | undefined>;
  private readonly log: () => Logger;

  /** `helper`: the built wf.js (StaticFiles.sandboxHelper). */
  constructor(deps: { services: () => RuntimeServices; helper: () => Promise<string | undefined>; log: () => Logger }) {
    this.services = deps.services;
    this.helper = deps.helper;
    this.log = deps.log;
  }

  async serve(res: ServerResponse, url: URL, head: boolean): Promise<void> {
    const messageId = url.searchParams.get('m') ?? '';
    const index = Number(url.searchParams.get('i'));
    if (!isId(messageId, 'msg') || !Number.isInteger(index) || index < 0 || index > 9999) {
      sendError(res, 400, 'bad_request', 'Invalid app reference.');
      return;
    }
    const services = this.services();
    if (!sandboxTokens(services).verify(messageId, index, url.searchParams.get('e'), url.searchParams.get('t'))) {
      sendError(res, 403, 'forbidden', 'This app link is invalid or has expired.');
      return;
    }
    const message = services.chats.message(messageId);
    const html = message ? appHtmlOf(message.body, index) : undefined;
    if (html === undefined) {
      sendError(res, 404, 'not_found', 'This app is not available.');
      return;
    }
    await this.send(res, html, SANDBOX_CSP, head);
  }

  async servePlugin(res: ServerResponse, url: URL, head: boolean): Promise<void> {
    const id = url.searchParams.get('p') ?? '';
    const services = this.services();
    if (!sandboxTokens(services).verifyPlugin(id, url.searchParams.get('e'), url.searchParams.get('t'))) {
      sendError(res, 403, 'forbidden', 'This dashboard link is invalid or has expired.');
      return;
    }
    let page: { html: string; policy: string } | undefined;
    try { page = await services.plugins?.open(id); } catch (error) {
      if (!(error instanceof WorkforceError) || error.code !== 'not_found') throw error;
    }
    if (!page) {
      sendError(res, 404, 'not_found', 'This dashboard is not available.');
      return;
    }
    await this.send(res, page.html, page.policy, head);
  }

  private async send(res: ServerResponse, html: string, policy: string, head: boolean): Promise<void> {
    const helper = await this.helper();
    if (helper === undefined) this.log().warn('sandbox helper wf.js missing; app blocks and dashboards run without it');
    const body = sandboxDocument(html, helper);
    res.writeHead(200, {
      ...BASE_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      ...frameHeaders(policy),
      'Cache-Control': 'no-store',
      'Content-Length': String(Buffer.byteLength(body)),
    });
    res.end(head ? undefined : body);
  }
}
