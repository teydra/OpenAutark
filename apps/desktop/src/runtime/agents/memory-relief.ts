// Autark frees its own memory before an agent's turn waits for it (agents/dispatch-memory.ts calls this at most once a
// minute while memory is short). 08.12.2026, Stanislaus: "das muss wirklich darum voll kämpfen, dass die Agenten
// weiterarbeiten können" – on 07.12.2026 turns waited 53 agent-hours while Autark itself kept up to four idle Claude Code
// conversations (~400 MiB each) and hidden browser pages loaded for 20 minutes.
// One pass: engine processes kept without work (Engine.releaseIdle – Claude Code's kept call and mind conversations) and
// main's hidden pages of the person's browser (host op memory.relieve – workspace-browser.ts relieve). Each step on its own,
// best effort; one log line says what went.
// Owns: that pass and its words. Never: stops a running turn, takes a page someone looks at or an agent works in, or closes
// another program (system/pc-cleanup.ts and computer.memory do, by the rule in system/unused-programs.ts).

import type { RuntimeServices } from '../contracts.ts';

/** What one relief freed, in words ("2 idle engine processes, 3 hidden browser pages"); undefined when nothing went. */
export async function relieveMemory(s: Pick<RuntimeServices, 'engines' | 'host' | 'log'>): Promise<string | undefined> {
  let engines: ReturnType<RuntimeServices['engines']['all']> = [];
  try { engines = s.engines.all(); } catch { engines = []; }
  const closed = engines.map(async (engine) => {
    try { return (await engine.releaseIdle?.()) ?? 0; } catch { return 0; } // that engine only
  });
  const pages = s.host.memory ? s.host.memory.relieve().then((result) => result.tabs, () => 0) : Promise.resolve(0);
  const [counts, tabs] = await Promise.all([Promise.all(closed), pages]);
  const processes = counts.reduce((sum, n) => sum + n, 0);
  const parts = [
    ...(processes ? [`${processes} idle engine process${processes === 1 ? '' : 'es'}`] : []),
    ...(tabs ? [`${tabs} hidden browser page${tabs === 1 ? '' : 's'}`] : []),
  ];
  s.log.info('memory relief', { processes, tabs });
  return parts.length ? parts.join(', ') : undefined;
}
