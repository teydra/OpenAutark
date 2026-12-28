// Settings › Models › Moonwalk: how it works when the person gives it a job (ui/workspace/MoonBar.tsx, on a phone MoonSheet.tsx).
// Owns: this group. Never: starts a job, or changes how an agent's own Moonwalk jobs run.
import { MOONWALK_MINUTES } from '../../shared/model/moonwalk.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { Group, Row, Select, Toggle, act } from './controls.tsx';

const OFFERED: number[] = [2, MOONWALK_MINUTES.default, 10, 20];

export function MoonwalkSettings() {
  const own = settings.value?.moonwalk;
  const minutes = own?.minutes ?? MOONWALK_MINUTES.default;
  const offered = OFFERED.includes(minutes) ? OFFERED : [...OFFERED, minutes].sort((a, b) => a - b); // set by hand in the file
  const options = offered.map((n) => ({ value: String(n), label: n === 1 ? '1 minute' : `${n} minutes` }));
  return (
    <Group title="Moonwalk" id="settings-moonwalk" hint="You say what to do on a web page or on your phone, it clicks and types. Start it with the moon: in Autark's browser, or at the top of the Android app.">
      <Row label="Longest job" hint="Then it stops and says how far it got; it can go on from there">
        <Select label="Longest Moonwalk job" value={String(minutes)} options={options}
          onChange={(value) => void act(() => updateSettings({ moonwalk: { minutes: Number(value) } }), 'Could not save')} />
      </Row>
      <Row label="Slow enough to follow" hint="The pointer moves and types at a person's pace, so jobs take longer">
        <Toggle label="Moonwalk slow enough to follow" checked={own?.slow ?? false}
          onChange={(value) => void act(() => updateSettings({ moonwalk: { slow: value } }), 'Could not save')} />
      </Row>
    </Group>
  );
}
