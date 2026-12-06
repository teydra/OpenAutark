// Reviewed download mapping. Every platform serves 0.3.33; both macOS downloads contain the notarized 0.3.33 app.
export default {
  "windows": {
    "key": "v0.3.33/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137756008
  },
  "mac": {
    "key": "v0.3.33/notarized-a206f6aef34dbc66.dmg",
    "name": "Autark-0.3.33-mac-universal-notarized.dmg",
    "bytes": 305461223
  },
  "mac-zip": {
    "key": "v0.3.33/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273020307
  },
  "linux": {
    "key": "v0.3.33/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153430427
  },
  "android": {
    "key": "v0.3.33/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6374148
  },
  "android-lite": {
    "key": "v0.3.33/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6374148
  },
  "android-full": {
    "key": "v0.3.33/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6374148
  },
  "checksums": {
    "key": "v0.3.33/SHA256SUMS-82f2307f0a3c4ce4-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 565
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.33/notarized-a206f6aef34dbc66.dmg",
  "name": "Autark-0.3.33-mac-universal-notarized.dmg",
  "bytes": 305461223
};
