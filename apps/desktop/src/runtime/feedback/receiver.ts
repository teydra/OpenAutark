// The maker's Firebase project shipped with the build: resources/feedback/receiver.json { project, apiKey } (public by
// design – the rules let anyone create and nobody read). Feedback, the usage count and the skill library write there.
// Tests (an unpackaged app only): WORKFORCE_FEEDBACK_RECEIVER names another file, which may carry a loopback `endpoint`.
// Owns: reading which Firebase project this build writes to. Never: sending or secrets.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import type { FeedbackTarget } from '../../shared/feedback.ts';
import { loopbackOrigin } from './transport.ts';

export type ReceiverConfig = FeedbackTarget;

/** The receiver this build writes to, or undefined (none shipped). */
export function readReceiver(s: Pick<RuntimeServices, 'paths' | 'host'>): ReceiverConfig | undefined {
  const override = !s.host.app.packaged ? process.env.WORKFORCE_FEEDBACK_RECEIVER : undefined;
  try {
    const o = JSON.parse(readFileSync(override ? path.resolve(override) : path.join(s.paths.resources, 'feedback', 'receiver.json'), 'utf8')) as Record<string, unknown>;
    if (typeof o.project !== 'string' || typeof o.apiKey !== 'string' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(o.project)) return undefined;
    const endpoint = loopbackOrigin(o.endpoint);
    if (o.endpoint !== undefined && !endpoint) return undefined; // never another host
    return { project: o.project, apiKey: o.apiKey, ...(endpoint ? { endpoint } : {}) };
  } catch { return undefined; }
}
