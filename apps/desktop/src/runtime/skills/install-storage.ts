// Stage link imports before changing the old skill. Never write into a directory supplied by the download.
// Owns: staging a checked skill and swapping it in. Never: writes into a directory the download names.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isDocumentFile } from '../../shared/model/library.ts';
import { checkSkillFilePath } from './install-path.ts';

export const skillLink = (url: string): string => 'url:' + url;

/** Refuse links or junctions, including in ancestors (a broken link counts as a link too). */
function checkLocation(dir: string): void {
  let nearest = path.resolve(dir);
  while (true) {
    try { lstatSync(nearest); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = path.dirname(nearest);
      if (parent === nearest) throw error;
      nearest = parent;
    }
  }
  if (path.relative(nearest, realpathSync(nearest)) !== '') throw new Error('The skill folder or a parent is a link.');
}

export function storeLinkedSkill(
  dir: string, skill: string, documents: readonly { file: string; text: string }[], replacing: boolean,
): void {
  checkLocation(dir);
  if (!replacing && existsSync(dir)) throw new Error('That skill folder already exists. Nothing was replaced.');
  const parent = path.dirname(dir);
  mkdirSync(parent, { recursive: true });
  const temp = mkdtempSync(path.join(parent, '.skill-install-'));
  const next = path.join(temp, 'new');
  const old = path.join(temp, 'old');
  let keepBackup = false;
  try {
    mkdirSync(next);
    writeFileSync(path.join(next, 'SKILL.md'), skill, { encoding: 'utf8', flag: 'wx' });
    for (const { file, text } of documents) {
      checkSkillFilePath(file);
      if (!isDocumentFile(file) || /(^|\/)(\.|skill\.md$)/i.test(file)) throw new Error('Invalid skill document.');
      const target = path.join(next, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, text, { encoding: 'utf8', flag: 'wx' });
    }
    if (replacing) { renameSync(dir, old); keepBackup = true; }
    try { renameSync(next, dir); }
    catch (error) {
      if (keepBackup) { renameSync(old, dir); keepBackup = false; }
      throw error;
    }
    keepBackup = false;
  } finally {
    if (!keepBackup) rmSync(temp, { recursive: true, force: true });
  }
}
