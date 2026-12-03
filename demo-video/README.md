# Autark demo video

Code-driven video toolkit (Remotion) for the Autark demo video. Scenes, components and all on-screen words live here as code; the final cut is assembled from them.

## Run

```
cd demo-video
npm ci
npm run studio            # Remotion Studio (preview, scrub, edit)
npm run render:hero       # out/hero.mp4       1920x1080, 60 s
npm run render:vertical   # out/vertical.mp4   1080x1920, 20 s
npm run render:loop       # out/loop.mp4       1920x1080, 8 s, seamless
npm run render:showreel   # out/showreel.mp4   every component once (style guide / smoke test)
npm run still:thumb       # out/thumbnail.png  1280x720
npm run typecheck
```

Renders use `--concurrency=50%`, h264, CRF 18. Add `--scale=0.5` for quick drafts. First render may need `npx remotion browser ensure`.

### Rendering on a PC that blocks unsigned programs (Windows Smart App Control)

The `render:*` and `still:*` scripts start Remotion's native renderer and its bundled ffmpeg; Windows Smart App
Control refuses both. Two things keep the workspace usable there anyway:

- `esbuild` is replaced by `esbuild-wasm` (`overrides` in `package.json`), so the Studio bundles without a native binary.
- Render in the browser: `npm run studio` → *Render* button menu → **Client-side render** → *Render video*. The
  browser encodes the MP4 itself (WebCodecs) and the Studio writes it to `out/<Composition>.mp4`.

Components therefore stick to what the in-browser renderer can draw
(https://www.remotion.dev/docs/client-side-rendering/limitations): `<Video>` from `@remotion/media` instead of
`<OffthreadVideo>`, raster tiles instead of SVG filters (the grain comes from `scripts/make-grain.mjs`), centred
radial gradients only, fonts through `@remotion/fonts`, elements ordered back to front instead of `z-index`.
On a machine without the block (or in CI) the `render:*` scripts work as usual.

## Folder map

```
src/script.ts        ALL on-screen text and scene durations (English and German). Edit words here only.
src/theme.ts         Brand colours, easing, springs, radii, shadows, fonts.
src/components/      One file per reusable piece (Backdrop, Mark, Wordmark, SignalDot, KineticLine, ...).
src/scenes/          One file per hero scene (S1SayIt ... S7End); Vertical reuses s1, s2, s3, s7.
src/compositions/    Hero, Vertical, Loop, Showreel, Thumbnail.
src/logo/            The five logo animations, their shared stage and motion helpers, the contact sheet.
src/lib/             Safe areas, brand geometry (logo), font loading, animation helpers.
src/Root.tsx         Registers the compositions.
public/fonts/        Geist, Geist Mono, Instrument Serif (OFL).
public/recordings/   Screen recordings go here (git-ignored).
public/textures/     Film-grain tiles (made by scripts/make-grain.mjs).
scripts/             Asset helpers.
```

## Text and language

Change words in `src/script.ts`. The `de` object has the same keys as `en`; switch `LANG` to `'de'` for the German version. Markup: `*text*` is the one emphasised phrase (Instrument Serif italic).

## Logo animations

Short animations of the mark, for anywhere the logo appears. Each is one composition in the Studio's **Logo**
folder (ink on paper) and **Logo-dark** folder (paper on night), 1080×1080, 60 fps. They are timed in seconds, so
they also play correctly inside a 30 fps film. Trace is the logo's standard motion: the desktop app's loading sign is
the same motion as a looping CSS animation (`apps/desktop/src/ui/lib/ui.tsx` Spinner, `styles/base.css`). Films use
Trace and Lockup, or both joined; the others now and then.

| Composition | Length | What happens | Use it for |
|---|---|---|---|
| `Logo-Jump` | 2 s | The Λ rises out of its baseline; the dot shoots up through the A's open bottom, settles, one ring goes out. | Start and end of any video, social posts, splash screen |
| `Logo-Trace` | 3 s | The dot draws the A like a pen in one stroke (up, over the apex without stopping, down), crouches and hops into its place, lands with one soft squash. | Opening of the main film, website, talks |
| `Logo-Pulse` | 2 s, loops | The logo at rest; the dot beats once, two rings go out behind the Λ. Last frame leads into the first. | Loading and waiting screens, backgrounds |
| `Logo-Lockup` | 3.5 s | The mark appears large, shrinks into the first A of the word, U·T·A·R·K rise beside it. | Intros with the name, end cards, README |
| `Logo-Wipe` | 2.5 s | The dot swells until the frame is orange (fully from 0.78 s to 1.11 s), then pulls back into the logo. | Cuts between scenes |
| `Logo-TraceLockup` | 5 s | Trace, then Lockup without a cut: Trace's resting mark is exactly Lockup's mark before it moves. | Opening of a demo film |

The rendered Trace, Lockup and TraceLockup, light and dark, are kept in [`docs/brand/logo-motion/`](../docs/brand/logo-motion/)
(owner 03.12.2026: those six count) – render them again after a change to the motion or the mark. The dot rests in
the middle of the A's opening (`MARK_DOT` in `src/lib/brand.ts`, mirrored from `apps/website/src/icons.mjs`).

`Logo-Filmstrip` shows every animation as a row of stills: render it as a still to check the motion without
playing anything. Render the animations with **Client-side render**, quality *Very High*. For a version without
background (to lay over footage), set the input prop `"background": false` and render as WebM (VP9) with
*Transparent* ticked.

## Recordings

Put screen recordings in `demo-video/public/recordings/` (`.mp4`/`.webm` or images) and pass `src={staticFile('recordings/name.mp4')}` to `AppWindow`. Prefer H.264 MP4 so it plays in every browser. The `*.mp4` files there are git-ignored. Private raw material, research and drafts live outside the repo in `.local/demo-video/` (git-ignored, never committed).

## Notes

- Fonts are OFL, copied from `apps/website/public/fonts` (licence in `public/fonts/OFL.txt`). The web-font subset has no arrow or check glyphs, so log lines draw them as shapes.
- Vertical keeps content inside the 9:16 safe zone (top 14%, bottom 35%, sides 6%); see `src/lib/safeArea.ts`.
- Scenes s4, s5, s6 are laid out for 16:9 only. In 9:16, `useScene(pace, tallZoom)` with `<Zoom>` scales a scene's cards up (s2 uses 1.25).
- Licence: Remotion is free for individuals and organisations of up to 3 people; a company licence is needed from 4 people. Check https://www.remotion.dev/docs/license before use.