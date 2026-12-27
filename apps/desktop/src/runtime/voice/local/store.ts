// B-047 D14: a speech model lives in <data>/models/speech/<id>. Its manifest names either the
// current set of pinned files or a supported earlier archive. Every required file must also exist.
// Owns: paths, manifest identity and installed check. Never: downloads, deletes or loads a model.

import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { LocalSpeechModel } from '../../../shared/model/local-speech-models.ts';

export const MANIFEST = '.installed.json';

/** <data>/models/speech – every local speech model's parent folder. */
export const speechRoot = (dataDir: string) => path.join(dataDir, 'models', 'speech');

/** The folder of one model. */
export const modelDir = (dataDir: string, model: Pick<LocalSpeechModel, 'id'>) => path.join(speechRoot(dataDir), model.id);

/** Resumable downloads (.part was a file before fixed revisions) and the old unpack path. */
export const partFile = (dataDir: string, model: Pick<LocalSpeechModel, 'id'>) => path.join(speechRoot(dataDir), `.${model.id}.part`);
export const unpackDir = (dataDir: string, model: Pick<LocalSpeechModel, 'id'>) => path.join(speechRoot(dataDir), `.${model.id}.unpack`);

const nonEmpty = (file: string): boolean => {
  try { const info = statSync(file); return info.isFile() && info.size > 0; } catch { return false; }
};

// Single-file manifests keep their original SHA-256. For a set, bind every name to its expected content.
export function modelHash(model: LocalSpeechModel): string {
  const { parts } = model.download;
  if (parts.length === 1) return parts[0].sha256;
  return createHash('sha256').update(JSON.stringify(parts.map(({ file, sha256 }) => [file, sha256]))).digest('hex');
}

export const pendingDir = (dataDir: string, model: LocalSpeechModel) => path.join(partFile(dataDir, model), modelHash(model));

/** Only an installed copy may match an earlier archive. */
export function isInstalled(dataDir: string, model: LocalSpeechModel): boolean {
  const dir = modelDir(dataDir, model);
  try {
    const manifest = JSON.parse(readFileSync(path.join(dir, MANIFEST), 'utf8')) as { id?: unknown; sha256?: unknown };
    const valid: readonly unknown[] = [modelHash(model), ...(model.download.earlier ?? [])];
    if (manifest.id !== model.id || !valid.includes(manifest.sha256)) return false;
  } catch { return false; }
  return model.files.every((file) => nonEmpty(path.join(dir, file)));
}
