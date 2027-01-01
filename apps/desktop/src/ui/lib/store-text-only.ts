// The iPhone Store build's text-only mode: its WKWebView bridge (apps/ios PageBridge.swift) sets
// window.__AUTARK_IOS_STORE_TEXT_ONLY__ before any page script runs, and it never changes for the page's life; dictation,
// recordings, the voice conversation and feedback check it and stay off there; a call with a live voice works (31.12.2026).
// Every other client (desktop, Android, browsers) is unchanged.
// Owns: reading that flag, and telling an audio upload from a photo or document. Never: sets the flag.

export function iosStoreTextOnly(): boolean {
  return typeof window !== 'undefined' && (window as Window & { __AUTARK_IOS_STORE_TEXT_ONLY__?: boolean }).__AUTARK_IOS_STORE_TEXT_ONLY__ === true;
}

export function isAudioUpload(mime: string, name: string): boolean {
  const type = (mime.split(';', 1)[0] ?? '').trim().toLowerCase();
  return type.startsWith('audio/') || type === 'application/ogg'
    || /\.(?:aac|aif|aifc|aiff|alac|amr|au|caf|flac|m4a|m4b|mp3|oga|ogg|opus|wav|wave|wma)$/i.test(name.trim());
}
