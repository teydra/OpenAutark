// Reviewed download mapping. The Mac DMG is manual and separate (0.3.29); every other id is unchanged.
export default {
  "windows": {
    "key": "v0.3.29/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 145635088
  },
  "mac": {
    "key": "v0.3.29/notarized-bcf66024326401b7.dmg",
    "name": "Autark-0.3.29-mac-universal-notarized.dmg",
    "bytes": 272635222
  },
  "mac-zip": {
    "key": "v0.3.29/autark-mac-universal.zip",
    "name": "autark-mac-universal.zip",
    "bytes": 272442886
  },
  "linux": {
    "key": "v0.3.29/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153348579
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
    "key": "v0.3.29/SHA256SUMS-5209dd017c383f6c-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 555
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.29/notarized-bcf66024326401b7.dmg",
  "name": "Autark-0.3.29-mac-universal-notarized.dmg",
  "bytes": 272635222
};
