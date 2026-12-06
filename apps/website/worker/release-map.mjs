// Reviewed download mapping. Every platform serves 0.3.31; both macOS downloads contain the notarized 0.3.31 app.
export default {
  "windows": {
    "key": "v0.3.31/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137739168
  },
  "mac": {
    "key": "v0.3.31/notarized-9dd23edca41b1e62.dmg",
    "name": "Autark-0.3.31-mac-universal-notarized.dmg",
    "bytes": 305423847
  },
  "mac-zip": {
    "key": "v0.3.31/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273000390
  },
  "linux": {
    "key": "v0.3.31/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153409356
  },
  "android": {
    "key": "v0.3.31/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6357764
  },
  "android-lite": {
    "key": "v0.3.31/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6357764
  },
  "android-full": {
    "key": "v0.3.31/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6357764
  },
  "checksums": {
    "key": "v0.3.31/SHA256SUMS-c752c773ac8353e4-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 565
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.31/notarized-9dd23edca41b1e62.dmg",
  "name": "Autark-0.3.31-mac-universal-notarized.dmg",
  "bytes": 305423847
};
