// Shape conversion between workforce tools and MCP: ToolSpec → MCP Tool (wire name, object
// input schema) and ToolOutput → MCP CallToolResult (text, image and audio content, isError). The agent reads the text and
// the images, and hears a sound where its CLI takes one (a tool gives it only to a model that hears); `structured` stays inside the runtime (registry hints, the journal and device forwarding read
// ToolOutput.structured, never the MCP result). B-080: no structuredContent – Claude Code hands an agent only that JSON
// when it is there and drops the text (live: a page's text came back as {"url","tab"}, a UI tree as {"window","app"}).
// Owns: those mappings. Never: calls tools or decides what is offered.

import type { ToolOutput, ToolSpec } from '../tools/types.ts';
import { WHOLE_CHARS } from '../tools/outputs.ts';
import { isRecord } from './jsonrpc.ts';
import { mcpWireName } from './names.ts';

export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  _meta: { 'anthropic/maxResultSizeChars': number };
}

/** Claude Code stores an MCP text result past 50,000 characters in a file unless the tool raises that bound
 *  (code.claude.com/docs/en/mcp "Raise the limit for a specific tool", ceiling 500,000; read 16.12.2026). Our own cut
 *  (tools/outputs.ts) keeps every result under WHOLE_CHARS and a label, so twice that never lets a result we send whole be cut. */
export const RESULT_CHARS = 2 * WHOLE_CHARS;

export type McpContent =
  | { type: 'text'; text: string }
  | { type: 'image' | 'audio'; data: string; mimeType: string };

export interface McpCallResult {
  content: McpContent[];
  isError: boolean;
}

/** MCP requires an object schema at the top level. */
export function objectSchema(schema: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!isRecord(schema)) return { type: 'object', properties: {} };
  if (schema.type === 'object') return schema;
  if (schema.type === undefined) return { ...schema, type: 'object' };
  return { type: 'object', properties: {} };
}

export function toMcpTool(spec: ToolSpec): McpTool {
  return { name: mcpWireName(spec.name), title: spec.name, description: spec.description, inputSchema: objectSchema(spec.inputSchema), _meta: { 'anthropic/maxResultSizeChars': RESULT_CHARS } };
}

/**
 * ToolOutput → CallToolResult. Empty text parts are dropped and an empty result gets a short
 * placeholder, because model APIs reject empty text blocks in tool results.
 */
export function toCallResult(output: ToolOutput): McpCallResult {
  const content: McpContent[] = [];
  for (const part of output.content ?? []) {
    if (part.type === 'text') { if (part.text) content.push({ type: 'text', text: part.text }); }
    else if (part.type === 'video') content.push({ type: 'text', text: '[clip not sent on this connection; use media.view without video]' });
    else if (part.dataBase64) content.push({ type: part.type, data: part.dataBase64, mimeType: part.mime });
  }
  const isError = Boolean(output.isError);
  if (!content.length) content.push({ type: 'text', text: isError ? 'The tool failed.' : 'Done.' });
  return { content, isError };
}

export function errorResult(message: string): McpCallResult {
  return { content: [{ type: 'text', text: message || 'The tool failed.' }], isError: true };
}
