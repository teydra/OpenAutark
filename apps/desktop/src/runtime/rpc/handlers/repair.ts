// RPC handler: repair.state (23.10.2026; only this one since the repair screen went, 20.12.2026 D2), owner only. The
// start-notice runtime (repair/server.ts) answers with its problem; a normal runtime answers "nothing to show".
// Owns: the registration. Never: the notice itself (repair/service.ts).

import type { HandlerTable } from '../table.ts';

export function register(table: HandlerTable): void {
  table.add('repair.state', { agent: 'open', secure: true, params: { type: 'object', description: 'Owner: whether this start could not open the company, and why.', properties: {} } },
    (_params, ctx) => ctx.services.repair?.state() ?? { active: false });
}
