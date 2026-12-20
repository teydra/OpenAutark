// "# How I work" as the tests read it: the shipped text an agent of every kind and mode gets (resources/prompts/work.md and
// its six area files, in the order of HOW_FILES), comments out. Owns: that helper only.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanTemplate, joinedHow } from '../../../src/runtime/context/templates.ts';

const PROMPTS = path.resolve(import.meta.dirname, '../../../resources/prompts');

export const shippedPrompt = (name: string): string => cleanTemplate(readFileSync(path.join(PROMPTS, `${name}.md`), 'utf8'));

export const shippedHow = (): string => joinedHow(shippedPrompt);
