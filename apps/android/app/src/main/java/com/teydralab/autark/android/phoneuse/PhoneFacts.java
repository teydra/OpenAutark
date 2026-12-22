// Owns: the words phone.status uses for what Android reports (09.12.2026, quest 3.1.31 step 2) – the same words the ADB
// route says where the fields overlap (display on / off / doze, battery as a percent). Pure Java, so a host test pins it.
// Never: asks Android for anything (PhoneReport does), or names a value it was not given.
package com.teydralab.autark.android.phoneuse;

final class PhoneFacts {
    private PhoneFacts() {}

    /** android.view.Display's state numbers (STATE_OFF 1, STATE_ON 2, STATE_DOZE 3, STATE_DOZE_SUSPEND 4, STATE_ON_SUSPEND 6). */
    static final int DISPLAY_OFF = 1, DISPLAY_ON = 2, DISPLAY_DOZE = 3, DISPLAY_DOZE_SUSPEND = 4, DISPLAY_ON_SUSPEND = 6;

    /** The screen as the ADB route words it (maintenance.ts displayState): on, off or doze; null for any other number (unknown is left out, not guessed). */
    static String display(int state) {
        if (state == DISPLAY_ON || state == DISPLAY_ON_SUSPEND) return "on";
        if (state == DISPLAY_OFF) return "off";
        return state == DISPLAY_DOZE || state == DISPLAY_DOZE_SUSPEND ? "doze" : null;
    }

    /** The phone's own display is on. `interactive` is PowerManager's word, which below Android 15 also counts a second screen: with
     *  one open the phone may be dark all the same. `calling`: at the ear the display goes off while the phone is in use. */
    static boolean lit(boolean interactive, int state, boolean calling) {
        String display = display(state);
        return interactive && (calling || !"off".equals(display) && !"doze".equals(display));
    }

    /** Battery level of scale as a whole percent; -1 when Android gave no valid pair. */
    static int percent(int level, int scale) {
        return level < 0 || scale <= 0 || level > scale ? -1 : Math.round(level * 100f / scale);
    }

    /** The network the phone sends on now: wifi, mobile, ethernet, other (VPN only, Bluetooth …) or none; wifi wins over mobile when a VPN rides both. */
    static String network(boolean connected, boolean wifi, boolean cellular, boolean ethernet) {
        if (!connected) return "none";
        return wifi ? "wifi" : cellular ? "mobile" : ethernet ? "ethernet" : "other";
    }

    /** Free bytes as whole megabytes (down); 0 for a negative count. */
    static long megabytes(long bytes) { return bytes <= 0 ? 0 : bytes / (1024 * 1024); }
}
