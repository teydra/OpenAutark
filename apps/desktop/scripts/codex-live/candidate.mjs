// The one change a live check makes to the product source, in its test checkout only: the version under check enters
// CODEX_VERIFIED (src/runtime/engines/managed-path.ts), so that the run exercises what a pull request would ship – a
// sealed session of this version resumes natively after a restart. A listed version changes nothing.
// Owns: that one line, and naming the newest listed version (what a run without a given version checks).
// Never: runs outside the checkout it is given, removes or reorders an entry, or commits anything.
//
//   node scripts/codex-live/candidate.mjs <apps/desktop> <version>
//   node scripts/codex-live/candidate.mjs <apps/desktop> --last-listed

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isRelease, verifiedList } from '../codex-watch.mjs';

const SOURCE = 'src/runtime/engines/managed-path.ts';

/** `source` with `version` on CODEX_VERIFIED (unchanged when it is there already). */
export function withCandidate(source, version) {
  if (!isRelease(version)) throw new Error('not an exact Codex release version');
  if (verifiedList(source).includes(version)) return source;
  // A line of its own right after the opening bracket, with a block comment: valid however the list goes on.
  const changed = source.replace(/^((?:export )?const CODEX_VERIFIED\b[^=\n]*=\s*\[)/m,
    (opening) => `${opening}\n  '${version}', /* candidate of this live check, test checkout only */`);
  if (!verifiedList(changed).includes(version)) throw new Error('the candidate entry did not reach CODEX_VERIFIED');
  return changed;
}

async function main() {
  const [desktop, wanted] = process.argv.slice(2);
  try {
    if (!desktop || !wanted) throw new Error('usage: candidate.mjs <apps/desktop> <version | --last-listed>');
    const file = path.resolve(desktop, SOURCE);
    const source = await readFile(file, 'utf8');
    if (wanted === '--last-listed') { console.log(verifiedList(source).at(-1)); return; }
    const changed = withCandidate(source, wanted);
    if (changed !== source) await writeFile(file, changed);
    const { verifiedCli } = await import(pathToFileURL(file));
    if (!verifiedCli('codex', wanted)) throw new Error(`the product does not take ${wanted} as verified`);
    console.log(changed === source ? `${wanted} is on CODEX_VERIFIED already: product source unchanged.` : `Candidate: CODEX_VERIFIED + ${wanted} (this test checkout only).`);
  } catch (error) {
    console.error(`codex-live candidate: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
