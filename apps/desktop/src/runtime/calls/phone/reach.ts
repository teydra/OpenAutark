// 3.1.161 (Konrad 10.12.2026: nobody knows a public address for their PC, and a quick tunnel's address dies on restart
// without a sign): does the saved public address still end at this PC's phone port? One GET through it with a one-time
// token only this port answers (local-ingress.ts), and the status line a beginner reads – what is wrong and the one fix.
// Owns: that probe and its words. Never: a setting, a tunnel, the webhook on the provider.

import { randomBytes } from 'node:crypto';
import { probePath, QUICK_TUNNEL } from '../../../shared/model/phone-answer.ts';
import type { LocalIngress } from './local-ingress.ts';

export const REACH_TIMEOUT_MS = 6_000;

export type Reach = { ok: true; url: string; warn?: string } | { ok: false; say: string };

const TUNNEL_FIX = (port: number | undefined) => `run a Cloudflare Tunnel with a fixed name (a free Cloudflare account, cloudflared) that forwards to http://127.0.0.1:${port ?? '<phone port>'}, then set publicUrl to its https address and the same address + the webhook path on the number`;
const QUICK_WARN = 'This is a quick tunnel (trycloudflare.com): its address changes on every restart, and then calls stop reaching this PC. A named tunnel keeps its address.';

/** No address yet, the port is closed, or a probe through the address – the one line the status shows. */
export async function reachOf(input: { publicUrl?: string; routeId?: string; ingress: Pick<LocalIngress, 'expectProbe' | 'port'> | null; fetch?: typeof fetch; timeoutMs?: number }): Promise<Reach> {
  const port = input.ingress?.port;
  if (!input.publicUrl) return { ok: false, say: `No public address yet – Twilio cannot reach this PC. Fix: ${TUNNEL_FIX(port)}.` };
  if (!input.ingress || !port || !input.routeId) return { ok: false, say: 'The phone port on this PC is not open, so nothing can reach it (see phonePort).' };
  const token = randomBytes(16).toString('base64url');
  input.ingress.expectProbe(token);
  let why: string;
  try {
    const response = await (input.fetch ?? fetch)(`${input.publicUrl}${probePath(input.routeId, token)}`, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(input.timeoutMs ?? REACH_TIMEOUT_MS) });
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 204) return { ok: true, url: input.publicUrl, ...(QUICK_TUNNEL.test(new URL(input.publicUrl).hostname) ? { warn: QUICK_WARN } : {}) };
    why = `it answered ${response.status} – it ends somewhere else`;
  } catch (error) {
    why = (error as Error).name === 'TimeoutError' ? 'no answer' : 'it does not resolve or connect';
  } finally {
    input.ingress.expectProbe(undefined);
  }
  return { ok: false, say: `The public address ${input.publicUrl} no longer reaches this PC (${why}), so calls fail without a sign. Fix: start the tunnel again; if its address changed, set publicUrl to the new one and put the new webhook on the number.` };
}
