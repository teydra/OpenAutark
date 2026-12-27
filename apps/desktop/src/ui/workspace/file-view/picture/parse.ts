// A picture's ending is a hint: phones and scanners also write a JPEG into a file called .heic or .tif.
// Owns: which reader a picture's own first bytes ask for. Never: decodes one.
import { viewByBytes, type ViewFile } from '../view-file.ts';
import type { Bytes } from './bounds.ts';
import { photo } from './heif.ts';
import type { Picture } from './paint.ts';
import { scans } from './tiff.ts';

/** The pages of a scan or a photo; null for a picture the page draws itself, whatever the file is called. */
export function pagesOf(bytes: Bytes, file: ViewFile): Picture[] | null {
  if (viewByBytes(bytes) === 'image') return null;
  if (bytes[0] === 73 || bytes[0] === 77) return scans(bytes).map((scan) => ({ scan }));
  return [{ ...photo(bytes), blob: file.blob }];
}
