// Settings › Plugins, a ⋯ that opens a menu: beside the search field for what few people need, and at the end of a plugin's row
// for what one does with it. A right click or a long press on the row opens the same menu, but nobody would guess that.
// Owns: this button. Never: what stands in the menu.

import { useRef, useState } from 'preact/hooks';
import { Icon, Menu } from '../lib/ui.tsx';
import type { MenuSection } from '../lib/popover.tsx';

/** `sections` is called each time it opens, so the menu says what is true then. */
export function PluginMore(props: { label: string; sections: () => MenuSection[]; disabled?: boolean }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={anchor} type="button" class="icon-button small plugin-more" aria-label={props.label} title="More" aria-haspopup="menu" aria-expanded={open} disabled={props.disabled} onClick={() => setOpen(!open)}>
        <Icon name="dots-three" size={16} />
      </button>
      {open && <Menu anchor={anchor.current} open onClose={() => setOpen(false)} placement="bottom-end" width={240} label={props.label} sections={props.sections()} />}
    </>
  );
}
