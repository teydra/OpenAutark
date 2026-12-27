// RPC handlers: uploads (base64 ≤ 25 MB, chunked what the disk has room for, by path for the pane's media tab – on a linked PC when it
// names one, files-path.ts onDevice), file metadata/bytes, and opening files with the OS (owner only).
// Owns: param checks, size caps, the per-runtime chunk-upload sessions, path confinement for
// files.openPath (workspace or data dir, never the CLI account homes; `anywhere`, from the file tab: the whole PC) and named copies of
// blobs for files.open (blobs have no extension, so the OS could not pick an app; bytes still on another of the
// person's PCs are pulled first; an .apk is shown in its folder: it goes to a phone). B-080: an open that fails is that
// failure – no second open in the folder (live 07.11.: an editor that started after 29 s came with an Explorer window).
// files.uploadChunk, files.get, files.read and files.piece (P8: a phone's file in 1 MiB pieces) serve people of the organisation too (point 22, one handler, rpc/actor.ts): a
// person uploads into one of their chats or for their own to-do (people/uploads.ts) and reads only the files they may read.
// 09.12.2026 (22.4.6): files.print – a stored HTML page as the PDF files.write prints of it (host.printPdf, the one print path); a page at a path is stored first (files.uploadPath).
// Never: opens paths outside those roots unasked, opens executables directly (only "show in folder"),
// or reads big files into memory for a client.

import { constants } from 'node:fs';
import { copyFile, mkdir, readdir, realpath, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../../shared/errors.ts';
import { isHtmlFile } from '../../../shared/files/html-page.ts';
import type { FileRef } from '../../../shared/model/system.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { id, input, notFound, num, optBool, optNum, optText, text } from '../params.ts';
import { personOf } from '../actor.ts';
import { roomTake } from '../../calls/topics/speech.ts';
import { checkChatTarget } from '../chat-target.ts';
import { pluginIn } from '../plugin-writes.ts';
import { mayFetchFile, personFileView } from '../../people/access.ts';
import { personUpload } from '../../people/uploads.ts';
import { ChunkUploads, base64Length, decodeBase64, safeFileName } from '../uploads.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { onDevice, TEXT_MAX_BYTES } from './files-path.ts';
import { htmlPage } from '../../files/print-page.ts';
import { checkNetHost } from '../../files/net-hosts.ts';
import { needBlob } from '../../devices/sync/blobs.ts';
import { filePath } from '../../security/rpc-needs.ts';
import { readPiece } from '../../devices/files/index.ts';
import { isInside } from '../../system/paths.ts';

const INLINE_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
/** No limit a file meets: even in a phone's 512 KB chunks it is about 5 TB. */
const CHUNK_INDEX_MAX = 10_000_000;
const READ_DEFAULT_BYTES = 5 * 1024 * 1024;
const READ_MAX_BYTES = 25 * 1024 * 1024;
const OPEN_COPIES_TTL_MS = 24 * 3_600_000;
const SHA256 = /^[a-f0-9]{64}$/;
/** Extensions that run code (or mount/install something) when "opened"; such files are only revealed in their folder. */
const EXECUTABLE = new Set([
  'exe', 'com', 'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'ps1xml', 'psc1', 'vb', 'vbs', 'vbe', 'js', 'jse', 'ws', 'wsf', 'wsc', 'wsh',
  'msi', 'msp', 'mst', 'msc', 'scr', 'hta', 'chm', 'cpl', 'lnk', 'pif', 'reg', 'jar', 'jnlp', 'sh', 'bash', 'zsh', 'command',
  'tool', 'terminal', 'app', 'appref-ms', 'url', 'website', 'scf', 'shb', 'shs', 'inf', 'ins', 'isp', 'gadget', 'application',
  'xbap', 'dll', 'ocx', 'sys', 'drv', 'xll', 'py', 'pyw', 'pyz', 'pyc', 'pl', 'rb', 'appx', 'appxbundle', 'msix', 'msixbundle',
  'appinstaller', 'diagcab', 'settingcontent-ms', 'library-ms', 'search-ms', 'searchconnector-ms', 'iso', 'img', 'vhd', 'vhdx',
  'desktop', 'appimage', 'run', 'pkg', 'mpkg', 'dmg', 'workflow', 'action', 'scpt', 'applescript',
]);
const EXTENSION_FOR: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf', 'video/mp4': 'mp4',
  'video/webm': 'webm', 'audio/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'text/plain': 'txt',
  'text/markdown': 'md', 'application/json': 'json', 'text/csv': 'csv', 'video/quicktime': 'mov', 'audio/mp4': 'm4a',
};

interface FilesState { uploads?: ChunkUploads; sweptAt: number }
const states = new WeakMap<RuntimeServices, FilesState>();
function state(services: RuntimeServices): FilesState {
  let value = states.get(services);
  if (!value) states.set(services, (value = { sweptAt: Number.NEGATIVE_INFINITY }));
  return value;
}

function uploads(services: RuntimeServices): ChunkUploads {
  const s = state(services);
  s.uploads ??= new ChunkUploads({ temp: services.paths.temp, files: services.files, clock: services.clock, log: services.log });
  return s.uploads;
}

function fileOrThrow(services: RuntimeServices, fileId: string): FileRef {
  if (!SHA256.test(fileId)) throw new WorkforceError('bad_request', 'Invalid parameter "id": expected a file id.', { details: { param: 'id' } });
  return services.files.get(fileId) ?? notFound('File', { id: fileId });
}

/**
 * The file `id` names as the caller may read it: the owner and his phones every stored file; a person (point 22) one they
 * may read – an attachment of their chats from their visible time on, an avatar, the company's logo, their own upload (people/access.ts) – else
 * 'not found' with no hint that it exists, under the name they know it by.
 */
function readable(ctx: HandlerContext, params: unknown): FileRef {
  const person = personOf(ctx);
  const ref = fileOrThrow(ctx.services, text(input(params), 'id', { max: 64 }));
  if (!person) return ref;
  if (!mayFetchFile(ctx.services, person.id, ref.id)) notFound('File', { id: ref.id });
  return personFileView(ctx.services.db, person.id, ref);
}

/** Whose upload it is: one in pieces goes on only for the caller who began it. Each plugin is a caller of its own. */
function ownerKey(ctx: HandlerContext): string {
  const plugin = pluginIn(ctx.scope);
  if (plugin !== undefined) return `plugin:${plugin}`;
  return ctx.scope.kind === 'device' ? `device:${ctx.scope.deviceId}` : ctx.scope.kind;
}

/** Extension of the last path segment; Windows ignores trailing dots/spaces ("setup.exe." runs as setup.exe). */
function extensionOf(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/[. ]+$/, '');
  return /\.([A-Za-z0-9_-]{1,32})$/.exec(base)?.[1]?.toLowerCase() ?? '';
}

/** Refuses executables; also checks the part before an NTFS stream suffix ("run.bat::$DATA"). */
function refuseExecutable(name: string, reveal: boolean): void {
  if (reveal) return;
  const base = name.split(/[\\/]/).pop() ?? '';
  for (const extension of [extensionOf(base), extensionOf(base.split(':')[0])]) {
    if (EXECUTABLE.has(extension)) {
      throw new WorkforceError('forbidden', 'This file type can run programs. Use "Show in folder" instead.', { details: { extension } });
    }
  }
}

/** macOS `open` runs an extensionless Unix executable in Terminal: such files are only revealed. */
async function refuseExecutableMode(target: string, reveal: boolean): Promise<void> {
  if (reveal || process.platform === 'win32' || extensionOf(target)) return;
  const info = await stat(target).catch(() => undefined);
  if (info?.isFile() && (info.mode & 0o111) !== 0) {
    throw new WorkforceError('forbidden', 'This file can run as a program. Use "Show in folder" instead.');
  }
}

async function real(value: string): Promise<string> {
  try { return await realpath(value); } catch { return path.resolve(value); }
}

/** Resolves a path for files.openPath: must exist inside workspace or data, not in account homes. */
async function confinedPath(services: RuntimeServices, requested: string, anywhere: boolean): Promise<string> {
  if (!path.isAbsolute(requested)) throw new WorkforceError('bad_request', 'Invalid parameter "path": expected an absolute path.', { details: { param: 'path' } });
  let target: string;
  try { target = await realpath(requested); } catch { throw new WorkforceError('not_found', 'This file no longer exists.'); }
  if (anywhere) return target; // the person's own file tab, which reaches the whole PC (files-path.ts)
  const [workspace, data, accounts] = await Promise.all([real(services.paths.workspace), real(services.paths.data), real(services.paths.accounts)]);
  if (isInside(accounts, target)) throw new WorkforceError('forbidden', 'Account folders cannot be opened from here.');
  if (!isInside(workspace, target) && !isInside(data, target)) throw new WorkforceError('forbidden', 'Only files in the workspace or the app data folder can be opened.');
  return target;
}

/** The name of the named copy: the stored name made safe, plus an extension from the mime type. */
function copyName(file: FileRef): string {
  const name = safeFileName(file.name);
  return !extensionOf(name) && EXTENSION_FOR[file.mime] ? `${name}.${EXTENSION_FOR[file.mime]}` : name;
}

/** A copy of the blob under <temp>/open/<id>/<name> so the OS sees the real name and type. */
async function namedCopy(services: RuntimeServices, file: FileRef, name: string): Promise<string> {
  const root = path.join(services.paths.temp, 'open');
  const dir = path.join(root, file.id.slice(0, 16));
  const target = path.join(dir, name);
  try {
    if ((await stat(target)).size === file.size) return target;
  } catch { /* not copied yet */ }
  // Rows travel between the person's PCs before the bytes (devices/sync/blobs.ts): fetch them like every other reader.
  const blob = services.files.path(file.id);
  if (!(await stat(blob).catch(() => undefined)) && !(await needBlob(services, file.id).catch(() => false))) {
    throw new WorkforceError('unavailable', 'This file is still on your other PC, which is not reachable right now.');
  }
  await mkdir(dir, { recursive: true });
  // A copy (copy-on-write where the file system supports it), never a hard link: an editor
  // saving in place must not change the content-addressed blob.
  await copyFile(blob, target, constants.COPYFILE_FICLONE);
  void sweepOpenCopies(services, root, dir);
  return target;
}

/** Removes named copies older than a day (at most once per hour). */
async function sweepOpenCopies(services: RuntimeServices, root: string, keep: string): Promise<void> {
  const s = state(services);
  const now = Date.now(); // file mtimes are wall-clock times
  if (now - s.sweptAt < 3_600_000) return;
  s.sweptAt = now;
  try {
    for (const entry of await readdir(root)) {
      const dir = path.join(root, entry);
      if (dir === keep) continue;
      const info = await stat(dir).catch(() => undefined);
      if (info && now - info.mtimeMs > OPEN_COPIES_TTL_MS) await rm(dir, { recursive: true, force: true });
    }
  } catch (error) {
    services.log.debug('open copies cleanup skipped', { error: String(error) });
  }
}

export function register(table: HandlerTable): void {
  table.add('files.upload', { agent: 'open', params: {
    type: 'object',
    properties: {
      name: { type: ['string', 'null'], maxLength: 200 },
      mime: { type: ['string', 'null'], maxLength: 120 },
      dataBase64: { type: ['string', 'null'] },
    },
  } }, async (params, ctx) => {
    const o = input(params);
    const name = text(o, 'name', { max: 200 });
    const dataBase64 = text(o, 'dataBase64', { max: base64Length(INLINE_UPLOAD_MAX_BYTES) + 4, allowEmpty: true });
    const bytes = decodeBase64(dataBase64, 'dataBase64');
    if (bytes.length > INLINE_UPLOAD_MAX_BYTES) throw new WorkforceError('bad_request', 'Files sent this way can be at most 25 MB. Use a chunked upload.');
    return ctx.services.files.put(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), name, optText(o, 'mime', { max: 120 }));
  });

  table.add('files.uploadChunk', { agent: 'open', person: 'member', params: {
    type: 'object',
    description: 'chunked upload for recordings/large files (chunks ≤ 4 MB, base64). Chunks of one `uploadId` (prefix \'up\') arrive in `index` order; the call with `final: true` stores the joined bytes and returns the FileRef. Intermediate calls return `{ re…',
    properties: {
      uploadId: { type: ['string', 'null'], maxLength: 64 },
      index: { type: ['integer', 'null'], minimum: 0, maximum: CHUNK_INDEX_MAX },
      dataBase64: { type: ['string', 'null'] },
      final: { type: ['boolean', 'null'] },
      name: { type: ['string', 'null'], maxLength: 200 },
      mime: { type: ['string', 'null'], maxLength: 120 },
      size: { type: ['integer', 'null'], minimum: 0 },
      conversationId: { type: ['string', 'null'] },
      chatRef: { type: ['string', 'null'] },
    },
  } }, async (params, ctx) => {
    const o = input(params);
    const chunk = {
      uploadId: text(o, 'uploadId', { max: 64 }), index: num(o, 'index', { min: 0, max: CHUNK_INDEX_MAX }),
      dataBase64: text(o, 'dataBase64', { max: base64Length(4 * 1024 * 1024) + 4, allowEmpty: true }),
      final: optBool(o, 'final') ?? false, name: text(o, 'name', { max: 200 }), size: optNum(o, 'size', { min: 0 }),
    };
    // Unbound owner uploads are standalone. A person's upload without a chat is for their own to-do.
    const chatRef = params.chatRef;
    const conversationId = o.conversationId === undefined || (ctx.scope.kind !== 'person' && chatRef === undefined) ? '' : id(o, 'conversationId');
    if (ctx.scope.kind === 'person') return personUpload(ctx.services, ctx.scope, { ...chunk, conversationId, chatRef });
    checkChatTarget(ctx.services, conversationId, chatRef);
    const result = await uploads(ctx.services).chunk({ ...chunk, conversationId, chatRef, mime: optText(o, 'mime', { max: 120 }), owner: ownerKey(ctx) });
    checkChatTarget(ctx.services, conversationId, chatRef);
    if (chatRef && result.file && chunk.name === 'Utterance.wav') roomTake(ctx.signal, conversationId, chatRef, result.file.id);
    return result;
  });

  // A media tab by path – on the phone too (its pane is the PC's, on a secure transport like the file tab); B-076:
  // `device` names the linked PC the file is on.
  table.add('files.uploadPath', { agent: filePath('read'), secure: true, params: {
    type: 'object',
    description: 'the owner and the phone (\'manage\'); B-076 `device`: a linked PC\'s file',
    properties: {
      path: { type: ['string', 'null'] }, device: { type: ['string', 'null'] },
      conversationId: { type: 'string', maxLength: 128 }, chatRef: { type: 'string', maxLength: 128 },
    },
  } }, async (params, ctx) => {
    const check = () => {
      if (params.conversationId !== undefined || params.chatRef !== undefined) {
        checkChatTarget(ctx.services, params.conversationId ?? '', params.chatRef ?? '');
      }
    };
    check();
    const file = await onDevice(ctx, params, 'store', async (o) => {
      const requested = text(o, 'path', { max: 4096 });
      if (!path.isAbsolute(requested)) throw new WorkforceError('bad_request', 'Invalid parameter "path": expected an absolute path.', { details: { param: 'path' } });
      check();
      return ctx.services.files.putPath(requested);
    }) as FileRef;
    check();
    return file;
  });

  table.add('files.get', { agent: 'open', person: 'member', params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 64 } } } }, (params, ctx) => readable(ctx, params));

  table.add('files.read', { agent: 'open', person: 'member', params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 64 }, maxBytes: { type: ['integer', 'null'], minimum: 1 } } } }, async (params, ctx) => {
    const file = readable(ctx, params);
    const maxBytes = optNum(input(params), 'maxBytes', { min: 1, max: READ_MAX_BYTES }) ?? READ_DEFAULT_BYTES;
    if (file.size > maxBytes) {
      throw new WorkforceError('bad_request', 'This file is too large to send here.', { details: { size: file.size, maxBytes } });
    }
    const bytes = await ctx.services.files.read(file.id);
    return { dataBase64: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'), mime: file.mime };
  });

  // identity-sync P8: a phone reads a stored file in pieces of at most 1 MiB over its link (one frame each, the file
  // engine's PIECE) – the same files and rules as files.read, past its one-frame limit.
  table.add('files.piece', { agent: 'open', person: 'member', params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 64 }, offset: { type: ['integer', 'null'], minimum: 0 } } } }, async (params, ctx) => {
    const file = readable(ctx, params);
    const offset = optNum(input(params), 'offset', { min: 0, max: Number.MAX_SAFE_INTEGER }) ?? 0;
    const piece = await readPiece(await ctx.services.files.local(file.id), offset);
    if (!piece) notFound('File', { id: file.id });
    return { ...piece, mime: file.mime };
  });
  table.add('files.open', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'owner scope',
    properties: { id: { type: ['string', 'null'], maxLength: 64 }, reveal: { type: ['boolean', 'null'] } },
  } }, async (params, ctx) => {
    const o = input(params);
    const file = fileOrThrow(ctx.services, text(o, 'id', { max: 64 }));
    const name = copyName(file);
    // APKs go to a phone. Windows reports success even when it merely opens its app chooser.
    const reveal = (optBool(o, 'reveal') ?? false) || extensionOf(name) === 'apk';
    // Both names are checked: the OS acts on the copy's name, which safeFileName may have changed.
    refuseExecutable(file.name, reveal);
    refuseExecutable(name, reveal);
    // B-080: one open; showing it in its folder is the client's own choice (reveal: the message menu's "Show … in folder").
    await ctx.services.host.openPath(await namedCopy(ctx.services, file, name), reveal);
    return { ok: true };
  });

  // 09.12.2026 (22.4.6): Print of a page (a chat attachment, or a file at a path stored first): the PDF is stored and the caller shows it,
  // where Chromium's viewer prints. Owner scope on a secure transport like files.open; a readable stored HTML page up to the Media tab's text limit.
  table.add('files.print', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'owner scope: the PDF of a stored HTML page (as files.write prints it: A4 unless the page sets its own size), stored under its name',
    properties: { id: { type: ['string', 'null'], maxLength: 64 } },
  } }, async (params, ctx) => {
    const file = readable(ctx, params);
    if (!isHtmlFile(file.mime, file.name)) throw new WorkforceError('conflict', 'This file is not a web page (.html) that can be printed.');
    if (file.size > TEXT_MAX_BYTES) throw new WorkforceError('bad_request', 'This page is too large to print.', { details: { size: file.size, max: TEXT_MAX_BYTES } });
    if (!ctx.services.host.printPdf) throw new WorkforceError('unavailable', 'This PC cannot print pages: it runs without its window.');
    const name = path.basename(file.name).replace(/\.[^.]*$/, '') || 'page';
    const page = new TextDecoder('utf-8').decode(await ctx.services.files.read(file.id));
    return ctx.services.files.put(await ctx.services.host.printPdf(htmlPage(page, name)), `${name}.pdf`, 'application/pdf');
  });

  table.add('files.openPath', { agent: filePath('read'), secure: true, params: {
    type: 'object',
    description: 'open a deliverable by its workspace path (`file` block: Open / Show in folder). Owner scope.',
    properties: { path: { type: ['string', 'null'], maxLength: 4096 }, reveal: { type: ['boolean', 'null'] }, anywhere: { type: ['boolean', 'null'] } },
  } }, async (params, ctx) => {
    const o = input(params);
    const reveal = optBool(o, 'reveal') ?? false;
    const requested = text(o, 'path', { max: 4096 });
    checkNetHost(ctx.services.db, requested); // 20.11.2026: another computer's share only once the person confirmed its host
    const target = await confinedPath(ctx.services, requested, optBool(o, 'anywhere') ?? false);
    checkNetHost(ctx.services.db, target); // a link on this PC that leads there
    refuseExecutable(target, reveal);
    await refuseExecutableMode(target, reveal);
    await ctx.services.host.openPath(target, reveal);
    return { ok: true };
  });
}
