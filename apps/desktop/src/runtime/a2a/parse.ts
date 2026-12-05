// Reading what a foreign agent sends: params must be an object, texts and their limits, the text parts of a message and the skill
// it asks for. Every refusal is a protocol error (protocol.ts) the core passes on unchanged.
// Owns: the shape checks of one request. Never: authenticates, stores or maps anything onto tasks.

import { A2A_LIMITS, type Principal } from './keys.ts';
import { contentTypeNotSupported, invalidParams } from './protocol.ts';
export function paramsOf(params: unknown): Record<string, unknown> {
  if (params === undefined || params === null) return {};
  if (typeof params !== 'object' || Array.isArray(params)) throw invalidParams('params must be an object.');
  return params as Record<string, unknown>;
}

export function text(o: Record<string, unknown>, key: string, max: number): string {
  const value = o[key];
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw invalidParams(`${key} is required (a string of at most ${max} characters).`);
  return value;
}

export function optText(o: Record<string, unknown>, key: string): string | undefined {
  const value = o[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 200) throw invalidParams(`${key} must be a string of at most 200 characters.`);
  return value;
}

/** The text parts of a message joined; any other part kind is refused (this server speaks text/plain). */
export function textOf(parts: unknown): string {
  if (!Array.isArray(parts) || !parts.length) throw invalidParams('message.parts needs at least one part.');
  const out: string[] = [];
  for (const part of parts) {
    const p = part as Record<string, unknown> | null;
    if (!p || typeof p !== 'object') throw invalidParams('Every part is an object.');
    if (typeof p.text !== 'string') { if (p.raw !== undefined || p.url !== undefined || p.data !== undefined) throw contentTypeNotSupported(); throw invalidParams('A part holds text.'); }
    out.push(p.text);
  }
  const body = out.join('\n\n');
  if (!body.trim()) throw invalidParams('The message has no text.');
  if (body.length > A2A_LIMITS.bodyChars) throw invalidParams(`The text is at most ${A2A_LIMITS.bodyChars} characters.`);
  return body;
}

/** The skill the sender asks for: message.metadata.skill, else params.metadata.skill, else the key's only skill. */
export function skillOf(p: Principal, o: Record<string, unknown>, m: Record<string, unknown>): string {
  const named = (m.metadata as { skill?: unknown } | undefined)?.skill ?? (o.metadata as { skill?: unknown } | undefined)?.skill;
  if (typeof named === 'string' && named.trim()) return named.trim().slice(0, 64);
  if (p.skills.length === 1) return p.skills[0];
  throw invalidParams('Name the skill in message.metadata.skill.');
}
