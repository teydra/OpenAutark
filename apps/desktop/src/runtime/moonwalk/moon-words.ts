// What the person said to their last Moonwalk jobs, in one small file on this device: <data>/logs/moonwalk-words.json. Beside the
// log, whose lines carry the same `job`, it tells what a job was about; no report, no backup and no other device gets it.
// Owns: that file. Never: an agent's job, a word of the screen or the answer, what the person answers to a question of the job
// (it may be a code), or a number or password they said: those are blacked out.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { SECRET_LABEL } from '../../shared/secrets/secret-places.ts';
import { maskSetupKeys } from '../browser/place.ts';
import type { RuntimeServices } from '../contracts.ts';
import { writeAtomic } from '../root/text-doc.ts';
import { safeRedact } from '../tools/outputs.ts';
import { shortId } from './job-story.ts';

export const MOON_WORDS_FILE = 'moonwalk-words.json';
const KEPT_JOBS = 20;
const KEPT_LETTERS = 1000;
const BLACK = '•••';
const ANSWERED = '(an answer to its question)';
/** "PIN" or "password" and everything behind it up to the end of the sentence. */
const LABELLED = new RegExp(`(${SECRET_LABEL.source})[^.!?\\n]*[^.!?\\n\\s]`, 'giu');

export interface MoonWords { job: string; at: string; words: string[] }

/** Also four digits or more, said in one or one by one. */
export const blackedOut = (text: string): string => text.replace(LABELLED, `$1 ${BLACK}`).replace(/\d(?:[ .,/-]*\d){3,}/g, BLACK);

type Services = Pick<RuntimeServices, 'paths' | 'secrets' | 'log'>;

export class MoonWordsRecord {
  private readonly services: Services;

  constructor(services: Services) { this.services = services; }

  /** `words` null: they answered a question of the job. */
  add(id: string, now: number, words: string | null): void {
    const { paths, secrets, log } = this.services;
    try {
      const file = path.join(paths.logs, MOON_WORDS_FILE);
      const jobs = read(file);
      const job = shortId(id);
      let one = jobs.find((entry) => entry.job === job);
      if (!one) jobs.push(one = { job, at: new Date(now).toISOString(), words: [] });
      one.words.push(words === null ? ANSWERED : blackedOut(maskSetupKeys(safeRedact(secrets, words))).slice(0, KEPT_LETTERS));
      writeAtomic(file, `${JSON.stringify(jobs.slice(-KEPT_JOBS), null, 1)}\n`);
    } catch (error) { // the job goes on without it
      log?.info('moonwalk words not kept', { code: String((error as { code?: unknown } | null)?.code ?? 'error') });
    }
  }
}

function read(file: string): MoonWords[] {
  if (!existsSync(file)) return [];
  try {
    const jobs = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return Array.isArray(jobs) ? jobs.filter((one): one is MoonWords => typeof one?.job === 'string' && Array.isArray(one.words)) : [];
  } catch { return []; }
}
