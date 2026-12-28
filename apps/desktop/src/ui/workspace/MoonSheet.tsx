// Moonwalk on a phone: the sheet behind the moon in the top row (shell/MobileShell.tsx). The person types or speaks a job
// and says where it works: in the apps of this phone, or in the browser of its PC. The person's own job stands here with
// its step and Stop, then its answer, wherever it works. While the phone's screen is not open to agents, the one switch
// that is missing stands in the field's place. Only in the app that can offer this (moonwalk.ts moonOnPhone).
// Owns: this sheet and the choice of where. Never: the line, the answer and the field (MoonBar.tsx), or the jobs
// (moonwalk.ts, runtime/phone/moon-person.ts).

import { useEffect, useState } from 'preact/hooks';
import { orderOf } from '../../shared/model/moonwalk.ts';
import { letAgentsUseScreen, letAgentsWork, screenHint, usePhoneAgents, type PhoneAgentsState } from '../lib/agents-phone.ts';
import { Panel } from '../lib/panel.tsx';
import { Row, Segmented, useInline } from '../settings/controls.tsx';
import { MoonAnswer, MoonField, MoonLine } from './MoonBar.tsx';
import { moonOnPhone, moonSheetOpen, myMoonJob, startMoonwalk, watchMoonwalk } from './moonwalk.ts';
import { phonePane } from './phone-tabs.ts';

type Where = 'phone' | 'browser';

const WHERE_KEY = 'wf.moonwalkWhere';
const WHERE = [{ value: 'phone' as const, label: 'This phone' }, { value: 'browser' as const, label: 'PC’s browser' }];
const ABOUT: Record<Where, string> = {
  phone: 'It leaves Autark and works in your other apps. The bubble shows each step, and its ✕ stops it.',
  browser: 'It works on a web page, in a tab of its own on your PC.',
};

function lastWhere(): Where {
  try { return localStorage.getItem(WHERE_KEY) === 'browser' ? 'browser' : 'phone'; } catch { return 'phone'; }
}

function keepWhere(where: Where): void {
  try { localStorage.setItem(WHERE_KEY, where); } catch { /* storage may be blocked: the choice holds while the sheet is open */ }
}

/** The one switch of this phone that still keeps Moonwalk from its screen (the same ones as in Settings › Devices). */
function MissingSwitch(props: { state: PhoneAgentsState }) {
  const { state } = props;
  const inline = useInline();
  const tap = (send: () => boolean) => void inline.run(async () => {
    if (!send()) throw new Error('The app did not answer. Close Autark and open it again.');
  });
  const step = state.on && state.screen === 'step';
  return (
    <Row label={state.on ? 'Use its screen and apps' : 'Agents may work on this phone'} inline={inline}
      hint={step ? screenHint(state) : state.on ? 'Moonwalk needs it to see the screen, tap and type.' : 'Moonwalk needs it. Now it is off for all your companies on this phone.'}>
      <button type="button" class="button small" disabled={inline.busy} onClick={() => tap(() => (state.on ? letAgentsUseScreen(true) : letAgentsWork(true)))}>
        {step ? 'Open' : 'Turn on'}
      </button>
    </Row>
  );
}

function Sheet() {
  const [chosen, setChosen] = useState<Where>(lastWhere);
  const state = usePhoneAgents();
  const job = myMoonJob();
  const pc = phonePane(); // this app shows a PC's side panel: that PC has the browser
  const where: Where = pc ? chosen : 'phone';
  const ready = where === 'browser' || (state?.on === true && state.screen === 'on');
  useEffect(watchMoonwalk, []);
  return (
    // with a job here the sheet opens without the keyboard, which would cover the answer (lib/panel.tsx focuses the first field)
    <div class="moon-sheet-body" tabIndex={-1} {...(job ? { autofocus: true } : {})}>
      {job && (job.end
        ? <MoonAnswer key={job.id} job={job} end={job.end} />
        : <><p class="moon-order">{orderOf(job)}</p><MoonLine key={job.id} job={job} /></>)}
      {(!job || job.end) && (
        <>
          {pc && <Segmented label="Where it works" value={where} options={WHERE} onChange={(next) => { setChosen(next); keepWhere(next); }} />}
          <p class="moon-about">{ABOUT[where]}</p>
          {ready
            ? <MoonField place="phone" placeholder="What should Moonwalk do?" start={(order) => startMoonwalk(order, where === 'phone' ? { phone: true } : {})} />
            : state && <MissingSwitch state={state} />}
        </>
      )}
    </div>
  );
}

export function MoonSheet() {
  return (
    <Panel open={moonSheetOpen.value && moonOnPhone()} onClose={() => { moonSheetOpen.value = false; }} title="Moonwalk" class="moon-sheet">
      <Sheet />
    </Panel>
  );
}
