// Owns: which language the phone app's own words (notices, bubble lines, call screen, the disclosure) are in. It is the language
// of the rest of the Autark app – English: the app's pages have no other UI language, so these words have none either (9.12.2026:
// the bubble and the call said German while Accept, Decline and Calls were English). The words' German variants stay in the
// code, so a UI language setting later is this one function.
// Never: the Autark profile language (what agents speak with the person and how dictation hears – SpeechLang.tag), the phone's own
// language, or translations beyond German.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;

public final class UiLang {
    private UiLang() {}

    /** Whether the app's own words are German: no – the app's UI is English. The one place that says so. */
    public static boolean german() { return false; }

    /** The same for a caller that holds a context (the language does not depend on it). */
    public static boolean german(Context context) { return german(); }
}
