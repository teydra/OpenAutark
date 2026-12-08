// Reviewed download mapping. Every platform serves 0.3.36; both macOS downloads contain the notarized 0.3.36 app.
export default {
  "windows": {
    "key": "v0.3.36/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137971952
  },
  "mac": {
    "key": "v0.3.36/notarized-c4ea7703c742fe1b.dmg",
    "name": "Autark-0.3.36-mac-universal-notarized.dmg",
    "bytes": 305784204
  },
  "mac-zip": {
    "key": "v0.3.36/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273293341
  },
  "linux": {
    "key": "v0.3.36/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153696355
  },
  "android": {
    "key": "v0.3.36/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6427632
  },
  "android-lite": {
    "key": "v0.3.36/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6427632
  },
  "android-full": {
    "key": "v0.3.36/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6427632
  },
  "checksums": {
    "key": "v0.3.36/SHA256SUMS-4f49d063410e4823-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 565
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.36/notarized-c4ea7703c742fe1b.dmg",
  "name": "Autark-0.3.36-mac-universal-notarized.dmg",
  "bytes": 305784204
};
