// Reviewed download mapping. Every platform serves 0.3.63; both macOS downloads contain the notarized 0.3.63 app.
export default {
  "windows": {
    "key": "v0.3.63/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137999992
  },
  "mac": {
    "key": "v0.3.63/notarized-4600d82e577aa917.dmg",
    "name": "Autark-0.3.63-mac-universal-notarized.dmg",
    "bytes": 305823620
  },
  "mac-zip": {
    "key": "v0.3.63/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273329914
  },
  "linux": {
    "key": "v0.3.63/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153708287
  },
  "linux-deb": {
    "key": "v0.3.63/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129602604
  },
  "android": {
    "key": "v0.3.63/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6477104
  },
  "android-lite": {
    "key": "v0.3.63/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6477104
  },
  "android-full": {
    "key": "v0.3.63/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6477104
  },
  "checksums": {
    "key": "v0.3.63/SHA256SUMS-e865e57a9481b9ba-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.63/notarized-4600d82e577aa917.dmg",
  "name": "Autark-0.3.63-mac-universal-notarized.dmg",
  "bytes": 305823620
};
