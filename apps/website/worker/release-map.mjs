// Reviewed download mapping. Every platform serves 0.3.60; both macOS downloads contain the notarized 0.3.60 app.
export default {
  "windows": {
    "key": "v0.3.60/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137964496
  },
  "mac": {
    "key": "v0.3.60/notarized-9af6c0adf7402014.dmg",
    "name": "Autark-0.3.60-mac-universal-notarized.dmg",
    "bytes": 305759689
  },
  "mac-zip": {
    "key": "v0.3.60/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273284805
  },
  "linux": {
    "key": "v0.3.60/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153671611
  },
  "linux-deb": {
    "key": "v0.3.60/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129514444
  },
  "android": {
    "key": "v0.3.60/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6468912
  },
  "android-lite": {
    "key": "v0.3.60/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6468912
  },
  "android-full": {
    "key": "v0.3.60/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6468912
  },
  "checksums": {
    "key": "v0.3.60/SHA256SUMS-2c0f8e981123693e-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.60/notarized-9af6c0adf7402014.dmg",
  "name": "Autark-0.3.60-mac-universal-notarized.dmg",
  "bytes": 305759689
};
