// Calls rebuilt (DESIGN 07.12.2026 §5.9, owner: "the call service must be easy to connect to anything – the PC's audio
// output and a virtual microphone"): the call's microphone and speaker on this device, remembered here
// (localStorage 'autark.callAudio' = {input, output} device ids – the media leg, ui/chat/call/media-leg.ts, applies
// them: getUserMedia's deviceId and setSinkId). Picking "CABLE Input" as the speaker and "CABLE Output" as another
// app's microphone connects the call to that app with no code. Where a page cannot pick its speaker (phones) only the
// microphone is offered – and in the Android app, where the call sounds: phone, speaker or Bluetooth (phone-route.ts).
// "Connect another app…" shows the Audio Port's address when it is on (calls.audioPort), else
// where to turn it on.
// Owns: the picker, the remembered choice and the Audio Port hint. Never: opens or routes audio itself.

import { useRef, useState } from 'preact/hooks';
import { Menu, Popover, type MenuSection } from '../lib/popover.tsx';
import { rpc } from '../lib/rpc.ts';
import { go } from '../lib/router.ts';
import { Icon } from '../lib/ui.tsx';
import { askPhoneRoutes, phoneRoutes, routeLabel, setPhoneRoute } from './phone-route.ts';

export const AUDIO_KEY = 'autark.callAudio';

export interface AudioChoice { input?: string; output?: string }

export function audioChoice(): AudioChoice {
  try { return JSON.parse(localStorage.getItem(AUDIO_KEY) ?? '{}') as AudioChoice; } catch { return {}; }
}

function remember(choice: AudioChoice): void {
  try { localStorage.setItem(AUDIO_KEY, JSON.stringify(choice)); } catch { /* not remembered */ }
}

/** This page can send audio to a chosen speaker (desktop browsers; not phones' web views). */
export function canPickOutput(): boolean {
  return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
}

async function listDevices(): Promise<MediaDeviceInfo[]> {
  try { return await navigator.mediaDevices.enumerateDevices(); } catch { return []; }
}

const nameOf = (list: readonly MediaDeviceInfo[], id: string | undefined, kind: MediaDeviceKind) =>
  (id && list.find((device) => device.deviceId === id && device.kind === kind)?.label) || 'Default';

/** "Speaker: Default · Mic: Default ▾" and its menu. */
export function AudioPicker(props: { compact?: boolean }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [port, setPort] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [choice, setChoice] = useState<AudioChoice>(audioChoice);
  const output = canPickOutput();
  const pick = (patch: AudioChoice) => { const next = { ...choice, ...patch }; setChoice(next); remember(next); setOpen(false); };
  const toggle = () => { if (!open) { void listDevices().then(setDevices); askPhoneRoutes(); } setOpen(!open); };
  const routes = phoneRoutes.value;
  const section = (kind: MediaDeviceKind, title: string, key: keyof AudioChoice): MenuSection => ({
    title,
    items: [{ id: '', label: 'Default' }, ...devices.filter((device) => device.kind === kind && device.deviceId && device.deviceId !== 'default').map((device) => ({ id: device.deviceId, label: device.label || 'Unnamed device' }))]
      .map((device) => ({ label: device.label, checked: (choice[key] ?? '') === device.id, onSelect: () => pick({ [key]: device.id || undefined }) })),
  });
  // the Android app routes the call's sound itself: its routes stand in for the speaker list the web view cannot pick
  const routeSection: MenuSection | undefined = routes?.routes.length ? {
    title: 'Sound from',
    items: routes.routes.map((route) => ({ label: routeLabel(route), checked: route === routes.current, onSelect: () => { setPhoneRoute(route); setOpen(false); } })),
  } : undefined;
  const sections: MenuSection[] = [
    ...(routeSection ? [routeSection] : output ? [section('audiooutput', 'Speaker', 'output')] : []),
    section('audioinput', 'Microphone', 'input'),
    { items: [{ label: 'Connect another app…', icon: 'plugs', onSelect: () => { setOpen(false); setPort(true); } }] },
  ];
  const sound = routes?.current ? `Sound: ${routeLabel(routes.current)} · ` : '';
  const label = `${sound}${!sound && output ? `Speaker:${nameOf(devices, choice.output, 'audiooutput')} · ` : ''}Mic: ${nameOf(devices, choice.input, 'audioinput')}`;
  return (
    <>
      <button ref={anchor} type="button" class={`call-audio-line${props.compact ? ' compact' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label="Audio devices" onClick={toggle}>
        <Icon name="speaker-high" size={16} />
        {!props.compact && <span>{label}</span>}
        <Icon name="caret-down" size={12} />
      </button>
      <Menu anchor={anchor.current} open={open} onClose={() => setOpen(false)} placement="top-start" label="Audio devices" width={300} sections={sections} />
      <AudioPortHint anchor={anchor.current} open={port} onClose={() => setPort(false)} />
    </>
  );
}

/** The Audio Port line and a snippet when it is on; where to turn it on otherwise. */
function AudioPortHint(props: { anchor: HTMLElement | null; open: boolean; onClose(): void }) {
  const [state, setState] = useState<{ on: boolean; url?: string } | null>(null);
  if (props.open && state === null) void rpc.call('calls.audioPort', {}).then((answer) => setState({ on: answer.on, url: answer.url })).catch(() => setState({ on: false }));
  return (
    <Popover anchor={props.anchor} open={props.open} onClose={() => { props.onClose(); setState(null); }} placement="top-start" label="Connect another app" width={320} class="call-port-hint">
      <p><strong>Connect another app</strong></p>
      {state?.on && state.url
        ? <><p class="muted">Another app on this PC can talk in this call over the Audio Port:</p><code class="call-port-url">{state.url}</code>
          <pre class="call-port-snippet">{'ffmpeg -i in.wav -f s16le -ar 24000 -ac 1 - | wf call pipe --chat <chat> | ffplay -f s16le -ar 24000 -ac 1 -'}</pre></>
        : <><p class="muted">Pick a virtual cable (for example VB-Audio's "CABLE Input") as the speaker above, or turn on the Audio Port for apps that speak PCM.</p>
          <button type="button" class="button secondary small" onClick={() => { props.onClose(); go.settings('calls'); }}>Settings → Calls</button></>}
    </Popover>
  );
}
