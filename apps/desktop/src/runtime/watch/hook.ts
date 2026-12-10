// 3.4.53 Watch, hook source: {hook: true} gives the watch a URL other programs call (a webhook) –
// http://127.0.0.1:<port>/watch/<watch id>/<secret token> on the runtime's own HTTP server (http/server.ts routes it here;
// the port is the one <data>/runtime.json names). GET or POST; a POST body (up to 64 KB read, 600 characters kept)
// reaches the note quoted as untrusted data. The token is 24 random bytes (base64url) kept in the watch's spec and
// compared in constant time; a wrong one answers 404 like a missing watch. One call per watch every MIN_GAP_MS
// (else 429). The URL names 127.0.0.1, so it is said to reach this PC only; a URL for phones, other PCs or services on
// the internet needs the relay (not built yet). Logs cut the path after the watch id (http/request.ts safePath).
// Owns: the token, the URL and that request. Never: logs the token or the body.

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, readBody, sendError, sendJson } from '../http/body.ts';
import { tokensEqual } from '../http/security.ts';
import { ScheduleRepo } from '../schedules/repo.ts';
import { UNTRUSTED, fireWatch, quoted, type WatchDeps } from './fire.ts';

export const HOOK_PATH = /^\/watch\/([A-Za-z0-9_.-]{1,80})\/([A-Za-z0-9_-]{20,64})$/;
const MAX_BODY = 64 * 1024;
export const MIN_GAP_MS = 5_000;
const last = new Map<string, number>();

export const newHookToken = (): string => randomBytes(24).toString('base64url');

/** The watch's URL on this PC (port from <data>/runtime.json; 47811 before the server listened). */
export function hookUrl(dataDir: string, id: string, token: string): string {
  let port = 47811;
  try { port = Number(JSON.parse(readFileSync(path.join(dataDir, 'runtime.json'), 'utf8')).port) || port; } catch { /* default */ }
  return `http://127.0.0.1:${port}/watch/${id}/${token}`;
}

/** A call of a watch's URL: fires it with what the caller sent. */
export async function serveHook(req: IncomingMessage, res: ServerResponse, s: WatchDeps, id: string, token: string): Promise<void> {
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'POST') return sendError(res, 405, 'bad_request', 'Use GET or POST.', { Allow: 'GET, POST' });
  const watch = new ScheduleRepo(s.db).get(id);
  const hook = watch?.active && watch.spec.watch && 'hook' in watch.spec.watch ? watch.spec.watch.hook : undefined;
  if (!hook || !tokensEqual(token, hook)) return sendError(res, 404, 'not_found', 'No such watch.');
  const now = s.clock.now();
  if (now - (last.get(id) ?? -Infinity) < MIN_GAP_MS) return sendError(res, 429, 'rate_limited', 'Called too often; try again in a few seconds.');
  last.set(id, now);
  let body = '';
  if (method === 'POST') {
    try { body = (await readBody(req, MAX_BODY)).toString('utf8'); } catch (error) {
      if (error instanceof HttpError) return sendError(res, error.status, error.code, error.message);
      throw error;
    }
  }
  const sent = body.trim() ? ` It sent ${quoted(body, 600)} ${UNTRUSTED}.` : ' It sent nothing.';
  const fired = fireWatch(s, id, `What came: its URL was called (${method}).${sent}`);
  sendJson(res, fired ? 202 : 404, fired ? { ok: true } : { ok: false });
}
