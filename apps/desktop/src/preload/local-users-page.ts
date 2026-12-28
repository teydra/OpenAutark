// Owns: the isolated picker document. A row is good for one snapshot. Main holds the selection;
// changing it replaces the whole view, never just the heading above someone's companies.
// Never: access to the company renderer, its data or storage. All labels are text, not markup; the one markup is the
// app's own loading sign (shared/brand/loader.ts).
import { loaderHtml } from '../shared/brand/loader.ts';
import type { PickerAction, PickerResult } from '../shared/model/local-user-picker.ts';
import { button, face, node, userForm, type FormKind } from './local-users-form.ts';
import { localUsersStyle } from './local-users-style.ts';

/** The loader's movement (ui/styles/loader.css), built in by scripts/build.mjs: this page may load nothing. */
declare const __LOADER_CSS__: string | undefined;

type List = Extract<PickerResult, { view: 'list' }>;
type Home = Extract<PickerResult, { view: 'home' }>;
type Failure = Extract<PickerResult, { view: 'error' }>;
const title = 'Users on this device';
/** What the open form itself says; its entry stays. Every other reason is a page of its own (failure). */
const inForm: Partial<Record<Failure['reason'], string>> = {
  invalid: 'Check your entry and try again.',
  lookup: 'Could not connect. Check the code and try again.',
  yours: 'You already have this company on this PC.',
  held: 'This company is already on this PC, with another user. One PC holds each company once for now.',
};
const display = (name: string) => name.trim() || 'Unnamed user';

function choices({ users }: List, send: (action: PickerAction) => void) {
  const rows = node('div', 'rows');
  const count = new Map<string, number>();
  const seen = new Map<string, number>();
  const names = users.map(({ name }) => display(name).normalize().toLowerCase());
  for (const key of names) count.set(key, (count.get(key) ?? 0) + 1);
  users.forEach(({ name, photo, row }, index) => {
    const key = names[index];
    const total = count.get(key)!;
    const position = (seen.get(key) ?? 0) + 1;
    seen.set(key, position);
    const select = button('', 'row', () => send({ op: 'select', row }));
    select.append(face(name, photo), node('bdi', '', display(name)));
    // Main sorts ties by identity, not the current company. Never show an id or reveal a company here.
    if (total > 1) select.append(node('small', '', position + ' of ' + total));
    rows.append(select);
  });
  return rows;
}

function identity({ name, photo }: Home, compact = false) {
  const header = compact ? node('div', 'identity compact') : node('h1', 'identity');
  header.append(face(name, photo), node('bdi', '', display(name)));
  return header;
}

/** The app's loading sign beside what is being done; alone it says so to a screen reader itself. */
function waiting(words: string) {
  const sign = node('span');
  sign.innerHTML = loaderHtml(words ? 14 : 28);
  if (words) return [sign, node('span', '', words)];
  sign.role = 'img';
  sign.ariaLabel = 'Loading';
  return [sign];
}

export function mountLocalUsers(invoke: (action: PickerAction) => Promise<PickerResult>) {
  document.title = title + ' – Autark';
  document.head.append(node('style', '', (typeof __LOADER_CSS__ === 'string' ? __LOADER_CSS__ : '') + localUsersStyle));
  const main = node('main');
  const status = node('p');
  status.role = 'status';
  document.body.append(main, status);
  let draft: ReturnType<typeof userForm> | undefined;
  let active: Promise<PickerResult> | undefined;
  let looking = false;
  let setup = false;
  let escape = () => window.close();
  let refreshable = false;

  function changeUser() { setup = false; void send({ op: 'back' }); }
  function refresh() { void send({ op: 'refresh' }); }
  function switchUser() { return button('Switch user', 'quiet back', changeUser); }

  function edit(kind: FormKind, home?: Home) {
    if (active) return;
    refreshable = false; // also when the native file chooser returns focus; refresh on leaving the draft
    escape = () => looking ? void send({ op: 'cancel' }) : refresh();
    draft = userForm(kind, send, escape);
    main.replaceChildren();
    if (home) main.append(switchUser(), identity(home, true));
    main.append(node('h1', '', kind === 'create' ? 'Create a new user' : kind === 'join' ? 'Join an existing company' : 'New company'));
    if (!home) main.append(node('p', 'hint', 'Saved on this device. You can add a company later.'));
    main.append(draft.form);
    draft.input.focus();
  }

  function list(result: List) {
    escape = setup ? changeUser : () => window.close();
    if (setup) main.append(button('Back', 'quiet back', changeUser));
    main.append(node('h1', '', setup ? 'New company' : title));
    main.append(node('p', 'hint', setup ? 'Choose the user who will own this company.' : 'Choose a user, or add one without a company.'));
    if (result.users.length) main.append(choices(result, send));
    main.append(button('Add another user', 'primary', () => edit('create')),
      button('Link with My ID', '', () => void send({ op: 'link', setup })));
    if (!setup) main.append(button('New company', '', () => {
      setup = true;
      main.replaceChildren();
      list(result);
    }));
  }

  function home(result: Home) {
    escape = changeUser;
    main.append(switchUser(), identity(result));
    if (result.companies.length) {
      const rows = node('div', 'rows');
      for (const { row, label } of result.companies) {
        const open = button('', 'row', () => void send({ op: 'open', row }));
        open.append(node('bdi', '', label));
        rows.append(open);
      }
      main.append(node('h2', '', 'Companies'), rows);
    } else main.append(node('p', 'empty', 'No companies yet'));
    if (result.resume) main.append(button('Open user menu', '', () => void send({ op: 'resume' })));
    if (result.name.trim()) {
      main.append(button('New company', 'primary', () => edit('newCompany', result)),
        button('Join an existing company', '', () => edit('join', result)));
    } else if (!result.resume) main.append(node('p', 'hint', 'Set your name in the profile menu (Your account) before adding a company.'));
  }

  function failure({ reason }: Failure) {
    escape = changeUser;
    const problem = node('p', 'hint', reason === 'reload' ? 'Check what was saved before trying again.'
      : reason === 'busy' ? 'Still working. Refresh in a moment.' : 'Could not load this view.');
    problem.role = 'alert';
    main.append(node('h1', '', title), problem, button('Refresh', 'primary', refresh), switchUser());
  }

  async function ask(action: PickerAction): Promise<PickerResult> {
    try { return await invoke(action); }
    catch { return { view: 'error', reason: 'reload' }; }
  }

  async function send(action: PickerAction): Promise<void> {
    const prior = active;
    const op = action.op;
    if (prior && !(looking && (op === 'cancel' || op === 'back'))) return;
    looking = op === 'join';
    const request = active = ask(action);
    if (draft && (op === 'create' || op === 'newCompany' || looking)) draft.progress(true);
    else {
      main.inert = true;
      if (draft || op === 'back') main.replaceChildren();
      draft = undefined;
    }
    status.replaceChildren(...waiting(looking ? 'Looking for the company…' : op === 'open' ? 'Opening company…'
      : op === 'create' || op === 'newCompany' ? 'Saving…' : ''));
    let result = await request;
    // Cancel/Back can overtake a lookup. Once main has already dispatched the start, though, only
    // the original result counts. Never retry a write, not even after a lost reply.
    if (prior && result.view === 'error' && result.reason === 'busy') result = await prior;
    if (active !== request) return;
    active = undefined;
    looking = false;
    status.replaceChildren();
    const problem = result.view === 'error' ? inForm[result.reason] : undefined;
    if (draft && problem) {
      draft.progress(false, problem);
      return;
    }
    draft = undefined;
    main.replaceChildren();
    main.inert = false;
    refreshable = result.view === 'list' || result.view === 'home';
    if (result.view === 'opened' && (op === 'link' || op === 'resume')) return window.close();
    if (result.view === 'opened') return refresh();
    if (result.view === 'home' && setup && (op === 'select' || op === 'create')) {
      setup = false;
      if (result.name.trim()) return edit('newCompany', result);
      if (result.resume) return send({ op: 'resume', setup: true });
    }
    if (result.view === 'list') list(result);
    else if (result.view === 'home') home(result);
    else failure(result);
    const heading = main.querySelector('h1')!;
    heading.tabIndex = -1;
    heading.focus();
  }

  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.repeat || event.isComposing || (active && !looking)) return;
    event.preventDefault();
    escape();
  });
  window.addEventListener('focus', () => { if (!active && refreshable) refresh(); });
  void send({ op: 'list' });
}
