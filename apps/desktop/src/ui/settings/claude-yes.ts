// The person's yes to Claude Code as what turns their speech into text: it is unofficial, so it is said before it is used, and after it was
// switched off it is asked twice (owner 26.12.2026). Pressed in the question at the mic (onboarding/HearChoice.tsx) or in Settings › Models (UseRows.tsx).
// Owns: the notice and that yes. Never: when Claude listens (claude-ear.ts), or keeping the yes (runtime/voice/claude/hearing.ts).

import { confirm } from '../lib/dialog.tsx';
import { rpc } from '../lib/rpc.ts';
import { restClaude } from './hear-choice.ts';
import { localModels, readLocalModels } from './speech-models.ts';

export const CLAUDE_NOTICE = 'It works through Claude Code and your Claude plan, and listens to this PC’s standard microphone. This is unofficial: Anthropic does not really want it used this way.';

/** `read`: the notice stood right beside the button. false: they said no. */
export async function acceptClaude(read: boolean): Promise<boolean> {
  if (!read && !await confirm({ title: 'Use Claude for your speech?', body: CLAUDE_NOTICE, confirmLabel: 'Use Claude' })) return false;
  if (localModels.peek()?.claude?.again && !await confirm({ title: 'Really use Claude again?', body: 'You switched it off before. Anthropic does not really want Claude used this way.', confirmLabel: 'Use it anyway' })) return false;
  await rpc.call('voice.claudeAccept');
  restClaude(false);
  await readLocalModels();
  return true;
}
