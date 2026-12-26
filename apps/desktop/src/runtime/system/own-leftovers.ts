// Autark's own temporary files that a crash or a killed process left behind (19.12.2026, the "space" half of the regular
// cleaning, pc-cleanup.ts). Each is made for one turn, one recording or one copy and normally removed by its maker, or is the last
// look at a dashboard (25.12.2026), which only the next look replaces; what is older than OLD_MS has no user anymore. Beside them
// the models Autark downloaded for features it no longer has (22.12.2026): their folders lie in the protected data folder, where
// files.delete refuses them, so the app that put them there takes them away.
// Owns: the list of those names (LEFTOVERS) and their removal. Never: anything not on the list, a person's file, the recycle
// bin or a browser profile; it follows no link and leaves what is in use or cannot be removed for the next time.

import { lstat, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

/** Longer than any turn, recording or copy takes. */
export const OLD_MS = 2 * 24 * 60 * 60_000;

/** `temp`: the company's temp folder (paths.temp). `os`: the system's, where others keep files too – so only names Autark alone uses.
 * `data`: the company's data folder (paths.data) – only whole ids of models gone from the catalog, never a pattern a new one could match. */
const LEFTOVERS: readonly { root: 'temp' | 'os' | 'data'; folder?: string; name: RegExp }[] = [
  { root: 'temp', name: /^claude-.+\.(prompt\.md|mcp\.json|history\.jsonl)$/ }, // a Claude Code turn's prompt, tool list and first transcript (engines/claude/engine.ts)
  { root: 'temp', name: /^listen-[0-9a-f-]{36}\.wav$/ }, // what media.listen recorded (tools/builtin/media-listen.ts)
  { root: 'temp', name: /^codex-audio-[0-9a-f-]{36}\.(wav|mp3|m4a|webm|ogg)$/ }, // a Codex turn's named recording (engines/codex/audio-path.ts)
  { root: 'temp', name: /^old-data-/ }, // the copy the takeover before 0.3.70 read an old company from
  { root: 'temp', folder: 'plugin-looks', name: /./ }, // a dashboard's pictures with the person's data, a folder for each plugin (plugins/look.ts)
  { root: 'os', folder: 'autark-copied', name: /^copy-/ }, // a file put on the clipboard (main/clipboard-file.ts)
  // The search by meaning, up to 0.3.57 (its model and tokenizer, a broken-off download too), and the voice Supertonic, up to 0.3.64
  { root: 'data', folder: 'models/speech', name: /^\.?embedding-(minilm-l12-int8|minilm-l12-tokenizer|bekko-a8m-fp32|bekko-a8m-tokenizer|bekko-static-int8-d256|bekko-static-tokenizer)(\.part|\.unpack)?$/ },
  { root: 'data', folder: 'models/speech', name: /^\.?supertonic-3-int8(\.part|\.unpack)?$/ },
];

export interface Cleared { files: number; bytes: number }

/** Removes the leftovers of the list below these two folders and says how many there were and their size. */
export async function clearLeftovers(roots: { temp: string; os: string; data: string }, now: number): Promise<Cleared> {
  const cleared: Cleared = { files: 0, bytes: 0 };
  for (const { root, folder, name } of LEFTOVERS) {
    const dir = folder ? path.join(roots[root], folder) : roots[root];
    if (folder && !(await lstat(dir).catch(() => undefined))?.isDirectory()) continue; // missing, or a link to somewhere else
    for (const entry of await readdir(dir).catch(() => [])) {
      if (!name.test(entry)) continue;
      const file = path.join(dir, entry);
      const stat = await lstat(file).catch(() => undefined);
      if (!stat || stat.isSymbolicLink() || now - Math.max(stat.mtimeMs, stat.birthtimeMs) < OLD_MS) continue;
      const bytes = stat.isDirectory() ? await sizeOf(file) : stat.size;
      try { await rm(file, { recursive: true }); } catch { continue; }
      cleared.files += 1;
      cleared.bytes += bytes;
    }
  }
  return cleared;
}

async function sizeOf(dir: string): Promise<number> {
  let bytes = 0;
  for (const entry of await readdir(dir).catch(() => [])) {
    const stat = await lstat(path.join(dir, entry)).catch(() => undefined);
    if (stat) bytes += stat.isDirectory() ? await sizeOf(path.join(dir, entry)) : stat.isFile() ? stat.size : 0;
  }
  return bytes;
}
