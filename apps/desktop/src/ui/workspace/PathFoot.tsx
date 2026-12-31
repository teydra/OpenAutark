// The line under a file's tab that shows no file: nothing at its path, or nothing this app can draw. It names the path and
// holds the tab's menu, which an opened file has in this line instead of an address row (WorkspacePane.tsx).
// Owns: that line. Never: the views' own lines (FileView.tsx, MediaView.tsx).

import { PaneMenu } from './PaneMenu.tsx';

export function PathFoot(props: { id: string; path: string }) {
  return <div class="pane-foot"><span class="pane-foot-text" title={props.path}>{props.path}</span><PaneMenu id={props.id} /></div>;
}
