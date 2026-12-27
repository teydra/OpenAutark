// Owns: what autark.ask finds out before anyone is asked: which permissions Autark has already, which ones Android gives an app only
// in its settings, and which this phone or this app does not know. Only the rest comes to the person.
// Never: a permission given or taken here; that is Android's own question.
package com.teydralab.autark.android.code;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.pm.PermissionInfo;
import android.os.Build;
import android.os.Environment;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

final class CodePermits {
    /** The names nobody has decided yet; empty when everything is there. wrong: one sentence when one cannot be asked for. */
    final List<String> open = new ArrayList<>();
    String wrong;

    CodePermits(Context app, String[] names) {
        List<String> declared = Collections.emptyList();
        try {
            String[] all = app.getPackageManager().getPackageInfo(app.getPackageName(), PackageManager.GET_PERMISSIONS).requestedPermissions;
            if (all != null) declared = Arrays.asList(all);
        } catch (PackageManager.NameNotFoundException impossible) { /* the app itself */ }
        for (String name : names) {
            if (held(app, name) || open.contains(name)) continue;
            PermissionInfo info;
            try { info = app.getPackageManager().getPermissionInfo(name, 0); }
            catch (PackageManager.NameNotFoundException unknown) { info = null; }
            if (info == null) wrong = "Android " + Build.VERSION.RELEASE + " does not know the permission " + name + ".";
            else if (!declared.contains(name)) wrong = "The Autark app does not declare " + name + ", so Android cannot give it.";
            else if (!dangerous(info)) wrong = "Android gives " + name + " only in its settings, not by a question.";
            else open.add(name);
            if (wrong != null) return;
        }
    }

    private static boolean held(Context app, String name) {
        if (name.equals(Manifest.permission.MANAGE_EXTERNAL_STORAGE)) return Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager();
        return app.checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED;
    }

    @SuppressWarnings("deprecation") // getProtection() is newer than Android 8
    private static boolean dangerous(PermissionInfo info) {
        return (info.protectionLevel & PermissionInfo.PROTECTION_MASK_BASE) == PermissionInfo.PROTECTION_DANGEROUS;
    }
}
