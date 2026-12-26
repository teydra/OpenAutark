// Pane tab › a view from <data>/pages: the file in a frame of its own (wf-sandbox://page/<name>) that fills the tab. A changed
// file reloads (the frame's key is the file's time), its state stays on this device, and a link opens in a tab of the same
// surface, a chat or a task in the main zone (page-links.ts).
// Owns: which page shows, or that it is gone. Never: the frame's bridge (PageFrame.tsx) or the file itself (main's protocol reads it).

import { EmptyState } from '../lib/ui.tsx';
import { PageFrame } from './PageFrame.tsx';
import { openFromPage } from './page-links.ts';
import { useSpace } from './space.ts';
import { userPages } from './user-pages.ts';

const STATE_KEY = 'wf.pageState.';

function readState(name: string): unknown {
  try { return JSON.parse(localStorage.getItem(STATE_KEY + name) ?? 'null') ?? undefined; } catch { return undefined; }
}

function writeState(name: string, state: unknown): void {
  try { localStorage.setItem(STATE_KEY + name, JSON.stringify(state)); } catch { /* storage may be blocked */ }
}

export function PageView(props: { name: string }) {
  const { name } = props;
  const space = useSpace();
  const pages = userPages.value;
  const page = pages?.find((item) => item.name === name);
  if (pages && !page) return <div class="pane-view"><div class="new-tab"><EmptyState>This page is gone: no file for it in the pages folder.</EmptyState></div></div>;
  if (!page) return <div class="pane-view" />;
  return (
    <div class="pane-view">
      <PageFrame
        key={`${name}:${page.updatedAt}`}
        src={`wf-sandbox://page/${encodeURIComponent(name)}`}
        title={name}
        state={{ get: () => readState(name), set: (state) => writeState(name, state) }}
        openLink={(url) => openFromPage(url, space)}
      />
    </div>
  );
}
