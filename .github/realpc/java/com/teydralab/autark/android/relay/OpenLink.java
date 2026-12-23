// THROWAWAY (8.1.11): the phone's link without its local page (PhoneConnection.start() is the package's own).
package com.teydralab.autark.android.relay;

public final class OpenLink {
    private OpenLink() {}
    public static void start(PhoneConnection link) { link.start(); }
}
