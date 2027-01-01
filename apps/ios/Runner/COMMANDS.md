# Commands: how an agent sees and touches an iPhone

One shape for every way to an iPhone: this control part (Autark app → runner on the iPhone), and a PC that reaches the iPhone itself. It is
the shape Android phones already answer (`phoneUse.request`, `apps/desktop/src/shared/api/methods-phone.ts`), so nothing is new for agents.

```
agent → PC ──phoneUse.request {op, args}──▶ Autark app (Core/Hand) ──ATKRUN1, 127.0.0.1──▶ control part (Runner/)
```

- All coordinates are **pixels of the screen**, from its top left as it is held now: iOS points × scale. `screen` in an answer is `{width, height}` in the same pixels.
- An answer is `{result}` or `{error: {code, message}}`; the message is one sentence for the agent and says whether something was touched.
- Codes: `bad_request` (wrong step), `conflict` (no longer as expected), `unavailable` (locked, control part away), `not_found`, `paused` / `ended` (the person).

## Steps

| op | args | result |
|---|---|---|
| `state` | – | `{interactive, locked, biometric: false, pkg?, home?}`; `pkg` is the bundle id in front |
| `ui_tree` | – | `{nodes, screen}`, see below |
| `screenshot` | – | `{data (base64), mime: "image/jpeg", width, height, screen}`; longest side at most 1600 |
| `tap` | `{x, y}` | `{}` |
| `swipe` | `{x1, y1, x2, y2, durationMs?, via?: [x, y, …]}` | `{}`; start = end is a long press; with `via` it draws exactly along the points |
| `gesture` | `{strokes: [{t, d, points: [x, y, …]}], expect: {pkg?, locked?, width?, height?}}` | `{}`; strokes one after another, `t` start and `d` length in ms; one finger |
| `type` | `{text}` | `{text?}`: what the field reads now, never for a password field |
| `key` | `{key}`: home, back, recents, notifications, quick_settings, enter, volume_up, volume_down | `{key}` |
| `open` | `{app}`, `{package}` (bundle id) or `{url}` (http, https) | `{opened}` |
| `moon` | one Moonwalk step: `{seen?, act?, row?, x?, y?, toRow?, toX?, toY?, text?, mode?, old?, up?}` | `{done, why?, over?, late?, changed?, screen}` |
| `alive` | – | `{}` |

A node: `{text?, desc?, id?, cls, bounds?: [left, top, right, bottom], clickable?, password?, focused?, …}`; exact in `Core/Hand/HandTree.swift`.
A field without a name of its own has its placeholder as `desc`; `focused` stands only on a field one writes in. `moon` tells `hint` and `edit` besides.

## Setting it up (PC → Autark app, over their encrypted link)

`runner` `{port: 49152–65535, token: 64 hex}` → `{ready}`: did it answer with this secret just now. `{port: 0}` forgets it, `{}` only asks, `{start: true}` opens
the control part while Autark is in front. `phoneUse.attach` says `ready: true` as long as it answered last time.

## Underneath: what the control part itself understands

ATKRUN1 (points, not pixels), after `hello` and `auth`: `state`, `tree`, `screenshot`, `tap {x, y, count, holdMs}`, `swipe {points: [{x, y, t}]}` (2 to 200, `t` in ms
from the touch-down), `text {text}` (at most 400 characters), `button {name}`, `open {bundle | url}`, `ping`, `end`. Fields and limits: `Core/Runner/RunnerRequest.swift`.
Every decision (what a row is, when a page has settled, whether a touch still fits) is made above it, so this part rarely changes.
