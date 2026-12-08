// Calls rebuilt (DESIGN 07.12.2026 §2.8, owner: "an agent should be able to call me – ring or only show it, as the
// situation needs"): Settings › Calls. Voice for calls (voice.engine: Auto, ChatGPT plan – unofficial –, API key engine,
// Free voice; Auto takes the first that can run), how each device rings (Ring with sound / Display only / Never), what
// happens at night (the quiet hours, else 22:00–07:00: display only, or phones may ring for urgent calls), the stop and
// continue words (prefilled with every language's, editable; empty = those again) and the Audio Port (off by
// default; on shows its address and a token to copy – never printed on the page).
// The per-account switch "Live voice with my ChatGPT plan" lives at that account (the voice package), not here.
// A PC on an older Autark (no voice.engine) gets one line naming it instead of the rows (lib/older-pc.ts, 08.12.2026).
// Owns: this page's rows. Never: decides a ring or a stop (the runtime reads these keys, runtime/settings/call-keys.ts).

import { useEffect, useState } from 'preact/hooks';
import { CALL_SETTINGS_DEFAULT, RESUME_WORDS, STOP_WORDS, defaultCallWords, type CallSettings, type VoiceEngineId } from '../../shared/model/call-live.ts';
import { FREE_VOICE_NAME } from '../../shared/model/free-voice.ts';
import { runtimeNote } from '../calls/call-live-store.ts';
import { useDevices } from '../lib/devices.ts';
import { rpc } from '../lib/rpc.ts';
import { olderPcLine, pcLacks } from '../lib/older-pc.ts';
import { settings, systemInfo, updateSettings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { ActionButton, CLEAR, Group, Note, Row, Segmented, Select, TextField, Toggle, act, type Option } from './controls.tsx';

type EngineChoice = 'auto' | VoiceEngineId;
const ENGINES: Array<Option<EngineChoice>> = [
  { value: 'auto', label: 'Auto', hint: 'The first that can run: your ChatGPT plan (if switched on for calls), an API key engine, then the free voice' },
  { value: 'codex-live', label: 'ChatGPT plan', hint: 'Unofficial – may stop working; OpenAI does not offer this officially' },
  { value: 'gpt-live', label: 'API key engine', hint: 'Fast and natural; costs money per minute' },
  { value: 'talker', label: FREE_VOICE_NAME, hint: 'Slower, costs nothing' },
];
type Ring = 'sound' | 'display' | 'never';
const RINGS: Array<Option<Ring>> = [
  { value: 'sound', label: 'Ring with sound' },
  { value: 'display', label: 'Display only' },
  { value: 'never', label: 'Never' },
];
const NIGHT: Array<Option<CallSettings['ringNight']>> = [
  { value: 'display', label: 'Display only' },
  { value: 'phone-sound', label: 'Phone may ring for urgent calls' },
];

const listOf = (text: string) => text.split(',').map((word) => word.trim()).filter(Boolean);

function save(patch: Partial<CallSettings>): void {
  void act(() => updateSettings({ calls: patch }), 'Could not save');
}

export function CallsSection() {
  const current = settings.value;
  // FCMXDOS3 (08.12.2026): the phone's page was on a PC still on an older Autark – it has no voice.engine (nor this page's
  // `calls`, the same release), so "Auto" was a guess and every pick failed. Say which PC it is instead of a wrong value.
  const ringing = useDevices().filter((device) => device.kind !== 'browser'); // a hook: before the early return
  if (pcLacks(current, 'voice.engine')) return <Note tone="muted">{olderPcLine(systemInfo.value, 'call settings', true)}</Note>;
  const calls: CallSettings = { ...CALL_SETTINGS_DEFAULT, ...current?.calls };
  const engine: EngineChoice = current?.voice?.engine ?? 'auto';
  const stop = calls.stopWords ?? defaultCallWords(STOP_WORDS);
  const resume = calls.resumeWords ?? defaultCallWords(RESUME_WORDS);
  const ringOf = (id: string): Ring => calls.devices?.[id] ?? 'sound'; // unset: phones with sound, PCs with sound by day (the night row)
  return (
    <>
      <Group title="Voice for calls">
        <Row label="Voice" hint={ENGINES.find((option) => option.value === engine)?.hint}>
          <Select label="Voice for calls" value={engine} options={ENGINES} onChange={(value) => void act(() => updateSettings({ voice: { engine: value } }), 'Could not save')} />
        </Row>
        <Note tone="muted">A paid or unofficial voice runs only when you switch it on: the ChatGPT plan at its account (Settings › Models), an API key engine with realtime voice on.</Note>
      </Group>
      <Group title="Ringing" hint="How each device may ring when an agent calls you">
        {ringing.map((device) => (
          <Row key={device.id} label={device.name} hint={device.kind === 'phone' ? 'Phone' : 'PC'}>
            <Select label={`Ringing on ${device.name}`} value={ringOf(device.id)} options={RINGS}
              onChange={(value) => save({ devices: { ...calls.devices, [device.id]: value } })} />
          </Row>
        ))}
        {!ringing.length && <Note tone="muted">Your devices show here once they are connected.</Note>}
        <Row label="At night" hint="Your quiet hours, else 22:00–07:00">
          <Segmented label="At night" value={calls.ringNight} options={NIGHT} onChange={(value) => save({ ringNight: value })} />
        </Row>
      </Group>
      <Group title="Stop words" hint="Say one of these in a call, on its own, and the agents' work stops. Then explain; a continue word lets them go on.">
        <Row label="Stop" stack>
          <TextField wide label="Stop words" value={stop.join(', ')} onCommit={(text) => save({ stopWords: listOf(text).length ? listOf(text) : CLEAR })} />
        </Row>
        <Row label="Continue" stack>
          <TextField wide label="Continue words" value={resume.join(', ')} onCommit={(text) => save({ resumeWords: listOf(text).length ? listOf(text) : CLEAR })} />
        </Row>
        <Note tone="muted">Separate words with commas. Empty: the built-in German and English words again.</Note>
      </Group>
      <AudioPortGroup on={calls.audioPort} />
    </>
  );
}

/** Connect other apps (Audio Port): off by default; on shows the address and a token to copy. */
function AudioPortGroup(props: { on: boolean }) {
  const [port, setPort] = useState<{ url?: string; token?: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = (rotate = false) => rpc.call('calls.audioPort', rotate ? { rotate: true } : {})
    .then((answer) => { setPort(answer.on ? answer : null); setProblem(null); })
    .catch((error: unknown) => setProblem(runtimeNote(error)));
  useEffect(() => { if (props.on) void load(); else setPort(null); }, [props.on]);
  const copy = (text: string | undefined) => { if (text) void navigator.clipboard.writeText(text).catch((error: unknown) => toastError(error, 'Not copied')); };
  return (
    <Group title="Connect other apps (Audio Port)" hint="Other apps on this PC can send and hear a call's audio – only from this PC, only with the token">
      <Row label="Audio Port">
        <Toggle label="Audio Port" checked={props.on} onChange={(value) => save({ audioPort: value })} />
      </Row>
      {props.on && port?.url && (
        <>
          <Row label="Address"><code class="call-port-url">{port.url}</code><ActionButton variant="ghost" label="Copy" onClick={() => copy(port.url)} /></Row>
          <Row label="Token"><code class="call-port-token">••••••••</code><ActionButton variant="ghost" label="Copy" onClick={() => copy(port.token)} /><ActionButton variant="ghost" label="New token" onClick={() => void load(true)} /></Row>
        </>
      )}
      {props.on && problem && <Note tone="muted">{problem}</Note>}
    </Group>
  );
}
