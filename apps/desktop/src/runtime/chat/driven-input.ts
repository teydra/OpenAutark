// Audit 20.12.2026 (company-6 1.1.55630 #36–#77: Sara typed "Test by Sara …" into the person's own Autark bubble on the
// S9 and into this PC's window; every line arrived as the person's): which agent last typed on this PC's screen or on a
// phone, so a line the person's window or phone app sends right after is that agent's, never 'human'. The tool
// registry notes each input step (tools/registry.ts execute); the person's messages.send asks (rpc/handlers/messages.ts).
// A line counts as the agent's when the agent typed on that screen within TYPED_MS and its last input step there is at
// most STEP_MS old – a line takes typing, and the person's own line a while later stays theirs.
// Not seen: input past these tools (an engine's own computer tool, a script), and another company's process.
// Owns: that memory. Never: what happens to the line (messages.ts).

/** The tools that put input on a screen, by where: this PC's (computer.*) or a phone's (phone.*). */
const PC_INPUT = new Set(['computer.click', 'computer.type', 'computer.key', 'computer.act', 'computer.batch', 'computer.enter_input', 'computer.drag', 'computer.draw']);
const PC_TYPING = new Set(['computer.type', 'computer.act', 'computer.batch', 'computer.enter_input']);
const PHONE_INPUT = new Set(['phone.tap', 'phone.type', 'phone.key', 'phone.swipe', 'phone.draw']);
const PHONE_TYPING = new Set(['phone.type']);

/** Its typing on that screen at most this long ago. */
export const TYPED_MS = 2 * 60_000;
/** Its last input step (the send tap or Enter) at most this long ago. */
export const STEP_MS = 15_000;

/** 'pc', a phone's serial (an app phone's is its device id), or '*' for "the phone" (no serial named). */
interface Drive { agentId: string; typedAt: number; stepAt: number }
const drives = new Map<string, Drive>();

/** Tests: nothing remembered. */
export function resetDriven(): void { drives.clear(); }

/** An agent's tool call starts: an input step is noted for the screen it acts on. */
export function noteDriven(tool: string, args: Record<string, unknown>, agentId: string | undefined, now: number): void {
  if (!agentId) return;
  const pc = PC_INPUT.has(tool);
  if (!pc && !PHONE_INPUT.has(tool)) return;
  const key = pc ? 'pc' : typeof args.serial === 'string' && args.serial ? args.serial : '*';
  const typed = pc ? PC_TYPING.has(tool) : PHONE_TYPING.has(tool);
  const before = drives.get(key);
  const typedAt = typed ? now : before?.agentId === agentId ? before.typedAt : Number.NEGATIVE_INFINITY;
  drives.set(key, { agentId, typedAt, stepAt: now });
}

/** The agent whose typing a line sent now from this screen is: 'pc' for this PC's window, a device id for a phone. */
export function drivenBy(screen: 'pc' | { phone: string }, now: number): string | undefined {
  const keys = screen === 'pc' ? ['pc'] : [screen.phone, '*'];
  for (const key of keys) {
    const one = drives.get(key);
    if (one && now - one.typedAt <= TYPED_MS && now - one.stepAt <= STEP_MS) return one.agentId;
  }
  return undefined;
}
