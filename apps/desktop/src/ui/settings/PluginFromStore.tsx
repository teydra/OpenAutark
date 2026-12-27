// Settings › Plugins, what a row has more when its plugin came from the store: by whom it is, that a newer version is out,
// that it was taken out or is no longer there, and the person's own stars.
// Owns: these lines and their calls. Never: the rest of the row (PluginsPage.tsx) or the question of an update (store-question.tsx).

import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import type { PluginStoreInfo } from '../../shared/api/methods-plugin-store.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { readPlugins } from '../plugins/plugins.ts';
import type { Ask, Inline } from './controls.tsx';
import { GitHubLink } from './store-question.tsx';
import { asked, ENDED, outReason, storeDay } from './store-words.ts';

type Out = NonNullable<PluginStoreInfo['out']>;

export const ByLine = (props: { title: string; owner: string; url: string }) => (
  <div><GitHubLink url={props.url} label={`${props.title} by ${props.owner} on GitHub`}>by {props.owner} on GitHub</GitHubLink></div>
);

/** Why it does not run, in place of everything that is otherwise said of its state. */
export const TakenOut = ({ out }: { out: Out }) => <div class="set-note error">{outReason(out)} It is switched off here, and its folder is still there.</div>;

/** The person switches it on again although it was taken out. */
export const againQuestion = (plugin: PluginInfo, store: PluginStoreInfo, out: Out): Ask => ({
  title: `Switch on ${plugin.title} again?`, body: `${outReason(out)} It can then do what it could before.`, yes: 'Switch on',
  run: async () => { await asked(rpc.call('plugins.again', { id: store.id })); await readPlugins(); },
});

function Stars({ title, store, inline }: { title: string; store: PluginStoreInfo; inline: Inline }) {
  const given = store.stars ?? 0;
  const rate = (stars: number) => void inline.run(async () => { await asked(rpc.call('plugins.rate', { id: store.id, stars })); await readPlugins(); });
  return (
    <div class="plugin-stars" role="group" aria-label={`Your stars for ${title}`}>
      <span aria-hidden="true">Your stars</span>
      {[1, 2, 3, 4, 5].map((stars) => (
        <button key={stars} type="button" aria-pressed={stars === given} aria-label={stars === 1 ? '1 star' : `${stars} stars`}
          class={stars <= given ? 'given' : undefined} disabled={inline.busy} onClick={() => rate(stars)}>{stars <= given ? '★' : '☆'}</button>
      ))}
    </div>
  );
}

/** What stands under its state. */
export function StoreLines({ plugin, store, inline, offline }: { offline: boolean; plugin: PluginInfo; store: PluginStoreInfo; inline: Inline }) {
  if (store.out) return null;
  return (
    <>
      {store.ended && <div>{ENDED}</div>}
      {store.update && !can('plugins.install') && <div>A new version came out on {storeDay(store.update.since)}</div>}
      {!offline && !store.ended && can('plugins.rate') && <Stars title={plugin.title} store={store} inline={inline} />}
    </>
  );
}
