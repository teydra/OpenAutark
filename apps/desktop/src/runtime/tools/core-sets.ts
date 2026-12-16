// The tools an engine gets directly (CEO 14.12.2026: "a few tools that really work, not 100 functions"): one core set for
// every mode, a few more for a mode whose work is a browser, a screen or media, and file/web tools for an engine without
// its own. Every other tool stays reachable through tools.find / tools.call (META_TOOLS); the prompt names only their families.
// Owns: these lists and the engine's direct offer. Never: offers a tool that cannot work here (the registry filters).

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import type { ToolSpec } from './types.ts';

export const FIND_TOOL = 'tools.find';
export const CALL_TOOL = 'tools.call';
export const META_TOOLS: readonly string[] = [FIND_TOOL, CALL_TOOL];

/** Every mode: my context, chats, tasks, knowledge, parts and colleagues, the web and a shell elsewhere. */
export const BASE_CORE: readonly string[] = [
  'compact', 'context.restore',
  'chat.read', 'chat.direct',
  'tasks.add', 'tasks.list', 'tasks.update',
  'knowledge.find', 'knowledge.open', 'memory.write',
  'agents.split', 'agents.split_tell', 'agents.create',
  'web.fetch', 'shell.exec',
];

const BROWSER = ['browser.open', 'browser.snapshot', 'browser.act', 'browser.extract', 'browser.screenshot'];
const COMPUTER = ['computer.windows', 'computer.ui_tree', 'computer.act', 'computer.screenshot', 'computer.type', 'computer.key'];
const MEDIA = ['media.look', 'media.listen', 'media.transcribe', 'media.search', 'media.view'];

/** A built-in mode whose work needs more than the base set; a saved mode gets these by the tool families its patterns name. */
const MODE_CORE: Readonly<Record<string, readonly string[]>> = {
  browser: BROWSER, finance: BROWSER, social: [...BROWSER, ...MEDIA], research: BROWSER, web: BROWSER,
  computer: COMPUTER, video: [...MEDIA, 'media.video', 'media.speak'], secretary: ['calendar.list'],
};
const FAMILY_CORE: Readonly<Record<string, readonly string[]>> = { browser: BROWSER, computer: COMPUTER, media: MEDIA };

/** For an engine without its own file and web tools (HTTP and local models); Claude Code and Codex bring theirs. */
export const NO_OWN_TOOLS_CORE: readonly string[] = ['files.read', 'files.search', 'files.list', 'files.write', 'files.edit', 'web.search'];

/** Native search enabled for agent turns (engines/codex/helper-thread.ts, engines/claude/lean.ts). */
export function nativeWebSearchName(engine?: string): string | undefined {
  if (engine === 'codex') return 'web_search';
  if (engine === 'claude') return 'WebSearch';
  return undefined;
}

function modeCore(mode: Pick<ModeInfo, 'key' | 'tools'>): readonly string[] {
  if (Object.hasOwn(MODE_CORE, mode.key)) return MODE_CORE[mode.key];
  const families = (mode.tools ?? []).filter((pattern) => !pattern.startsWith('!') && pattern !== '*').map((pattern) => pattern.split('.')[0]);
  return [...new Set(families)].flatMap((family) => (Object.hasOwn(FAMILY_CORE, family) ? FAMILY_CORE[family] : []));
}

/** The names an engine is offered directly in `mode`; `engine.ownTools` false adds the file and web tools. */
export function coreNames(mode: Pick<ModeInfo, 'key' | 'tools'>, engine?: { ownTools: boolean }): Set<string> {
  return new Set([...BASE_CORE, ...modeCore(mode), ...META_TOOLS, ...(engine && !engine.ownTools ? NO_OWN_TOOLS_CORE : [])]);
}

/** What an engine is offered directly: the core names out of what can work here (registry offerFor, same order). */
export function engineOffer(services: RuntimeServices, agent: Agent, mode: ModeInfo, engine: { ownTools: boolean; via: 'mcp' | 'native' }): ToolSpec[] {
  const tools = services.tools;
  return tools.offerFor ? tools.offerFor(agent, mode, engine) : tools.specsFor(agent, mode, engine);
}
