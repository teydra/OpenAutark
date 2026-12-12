// "Import from browsers" (owner 09.12.2026: one button that finds the saved passwords of the browsers on this PC and takes
// them into the catalog, "so my agents can sign in without asking me"): the list of browsers (secrets.browserSources) – a
// browser Autark can read here with a tick, one that exports a file (every browser on Windows,
// Firefox everywhere) with an Export… button – and Import all / Import selected / Cancel. One component for Settings › Secrets
// (SecretRows.tsx, in the band's slot) and the first-run card (onboarding/BrowsersCard.tsx), so the list and its words exist once.
// Export…: the browser opens (Firefox on its export page; a Chromium address is copied instead), the panel says in one line
// what to do there, then Autark takes the file from wherever the person saved it (any of their folders, found by what is in it:
// secrets.browserExport), deletes it and says where it was. After two minutes without a file the panel says it cannot find it and
// offers the file picker ("Choose the file…": the chosen file is imported and deleted like the others); the wait itself goes on. The
// results are the existing import summary lines (secret-groups.ts importLine), one per source, as after several files. A password file
// that is still there – after a cancel, a time-out, or Autark closing during an export (secrets.browserLeft, asked when the panel
// opens) – is named with "Import and delete" and "Delete" (secrets.browserTake, secrets.browserDeleteLeft).
// Owns: this panel's state and calls. Never: sees a password – the runtime reads, stores and answers with counts.

import { useEffect, useRef, useState } from 'preact/hooks';
import { exportInstruction, opensExportPage, type BrowserSource } from '../../shared/model/browser-export.ts';
import { bridge } from '../lib/platform.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { Button } from '../lib/ui.tsx';
import { deletedLine, directSources, fileLine, leftLine, otherLeft, QUIET_LINE, QUIET_MS, reasonLines, sourceText, startTicks, takeIds, takenFileLines, takenLines, timeoutLine } from './browser-import.ts';
import { importLine } from './secret-groups.ts';

interface Line { text: string; tone: 'muted' | 'error' | 'ok' }

export const FIND_TITLE = 'Browser passwords found on this PC';
export const NONE_FOUND = 'No browser with saved passwords was found on this PC. If you have an export file, close this and use Choose file….';
export const MERGE_NOTE = 'Duplicates with what you already have are merged automatically';
/** Said before the import: imported logins are catalog entries like any other, so they go to the linked PCs (devices/sync/kinds/secrets.ts). */
export const SYNC_NOTE = 'Imported logins are also copied to your other linked PCs, like every saved login';
export const CHECK_LABEL = 'Also let my agents test these logins by signing in (optional)';

export function BrowserImportPanel(props: {
  /** Cancel (Settings): leaves the panel. Absent: no Cancel button (the first-run card has its own "Skip for now"). */
  onCancel?: () => void;
  /** Something was stored: the catalog list below reloads. */
  onImported: () => void;
}) {
  const [sources, setSources] = useState<BrowserSource[] | undefined>(undefined);
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState<string | undefined>(undefined); // the guided export that waits for its file
  const [quiet, setQuiet] = useState(false); // it has waited QUIET_MS: say so and offer the file picker
  const [exported, setExported] = useState<Set<string>>(() => new Set());
  const [lines, setLines] = useState<Line[]>([]);
  const [check, setCheck] = useState(false); // sign-in checks of the imported logins: off unless the person ticks it
  const [strays, setStrays] = useState(0); // export files left behind that "Import and delete" or "Delete" would take
  const chosen = useRef<string | undefined>(undefined); // the file the person chose while the export waited: taken once the wait has ended

  useEffect(() => {
    let live = true;
    rpc.call('secrets.browserSources').then(
      (found) => { if (live) { setSources(found); setTicked(startTicks(found)); } },
      (error: unknown) => { if (live) { setSources([]); setLines([{ text: errorText(error), tone: 'error' }]); } },
    );
    // an export that Autark did not see through (it was closed, it crashed) may have left its plain-text file in the person's folders
    rpc.call('secrets.browserLeft').then(({ left, cloud }) => {
      const stray = leftLine(left, cloud);
      if (live && stray) { setStrays(left.length); setLines([{ text: stray, tone: 'error' }]); }
    }, () => undefined);
    return () => { live = false; };
  }, []);
  useEffect(() => {
    setQuiet(false);
    if (!waiting) return undefined;
    const timer = setTimeout(() => setQuiet(true), QUIET_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  const direct = directSources(sources ?? []);
  const take = async (all: boolean) => {
    const ids = takeIds(sources ?? [], ticked, all);
    if (!ids.length || busy) return;
    setBusy(true);
    setStrays(0);
    setLines([{ text: 'Importing…', tone: 'muted' }]);
    try {
      const { results } = await rpc.call('secrets.browserImport', { ids, check });
      setLines(takenLines(results, check).map((text) => ({ text, tone: 'ok' as const })));
      props.onImported();
    } catch (error) { setLines([{ text: errorText(error), tone: 'error' }]); } finally { setBusy(false); }
  };
  /** "Import and delete" (the file is named, `path` undefined) or the file the person chose: imported, then deleted; says where it was. */
  const takeFiles = async (path?: string) => {
    setBusy(true);
    setLines([{ text: 'Importing…', tone: 'muted' }]);
    try {
      const taken = await rpc.call('secrets.browserTake', { ...(path ? { path } : {}), check });
      setStrays(taken.left?.length ?? 0);
      setLines(takenFileLines(taken, check));
      if (taken.results.length) props.onImported();
    } catch (error) { setLines([{ text: errorText(error), tone: 'error' }]); } finally { setBusy(false); }
  };
  const exportFrom = async (source: BrowserSource) => {
    if (busy) return;
    setBusy(true);
    setWaiting(source.id);
    setStrays(0);
    // A Chromium browser drops the address Autark would open it with: it goes to the clipboard, and the line names it too.
    const copied = !opensExportPage(source.browser) && await navigator.clipboard.writeText(source.page!).then(() => true, () => false);
    // navigator.language is Autark's language, not the browser's: German here means the line gives the German words with the English ones in brackets (WORDS)
    setLines([{ text: exportInstruction(source.browser, copied, /^de\b/i.test(navigator.language)), tone: 'muted' }]);
    try {
      const { outcome, result, file, refused, left, cloud } = await rpc.call('secrets.browserExport', { id: source.id, check });
      const stray = leftLine(otherLeft({ left, refused }), cloud);
      const others = leftLine(left?.filter((one) => one !== file?.path), cloud);
      setStrays(left?.length ?? 0);
      if (outcome === 'imported' && result) {
        chosen.current = undefined;
        setExported((now) => new Set(now).add(source.id));
        setLines([
          { text: importLine(result, 'browser', check), tone: 'ok' },
          ...reasonLines([result]).map((text) => ({ text, tone: 'muted' as const })), // why a row was skipped
          ...(file ? [{ text: fileLine(file), tone: file.kept ? 'error' as const : 'muted' as const }] : []),
          ...(others ? [{ text: others, tone: 'error' as const }] : []), // a second export file that is still there (the kept one has its own line)
        ]);
        props.onImported();
      } else if (chosen.current) {
        const path = chosen.current;
        chosen.current = undefined;
        setWaiting(undefined);
        await takeFiles(path); // the person found the file themselves while the wait ran
        return;
      } else {
        setLines([
          ...(refused ?? []).map(({ line }) => ({ text: line, tone: 'error' as const })),
          ...(outcome === 'timeout' ? [{ text: timeoutLine(source.label, Boolean(stray)), tone: 'error' as const }] : []),
          ...(stray ? [{ text: stray, tone: 'error' as const }] : []),
        ]);
      }
    } catch (error) { setLines([{ text: errorText(error), tone: 'error' }]); } finally { setBusy(false); setWaiting(undefined); }
  };
  const chooseFile = async () => {
    const pick = bridge?.files.pickFolder; // the native file dialog: main answers the chosen path (purpose 'password-file')
    const path = pick && await pick('password-file').catch(() => null);
    if (!path) return; // no dialog here, or the person left it: the wait goes on
    chosen.current = path;
    void rpc.call('secrets.browserCancel').catch(() => undefined); // the waiting call answers 'cancelled'; exportFrom takes the chosen file
  };
  const deleteLeft = async () => {
    setBusy(true);
    try {
      const done = await rpc.call('secrets.browserDeleteLeft');
      setStrays(done.left.length);
      setLines([deletedLine(done)]);
    } catch (error) { setLines([{ text: errorText(error), tone: 'error' }]); } finally { setBusy(false); }
  };
  const flip = (id: string) => setTicked((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
  const cancel = () => {
    if (waiting) void rpc.call('secrets.browserCancel').catch(() => undefined); // the waiting call answers 'cancelled'
    else props.onCancel?.();
  };

  return (
    <div class="browser-panel" role="group" aria-label={FIND_TITLE}>
      <p class="browser-title">{sources && !sources.length ? NONE_FOUND : FIND_TITLE}</p>
      <ul class="browser-list">
        {(sources ?? []).map((source) => (
          <li key={source.id} class="browser-row">
            {source.method === 'direct'
              ? <label class="secret-pick"><input type="checkbox" checked={ticked.has(source.id)} disabled={busy} onChange={() => flip(source.id)} /> {sourceText(source)}</label>
              : (
                <>
                  <span class="browser-name">{sourceText(source)}{exported.has(source.id) ? ' · imported just now' : ''}</span>
                  <Button class="small" busy={waiting === source.id} disabled={busy} onClick={() => void exportFrom(source)}>Export…</Button>
                </>
              )}
          </li>
        ))}
      </ul>
      {sources === undefined && <p class="browser-line muted" role="status">Looking…</p>}
      {Boolean(sources?.length) && <p class="browser-note">{MERGE_NOTE}. {SYNC_NOTE}.</p>}
      {Boolean(sources?.length) && <label class="secret-pick browser-check"><input type="checkbox" checked={check} disabled={busy} onChange={() => setCheck((now) => !now)} /> {CHECK_LABEL}</label>}
      <div class="browser-lines" role="status">
        {lines.map((line, at) => <p key={at} class={`browser-line ${line.tone}`}>{line.text}</p>)}
        {waiting && quiet && <p class="browser-line error">{QUIET_LINE}</p>}
      </div>
      {(Boolean(direct.length) || props.onCancel || waiting || strays > 0) && (
        <div class="browser-actions">
          {Boolean(direct.length) && <Button variant="primary" class="small" disabled={busy} onClick={() => void take(true)}>Import all</Button>}
          {Boolean(direct.length) && <Button class="small" disabled={busy || !takeIds(sources ?? [], ticked, false).length} onClick={() => void take(false)}>Import selected</Button>}
          {waiting && quiet && bridge?.files.pickFolder && <Button variant="primary" class="small" onClick={() => void chooseFile()}>Choose the file…</Button>}
          {strays > 0 && <Button variant="primary" class="small" disabled={busy} onClick={() => void takeFiles()}>Import and delete</Button>}
          {strays > 0 && <Button class="small" disabled={busy} onClick={() => void deleteLeft()}>Delete</Button>}
          {(props.onCancel || waiting) && <Button variant="ghost" class="small" disabled={busy && !waiting} onClick={cancel}>{waiting ? 'Cancel' : 'Close'}</Button>}
        </div>
      )}
    </div>
  );
}
