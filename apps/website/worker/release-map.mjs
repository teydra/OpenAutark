// Reviewed download mapping. Every platform serves 0.3.61; both macOS downloads contain the notarized 0.3.61 app.
export default {
  "windows": {
    "key": "v0.3.61/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137979952
  },
  "mac": {
    "key": "v0.3.61/notarized-2e7787aa6e7ba5c5.dmg",
    "name": "Autark-0.3.61-mac-universal-notarized.dmg",
    "bytes": 304941751
  },
  "mac-zip": {
    "key": "v0.3.61/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273302650
  },
  "linux": {
    "key": "v0.3.61/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153683732
  },
  "linux-deb": {
    "key": "v0.3.61/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129528960
  },
  "android": {
    "key": "v0.3.61/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6477104
  },
  "android-lite": {
    "key": "v0.3.61/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6477104
  },
  "android-full": {
    "key": "v0.3.61/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6477104
  },
  "checksums": {
    "key": "v0.3.61/SHA256SUMS-1660a3fad8b18a05-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.61/notarized-2e7787aa6e7ba5c5.dmg",
  "name": "Autark-0.3.61-mac-universal-notarized.dmg",
  "bytes": 304941751
};
