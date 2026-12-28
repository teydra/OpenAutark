// The question before a plugin of the store is installed or updated: what it can access, read from exactly the files that would
// be installed, on which devices (InstallOn.tsx), a box to tick when it has a program or uses the internet, and the yes. The yes
// sends back the hash of what was shown; when the version moved in between, the runtime answers with the first step again, and so
// does the row, with the devices as they were chosen.
// Owns: these two steps and how they are said. Never: decides what a plugin can access (shared/model/plugin-access.ts) or
// whether it needs the tick (`ask` comes with the answer).

import { signal, type Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import type { PluginAsk } from '../../shared/api/methods-plugin-devices.ts';
import type { StoreLook } from '../../shared/api/methods-plugin-store.ts';
import { accessOf, asksOf } from '../../shared/model/plugin-access.ts';
import { openExternal } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { answerAsk, lookFor, readDevices, several } from '../plugins/devices.ts';
import { plugins, readPlugins } from '../plugins/plugins.ts';
import { secureMode } from '../plugins/words.ts';
import type { Ask, Inline } from './controls.tsx';
import { OTHERS_DASHBOARD, OTHERS_PROGRAM, showsWhere } from './device-words.ts';
import { beginOf, InstallOn, landsOn, targetsOf, type Choice } from './InstallOn.tsx';
import { thePc } from './place.ts';
import { asked, changedText, grewText, listedText, MOVED, NEW_CODE, NOT_READ } from './store-words.ts';

/** A link to GitHub, opened outside the app. `label`: its name for a screen reader, where the words alone do not say of what. */
export function GitHubLink(props: { url: string; label?: string; children: ComponentChildren }) {
  return <a href={props.url} aria-label={props.label} onClick={(event) => { event.preventDefault(); openExternal(props.url); }}>{props.children}</a>;
}

/** To exactly the files that were shown (runtime/plugins/store/service.ts). */
const SECURE_YES = 'Your tick is also the yes Secure mode asks for.';
const PAUSED = 'It is installed paused. Its program starts when you switch it on.';

/** What is said before the yes, one line each, for the PCs the choice names. `paused`: it is installed by an order to pause it. */
function linesOf(look: StoreLook, choice: Choice, paused: boolean): string[] {
  const { update } = look;
  const { pc, here, others } = landsOn(choice);
  const secureHere = here && secureMode();
  const secure = [...(secureHere ? [SECURE_YES] : []), ...(pc !== thePc ? [`On ${secureHere ? 'another' : 'a'} PC in Secure mode it waits for a yes there.`] : [])];
  const access = accessOf(look, pc);
  const remote = pc !== thePc || choice.on === 'mine' || choice.on === 'company';
  const fields = remote ? look.asksThere ?? look.asks : look.asks;
  const asks = remote && fields?.length ? [
    ...asksOf({ program: false, asks: fields }, 'the person on each PC'),
    'Each PC keeps its own answers. This order sends no answers or keys.',
    ...(look.program && fields.some(({ key }) => key) ? ['On each PC the program gets any keys given to this plugin there, even earlier. It can use them and send them anywhere.'] : []),
  ] : asksOf(look);
  const theirs = !others ? [] : look.program ? [OTHERS_PROGRAM] : look.dashboard ? [OTHERS_DASHBOARD] : [];
  if (!update) {
    const needsForm = fields?.some((field) => !field.optional);
    const whenReady = needsForm ? 'Its program waits until the required fields are filled in.' : 'Its program starts as soon as it is installed.';
    const whenPaused = needsForm ? 'It is installed paused. Its program starts once you switch it on and fill in the required fields.' : PAUSED;
    const starts = [paused ? whenPaused : whenReady, ...secure].join(' ');
    return [...(access.length ? access : ['It has no program and no dashboard.']), ...showsWhere(look), ...asks, ...theirs, ...(look.program ? [starts] : []), NOT_READ, listedText(remote)];
  }
  const isNew = (part: 'program' | 'dashboard' | 'internet') => update.grew.includes(part);
  const added = accessOf({ program: isNew('program'), dashboard: isNew('dashboard') || isNew('internet'), internet: look.internet }, pc);
  return [
    // elsewhere it may be new, so everything is said
    ...(update.grew.length ? [grewText(update.grew)] : []),
    ...(pc !== thePc ? [...access, ...showsWhere(look)] : update.grew.length ? added : look.ask && !look.program ? access : []), // what the tick is for
    ...asks, ...theirs,
    ...(look.program && !isNew('program') ? [NEW_CODE] : []),
    ...(look.program && secure.length ? [[...secure, ...(secureHere ? ['If files of your own are in its folder here, it asks once more.'] : [])].join(' ')] : []),
    ...(here && update.changedHere ? [changedText(update.changedHere)] : []),
    ...(remote ? [NOT_READ, listedText(true)] : []),
  ];
}

const Lines = ({ look, choice, moved = false, paused = false }: { look: StoreLook; choice: Signal<Choice>; moved?: boolean; paused?: boolean }) => (
  <>{[...(moved ? [MOVED] : []), ...linesOf(look, choice.value, paused)].map((line) => <span key={line} class="store-line">{line}</span>)}</>
);

/** Without `choice` this PC alone is meant. */
interface Asked { agreed: Signal<boolean>; choice?: Signal<Choice>; begun?: boolean }

function More({ look, agreed, choice, begun = false }: { look: StoreLook } & Asked) {
  return (
    <>
      <div class="store-line">{look.update
        ? <GitHubLink url={look.update.changes}>What changed, on GitHub</GitHubLink>
        : <GitHubLink url={look.url}>Its files on GitHub</GitHubLink>}</div>
      {/* a tick was for the PCs that were chosen then */}
      {choice && <InstallOn look={look} choice={choice} begun={begun} changed={() => { agreed.value = false; }} />}
      {look.ask && (
        <label class="check-row store-line">
          <input type="checkbox" checked={agreed.value} onChange={(event) => { agreed.value = event.currentTarget.checked; }} />
          <span>I trust {look.owner} with this</span>
        </label>
      )}
    </>
  );
}

/** `begun`: this version is here already, and the question is about other devices. */
function question(inline: Inline, look: StoreLook, moved: boolean, begun: boolean, choice: Signal<Choice>): Ask {
  const agreed = signal(false); // a fresh box for every version that is shown
  const step = look.update ? 'Update' : 'Install';
  return {
    title: `${step} ${look.title} by ${look.owner}${begun ? ' on other devices' : ''}?`, yes: step, calm: true,
    body: <Lines look={look} choice={choice} moved={moved} />,
    more: <More key={look.shown} look={look} agreed={agreed} choice={choice} begun={begun} />,
    wait: () => (look.ask && !agreed.value) || targetsOf(choice.value)?.length === 0,
    run: async () => {
      const on = targetsOf(choice.value);
      const answer = await asked(rpc.call('plugins.install', { id: look.id, shown: look.shown, ...(look.ask ? { agreed: agreed.value } : {}), ...(on === undefined ? {} : { on }) }));
      if (answer.step === 'look') inline.ask(question(inline, answer, true, begun, choice));
      else await Promise.all([readPlugins(), ...(several.value ? [readDevices()] : [])]);
    },
  };
}

/** Asks the store what it would install now and puts that into the row as a question; nothing is installed by it. */
export const askToInstall = (inline: Inline, id: string): Promise<unknown> => inline.run(async () => {
  const answer = await asked(rpc.call('plugins.install', { id }));
  if (answer.step === 'look') inline.ask(question(inline, answer, false, false, signal(beginOf(answer, false))));
  else await readPlugins();
});

/** The same question about other devices: for a plugin that is here already, or with `key` for that one device. */
export const askForOthers = (inline: Inline, id: string, key?: string): Promise<unknown> => inline.run(async () => {
  const look = await asked(lookFor(id, key));
  const isHere = plugins.value?.some(({ store }) => store?.id === id) === true;
  inline.ask(question(inline, look, false, isHere && look.update === undefined, signal(beginOf(look, true, key))));
});

/** What somebody ordered for this PC, shown as an install here is. The yes is to exactly the version the order names. */
export const askAboutOrder = (inline: Inline, order: PluginAsk): Promise<unknown> => inline.run(async () => {
  const look = await asked(lookFor(order.plugin));
  if (look.shown !== order.shown) throw new Error(`The store has another version by now. Say no here, and ask ${order.by} to order it again.`);
  const agreed = signal(false);
  const step = look.update ? 'Update' : 'Install';
  inline.ask({
    title: `${step} ${look.title} by ${look.owner}?`, yes: step, calm: true,
    body: <Lines look={look} choice={signal<Choice>({ on: 'here', keys: [] })} paused={order.want === 'pause'} />,
    more: <More look={look} agreed={agreed} />,
    wait: () => order.ask && !agreed.value,
    run: () => answerAsk(order.mark, true, agreed.value),
  });
});
