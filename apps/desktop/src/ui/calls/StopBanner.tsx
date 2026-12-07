// Calls rebuilt (DESIGN 07.12.2026 §2.4, §5.5, owner: "I say Stop – it stops at once; I explain; only then the big agent
// goes on"): while the in-call agents' work is on hold after a stop, a red banner takes the caption's first line:
// "Stopped · Ava's work is on hold. Explain, then say "weiter" – or tap Continue." with Continue (calls.resume).
// Owns: the banner. Never: stops or resumes by itself.

import { t } from '../lib/i18n.ts';
import type { CallLiveState } from '../../shared/model/call-live.ts';
import { settings } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { resumeCall } from './call-live-store.ts';
import { resumeWordFor, stopBanner } from './in-call-model.ts';

export function StopBanner(props: { state: CallLiveState }) {
  const word = resumeWordFor(settings.value?.calls?.resumeWords, settings.value?.profile.language ?? navigator.language);
  const text = stopBanner(props.state, word);
  if (!text) return null;
  return (
    <div class="call-stop-banner" role="alert">
      <Icon name="stop" size={16} />
      <span>{text}</span>
      <button type="button" class="button small call-continue" onClick={() => resumeCall(props.state.callId)}>{t('calls.continue')}</button>
    </div>
  );
}
