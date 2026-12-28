// Reviewed download mapping. Windows, macOS and Linux serve 0.3.76; both macOS downloads contain the notarized 0.3.76 app.
// Android stays on 0.3.75 until 24 hours after the 0.3.76 release, so that PCs update first.
export default {
  "windows": {
    "key": "v0.3.76/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 141918888
  },
  "mac": {
    "key": "v0.3.76/notarized-4cdfb31673ad8b37.dmg",
    "name": "Autark-0.3.76-mac-universal-notarized.dmg",
    "bytes": 311664956
  },
  "mac-zip": {
    "key": "v0.3.76/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 278363317
  },
  "linux": {
    "key": "v0.3.76/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 158431379
  },
  "linux-deb": {
    "key": "v0.3.76/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 133718852
  },
  "android": {
    "key": "v0.3.75/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6735741
  },
  "android-lite": {
    "key": "v0.3.75/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6735741
  },
  "android-full": {
    "key": "v0.3.75/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6735741
  },
  "checksums": {
    "key": "v0.3.76/SHA256SUMS-6516a27f82e7e09e-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release, or null. It has no /get/ id of its own: only "mac" above can lead to it.
export const MAC_DMG = {
  "key": "v0.3.76/notarized-4cdfb31673ad8b37.dmg",
  "name": "Autark-0.3.76-mac-universal-notarized.dmg",
  "bytes": 311664956
};
