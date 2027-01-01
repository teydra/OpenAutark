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

## Rhino

The JavaScript engine that runs an agent's code inside the Android app from the website ("Code from agents", apps/android, `app/src/site/java/com/teydralab/autark/android/code`); version 1.9.3, unmodified, as the library `org.mozilla:rhino` from Maven Central. The Play version does not contain it. Its source: https://github.com/mozilla/rhino/tree/Rhino1_9_3_Release
Copyright (c) the Rhino contributors (Mozilla). Mozilla Public License 2.0, https://www.mozilla.org/en-US/MPL/2.0/
Parts of it carry their own terms: number conversion, Copyright 2010-2015 the V8 project authors, BSD 3-Clause; double-to-text conversion, Copyright 2018-2020 Raffaello Giulietti, MIT License. The full texts are in the app, on its page of licences (`app/src/site/assets/phonepc/licenses/RHINO.txt`).

## Geist, Geist Mono and Instrument Serif

The fonts of the website (apps/website/public/fonts), self-hosted as WOFF2 subsets. The licence with the copyright lines is next to them in `apps/website/public/fonts/OFL.txt`.
Geist and Geist Mono: Copyright 2024 The Geist Project Authors (originally Copyright (c) 2023 Vercel, in collaboration with basement.studio), https://github.com/vercel/geist-font
Instrument Serif: Copyright 2022 The Instrument Serif Project Authors, https://github.com/Instrument/instrument-serif
SIL Open Font License 1.1, https://openfontlicense.org

## GOTCHA: Martian Mono, Anybody, the EFF's long word list, release data

What the service in `services/gotcha` carries besides its own program; the apps contain none of it.
Martian Mono: Copyright 2021 The Martian Mono Project Authors, https://github.com/evilmartians/mono. Anybody: Copyright 2020 The Anybody Project Authors, https://github.com/Etcetera-Type-Co/Anybody. Both as WOFF2 subsets under the SIL Open Font License 1.1, the texts beside them in `services/gotcha/site`.
The words for keys (`services/gotcha/src/words.mjs`): the long word list of the Electronic Frontier Foundation, https://www.eff.org/dice, CC BY 3.0 US, https://creativecommons.org/licenses/by/3.0/us/; the four words with a hyphen are left out.
Names, versions and dates of software (`services/gotcha/data/since`): endoflife.date (MIT, Copyright 2020 endoflife.date contributors), models.dev (MIT, Copyright (c) 2025 models.dev) and deps.dev (CC BY 4.0). The full notice is in `services/gotcha/data/LICENSES.md`.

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

## iph (iphone-cli)

The program that lets agents see and touch an iPhone connected to a Windows PC, over Apple's own developer services (apps/desktop, src/runtime/iphone-native). `.github/workflows/iphone-helper.yml` builds it unmodified from a pinned commit; `iph.exe` ships in the Windows package (`resources/iphone`). Its source: https://github.com/HyunSeob/iphone-cli
It includes code adapted from idevice and jktcp, Copyright (c) 2026 Jackson Coxson, MIT License (https://github.com/jkcoxson). The licence texts of all Rust crates built into it are in `LICENCES.txt` beside the program.

MIT License

Copyright (c) 2026 HyunSeob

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

## WebRTC (libwebrtc, Android app)

The Android app's direct connection to the PC (a WebRTC data channel, apps/android `relay/rtc/WebRtc.java`) runs on libwebrtc as built by Threema AG: Maven `ch.threema:webrtc-android` 149.0.0 (https://github.com/threema-ch/webrtc-android), from WebRTC commit 28311abc149a9bb7e6761a3d54f362a8d77e6793 with Threema's patches; shipped in the APK as `libjingle_peerconnection_so.so` (arm64-v8a, armeabi-v7a, x86, x86_64) and the `org.webrtc` Java classes. The APK carries the licence texts in `assets/licenses/webrtc.txt`.
WebRTC: Copyright (c) 2011, The WebRTC project authors. BSD 3-Clause License with Google's additional patent grant, https://webrtc.googlesource.com/src/+/28311abc149a9bb7e6761a3d54f362a8d77e6793/LICENSE and /PATENTS. The native library includes BoringSSL, Abseil, libsrtp, Opus, libvpx, libyuv, crc32c, pffft, rnnoise, cpu_features, jni_zero and LLVM libc++, each under its own licence (listed in `assets/licenses/webrtc.txt`).
Threema's build: Copyright (c) 2024 Threema AG. Apache License 2.0 or MIT License, https://github.com/threema-ch/webrtc-android/blob/master/LICENSE-APACHE, /LICENSE-MIT
