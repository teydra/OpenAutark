// One native-control setup beneath the iPhone's existing device row; Windows preview, no Apple account.
// Owns: one step and its one next button. Never: a second device list or a credential field.
import { useEffect, useState } from 'preact/hooks';
import type { IphoneNativeView, IphoneSetupAction, IphoneSetupStep } from '../../shared/api/methods-iphone-native.ts';
import '../../shared/api/methods-iphone-native.ts';
import { rpc } from '../lib/rpc.ts';
import { Row } from './controls.tsx';

export const IPHONE_STEPS: Record<IphoneSetupStep, { title: string; text: string; button: string; action: IphoneSetupAction }> = {
  install: { title: 'iPhone control from this PC', text: 'iOS 27 or newer. Download a separate helper (pymobiledevice3, GPL-3.0), its own Python and dependencies. No Apple account or weekly renewal. Windows x64 preview; never tried on a real iPhone.', button: 'Set up helper', action: 'install' },
  connect: { title: 'Connect your iPhone', text: 'Install Apple Devices from Microsoft if it is not here. Connect USB, unlock the iPhone and tap Trust. Choose the phone that belongs to this row.', button: 'Find iPhone', action: 'check' },
  developer: { title: 'Turn on Developer Mode', text: 'On the iPhone: Settings → Privacy & Security → Developer Mode. Restart it, confirm Turn On and unlock it. This PC cannot answer those prompts for you.', button: 'Check Developer Mode', action: 'check' },
  prepare: { title: 'Prepare the developer connection', text: 'Download and mount Apple’s developer image. Keep the iPhone unlocked and connected. It can take several minutes.', button: 'Prepare connection', action: 'prepare' },
  ready: { title: 'Allow agents to use this iPhone', text: 'Agents work on your main screen while this PC can reach it. Portrait only in this preview. Pictures and taps work without a runner; keyboard input can interrupt camera or microphone use, so do not use it during a call.', button: 'Turn on control', action: 'enable' },
};

export function IphoneNativeRow({ device }: { device: string }) {
  const [view, setView] = useState<IphoneNativeView>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pick, setPick] = useState('');
  const refresh = () => rpc.call('iphoneNative.state', { device }).then(setView).catch(() => undefined);
  useEffect(() => { void refresh(); }, [device]);
  const act = async (action: IphoneSetupAction, udid?: string) => {
    setBusy(true); setError('');
    try { setView(await rpc.call('iphoneNative.setup', { device, action, ...(udid ? { udid } : {}) })); }
    catch (e) { setError(e instanceof Error ? e.message : 'The setup did not finish.'); }
    finally { setBusy(false); }
  };
  if (!view) return null;
  const words = IPHONE_STEPS[view.step];
  return <Row class="device-row under" label="iPhone control" hint={<>
    <span>{view.enabled ? 'On from this PC · no weekly expiry' : 'Off · setup on this PC'}</span>
    {open && <div class="settings-help">
      <strong>{words.title}</strong><p>{words.text}</p>
      {view.phone && <p>{view.phone.name} · iOS {view.phone.version}</p>}
      {view.step === 'connect' && view.candidates.length > 0 && <label>iPhone <select value={pick} onChange={(e) => setPick(e.currentTarget.value)}>
        <option value="">Choose your iPhone</option>
        {view.candidates.map((c) => <option key={c.udid} value={c.udid}>{c.name} · {c.version ? `iOS ${c.version}` : 'not trusted yet'} · …{c.udid.slice(-6)}</option>)}
      </select></label>}
      <p role="status">{busy || view.busy ? 'Working… Keep the iPhone connected.' : error || view.message}</p>
      {view.enabled ? <>
        <button class="button secondary small" disabled={busy} onClick={() => void act('wifi')}>Allow same-network Wi-Fi</button>{' '}
        <button class="button secondary small" onClick={() => void act('disable')}>Turn off control</button>
      </> : <button class="button secondary small" disabled={busy || view.busy} onClick={() => void act(view.step === 'connect' && pick ? 'select' : words.action, pick || undefined)}>{view.step === 'connect' && pick ? 'Use this iPhone' : words.button}</button>}
      {view.step !== 'install' && !busy && <p><button class="button ghost small" onClick={() => void act('remove')}>Remove helper from this PC</button></p>}
      <p>Apple Devices is separate. Removing the helper leaves it and the iPhone’s Trust and Developer Mode settings unchanged.</p>
    </div>}
  </>}><button class="button ghost small" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Close' : view.enabled ? 'Manage' : 'Set up'}</button></Row>;
}
