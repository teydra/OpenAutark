// Reviewed download mapping for v0.3.28.
export default {
  "windows": {
    "key": "v0.3.28/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 145589152
  },
  "mac": {
    "key": "v0.3.28/notarized-9dc3606520f97380.dmg",
    "name": "Autark-0.3.28-mac-universal-notarized.dmg",
    "bytes": 272574626
  },
  "mac-zip": {
    "key": "v0.3.28/autark-mac-universal.zip",
    "name": "autark-mac-universal.zip",
    "bytes": 272344532
  },
  "linux": {
    "key": "v0.3.28/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153249543
  },
  "android": {
    "key": "v0.3.28/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6353668
  },
  "android-lite": {
    "key": "v0.3.28/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6353668
  },
  "android-full": {
    "key": "v0.3.28/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6353668
  },
  "checksums": {
    "key": "v0.3.28/SHA256SUMS-notarized-9dc3606520f97380-filename-v2.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 555
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.28/notarized-9dc3606520f97380.dmg",
  "name": "Autark-0.3.28-mac-universal-notarized.dmg",
  "bytes": 272574626
};
