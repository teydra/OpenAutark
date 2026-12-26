// What a tool takes in, as its author writes it: a JSON schema, or the short form { city: 'string', days: 'number?' }.
// The short form: a type's name, with [] for a list, ? for a field that may be missing, and after a colon what it is
// ('string: the city'); a list of words is a choice between them; an object is a JSON schema for that one field.
// Owns: turning the short form into a JSON schema, and the words for a slip in it. Never: checking what an agent passes in
// (the tool registry does, by this schema).

import { Slip } from './problem.ts';
import { isRecord } from './protocol.ts';

const TYPES: ReadonlySet<string> = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array']);
const SHORT = /^\s*([A-Za-z]+)\s*(\[\])?\s*(\?)?\s*(?::\s*([\s\S]+))?$/;

/** A field may be called "type" or "properties" too: only an object that says it describes an object is a schema. */
const isSchema = (input: Record<string, unknown>): boolean => (input.type === 'object' && (Object.keys(input).length === 1 || isRecord(input.properties) || 'additionalProperties' in input))
  || ['$schema', '$ref', 'anyOf', 'oneOf', 'allOf'].some((key) => key in input);

export function inputSchema(tool: string, input: unknown): Record<string, unknown> {
  if (input === undefined || input === null) return { type: 'object', properties: {} };
  if (!isRecord(input)) throw new Slip(`The input of the tool "${tool}" has to name its fields, for example { city: 'string', days: 'number' }.`);
  if (isSchema(input)) return input;
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [name, value] of Object.entries(input)) {
    const field = fieldOf(tool, name, value);
    properties[name] = field.schema;
    if (!field.optional) required.push(name);
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false };
}

function fieldOf(tool: string, name: string, value: unknown): { schema: Record<string, unknown>; optional?: boolean } {
  if (Array.isArray(value) && value.length && value.every((one) => typeof one === 'string')) return { schema: { type: 'string', enum: value } };
  if (isRecord(value)) return { schema: value };
  const [, type = '', list, optional, about] = typeof value === 'string' ? SHORT.exec(value) ?? [] : [];
  if (!TYPES.has(type)) {
    throw new Slip(`The input of the tool "${tool}" says "${name}" is ${typeof value === 'string' ? `"${value.slice(0, 60)}"` : `a ${typeof value}`}. It can be 'string', 'number', 'integer', 'boolean', 'object' or 'array', with [] behind it for a list and ? when it may be missing.`);
  }
  const schema = { ...(list ? { type: 'array', items: { type } } : { type }), ...(about ? { description: about.trim() } : {}) };
  return { schema, ...(optional ? { optional: true } : {}) };
}
