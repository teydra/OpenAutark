// Owns: the call voice in Models and Audio Port in Apps. Never: when a call may ring.
import { useEffect, useState } from 'preact/hooks';
import { talksLive, useValue, voiceDefault } from '../../shared/model/models-uses.ts';
import { servesModel } from '../../shared/model/providers.ts';
import type { VoiceEngineId } from '../../shared/model/call-live.ts';
import { FREE_VOICE_NAME } from '../../shared/model/free-voice.ts';
import { canPlanVoice, PLAN_VOICE_HINT, PLAN_VOICE_LABEL, planVoiceOffLine, planVoiceSwitchName } from '../../shared/model/plan-voice.ts';
import { runtimeNote } from '../calls/call-live-store.ts';
import { rpc } from '../lib/rpc.ts';
import { accounts, models, settings, updateSettings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { ActionButton, Group, Note, Row, Select, Toggle, act, type Option } from './controls.tsx';

type Choice = Option<string> & { engine: 'auto' | VoiceEngineId };
const ENGINES: Choice[] = [
  { value: 'auto', engine: 'auto', label: 'Auto', hint: 'The first that can run: your ChatGPT plan (if switched on for calls), an API key engine, then the free voice' },
  { value: 'codex-live', engine: 'codex-live', label: 'ChatGPT plan', hint: 'Unofficial – may stop working; OpenAI does not offer this officially' },
  { value: 'gpt-live', engine: 'gpt-live', label: 'OpenAI Live · API key', hint: 'Fast and natural; costs money per minute' },
  { value: 'talker', engine: 'talker', label: FREE_VOICE_NAME, hint: 'Slower, costs nothing' },
];
export function CallVoice() {
  const options = [...ENGINES];
  // The socket engines share routing.voice. Set the model and engine together, including on a PC with both keys.
  for (const account of accounts.value) {
    const { provider } = account;
    if (!account.enabled || !['openai', 'google', 'compatible'].includes(provider)) continue;
    const listed = models.value.filter((model) => talksLive(model) && servesModel(account, model)).map((model) => model.model);
    for (const model of listed.length ? listed : [voiceDefault(provider)]) {
      const value = `${provider}:${model}`;
      if (model && !options.some((one) => one.value === value)) options.push({
        value, label: model, engine: provider === 'google' ? 'gemini-live' : 'gpt-realtime', hint: 'Realtime voice · billed to your API key',
      });
    }
  }
  const engine = settings.value?.voice?.engine ?? 'auto';
  const route = useValue(settings.value?.routing, 'voice');
  const socket = engine === 'gemini-live' || engine === 'gpt-realtime';
  const current = socket && route.includes(':') ? route : engine;
  if (!options.some((one) => one.value === current)) options.push({ value: current, engine, label: current, disabled: true });
  const choose = (value: string) => updateSettings({
    voice: { engine: options.find((one) => one.value === value)!.engine, realtime: 'auto' },
    routing: { voice: value.includes(':') ? value : 'auto' },
  });
  return (
      <Group title="Calling" id="settings-calling">
        <Row label="Voice" hint={options.find((option) => option.value === current)?.hint}>
          <Select label="Voice for calls" value={current} options={options} onChange={(value) => void act(() => choose(value), 'Could not save')} />
        </Row>
        {accounts.value.filter(canPlanVoice).map((account) => (
          <Row key={account.id} label={PLAN_VOICE_LABEL} hint={planVoiceOffLine(account) ?? [account.email, PLAN_VOICE_HINT].filter(Boolean).join(' · ')}>
            <Toggle label={planVoiceSwitchName(account)} checked={account.planVoice === true}
              onChange={(planVoice) => void act(() => rpc.call('accounts.update', { id: account.id, planVoice }), 'Could not save')} />
          </Row>
        ))}
      </Group>
  );
}

/** Connect other apps (Audio Port): off by default; on shows the address and a token to copy. */
export function AudioPortGroup() {
  const on = settings.value?.calls?.audioPort ?? false;
  const [port, setPort] = useState<{ url?: string; token?: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = (rotate = false) => rpc.call('calls.audioPort', rotate ? { rotate: true } : {})
    .then((answer) => { setPort(answer.on ? answer : null); setProblem(null); })
    .catch((error: unknown) => setProblem(runtimeNote(error)));
  useEffect(() => { if (on) void load(); else setPort(null); }, [on]);
  const copy = (text: string | undefined) => { if (text) void navigator.clipboard.writeText(text).catch((error: unknown) => toastError(error, 'Not copied')); };
  return (
    <Group title="Connect other apps (Audio Port)" hint="Other apps on this PC can send and hear a call's audio – only from this PC, only with the token">
      <Row label="Audio Port">
        <Toggle label="Audio Port" checked={on} onChange={(value) => void act(() => updateSettings({ calls: { audioPort: value } }), 'Could not save')} />
      </Row>
      {on && port?.url && (
        <>
          <Row label="Address"><code class="call-port-url">{port.url}</code><ActionButton variant="ghost" label="Copy" onClick={() => copy(port.url)} /></Row>
          <Row label="Token"><code class="call-port-token">••••••••</code><ActionButton variant="ghost" label="Copy" onClick={() => copy(port.token)} /><ActionButton variant="ghost" label="New token" onClick={() => void load(true)} /></Row>
        </>
      )}
      {on && problem && <Note tone="muted">{problem}</Note>}
    </Group>
  );
}
