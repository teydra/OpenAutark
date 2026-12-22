# Third-party notice

Components that ship with or are fetched by Autark besides its npm dependencies. The project itself is Apache-2.0 (LICENSE).

## ONNX Runtime Web (onnxruntime-web, onnxruntime-common)

Runs a call's turn detector (voice activity and end of turn) as WebAssembly in the conversation page (apps/desktop, src/ui/lib/turn-models.ts); shipped in the desktop package.
Copyright (c) Microsoft Corporation. MIT License, https://github.com/microsoft/onnxruntime/blob/main/LICENSE

## elkjs

The ELK graph layout that mermaid (a dependency of the desktop UI) bundles for its diagrams; shipped unmodified inside the desktop package. Its source: https://github.com/kieler/elkjs (npm package `elkjs`).
Copyright (c) Kiel University and others. Eclipse Public License 2.0, https://www.eclipse.org/legal/epl-2.0/

## Mediabunny

Reads and writes the video container and drives the browser's own codecs (WebCodecs) when a heavy video in a chat gets its light preview copy (apps/desktop, src/ui/preview/page.ts, built into the preview window's page script `app/media-preview-page.js`); bundled unmodified into that file in the desktop package. Its source: https://github.com/Vanilagy/mediabunny (npm package `mediabunny`).
Copyright (c) Vanilagy. Mozilla Public License 2.0, https://www.mozilla.org/en-US/MPL/2.0/

## Geist, Geist Mono and Instrument Serif

The fonts of the website (apps/website/public/fonts), self-hosted as WOFF2 subsets. The licence with the copyright lines is next to them in `apps/website/public/fonts/OFL.txt`.
Geist and Geist Mono: Copyright 2024 The Geist Project Authors (originally Copyright (c) 2023 Vercel, in collaboration with basement.studio), https://github.com/vercel/geist-font
Instrument Serif: Copyright 2022 The Instrument Serif Project Authors, https://github.com/Instrument/instrument-serif
SIL Open Font License 1.1, https://openfontlicense.org

## Silero VAD

The small net that tells a voice from other sound: the phone app carries version 6.3 as 16-bit numbers (apps/android, res/raw/silero_vad.bin, made by hotword/silero.py, run by VoiceEar.java); the desktop app fetches it with a speech-to-text model. Its source: https://github.com/snakers4/silero-vad

MIT License

Copyright (c) 2020-present Silero Team

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
