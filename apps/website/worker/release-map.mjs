// Reviewed download mapping. Every platform serves 0.3.37; both macOS downloads contain the notarized 0.3.37 app.
export default {
  "windows": {
    "key": "v0.3.37/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137993960
  },
  "mac": {
    "key": "v0.3.37/notarized-37c27853fcc26f7e.dmg",
    "name": "Autark-0.3.37-mac-universal-notarized.dmg",
    "bytes": 305814797
  },
  "mac-zip": {
    "key": "v0.3.37/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273319027
  },
  "linux": {
    "key": "v0.3.37/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153712961
  },
  "android": {
    "key": "v0.3.37/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6427632
  },
  "android-lite": {
    "key": "v0.3.37/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6427632
  },
  "android-full": {
    "key": "v0.3.37/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6431728
  },
  "checksums": {
    "key": "v0.3.37/SHA256SUMS-5df1d9a46d4de605-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 565
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.37/notarized-37c27853fcc26f7e.dmg",
  "name": "Autark-0.3.37-mac-universal-notarized.dmg",
  "bytes": 305814797
};
