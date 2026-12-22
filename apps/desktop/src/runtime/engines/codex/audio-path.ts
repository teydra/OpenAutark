// Task 2.1.84 (21.12.2026, two voice messages – 41 s / 1.3 MB at 16:33 and 2:09 / 4.1 MB at 19:32 – whose text became "Die
// Audiodatei konnte nicht angehängt werden …"): Codex tells a recording's format by its path's extension ("audio content
// omitted because its format is not supported; use wav, mp3, m4a, webm, or ogg") and otherwise leaves the sound out of the
// request – a stored file's path has none (files/store.ts names a file by its bytes), so the model of the hearing again
// (voice/retake.ts) got no sound and put that note into words. Not the length: both went the same way, far below any limit.
// For a turn whose model hears, each recording goes as a copy <tempDir>/codex-audio-<uuid>.<ext> (the extension of its
// type, else of its name), removed after the turn; what a crash leaves goes with own-leftovers.ts. A path that already ends
// in one of those extensions (lower case) goes as it is; so does one whose format nobody can tell or whose copy fails (Codex
// then says so, and shared/voice/not-transcript.ts keeps such an answer out of a message) – except a recording that carries its
// words (`instead`, a turn's voice message whose line shows only its ends): that one goes as its words then.
// Owns: a recording's extension for Codex and its copy. Never: converts audio or decides who hears (reads.ts codexHearsAudioNow).

import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { EngineTurnInput } from '../types.ts';
import { unheardLine } from '../shared.ts';

/** The extensions Codex takes a local recording by. */
export type CodexAudioExtension = 'wav' | 'mp3' | 'm4a' | 'webm' | 'ogg';
const EXTENSIONS: ReadonlySet<string> = new Set<CodexAudioExtension>(['wav', 'mp3', 'm4a', 'webm', 'ogg']);

const BY_TYPE: Readonly<Record<string, CodexAudioExtension>> = {
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/vnd.wave': 'wav',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mpeg3': 'mp3', 'audio/x-mpeg-3': 'mp3',
  'audio/mp4': 'm4a', 'audio/m4a': 'm4a', 'audio/x-m4a': 'm4a',
  'audio/webm': 'webm', 'video/webm': 'webm', // the app's own takes are stored as video/webm
  'audio/ogg': 'ogg', 'audio/opus': 'ogg', 'application/ogg': 'ogg',
};

const extensionOf = (file: string): string | undefined => /\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase();

/** The extension Codex reads `item` by: its path's own when Codex takes it, else its type's, else its name's; undefined when none fits. */
export function codexAudioExtension(item: { path: string; name: string; mime: string }): CodexAudioExtension | undefined {
  const own = extensionOf(path.basename(item.path));
  if (own && EXTENSIONS.has(own)) return own as CodexAudioExtension;
  const typed = BY_TYPE[item.mime.split(';')[0]!.trim().toLowerCase()];
  if (typed) return typed;
  const named = extensionOf(item.name);
  return named && EXTENSIONS.has(named) ? named as CodexAudioExtension : undefined;
}

/** One turn's named copies of its recordings: `named` makes them, `release` removes them once the turn ended. */
export class CodexAudio {
  private readonly copies: string[] = [];
  private readonly tempDir: string;

  constructor(tempDir = os.tmpdir()) { this.tempDir = tempDir; }

  /** `input` with each recording at a path Codex can read its format from – only when the model `hears` (else they go as text lines). */
  async named(input: EngineTurnInput['input'], hears: boolean): Promise<EngineTurnInput['input']> {
    if (!hears) return input;
    const out: EngineTurnInput['input'] = [];
    for (const item of input) {
      const extension = item.type === 'audio' ? codexAudioExtension(item) : undefined;
      // 2.1.84: a recording whose line shows only its ends and that Codex cannot attach goes as its words (shared.ts unheardLine)
      const words = item.type === 'audio' && item.instead ? { type: 'text' as const, text: unheardLine(item) } : undefined;
      if (item.type === 'audio' && !extension && words) { out.push(words); continue; }
      // as it is only with the lower-case extension Codex is told of (X.WAV may not count for it: copied too)
      if (item.type !== 'audio' || !extension || path.basename(item.path).endsWith(`.${extension}`)) { out.push(item); continue; }
      const copy = path.join(this.tempDir, `codex-audio-${randomUUID()}.${extension}`);
      try {
        await mkdir(this.tempDir, { recursive: true });
        await copyFile(item.path, copy);
        this.copies.push(copy);
        out.push({ ...item, path: copy });
      } catch {
        out.push(words ?? item); // else the original path: Codex says it cannot read it, the hearing goes on elsewhere
      }
    }
    return out;
  }

  /** Removes the copies (Codex read them when the turn started). */
  async release(): Promise<void> {
    const copies = this.copies.splice(0);
    await Promise.all(copies.map((file) => rm(file, { force: true }).catch(() => undefined)));
  }
}
