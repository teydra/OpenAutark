// The tools an engine gets directly (CEO 14.12.2026: "a few tools that really work, not 100 functions"): one core set for
// every mode, a few more for a mode whose work is a browser, a screen or media, and file/web tools for an engine without
// its own. Every other tool stays reachable through tools.find / tools.call (META_TOOLS); tools.find's description names their families.
// Beta, the chat as a tool call (agents/chat-tool.ts): chat.send is in the direct offer, and a tool with a Beta face
// (ToolDef.chatTool) shows it in every offer and list.
// Owns: these lists, the engine's direct offer, what lies beyond it and a tool's Beta face. Never: offers a tool that cannot
// work here (the registry filters).

import type { RuntimeServices } from '../contracts.ts';
import { APP_TOOL_PREFIX } from '../apps/tools-schema.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import type { ToolDef, ToolSpec } from './types.ts';

export const FIND_TOOL = 'tools.find';
export const CALL_TOOL = 'tools.call';
export const META_TOOLS: readonly string[] = [FIND_TOOL, CALL_TOOL];

/** Every mode: my context, chats, tasks, knowledge, my parts, the web, a shell elsewhere and what wakes me (with META_TOOLS, 17). */
export const BASE_CORE: readonly string[] = [
  'compact', 'context.restore',
  'chat.read', 'chat.open',
  'tasks.save', 'tasks.list',
  'knowledge.find', 'knowledge.open', 'memory.write',
  'agents.split', 'agents.split_tell', 'agents.split_results',
  'web.fetch', 'shell.exec', 'wake.me',
];

const BROWSER = ['browser.open', 'browser.snapshot', 'browser.act', 'browser.screenshot'];
const COMPUTER = ['computer.windows', 'computer.ui_tree', 'computer.act', 'computer.screenshot'];
const MEDIA = ['media.listen', 'media.transcribe', 'media.search', 'media.view'];

/** A built-in mode whose work needs more than the base set; a saved mode gets these by the tool families its patterns name. A mode that leads hires. */
const MODE_CORE: Readonly<Record<string, readonly string[]>> = {
  manager: ['agents.create'],
  browser: [...BROWSER, 'browser.moonwalk'], finance: BROWSER, social: [...BROWSER, ...MEDIA], research: BROWSER, web: BROWSER,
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

/** The names an engine is offered directly in `mode`; `engine.ownTools` false adds the file and web tools, `chatTool` (Beta) chat.send. */
export function coreNames(mode: Pick<ModeInfo, 'key' | 'tools'>, engine?: { ownTools: boolean }, chatTool = false): Set<string> {
  return new Set([...BASE_CORE, ...modeCore(mode), ...META_TOOLS, ...(engine && !engine.ownTools ? NO_OWN_TOOLS_CORE : []), ...(chatTool ? [CHAT_SEND] : [])]);
}

/** Beta: the chat's one way out, offered directly while the chat runs as a tool call. */
export const CHAT_SEND = 'chat.send';

/** A tool's spec with its Beta face (ToolDef.chatTool): that description while the chat tool is `on`, else its own without the fields only Beta knows. */
export function chatToolSpec(tool: ToolDef, on: boolean): ToolSpec {
  const face = tool.chatTool!;
  if (on) return { name: tool.name, description: face.description, inputSchema: tool.inputSchema };
  const given = tool.inputSchema.properties;
  if (!face.fields?.length || typeof given !== 'object' || given === null) return { name: tool.name, description: tool.description, inputSchema: tool.inputSchema };
  const properties = Object.fromEntries(Object.entries(given).filter(([key]) => !face.fields!.includes(key)));
  return { name: tool.name, description: tool.description, inputSchema: { ...tool.inputSchema, properties } };
}

/** The engine an offer is for: whether it brings its own file and web tools, how it gets ours, and its id (engines/). */
export interface OfferEngine { ownTools: boolean; via: 'mcp' | 'native'; id?: string }

/** A connected app's tool (app.<id>.<tool>): it comes and goes with the app; tools.find finds it by the words of the job. */
export const appTool = (name: string): boolean => name.startsWith(APP_TOOL_PREFIX) && name.split('.').length > 2;

/** What can work here beyond the direct offer, without the meta tools, an app's own tools and a web.search the engine has natively. */
export function beyondOffer(usable: readonly ToolSpec[], direct: ReadonlySet<string>, engine?: string): ToolSpec[] {
  const nativeSearch = nativeWebSearchName(engine);
  return usable.filter((spec) => !direct.has(spec.name) && !META_TOOLS.includes(spec.name) && !appTool(spec.name) && !(nativeSearch && spec.name === 'web.search'));
}

/** What an engine is offered directly: the core names out of what can work here (registry offerFor, same order). */
export function engineOffer(services: RuntimeServices, agent: Agent, mode: ModeInfo, engine: OfferEngine): ToolSpec[] {
  const tools = services.tools;
  return tools.offerFor ? tools.offerFor(agent, mode, engine) : tools.specsFor(agent, mode);
}
