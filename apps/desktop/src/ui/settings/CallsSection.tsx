// Calls rebuilt (DESIGN 07.12.2026 §2.8, owner: "an agent should be able to call me – ring or only show it, as the
// situation needs"): Settings › Calls. Voice for calls (voice.engine: Auto, ChatGPT plan – unofficial –, API key engine,
// Free voice; Auto takes the first that can run), how each device rings (Ring with sound / Display only / Never), what
// happens at night (the quiet hours, else 22:00–07:00: display only, or phones may ring for urgent calls), the stop and
// continue words (prefilled with every language's, editable; empty = those again) and the Audio Port (off by
// default; on shows its address and a token to copy – never printed on the page).
// The per-account switch "Live voice with my ChatGPT plan" lives at that account (the voice package), not here.
// Owns: this page's rows. Never: decides a ring or a stop (the runtime reads these keys, runtime/settings/call-keys.ts).

import { t } from '../lib/i18n.ts';
import { useEffect, useState } from 'preact/hooks';
import { CALL_SETTINGS_DEFAULT, RESUME_WORDS, STOP_WORDS, defaultCallWords, type CallSettings, type VoiceEngineId } from '../../shared/model/call-live.ts';
import { runtimeNote } from '../calls/call-live-store.ts';
import { useDevices } from '../lib/devices.ts';
import { rpc } from '../lib/rpc.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { ActionButton, CLEAR, Group, Note, Row, Segmented, Select, TextField, Toggle, act, type Option } from './controls.tsx';

type EngineChoice = 'auto' | VoiceEngineId;
const engines = (): Array<Option<EngineChoice>> => [
  { value: 'auto', label: t('calls.auto'), hint: t('calls.engineOrder') },
  { value: 'codex-live', label: t('calls.plan'), hint: t('calls.unofficial') },
  { value: 'gpt-live', label: t('calls.apiEngine'), hint: t('calls.paidHint') },
  { value: 'talker', label: t('calls.freeVoiceShort'), hint: t('calls.freeHint') },
];
type Ring = 'sound' | 'display' | 'never';
const rings = (): Array<Option<Ring>> => [
  { value: 'sound', label: t('calls.sound') },
  { value: 'display', label: t('calls.displayOnly') },
  { value: 'never', label: t('calls.never') },
];
const night = (): Array<Option<CallSettings['ringNight']>> => [
  { value: 'display', label: t('calls.displayOnly') },
  { value: 'phone-sound', label: t('calls.urgent') },
];

const listOf = (text: string) => text.split(',').map((word) => word.trim()).filter(Boolean);

function save(patch: Partial<CallSettings>): void {
  void act(() => updateSettings({ calls: patch }), t('calls.saveError'));
}

export function CallsSection() {
  const current = settings.value;
  const calls: CallSettings = { ...CALL_SETTINGS_DEFAULT, ...current?.calls };
  const engine: EngineChoice = current?.voice?.engine ?? 'auto';
  const stop = calls.stopWords ?? defaultCallWords(STOP_WORDS);
  const resume = calls.resumeWords ?? defaultCallWords(RESUME_WORDS);
  const ringing = useDevices().filter((device) => device.kind !== 'browser');
  const ringOf = (id: string): Ring => calls.devices?.[id] ?? 'sound'; // unset: phones with sound, PCs with sound by day (the night row)
  return (
    <>
      <Group title={t('calls.voiceForCalls')}>
        <Row label={t('calls.voice')} hint={engines().find((option) => option.value === engine)?.hint}>
          <Select label={t('calls.voiceForCalls')} value={engine} options={engines()} onChange={(value) => void act(() => updateSettings({ voice: { engine: value } }), t('calls.saveError'))} />
        </Row>
        <Note tone="muted">{t('calls.engineHint')}</Note>
      </Group>
      <Group title={t('calls.ringing')} hint={t('calls.ringingHint')}>
        {ringing.map((device) => (
          <Row key={device.id} label={device.name} hint={device.kind === 'phone' ? 'Phone' : 'PC'}>
            <Select label={`Ringing on ${device.name}`} value={ringOf(device.id)} options={rings()}
              onChange={(value) => save({ devices: { ...calls.devices, [device.id]: value } })} />
          </Row>
        ))}
        {!ringing.length && <Note tone="muted">{t('calls.noDevices')}</Note>}
        <Row label={t('calls.atNight')} hint={t('calls.quietHours')}>
          <Segmented label={t('calls.atNight')} value={calls.ringNight} options={night()} onChange={(value) => save({ ringNight: value })} />
        </Row>
      </Group>
      <Group title={t('calls.stopWords')} hint={t('calls.stopWordsHint')}>
        <Row label={t('calls.stop')} stack>
          <TextField wide label={t('calls.stopWords')} value={stop.join(', ')} onCommit={(text) => save({ stopWords: listOf(text).length ? listOf(text) : CLEAR })} />
        </Row>
        <Row label={t('calls.continue')} stack>
          <TextField wide label={t('calls.continueWords')} value={resume.join(', ')} onCommit={(text) => save({ resumeWords: listOf(text).length ? listOf(text) : CLEAR })} />
        </Row>
        <Note tone="muted">{t('calls.wordHint')}</Note>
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
  const copy = (text: string | undefined) => { if (text) void navigator.clipboard.writeText(text).catch((error: unknown) => toastError(error, t('calls.copyError'))); };
  return (
    <Group title={t('calls.connectApps')} hint={t('calls.audioHint')}>
      <Row label={t('calls.audioPort')}>
        <Toggle label={t('calls.audioPort')} checked={props.on} onChange={(value) => save({ audioPort: value })} />
      </Row>
      {props.on && port?.url && (
        <>
          <Row label={t('calls.address')}><code class="call-port-url">{port.url}</code><ActionButton variant="ghost" label={t('calls.copy')} onClick={() => copy(port.url)} /></Row>
          <Row label={t('calls.token')}><code class="call-port-token">••••••••</code><ActionButton variant="ghost" label={t('calls.copy')} onClick={() => copy(port.token)} /><ActionButton variant="ghost" label={t('calls.newToken')} onClick={() => void load(true)} /></Row>
        </>
      )}
      {props.on && problem && <Note tone="muted">{problem}</Note>}
    </Group>
  );
}
