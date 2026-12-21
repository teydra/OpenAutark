// Reviewed download mapping. Every platform serves 0.3.74; both macOS downloads contain the notarized 0.3.74 app.
export default {
  "windows": {
    "key": "v0.3.74/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 138239184
  },
  "mac": {
    "key": "v0.3.74/notarized-63647771d2a1bc49.dmg",
    "name": "Autark-0.3.74-mac-universal-notarized.dmg",
    "bytes": 305071465
  },
  "mac-zip": {
    "key": "v0.3.74/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273607015
  },
  "linux": {
    "key": "v0.3.74/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153988066
  },
  "linux-deb": {
    "key": "v0.3.74/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129850256
  },
  "android": {
    "key": "v0.3.74/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6711165
  },
  "android-lite": {
    "key": "v0.3.74/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6711165
  },
  "android-full": {
    "key": "v0.3.74/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6711165
  },
  "checksums": {
    "key": "v0.3.74/SHA256SUMS-afcd3030c79d6481-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.74/notarized-63647771d2a1bc49.dmg",
  "name": "Autark-0.3.74-mac-universal-notarized.dmg",
  "bytes": 305071465
};
