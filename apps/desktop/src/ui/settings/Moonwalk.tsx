// Settings › Moonwalk: start here, find the other ways in, set the length and pace.
// Owns: the person's settings and links. Never: changes the switches that grant access to a device.
import { useEffect, useState } from 'preact/hooks';
import { MOON_KEYS } from '../../shared/api/desktop.ts';
import { usePhoneAgents } from '../lib/agents-phone.ts';
import { bridge, os } from '../lib/platform.ts';
import { navigate } from '../lib/router.ts';
import { bubbleState } from '../pwa/bubble-handle.tsx';
import { onNative, sendNative } from '../pwa/native-port.ts';
import { desktopBubble } from '../shell/DesktopBubbleHandle.tsx';
import { openMoonwalk } from '../workspace/moonwalk.ts';
import { phonePane } from '../workspace/phone-tabs.ts';
import { settingsSearch } from './SettingsNav.tsx';
import { MOONWALK_MINUTES } from '../../shared/model/moonwalk.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { Group, Row, Select, Toggle, act } from './controls.tsx';

const OFFERED: number[] = [2, MOONWALK_MINUTES.default, 10, 20];

function WaysIn() {
  const phone = usePhoneAgents();
  const bubble = desktopBubble.value;
  const quick = !!bridge && bubble.moonKeys !== undefined;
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
  const start = () => {
    if (quick) bridge?.bubbleHandle?.('moonwalk');
    else { navigate({ view: 'tasks' }); openMoonwalk(); }
  };
  const jump = (section: 'devices' | 'general', words: string) => {
    settingsSearch.value = words;
    navigate({ view: 'settings', section });
  };
  const missing = phone && (!phone.on || phone.screen !== 'on');
  const say = 'Say “Hey Autark, Moonwalk, …” followed by your job.';
  return (
    <Group title="Start a job" hint="Tell Moonwalk what to do. It clicks and types for you, leaving the last press to you for things like paying.">
      <Row label={phone ? 'On this phone' : 'On the web'} hint={phone ? 'Tap the moon at the top of the app.' : 'Press the moon beside the address in Autark’s browser.'}>
        <button type="button" class="button primary small" onClick={start}>Open Moonwalk</button>
      </Row>
      {phone && phonePane() && <Row label="On the web" hint="Choose Browser after tapping the moon, or tap the moon beside the address." />}
      {missing && <Row label="Phone use is off" hint="Moonwalk needs access to the screen to work in your apps.">
        <button type="button" class="button ghost small" onClick={() => jump('devices', phone.on ? 'Use its screen and apps' : 'Agents may work on this phone')}>Set up</button>
      </Row>}
      {quick && <Row label="From any app" hint={bubble.moonKeys ? `Press ${keys} or choose Moonwalk in the tray.` : `${keys} is unavailable. Choose Moonwalk in the tray.`} />}
      {quick && os === 'windows' && <Row label="By voice" hint={!settings.value?.voice.hey ? 'Hey Autark is off.' : bubble.out ? say : 'Show the bubble to use Hey Autark.'}>
        {!settings.value?.voice.hey ? <button type="button" class="button ghost small" onClick={() => jump('general', 'Hey Autark')}>Set up</button>
          : !bubble.out && <button type="button" class="button ghost small" onClick={() => bridge?.bubbleHandle?.('press')}>Show bubble</button>}
      </Row>}
      {phone && !missing && <Row label="From any app" hint="Open the bubble, type or dictate a job, then tap the moon beside the microphone.">
        {!bubbleState.value.out && <button type="button" class="button ghost small" onClick={() => sendNative({ t: 'bubble.pull' })}>Show bubble</button>}
      </Row>}
      {phone && !missing && wake !== undefined && <Row label="By voice" hint={!wake ? 'Hey Autark is off.' : bubbleState.value.out ? say : 'Show the bubble to use Hey Autark.'}>
        {!wake && <button type="button" class="button ghost small" onClick={() => sendNative({ t: 'bubble.gear' })}>Set up</button>}
      </Row>}
    </Group>
  );
}

export function MoonwalkSettings() {
  const own = settings.value?.moonwalk;
  const minutes = own?.minutes ?? MOONWALK_MINUTES.default;
  const offered = OFFERED.includes(minutes) ? OFFERED : [...OFFERED, minutes].sort((a, b) => a - b); // set by hand in the file
  const options = offered.map((n) => ({ value: String(n), label: n === 1 ? '1 minute' : `${n} minutes` }));
  return (
    <>
    <WaysIn />
    <Group title="Your jobs" id="settings-moonwalk">
      <Row label="Longest job" hint="Then it stops and says how far it got; it can go on from there">
        <Select label="Longest Moonwalk job" value={String(minutes)} options={options}
          onChange={(value) => void act(() => updateSettings({ moonwalk: { minutes: Number(value) } }), 'Could not save')} />
      </Row>
      <Row label="Slow enough to follow" hint="In the browser only, Moonwalk moves the pointer and types at a person's pace.">
        <Toggle label="Moonwalk slow enough to follow" checked={own?.slow ?? false}
          onChange={(value) => void act(() => updateSettings({ moonwalk: { slow: value } }), 'Could not save')} />
      </Row>
    </Group>
    </>
  );
}
