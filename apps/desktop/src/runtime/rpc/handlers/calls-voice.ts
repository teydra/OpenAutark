// Calls rebuilt (workspace DESIGN.md 07.12.2026 §6, package P4): the RPC methods of a call's voice engine and the Audio
// Port – calls.engines, calls.voiceOffer, calls.voiceEvents, calls.audioPort; shapes in shared/model/call-live.ts.
// Registered from handlers/index.ts. The contract's first version (PR-0) answers them with "not built yet".
// Owns: those methods' params and scope. Never: provider protocol or tokens (runtime/calls/voice).

import { WorkforceError } from '../../../shared/errors.ts';
import type { HandlerTable } from '../table.ts';

/** PR-0: the contract's methods answer "not built yet" until P4 registers them for real (the table holds every method of the contract). */
export function register(table: HandlerTable): void {
  for (const method of ['calls.engines', 'calls.voiceOffer', 'calls.voiceEvents', 'calls.audioPort'] as const) {
    table.add(method, { agent: 'open', params: { type: 'object', description: 'Calls rebuilt (P4) – not built yet.', properties: {} } }, () => {
      throw new WorkforceError('unavailable', 'This part of calls is not built yet.');
    });
  }
}