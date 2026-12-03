// Writes resources/texts.json (KI-Texte 02.12.2026): every AI text below resources/{prompts,security,skills,tasks} (*.md)
// with its sha256 (of the UTF-8 text with LF line ends, no byte order mark) and a version `v` that grows by one whenever the text's bytes change – the manifest the app ships and the
// text feed reads from GitHub main (src/runtime/texts/manifest.ts). A changed text gets `minApp` = this package's version
// (it may lean on what this version brings, so an older app keeps its own) unless the text's first HTML comment names its
// own window with lines "minApp: 0.3.21" / "maxApp: 0.3.40". A task (tasks/YYYY-MM-DD-name.md) carries its day from its name.
//   node scripts/texts-manifest.mjs           write the manifest
//   node scripts/texts-manifest.mjs --check   exit 1 when it is not current (the unit test and CI run this)
// Owns: the manifest's content. Never: changes a text.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, '..');
const resources = path.join(app, 'resources');
const file = path.join(resources, 'texts.json');
const DIRS = ['prompts', 'security', 'skills', 'tasks'];
const SAFE = /^(?:prompts|security|skills|tasks)(?:\/[a-z0-9][a-z0-9._-]*)+\.md$/i;
const version = JSON.parse(readFileSync(path.join(app, 'package.json'), 'utf8')).version;

function walk(dir, rel, out) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.')) continue;
    const full = path.join(dir, name);
    const next = `${rel}/${name}`;
    if (statSync(full).isDirectory()) walk(full, next, out);
    else if (name.endsWith('.md') && !name.endsWith('.rejected.md')) out.push(next);
  }
}

/** The window a text names in its first HTML comment ("minApp: …", "maxApp: …"). */
function windowOf(text) {
  const comment = /^﻿?\s*<!--([\s\S]*?)-->/.exec(text)?.[1] ?? '';
  const pick = (key) => new RegExp(`^\\s*${key}:\\s*(v?\\d+(?:\\.\\d+){0,3}(?:-[0-9a-z.-]+)?)\\s*$`, 'mi').exec(comment)?.[1];
  return { minApp: pick('minApp'), maxApp: pick('maxApp') };
}

export function build(previous) {
  const rels = [];
  for (const dir of DIRS) walk(path.join(resources, dir), dir, rels);
  const out = { format: 1, sequence: 0, texts: {}, tasks: {} };
  for (const rel of rels) {
    if (!SAFE.test(rel)) throw new Error(`${rel}: a text's path is lower-case letters, digits, ".", "_" and "-" only`);
    const bytes = readFileSync(path.join(resources, ...rel.split('/')));
    const plain = bytes.toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n'); // as src/runtime/texts/manifest.ts sha256
    const sha256 = createHash('sha256').update(plain, 'utf8').digest('hex');
    const task = rel.startsWith('tasks/');
    const before = (task ? previous?.tasks : previous?.texts)?.[rel];
    const named = windowOf(bytes.toString('utf8'));
    const entry = before && before.sha256 === sha256
      ? { ...before }
      : { v: (before?.v ?? 0) + 1, sha256, minApp: named.minApp ?? version, ...(named.maxApp ? { maxApp: named.maxApp } : {}) };
    if (task) {
      const date = /^tasks\/(\d{4}-\d{2}-\d{2})-/.exec(rel)?.[1];
      if (!date) throw new Error(`${rel}: a task's name begins with its day, tasks/YYYY-MM-DD-name.md`);
      out.tasks[rel] = { ...entry, date };
    } else out.texts[rel] = entry;
  }
  // sequence is the replay watermark of the signed feed (src/runtime/texts/trust.ts): it grows by one whenever the manifest's content changes.
  const same = previous && JSON.stringify(previous.texts) === JSON.stringify(out.texts) && JSON.stringify(previous.tasks) === JSON.stringify(out.tasks);
  out.sequence = same && Number.isSafeInteger(previous.sequence) && previous.sequence >= 1 ? previous.sequence : (Number.isSafeInteger(previous?.sequence) ? previous.sequence : 0) + 1;
  return out;
}

const previous = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
const manifest = build(previous);
const next = `${JSON.stringify(manifest, null, 1)}\n`;
const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
if (process.argv.includes('--check')) {
  if (next !== current) {
    const changed = [];
    for (const section of ['texts', 'tasks']) {
      const before = previous?.[section] ?? {};
      const after = manifest[section];
      for (const rel of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (JSON.stringify(before[rel]) !== JSON.stringify(after[rel])) changed.push(`resources/${rel}`);
      }
    }
    const files = [...new Set(changed)].sort();
    console.error(`Text manifest is out of date:\n  ${files.length ? files.join('\n  ') : 'resources/texts.json'}`);
    console.error('Run `npm run texts:manifest` in apps/desktop, then commit resources/texts.json with the text changes.');
    process.exit(1);
  }
} else if (next !== current) {
  writeFileSync(file, next);
  console.log('resources/texts.json written');
} else console.log('resources/texts.json is current');
