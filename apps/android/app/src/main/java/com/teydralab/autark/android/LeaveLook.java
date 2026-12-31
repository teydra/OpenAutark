// Owns: the short look at the companies behind the one on screen (2.1.118) that have no link of their own. Since 30.12.2026 every
// company has one (CompanyLinks), which hears {t:'left'} itself; this look is for one whose link could not open (its port was taken). When the app comes to the front, and when
// the company on screen reaches a PC (so the network is back), each company behind gets one quiet connection – one after
// the other, ended LINKED_MS after it reached a PC or after TRY_MS without one –, and its {t:'left'} goes the same way as
// that of the company on screen. A company that shares its device key with the one on screen, or with a wish that is told
// now, gets none (the meeting server knows a key once): a PC says its leave on the link on screen (PhoneConnection.onOthers).
// Never: shows anything, keeps a connection, or opens one beside the company's own.
package com.teydralab.autark.android;

import android.content.Context;
import android.util.Log;
import com.teydralab.autark.android.relay.LeaveTeller;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

final class LeaveLook {
    /** The pause before a company is looked at again: while the app is in front, and behind. */
    private static final long FRONT_GAP_MS = 60_000, BEHIND_GAP_MS = 30 * 60_000L;
    private static final long TRY_MS = 20_000, LINKED_MS = 3_000;
    private static final Map<String, Long> LAST = new HashMap<>();
    private static boolean running;

    private LeaveLook() {}

    /** Every company behind whose pause is over is looked at now, on a thread of its own. */
    static void look(Context context, CompanyLink.Events events) {
        Context app = context.getApplicationContext();
        long now = System.currentTimeMillis(), gap = LeaveJob.inFront() ? FRONT_GAP_MS : BEHIND_GAP_MS;
        List<String> due = new ArrayList<>();
        synchronized (LAST) {
            if (running) return;
            for (String id : CompanyLink.companies(app).behind().keySet()) if (CompanyLink.LINKS.of(id) == null && Math.abs(now - LAST.getOrDefault(id, 0L)) >= gap) due.add(id);
            if (due.isEmpty()) return;
            running = true;
        }
        Thread looks = new Thread(() -> {
            try { for (String id : due) one(app, id, events); }
            catch (RuntimeException error) { Log.w("Autark", "a look at the companies behind failed: " + error.getClass().getName()); }
            finally { synchronized (LAST) { running = false; } }
        }, "autark-left-look");
        looks.setDaemon(true);
        looks.start();
    }

    private static void one(Context app, String id, CompanyLink.Events events) {
        PhoneConnection.Paired paired = CompanyLink.companies(app).behind().get(id); // read again: it may have gone, or come to the front
        if (paired == null || CompanyLink.LINKS.of(id) != null || !free(app, paired)) return;
        synchronized (LAST) { LAST.put(id, System.currentTimeMillis()); }
        LeaveTeller.look(paired, TRY_MS, LINKED_MS, () -> CompanyLink.LINKS.of(id) == null && free(app, paired) && CompanyLink.companies(app).behind().containsKey(id),
                heard -> events.left(app, id, heard), line -> Log.i("AutarkRelay", line));
    }

    /** No other connection of this phone uses its device key, nor does the company on screen, whose link may only just start. */
    private static boolean free(Context app, PhoneConnection.Paired paired) {
        PhoneConnection.Paired shown = CompanyLink.companies(app).current();
        return CompanyLink.sharing(paired) == null && !LeaveJob.telling(paired) && (shown == null || !LeaveWishes.oneKey(shown, paired));
    }
}
