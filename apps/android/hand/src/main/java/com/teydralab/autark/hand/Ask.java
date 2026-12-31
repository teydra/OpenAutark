// Owns: Android's question for a right of this add-on's own: Android asks it only over a screen of the app that wants the right. The
// app opens this one, which shows nothing itself, names the rights (HandCode.RIGHTS) and hears the answer: RESULT_OK, all of them given.
// Never: opens for an app without our key, or words of its own.
package com.teydralab.autark.hand;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Bundle;

public final class Ask extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        String caller = getCallingPackage();
        String[] rights = getIntent().getStringArrayExtra(HandCode.RIGHTS);
        if (caller == null || rights == null || rights.length == 0
                || getPackageManager().checkSignatures(getPackageName(), caller) != PackageManager.SIGNATURE_MATCH) { finish(); return; }
        if (state == null) requestPermissions(rights, 1); // turned meanwhile: the question still stands
    }

    @Override public void onRequestPermissionsResult(int code, String[] rights, int[] given) {
        boolean all = given.length > 0;
        for (int one : given) all &= one == PackageManager.PERMISSION_GRANTED;
        setResult(all ? RESULT_OK : RESULT_CANCELED);
        finish();
    }
}
