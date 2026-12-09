// A picture on the person's Google Antigravity login: one headless run (cli.ts) whose model has the image tool alone,
// from words only – a file of this PC handed in as a reference picture would leave the PC, so the CLI empties that
// argument before the tool runs (the run's guard; the stream does not name it, and a step that does is not allowed).
// The image is read from the CLI's folder of that conversation, which cli.ts removes afterwards. Plan quota, no USD.
// Owns: the ask and reading the one image back. Never: picks itself (models/functions.ts does) or stores the file.

import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeServices } from '../../contracts.ts';
import type { Account } from '../../../shared/model/providers.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { sizeLine } from '../../media/codex-image.ts';
import { GENERATED_MAX_BYTES, imageMime } from '../../media/generate-http.ts';
import type { Generated, GenerationRequest } from '../../media/providers/types.ts';

export const AGY_IMAGE_MS = 120_000;
const EXTENSION: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const AGENT = {
  name: 'autark-picture', tools: ['generate_image'],
  instructions: 'I make exactly one image with my image generation tool and then reply with one short sentence.',
};

/** A reference picture or another path among the tool's arguments. */
const namesFile = (parameters: Record<string, unknown>) =>
  Object.entries(parameters).some(([key, value]) => /path/i.test(key) && (Array.isArray(value) ? value.length > 0 : Boolean(value)));

/** The newest picture the conversation's folder holds (a real file inside it, within the size cap). */
async function madeImage(brain: string): Promise<Generated> {
  const root = await realpath(brain).catch(() => undefined);
  const names = root ? await readdir(root) : [];
  const found: Array<{ file: string; at: number }> = [];
  for (const name of names.filter((entry) => /\.(png|jpe?g|webp)$/i.test(entry))) {
    const file = await realpath(path.join(root!, name));
    const info = await stat(file);
    if (path.dirname(file) === root && info.isFile() && info.size <= GENERATED_MAX_BYTES.image) found.push({ file, at: info.mtimeMs });
  }
  const newest = found.sort((a, b) => b.at - a.at)[0];
  if (!newest) throw new WorkforceError('unavailable', 'Google Antigravity made no image. Try a plainer description.');
  const bytes = await readFile(newest.file);
  const mime = imageMime(bytes);
  if (!mime) throw new WorkforceError('unavailable', 'Google Antigravity returned data that is not a PNG, JPEG or WebP image.');
  return { bytes, mime, extension: EXTENSION[mime] };
}

export async function agyImage(s: Partial<Pick<RuntimeServices, 'agy'>>, _account: Account, request: Pick<GenerationRequest, 'prompt' | 'size'>, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Generated & { model: string }> {
  const made = await s.agy!({
    agent: AGENT,
    prompt: `I make exactly one image with my image generation tool.${sizeLine(request.size)} Prompt: ${request.prompt}`,
    timeoutMs: options.timeoutMs ?? AGY_IMAGE_MS,
    signal: options.signal,
    // no reference files, and a file name of ours (one of the model's choosing could be a path)
    guard: { matcher: 'generate_image', args: () => ({ ImagePaths: [], ImageName: 'picture' }) },
    allows: (tool, parameters) => tool === 'generate_image' && !namesFile(parameters),
  }, ({ brain }) => madeImage(brain));
  return { ...made, model: 'antigravity:generate_image' };
}
