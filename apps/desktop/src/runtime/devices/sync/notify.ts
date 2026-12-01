// A notification decided on one of my PCs reaches the phones of all my devices (D3, owner 06.11.2026: the phone belongs
// to the company, not to one PC). The PC whose filters let it push (notify/service.ts) pushes it itself to every
// subscription it holds: its own through its channel (pwa/push.ts), and those of my other PCs, which the sync brought
// here with their keys (pwa/held.ts, units of the sync: kinds/push.ts), under the same tag and id. A service worker drops a duplicate only within its own
// origin: the iPhone web app (one origin, one subscription) shows it once, but a browser paired by QR at two of my PCs'
// own addresses holds two subscriptions and shows it twice (B-087: a known gap – nothing links the two origins; one
// pairing by Remote ID avoids it). A person's device gets nothing here (pwa/person-push.ts decides theirs).
// identity-sync P2 (30.11.2026): the old hand-over 'notify.relay' to a PC on 0.3.x without a roster went – such a PC
// links only for its update now (devices/floor.ts).
// Owns: this fan-out. Never: sends to a phone that no PC of mine holds, or logs a text.

import type { RuntimeServices } from '../../contracts.ts';
import type { Pushed } from '../../notify/service.ts';
import { closeAfter, pushTarget } from '../../pwa/push.ts';
import { heldSubs, ownerHeld, pushTo } from '../../pwa/held.ts';

const URGENT = new Set(['important', 'todo', 'blocker']);
const errorText = (error: unknown) => String((error as Error)?.message ?? error);
type Services = Pick<RuntimeServices, 'db' | 'devices' | 'log' | 'host' | 'clock'> & Partial<Pick<RuntimeServices, 'numbers'>>;

/** The pushed payload as pwa/push.ts builds it, so the service worker treats both alike. */
function payloadOf(pushed: Pushed): Record<string, unknown> {
  return {
    kind: pushed.kind, title: pushed.title.slice(0, 120), body: pushed.body.slice(0, 240), conversationId: pushed.conversationId, taskId: pushed.taskId,
    id: pushed.id, ...pushTarget(pushed), ...closeAfter(pushed), ...(pushed.silent ? { silent: true } : {}),
  };
}

/** A notification that pushed here: to the held phones of my other PCs. */
export function relayNotification(s: Services, pushed: Pushed): void {
  try {
    const targets = ownerHeld(s, heldSubs(s.db));
    if (targets.length) void pushTo(s, targets, payloadOf(pushed), { urgent: URGENT.has(pushed.kind) }).catch((error: unknown) => s.log.debug('held push failed', { error: errorText(error) }));
  } catch (error) {
    s.log.debug('notification not relayed', { error: errorText(error) });
  }
}
