// devices.send_file: a file or a whole folder goes to another linked PC over the mesh's RPC – the root send:<id> of the
// one file engine (devices/files/roots.ts: one target device, never overwrite), pushed in the engine's pieces of 1 MiB
// (files/engine.ts pushPieces). The tool is a remote one, so `device` picks the PC the file lies on: with `device: 3,
// to: <this PC's number>` a file comes from PC 3 to here (identity-sync P4: PCs by number, legend and devices.list). Umzug
// 21.11.2026 (PCSEC): `path` may be a folder – walked with everything in it (at most the engine's MAX_FILES files), its
// layout kept, empty folders too; a link to a folder is not followed (the answer counts them) – and `at` names a folder
// on the receiving PC. Where it lands without `at` (the same folder as here when that PC has it, else its
// inbox/<this PC>/) and the free name are the receiver's (receive-file.ts). R46 (a 163 MB zip stopped after 2 MiB on a
// dropped link, 21.11.2026): a link that drops mid-transfer is waited for (send-resume.ts) and the transfer goes on
// from the bytes the receiver holds; each file's last piece carries its sha256, checked there; a link that stays away
// ends it with how far it got.
// Owns: this tool and the sending side of a transfer. Never: overwrites a file there, or leaves a partial one after a
// stop (an abort tells the receiver to drop it).

import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { rawFs } from '../files/raw-fs.ts';
import { readPath } from '../tools/builtin/files.ts';
import { clip, defineTool } from '../tools/builtin/util.ts';
import { resolveDevice } from '../tools/placement.ts';
import { failure, json, type ToolContext } from '../tools/types.ts';
import { WAIT_MS } from '../security/approvals.ts';
import { MAX_FILES, PIECE, pushPieces } from './files/index.ts';
import { afterDrop, type Progress, type Put, type PutAnswer } from './send-resume.ts';

/** `begin` on a PC with an Autark before 0.3.66 may wait for the person's answer there (its old security.otherPcs ask). */
const BEGIN_MS = WAIT_MS + 30_000;

const { open, readdir, stat } = rawFs; // an .asar archive is sent as the file it is (task 3.4.11)

/** Everything in `root`: files and empty folders by their path relative to it ('/' between parts), sorted; at most MAX_FILES files. */
export async function walk(root: string): Promise<{ files: Array<{ rel: string; abs: string }>; empty: string[]; links: number; bytes: number }> {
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

/**
 * Sends one file in pieces (`extra`: its place in a folder); the receiver's path of it. Hashed as it is read – from the
 * start again when a resume goes back – so its last piece carries the sha256 of the whole file.
 */
async function sendPieces(put: Put, file: string, ctx: ToolContext, extra: Record<string, unknown>, progress: Progress): Promise<{ path?: string; bytes: number }> {
  const size = (await stat(file)).size;
  const handle = await open(file, 'r');
  try {
    const raw = async (offset: number, length: number) => {
      const buffer = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return buffer.subarray(0, bytesRead);
    };
    let hash = createHash('sha256');
    let hashed = 0;
    const read = async (offset: number, length: number) => {
      if (offset < hashed) { hash = createHash('sha256'); hashed = 0; }
      while (hashed < offset) {
        const part = await raw(hashed, Math.min(PIECE, offset - hashed));
        if (!part.length) break;
        hash.update(part);
        hashed += part.length;
      }
      const bytes = await raw(offset, length);
      hash.update(bytes);
      hashed += bytes.length;
      return bytes;
    };
    progress.file = 0;
    const sent = await pushPieces<PutAnswer>(size, read, async ({ offset, data, last }) => {
      const answer = await put({ ...extra, offset, dataBase64: data, last, ...(last ? { sha256: hash.copy().digest('hex') } : {}) });
      progress.file = offset + Buffer.byteLength(data, 'base64');
      return answer;
    }, ctx.signal, (error) => afterDrop(ctx, put, progress, error, { resume: true, ...extra }, (at) => {
      if (typeof at.have === 'number') { progress.file = at.have; return { offset: at.have }; }
      if (at.path) return { answer: at };
      throw new WorkforceError('conflict', 'That PC did not say how much of the file it holds.');
    }));
    progress.base += sent.bytes;
    progress.file = 0;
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
  name: 'files.send',
  replaces: { 'devices.send_file': true },
  wire: (args) => ({ name: 'devices.send_file', args: { ...args } }), // a linked PC may still know only this name
  description: 'Sends a file or a folder with everything in it from one linked PC to another. It lands in at, else in the same folder when the other PC has it, else in its inbox; a name already taken gets " (2)". The file is on device and goes to to, so fetching one to this PC is the same call the other way round.',
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['to', 'path'],
    properties: {
      to: { type: 'integer', minimum: 1, description: 'The PC it goes to, by its number in my device list.' },
      path: { type: 'string', minLength: 1, maxLength: 1024 },
      at: { type: 'string', minLength: 1, maxLength: 1024, description: 'An absolute folder there.' },
      device: { description: 'The PC the file is on; default the one I work on.' },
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
    const progress: Progress = { deviceId: target.id, target: target.name, name, total: tree?.bytes ?? info.size, base: 0, file: 0, files: tree?.files.length, sent: 0 };
    /** A call a dropped link may repeat as it is (an empty folder, the end). */
    const again = async (params: Record<string, unknown>) => {
      try { return await put(params); } catch (error) { return afterDrop(ctx, put, progress, error, params, (at) => at); }
    };
    try {
      if (!folder) {
        const sent = await sendPieces(put, source, ctx, {}, progress);
        return json({ ok: true, sentTo: target.name, path: sent.path, bytes: sent.bytes, ...(progress.resumed ? { resumed: progress.resumed } : {}), ...(begun.note ? { note: begun.note } : {}) });
      }
      if (!tree) throw new WorkforceError('conflict', 'The folder could not be read.');
      for (const rel of tree.empty) { ctx.signal.throwIfAborted(); await again({ rel, dir: true }); }
      let bytes = 0;
      for (const file of tree.files) { bytes += (await sendPieces(put, file.abs, ctx, { rel: file.rel }, progress)).bytes; progress.sent++; }
      const done = await again({ done: true });
      return json({
        ok: true, sentTo: target.name, path: done.path ?? begun.landing, files: done.files ?? tree.files.length, bytes,
        ...(tree.links ? { linksNotFollowed: tree.links } : {}), ...(progress.resumed ? { resumed: progress.resumed } : {}), ...(begun.note ? { note: begun.note } : {}),
      });
    } catch (error) {
      await ctx.services.devices.call(target.id, 'files.put', { id, abort: true }).catch(() => undefined);
      throw error;
    }
  },
});
