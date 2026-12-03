// Set before page scripts by the iOS Store WK bridge; other clients are unchanged.
export function iosStoreTextOnly(): boolean {
  return typeof window !== 'undefined' && (window as Window & { __AUTARK_IOS_STORE_TEXT_ONLY__?: boolean }).__AUTARK_IOS_STORE_TEXT_ONLY__ === true;
}

export function isAudioUpload(mime: string, name: string): boolean {
  const type = (mime.split(';', 1)[0] ?? '').trim().toLowerCase();
  return type.startsWith('audio/') || type === 'application/ogg'
    || /\.(?:aac|aif|aifc|aiff|alac|amr|au|caf|flac|m4a|m4b|mp3|oga|ogg|opus|wav|wave|wma)$/i.test(name.trim());
}
