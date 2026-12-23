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

## PRoot, talloc and Android's C library

The one native program that lets Autark's Android app run a small Linux on the phone (docs/PHONE_RUNTIME.md): `libproot.so` and `libproot-loader.so`, built by `apps/android/native/proot/build.sh` from PRoot as the Termux project released it (https://github.com/termux/proot), linked with talloc (https://talloc.samba.org) and the C library and compiler helpers of the Android NDK. No binary lies in this repository. The app from the website and its test build `phonepc` contain them, the Play version does not.
PRoot: Copyright (C) 2015 STMicroelectronics and contributors, GNU GPL 2.0 or any later version. talloc: Copyright (C) Andrew Tridgell 2004, Stefan Metzmacher 2006, GNU LGPL 3.0 or any later version. Passed on together under the GNU GPL 3.0; both texts are in `apps/android/native/proot/licenses`. The build puts the full notice, with those of the NDK, into the APK (`assets/phonepc/licenses`) and packs the complete source as `autark-android-proot-source.tar.gz`, to be offered beside every APK that contains the programs.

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

## Vosk, with Kaldi, OpenFst and OpenBLAS

The recognizer of the phone app's live ear (apps/android, phoneuse/VoskEar.java): `libvosk.so` and its Java face, unmodified, version 0.3.75 from Maven Central (`com.alphacephei:vosk-android`). Its source: https://github.com/alphacep/vosk-api
Vosk: Copyright (c) Alpha Cephei Inc. Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0. Inside its library: Kaldi (https://github.com/kaldi-asr/kaldi) and OpenFst (https://www.openfst.org), Apache License 2.0; OpenBLAS (https://github.com/OpenMathLib/OpenBLAS), Copyright (c) 2011-2014, The OpenBLAS Project, BSD 3-Clause License, https://github.com/OpenMathLib/OpenBLAS/blob/develop/LICENSE

The small speech models are not in the app: the phone fetches the one of the person's language from https://alphacephei.com/vosk/models (names and hashes: phoneuse/EarModels.java). Copyright (c) Alpha Cephei Inc. and AC Technologies LLC; that page gives each of them as Apache License 2.0.

## JNA

What Vosk's Java face calls its library through on Android: `libjnidispatch.so` and its classes, unmodified, version 5.18.1 from Maven Central (`net.java.dev.jna:jna`). Its source: https://github.com/java-native-access/jna
Copyright (c) 2007 Timothy Wall and others. Taken under the Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0 (also offered under the GNU LGPL 2.1 or later). It contains libffi, Copyright (c) 1996-2024 Anthony Green, Red Hat, Inc and others, MIT License, https://github.com/libffi/libffi/blob/master/LICENSE
