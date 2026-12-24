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

    /** False when Android could not store it. */
    static boolean set(Context context, String device, boolean on) {
        SharedPreferences.Editor change = kept(context).edit();
        boolean saved = (on ? change.putLong(GRANT + device, System.currentTimeMillis()) : change.remove(GRANT + device)).commit();
        AgentsHere.tell();
        return saved;
    }

    /** True once per company: its agents need the switch and the person has not been told yet. */
    static synchronized boolean asks(Context context, String device) {
        if (device == null || kept(context).contains(ASKED + device)) return false;
        return kept(context).edit().putBoolean(ASKED + device, true).commit();
    }

    /** The company leaves this phone. */
    static void forget(Context context, String device) {
        kept(context).edit().remove(GRANT + device).remove(ASKED + device).commit();
        AgentsHere.tell();
    }
}
