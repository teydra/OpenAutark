// "Autark" in the menu of text marked in any app (ACTION_PROCESS_TEXT, AndroidManifest): hands the text to SharedClipboard and
// closes. Shows nothing of its own but the word about how it went. Never: changes the marked text.
package com.teydralab.autark.android.clipboard;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

public final class SendActivity extends Activity {
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        CharSequence marked = getIntent().getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT);
        if (saved == null && marked != null && SharedClipboard.on(this)) SharedClipboard.send(getApplicationContext(), marked.toString(), this::finish);
        else finish();
    }
}
