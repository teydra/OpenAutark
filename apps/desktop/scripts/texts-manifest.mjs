// Writes resources/texts.json (KI-Texte 02.12.2026): every AI text below resources/{prompts,security,skills,tasks} (*.md)
// with its sha256 (of the UTF-8 text with LF line ends, no byte order mark) and a version `v` that grows by one whenever the text's bytes change – the manifest the app ships, and
// what the signed text feed is built from (src/runtime/texts/manifest.ts, docs/TEXT-FEED.md).
// Which apps a changed text reaches: those in its window that have what it uses. `uses` is counted here – the {{placeholders}}
// and the tools the text names (test/unit/tools/tool-facts.table.json lists them) – and an app that lacks one keeps its own
// text. The window is the author's, in the text's first HTML comment with lines "minApp: 0.3.21" / "maxApp: 0.3.40". A changed
// prompt or security text without one gets `minApp` = this package's version: it speaks of how the app behaves, which no list
// of tools shows, and an older app does not behave so. One that leans on code not released yet names the coming version itself.
// A task (tasks/YYYY-MM-DD-name.md) carries its day from its name, and from a line "needs: trust, feedback" in that comment
// what must hold on a device for it to be given (`feedback` also makes the task ask for its outcome in one report –
// texts/tasks.ts).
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
const TOOLS = path.join(app, 'test', 'unit', 'tools', 'tool-facts.table.json');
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

/**
 * What a text leans on: its placeholders as "{{name}}" and the app's tools it names ("files.delete", also written
 * files__delete). A skill's placeholders are only talked about – no reader fills them –, so they do not count. Comments
 * count too: more is named than needed at most, never less.
 */
export function usesOf(text, tools, skill = false) {
  const filled = skill ? [] : [...text.matchAll(/\{\{[#^/]?([a-z_]+)\}\}/g)].map((match) => `{{${match[1]}}}`);
  const words = new Set([...text.matchAll(/[a-z][a-z0-9]*(?:_[a-z0-9]+)*(?:\.|__)[a-z0-9]+(?:_[a-z0-9]+)*/g)].map((match) => match[0].replace('__', '.')));
  return [...new Set([...filled, ...tools.filter((tool) => words.has(tool))])].sort();
}

/** The manifest of the texts below `root`, built on the `previous` one. */
export function build(previous, { root = resources, app: current = version, tools = Object.keys(JSON.parse(readFileSync(TOOLS, 'utf8'))) } = {}) {
  const rels = [];
  for (const dir of DIRS) walk(path.join(root, dir), dir, rels);
  const out = { format: 1, texts: {}, tasks: {} };
  for (const rel of rels) {
    if (!SAFE.test(rel)) throw new Error(`${rel}: a text's path is lower-case letters, digits, ".", "_" and "-" only`);
    const bytes = readFileSync(path.join(root, ...rel.split('/')));
    const plain = bytes.toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n'); // as src/runtime/texts/manifest.ts sha256
    const sha256 = createHash('sha256').update(plain, 'utf8').digest('hex');
    const task = rel.startsWith('tasks/');
    const before = (task ? previous?.tasks : previous?.texts)?.[rel];
    const named = windowOf(bytes.toString('utf8'), rel.startsWith('skills/'));
    const same = before && before.sha256 === sha256;
    const minApp = same ? before.minApp : named.minApp ?? (!named.maxApp && /^(?:prompts|security)\//.test(rel) ? current : undefined);
    const maxApp = same ? before.maxApp : named.maxApp;
    const uses = usesOf(plain, tools, rel.startsWith('skills/'));
    const entry = { v: same ? before.v : (before?.v ?? 0) + 1, sha256, ...(minApp ? { minApp } : {}), ...(maxApp ? { maxApp } : {}), ...(uses.length ? { uses } : {}) };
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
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
}
