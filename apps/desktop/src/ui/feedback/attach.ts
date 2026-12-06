// R42 (the owner: the feedback form takes any file, not only photos): what the form's + picked, sorted. An image the
// page can open becomes a photo to paint on (bridge.ts pickedImage: scaled and re-encoded, no metadata); any other file –
// a log, a PDF, a ZIP, an SVG, an image this page cannot open – joins the draft as it is (draft.ts addFile), bounded by
// FEEDBACK_FILES_MAX and FEEDBACK_FILE_BYTES_MAX together. A file past the limit is never read: the form says its size and
// the limit (draft.ts fileProblem) and keeps everything else that fit.
// Owns: sorting picked files and reading a file's bytes. Never: sends anything or keeps a file past the draft.

import { pickedImage } from './bridge.ts';
import { addFile, addPhotos, feedbackDraft, fileProblem, photoRoom } from './draft.ts';
import type { DraftFile } from './draft.ts';
import { FEEDBACK_IMAGES_MAX } from '../../shared/model/feedback-delivery.ts';

/** Images the form opens and paints on (SVG is a file: it is code, not pixels). */
const PHOTO_TYPE = /^image\/(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i;
const PHOTO_NAME = /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i;

/** Whether a picked file goes as a photo (pure): a raster image by its type, or by its name when the type is unknown. */
export function isPhotoFile(file: { name: string; type: string }): boolean {
  return file.type ? PHOTO_TYPE.test(file.type) : PHOTO_NAME.test(file.name);
}

/** Bytes as base64 (chunked: no call-stack limit on a long file). */
export function base64Of(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/** A picked file as a draft file (its bytes read once). */
export async function readFile(file: File): Promise<Omit<DraftFile, 'id'>> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { name: file.name || 'file', mime: file.type || 'application/octet-stream', size: bytes.length, base64: base64Of(bytes) };
}

export interface AttachDeps {
  image(file: File): Promise<string>;
  read(file: File): Promise<Omit<DraftFile, 'id'>>;
}

const DEFAULT_DEPS: AttachDeps = { image: pickedImage, read: readFile };

/**
 * Adds what was picked to the draft, in order: photos while there is room, every other file while it fits (an image this
 * page cannot open goes as a file). Answers the first reason something stayed out, or null when all of it joined.
 */
export async function attachPicked(files: readonly File[], deps: AttachDeps = DEFAULT_DEPS): Promise<string | null> {
  let problem: string | null = null;
  const note = (text: string) => { problem ??= text; };
  const asFile = async (file: File) => {
    const why = fileProblem(file, feedbackDraft.peek());
    if (why) { note(why); return; }
    addFile(await deps.read(file));
  };
  for (const file of files) {
    if (!isPhotoFile(file)) { await asFile(file); continue; }
    if (!photoRoom(feedbackDraft.peek())) { note(`A report carries at most ${FEEDBACK_IMAGES_MAX} images.`); continue; }
    let src: string | undefined;
    try { src = await deps.image(file); } catch { await asFile(file); continue; } // e.g. HEIC on a computer: it goes as it is
    addPhotos([src]);
  }
  return problem;
}
