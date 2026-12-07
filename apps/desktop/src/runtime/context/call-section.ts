// "## Live call" (workspace DESIGN.md 07.12.2026 §3.1, package P2): the section of an agent's turn while it is in a call on
// this PC or listens to one – who is in, the person's devices, and what was said since its last step (the Bridge's cursor,
// runtime/calls/live/bridge.ts). '' when it is in no call here, in a split's turn, or when the live parts do not run.
// Owns: the section's place in the volatile prompt. Never: its lines (delta-render.ts) or the cursor (bridge.ts).

import type { RuntimeServices } from '../contracts.ts';
import { liveOf } from '../calls/live/live-wiring.ts';

export function callSection(services: RuntimeServices, agentId: string): string {
  return liveOf(services)?.bridge.section(agentId) ?? '';
}
