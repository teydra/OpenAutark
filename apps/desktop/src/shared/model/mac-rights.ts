// The three rights macOS gives an app only through a switch in System Settings (22.12.2026, task 2.1.125: macOS asked again and
// again on a Mac whose switch was on). Autark asks for them once, in a window of its own (main/mac-rights/rights.ts).
// 'control': Accessibility – see and work other apps' windows; 'screen': Screen Recording; 'files': Full Disk Access, the last
// one because macOS starts Autark again for it.
// Owns: these names and what the app's window is told about them. Never: reads or changes a right (main/mac-rights/system.ts).

export type MacRight = 'control' | 'screen' | 'files';

/** 'restart': the switch is on, and macOS counts it from Autark's next start. */
export type MacRightState = 'on' | 'off' | 'restart';

/** In the order the person is led through them. */
export const MAC_RIGHTS: readonly MacRight[] = ['control', 'screen', 'files'];

/** What the app's window knows: each right, and the one an agent's work stopped at after the person had closed the window for the rights. */
export interface MacRightsStatus {
  rights: Record<MacRight, MacRightState>;
  needed?: MacRight;
}
