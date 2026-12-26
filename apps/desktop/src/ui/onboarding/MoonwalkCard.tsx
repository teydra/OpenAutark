// The first screen of Moonwalk: it asks only what Moonwalk cannot find out by itself (shared/model/moon-ways.ts moonPlan).
// Shown in one place, Moonwalk's start for a person, while `moonCardNeeded(...)` says so; an AI's start never shows it.
// Owns: this card and its buttons. Never: the rule, its words (moonwalk-text.ts), starting Moonwalk itself (`onReady`).

import { moonCardNeeded, type MoonwalkSettings } from '../../shared/model/moon-ways.ts';
import { moonNow } from '../lib/moonwalk.ts';
import { go } from '../lib/router.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { Button } from '../lib/ui.tsx';
import { useBusy } from '../settings/controls.tsx';
import { setUpWithAi } from '../team/set-up-with-ai.ts';
import { Choice } from './Choice.tsx';
import * as text from './moonwalk-text.ts';
import { Card } from './parts.tsx';

/** `onReady`: Moonwalk can start now. `onLeave`: the person goes on in Settings or in a chat, so the card closes. */
export function MoonwalkCard(props: { onReady: () => void; onLeave: () => void }) {
  const [busy, run] = useBusy();
  const plan = moonNow.value;
  if (!moonCardNeeded(plan, settings.value?.moonwalk)) return null;
  const open = (page: 'models' | 'pc') => () => { props.onLeave(); go.settings(page); };
  const save = (choice: MoonwalkSettings, then: () => unknown) => () => void run(async () => {
    await updateSettings({ moonwalk: choice });
    await then();
  }, 'Could not save');

  if (plan.ask === 'ai') {
    return (
      <Card id="moonwalk-ai" title={text.AI_TITLE} actions={<Button variant="primary" onClick={open('models')}>{text.CONNECT_AI}</Button>}>
        <p class="first-run-lead">{text.AI_LEAD}</p>
      </Card>
    );
  }
  if (plan.ask) {
    return (
      <Card id="moonwalk-hearing" title={text.HEAR_TITLE} actions={null} busy={busy}>
        <p class="first-run-lead">{text.HEAR_LEAD}</p>
        <div class="first-run-choices">
          {plan.ask === 'claude' && <Choice title={text.USE_CLAUDE} text={text.USE_CLAUDE_TEXT} disabled={busy} onClick={save({ hearing: 'claude' }, props.onReady)} />}
          <Choice title={text.USE_DEEPGRAM} text={text.USE_DEEPGRAM_TEXT} disabled={busy} onClick={open('models')} />
          <Choice title={text.USE_CHATGPT} text={text.USE_CHATGPT_TEXT} disabled={busy} onClick={open('models')} />
          <Choice title={text.USE_LOCAL} text={text.USE_LOCAL_TEXT} disabled={busy} onClick={open('pc')} />
        </div>
      </Card>
    );
  }
  const seen = (then: () => unknown) => save({ hintSeen: true }, then);
  return (
    <Card id="moonwalk-credits" title={text.CREDITS_TITLE} busy={busy} actions={<Button variant="secondary" disabled={busy} onClick={seen(props.onReady)}>{text.NOT_NOW}</Button>}>
      <p class="first-run-lead">{text.CREDITS_LEAD}</p>
      <div class="first-run-choices">
        <Choice primary title={text.LET_AI} text="Your Manager's chat opens with the request. You only send it." disabled={busy}
          onClick={seen(() => { props.onLeave(); return setUpWithAi(text.CREDITS_REQUEST); })} />
        <Choice title={text.OWN_KEY} text="Opens Settings › Models, where an OpenAI API key goes." disabled={busy} onClick={seen(open('models'))} />
      </div>
      <p class="first-run-note">{text.CREDITS_NOTE}</p>
      {text.quietLines(plan).map((line) => <p class="first-run-note" key={line}>{line}</p>)}
    </Card>
  );
}
