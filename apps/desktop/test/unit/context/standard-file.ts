// The team's standard as the tests read it (KI-Texte 02.12.2026): resources/prompts/standard.md is one file with parts for
// those who lead ({{#leads}}) and per mode ({{#trust}} / {{#secure}}); a test that read standard-agent.md or
// standard-manager.md reads standardFile('agent' | 'manager') – the same file with the parts of that kind and Trust AI mode
// chosen (3.4.77a: as a cloud model reads it – the {{^lean}} parts shown, the {{#lean}} line hidden), every other placeholder ({{user_name}}, {{role}}, {{owner}}) and the comment as written.
// Owns: that helper only.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chooseParts } from '../../../src/runtime/context/templates.ts';

export const STANDARD_FILE = path.resolve(import.meta.dirname, '../../../resources/prompts/standard.md');

/** The standard as an agent of `kind` reads it, in `mode` (default Trust AI mode), placeholders kept. */
export function standardFile(kind: 'agent' | 'manager', mode: 'trust' | 'secure' = 'trust'): string {
  return chooseParts(readFileSync(STANDARD_FILE, 'utf8'), { leads: kind === 'manager' ? 'yes' : '', trust: mode === 'trust' ? 'yes' : '', secure: mode === 'secure' ? 'yes' : '', lean: '' });
}
