// 11.12.2026 (task 23.1.106, Sara's letters test on 0.3.52): an agent wrote /…/Workforce/Brief-Vermieter-Heizung.pdf and
// named it in its answer as `Workforce/Brief-Vermieter-Heizung.pdf` – a relative code span is no file chip (only an absolute
// path is, ui/workspace/path-text.ts), so the person had nothing to click. Here an agent's line gets the run's own truth: a
// code span that names, by its last path segments, exactly one file this run wrote (the files.write results in run_items,
// fileObservation kind 'write') becomes that file's absolute path – the same chip as when the agent writes the whole path.
// Nothing is resolved against a folder or guessed: no match, or two written files that match, leave the text as written.
// Owns: completeWrittenPaths. Never: bare text, link targets, fenced code, an absolute path or a span without a file extension.

import type { Db } from '../db/database.ts';

/** The absolute paths this run wrote, oldest first, each once. */
function writtenPaths(db: Db, runId: string): string[] {
  try {
    return db.all<{ path: unknown }>(
      `SELECT DISTINCT json_extract(data, '$.fileObservation.path') AS path FROM run_items
       WHERE run_id = ? AND json_valid(data) AND json_extract(data, '$.fileObservation.kind') = 'write' ORDER BY seq`,
      [runId],
    ).map((row) => row.path).filter((path): path is string => typeof path === 'string' && path.length > 0);
  } catch { return []; }
}

const slashed = (path: string): string => path.replace(/\\/g, '/');

/** The one written file `span` names by its last segments (`Workforce/Brief.pdf`, `Brief.pdf`), else undefined. */
export function writtenFileNamed(span: string, written: readonly string[]): string | undefined {
  const name = slashed(span.trim()).replace(/^\.\//, '');
  if (!name || name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.includes('://') || /[`<>|*?"\n]/.test(name)) return undefined;
  if (!/\.[\p{L}\p{N}]{1,8}$/u.test(name)) return undefined; // a file, not a word or command
  const hits = new Set(written.filter((path) => {
    const full = slashed(path);
    const windows = /^[A-Za-z]:\//.test(full); // Windows folds case
    return (windows ? full.toLowerCase() : full).endsWith(`/${windows ? name.toLowerCase() : name}`);
  }));
  return hits.size === 1 ? [...hits][0] : undefined;
}

/** An agent's line with each code span that names one file this run wrote turned into that file's absolute path. */
export function completeWrittenPaths(db: Db, runId: string | undefined, body: string): string {
  if (!runId || !body.includes('`')) return body;
  const written = writtenPaths(db, runId);
  if (!written.length) return body;
  let fence = '';
  return body.split('\n').map((line) => {
    const marker = /^[ \t]*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && (!fence || (marker[0] === fence[0] && marker.length >= fence.length))) { fence = fence ? '' : marker; return line; }
    if (fence) return line;
    return line.replace(/(?<!`)`([^`\n]+)`(?!`)/g, (whole, span: string) => {
      const path = writtenFileNamed(span, written);
      return path ? `\`${path}\`` : whole;
    });
  }).join('\n');
}
