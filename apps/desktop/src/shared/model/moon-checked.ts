// Bind a decision to the same routes and form values across reads and after pointer travel.
// Owns: comparison inside the isolated world. Only opaque stamps and a boolean leave it.
// Never: move the references of the original look or send the exact values to the loop.
// Included by moon-eyes.ts; scan() there builds a reading, with items, codes and lookedAt beside it.

export const MOON_CHECKED = String.raw`
  let checked = null;
  const stamp = () => crypto.getRandomValues(new Uint32Array(4)).join('.');
  // Do not build FormData: doing so would fire the site's formdata handler on every read.
  function control(el) {
    const tag = el.tagName;
    if (tag === 'SELECT') return [tag, el.name, el.multiple, el.matches(':disabled'),
      [...el.options].map((o) => [o.label, o.value, o.selected, o.matches(':disabled')])];
    if (/^(INPUT|TEXTAREA|BUTTON)$/.test(tag)) return [tag, el.name, el.type, el.value, el.checked, el.matches(':disabled'),
      el.files && [...el.files].map((f) => [f.name, f.size, f.lastModified])];
    if (el.isContentEditable) return ['editable', el.textContent];
    return null;
  }
  function terms(view) {
    const { title, url, front, lines, items: fields, focus } = view;
    const forms = new Map(), owners = [], values = [];
    const attrs = (el, names) => el && names.map((a) => Element.prototype.getAttribute.call(el, a));
    const route = (node) => attrs(node, ['type', 'formaction', 'formmethod', 'formtarget', 'formenctype', 'formnovalidate']);
    const actions = items.map(({ el }) => {
      const form = el.form ?? el.closest('form');
      owners.push(form);
      if (form && !forms.has(form)) {
        forms.set(form, submitOf(form));
        // Named inputs can shadow form.elements. This includes hidden and externally associated controls.
        const members = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements').get.call(form);
        values.push(Array.from(members, control));
      }
      if (!el.form || el.type === 'image') values.push(control(el));
      return [el.ownerDocument.baseURI, attrs(el.closest('a,area'), ['href', 'target', 'download']),
        attrs(form, ['action', 'method', 'target', 'enctype', 'novalidate']), route(el), route(forms.get(form))];
    });
    return { text: JSON.stringify([title, url, front, lines, fields, focus]), forms, owners,
      route: JSON.stringify([document.baseURI, actions]), values: JSON.stringify(values) };
  }
  function sameRoutes(a, b) {
    if (a.route !== b.route || a.forms.size !== b.forms.size || a.owners.length !== b.owners.length) return false;
    for (const [form, button] of a.forms) if (!b.forms.has(form) || b.forms.get(form) !== button) return false;
    return a.owners.every((owner, i) => owner === b.owners[i]);
  }
  function read() {
    const before = checked;
    checked = null;
    const view = scan();
    const now = terms(view);
    const binding = {
      route: before && sameRoutes(before, now) ? before.binding.route : stamp(),
      values: before && before.values === now.values ? before.binding.values : stamp(),
    };
    checked = { ...now, binding };
    return { ...view, binding };
  }
  function unchanged() {
    if (!checked) return false;
    const before = items, hidden = codes, focus = lookedAt;
    try {
      const now = terms(scan());
      if (focus !== lookedAt || now.text !== checked.text || now.values !== checked.values || !sameRoutes(checked, now)) return false;
      return items.length === before.length && items.every(({ el, box }, i) => el === before[i].el && box === before[i].box);
    } finally { items = before; codes = hidden; lookedAt = focus; }
  }
`;
