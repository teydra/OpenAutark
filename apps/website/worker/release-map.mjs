// Reviewed download mapping. Every platform serves 0.3.32; both macOS downloads contain the notarized 0.3.32 app.
export default {
  "windows": {
    "key": "v0.3.32/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137747808
  },
  "mac": {
    "key": "v0.3.32/notarized-f9db769ecf718fa9.dmg",
    "name": "Autark-0.3.32-mac-universal-notarized.dmg",
    "bytes": 306228827
  },
  "mac-zip": {
    "key": "v0.3.32/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273006569
  },
  "linux": {
    "key": "v0.3.32/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153417279
  },
  "android": {
    "key": "v0.3.32/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6370052
  },
  "android-lite": {
    "key": "v0.3.32/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6370052
  },
  "android-full": {
    "key": "v0.3.32/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6370052
  },
  "checksums": {
    "key": "v0.3.32/SHA256SUMS-ee4774f731af5d6c-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 565
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.32/notarized-f9db769ecf718fa9.dmg",
  "name": "Autark-0.3.32-mac-universal-notarized.dmg",
  "bytes": 306228827
};
