// THROWAWAY: every field of the app's ReadingAsk reaches the reader. node --no-warnings probe/ask-check.ts
import { readFileSync } from 'node:fs';
import { askOf } from './reader.ts';
const app = readFileSync(new URL('../apps/desktop/src/runtime/calls/spoken-reading.ts', import.meta.url), 'utf8');
const body = /export interface ReadingAsk \{([\s\S]*?)\n\}/.exec(app)![1]!;
const flags = [...body.matchAll(/^  (\w+)\?: boolean;/gm)].map((one) => one[1]!);
const rest = [...body.matchAll(/^  (\w+)\??:/gm)].map((one) => one[1]!).filter((one) => !flags.includes(one));
const got = askOf(JSON.stringify({ words: 'He owed I know', places: [], now: 1.8e12, zone: 'Europe/Vienna', ...Object.fromEntries(flags.map((one) => [one, true])) })) as Record<string, unknown> | undefined;
const lost = flags.filter((one) => got?.[one] !== true);
console.log(`flags ${flags.join(' ')}; other fields ${rest.join(' ')}; lost: ${lost.join(' ') || 'none'}`);
process.exit(lost.length || !flags.length ? 1 : 0);