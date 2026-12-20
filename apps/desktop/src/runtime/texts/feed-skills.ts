// The built-in skills the feed changed, as whole folders (19.12.2026): an agent reads a skill's other files beside its
// SKILL.md, so a newer SKILL.md alone would lose them, and a newer file beside an unchanged SKILL.md would never be seen.
// <feed>/skills/<name>/ is the shipped folder of that skill with the feed's newer texts over it; a skill only the feed has is
// its texts alone. The skill library reads this folder before the shipped one (skills/service.ts).
// Owns: what lies in that folder – only what differs is written, so an unchanged skill keeps its file times.
// Never: decides which texts count (texts/standard.ts), or writes into the shipped folder.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Writes bytes so a reader sees the old file or the new one, never a part. */
export function writeWhole(file: string, bytes: Uint8Array): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.part`;
  try {
    writeFileSync(temp, bytes);
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Every file below a folder, as paths relative to it with "/" (none when it is missing). */
function filesIn(dir: string, rel = ''): string[] {
  if (!existsSync(path.join(dir, rel))) return [];
  return readdirSync(path.join(dir, rel)).flatMap((name) => {
    const next = rel ? `${rel}/${name}` : name;
    return statSync(path.join(dir, next)).isDirectory() ? filesIn(dir, next) : [next];
  });
}

/** Builds the folders below `dir` from the shipped skills and the feed's copies (`rel`: "skills/<name>/…"). */
export function buildFeedSkills(resources: string, dir: string, texts: ReadonlyArray<{ rel: string; copy: string }>): void {
  const wanted = new Map<string, string>(); // path below `dir` → the file its bytes come from
  const foldered = texts.filter(({ rel }) => rel.split('/').length > 2); // a skill is a folder: a file right under skills/ is no skill's
  for (const name of new Set(foldered.map(({ rel }) => rel.split('/')[1]!))) {
    const shipped = path.join(resources, 'skills', name);
    for (const file of filesIn(shipped)) wanted.set(`${name}/${file}`, path.join(shipped, file));
  }
  for (const { rel, copy } of foldered) wanted.set(rel.slice('skills/'.length), copy);
  for (const file of filesIn(dir)) if (!wanted.has(file)) rmSync(path.join(dir, file), { force: true });
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    if (![...wanted.keys()].some((file) => file.startsWith(`${name}/`))) rmSync(path.join(dir, name), { recursive: true, force: true });
  }
  for (const [file, source] of wanted) {
    const bytes = readFileSync(source);
    const target = path.join(dir, file);
    if (!existsSync(target) || !bytes.equals(readFileSync(target))) writeWhole(target, bytes);
  }
}
