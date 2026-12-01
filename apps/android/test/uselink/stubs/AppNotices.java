// Host stub for UseLinkReplyTest: shows no notification, keeps the id of each notice UseLink passed on.
package com.teydralab.autark.android;

import android.content.Context;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

public final class AppNotices {
    private AppNotices() {}
    public static final Set<Object> HEARD = ConcurrentHashMap.newKeySet();
    public static void event(Context context, Map<String, Object> data) { HEARD.add(data.get("id")); }
}
