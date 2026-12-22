// Reviewed download mapping. Every platform serves 0.3.75; both macOS downloads contain the notarized 0.3.75 app.
export default {
  "windows": {
    "key": "v0.3.75/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 138320896
  },
  "mac": {
    "key": "v0.3.75/notarized-4c5fd94c9f85bac3.dmg",
    "name": "Autark-0.3.75-mac-universal-notarized.dmg",
    "bytes": 306225204
  },
  "mac-zip": {
    "key": "v0.3.75/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273709627
  },
  "linux": {
    "key": "v0.3.75/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 154086085
  },
  "linux-deb": {
    "key": "v0.3.75/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129890736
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
    "key": "v0.3.75/SHA256SUMS-a058ac434ab1440b-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.75/notarized-4c5fd94c9f85bac3.dmg",
  "name": "Autark-0.3.75-mac-universal-notarized.dmg",
  "bytes": 306225204
};
