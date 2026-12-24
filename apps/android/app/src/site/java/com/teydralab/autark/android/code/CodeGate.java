// Owns: closing the app's data to the process an agent's code runs in, before the code runs (native/code/gate.c does it, in the
// kernel's own filter, so it holds for every Java class): what the gate is told, and what the agent hears when it does not stand.
// Never: called in the app's own process, which would lose its files until it ends; or a run where shut() gave a reason.
package com.teydralab.autark.android.code;

import android.content.Context;
import android.os.Process;
import java.io.File;

final class CodeGate {
    /** A phone with a 32-bit system has no gate, so it runs no code. */
    static final String NEEDS_64 = "This phone's Android is 32-bit; an agent's code needs a 64-bit one.";

    private CodeGate() { }

    static boolean possible() { return Process.is64Bit(); }

    /** null once the gate stands, for every thread and until the process ends; else why no code may run. */
    static String shut(Context app, CodeContext code) {
        if (!possible()) return NEEDS_64;
        File settings = new File(app.getDataDir(), "shared_prefs"), rest = app.createDeviceProtectedStorageContext().getDataDir();
        settings.mkdirs();
        // Java's own folder for passing files is the app's cache, which is closed from here on.
        System.setProperty("java.io.tmpdir", code.getCacheDir().getPath());
        String wrong;
        try {
            System.loadLibrary("codegate");
            wrong = close(code.home().getPath(), settings.getPath(), code.settings(), new String[]{app.getDataDir().getPath(), rest.getPath()});
        } catch (LinkageError missing) { wrong = "its library is missing"; }
        return wrong.isEmpty() ? null : "This phone could not close Autark's own files to an agent's code, so it runs none (" + wrong + ").";
    }

    /** "" once it stands. app: the app's data folders. */
    private static native String close(String own, String settings, String prefix, String[] app);
}
