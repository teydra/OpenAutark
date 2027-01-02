// What a turn of a private phone call may call: an allow list, so that a tool nobody thought of (or one added later) writes
// nothing of the call where others read. It reads, answers in the call's own chat (chat.send keeps to it), handles the call
// and works the phone's screen. Never anything on another PC or in another company.
// Owns: that list. Never: decides whether a chat is a private call (builtin/util.ts inPrivateCall).

import type { ToolContext } from './types.ts';
import { inPrivateCall } from './builtin/util.ts';
import { PUBLIC_PREFIX } from './builtin/library.ts';

const IN_CALL: ReadonlySet<string> = new Set([
  'call.incoming', 'chat.send', 'chat.read', 'chat.answers', 'chat.list', 'knowledge.find', 'knowledge.open', 'context.restore', 'compact',
  'tools.find', 'tools.call', 'calendar.list', 'people.list', 'tasks.list',
  'phone.screenshot', 'phone.ui_tree', 'phone.tap', 'phone.swipe', 'phone.draw', 'phone.key', 'phone.wait',
]);

/** knowledge.find and knowledge.open also reach the web and the shared library, where the words or the address leave this PC. */
function goesOutside(name: string, args: Record<string, unknown>): boolean {
  if (name === 'knowledge.find') return args.public !== undefined && args.public !== false;
  if (name !== 'knowledge.open') return false;
  const id = String(args.id ?? '').trim();
  return id.includes('://') || id.startsWith(PUBLIC_PREFIX);
}

/** Why `name` does not run in this turn; undefined: it may. `elsewhere`: the call goes to another PC or company. */
export function privateCallRefusal(ctx: ToolContext, name: string, elsewhere: boolean, args: Record<string, unknown> = {}): string | undefined {
  if ((!elsewhere && IN_CALL.has(name) && !goesOutside(name, args)) || !inPrivateCall(ctx)) return undefined;
  return `A private phone call keeps what it holds, so ${name} does not run in this call: here I read, answer in this call's chat, handle the call and use the phone's screen. What should leave the call, the person shares.`;
}
