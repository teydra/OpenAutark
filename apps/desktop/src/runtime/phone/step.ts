// What every phone step carries about its run (owner 08.12.2026, the line typed in the phone bubble): the job, the agent's
// name for the bubble, and the person's 1:1 with that agent, so a line they type there reaches this agent – this PC picks
// the chat, never the phone.
// Owns: PhoneStepOptions from a tool's context. Never: talks to the phone or reads the chat.

import type { ToolContext } from '../tools/types.ts';
import type { PhoneStepOptions } from './driver.ts';
import { findOrCreateDirect } from '../chat/direct.ts';
import { HUMAN_ID } from '../../shared/ids.ts';

/** An agent unknown here (a linked PC's): no chat, and the bubble takes no line. */
export function phoneStep(ctx: ToolContext): PhoneStepOptions {
  let chat: string | undefined;
  // findOrCreateDirect makes the person's 1:1 with this agent when it does not exist yet.
  try { chat = findOrCreateDirect(ctx.services, HUMAN_ID, ctx.agent.id); } catch { /* no 1:1 here */ }
  return { signal: ctx.signal, job: ctx.runId, by: ctx.agent?.name, ...(chat ? { chat } : {}) };
}
