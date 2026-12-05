// Reviewed download mapping. The Mac DMG is manual and separate (0.3.30); every other id is unchanged.
export default {
  "windows": {
    "key": "v0.3.30/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 145639424
  },
  "mac": {
    "key": "v0.3.30/notarized-e0283755c04e60e3.dmg",
    "name": "Autark-0.3.30-mac-universal-notarized.dmg",
    "bytes": 272638560
  },
  "mac-zip": {
    "key": "v0.3.29/autark-mac-universal.zip",
    "name": "autark-mac-universal.zip",
    "bytes": 272442886
  },
  "linux": {
    "key": "v0.3.30/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153348155
  },
  "android": {
    "key": "v0.3.29/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6353668
  },
  "android-lite": {
    "key": "v0.3.29/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6353668
  },
  "android-full": {
    "key": "v0.3.29/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6353668
  },
  "checksums": {
    "key": "v0.3.30/SHA256SUMS-db0275b08c9a2f22-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 555
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.30/notarized-e0283755c04e60e3.dmg",
  "name": "Autark-0.3.30-mac-universal-notarized.dmg",
  "bytes": 272638560
};
