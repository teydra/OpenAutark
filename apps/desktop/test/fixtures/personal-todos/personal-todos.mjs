// Isolated synthetic preview only. This is not an authorization boundary or a runtime adapter.
// A real reader must already authorize and project every row before passing it here.
export function createPersonalTodos(root, onToggle) {
  let principal = null;
  let epoch = 0;
  let rows = [];
  let state = 'signed-out';

  function render() {
    root.replaceChildren();
    const doc = root.ownerDocument;
    const heading = doc.createElement('h1');
    heading.textContent = 'Your to-dos';
    root.append(heading);
    const message = doc.createElement('p');
    message.setAttribute('role', 'status');
    message.textContent = ({ 'signed-out': 'Sign in to see your to-dos.', loading: 'Loading…', offline: 'Offline. No verified to-dos available.', cached: 'Offline. Showing available to-dos.', error: 'Could not load to-dos.', ready: rows.length ? '' : 'No to-dos yet.' })[state];
    root.append(message);
    if (!rows.length) return;
    const list = doc.createElement('ul');
    for (const row of rows) {
      const item = doc.createElement('li');
      const label = doc.createElement('label');
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.checked = row.done;
      const actionEpoch = epoch;
      const actionPrincipal = principal;
      box.addEventListener('change', () => {
        // A control retained from a previous render cannot act for another session.
        if (epoch !== actionEpoch || principal !== actionPrincipal || !rows.some(r => r.id === row.id)) return;
        onToggle({ id: row.id, done: box.checked });
      });
      const title = doc.createElement('span');
      title.textContent = row.title;
      label.append(box, title);
      item.append(label);
      list.append(item);
    }
    root.append(list);
  }
  function matches(snapshot) {
    return !!principal && snapshot?.sourcePrincipal === principal && snapshot?.epoch === epoch;
  }
  function accept(snapshot, nextState = 'ready') {
    if (!matches(snapshot) || !Array.isArray(snapshot.rows)) return false;
    // Only the explicit presentation fields are retained. The source must have scoped them.
    rows = snapshot.rows.filter(r => r && r.kind === 'todo' && typeof r.id === 'string' && typeof r.title === 'string' && typeof r.done === 'boolean')
      .map(({ id, title, done }) => ({ id, title, done }));
    state = nextState;
    render();
    return true;
  }
  render();
  return {
    // Always advance, even when signing into the same principal again.
    switchSession(nextPrincipal) {
      epoch++;
      principal = typeof nextPrincipal === 'string' && nextPrincipal.trim() ? nextPrincipal : null;
      rows = [];
      state = principal ? 'loading' : 'signed-out';
      render(); // clears the prior session synchronously, before any async read
      return { sourcePrincipal: principal, epoch };
    },
    accept,
    // An offline cache is usable only with both known source and this session's freshness.
    offline(token, cache) {
      if (!matches(token)) return;
      if (accept(cache, 'cached')) return;
      rows = [];
      state = principal ? 'offline' : 'signed-out';
      render();
    },
    fail(token) {
      if (!matches(token)) return;
      rows = [];
      state = 'error';
      render();
    },
  };
}
