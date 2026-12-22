// A drop-down in a page somebody works through a picture of it (22.12.2026): Chrome shows a <select>'s list in a window
// of the system, and a DevTools screencast holds the page alone. The list was open and nobody could see it or pick from
// it. With `appearance: base-select` (Chrome 135) the page draws the list itself, so it is in the picture, takes the
// same clicks and wheel turns as the rest, and the page's own input and change events run as ever.
// The script waits for one press in its document. Is that press on a closed drop-down, that one <select> gets the rule
// while it is pressed or open, at the size it had; once its list is closed the rule is gone. A person at the PC itself
// keeps the list they know: nothing waits there longer than ARMED_MS.
// Stays as it was: a <select> in a closed shadow root (nobody outside sees it), a list box (it has no pop-up), a page
// that brings its own base-select, and a browser older than the rule.
// Owns: this script. Never: reads, keeps or reports what a page offers or what somebody picks.

/** A waiting press ends by itself after this long (its click never came to this frame). */
const ARMED_MS = 1500;
/** A press waits at most this long for the page to take the script (a hung frame, an open dialog). */
export const SELECT_WAIT_MS = 400;
/** So often an open list is looked at, to take the rule off once it is closed. */
const CHECK_MS = 200;

const SOURCE = `(on) => {
  const key = Symbol.for('autark.select');
  const KEPT = ['font-family', 'font-size', 'font-style', 'font-weight', 'line-height', 'color', 'background-color', 'border-radius', 'padding-top', 'padding-bottom'];
  const state = window[key] || { open: new Map() };
  if (state.disarm) state.disarm();
  if (!on) for (const undo of [...state.open.values()]) undo();
  if (!on || !window.CSS || !CSS.supports('appearance', 'base-select')) return;
  // Found again by the next call, and only there while something waits or is open.
  const note = () => {
    if (state.disarm || state.open.size) Object.defineProperty(window, key, { value: state, configurable: true });
    else delete window[key];
  };
  const press = (event) => {
    if (!event.isTrusted) return;
    state.disarm();
    const hit = event.composedPath()[0];
    const select = hit instanceof Element ? hit.closest('select') : null;
    if (!select || state.open.has(select) || select.multiple || select.size > 1 || select.matches(':disabled')) return;
    // Another list still open: its rule would hold for this one too while it is pressed, with the other one's size.
    for (const undo of [...state.open.values()]) undo();
    const css = getComputedStyle(select);
    if (css.appearance === 'base-select') return;
    // The box keeps its size, font and colours, so the page around it stays still; a list on a coloured box has that colour.
    const box = KEPT.map((name) => [name, css.getPropertyValue(name)]);
    box.push(['align-items', 'center'], ['box-sizing', 'border-box'], ['min-width', '0'], ['min-height', '0'], ['width', select.offsetWidth + 'px'], ['height', select.offsetHeight + 'px']);
    const list = /^rgb[(]/.test(css.backgroundColor) ? [['background-color', css.backgroundColor], ['color', css.color]] : [];
    const root = select.getRootNode();
    const sheet = new CSSStyleSheet();
    for (const [part, look] of [['', box], ['::picker(select)', list]]) {
      const rule = sheet.cssRules[sheet.insertRule('select:is(:active, :open)' + part + ' {}')];
      for (const [name, value] of [['appearance', 'base-select'], ...look]) rule.style.setProperty(name, value, 'important');
    }
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    const look = setInterval(() => { if (!select.matches(':open, :active')) undo(); }, ${CHECK_MS});
    const undo = () => {
      clearInterval(look);
      state.open.delete(select);
      root.adoptedStyleSheets = [...root.adoptedStyleSheets].filter((one) => one !== sheet);
      note();
    };
    state.open.set(select, undo);
    note();
  };
  const late = setTimeout(() => state.disarm && state.disarm(), ${ARMED_MS});
  state.disarm = () => {
    clearTimeout(late);
    removeEventListener('pointerdown', press, true);
    state.disarm = undefined;
    note();
  };
  addEventListener('pointerdown', press, true);
  note();
}`;

/** For every frame of the page: just before a press goes in (`on`), or to close what is open and leave nothing behind. */
export function pageSelectScript(on: boolean): string { return `(${SOURCE})(${on})`; }
