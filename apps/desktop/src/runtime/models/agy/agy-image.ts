// A picture on the person's Google Antigravity login: one headless run (cli.ts) whose model has the image tool alone,
// from words only – a file of this PC handed in as a reference picture would leave the PC, so the CLI empties that
// argument before the tool runs (the run's guard; the stream does not name it, and a step that does is not allowed).
// The proof is per run, not per CLI version (it updates itself): each run names its picture with a fresh name nobody
// could guess (`autark-<hex>`), set by the same guard that empties ImagePaths. A picture whose file carries that name
// shows the guard's overwrite took effect in that very run; any other picture is not used.
// The image is read from the CLI's folder of that conversation, which cli.ts removes afterwards. Plan quota, no USD.
// Owns: the ask, the run's name and reading the one image back. Never: picks itself (models/functions.ts does) or stores the file.

import { randomUUID } from 'node:crypto';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeServices } from '../../contracts.ts';
import type { Account } from '../../../shared/model/providers.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { sizeLine } from '../../media/codex-image.ts';
import { GENERATED_MAX_BYTES, imageMime } from '../../media/generate-http.ts';
import type { Generated, GenerationRequest } from '../../media/providers/types.ts';
import { AGY_NAME } from './cli.ts';

export const AGY_IMAGE_MS = 120_000;
const EXTENSION: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const AGENT = {
  name: 'autark-picture', tools: ['generate_image'],
  instructions: 'I make exactly one image with my image generation tool and then reply with one short sentence.',
};

/** A reference picture or another path among the tool's arguments. */
const namesFile = (parameters: Record<string, unknown>) =>
  Object.entries(parameters).some(([key, value]) => /path/i.test(key) && (Array.isArray(value) ? value.length > 0 : Boolean(value)));

/** This run's picture name: fresh and unguessable, so a file that carries it was named by our guard in this run. */
const pictureName = () => `autark-${randomUUID().replaceAll('-', '').slice(0, 16)}`;

/** The picture of this run (a real file inside the conversation's folder, named `name` (the tool may add `_<n>`), within the size cap). */
async function madeImage(brain: string, name: string): Promise<Generated> {
  const root = await realpath(brain).catch(() => undefined);
  const entries = root ? await readdir(root) : [];
  const ours = new RegExp(`^${name}(_\\d+)?$`); // the tool may number its file
  const pictures = entries.filter((item) => /\.(png|jpe?g|webp)$/i.test(item));
  const found: Array<{ file: string; at: number }> = [];
  for (const entry of pictures) {
    if (!ours.test(path.parse(entry).name)) continue;
    const file = await realpath(path.join(root!, entry));
    const info = await stat(file);
    if (path.dirname(file) === root && info.isFile() && info.size <= GENERATED_MAX_BYTES.image) found.push({ file, at: info.mtimeMs });
  }
  const newest = found.sort((a, b) => b.at - a.at)[0];
  if (!pictures.length) throw new WorkforceError('unavailable', `${AGY_NAME} made no image. Try a plainer description.`);
  if (!newest) throw new WorkforceError('unavailable', `${AGY_NAME} did not keep to Autark's limits, so its result is not used.`);
  const bytes = await readFile(newest.file);
  const mime = imageMime(bytes);
  if (!mime) throw new WorkforceError('unavailable', `${AGY_NAME} returned data that is not a PNG, JPEG or WebP image.`);
  return { bytes, mime, extension: EXTENSION[mime] };
}

export async function agyImage(s: Partial<Pick<RuntimeServices, 'agy'>>, _account: Account, request: Pick<GenerationRequest, 'prompt' | 'size'>, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Generated & { model: string }> {
  const name = pictureName();
  const made = await s.agy!({
    agent: AGENT,
    prompt: `I make exactly one image with my image generation tool.${sizeLine(request.size)} Prompt: ${request.prompt}`,
    timeoutMs: options.timeoutMs ?? AGY_IMAGE_MS,
    signal: options.signal,
    // no reference files, and a file name of ours (the model's own choice could be a path)
    guard: { matcher: 'generate_image', args: () => ({ ImagePaths: [], ImageName: name }) },
    allows: (tool, parameters) => tool === 'generate_image' && !namesFile(parameters),
  }, ({ brain }) => madeImage(brain, name));
  return { ...made, model: 'antigravity:generate_image' };
}
