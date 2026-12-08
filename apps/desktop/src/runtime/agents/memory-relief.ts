// Autark frees its own memory before an agent's turn waits for it (agents/dispatch-memory.ts calls this at most once a
// minute while memory is short). 08.12.2026, Stanislaus: "das muss wirklich darum voll kämpfen, dass die Agenten
// weiterarbeiten können" – on 07.12.2026 turns waited 53 agent-hours while Autark itself kept up to four idle Claude Code
// conversations (~400 MiB each) and hidden browser pages loaded for 20 minutes.
// One pass: engine processes kept without work (Engine.releaseIdle – Claude Code's kept call and mind conversations) and
// main's hidden pages of the person's browser (host op memory.relieve – workspace-browser.ts relieve). Each step on its own,
// best effort; one log line says what went.
// Owns: that pass and its words. Never: stops a running turn, takes a page someone looks at or an agent works in, or closes
// another program (the person decides that – the Memory line in STATUS.md names the biggest ones).

import type { RuntimeServices } from '../contracts.ts';

/** What one relief freed, in words ("2 idle engine processes, 3 hidden browser pages"); undefined when nothing went. */
export async function relieveMemory(s: Pick<RuntimeServices, 'engines' | 'host' | 'log'>): Promise<string | undefined> {
  let processes = 0;
  let tabs = 0;
  let engines: ReturnType<RuntimeServices['engines']['all']> = [];
  try { engines = s.engines.all(); } catch { engines = []; }
  const steps: Array<Promise<unknown>> = engines.map(async (engine) => {
    try { processes += (await engine.releaseIdle?.()) ?? 0; } catch { /* that engine only */ }
  });
  if (s.host.memory) steps.push(s.host.memory.relieve().then((result) => { tabs += result.tabs; }, () => undefined));
  await Promise.all(steps);
  const parts = [
    ...(processes ? [`${processes} idle engine process${processes === 1 ? '' : 'es'}`] : []),
    ...(tabs ? [`${tabs} hidden browser page${tabs === 1 ? '' : 's'}`] : []),
  ];
  s.log.info('memory relief', { processes, tabs });
  return parts.length ? parts.join(', ') : undefined;
}
