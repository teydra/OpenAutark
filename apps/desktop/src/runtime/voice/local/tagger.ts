// ensureTagger(): the audio tagger (AUDIO_TAGGER, download only) once, on demand – media/sounds.ts asks for it.
// 17.12.2026 (CEO): nothing here or anywhere downloads a speech model by itself on a PC; a speech-to-text model comes
// only when the person picks it in Settings › Models or an AI pulls it (voice.pullLocal).
// Owns: ensureTagger. Never: downloads a speech-to-text model or changes a setting.

import type { RuntimeServices } from '../../contracts.ts';
import { AUDIO_TAGGER, type LocalSpeechModel } from '../../../shared/model/local-speech-models.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { installModel, type DownloadFetch } from './download.ts';
import { isInstalled } from './store.ts';

/**
 * B-058: the audio tagger downloaded once (download only, no setting) – for media/sounds.ts and the abilities
 * overview; 'voice.pull' events (id 'ced-mini', auto) while it loads. Resolves with the installed model.
 */
export async function ensureTagger(s: Pick<RuntimeServices, 'paths' | 'bus'>, options: { fetch?: DownloadFetch } = {}): Promise<LocalSpeechModel> {
  const dataDir = s.paths.data;
  if (isInstalled(dataDir, AUDIO_TAGGER)) return AUDIO_TAGGER;
  const total = AUDIO_TAGGER.download.bytes;
  const emit = (state: 'downloading' | 'unpacking' | 'done' | 'failed', done: number, error?: string) => s.bus.emit('voice.pull', { id: AUDIO_TAGGER.id, state, done, total, auto: true, ...(error ? { error } : {}) });
  try {
    await installModel(AUDIO_TAGGER, { dataDir, fetch: options.fetch, progress: (state, done) => emit(state, done) });
  } catch (error) {
    emit('failed', 0, error instanceof WorkforceError ? error.message : `${AUDIO_TAGGER.label} could not be downloaded.`); // review fix: user-safe text only (as service.ts pull)
    throw error;
  }
  emit('done', total);
  return AUDIO_TAGGER;
}
