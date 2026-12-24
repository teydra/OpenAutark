// Measuring only, never for the proof itself: the page notes what storing a picked file answered, and which way a task line took.
// Usage: measure.mjs <checkout>. The notes stand in window.noted; behaviour stays the same.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const root = process.argv[2];
const change = (file, pairs) => {
  const full = path.join(root, file); let text = readFileSync(full, 'utf8');
  for (const [from, to] of pairs) { if (text.split(from).length !== 2) throw new Error(`${file}: not there once: ${from.slice(0, 60)}`); text = text.replace(from, () => to); }
  writeFileSync(full, text);
};
const note = (what) => `((globalThis as unknown as { noted?: unknown[] }).noted ??= []).push(${what});`;
change('apps/desktop/src/ui/lib/local-file-store.ts', [
  ['async function persistPicked(id: string, entry: Live): Promise<boolean> {\n  try {', "async function persistPicked(id: string, entry: Live): Promise<boolean> {\n  const began = performance.now(); let at = 'read';\n  try {"],
  ['      entry.snapped = true;\n    }\n', "      entry.snapped = true;\n    }\n    at = 'store';\n"],
  ['    await pageStorage.set(id, entry.file);\n    return true;\n  } catch { return false; }', `    await pageStorage.set(id, entry.file);\n    ${note("{ save: 'ok', size: entry.file.blob.size, began: Math.round(began), ms: Math.round(performance.now() - began) }")}\n    return true;\n  } catch (error) {\n    ${note("{ save: 'failed', at, name: (error as Error)?.name, message: String((error as Error)?.message), size: entry.file.blob.size, began: Math.round(began), ms: Math.round(performance.now() - began) }")}\n    return false;\n  }`],
]);
change('apps/desktop/src/ui/tasks/line-sync.ts', [
  ['  if (!sync || (!files.length && !sync.correcting && sessionConfirmed())) return false;', `  ${note("{ give: text.length, files: files.length, engine: !!sync, correcting: !!sync?.correcting, confirmed: sessionConfirmed(), link: rpc.status.peek() }")}\n  if (!sync || (!files.length && !sync.correcting && sessionConfirmed())) return false;`],
]);
console.log('the page takes notes');
