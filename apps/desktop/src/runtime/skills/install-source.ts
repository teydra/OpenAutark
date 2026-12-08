// Read and check an external skill entirely in memory. Nothing here writes to disk or executes downloaded text.
// Owns: downloading and checking an outside skill in memory. Never: writes to disk or runs downloaded text.
import { isDocumentFile } from '../../shared/model/library.ts';
import { externalMarker, fallbackDescription, stripInvisible } from '../../shared/text/external.ts';
import { findKeyPattern } from '../../shared/text/key-patterns.ts';
import { skillSlug } from './import-text.ts';
import { parseFrontMatter } from './frontmatter.ts';
import { oneLine } from './skill-file.ts';
import { fetchPublicBytes, type PublicFetch } from '../http/public-fetch.ts';
import { checkSkillFilePath } from './install-path.ts';
import { MAX_FILES, ROOT_FILE, zipFiles } from './install-archive.ts';
import { gitHubFiles, isGitHubSkillFolder } from './install-github.ts';

const MAX_FILE = 64 * 1024;
const MAX_TOTAL = 512 * 1024;

// Use the public library's allowlist. Don't carry hidden files or nested skills.
const carries = (file: string): boolean => file === ROOT_FILE
  || (!/(^|\/)(\.|skill\.md$)/i.test(file) && isDocumentFile(file));

function checkSecret(text: string): void {
  if (findKeyPattern(text)) throw new Error('The library check found a possible secret in the skill. Nothing was installed.');
}

export async function downloadSkill(url: URL, fetch: PublicFetch = fetchPublicBytes, caller?: AbortSignal) {
  checkSecret(url.href);
  const timeout = AbortSignal.timeout(25_000);
  const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
  async function get(loc: URL, limit: number): Promise<Buffer> {
    const data = await fetch(loc, limit, signal);
    if (data.length > limit) throw new Error('Skill download exceeds its size limit.');
    return data;
  }

  const entries = new Map<string, { bytes: number; read: (limit: number) => Promise<Buffer> }>();
  const seen = new Set<string>();
  const paths = new Map<string, { file: string; dir: boolean }>();
  const skipped: string[] = [];
  function add(file: string, dir: boolean, bytes: number, read?: (limit: number) => Promise<Buffer>): void {
    checkSkillFilePath(file);
    checkSecret(file);
    const key = file.toLowerCase();
    if (seen.has(key)) throw new Error('Skill contains duplicate file or directory names.');
    seen.add(key);
    if (seen.size > MAX_FILES) throw new Error('Skill has too many files or directories.');
    const segments = file.split('/');
    for (let i = 1; i <= segments.length; i++) {
      const prefix = segments.slice(0, i).join('/');
      const isDir = i < segments.length || dir;
      const canonical = prefix.toLowerCase();
      const other = paths.get(canonical);
      if (other && (other.file !== prefix || other.dir !== isDir)) throw new Error('Skill contains conflicting file paths.');
      paths.set(canonical, { file: prefix, dir: isDir });
    }
    if (dir) return;
    if (!carries(file) || !read) { skipped.push(file); return; }
    entries.set(file, { bytes, read });
  }

  if (isGitHubSkillFolder(url)) {
    await gitHubFiles(url, get, add);
  } else if (url.pathname.toLowerCase().endsWith('.zip')) {
    zipFiles(await get(url, 2 * 1024 * 1024), add);
  } else if (/\/SKILL\.md$/i.test(url.pathname)) {
    add(ROOT_FILE, false, 0, limit => get(url, limit));
  } else {
    throw new Error('Use a GitHub tree URL, a raw SKILL.md URL, or a ZIP URL.');
  }

  if (!entries.has(ROOT_FILE)) throw new Error('There is no readable SKILL.md at the root of this skill.');
  const total = [...entries.values()].reduce((sum, entry) => sum + entry.bytes, 0);
  if (total > MAX_TOTAL || [...entries.values()].some(entry => entry.bytes > MAX_FILE)) throw new Error('Skill exceeds its size limit.');

  const documents: Array<{ file: string; text: string }> = [];
  const files: Array<{ file: string; bytes: number }> = [];
  const warnings: string[] = [];
  let bytes = 0;
  let removed = 0;
  let name = '', description = '', body = '';
  for (const [file, entry] of [...entries].sort(([a], [b]) => a.localeCompare(b))) {
    signal.throwIfAborted();
    const data = await entry.read(Math.min(MAX_FILE, MAX_TOTAL - bytes));
    bytes += data.length;
    files.push({ file, bytes: data.length });
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(data);
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(decoded)) throw new Error('Skill files must contain plain UTF-8 text.');
    const clean = stripInvisible(decoded);
    removed += clean.removed;
    checkSecret(clean.text);
    if (file !== ROOT_FILE) { documents.push({ file, text: clean.text }); continue; }
    const parsed = parseFrontMatter(clean.text);
    name = typeof parsed.data.name === 'string' ? parsed.data.name : '';
    if (name.length < 2 || skillSlug(name) !== name) throw new Error('SKILL.md needs a name of 2–64 lowercase letters, digits and hyphens.');
    if (!parsed.body || parsed.body.length > 60_000) throw new Error('SKILL.md needs a body of 1–60,000 characters.');
    const rawDescription = typeof parsed.data.description === 'string' ? parsed.data.description : '';
    description = oneLine(stripInvisible(rawDescription).text).slice(0, 1024) || fallbackDescription(parsed.body);
    checkSecret(description);
    body = externalMarker({ kind: 'folder', folder: url.hostname }) + '\n\n' + parsed.body;
    if (Object.keys(parsed.data).some(key => !['name', 'description'].includes(key))) warnings.push('Extra front matter was ignored; this skill grants no tool rights.');
  }
  if (removed) warnings.push('Hidden characters were removed.');
  if (skipped.length) warnings.push('Only documents are kept. Other files are left out.');
  skipped.sort();
  return { name, description, body, documents, files, bytes, skipped, warnings };
}
