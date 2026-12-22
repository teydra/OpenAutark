package com.autark.shellprobe;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Bundle;

/** Where the helper leaves its Binder. Only uid 2000 (shell) is let in. */
public final class Door extends ContentProvider {
  @Override public Bundle call(String method, String arg, Bundle extras) {
    int uid = Binder.getCallingUid();
    if (uid != 2000) { Work.say(getContext(), "door: refused uid " + uid); throw new SecurityException("shell only"); }
    Work.helper = extras.getBinder("helper");
    Work.say(getContext(), "door: helper pid " + extras.getInt("pid") + " came in");
    Bundle b = new Bundle();
    b.putBinder("app", Work.me);
    return b;
  }
  @Override public boolean onCreate() { return true; }
  @Override public Cursor query(Uri u, String[] p, String s, String[] a, String o) { return null; }
  @Override public String getType(Uri u) { return null; }
  @Override public Uri insert(Uri u, ContentValues v) { return null; }
  @Override public int delete(Uri u, String s, String[] a) { return 0; }
  @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
