// Two rules about tool calls: when a final text is a written call instead of an answer (nothing ran), and which journal rows
// of an engine's own shell are never shown to another model.
// Owns: those two rules. Never: invents content or runs anything.

import { isScriptCall } from './code-mode.ts';

/**
 * A final text that begins with a call record or a "[ran …]" line – a turn that imitated a call instead of making it
 * (nothing ran). The six real ones (16./17.11.) were each such a line with the call's JSON arguments, and nothing else.
 */
export function imitatedCall(text: string): boolean {
  return /^\s*\[(ran [\w.-]+[:\]]|record of an earlier call\b|output of\b|its output\b)/.test(text); // \"[ran out of …\" is prose
}

/**
 * The one check that a final text is a written call, not an answer – nothing ran. 09.12.2026 (task 3.4.32, Sara's run on 0.3.42,
 * llama3.2:3b): besides a call record or "[ran …]" (imitatedCall), our tool's name as a tag at its start (`<files.delete>…`) or the
 * JSON shape `{"name": "<tool>", "arguments"|"parameters": …}` (alone, or in a code fence). Returns the tool's name ('record' when a
 * record names none), else undefined. `isTool`: the registry's own names, no list here. A sentence that merely names a tool is no call.
 * 10.12.2026 (3.4.32, Sara on 0.3.44): our own `<chat` markup at its start is one too ('chat'): the turn's text reaches here after
 * chatBlocks took every well-formed block, so what still starts with it is a broken block (no to=, child tags) – posted, it was raw markup.
 */
export function writtenCall(text: string, isTool: (name: string) => boolean): string | undefined {
  const head = text.trimStart();
  if (imitatedCall(head)) return /^\[ran ([\w.-]+)/.exec(head)?.[1] ?? 'record';
  const tag = /^<([a-z][a-z0-9_.-]{0,63})[\s>/]/.exec(head)?.[1];
  if (tag === 'chat') return 'chat';
  if (tag && !CALL_WRAPPERS.has(tag)) return isTool(tag) ? tag : undefined;
  if (tag) { // Qwen/Hermes `<tool_call>{json}</tool_call>`, and `<tool_call name="…" args='…'>`
    const named = /^<[^>]*?\bname\s*=\s*["']([^"']+)["']/.exec(head)?.[1];
    if (named) return isTool(named) ? named : undefined;
    const inner = /^<[^>]*>\s*([\s\S]*?)\s*(?:<\/[a-z_]+>)?\s*$/.exec(head)?.[1];
    return inner ? jsonCall(inner, isTool) : undefined;
  }
  const json = /^(?:```[a-z]*\s*)?([{[][\s\S]*[}\]])\s*(?:```)?\s*$/.exec(head)?.[1];
  return json ? jsonCall(json, isTool) : undefined;
}

/** Tags that wrap a call rather than name one; the tool's name is inside. */
const CALL_WRAPPERS = new Set(['tool_call', 'function_call', 'tool_use']);

/**
 * `{"name": "<tool>", "arguments"|"parameters"|"input": …}`, or Llama 3.x's array of them (its first). JSON first, in any key order
 * (arguments before name, a leading "type" or "id"). 11.12.2026 (task 23.1.107, Sara on 0.3.52): when it is not JSON, the shape is read
 * in either quote style – a Python dict `{'name': 'chat.read', 'parameters': {'x': None}}` was posted as the answer because JSON.parse
 * threw – but only when the dict is the whole text (oneValue): an answer that shows the call format and goes on is an answer.
 */
const CALL_SHAPE = /^\[?\s*\{\s*(["'])name\1\s*:\s*(["'])([^"']+)\2\s*,\s*(["'])(?:arguments|parameters|input)\4\s*:/;
function jsonCall(json: string, isTool: (name: string) => boolean): string | undefined {
  try {
    const parsed = JSON.parse(json) as unknown;
    const call = (Array.isArray(parsed) ? parsed[0] : parsed) as { name?: unknown } | null | undefined;
    if (!call || typeof call !== 'object' || typeof call.name !== 'string') return undefined;
    return ('arguments' in call || 'parameters' in call || 'input' in call) && isTool(call.name) ? call.name : undefined;
  } catch { /* not JSON – a Python dict is read below */ }
  if (!oneValue(json)) return undefined;
  const name = CALL_SHAPE.exec(json)?.[3];
  return name && isTool(name) ? name : undefined;
}

/** The text is one value: nothing follows where its first object/array closes (a cut-off one counts – Sara's lacked its last brace). */
function oneValue(text: string): boolean {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) return !text.slice(i + 1).trim();
  }
  return true;
}

const LEGACY_SHELL_NAMES = new Set(['Bash', 'PowerShell', 'shell', 'exec_command', 'shell_command', 'write_stdin']);

/** A command in a shell, ours or an engine's own: what it did, its name does not say. */
export const isShellCall = (name: string): boolean => name === 'shell.exec' || LEGACY_SHELL_NAMES.has(name);

/**
 * Old rows of an engine's own shell were not masked at the model boundary: never shown to a model. Code Mode aggregates can
 * hold nested shell output without provenance; 0.3.19: one whose journal row carries the row mark (`managed`, set where
 * turn-attempt.ts wrote it for a thread without native shell) is no legacy row. Native shell names stay blocked whatever they carry.
 */
export function legacyNativeShell(call: { name: string; managed?: true }, engine?: string): boolean {
  if (LEGACY_SHELL_NAMES.has(call.name)) return true;
  return isScriptCall(call.name, engine) && call.managed !== true;
}
