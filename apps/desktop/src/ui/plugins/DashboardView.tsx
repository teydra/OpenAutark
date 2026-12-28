// #/dashboard: the plugin's dashboard that is open, over the whole zone, or the explanation with the ways to one (Ways.tsx).
// While something it cannot do without is missing, the form for it stands in its place (settings/PluginSettings.tsx).
// It waits with a sign that it loads, and one that cannot be opened says why and goes on from there. When it is paused,
// removed or changed while it is open, the list changes and this view follows (plugins.ts).
// Owns: which of these stands here and what a dashboard's frame gets from the app. Never: the bridge (workspace/PageFrame.tsx),
// the document's address (dashboard-src.ts) or which dashboard shows (shared/model/plugins.ts).

import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { GLOBAL_SPACE } from '../../shared/api/workspace-browser.ts';
import { valuesForPage } from '../../shared/model/plugin-values.ts';
import { appAddress, go } from '../lib/router.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { settings } from '../lib/store.ts';
import { Button, Spinner } from '../lib/ui.tsx';
import { PluginSettings } from '../settings/PluginSettings.tsx';
import { TitleMenu } from '../team/TitleMenu.tsx';
import { PageFrame } from '../workspace/PageFrame.tsx';
import { openFromPage } from '../workspace/page-links.ts';
import { barMenu } from './BarIcon.tsx';
import { LINK_NEEDS_CLICK, mayOpenLink } from './dashboard-link.ts';
import { useDashboardSrc } from './dashboard-src.ts';
import { liveState } from './live-state.ts';
import { listError, mayChange, opened, plugins, pluginsLoad, readPlugins } from './plugins.ts';
import { Ways } from './Ways.tsx';

/** A document that loaded without its helper answering is asked for its reason after this long. */
const ANSWER_MS = 1_500;
/** A load without an error for this long takes back the one an earlier load left with the plugin. */
const FINE_MS = 4_000;

function Waiting() {
  return <div class="plugin-wait"><Spinner /></div>;
}

function Problem(props: { title: string; children: ComponentChildren; again: () => void }) {
  return (
    <div class="plugin-problem" role="alert">
      <h3>{props.title}</h3>
      <p>{props.children}</p>
      <div class="plugin-problem-actions">
        <Button variant="primary" onClick={props.again}>Try again</Button>
        <Button onClick={() => go.settings('plugins')}>Settings › Plugins</Button>
      </div>
    </div>
  );
}

async function openLink(url: string, plugin: PluginInfo, clicked: boolean): Promise<void> {
  if (!mayOpenLink({ inApp: appAddress(url) !== undefined, plugin, clicked })) throw new Error(LINK_NEEDS_CLICK);
  await openFromPage(url, GLOBAL_SPACE);
}

/** One load of a dashboard; "Try again" and a changed folder make a new one. */
function Dashboard(props: { plugin: PluginInfo; again: () => void }) {
  const { plugin } = props;
  const { id } = plugin;
  const { src, error, loaded } = useDashboardSrc(id);
  const state = useMemo(() => liveState(id), [id]);
  const [there, setThere] = useState(false);
  const [refused, setRefused] = useState<string | undefined>(undefined);
  const answered = useRef(false);
  const failed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fine = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const tell = (text: string) => { clearTimeout(fine.current); rpc.call('plugins.failed', { id, error: text }).catch(() => undefined); };
  useEffect(() => () => { clearTimeout(timer.current); clearTimeout(fine.current); }, []);

  const onLoad = () => {
    loaded();
    setThere(true);
    clearTimeout(timer.current);
    // Its helper runs first in every dashboard. No word from it: this is no dashboard but an answer that there is none.
    timer.current = setTimeout(() => {
      if (!answered.current) rpc.call('plugins.open', { id }).then(() => undefined, (failure: unknown) => setRefused(errorText(failure)));
    }, ANSWER_MS);
  };
  const why = error ?? refused;
  if (why) return <Problem title={`${plugin.title} could not be opened`} again={props.again}>{why}</Problem>;
  return (
    <>
      {src && (
        <PageFrame
          src={src}
          title={plugin.title}
          state={state}
          call={(name, input) => rpc.call('plugins.call', { id, name, input }).then(({ value }) => value)}
          settings={() => rpc.call('plugins.settings', { id }).then(({ fields }) => valuesForPage(fields))}
          openLink={(url, clicked) => openLink(url, plugin, clicked)}
          onError={(text) => { failed.current = true; tell(text); }}
          onReady={() => {
            answered.current = true;
            setThere(true);
            if (plugin.problem && !failed.current) fine.current = setTimeout(() => tell(''), FINE_MS);
          }}
          onLoad={onLoad}
        />
      )}
      {!there && <Waiting />}
    </>
  );
}

function Shown(props: { plugin: PluginInfo }) {
  const [round, setRound] = useState(0);
  const { updatedAt, internet, internetHeld } = props.plugin; // a page keeps the policy it was loaded with, so a new one loads it again
  return <Dashboard key={`${updatedAt}:${internet && !internetHeld}:${round}`} plugin={props.plugin} again={() => setRound((n) => n + 1)} />;
}

function Content() {
  const plugin = opened.value;
  if (plugin?.needs?.length) return <PluginSettings key={plugin.id} plugin={plugin} instead />; // without it the page would only show an error
  if (plugin) return <Shown key={plugin.id} plugin={plugin} />;
  if (plugins.value && settings.value) return <Ways />;
  if (listError.value) return <Problem title="Your plugins could not be read" again={() => void readPlugins()}>{listError.value}</Problem>;
  return <Waiting />;
}

export function DashboardView() {
  pluginsLoad.use();
  return <div class="pane-view plugin-view"><Content /></div>;
}

export const dashboardTitle = (): string => opened.value?.title ?? 'Dashboard';

/** The row above it: the open one's name, a click on it opens the list with ticks – the way in that needs no right click and no long press. */
export const dashboardHeading = (sideways: boolean): ComponentChildren => {
  const plugin = opened.value;
  return plugin && mayChange() ? <TitleMenu name={plugin.title} sections={() => barMenu(plugin.id, sideways)} /> : dashboardTitle();
};
