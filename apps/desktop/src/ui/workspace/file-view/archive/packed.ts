// An archive can stand for a document. Choose what belongs on screen before falling back to a list of files.
// Owns: the choice, Apple previews, comic page order and single compressed files. Never: executes a package or opens a path.

import { mimeForPath, sniffBinary } from '../../../../shared/files/mime.ts';
import { Zip, ZIP_VIEW_LIMITS } from '../unzip.ts';
import { CannotShow, extOf, type ViewFile } from '../view-file.ts';
import { nested, remaining } from './budget.ts';
import { sideFile, type Archive } from './rows.ts';
import { gunzip, isTar, parseTar } from './tar.ts';

type Packed =
  | { kind: 'listing'; archive: Archive }
  | { kind: 'comic'; zip: Zip; pages: string[] }
  | { kind: 'preview' | 'single'; file: ViewFile };

const unsupported = () => new CannotShow('This kind of archive needs another app.');
const missing = () => new CannotShow('There is no saved preview in this document.');
const signature = (bytes: Uint8Array, start: number[]) => start.every((byte, i) => byte === bytes[i]);

async function preview(zip: Zip, left: number): Promise<ViewFile> {
  const names = new Map(Array.from(zip.items.keys(), (path) => [path.toLowerCase(), path]));
  for (const path of ['quicklook/preview.pdf', 'preview.jpg', 'preview.png', 'quicklook/thumbnail.jpg', 'quicklook/thumbnail.png', 'preview-web.jpg', 'preview-micro.jpg']) {
    const name = names.get(path);
    if (!name) continue;
    if ((zip.items.get(name)?.size ?? 0) > left) throw new CannotShow('The preview is too large to show here.');
    const bytes = await zip.read(name);
    if (!bytes) continue;
    const mime = sniffBinary(bytes);
    if (mime !== (path.endsWith('.pdf') ? 'application/pdf' : mimeForPath(name))) continue;
    return { name, mime, blob: new Blob([bytes], { type: mime }) };
  }
  throw missing();
}

const collator = new Intl.Collator(undefined, { numeric: true });

export async function parseArchive(bytes: Uint8Array<ArrayBuffer>, file: ViewFile): Promise<Packed> {
  const ext = extOf(file.name);
  const type = file.mime.toLowerCase().split(';')[0].trim();
  if (['rar', '7z'].includes(ext) || signature(bytes, [82, 97, 114, 33, 26, 7]) || signature(bytes, [55, 122, 188, 175, 39, 28])) throw unsupported();
  if (signature(bytes, [31, 139]) || ext === 'gz' || ext === 'tgz') {
    const tar = /(?:\.tar\.gz|\.tgz)$/i.test(file.name);
    const raw = await gunzip(bytes, Math.min(remaining(file), tar ? ZIP_VIEW_LIMITS.totalBytes : ZIP_VIEW_LIMITS.entryBytes));
    if (tar || isTar(raw)) return { kind: 'listing', archive: parseTar(raw) };
    // A second layer of gzip is not automatically opened in turn.
    if (signature(raw, [31, 139])) throw unsupported();
    const name = file.name.replace(/\.gz$/i, '') || 'File';
    const mime = sniffBinary(raw) ?? mimeForPath(name);
    return { kind: 'single', file: nested(file, { name, mime, blob: new Blob([raw], { type: mime }) }) };
  }
  if (ext === 'tar' || isTar(bytes)) return { kind: 'listing', archive: parseTar(bytes) };
  if (['pages', 'numbers', 'key'].includes(ext) || type.startsWith('application/vnd.apple.')) {
    if (!signature(bytes, [80, 75])) throw missing();
    return { kind: 'preview', file: nested(file, await preview(new Zip(bytes), remaining(file))) };
  }
  const zip = new Zip(bytes);
  if (ext === 'cbz' || type === 'application/vnd.comicbook+zip') {
    const pages = Array.from(zip.items.keys()).filter((name) => !sideFile(name) && /\.(?:png|jpe?g|gif|webp|avif|bmp)$/i.test(name));
    if (!pages.length) throw new CannotShow('There are no pictures here that Autark can show.');
    if (pages.length > 2000) throw new CannotShow('It has too many pages to show here.');
    return { kind: 'comic', zip, pages: pages.sort(collator.compare) };
  }
  return { kind: 'listing', archive: zip };
}
