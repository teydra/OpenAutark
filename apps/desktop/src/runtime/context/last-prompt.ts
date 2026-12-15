// <data>/agents/<id>/last-prompt.md: exactly what the app sent on the agent's last main-lane turn – the system prompt,
// then the input (secrets as handles). Overwritten each turn; never fails a turn; never creates the agent's folder.
// Owns: this file's name and text form. Never: reads it back or lets it influence a prompt.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { agentFolder, isCoreFolderName } from '../agent-core/layout.ts';

export const LAST_PROMPT_FILE = 'last-prompt.md';

/** The file's text: the system prompt and the input as sent, nothing else. */
export function lastPromptText(parts: { system: string; input: string }): string {
  return `# System prompt\n\n${parts.system}\n\n# Input\n\n${parts.input}\n`;
}

/** Writes the file when the agent has its folder; any failure is only a debug line. */
export function writeLastPrompt(dataDir: string | undefined, agentId: string, parts: { system: string; input: string }, debug?: (message: string, data: Record<string, unknown>) => void): void {
  if (!dataDir || !isCoreFolderName(agentId)) return;
  try {
    writeFileSync(path.join(agentFolder(dataDir, agentId), LAST_PROMPT_FILE), lastPromptText(parts), 'utf8');
  } catch (error) {
    debug?.('last prompt not written', { agentId, error: String(error) });
  }
}
