// Settings › Models › Moonwalk: what hears the person, what clicks for them, and the correction of heard words.
// Owns: these rows. Never: which way fits or is used by itself (shared/model/moon-ways.ts), the words about a way
// (onboarding/moonwalk-text.ts), the settings' defaults.

import { CLICKING, CLICKING_WAYS, HEARING, HEARING_WAYS, wayFits, type ClickingWay, type HearingWay } from '../../shared/model/moon-ways.ts';
import { moonHere, moonNow } from '../lib/moonwalk.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { CLICKING_NAMES, CORRECT_LINE, CREDITS_LEAD, CREDITS_NOTE, CREDITS_REQUEST, FASTER_LINE, FASTEST_EARS, HEARING_NAMES, LET_AI, wayText } from '../onboarding/moonwalk-text.ts';
import { setUpWithAi } from '../team/set-up-with-ai.ts';
import { ActionButton, CLEAR, Group, Row, Select, Toggle, act, type Option } from './controls.tsx';

const AUTO = 'auto';
const TESTED = 'Speeds and prices are from our own tests on a practice screen.';

/** Automatic first, then every way; one whose login or key is missing says what it needs. */
function options<T extends HearingWay | ClickingWay>(ways: readonly T[], names: Record<T, string>, fits: (id: T) => boolean, now: T | undefined): Array<Option<T | typeof AUTO>> {
  return [
    { value: AUTO, label: 'Automatic', hint: now ? `Now: ${names[now]}` : 'Nothing fits yet' },
    ...ways.map((id) => ({ value: id, label: names[id], hint: wayText(id, moonHere.value), disabled: !fits(id) })),
  ];
}

export function Moonwalk() {
  const facts = moonHere.value;
  const plan = moonNow.value;
  const chosen = settings.value?.moonwalk;
  const save = (moonwalk: { hearing?: HearingWay; clicking?: ClickingWay; correct?: boolean }) => void act(() => updateSettings({ moonwalk }), 'Could not save');
  const hearing = plan.hearing ? wayText(plan.hearing, facts) : 'Nothing here can hear you yet';
  const clicking = plan.clicking ? wayText(plan.clicking, facts) : 'Connect an AI first';
  return (
    <Group title="Moonwalk" id="settings-moonwalk" hint={`You talk, and Moonwalk clicks and types for you. ${TESTED}`}>
      <Row label="Hears you" hint={`${hearing}.${plan.hearing === 'deepgram' ? '' : ` ${FASTEST_EARS}`}`}>
        <Select label="What hears you in Moonwalk" value={chosen?.hearing ?? AUTO}
          options={options(HEARING_WAYS, HEARING_NAMES, (id) => wayFits(HEARING[id], facts), plan.hearing)}
          onChange={(value) => save({ hearing: value === AUTO ? CLEAR : value })} />
      </Row>
      <Row label="Clicks for you" hint={`${clicking}.${plan.hint === 'faster' ? ` ${FASTER_LINE}` : ''}`}>
        <Select label="What clicks for you in Moonwalk" value={chosen?.clicking ?? AUTO}
          options={options(CLICKING_WAYS, CLICKING_NAMES, (id) => wayFits(CLICKING[id], facts), plan.clicking)}
          onChange={(value) => save({ clicking: value === AUTO ? CLEAR : value })} />
      </Row>
      {plan.hint === 'credits' && (
        <Row label="A faster model is free in your plan" hint={`${CREDITS_LEAD} ${CREDITS_NOTE}`}>
          <ActionButton variant="primary" label={LET_AI} onClick={() => void setUpWithAi(CREDITS_REQUEST)} />
        </Row>
      )}
      <Row label="Correct heard words" hint={facts.has.has('chatgpt') ? CORRECT_LINE : 'Needs a ChatGPT plan.'}>
        <Toggle label="Correct heard words" checked={plan.correct} disabled={!facts.has.has('chatgpt') || !plan.hearing} onChange={(correct) => save({ correct })} />
      </Row>
    </Group>
  );
}
