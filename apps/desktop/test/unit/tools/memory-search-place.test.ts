// The main AI's memory search: knowledge.find reads what is the agent's – company, its branch, its own folder, its chats,
// the references and free top folders – and matches by words.
// Owns: these assertions only. Never: real models, network or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { fixture } from '../context/fixture.ts';
import { findTools } from '../../../src/runtime/tools/builtin/find.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

const tool = (name: string) => findTools.find((item) => item.name === name)!;
const textOf = (out: ToolOutput) => (out.content[0] as { text: string }).text;

function world(options?: Parameters<typeof fixture>[0]) {
  const f = fixture(options);
  const vera = f.org.add(agent('ag_vera', 'Vera', { role: 'Video editor' }));
  const wes = f.org.add(agent('ag_wes', 'Wes', { role: 'Web developer' }));
  const ctxOf = (who: Agent): ToolContext => ({ agent: who, runId: 'run_mem', mode: 'general', services: f.services, signal: new AbortController().signal, status: () => {} });
  return { ...f, vera, wes, ctxOf };
}

test("Runde „Halb“: knowledge.find reads what is the agent's – company, a free top folder, its own folder – not another agent's own folder", async () => {
  const f = world();
  f.knowledge.memoryWrite({ folder: 'agents/ag_vera', title: 'Schnittliste Brenner', text: 'Die Schnittliste für die Kanzlei Brenner liegt beim Projekt.' });
  f.knowledge.memoryWrite({ folder: 'agents/ag_wes', title: 'Formular Kanzlei Brenner', text: 'Das Kontaktformular der Kanzlei Brenner baue ich mit Tailwind.' });
  f.knowledge.memoryWrite({ folder: 'company/kunden', title: 'Versandregel Kanzlei Brenner', text: 'Die Kanzlei Brenner nimmt Unterlagen nur per Einschreiben an.' });
  f.knowledge.memoryWrite({ folder: 'kunden', title: 'Adresse Kanzlei Brenner', text: 'Die Kanzlei Brenner sitzt am Markt 3.' });
  f.knowledge.memoryWrite({ folder: '', title: 'Telefon Kanzlei Brenner', text: 'Die Kanzlei Brenner ist unter 0441 12345 erreichbar.' });
  // On the code before 21.11.2026 the whole tree: Wes found Vera's own notes as hits.
  const mine = textOf(await tool('knowledge.find').run({ query: 'Kanzlei Brenner' }, f.ctxOf(f.wes)));
  assert.doesNotMatch(mine, /Schnittliste Brenner/, "another agent's own folder");
  assert.match(mine, /Versandregel Kanzlei Brenner/);
  assert.match(mine, /Formular Kanzlei Brenner/, 'my own folder');
  assert.match(mine, /Adresse Kanzlei Brenner/, 'a free top folder counts as company-wide');
  assert.match(mine, /Telefon Kanzlei Brenner/, 'a note directly in memory/ too');
});

test('knowledge.find matches the words – an inflection and a compound too', async () => {
  const f = world();
  f.knowledge.memoryWrite({ folder: 'company/kunden', title: 'Zahlungsregel Hartwig Gießerei', text: 'Die Hartwig Gießerei bekommt Angebote nur gegen Vorkasse.' });
  const none = textOf(await tool('knowledge.find').run({ query: 'Segelboot Winterlager' }, f.ctxOf(f.wes)));
  assert.match(none, /^Nothing fits\./);
  const found = textOf(await tool('knowledge.find').run({ query: 'Angebotspreis für die Gießereien von Hartwig' }, f.ctxOf(f.wes)));
  assert.match(found, /^- \[note:company:kunden:[^\]]+\] Zahlungsregel Hartwig Gießerei/m);
});

test("knowledge.find dates a note in the person's day, not in UTC", async () => {
  const f = world({ profile: { timezone: 'Asia/Tokyo' } }); // a zone that is not the host's
  f.clock.set(Date.parse('2026-10-27T00:30:00+09:00'));
  f.knowledge.memoryWrite({ title: 'Nightshift', text: 'Early' });
  const found = textOf(await tool('knowledge.find').run({ query: 'Nightshift' }, f.ctxOf(f.wes)));
  assert.match(found, /Nightshift \(2026-10-27\)/);
});
