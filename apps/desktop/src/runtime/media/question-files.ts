// The stored files one question to a model is about (the task router's pick: it must see a task's pictures and documents,
// not only their names), small enough for a quick answer: documents (PDF, Office, text) as their text, pictures as the copy
// a model takes (vision-image.ts), both cut to QUESTION_FILES. What stays out, or cannot be read, is said in a line, so the
// model knows it is there. Every way a question goes uses this one selection: the ChatGPT plan's lean call
// (engines/lean-codex.ts) and any other helper model (decision/engine-runner.ts).
// Owns: which files go, and these limits. Never: calls a model, knows a provider's format, or lets a stored secret through.

import { stat } from 'node:fs/promises';
import type { RuntimeServices } from '../contracts.ts';
import { visionInputs, type VisionItem, type VisionServices } from './vision-image.ts';

export const QUESTION_FILES = { images: 4, documents: 4, documentChars: 6_000, allDocumentChars: 16_000, imageBytes: 8 * 1024 * 1024 };
/**
 * The longest a question waits for smaller copies of its pictures, and never over a quarter of its own time; then a picture
 * up to 2000 px goes as it is. A copy only saves tokens and is usually quick; on a PC short of memory it ran into its 20 s
 * and took the router's whole time, so no request was ever sent (08.12.2026).
 */
export const QUESTION_IMAGE_MS = 4_000;

export type QuestionFileServices = VisionServices & Pick<RuntimeServices, 'secrets'>;

/**
 * The files (ids) as parts of a question that may take `totalMs`: documents first, then the pictures. `sees` false: the
 * model has no eyes, so a picture is only named.
 */
export async function questionFiles(s: QuestionFileServices, ids: readonly string[], totalMs: number, sees = true): Promise<VisionItem[]> {
  const parts: VisionItem[] = [];
  const images: Array<{ path: string; mime: string }> = [];
  let documents = 0;
  let chars = QUESTION_FILES.allDocumentChars;
  const line = (text: string) => parts.push({ type: 'text', text: s.secrets.redact(text) });
  for (const id of ids) {
    const file = s.files.get(id);
    if (!file) continue;
    const name = JSON.stringify(file.name);
    if (file.mime.startsWith('image/')) {
      if (!sees) { line(`(Picture ${name} is attached, I cannot see pictures.)`); continue; }
      if (images.length >= QUESTION_FILES.images) { line(`(Picture ${name} is attached too, not shown here.)`); continue; }
      try { images.push({ path: await s.files.local(id), mime: file.mime }); } catch { line(`(Picture ${name} is attached, its bytes are not here.)`); }
      continue;
    }
    const room = Math.min(QUESTION_FILES.documentChars, chars);
    if (documents >= QUESTION_FILES.documents || room <= 0) { line(`(File ${name} is attached too, not shown here.)`); continue; }
    let text: string | undefined;
    try { text = await s.files.text(id, room + 1); } catch { /* locked or broken: named below */ }
    if (!text?.trim()) { line(`(File ${name} (${file.mime}) is attached, its content is not readable here.)`); continue; }
    documents++;
    chars -= Math.min(text.length, room);
    line(`Document ${name}:\n${text.slice(0, room)}${text.length > room ? '\n(cut here)' : ''}`);
  }
  const wait = Math.min(QUESTION_IMAGE_MS, Math.ceil(totalMs / 4));
  for (const image of images.length ? await visionInputs(s, images, wait) : []) {
    if (image.type === 'text') { line(image.text); continue; }
    const bytes = await stat(image.path).then((found) => found.size, () => undefined);
    if (bytes === undefined) line('(One attached picture could not be read.)');
    else if (bytes > QUESTION_FILES.imageBytes) line('(One attached picture is too large to show here.)');
    else parts.push(image);
  }
  return parts;
}
