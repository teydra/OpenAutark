# The logo in motion

The three logo animations Autark uses, each on paper (hell) and on night (dunkel). Owner 03.12.2026: these six are the
ones that count; the dot sits exactly in the middle of the A's opening, and the motion runs in one smooth stroke.

| File | What it is | Where it is used |
|---|---|---|
| `spur-hell.mp4`, `spur-dunkel.mp4` | **Spur** (3 s): the dot draws the A in one stroke – up the left leg, over the apex, down the right one – and hops into its seat | the logo's standard motion; the app's loading sign is the same motion as a loop |
| `schriftzug-hell.mp4`, `schriftzug-dunkel.mp4` | **Schriftzug** (3.5 s): the mark appears large, shrinks into the first A of the word, U·T·A·R·K rise beside it | intros that need the name, the website's first screen, short cuts |
| `spur-schriftzug-hell.mp4`, `spur-schriftzug-dunkel.mp4` | **Spur + Schriftzug** (5 s): the Spur, then the Schriftzug without a cut | the end of every promo film |

Square, 1080 × 1080, 60 fps. `uebersicht.png` shows every animation as a row of stills.

Made with the video tool in [`demo-video/`](../../../demo-video/) (`src/logo/Trace.tsx`, `Lockup.tsx`, `TraceLockup.tsx`;
compositions `Logo-Trace`, `Logo-Lockup`, `Logo-TraceLockup` and their `-dark` twins). Change the motion there and
render these files again; the app's loader (`apps/desktop/src/ui/styles/base.css`, `.spur-*`) follows the Spur's times
0.2 s earlier – change both together. The logo's one geometry lives in `apps/website/src/icons.mjs` (`MARK_PATH`,
`MARK_DOT`).
