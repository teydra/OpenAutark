// Owns: the call voice in Models and Audio Port in General. Never: when a call may ring.
import { useEffect, useState } from 'preact/hooks';
import { talksLive, useValue, voiceDefault } from '../../shared/model/models-uses.ts';
import { servesModel } from '../../shared/model/providers.ts';
import type { VoiceEngineId } from '../../shared/model/call-live.ts';
import { runtimeNote } from '../calls/call-live-store.ts';
import { rpc } from '../lib/rpc.ts';
import { accounts, models, settings, updateSettings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { ActionButton, Group, Note, Row, Select, Toggle, act, type Option } from './controls.tsx';
import { pcThere, thePc } from './place.ts';

type Choice = Option<string> & { engine: VoiceEngineId };
const VIDEO_NO_PLAN = '$0.05/min on your API key · $0.07/min while it looks at a shared screen or camera';
const PLAN: Choice = { value: 'codex-live', engine: 'codex-live', label: 'ChatGPT plan', hint: 'Uses your ChatGPT plan\'s voice limit' };
const GPT_LIVE: Choice = { value: 'gpt-live', engine: 'gpt-live', label: 'OpenAI Live · API key', hint: 'Fast and natural; costs money per minute' };

const VIDEO: Choice = { value: 'gpt-live-video', engine: 'gpt-live', label: 'Video · OpenAI Live 1.2 · API key', hint: 'Talks on your ChatGPT plan · $0.07/min on your API key while it looks at a shared screen or camera' };

/**
 * The call voice: one plain choice, no Auto (the CEO, 17.12.2026) – what calls use now. Offered: the engines this company has a
 * login or key for. Nothing picked yet: the first of them shows; a ChatGPT plan sets it (shared/model/voice-choice.ts), a pick sticks.
 */
export function CallVoice() {
  const options: Choice[] = [];
  const plan = accounts.value.some((account) => account.provider === 'codex');
  if (plan) options.push(PLAN);
  if (accounts.value.some((account) => account.provider === 'openai' && account.auth !== 'cli')) options.push(GPT_LIVE, plan ? VIDEO : { ...VIDEO, hint: VIDEO_NO_PLAN });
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
  const engine = settings.value?.voice?.engine;
  const route = useValue(settings.value?.routing, 'voice');
  const socket = engine === 'gemini-live' || engine === 'gpt-realtime';
  const video = engine === 'gpt-live' && settings.value?.voice?.apiVideo;
  const current = video ? VIDEO.value : engine ? (socket && route.includes(':') ? route : engine) : options[0]?.value;
  if (engine && current && !options.some((one) => one.value === current)) options.push({ value: current, engine, label: current, disabled: true });
  const choose = (value: string) => updateSettings({
    voice: { engine: options.find((one) => one.value === value)!.engine, realtime: 'auto', apiVideo: value === VIDEO.value },
    routing: { voice: value.includes(':') ? value : 'auto' },
  });
  return (
      <Group title="Calling" id="settings-calling">
        {current
          ? <Row label="Voice" hint={options.find((option) => option.value === current)?.hint}>
              <Select label="Voice for calls" value={current} options={options} onChange={(value) => void act(() => choose(value), 'Could not save')} />
            </Row>
          : <Row label="Voice" hint="No voice yet – add a ChatGPT plan or an OpenAI or Google API key above" />}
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
    <Group title="Connect other apps (Audio Port)" hint={`Other apps on ${thePc} can send and hear a call's audio – only from ${pcThere}, only with the token`}>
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
