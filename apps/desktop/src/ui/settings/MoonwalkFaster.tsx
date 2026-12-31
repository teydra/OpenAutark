// Settings › Models › Websites and this PC: which model Moonwalk works with, and what makes its presses faster here, with the way
// to the API credit a ChatGPT plan already includes.
// Owns: these two rows, their buttons and the open key form. Never: claims the credit or stores a key itself (account-forms.tsx does).
import { useState } from 'preact/hooks';
import { PLAN_KEY_SERVICE } from '../../shared/model/providers-connect.ts';
import { openExternal } from '../lib/platform.ts';
import { can } from '../lib/session.ts';
import { accounts, settings, updateSettings } from '../lib/store.ts';
import { setUpWithAi } from '../team/set-up-with-ai.ts';
import { ConnectionForm } from './account-forms.tsx';
import { act, Row, Select } from './controls.tsx';
import { API_CREDIT_GUIDE, creditRequest, moonwalkFaster, moonwalkModelHint, moonwalkModelOptions } from './moonwalk-models.ts';

const SAID = {
  copilot: 'On. The decision model of your GitHub Copilot plan picks each press.',
  key: 'On. OpenAI’s decision model picks each press, paid through your OpenAI key.',
  none: 'A decision model picks each press faster. It comes with a GitHub Copilot plan or an OpenAI key.',
};

export function MoonwalkRows() {
  const model = settings.value?.moonwalk?.model ?? 'auto';
  const now = Date.now();
  return (
    <>
      <Row label="Moonwalk’s model" hint={moonwalkModelHint(model, now)}>
        <Select label="Moonwalk’s model" value={model} options={moonwalkModelOptions(now)}
          onChange={(model) => void act(() => updateSettings({ moonwalk: { model } }), 'Could not save')} />
      </Row>
      <FasterRow />
    </>
  );
}

function FasterRow() {
  const [typing, setTyping] = useState(false);
  const faster = moonwalkFaster(accounts.value);
  if (faster.kind !== 'credit') return <Row label="Moonwalk’s fast presses" hint={SAID[faster.kind]} />;
  const { account } = faster;
  return (
    <>
      <Row stack label="Make Moonwalk much faster" hint={<>
        A decision model picks each press in a fraction of the time, and your ChatGPT plan already includes API credit that pays for it.
        You claim it once, without a payment method. It covers the API only: Codex keeps running on your plan.
      </>}>
        {!typing && <>
          <button type="button" class="button primary small" onClick={() => void setUpWithAi(creditRequest(account))}>Let the AI set it up</button>
          {can('accounts.add') && <button type="button" class="button ghost small" onClick={() => setTyping(true)}>Enter a key myself</button>}
          <button type="button" class="button ghost small" onClick={() => openExternal(API_CREDIT_GUIDE)}>How it works</button>
        </>}
      </Row>
      {typing && <ConnectionForm kind="api" onDone={() => setTyping(false)}
        plan={{ accountId: account.id, login: account.email ?? account.label, service: PLAN_KEY_SERVICE.codex! }} />}
    </>
  );
}
