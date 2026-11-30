// devices.send_file: a file or a whole folder goes to another linked PC over the mesh's RPC – the root send:<id> of the
// one file engine (devices/files/roots.ts: one target device, never overwrite), pushed in the engine's pieces of 1 MiB
// (files/engine.ts pushPieces). The tool is a remote one, so `device` picks the PC the file lies on: with `device: 3,
// to: <this PC's number>` a file comes from PC 3 to here (identity-sync P4: PCs by number, legend and devices.list). Umzug
// 21.11.2026 (PCSEC): `path` may be a folder – walked with everything in it (at most the engine's MAX_FILES files), its
// layout kept, empty folders too; a link to a folder is not followed (the answer counts them) – and `at` names a folder
// on the receiving PC. Where it lands without `at` (the same folder as here when that PC has it, else its
// inbox/<this PC>/) and the free name are the receiver's (receive-file.ts).
// Owns: this tool and the sending side of a transfer. Never: overwrites a file there, or leaves a partial one after a
// stop (an abort tells the receiver to drop it).

import { randomUUID } from 'node:crypto';
import { open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { readPath } from '../tools/builtin/files.ts';
import { clip, defineTool } from '../tools/builtin/util.ts';
import { resolveDevice } from '../tools/placement.ts';
import { failure, json, type ToolContext } from '../tools/types.ts';
import { WAIT_MS } from '../security/approvals.ts';
import { MAX_FILES, pushPieces } from './files/index.ts';

/** `begin` may wait for the person's answer there (security.otherPcs ask). */
const BEGIN_MS = WAIT_MS + 30_000;

type Put = (params: Record<string, unknown>, timeoutMs?: number) => Promise<{ path?: string; landing?: string; note?: string; files?: number }>;

/** Everything in `root`: files and empty folders by their path relative to it ('/' between parts), sorted; at most MAX_FILES files. */
async function walk(root: string): Promise<{ files: Array<{ rel: string; abs: string }>; empty: string[]; links: number; bytes: number }> {
  const out = { files: [] as Array<{ rel: string; abs: string }>, empty: [] as string[], links: 0, bytes: 0 };
  const visit = async (dir: string, rel: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    if (!entries.length && rel) out.empty.push(rel);
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(abs, next);
      else if (entry.isFile() || entry.isSymbolicLink()) {
        const info = await stat(abs).catch(() => undefined); // a link counts as what it points to
        if (info?.isFile()) { out.files.push({ rel: next, abs }); out.bytes += info.size; } else if (entry.isSymbolicLink()) out.links++;
      }
      if (out.files.length > MAX_FILES) throw new WorkforceError('conflict', `${path.basename(root)} holds more than ${MAX_FILES.toLocaleString('en')} files – send a smaller folder, or pack it first.`);
    }
  };
  await visit(root, '');
  return out;
}

/** Sends one file in pieces (`extra`: its place in a folder); the receiver's path of it. */
async function sendPieces(put: Put, file: string, ctx: ToolContext, extra: Record<string, unknown>): Promise<{ path?: string; bytes: number }> {
  const size = (await stat(file)).size;
  const handle = await open(file, 'r');
  try {
    const read = async (offset: number, length: number) => {
      const buffer = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return buffer.subarray(0, bytesRead);
    };
    const sent = await pushPieces(size, read, ({ offset, data, last }) => put({ ...extra, offset, dataBase64: data, last }), ctx.signal);
    return { path: sent.answer.path, bytes: sent.bytes };
  } finally {
    await handle.close();
  }
}

/** A PC's name for the journal ("Send report.pdf to Tower"); an unknown number as it was given. */
function pcName(ctx: ToolContext, n: number): string {
  const pc = resolveDevice(ctx.services, n);
  return 'error' in pc ? `PC ${n}` : pc.name;
}

export const sendFile = defineTool<{ to: number; path: string; at?: string }>({
  name: 'devices.send_file',
  description: "Sends my file or folder (with everything in it) to a linked PC: into at there, else into the same folder when that PC has it, else its inbox; a taken name gets \" (2)\". Run on that PC (device) with to: this PC, it fetches one instead.",
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['to', 'path'],
    properties: {
      to: { type: 'integer', minimum: 1, description: "A PC's number (legend, devices.list)." },
      path: { type: 'string', minLength: 1, maxLength: 1024 },
      at: { type: 'string', minLength: 1, maxLength: 1024, description: 'An absolute folder on that PC.' },
    },
  },
  category: 'write_local', remote: true,
  needs: { files: ['path'] },
  describe: (args, ctx) => ({ summary: `Send ${clip(args.path, 80)} to ${pcName(ctx, args.to)}${args.at ? ` (${clip(args.at, 60)})` : ''}`, resource: args.path, reversible: true, external: false }),
  async run(args, ctx) {
    const target = resolveDevice(ctx.services, args.to);
    if ('error' in target) return failure(target.error);
    if (target.self || !target.id) return failure(`${target.name} is the PC the file already lies on.`);
    const source = await readPath(ctx, args.path);
    const info = await stat(source).catch(() => undefined);
    const folder = Boolean(info?.isDirectory());
    if (!info || (!folder && !info.isFile())) return failure(`There is no file or folder at ${args.path}.`);
    const id = randomUUID();
    const put: Put = (params, timeoutMs) => ctx.services.devices.call(target.id!, 'files.put', { id, ...params }, ctx.signal, timeoutMs) as ReturnType<Put>;
    const name = path.basename(source);
    const tree = folder ? await walk(source) : undefined;
    const begun = await put({ begin: {
      name, folder, size: tree?.bytes ?? info.size, from: path.dirname(source), ...(args.at ? { at: args.at } : {}),
      agentId: ctx.agent.id, agentName: ctx.agent.name, ...(ctx.conversationId ? { chatId: ctx.conversationId } : {}), ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
    } }, BEGIN_MS);
    try {
      if (!folder) {
        const sent = await sendPieces(put, source, ctx, {});
        return json({ ok: true, sentTo: target.name, path: sent.path, bytes: sent.bytes, ...(begun.note ? { note: begun.note } : {}) });
      }
      if (!tree) throw new WorkforceError('conflict', 'The folder could not be read.');
      for (const rel of tree.empty) { ctx.signal.throwIfAborted(); await put({ rel, dir: true }); }
      let bytes = 0;
      for (const file of tree.files) bytes += (await sendPieces(put, file.abs, ctx, { rel: file.rel })).bytes;
      const done = await put({ done: true });
      return json({
        ok: true, sentTo: target.name, path: done.path ?? begun.landing, files: done.files ?? tree.files.length, bytes,
        ...(tree.links ? { linksNotFollowed: tree.links } : {}), ...(begun.note ? { note: begun.note } : {}),
      });
    } catch (error) {
      await ctx.services.devices.call(target.id, 'files.put', { id, abort: true }).catch(() => undefined);
      throw error;
    }
  },
});
