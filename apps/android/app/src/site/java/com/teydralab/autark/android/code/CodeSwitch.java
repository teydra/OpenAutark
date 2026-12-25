// Owns: whether a company's agents may run code of their own on this phone: one yes per company, off until the person gives it on the
// page "Code from agents" (CodeSetup) with their fingerprint or screen lock.
// Never: a yes from anywhere but that page; a PC can only hear that it is off.
package com.teydralab.autark.android.code;

import android.content.Context;
import android.content.SharedPreferences;
import com.teydralab.autark.android.AgentsHere;

final class CodeSwitch {
    static final String FILE = "agent_code";
    private static final String GRANT = "grant:", ASKED = "asked:";
    /** The PC shows it to the agent as it is. */
    static final String OFF = "This phone does not let agents run their own code yet. Its owner turns it on there, in Autark: Settings, Devices, Code from agents. Ask them; do not turn it on for them.";

    private CodeSwitch() { }

    private static SharedPreferences kept(Context context) { return context.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE); }

    static boolean on(Context context, String device) { return device != null && kept(context).contains(GRANT + device); }

    /** False when Android could not store it; then it stays as it was. */
    static boolean set(Context context, String device, boolean on) {
        boolean saved = on ? allow(context, GRANT + device) : drop(context, GRANT + device);
        moved(context);
        return saved;
    }

    /** Stored or not: a change can take more with it than the one yes it was for. */
    private static void moved(Context context) {
        AgentCode.recheck(context);
        AgentsHere.tell();
    }

    // One change at a time, asks() too: one still on its way to the disk would write back what is gone since.

    private static synchronized boolean allow(Context context, String grant) {
        if (kept(context).edit().putLong(grant, System.currentTimeMillis()).commit()) return true;
        kept(context).edit().remove(grant).commit(); // Android keeps in memory what it could not write
        return false;
    }

    /** Gone from the disk too. Without room for the new file Android keeps the old one, which says yes again at the app's next start. Then
     *  the file itself goes, which needs no room; the other companies are asked anew. */
    private static synchronized boolean drop(Context context, String... names) {
        SharedPreferences.Editor change = kept(context).edit();
        for (String name : names) change.remove(name);
        return change.commit() || context.getApplicationContext().deleteSharedPreferences(FILE);
    }

    /** True once per company: its agents need the switch and the person has not been told yet. */
    static synchronized boolean asks(Context context, String device) {
        if (device == null || kept(context).contains(ASKED + device)) return false;
        return kept(context).edit().putBoolean(ASKED + device, true).commit();
    }

    /** The company leaves this phone. */
    static void forget(Context context, String device) {
        drop(context, GRANT + device, ASKED + device);
        moved(context);
    }
}
