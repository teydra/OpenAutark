// Reviewed download mapping. Every platform serves 0.3.59; both macOS downloads contain the notarized 0.3.59 app.
export default {
  "windows": {
    "key": "v0.3.59/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137971336
  },
  "mac": {
    "key": "v0.3.59/notarized-05b41d2b2ce5b7db.dmg",
    "name": "Autark-0.3.59-mac-universal-notarized.dmg",
    "bytes": 305787253
  },
  "mac-zip": {
    "key": "v0.3.59/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273290459
  },
  "linux": {
    "key": "v0.3.59/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153679725
  },
  "linux-deb": {
    "key": "v0.3.59/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129520700
  },
  "android": {
    "key": "v0.3.59/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6473008
  },
  "android-lite": {
    "key": "v0.3.59/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6473008
  },
  "android-full": {
    "key": "v0.3.59/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6473008
  },
  "checksums": {
    "key": "v0.3.59/SHA256SUMS-ea2131b09c39e3cd-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.59/notarized-05b41d2b2ce5b7db.dmg",
  "name": "Autark-0.3.59-mac-universal-notarized.dmg",
  "bytes": 305787253
};
