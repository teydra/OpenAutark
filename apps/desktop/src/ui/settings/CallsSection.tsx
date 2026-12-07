// Calls rebuilt (DESIGN 07.12.2026 §2.8, owner: "an agent should be able to call me – ring or only show it, as the
// situation needs"): Settings › Calls. Voice for calls (voice.engine: Auto, ChatGPT plan – unofficial –, API key engine,
// Free voice; Auto takes the first that can run), how each device rings (Ring with sound / Display only / Never), what
// happens at night (the quiet hours, else 22:00–07:00: display only, or phones may ring for urgent calls), the stop and
// continue words (prefilled from the language, editable; empty = the language's again) and the Audio Port (off by
// default; on shows its address and a token to copy – never printed on the page).
// The per-account switch "Use this ChatGPT plan for calls" lives at that account (the voice package), not here.
// Owns: this page's rows. Never: decides a ring or a stop (the runtime reads these keys, runtime/settings/call-keys.ts).

import { useEffect, useState } from 'preact/hooks';
import { CALL_SETTINGS_DEFAULT, RESUME_WORDS, STOP_WORDS, type CallSettings, type VoiceEngineId } from '../../shared/model/call-live.ts';
import { runtimeNote } from '../calls/call-live-store.ts';
import { useDevices } from '../lib/devices.ts';
import { rpc } from '../lib/rpc.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { ActionButton, CLEAR, Group, Note, Row, Segmented, Select, TextField, Toggle, act, type Option } from './controls.tsx';

type EngineChoice = 'auto' | VoiceEngineId;
const ENGINES: Array<Option<EngineChoice>> = [
  { value: 'auto', label: 'Auto', hint: 'The first that can run: your ChatGPT plan (if switched on for calls), an API key engine, then the free voice' },
  { value: 'codex-live', label: 'ChatGPT plan', hint: 'Unofficial – may stop working; OpenAI does not offer this officially' },
  { value: 'gpt-live', label: 'API key engine', hint: 'Fast and natural; costs money per minute' },
  { value: 'talker', label: 'Free voice', hint: 'Slower, costs nothing' },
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

/** The language's default words (the profile's language, else English). */
function defaults(table: Record<string, string[]>, language: string | undefined): string[] {
  const code = (language ?? 'en').slice(0, 2).toLowerCase();
  return table[code] ?? table.en ?? [];
}

const listOf = (text: string) => text.split(',').map((word) => word.trim()).filter(Boolean);

function save(patch: Partial<CallSettings>): void {
  void act(() => updateSettings({ calls: patch }), 'Could not save');
}

export function CallsSection() {
  const current = settings.value;
  const calls: CallSettings = { ...CALL_SETTINGS_DEFAULT, ...current?.calls };
  const engine: EngineChoice = current?.voice?.engine ?? 'auto';
  const language = current?.profile.language;
  const stop = calls.stopWords ?? defaults(STOP_WORDS, language);
  const resume = calls.resumeWords ?? defaults(RESUME_WORDS, language);
  const ringing = useDevices().filter((device) => device.kind !== 'browser');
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
      <Group title="Stop words" hint="Say one of these in a call and the agents' work stops at once. Then explain; a continue word lets them go on.">
        <Row label="Stop" stack>
          <TextField wide label="Stop words" value={stop.join(', ')} onCommit={(text) => save({ stopWords: listOf(text).length ? listOf(text) : CLEAR })} />
        </Row>
        <Row label="Continue" stack>
          <TextField wide label="Continue words" value={resume.join(', ')} onCommit={(text) => save({ resumeWords: listOf(text).length ? listOf(text) : CLEAR })} />
        </Row>
        <Note tone="muted">Separate words with commas. Empty: the words of your language again.</Note>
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
