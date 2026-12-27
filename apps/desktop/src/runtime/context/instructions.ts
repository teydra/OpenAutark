// An agent's or company's optional prompts/instructions.md. A master owns the wording and order; only its own
// tokens expand. The four bodies still come from prompt-stable, including all per-reader decisions.
// Owns: parsing, bounded local includes and last good layout. Never: loads code, tools or live facts.

import { closeSync, constants, fstatSync, mkdirSync, openSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { canonical, renameRetrying, statFile } from '../root/text-doc.ts';
import type { PromptTemplates } from './templates.ts';

export const DEFAULT_INSTRUCTIONS = [
  '# Autark\n{{identity}}', '# Me\n{{me}}', '# How I work\n{{how}}', '# What we settled here\n{{company-page}}',
].join('\n\n');

const MAX = 256 * 1024;
const FILE = /^file:([a-z0-9][a-z0-9_-]{0,79}\.md)$/i;
const SLOTS = new Set(['identity', 'me', 'how', 'company-page']);
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
type Piece = string | { slot: string };
type Layout = { source: string; pieces: Piece[] };
type Reading = { layout?: Layout; draft?: string; problem?: string };
const good = new WeakMap<PromptTemplates, Map<string, Layout>>();

function remember(set: PromptTemplates, file: string, layout: Layout): void {
  let files = good.get(set);
  if (!files) good.set(set, files = new Map());
  files.set(file, layout);
}

// Check every folder below the data root before following a component of the agent path.
function directories(file: string, agentId?: string): void {
  const dir = path.dirname(file);
  if (agentId !== undefined) {
    directory(path.dirname(path.dirname(dir)));
    directory(path.dirname(dir));
  }
  directory(dir);
}

function invalid(reason: string): never { throw new WorkforceError('bad_request', reason); }

function directory(dir: string): void {
  const stat = statFile(dir);
  if (stat && !stat.isDirectory()) invalid('Use real folders, not links, for prompts and includes.');
}

/** No link at either directory or leaf, no shared inode. Check the opened file before reading a bounded buffer. */
function read(file: string, limit: number): string | undefined {
  const stat = statFile(file);
  if (!stat) return undefined;
  if (!stat.isFile() || stat.nlink !== 1) invalid('Use plain files, not links, for instructions.');
  if (stat.size > limit) invalid('The instructions and their files can total at most 256 KiB.');
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.nlink !== 1) invalid('The file changed while opening.');
    const bytes = Buffer.alloc(stat.size + 1);
    let at = 0;
    while (at < bytes.length) {
      const n = readSync(fd, bytes, at, bytes.length - at, null);
      if (!n) break;
      at += n;
    }
    if (at !== stat.size) invalid('The file changed while reading.');
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, at)); }
    catch { invalid('Instructions must be plain UTF-8 text.'); }
    if (CONTROL.test(text)) invalid('Instructions must be plain UTF-8 text.');
    return canonical(text);
  } finally { closeSync(fd); }
}

function parse(file: string, source: string): Layout {
  if (source.length > 65536 || CONTROL.test(source) || !source.isWellFormed()) invalid('Use at most 65,536 plain text characters.');
  const pieces: Piece[] = [];
  const used = new Set<string>();
  let remaining = MAX - Buffer.byteLength(source);
  const includes = path.join(path.dirname(file), 'includes');
  let at = 0;
  for (const token of source.matchAll(/\{\{|\}\}/g)) {
    if (token.index < at) continue;
    const match = /^\{\{([^{}\r\n]+)\}\}/.exec(source.slice(token.index));
    if (!match) invalid('Close each placeholder on the same line, for example {{how}}.');
    pieces.push(source.slice(at, token.index));
    at = token.index + match[0].length;
    const key = match[1].trim();
    if (used.has(key)) invalid('Use each placeholder only once.');
    used.add(key);
    if (used.size > 32) invalid('Use at most 32 placeholders.');
    if (SLOTS.has(key)) { pieces.push({ slot: key }); continue; }
    const name = FILE.exec(key)?.[1];
    if (!name || /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)) invalid('Use {{identity}}, {{me}}, {{how}}, {{company-page}} or {{file:my-notes.md}}.');
    directory(path.dirname(file));
    directory(includes);
    const body = read(path.join(includes, name), remaining);
    if (body === undefined) invalid('Missing file in prompts/includes/. Add the file or remove its placeholder.');
    remaining -= Buffer.byteLength(body);
    pieces.push(body);
  }
  pieces.push(source.slice(at));
  return { source, pieces };
}

/** A failed disk edit doesn't bake in any particular agent or feed version. Deletion, unlike an error, resets. */
export function instructions(set: PromptTemplates, agentId?: string): Reading {
  const company = set.companyFile?.('instructions');
  const file = agentId === undefined ? company : set.agentFile?.('instructions', agentId);
  if (!company || !file) return {};
  let draft: string | undefined;
  try {
    directories(file, agentId);
    draft = read(file, MAX);
    if (draft === undefined) { good.get(set)?.delete(file); return {}; }
    const layout = parse(company, draft);
    remember(set, file, layout);
    return { layout };
  } catch (error) {
    const layout = good.get(set)?.get(file);
    const message = error instanceof WorkforceError ? error.message : 'Could not read the instructions as UTF-8.';
    return { ...(layout && { layout }), ...(draft !== undefined && { draft }),
      problem: message + (layout ? ' Using the last valid template.' : agentId !== undefined ? ' Using the inherited template.' : ' Using the default template.') };
  }
}

/** A slot contributes the body, never its first H1. Hide the heading of a section whose only body is an empty slot. */
export function composeInstructions(layout: Layout, sections: readonly { name: string; text: string }[]): string {
  const bodies = new Map(sections.map(({ name, text }) => [name, text.trim().replace(/^#[ \t]+[^\n]*(?:\n|$)/, '').trim()]));
  const parts: string[] = [];
  for (const piece of layout.pieces) {
    if (typeof piece === 'string') { parts.push(piece); continue; }
    const body = bodies.get(piece.slot) ?? '';
    parts.push(body || '\0');
  }
  return parts.join('').replace(/^#[ \t]+[^\n]*\n[ \t]*\0[ \t]*(?:\n[ \t]*)*(?=^# |(?![\s\S]))/gm, '').replaceAll('\0', '').trim();
}

/** An empty agent layout is a choice, not a missing file. */
export function effectiveInstructions(set: PromptTemplates, agentId: string): Reading {
  const own = instructions(set, agentId);
  return own.layout ? own : instructions(set);
}

/** Called after the corresponding company or agent text permission check. Validate everything before replacing anything. */
export function saveInstructions(set: PromptTemplates, text: string | null, agentId?: string): void {
  const company = set.companyFile('instructions');
  const file = agentId === undefined ? company : set.agentFile('instructions', agentId);
  if (!company || !file) throw new WorkforceError('unavailable', 'This runtime has no data folder.');
  const dir = path.dirname(file);
  directories(file, agentId);
  const old = statFile(file);
  if (old && (!old.isFile() || old.nlink !== 1)) invalid('Use a regular instructions.md file, not a link.');
  if (text === null) {
    rmSync(file, { force: true });
    good.get(set)?.delete(file);
    return;
  }
  if (CONTROL.test(text)) invalid('Instructions must be plain UTF-8 text.');
  const layout = parse(company, canonical(text));
  mkdirSync(dir, { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, layout.source + '\n', { flag: 'wx', mode: 0o600 });
    directories(file, agentId);
    renameRetrying(temp, file);
  } finally { rmSync(temp, { force: true }); }
  remember(set, file, layout);
}
