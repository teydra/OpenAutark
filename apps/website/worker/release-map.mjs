// Reviewed download mapping. Every platform serves 0.3.73; both macOS downloads contain the notarized 0.3.73 app.
export default {
  "windows": {
    "key": "v0.3.73/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 138235960
  },
  "mac": {
    "key": "v0.3.73/notarized-74575cffac706f30.dmg",
    "name": "Autark-0.3.73-mac-universal-notarized.dmg",
    "bytes": 305069513
  },
  "mac-zip": {
    "key": "v0.3.73/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273602456
  },
  "linux": {
    "key": "v0.3.73/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153984030
  },
  "linux-deb": {
    "key": "v0.3.73/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129796828
  },
  "android": {
    "key": "v0.3.73/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6698877
  },
  "android-lite": {
    "key": "v0.3.73/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6698877
  },
  "android-full": {
    "key": "v0.3.73/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6698877
  },
  "checksums": {
    "key": "v0.3.73/SHA256SUMS-2343a650e6091a94-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.73/notarized-74575cffac706f30.dmg",
  "name": "Autark-0.3.73-mac-universal-notarized.dmg",
  "bytes": 305069513
};
