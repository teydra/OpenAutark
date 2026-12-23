// Only on the proof branch: makes the moment before the AI's touch longer, so that a finger can be put into it.
package com.teydralab.autark.android.phoneuse;

import android.provider.Settings;
import android.util.Log;
import android.view.View;

final class CoverRig {
    private CoverRig() { }

    static long longer(View cover) {
        int more = Settings.Global.getInt(cover.getContext().getContentResolver(), "autark_rig_wait", 0);
        if (more > 0) Log.i("AutarkRig", "waits " + more);
        return more;
    }
}
