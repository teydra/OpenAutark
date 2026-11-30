// What the real code declares, for the gate's tests: the Autark tool definitions the registry gets – the built-ins, the
// device tools (computer, browser, phone, devices.*), the restart sign-in, telegram.connect and the team patterns, built
// with stand-in services – and each RPC method's need from the real handler table. A test asks the real declaration.
// Owns: realTools / realTool / declaredNeed / methodNeed. Never: runs a tool or a handler.

import type { ToolDef } from '../../../src/runtime/tools/types.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import { signInTool } from '../../../src/runtime/computer/signin.ts';
import { telegramTools } from '../../../src/runtime/bridges/tools.ts';
import { patternTools } from '../../../src/runtime/patterns/tools.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { resolveNeed, type MethodNeed, type RpcNeed } from '../../../src/runtime/security/rpc-needs.ts';

/** Every Autark tool definition (stand-in services: nothing here may run). */
export function realTools(): ToolDef[] {
  const fake = new Proxy({}, { get: () => () => undefined }) as never;
  const devices = deviceTools({ computer: { activity: fake, platform: 'win32', canControl: () => false } as never, browser: fake, phone: fake, link: fake });
  return [...builtinTools(), ...devices, signInTool(fake), ...telegramTools(fake), ...patternTools(fake)];
}

/** One tool definition by its name (throws for a name no tool has). */
export function realTool(name: string): ToolDef {
  const tool = realTools().find((one) => one.name === name);
  if (!tool) throw new Error(`No Autark tool is named ${name}`);
  return tool;
}

let table: ReturnType<typeof createHandlerTable> | undefined;

/** What `method` declares at its registration in the real handler table (throws for an unknown method). */
export function declaredNeed(method: string): RpcNeed {
  const need = (table ??= createHandlerTable()).needOf(method);
  if (need === undefined) throw new Error(`No owner RPC method is named ${method}`);
  return need;
}

/** One call's need: the method's declaration resolved for these params and calling agent. */
export function methodNeed(method: string, params: Record<string, unknown>, agentId?: string): MethodNeed {
  return resolveNeed(declaredNeed(method), params, agentId);
}
