// Autark frees its own memory before an agent's turn waits for it (agents/dispatch-memory.ts calls this at most once a
// minute while memory is short). 08.12.2026, Stanislaus: "das muss wirklich darum voll kämpfen, dass die Agenten
// weiterarbeiten können" – on 07.12.2026 turns waited 53 agent-hours while Autark itself kept up to four idle Claude Code
// conversations (~400 MiB each) and hidden browser pages loaded for 20 minutes.
// One pass: conversations kept in memory without work (Engine.releaseIdle – Claude Code's kept call and mind processes, the
// quiet conversations in Codex's app-servers) and main's hidden pages of the person's browser (host op memory.relieve –
// workspace-browser.ts relieve). Each step on its own, best effort; one log line says what went, and none stands there when
// nothing did (971 of 975 passes, 8 to 22.12.2026, when Codex still kept every conversation). What frees memory then is agents/heavy-queue.ts: heavy commands wait for each other. The
// runtime's own heap is no reserve (23.12.2026: 50-64 of 121 MiB in use, a forced collection would return about 60).
// Owns: that pass and its words. Never: stops a running turn, takes a page someone looks at or an agent works in, or closes
// another program (system/pc-cleanup.ts and computer.memory do, by the rule in system/unused-programs.ts).

import type { RuntimeServices } from '../contracts.ts';

/** What one relief freed, in words ("2 idle conversations, 3 hidden browser pages"); undefined when nothing went. */
export async function relieveMemory(s: Pick<RuntimeServices, 'engines' | 'host' | 'log'>): Promise<string | undefined> {
  let engines: ReturnType<RuntimeServices['engines']['all']> = [];
  try { engines = s.engines.all(); } catch { engines = []; }
  const closed = engines.map(async (engine) => {
    try { return (await engine.releaseIdle?.()) ?? 0; } catch { return 0; } // that engine only
  });
  const pages = s.host.memory ? s.host.memory.relieve().then((result) => result.tabs, () => 0) : Promise.resolve(0);
  const [counts, tabs] = await Promise.all([Promise.all(closed), pages]);
  const conversations = counts.reduce((sum, n) => sum + n, 0);
  const parts = [
    ...(conversations ? [`${conversations} idle conversation${conversations === 1 ? '' : 's'}`] : []),
    ...(tabs ? [`${tabs} hidden browser page${tabs === 1 ? '' : 's'}`] : []),
  ];
  if (!parts.length) return undefined;
  s.log.info('memory relief', { conversations, tabs });
  return parts.join(', ');
}
