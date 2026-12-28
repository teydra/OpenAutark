// Calls rebuilt (DESIGN 07.12.2026 §5.9, owner: "the call service must be easy to connect to anything – the PC's audio
// output and a virtual microphone"): the call's microphone and speaker on this device, remembered here
// (the one choice in ui/chat/call/audio-devices.ts – chosenAudio, canPickOutput, devices – that the media leg applies: getUserMedia's
// deviceId and setSinkId; a pick goes through media-leg.ts setInput / setOutput, so a running call switches at once and a call that
// is not running remembers it for the next). Picking "CABLE Input" as the speaker and "CABLE Output" as another
// app's microphone connects the call to that app with no code. Where a page cannot pick its speaker (phones) only the
// microphone is offered – and in the Android app, where the call sounds: phone, speaker or Bluetooth (phone-route.ts).
// In a running call (`share`) its first rows show this device's screen or camera there (chat/call/call-view.ts), or stop it.
// "Connect another app…" shows the Audio Port's address when it is on (calls.audioPort), else
// where to turn it on.
// Owns: the picker and the Audio Port hint. Never: stores the choice, opens or routes audio or video itself.

import { useRef, useState } from 'preact/hooks';
import { Menu, Popover, type MenuSection } from '../lib/popover.tsx';
import { rpc } from '../lib/rpc.ts';
import { go } from '../lib/router.ts';
import { toastError } from '../lib/toasts.ts';
import type { IconName } from '../lib/icons.tsx';
import { Icon } from '../lib/ui.tsx';
import { canPickOutput, choiceNow, chosenAudio, devices as listDevices, type AudioChoice } from '../chat/call/audio-devices.ts';
import { callShares, canShare, shareReady, toggleShare } from '../chat/call/call-view.ts';
import { setInput, setOutput } from '../chat/call/media-leg.ts';
import { runtimeNote } from './call-live-store.ts';
import { askPhoneRoutes, phoneRoutes, routeLabel, setPhoneRoute } from './phone-route.ts';

type Devices = Awaited<ReturnType<typeof listDevices>>;

const nameOf = (list: readonly MediaDeviceInfo[], id: string | undefined) => (id && list.find((device) => device.deviceId === id)?.label) || 'Default';

/** "Speaker: Default · Mic: Default ▾" and its menu; `share`: the chat of the running call this device may show something in; `icon`: another one beside a speaker button. */
export function AudioPicker(props: { compact?: boolean; share?: string; icon?: IconName }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [port, setPort] = useState(false);
  const [devices, setDevices] = useState<Devices>({ inputs: [], outputs: [] });
  const choice = chosenAudio.value; // the one this window goes by, not a copy
  const output = canPickOutput();
  // one door: media-leg's setInput / setOutput remember the choice (audio-devices.ts) and switch a running call at once
  const pick = (key: keyof AudioChoice, id: string) => {
    setOpen(false);
    void (key === 'input' ? setInput(id || undefined) : setOutput(id || undefined))
      .catch((error: unknown) => toastError(error, key === 'input' ? 'Microphone not changed' : 'Speaker not changed'));
  };
  const toggle = () => { if (!open) { void listDevices().then(setDevices); choiceNow(); askPhoneRoutes(); } setOpen(!open); };
  const routes = phoneRoutes.value;
  const section = (title: string, key: keyof AudioChoice): MenuSection => ({
    title,
    items: [{ id: '', label: 'Default' }, ...(key === 'input' ? devices.inputs : devices.outputs).map((device) => ({ id: device.deviceId, label: device.label || 'Unnamed device' }))]
      .map((device) => ({ label: device.label, checked: (choice[key] ?? '') === device.id, onSelect: () => pick(key, device.id) })),
  });
  // the Android app routes the call's sound itself: its routes stand in for the speaker list the web view cannot pick
  // (also in the in-call screen's compact menu since 20.12.2026, 6S3: its separate sound button went – the call starts on the loudspeaker)
  const routeSection: MenuSection | undefined = routes?.routes.length ? {
    title: 'Sound from',
    items: routes.routes.map((route) => ({ label: routeLabel(route), checked: route === routes.current, onSelect: () => { setPhoneRoute(route); setOpen(false); } })),
  } : undefined;
  const room = props.share;
  const shown = callShares.value.filter((one) => one.conversationId === room).map((one) => one.kind);
  const waiting = room && !shareReady(room);
  const showItems = room ? (['screen', 'camera'] as const).filter(canShare).map((kind) => ({
    label: kind === 'screen' ? 'Show my screen' : 'Show camera', icon: kind === 'screen' ? 'monitor' as const : 'camera' as const,
    checked: shown.includes(kind), disabled: !!waiting && !shown.includes(kind), onSelect: () => { void toggleShare(room, kind); },
  })) : [];
  const sections: MenuSection[] = [
    ...(showItems.length ? [{ title: waiting ? 'Waiting for connection…' : 'Show in the call', items: showItems }] : []),
    ...(routeSection ? [routeSection] : output && !(props.compact && routes?.routes.length) ? [section('Speaker', 'output')] : []),
    section('Microphone', 'input'),
    { items: [{ label: 'Connect another app…', icon: 'plugs', onSelect: () => { setOpen(false); setPort(true); } }] },
  ];
  const sound = routes?.current ? `Sound: ${routeLabel(routes.current)} · ` : '';
  const label = `${sound}${!sound && output ? `Speaker: ${nameOf(devices.outputs, choice.output)} · ` : ''}Mic: ${nameOf(devices.inputs, choice.input)}`;
  return (
    <>
      <button ref={anchor} type="button" class={`call-audio-line${props.compact ? ' compact' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label="Audio devices" onClick={toggle}>
        <Icon name={props.icon ?? 'speaker-high'} size={16} />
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
  const [state, setState] = useState<{ on: boolean; url?: string; note?: string } | null>(null);
  if (props.open && state === null) void rpc.call('calls.audioPort', {}).then((answer) => setState({ on: answer.on, url: answer.url })).catch((error: unknown) => setState({ on: false, note: runtimeNote(error) }));
  return (
    <Popover anchor={props.anchor} open={props.open} onClose={() => { props.onClose(); setState(null); }} placement="top-start" label="Connect another app" width={320} class="call-port-hint">
      <p><strong>Connect another app</strong></p>
      {state?.on && state.url
        ? <><p class="muted">Another app on this PC can talk in this call over the Audio Port:</p><code class="call-port-url">{state.url}</code>
          <pre class="call-port-snippet">{'ffmpeg -i in.wav -f s16le -ar 24000 -ac 1 - | wf call pipe --chat <chat> | ffplay -f s16le -ar 24000 -ac 1 -'}</pre></>
        : state?.note ? <p class="muted" role="status">{state.note}</p>
        : <><p class="muted">Pick a virtual cable (for example VB-Audio's "CABLE Input") as the speaker above, or turn on the Audio Port for apps that speak PCM.</p>
          <button type="button" class="button secondary small" onClick={() => { props.onClose(); go.settings('general'); }}>Settings → General</button></>}
    </Popover>
  );
}
