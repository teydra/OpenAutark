// Writes resources/texts.json (KI-Texte 02.12.2026): every AI text below resources/{prompts,security,skills,tasks} (*.md)
// with its sha256 (of the UTF-8 text with LF line ends, no byte order mark) and a version `v` that grows by one whenever the text's bytes change – the manifest the app ships and the
// text feed reads from GitHub main (src/runtime/texts/manifest.ts). A changed text gets `minApp` = this package's version
// (it may lean on what this version brings, so an older app keeps its own) unless the text's first HTML comment names its
// own window with lines "minApp: 0.3.21" / "maxApp: 0.3.40". A task (tasks/YYYY-MM-DD-name.md) carries its day from its name,
// and from a line "needs: trust, feedback" in that comment what must hold on a device for it to be given (`feedback` also
// makes the task ask for its outcome in one report – texts/tasks.ts).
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

/** The window a text names in its first HTML comment, after front matter for skills. */
function windowOf(text, skill) {
  if (skill) text = text.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
  const comment = /^﻿?\s*<!--([\s\S]*?)-->/.exec(text)?.[1] ?? '';
  const pick = (key) => new RegExp(`^\\s*${key}:\\s*(v?\\d+(?:\\.\\d+){0,3}(?:-[0-9a-z.-]+)?)\\s*$`, 'mi').exec(comment)?.[1];
  const needs = /^\s*needs:\s*(.+?)\s*$/mi.exec(comment)?.[1].split(/[\s,]+/).filter(Boolean).map((need) => need.toLowerCase());
  return { minApp: pick('minApp'), maxApp: pick('maxApp'), needs };
}

export function build(previous) {
  const rels = [];
  for (const dir of DIRS) walk(path.join(resources, dir), dir, rels);
  const out = { format: 1, texts: {}, tasks: {} };
  for (const rel of rels) {
    if (!SAFE.test(rel)) throw new Error(`${rel}: a text's path is lower-case letters, digits, ".", "_" and "-" only`);
    const bytes = readFileSync(path.join(resources, ...rel.split('/')));
    const plain = bytes.toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n'); // as src/runtime/texts/manifest.ts sha256
    const sha256 = createHash('sha256').update(plain, 'utf8').digest('hex');
    const task = rel.startsWith('tasks/');
    const before = (task ? previous?.tasks : previous?.texts)?.[rel];
    const named = windowOf(bytes.toString('utf8'), rel.startsWith('skills/'));
    const entry = before && before.sha256 === sha256
      ? { ...before }
      : { v: (before?.v ?? 0) + 1, sha256, minApp: named.minApp ?? version, ...(named.maxApp ? { maxApp: named.maxApp } : {}) };
    if (task) {
      const date = /^tasks\/(\d{4}-\d{2}-\d{2})-/.exec(rel)?.[1];
      if (!date) throw new Error(`${rel}: a task's name begins with its day, tasks/YYYY-MM-DD-name.md`);
      const unknown = named.needs?.find((need) => need !== 'trust' && need !== 'feedback' && need !== 'reply');
      if (unknown) throw new Error(`${rel}: unknown condition "${unknown}" in needs (trust, feedback, reply)`);
      out.tasks[rel] = { ...entry, date, ...(named.needs?.length ? { needs: named.needs } : {}) };
    } else out.texts[rel] = entry;
  }
  return out;
}

const previous = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
const next = `${JSON.stringify(build(previous), null, 1)}\n`;
const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
if (process.argv.includes('--check')) {
  if (next !== current) {
    console.error('resources/texts.json is not current: run `node scripts/texts-manifest.mjs` (a changed AI text needs its new version).');
    process.exit(1);
  }
} else if (next !== current) {
  writeFileSync(file, next);
  console.log('resources/texts.json written');
} else console.log('resources/texts.json is current');
