// Owns: a host stand-in for AppNotices – it keeps every 'notify' event's data the link handed over. Never: a notification.
// The real class is not in test.ps1's source list; this one stands in its place for the host tests of phoneuse/UseLink.
package com.teydralab.autark.android;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

public final class AppNotices {
    public static final List<Map<String, Object>> events = new CopyOnWriteArrayList<>();
    private AppNotices() { }
    public static void event(android.content.Context context, Map<String, Object> data) { events.add(data); }
}