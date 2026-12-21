// A plan's colour wherever its usage shows (20.12.2026, owner: every login's usage in that login's own colour, for every
// kind of plan): the rail's badge and details card (shell/QuotaRail.tsx, also in the phone's profile menu) and the bars and
// used-up daily lines of Settings › Models (settings/AccountRow.tsx) – the same colour in both places. Every plan kind has a
// fixed colour of its own, close to its maker's where that is not taken (Claude's clay, Gemini's violet); until now the
// sum of an id's char codes picked one of four, which gave Gemini CLI, Antigravity and Copilot CLI the same ochre. A
// provider named nowhere here still gets a palette colour by its id. A key of the same maker shares its plan's colour.
// The colours: tokens.css --provider-*, the classes: shell.css .ink-*.
// Owns: provider → colour class. Never: names a provider in text or colours anything but usage.

/** The palette beside Claude and Codex (tokens.css --provider-other-0…4). */
const OTHER_COLOURS = 5;

const FIXED: Readonly<Record<string, string>> = {
  claude: 'claude', anthropic: 'claude',
  codex: 'codex', openai: 'codex',
  'gemini-cli': 'other-0', google: 'other-0',
  copilot: 'other-1',
  'grok-cli': 'other-2', xai: 'other-2',
  'kimi-cli': 'other-3',
  antigravity: 'other-4',
};

/** The colour class of a provider's usage ("ink-claude", "ink-other-3"): fixed per plan kind, else stable per provider id. */
export function planInk(provider: string): string {
  const fixed = FIXED[provider];
  if (fixed) return `ink-${fixed}`;
  let sum = 0;
  for (const char of provider) sum += char.charCodeAt(0);
  return `ink-other-${sum % OTHER_COLOURS}`;
}
