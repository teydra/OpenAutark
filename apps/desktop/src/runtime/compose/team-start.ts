// Composition of the F-51 start path: the team pattern library, which agents.templates shows as example teams
// (tools/builtin/agents-org.ts, patterns/tools.ts).
// Owns: this wiring. Never: behaviour.

import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import '../contracts/team-start.ts';
import { PatternLibrary } from '../patterns/library.ts';

export function createTeamStart(s: RuntimeServices, services: () => RuntimeServices): void {
  s.patterns = new PatternLibrary({ services, dir: path.join(s.paths.resources, 'patterns') });
}
