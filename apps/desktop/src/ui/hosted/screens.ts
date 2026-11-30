// The iPhone web app's own screens before Autark's UI takes over (B-078 follow-up): Add to Home Screen (Safari, not
// installed yet), "Enter a code" (identity-sync P5, 30.11.2026: a Company ID or My ID, typed in 3-3-3 groups or pasted, the
// QR's link too – shared/company readCode), the 4-digit code to compare and whom the phone joins as, waiting for a device
// of the company (with "Forget this phone" in a fixed row once they stop answering), "This phone was removed" (it comes
// back over Autark's UI), "Update Autark", "could not start", "this iPhone is too old" and – F29 – "Autark stopped a file"
// (a file that is not Autark's own; over its UI too). Plain DOM in one fixed, centred frame (styles in the website's app
// page, light and dark, safe-area insets): the title, the body, a status slot that is always two lines tall and the honest
// iOS line – a click never moves a neighbour. The frame goes once Autark's UI has mounted. Texts say "Autark" or "a device
// of the company", never "your PC" (owner rule: a company is equal devices).
// Owns: these screens' markup and wording. Never: pairing, connecting or storage (shell.ts drives them).

import { readCode } from '../../shared/company/index.ts';
import type { JoinKind } from '../../shared/model/remote.ts';
import { IOS_PHONE_USE as IOS_LINE } from '../pwa/hosted.ts';

type Child = Node | string;

function el(tag: string, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  for (const child of children) node.append(child);
  return node;
}

function button(label: string, kind: 'primary' | 'ghost', onClick: () => void): HTMLButtonElement {
  const node = el('button', { type: 'button', class: `hs-button hs-${kind}` }, label) as HTMLButtonElement;
  node.addEventListener('click', onClick);
  return node;
}

/** "482913071" → "482 913 071" (as far as typed). */
export function groupDigits(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 9);
  return digits.replace(/(\d{3})(?=\d)/g, '$1 ');
}

/** Whom the phone joins as, while the code is compared: "Joining Dojo as a device of Mia." / "Joining Dojo." */
export function joiningText(asked: { kind: JoinKind; company: string; person: string }): string {
  const company = asked.company || 'the company';
  return asked.kind === 'personal' ? `Joining ${company} as a device of ${asked.person || 'the person whose My ID you typed'}.` : `Joining ${company}.`;
}

export class Screens {
  private readonly host: HTMLElement;
  private readonly root: HTMLElement;
  private readonly title: HTMLElement;
  private readonly body: HTMLElement;
  private readonly slot: HTMLElement;
  private forgetButton: HTMLButtonElement | undefined;
  private forgetShown = false;

  constructor(host: HTMLElement) {
    this.host = host;
    this.title = el('h1', { class: 'hs-title' });
    this.body = el('div', { class: 'hs-body' });
    this.slot = el('p', { class: 'hs-status', role: 'status', 'aria-live': 'polite' });
    this.root = el('div', { class: 'hs', id: 'hosted-shell' },
      el('div', { class: 'hs-card' }, el('div', { class: 'hs-brand' }, 'Autark'), this.title, this.body, this.slot, el('p', { class: 'hs-note' }, IOS_LINE)));
    host.append(this.root);
  }

  status(text: string): void { this.slot.textContent = text; }

  hide(): void { this.root.hidden = true; }
  show(): void { this.root.hidden = false; }
  remove(): void { this.root.remove(); }

  private screen(title: string, ...children: Child[]): void {
    if (!this.root.isConnected) this.host.append(this.root); // back over the PC's UI (removed, refused)
    this.forgetButton = undefined;
    this.show();
    this.title.textContent = title;
    this.body.replaceChildren(...children);
    this.status('');
  }

  install(onContinue: () => void): void {
    this.screen('Add Autark to your Home Screen',
      el('ol', { class: 'hs-steps' },
        el('li', {}, 'Tap ', el('b', {}, 'Share'), ' in Safari’s toolbar.'),
        el('li', {}, 'Tap ', el('b', {}, 'Add to Home Screen'), ', then ', el('b', {}, 'Add'), '.'),
        el('li', {}, 'Open ', el('b', {}, 'Autark'), ' from your Home Screen and connect there.')),
      el('p', { class: 'hs-muted' }, 'Notifications and your pairing live in the Home Screen app; Safari keeps its own, separate storage.'),
      el('div', { class: 'hs-actions' }, button('Continue in Safari', 'ghost', onContinue)));
  }

  /** "Enter a code": the 9 digits of a Company ID or My ID (the typo check is readCode's, when Join runs). */
  connect(onConnect: (code: string) => void, initial = ''): void {
    const input = el('input', {
      class: 'hs-input', inputmode: 'numeric', autocomplete: 'off', placeholder: '000 000 000', 'aria-label': 'Company ID or My ID', maxlength: '11',
    }) as HTMLInputElement;
    input.value = groupDigits(initial);
    const join = button('Join', 'primary', () => { const code = input.value.replace(/\D/g, ''); if (code.length === 9) onConnect(code); });
    const ready = () => { join.disabled = input.value.replace(/\D/g, '').length !== 9; };
    input.addEventListener('input', () => { input.value = groupDigits(input.value); ready(); });
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') join.click(); });
    const paste = button('Paste', 'ghost', () => {
      void navigator.clipboard?.readText?.().then((text) => {
        try { input.value = groupDigits(readCode(text)); ready(); this.status(''); } catch (error) { this.status(error instanceof Error ? error.message : 'The clipboard holds no code.'); }
      }).catch(() => this.status('Paste is blocked here. Type the nine digits.'));
    });
    ready();
    this.screen('Enter a code',
      el('p', { class: 'hs-muted' }, 'The Company ID or My ID – a device of the company shows both with their QR codes in Settings › Devices. My ID makes this phone one of that person’s devices.'),
      input,
      el('div', { class: 'hs-actions' }, join, paste));
  }

  /** The 4-digit code both screens show, and whom the phone joins as. */
  code(asked: { match: string; kind: JoinKind; company: string; person: string }, onCancel: () => void): void {
    this.screen('Compare this code',
      el('div', { class: 'hs-code', 'aria-label': `Code ${asked.match.split('').join(' ')}` }, asked.match),
      el('p', { class: 'hs-muted' }, `${joiningText(asked)} Accept on a device of the company when it shows the same code.`),
      el('div', { class: 'hs-actions' }, button('Cancel', 'ghost', onCancel)));
  }

  /** The spinner, and a fixed row where "Forget this phone" appears when the company's devices stop answering (offerForget). */
  waiting(title = 'Connecting to Autark', onForget?: () => void): void {
    const forget = button('Forget this phone', 'ghost', () => onForget?.());
    forget.hidden = !(onForget && this.forgetShown);
    this.screen(title, el('div', { class: 'hs-spinner', 'aria-hidden': 'true' }), el('div', { class: 'hs-actions' }, forget));
    if (onForget) this.forgetButton = forget;
  }

  /** Shows or hides the waiting screen's Forget (its row keeps its height either way). */
  offerForget(shown: boolean): void {
    this.forgetShown = shown;
    if (this.forgetButton) this.forgetButton.hidden = !shown;
  }

  removed(onForget: () => void): void {
    this.screen('This phone was removed',
      el('p', { class: 'hs-muted' }, 'The company no longer knows this phone. Forget it here, then enter a code again.'),
      el('div', { class: 'hs-actions' }, button('Forget this phone', 'primary', onForget)));
  }

  failed(text: string): void {
    this.screen('Autark could not start', el('p', { class: 'hs-muted' }, text),
      el('div', { class: 'hs-actions' }, button('Try again', 'primary', () => location.reload())));
  }

  /** F29: the service worker did not hand the page `file` – its bytes are not the ones the PC lists. */
  fileRefused(file: string): void {
    this.screen('Autark stopped a file',
      el('p', { class: 'hs-muted' }, 'This iPhone runs only Autark’s own files, checked against the list the device sends over its encrypted connection. ', el('b', {}, file), ' is not one of them, so it did not run.'),
      el('div', { class: 'hs-actions' }, button('Try again', 'primary', () => location.reload())));
  }

  update(onForget: () => void): void {
    this.screen('Update Autark',
      el('p', { class: 'hs-muted' }, 'The device this phone reached runs a version of Autark that does not serve the iPhone app yet. Update it there (the small update icon), then open this app again.'),
      el('div', { class: 'hs-actions' }, button('Try again', 'primary', () => location.reload()), button('Forget this phone', 'ghost', onForget)));
  }

  unsupported(text: string): void {
    this.screen('This iPhone cannot run Autark', el('p', { class: 'hs-muted' }, text));
  }
}
