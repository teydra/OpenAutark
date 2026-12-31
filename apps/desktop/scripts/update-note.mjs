// The update notes (Fest round 22.11.2026): every released version ships its own section in resources/updates.md – the note
// the personal manager reads after an update (src/runtime/system/update-note.ts). Until a release a note is a file of its
// own in resources/updates/, so two open pull requests never write to the same place (31.12.2026: a merged note set every
// other open pull request back by a full round of checks; GitHub's merge ignores merge=union in .gitattributes).
// Owns: joining those files into the section of package.json's version, reading the section headings the way
// update-note.ts reads them, and the release gate. Never: decides what a note says.
//
//   node scripts/update-note.mjs --join    puts the waiting notes into "## <package.json version>" and removes their files
//   node scripts/update-note.mjs --check   exit 0 when updates.md has that section and no note waits, 1 when not

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NOTES = join(ROOT, 'resources', 'updates');
const FILE = join(ROOT, 'resources', 'updates.md');
/** The same heading rule as src/runtime/system/update-note.ts. */
const HEADING = /^## +v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)[ \t]*$/;

/** The versions updates.md has a section for, in file order. */
export function sectionVersions(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map((line) => HEADING.exec(line)?.[1]).filter(Boolean);
}

/** The files of the notes that wait for the next release, by name, also in a folder (a branch name can hold a slash); none without any. */
export function waitingNotes(folder = NOTES) {
  try { return readdirSync(folder, { recursive: true }).filter((name) => name.endsWith('.md')).sort().map((name) => join(folder, name)); } catch { return []; }
}

/** updates.md with these notes at the end of the version's section; a new section comes first in the file. A note's own
 *  "## " goes one level down: the reader would take the version's section to end there. */
export function joinNotes(text, version, notes) {
  const added = notes.map((note) => note.replace(/\r\n?/g, '\n').replace(/^## /gm, '### ').trim()).filter(Boolean)
    .map((note) => (note.startsWith('- ') ? note : `- ${note}`)).join('\n');
  if (!added) return text;
  const lines = text.replace(/\r\n?/g, '\n').trimEnd().split('\n');
  const isVersion = (line) => HEADING.test(line);
  const at = lines.findIndex((line) => HEADING.exec(line)?.[1] === version);
  const next = lines.findIndex((line, index) => index > at && isVersion(line));
  const end = next < 0 ? lines.length : next;
  const before = lines.slice(0, end).join('\n').trimEnd();
  const after = lines.slice(end).join('\n');
  return `${before}${at < 0 ? `\n\n## ${version}\n\n` : '\n'}${added}\n${after && `\n${after}\n`}`;
}

const version = () => JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

if (process.argv.includes('--join')) {
  if (execFileSync('git', ['tag', '-l', `v${version()}`], { cwd: ROOT, encoding: 'utf8' }).trim()) {
    console.error(`update-note: ${version()} is released already, nobody would read notes added to it now. Set the next version in package.json first.`);
    process.exit(1);
  }
  const files = waitingNotes();
  writeFileSync(FILE, joinNotes(readFileSync(FILE, 'utf8'), version(), files.map((file) => readFileSync(file, 'utf8'))));
  for (const file of files) rmSync(file);
  console.log(`update-note: ${files.length} notes joined into the section for ${version()}`);
}

if (process.argv.includes('--check')) {
  let text = '';
  try { text = readFileSync(FILE, 'utf8'); } catch { /* missing: no sections */ }
  const versions = sectionVersions(text);
  const waiting = waitingNotes().length;
  if (versions.includes(version()) && !waiting) {
    console.log(`update-note: resources/updates.md has the section for ${version()}`);
  } else {
    console.error(waiting
      ? `update-note: ${waiting} notes in resources/updates/ are not in resources/updates.md yet. Run node scripts/update-note.mjs --join, then release.`
      : `update-note: resources/updates.md has no "## ${version()}" section (it has: ${versions.join(', ') || 'none'}). Write what changed and what an older install may still carry, then release.`);
    process.exit(1);
  }
}
