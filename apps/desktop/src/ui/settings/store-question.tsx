// The question before a plugin of the store is installed or updated: what it can access, read from exactly the files that would
// be installed, a box to tick when it has a program or uses the internet, and the yes. The yes sends back the hash of what was
// shown; when the version moved in between, the runtime answers with the first step again, and so does the row.
// Owns: these two steps and how they are said. Never: decides what a plugin can access (shared/model/plugin-access.ts) or
// whether it needs the tick (`ask` comes with the answer).

import { signal, type Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import type { StoreLook } from '../../shared/api/methods-plugin-store.ts';
import { accessOf, asksOf } from '../../shared/model/plugin-access.ts';
import { openExternal } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { readPlugins } from '../plugins/plugins.ts';
import { secureMode } from '../plugins/words.ts';
import type { Ask, Inline } from './controls.tsx';
import { thePc } from './place.ts';
import { asked, changedText, grewText, MOVED, NEW_CODE } from './store-words.ts';

/** A link to GitHub, opened outside the app. `label`: its name for a screen reader, where the words alone do not say of what. */
export function GitHubLink(props: { url: string; label?: string; children: ComponentChildren }) {
  return <a href={props.url} aria-label={props.label} onClick={(event) => { event.preventDefault(); openExternal(props.url); }}>{props.children}</a>;
}

/** To exactly the files that were shown (runtime/plugins/store/service.ts). */
const SECURE_YES = 'Your tick is also the yes Secure mode asks for.';

/** What is said before the yes, one line each. */
function linesOf(look: StoreLook): string[] {
  const { update } = look;
  const access = accessOf(look, thePc);
  if (!update) {
    return [
      ...(access.length ? access : ['It has no program and no dashboard.']),
      ...asksOf(look),
      ...(look.program ? [`Its program starts as soon as it is installed.${secureMode() ? ` ${SECURE_YES}` : ''}`] : []),
    ];
  }
  const isNew = (part: 'program' | 'dashboard' | 'internet') => update.grew.includes(part);
  const added = accessOf({ program: isNew('program'), dashboard: isNew('dashboard') || isNew('internet'), internet: look.internet }, thePc);
  return [
    ...(update.grew.length ? [grewText(update.grew), ...added] : look.ask && !look.program ? access : []), // what the tick is for
    ...asksOf(look),
    ...(look.program && !isNew('program') ? [NEW_CODE] : []),
    ...(look.program && secureMode() ? [`${SECURE_YES} If files of your own are in its folder, it asks once more.`] : []),
    ...(update.changedHere ? [changedText(update.changedHere)] : []),
  ];
}

function More({ look, agreed }: { look: StoreLook; agreed: Signal<boolean> }) {
  return (
    <>
      <div class="store-line">{look.update
        ? <GitHubLink url={look.update.changes}>What changed, on GitHub</GitHubLink>
        : <GitHubLink url={look.url}>Its files on GitHub</GitHubLink>}</div>
      {look.ask && (
        <label class="check-row store-line">
          <input type="checkbox" checked={agreed.value} onChange={(event) => { agreed.value = event.currentTarget.checked; }} />
          <span>I trust {look.owner} with this</span>
        </label>
      )}
    </>
  );
}

function question(inline: Inline, look: StoreLook, moved: boolean): Ask {
  const agreed = signal(false); // a fresh box for every version that is shown
  const step = look.update ? 'Update' : 'Install';
  return {
    title: `${step} ${look.title} by ${look.owner}?`, yes: step, calm: true,
    body: [...(moved ? [MOVED] : []), ...linesOf(look)].map((line) => <span key={line} class="store-line">{line}</span>),
    more: <More key={look.shown} look={look} agreed={agreed} />,
    wait: () => look.ask && !agreed.value,
    run: async () => {
      const answer = await asked(rpc.call('plugins.install', { id: look.id, shown: look.shown, ...(look.ask ? { agreed: agreed.value } : {}) }));
      if (answer.step === 'look') inline.ask(question(inline, answer, true));
      else await readPlugins();
    },
  };
}

/** Asks the store what it would install now and puts that into the row as a question; nothing is installed by it. */
export const askToInstall = (inline: Inline, id: string): Promise<unknown> => inline.run(async () => {
  const answer = await asked(rpc.call('plugins.install', { id }));
  if (answer.step === 'look') inline.ask(question(inline, answer, false));
  else await readPlugins();
});
