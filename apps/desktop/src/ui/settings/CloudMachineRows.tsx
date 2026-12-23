// Settings › Devices › Cloud machine (2.1.107): Linux machines in Claude's cloud that agents give whole jobs to. Start opens
// Claude Code in a window of this PC, where the person answers its own two questions (trust and upload of the small folder
// Autark wrote); the row then says how the machine stands, in the one sentence per state of shared/text/cloud-text.ts. Its
// "…" menu: Check again, Rename, Open in Claude, Remove; each acts on the machine it stands at. Below the machines stands how
// many Autark may run side by side (6.1.12). A phone sees the rows of its PC, starts none and changes no number.
// Owns: these rows. Never: a state of its own – what the runtime's list says stands (settings-lists.ts cloudList).

import { useEffect, useRef, useState } from 'preact/hooks';
import { ASLEEP_AFTER_MS, limitUntil, MOST_MACHINES, type CloudMachineView } from '../../shared/model/cloud-machine.ts';
import { CLOUD_TEXT, machineText } from '../../shared/text/cloud-text.ts';
import { openContextMenu } from '../lib/context-menu.tsx';
import { listTime } from '../lib/format.ts';
import { openExternal, platform } from '../lib/platform.ts';
import type { MenuSection } from '../lib/popover.tsx';
import { navigate } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { ActionButton, Group, Row, Segmented, useInline } from './controls.tsx';
import { cloudLine, cloudList } from './settings-lists.ts';

const DOT: Record<CloudMachineView['state'], string> = { ready: 'online', working: 'online', starting: 'connecting', asleep: 'offline', limit: 'pairing', failed: 'revoked', signed_out: 'revoked' };

function MachineRow(props: { machine: CloudMachineView }) {
  const { machine } = props;
  const [renaming, setRenaming] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const inline = useInline();
  useEffect(() => { if (renaming) field.current?.select(); }, [renaming]);
  // it falls asleep, and a limit without a job ends, by the clock, which no event says
  useEffect(() => {
    const wait = machine.state === 'ready' ? ASLEEP_AFTER_MS : machine.state === 'limit' && !machine.jobs.length ? limitUntil(machine) - Date.now() : undefined;
    if (wait === undefined) return undefined;
    const timer = setTimeout(cloudList.reload, Math.max(wait, 5_000)); // a phone's clock may be ahead
    return () => clearTimeout(timer);
  }, [machine]);
  const finish = (name: string) => {
    setRenaming(false);
    if (name.trim() && name.trim() !== machine.name) void inline.run(() => rpc.call('cloud.rename', { id: machine.id, name: name.trim() }));
  };
  const remove = () => inline.ask({
    title: `Remove ${machine.name}?`, body: `${CLOUD_TEXT.remove}${machine.jobs.length ? ` Its open ${machine.jobs.length === 1 ? 'job ends' : 'jobs end'} as failed.` : ''}`, yes: 'Remove',
    run: () => rpc.call('cloud.remove', { id: machine.id }),
  });
  const sections = (): MenuSection[] => [{ items: [
    ...(can('cloud.check') && machine.state !== 'starting' ? [{ label: 'Check again', onSelect: () => void inline.run(() => rpc.call('cloud.check', { id: machine.id })) }] : []),
    ...(can('cloud.rename') ? [{ label: 'Rename', onSelect: () => setRenaming(true) }] : []),
    ...(machine.url ? [{ label: 'Open in Claude', onSelect: () => openExternal(machine.url!) }] : []),
    ...(can('cloud.remove') ? [{ label: 'Remove', danger: true, onSelect: remove }] : []),
  ] }];
  const label = renaming
    ? <input ref={field} class="set-input" aria-label="Machine name" maxLength={60} defaultValue={machine.name}
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = machine.name; event.currentTarget.blur(); } }} />
    : <><span class={`dot ${DOT[machine.state]}`} aria-hidden="true" /> {machine.name}</>;
  return (
    <Row class="device-row" label={label} hint={machine.state === 'starting' ? CLOUD_TEXT.starting : machineText(machine, listTime)} reserve={2} menu={sections} inline={inline}>
      {machine.state === 'failed' && platform === 'desktop' && can('cloud.start') && (
        <ActionButton label="Try again" variant="ghost" busy={inline.busy} onClick={() => void inline.run(() => rpc.call('cloud.start', { id: machine.id }))} />
      )}
      {machine.state === 'signed_out' && <ActionButton label="Sign in" variant="ghost" onClick={() => navigate({ view: 'settings', section: 'models' })} />}
      <button type="button" class="button ghost small device-more" aria-label={`More for ${machine.name}`} aria-haspopup="menu" title="More"
        onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); openContextMenu(box.left, box.bottom, sections(), event.currentTarget); }}>…</button>
    </Row>
  );
}

const NUMBERS = Array.from({ length: MOST_MACHINES }, (_one, at) => ({ value: String(at + 1), label: String(at + 1) }));

function NumberRow() {
  const line = cloudLine.use()[0];
  const inline = useInline();
  if (!line) return null;
  const waiting = line.waiting ? ` ${line.waiting === 1 ? '1 job waits' : `${line.waiting} jobs wait`} for a free one.` : '';
  return (
    <Row label={CLOUD_TEXT.number} hint={`${CLOUD_TEXT.numberHint}${waiting}`} inline={inline}>
      {platform === 'desktop' && can('cloud.allow')
        ? <Segmented label={CLOUD_TEXT.number} value={String(line.machines)} options={NUMBERS} disabled={inline.busy} onChange={(value) => void inline.run(() => rpc.call('cloud.allow', { machines: Number(value) }))} />
        : <span class="muted">{line.machines}</span>}
    </Row>
  );
}

export function CloudMachineRows() {
  const machines = cloudList.use();
  const inline = useInline();
  const starts = platform === 'desktop' && can('cloud.start');
  if (!machines.length && !(starts && cloudList.loaded.value)) return null;
  return (
    <Group title="Cloud machine" id="settings-cloud">
      {machines.map((machine) => <MachineRow key={machine.id} machine={machine} />)}
      {machines.length > 0 && can('cloud.line') && <NumberRow />}
      {!machines.length && (
        <Row label="Cloud machine" hint={CLOUD_TEXT.hint} inline={inline}>
          <ActionButton label="Start" busy={inline.busy} onClick={() => void inline.run(() => rpc.call('cloud.start'))} />
        </Row>
      )}
    </Group>
  );
}
