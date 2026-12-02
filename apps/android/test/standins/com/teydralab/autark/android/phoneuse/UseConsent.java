// Owns: a host stand-in for UseConsent: phone use is available, the person has not agreed (so a request is answered 'off').
// Never: the disclosure.
package com.teydralab.autark.android.phoneuse;

final class UseConsent {
    private UseConsent() { }
    static boolean available(android.content.Context context) { return true; }
    static boolean agreed(android.content.Context context) { return false; }
}