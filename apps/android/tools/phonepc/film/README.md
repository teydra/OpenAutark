# Films of the Android app on an emulator

For proof only. Lives on `sara/proof-phone-video`; no pull request, never into main.

## Film another branch
1. Push the app branch to origin.
2. From `sara/proof-phone-video`: `git switch -c ci/phone-film-<name> sara/proof-phone-video` (or in an own worktree).
3. In `apps/android/tools/phonepc/film/film.json` set `ref` to the app's branch name or full 40-character sha; `scenarios` to what to film.
4. Commit, `git push origin ci/phone-film-<name>`. Every further push to it films again (the run before is cancelled).
5. The run "Phone film" leaves the artifact `film`: `sheets/*.png` (frames with their time; red frame = where the dot rested),
   `films/*.mp4`, `NN-*.png` screenshots, `summary.txt` (positions of dot, mark and panel), `logcat.txt`.

Only `film/` comes from the ci branch; app and every other tool come from `ref`.

## Add a scenario
A file `scenarios/<name>.mjs` whose default export is `async (ctx) => {}`, and its name in film.json.
ctx: `phone` (EmulatorPhone: `open()`, `page`, `picture(name)`, `tap(role, name)`), `pc.call(method, args)`, `shell`, `sleep`,
`until`, `fact(line)`, `film(name, action, afterMs)` -> mp4, `sheet(mp4, name, { box, crop })`, `windows()` and
`findNode(match, what)` (every window's nodes, the overlay too), `speed(scale)`, `size`.
`scenarios/tasks.mjs` is the base for the app's own page.
