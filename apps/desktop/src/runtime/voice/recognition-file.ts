// The recording a recognizer gets (split from transcribe.ts, file size limit): a WAV piece without voice – the pause before
// Stop, a tap, room noise – reaches none, and a dictation take is trimmed to its padded voice span when the caller asks for it
// (HearOptions.voicedWindow). Asked once per hearing, before the chain of ways.
// Owns: that check and the derived copy, which only recognition uses. Never: changes the stored recording or hears it.

import type { RuntimeServices } from '../contracts.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { androidVoiceSpan, wavHasVoice } from '../../shared/voice/voiced.ts';
import { pcm16Wav } from '../../shared/voice/wav.ts';
import type { HearOptions } from './hear-file.ts';
import { audioExtension } from './transcribe-endpoint.ts';

/** A WAV up to this size is checked for voice before it is heard (a minute of 16 kHz PCM16 is 1.9 MB). */
export const VOICE_CHECK_MAX_BYTES = 32 * 1024 * 1024;
/** Allow time for a client that lost the answer to attach the take. */
export const HEARD_TAKE_HOLD_MS = 10 * 60_000;

// A retry can also name an older or imported recording. Only slice the exact header written by pcm16Wav.
const dictationHeader = pcm16Wav([]);
function isDictationWav(bytes: Uint8Array): boolean {
  if (bytes.length < 44 || bytes.length % 2) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(4, true) === bytes.length - 8 && view.getUint32(40, true) === bytes.length - 44
    && dictationHeader.every((value, i) => (i >= 4 && i < 8) || i >= 40 || bytes[i] === value);
}

/** Check silence once. All listeners (including those requiring a local path) share the same recognition file. */
export async function recognitionFile(s: RuntimeServices, ref: FileRef, options: HearOptions): Promise<{ ref: FileRef; release?(): void } | null> {
  if (ref.size > VOICE_CHECK_MAX_BYTES || audioExtension(ref.mime, ref.name) !== 'wav') return { ref };
  const windowed = options.voicedWindow && options.purpose === 'dictation' && !options.live;
  let bytes: Uint8Array;
  try { bytes = await s.files.read(ref.id); } catch (error) {
    if (windowed) throw error; // Keep the take for retry instead of sending untrimmed audio.
    return { ref };
  }
  if (windowed && isDictationWav(bytes)) {
    const pcm = bytes.subarray(44);
    const span = androidVoiceSpan(pcm);
    if (!span) return null;
    if (span.length === pcm.length) return { ref };
    const wav = pcm16Wav([span]);
    if (s.files.putTemporary) return s.files.putTemporary(wav, ref.name, ref.mime, HEARD_TAKE_HOLD_MS);
    return { ref: await s.files.put(wav, ref.name, ref.mime) };
  }
  if (wavHasVoice(bytes) !== false) return { ref };
  s.log?.info?.('recording without voice', { bytes: ref.size });
  return null;
}
