// The runtime tag search eval against the real small model (20.12.2026): for each of 22 German/English pairs, six turns that use
// only the first word go to Luna with the runtime tagger's own system text and schema (knowledge/tagger.ts SYSTEM_RUNTIME, schema)
// as ONE lean request (engines/lean-codex.ts), and the eval checks that the note it writes – title, summary or tags – holds the
// second word, the one a later search from another situation uses (Boot→Schiff, Auto→Wagen, …). Prints the hit rate and misses.
//
//   node apps/desktop/test/live/tag-search-eval.ts [--model gpt-6-luna] [--effort low] [--home ~/.codex]
//
// Never prints a token or an account id.

import { homedir } from 'node:os';
import path from 'node:path';
import { leanBody, leanRead, LEAN_URL } from '../../src/runtime/engines/lean-codex.ts';
import { readLoginToken } from '../../src/runtime/calls/voice/login-token.ts';
import { SYSTEM_RUNTIME, TAGS_MAX, schema } from '../../src/runtime/knowledge/tagger.ts';
import type { ModelInfo } from '../../src/shared/model/providers.ts';

const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1]! : fallback;
};
const model = { model: arg('model', 'gpt-6-luna'), efforts: ['low', 'medium', 'high'] } as unknown as ModelInfo;
const effort = arg('effort', 'low');
const login = readLoginToken({ provider: 'codex', home: arg('home', path.join(homedir(), '.codex')) } as never);

/** [what the person asked, the word a later search uses – never in the turns]. */
const CASES: Array<[string, string]> = [
  ['Buch mir bitte das Boot von Split nach Hvar für Samstag', 'Schiff'],
  ['Mein Auto muss zum TÜV, mach einen Termin in der Werkstatt', 'Wagen'],
  ['Schick die Rechnung 114 an den Kunden in Berlin', 'invoice'],
  ['Such mir eine Wohnung in Leipzig, zwei Zimmer, bis 900 Euro', 'apartment'],
  ['Mach einen Termin beim Arzt wegen meines Knies', 'doctor'],
  ['Buch den Flug nach Lissabon für Oktober', 'Reise'],
  ['Wer passt nächste Woche auf den Hund auf?', 'Haustier'],
  ['Lies den Vertrag mit der Agentur und sag mir die Kündigungsfrist', 'contract'],
  ['Plane den Geburtstag von Anna, 30 Gäste, Samstagabend', 'Feier'],
  ['Mach die Steuererklärung für 2025 fertig', 'Finanzamt'],
  ['Der Laptop startet nicht mehr, was kann ich tun?', 'Computer'],
  ['Mein Fahrrad hat einen Platten, wo ist die nächste Werkstatt?', 'bicycle'],
  ['Schreib die Kündigung für das Fitnessstudio', 'cancellation'],
  ['Prüf, ob das Gehalt für Dezember schon da ist', 'salary'],
  ['Welcher Zug fährt morgen früh nach München?', 'Bahn'],
  ['Wir brauchen einen Fotografen für die Hochzeit im Juni', 'wedding'],
  ['Meine Mutter hat geschrieben, antworte ihr freundlich', 'Familie'],
  ['Schreib die Bewerbung für die Stelle bei Siemens', 'job application'],
  ['Die Miete für Januar ist noch nicht überwiesen', 'rent'],
  ['Mein Handy ist runtergefallen, das Display ist kaputt', 'Smartphone'],
  ['Melde den Wasserschaden bei der Versicherung', 'insurance'],
  ['Plan zwei Wochen Urlaub in Kroatien im August', 'vacation'],
];

const digest = (asked: string, i: number) => [
  `T${i + 1} 20/12/2026, ${String(9 + i).padStart(2, '0')}:00 · a turn woken by chat · model gpt-6.3-astra`,
  i === 0 ? `  woken by the person: ${asked}` : '',
  `  did: ${['web.fetch', 'browser.open', 'memory.write', 'tasks.add', 'chat.read', 'files.read'][i]}(…)`,
  `  answered: ${i === 0 ? 'Ich kümmere mich darum.' : i === 5 ? 'Erledigt, alles steht im Task.' : `Schritt ${i} erledigt.`}`,
].filter(Boolean).join('\n');

let hits = 0;
const misses: string[] = [];
let tokens = 0;
for (const [asked, searched] of CASES) {
  if (asked.toLowerCase().includes(searched.toLowerCase())) throw new Error(`the turns hold "${searched}"`);
  const input = Array.from({ length: 6 }, (_, i) => digest(asked, i)).join('\n');
  const body = JSON.stringify(leanBody({ system: SYSTEM_RUNTIME, input, schema: schema(TAGS_MAX), effort: effort as never }, model));
  try {
    const response = await fetch(LEAN_URL, {
      method: 'POST', redirect: 'error', body, signal: AbortSignal.timeout(90_000),
      headers: { Authorization: `Bearer ${login.token}`, 'chatgpt-account-id': login.accountId, 'Content-Type': 'application/json', Accept: 'text/event-stream', originator: 'autark' },
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const said = leanRead(text);
    tokens += said.usage.outputTokens;
    const { ranges } = JSON.parse(said.text) as { ranges: Array<{ title: string; summary: string; tags: string[] }> };
    const note = ranges.map((range) => [range.title, range.summary, ...range.tags].join(' ')).join(' ').toLowerCase();
    if (note.includes(searched.toLowerCase())) hits++;
    else misses.push(`${searched} ← ${ranges.flatMap((range) => range.tags).join(', ')}`);
  } catch (error) {
    misses.push(`${searched}: ${error instanceof Error ? error.message.slice(0, 80) : 'error'}`);
  }
}
console.log(JSON.stringify({ model: model.model, effort, cases: CASES.length, hits, ratePct: Math.round((hits / CASES.length) * 100), avgOutputTokens: Math.round(tokens / CASES.length), misses }, null, 1));
