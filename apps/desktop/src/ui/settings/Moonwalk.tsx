// Settings › Moonwalk: open it here, find the other ways to it, set the length and pace.
// Owns: the person's settings and links. Never: changes the switches that grant access to a device.
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { MOON_KEYS } from '../../shared/api/desktop.ts';
import { usePhoneAgents } from '../lib/agents-phone.ts';
import { bridge, os } from '../lib/platform.ts';
import { navigate } from '../lib/router.ts';
import { bubbleState } from '../pwa/bubble-handle.tsx';
import { onNative, sendNative } from '../pwa/native-port.ts';
import { desktopBubble } from '../shell/DesktopBubbleHandle.tsx';
import { canOpenMoonwalk, openMoonwalk } from '../workspace/moonwalk.ts';
import { settingsSearch } from './SettingsNav.tsx';
import { MOONWALK_INSTRUCTIONS_MAX, MOONWALK_MINUTES, moonwalkSpeed, type MoonwalkSettings as Own, type MoonwalkSpeed } from '../../shared/model/moonwalk.ts';
import { MoonwalkFasterRow } from './MoonwalkFaster.tsx';
import { moonwalkModelHint, moonwalkModelOptions } from './moonwalk-models.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { Group, Row, Segmented, Select, act } from './controls.tsx';

const SPEEDS: Array<{ value: MoonwalkSpeed; label: string }> = [{ value: 'deliberate', label: 'Deliberate' }, { value: 'balanced', label: 'Balanced' }, { value: 'fast', label: 'Fast' }];
const PLACES: Array<{ value: NonNullable<Own['panel']>; label: string }> = [{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }];
const POINTERS: Array<{ value: NonNullable<Own['pointer']>; label: string }> = [{ value: 'own', label: 'Its own' }, { value: 'mine', label: 'Mine' }];
const save = (moonwalk: Own) => void act(() => updateSettings({ moonwalk }), 'Could not save');

/** What the person always wants, in their own words. Saved when they leave the field. */
function Instructions(props: { value: string }) {
  const [draft, setDraft] = useState(props.value);
  useLayoutEffect(() => setDraft(props.value), [props.value]);
  return (
    <textarea class="set-textarea" style={{ marginTop: '12px' }} aria-label="Instructions for Moonwalk" rows={4} maxLength={MOONWALK_INSTRUCTIONS_MAX} spellcheck value={draft}
      placeholder="For example: Compare prices with shipping. Answer in two sentences."
      onInput={(event) => setDraft(event.currentTarget.value)}
      onBlur={(event) => { const typed = event.currentTarget.value.trim(); if (typed !== props.value) save({ instructions: typed }); }} />
  );
}

const OFFERED: number[] = [2, MOONWALK_MINUTES.default, 10, 20];

/** How a person starts Moonwalk here: every way opens the same live panel, which listens at once. */
function WaysIn() {
  const phone = usePhoneAgents();
  const bubble = desktopBubble.value;
  const keys = os === 'mac' ? '⌃⌥M' : MOON_KEYS.replace('Control', 'Ctrl');
  const [wake, setWake] = useState<boolean>();
  useEffect(() => {
    if (!phone) return;
    const off = onNative('bubble.hey', msg => setWake(msg.ready === true));
    const read = () => { sendNative({ t: 'bubble.hey' }); };
    read();
    window.addEventListener('focus', read);
    return () => { off(); window.removeEventListener('focus', read); };
  }, [!!phone, bubbleState.value]);
  if (!canOpenMoonwalk()) return null;
  const voiceHint = (on: boolean, out: boolean) => {
    const example = '“Hey Autark, Moonwalk, find my open orders.”';
    if (!on) return 'Hey Autark is off. Once it’s on, say ' + example;
    return (out ? 'Say ' : 'Show the bubble, then say ') + example;
  };
  return (
    <Group title="Start Moonwalk" hint="Say what you want done. Moonwalk clicks and types for you, and asks you when something is unclear.">
      <Row label={phone ? 'On this phone' : 'On this computer'} hint={phone ? 'Tap the moon at the top of the app, then just talk. Autark steps aside.'
        : bubble.moonKeys ? `Press ${keys}, tap the moon in the floating bubble, or choose Moonwalk in the tray. Then just talk. Press ${keys} again to stop.`
          : `${keys} is unavailable. Tap the moon in the floating bubble or choose Moonwalk in the tray, then just talk.`}>
        <button type="button" class="button primary small" onClick={openMoonwalk}>Open Moonwalk</button>
      </Row>
      {!phone && os === 'windows' && <Row label="By voice" hint={voiceHint(!!settings.value?.voice.hey, bubble.out)}>
        {!settings.value?.voice.hey ? <button type="button" class="button ghost small" onClick={() => { settingsSearch.value = 'Hey Autark'; navigate({ view: 'settings', section: 'general' }); }}>Set up</button>
          : !bubble.out && <button type="button" class="button ghost small" onClick={() => bridge?.bubbleHandle?.('press')}>Show bubble</button>}
      </Row>}
      {phone && <Row label="From any app" hint="Open the bubble, tap the moon beside the call button, then just talk. Tap the moon again to stop.">
        {!bubbleState.value.out && <button type="button" class="button ghost small" onClick={() => sendNative({ t: 'bubble.pull' })}>Show bubble</button>}
      </Row>}
      {phone && wake !== undefined && <Row label="By voice" hint={voiceHint(wake, bubbleState.value.out)}>
        {!wake && <button type="button" class="button ghost small" onClick={() => sendNative({ t: 'bubble.gear' })}>Set up</button>}
      </Row>}
    </Group>
  );
}

export function MoonwalkSettings() {
  const own = settings.value?.moonwalk;
  const minutes = own?.minutes ?? MOONWALK_MINUTES.default;
  const offered = OFFERED.includes(minutes) ? OFFERED : [...OFFERED, minutes].sort((a, b) => a - b); // set by hand in the file
  const model = own?.model ?? 'auto';
  const now = Date.now();
  const options = offered.map((n) => ({ value: String(n), label: n === 1 ? '1 minute' : `${n} minutes` }));
  return (
    <>
    <WaysIn />
    <Group title="Your jobs" id="settings-moonwalk">
      <Row label="Model" hint={moonwalkModelHint(model, now)}>
        <Select label="Model Moonwalk works with" value={model} options={moonwalkModelOptions(now)} onChange={(model) => save({ model })} />
      </Row>
      <MoonwalkFasterRow />
      <Row label="Time limit per job" hint="When time runs out, Moonwalk stops and says how far it got">
        <Select label="Time limit per job" value={String(minutes)} options={options}
          onChange={(value) => void act(() => updateSettings({ moonwalk: { minutes: Number(value) } }), 'Could not save')} />
      </Row>
      <Row label="Speed" hint="Deliberate moves the pointer and types at a person's pace, so you can follow">
        <Segmented label="Moonwalk speed" value={moonwalkSpeed(own)} options={SPEEDS} onChange={(speed) => save({ speed })} />
      </Row>
      {!!bridge && <Row label="Mouse pointer" hint="With its own, yours stays free where the program allows it. With yours, you see it go to each press.">
        <Segmented label="Which pointer Moonwalk uses" value={own?.pointer ?? 'own'} options={POINTERS} onChange={(pointer) => save({ pointer })} />
      </Row>}
      {!!bridge && <Row label="Panel opens" hint="At the top of the screen. You can also drag it there.">
        <Segmented label="Where Moonwalk's panel opens" value={own?.panel ?? 'center'} options={PLACES} onChange={(panel) => save({ panel })} />
      </Row>}
    </Group>
    <Group title="Your instructions" hint="Moonwalk keeps to these in every job you give it">
      <Instructions value={own?.instructions ?? ''} />
    </Group>
    </>
  );
}
