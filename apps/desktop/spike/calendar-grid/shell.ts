// The spike pages' shared chrome: view buttons, back/today/forward, theme, and a log line that says what the last
// gesture did and how many times an event changed (a scroll that moves an event by accident shows here).
import { params } from './sample.ts';

export type View = 'day' | '3day' | 'week' | 'month' | 'list';
const VIEWS: [View, string][] = [['day', 'Day'], ['3day', '3'], ['week', 'Week'], ['month', 'Month'], ['list', 'List']];

export interface Shell {
  body: HTMLElement;
  view: View;
  log(line: string, changed?: boolean): void;
  setTitle(text: string): void;
}

export function shell(name: string, views: readonly View[], on: { view(v: View): void; go(step: -1 | 0 | 1): void }): Shell {
  const theme = params.get('theme') ?? 'light';
  setTheme(theme);
  const phone = innerWidth < 700;
  const wanted = (params.get('view') as View | null) ?? (phone ? '3day' : 'week');
  const view = views.includes(wanted) ? wanted : views[0];
  document.body.innerHTML = `
    <header class="sh">
      <b class="sh-name">${name}</b>
      <span class="sh-nav"><button data-go="-1">‹</button><button data-go="0">Today</button><button data-go="1">›</button></span>
      <span class="sh-title"></span>
      <span class="sh-views">${VIEWS.map(([id, label]) => `<button data-view="${id}"${views.includes(id) ? '' : ' disabled'} class="${id === view ? 'on' : ''}">${label}</button>`).join('')}</span>
      <button data-theme-toggle title="Light / dark">◐</button>
    </header>
    <div class="sh-log">no changes yet</div>
    <main class="sh-body"></main>`;
  const logEl = document.querySelector<HTMLElement>('.sh-log')!;
  let changes = 0;
  const shellApi: Shell = {
    body: document.querySelector<HTMLElement>('.sh-body')!,
    view,
    log(line, changed) {
      if (changed) changes += 1;
      logEl.textContent = `changes: ${changes} · ${line}`;
      console.log('[spike]', line);
    },
    setTitle(text) { document.querySelector('.sh-title')!.textContent = text; },
  };
  document.querySelector('header')!.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest('button');
    if (!button) return;
    if (button.dataset.view) {
      for (const other of document.querySelectorAll('[data-view]')) other.classList.toggle('on', other === button);
      shellApi.view = button.dataset.view as View;
      on.view(shellApi.view);
    } else if (button.dataset.go !== undefined) on.go(Number(button.dataset.go) as -1 | 0 | 1);
    else if (button.hasAttribute('data-theme-toggle')) setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });
  return shellApi;
}

function setTheme(theme: string): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.colorScheme = theme; // FullCalendar's dark switch
}
