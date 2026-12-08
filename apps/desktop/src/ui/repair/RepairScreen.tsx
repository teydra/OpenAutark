// The repair screen (23.10.2026): replaces the whole app while the runtime runs in repair mode (a
// broken upgrade, data of a newer version, a failed safety copy, damaged data or a crash loop at
// start). It says what happened in plain words with the technical line below, and offers Try
// again, Restore for each copy from before an update this version can open (after a confirmation;
// the replaced data is kept) and Export diagnostics (a redacted file shown in the file manager).
// Without a keyring it is one big Try again (the app starts again and checks anew), a small Help
// link, and everything else behind More….
// A retry or restore stays busy only until the restarted runtime answers again (screenStatus): when
// it lands on the repair screen again, every button works again and the screen says so.
// Owns: the screen. Never: changes data itself (the runtime does on the person's click), or shows a
// secret (the problem detail is redacted by the runtime).

import { useState } from 'preact/hooks';
import type { RepairReleases, RepairState } from '../../shared/model/repair.ts';
import { confirm, ConfirmHost } from '../lib/dialog.tsx';
import { errorText } from '../lib/rpc.ts';
import { fullDate } from '../lib/format.ts';
import { Button, Icon } from '../lib/ui.tsx';
import { keyringWords } from '../../shared/text/keyring-texts.ts';
import { copyLabel, KEYRING_HELP_URL, problemText, restorable, screenStatus, type LastAction, type RepairAction } from './repair-text.ts';
import { exportData, exportDiagnostics, getVersion, listVersions, restoreCopy, retryStart, startFresh } from './repair-state.ts';

export function RepairScreen(props: { state: RepairState }) {
  const { state } = props;
  const problem = state.problem;
  const [last, setLast] = useState<LastAction | null>(null);
  const [versionsOpen, showVersions] = useState(false);
  const [more, setMore] = useState(false);
  const [offerNext, setOfferNext] = useState(false);
  const [releases, setReleases] = useState<{ page: number; result: RepairReleases } | null>(null);
  if (!problem) return null;
  const [needed, followUp] = problem.bridgeVersions ?? [];
  const needsKeyring = problem.code === 'keyring_unavailable';
  const canRestore = !needsKeyring && problem.code !== 'device_key_unavailable';
  const copies = state.backups.filter((copy) => restorable(copy, state.appSchema));
  const text = problemText(problem, copies, state.language);
  // Only the keyring page speaks the system's language so far; the other repair states stay English.
  const w = keyringWords(needsKeyring ? state.language : undefined);
  const twoChoices = !!needed || problem.code === 'data_unreadable';
  const keepHint = needed && (followUp
    ? `Two steps: install and open ${needed}, then ${followUp}. Then update.`
    : `Install Autark ${needed}, open it once, then update.`);
  const { busy, note } = screenStatus(last, state);

  const run = async (kind: RepairAction, action: () => Promise<string | undefined>) => {
    const on = state;
    setLast({ kind, state: on, done: false });
    try {
      const done = await action();
      const restarting = kind === 'retry' || kind === 'fresh' || kind.startsWith('restore:');
      setLast({ kind, state: on, done: !restarting, ...(done ? { note: { text: done } } : {}) });
    } catch (error) {
      setLast({ kind, state: on, done: true, note: { text: errorText(error), error: true } });
    }
  };
  const retry = () => run('retry', async () => { await retryStart(); return w.starting; });
  const diagnostics = () => run('diagnostics', async () => `${w.savedTo} ${(await exportDiagnostics()).path}`);
  const restore = async (id: string, label: string) => {
    const ok = await confirm({
      title: 'Restore this copy?',
      body: `${label}. Your current data is moved to a separate folder in the data folder and kept. Changes made after this copy are not in it.`,
      confirmLabel: 'Restore',
    });
    if (ok) await run(`restore:${id}`, async () => { await restoreCopy(id); return 'Restored. Starting again…'; });
  };
  const exportZip = () => run('export', async () => `${w.savedTo} ${(await exportData()).path}`);
  const fresh = async () => {
    const folder = state.dataFolder;
    if (!folder) return;
    const legacy = state.legacyDataFolder ? ` Your older data stays in ${state.legacyDataFolder}.` : '';
    const ok = await confirm({
      title: 'Start fresh?',
      body: `Autark will rename this company’s folder: ${folder}. Nothing will be deleted.${legacy} Autark will restart with an empty company.`,
      confirmLabel: 'Start fresh',
    });
    if (ok) await run('fresh', async () => { await startFresh(folder); return 'Restarting Autark…'; });
  };
  const download = (version: string | null, asset: boolean) => run('download', async () => {
    const result = await getVersion(version, asset);
    if (version === needed && followUp) setOfferNext(true);
    return result.direct ? 'Check your browser for the download. Quit Autark completely before installing it.' : 'Opened GitHub in your browser.';
  });
  const loadVersions = (page: number) => run('versions', async () => {
    setReleases({ page, result: await listVersions(page) });
    return undefined;
  });
  const toggleVersions = () => {
    showVersions(!versionsOpen);
    if (!versionsOpen && !releases) void loadVersions(1);
  };
  const newer = state.backups.length - copies.length;

  return (
    <div class="repair-view">
      <section class="repair-card" role="alert" aria-labelledby="repair-title">
        <Icon name="warning-circle" size={28} />
        <h1 id="repair-title">{text.title}</h1>
        {text.body.map((line) => <p key={line}>{line}</p>)}
        {problem.detail && !twoChoices && !needsKeyring && <p class="repair-detail">{problem.detail}</p>}
        {needsKeyring ? (
          <>
            <Button variant="primary" class="repair-main" busy={busy === 'retry'} disabled={busy !== null} onClick={() => void retry()}>{w.tryAgain}</Button>
            <div class="repair-links">
              <a href={KEYRING_HELP_URL} target="_blank" rel="noreferrer">{w.help}</a>
              <Button variant="ghost" onClick={() => setMore(!more)} aria-expanded={more}>{w.more}</Button>
            </div>
          </>
        ) : twoChoices ? (
          <>
            <div class="repair-choices">
              {needed ? (
                <div class="repair-choice">
                  <Button variant="primary" busy={busy === 'download'} disabled={busy !== null} aria-describedby="repair-keep-hint"
                    onClick={() => void download(needed, !!state.platformAsset)}>Keep my old data</Button>
                  <p id="repair-keep-hint">{keepHint}</p>
                </div>
              ) : state.canExportData && (
                <div class="repair-choice">
                  <Button variant="primary" busy={busy === 'export'} disabled={busy !== null} aria-describedby="repair-export-hint"
                    onClick={() => void exportZip()}>Export my data</Button>
                  <p id="repair-export-hint">Save a ZIP copy of your data in Downloads.</p>
                </div>
              )}
              {state.canStartFresh && (
                <div class="repair-choice">
                  <Button busy={busy === 'fresh'} disabled={busy !== null} aria-describedby="repair-fresh-hint"
                    onClick={() => void fresh()}>Start fresh</Button>
                  <p id="repair-fresh-hint">Your old data stays safe in a folder.</p>
                </div>
              )}
            </div>
            {followUp && offerNext && (
              <div class="repair-actions">
                <Button disabled={busy !== null} onClick={() => void download(followUp, !!state.platformAsset)}>Then get Autark {followUp}</Button>
              </div>
            )}
            <div class="repair-links">
              <Button variant="ghost" disabled={busy !== null} onClick={toggleVersions} aria-expanded={versionsOpen}>Other version…</Button>
              {needed && state.canExportData && <Button variant="ghost" busy={busy === 'export'} disabled={busy !== null} onClick={() => void exportZip()}>Export my data</Button>}
              <Button variant="ghost" busy={busy === 'diagnostics'} disabled={busy !== null} onClick={() => void diagnostics()}>Export diagnostics</Button>
              <Button variant="ghost" busy={busy === 'retry'} disabled={busy !== null} onClick={() => void retry()}>Try again</Button>
            </div>
          </>
        ) : (
          <div class="repair-actions">
            <Button variant={problem.code === 'schema_newer' ? 'secondary' : 'primary'} busy={busy === 'retry'} disabled={busy !== null} onClick={() => void retry()}>Try again</Button>
            <Button variant={problem.code === 'schema_newer' ? 'primary' : 'secondary'} disabled={busy !== null} onClick={toggleVersions} aria-expanded={versionsOpen}>Other version…</Button>
          </div>
        )}
        {versionsOpen && (
          <section aria-label="Autark versions" class="repair-copies">
            <p>Downloads open in your browser. Export your data and quit Autark before installing a different version.</p>
            {busy === 'versions' && <p role="status">Loading versions…</p>}
            {releases?.result.versions.map(row => (
              <div key={row.version} class="repair-copy">
                <span>Autark {row.version}{row.version === needed ? ' · needed first' : row.version === followUp ? ' · needed next' : ''}{row.prerelease ? ' · test version' : ''}</span>
                <Button disabled={busy !== null} onClick={() => void download(row.version, row.downloadable)}>
                  {row.downloadable ? 'Download' : 'Release page'}
                </Button>
              </div>
            ))}
            {releases?.result.versions.length === 0 && <p>No versions were found on this page.</p>}
            <div class="repair-actions">
              {releases && releases.page > 1 && <Button disabled={busy !== null} onClick={() => void loadVersions(releases.page - 1)}>Newer releases</Button>}
              {releases?.result.more && <Button disabled={busy !== null} onClick={() => void loadVersions(releases.page + 1)}>Older releases</Button>}
              {!releases && busy !== 'versions' && <Button disabled={busy !== null} onClick={() => void loadVersions(1)}>Reload list</Button>}
              <Button disabled={busy !== null} onClick={() => void download(null, false)}>Open GitHub releases</Button>
            </div>
          </section>
        )}
        {!twoChoices && (!needsKeyring || more) && (
          <div class="repair-actions">
            {needsKeyring && <Button disabled={busy !== null} onClick={toggleVersions} aria-expanded={versionsOpen}>{w.otherVersion}</Button>}
            {state.canExportData && <Button busy={busy === 'export'} disabled={busy !== null} onClick={() => void exportZip()}>{w.exportData}</Button>}
            {state.canStartFresh && <Button busy={busy === 'fresh'} disabled={busy !== null} onClick={() => void fresh()}>{w.startFresh}</Button>}
            <Button busy={busy === 'diagnostics'} disabled={busy !== null} onClick={() => void diagnostics()}>{w.diagnostics}</Button>
          </div>
        )}
        {canRestore && copies.length > 0 && (
          <div class="repair-copies" aria-label="Copies from before updates">
            {copies.map((copy) => {
              const label = copyLabel(copy, fullDate);
              return (
                <div key={copy.id} class="repair-copy">
                  <span>{label}</span>
                  <Button busy={busy === `restore:${copy.id}`} disabled={busy !== null} onClick={() => void restore(copy.id, label)}>Restore</Button>
                </div>
              );
            })}
          </div>
        )}
        {canRestore && newer > 0 && <p class="repair-muted">{newer === 1 ? 'One copy is' : `${newer} copies are`} from a newer version and cannot be opened here.</p>}
        {problem.detail && twoChoices && (
          <details class="repair-technical">
            <summary>Technical details</summary>
            <p class="repair-detail">{problem.detail}</p>
          </details>
        )}
        {note && <p class={`repair-note${note.error ? ' error' : ''}`} role="status">{note.text}</p>}
      </section>
      <ConfirmHost />
    </div>
  );
}
