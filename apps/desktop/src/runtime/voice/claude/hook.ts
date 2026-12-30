// Where Claude Code hands over what it heard: its own UserPromptSubmit hook posts each prompt to this PC only, before any
// model sees it, and gets back "blocked". So dictated words come here and never become a message to Claude.
// Owns: the local address with its secret, the answer that blocks. Never: lets a prompt pass, or keeps or logs one.

import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Ten minutes of speech are about 10 KB. */
const MAX_BODY = 1024 * 1024;
const BLOCKED = JSON.stringify({ decision: 'block', reason: 'heard', suppressOutput: true });

export interface HeardHook {
  /** Secret: whoever knows it could hand in words of their own. */
  readonly url: string;
  close(): Promise<void>;
}

/** What the request holds; undefined when it is longer than any dictation. */
async function body(request: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
  }
  return size <= MAX_BODY ? Buffer.concat(chunks).toString('utf8') : undefined;
}

function promptOf(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  try {
    const { prompt } = JSON.parse(text) as { prompt?: unknown };
    return typeof prompt === 'string' ? prompt : undefined;
  } catch { return undefined; }
}

export async function openHook(heard: (prompt: string) => void): Promise<HeardHook> {
  const secret = `/${randomBytes(24).toString('hex')}`;
  const server: Server = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== secret) { response.writeHead(404).end(); request.resume(); return; }
    void body(request).then(promptOf, () => undefined).then((prompt) => {
      // blocked whatever came: a prompt that could not be read is no reason to let it pass
      response.writeHead(200, { 'content-type': 'application/json' }).end(BLOCKED);
      if (prompt !== undefined) heard(prompt);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  server.on('error', () => undefined);
  server.unref();
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${secret}`,
    close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
