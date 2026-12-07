// The company picture on disk: <data>/company-picture.md, one file that every run of the digest (router/digest.ts)
// replaces whole. Its first line is a comment the digest reads back – when it looked last, up to which moment the
// chats are in it, which model wrote it – and the rest is the picture itself.
// Owns: this format and where the file is. Never: collects, calls a model or decides when to write.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT_PICTURE } from '../root/layout.ts';
import { writeAtomic } from '../root/text-doc.ts';

/** The most characters of a picture: the router takes this much of it (router/context.ts). */
export const PICTURE_MAX = 4000;
/** A picture not looked at for this long says too little about now: it is neither read nor built on. */
export const PICTURE_STALE_MS = 48 * 3_600_000;

export interface Picture {
  /** The picture itself (Markdown). */
  text: string;
  /** When the digest last looked (ms). */
  at: number;
  /** Chat lines and task changes up to this moment are in the picture (ms). */
  through: number;
  /** The model that wrote the text. */
  model: string;
}

const HEAD = /^<!-- company picture · looked (\S+) · through (\d+) · model (\S+) -->\n/;

export const pictureFile = (data: string): string => path.join(data, ROOT_PICTURE);

export function formatPicture(picture: Picture): string {
  return `<!-- company picture · looked ${new Date(picture.at).toISOString()} · through ${picture.through} · model ${picture.model.replace(/\s+/g, '-') || '-'} -->\n${picture.text.trim()}\n`;
}

export function parsePicture(content: string): Picture | undefined {
  const unix = content.replace(/\r\n?/g, '\n');
  const head = HEAD.exec(unix);
  const at = head ? Date.parse(head[1]) : Number.NaN;
  const text = head ? unix.slice(head[0].length).trim() : '';
  return head && Number.isFinite(at) && text ? { text, at, through: Number(head[2]), model: head[3] } : undefined;
}

/** The stored picture; undefined when there is none or the file is not one. */
export function loadPicture(data: string): Picture | undefined {
  try { return parsePicture(readFileSync(pictureFile(data), 'utf8')); } catch { return undefined; }
}

export function storePicture(data: string, picture: Picture): void {
  writeAtomic(pictureFile(data), formatPicture(picture));
}
