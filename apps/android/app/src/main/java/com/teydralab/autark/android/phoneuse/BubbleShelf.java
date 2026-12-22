// Owns: what the paperclip lists right above the bubble's text (Stanislaus, 20./22.12.2026: "werden mir dann praktisch so
// Bilder klein aufgelistet oder als Dateien … so muss ich nicht die App wechseln"): a grid of every picture and video, the
// newest first, with the clipboard's picture before them, a video's length on it and the months at the scroll bar for the
// older ones; or the list of the phone's files. A tap takes one along, a second tap leaves it. Where Android does not let
// this build list pictures, Google's own picker stands in the same place (SystemGallery); where it asks first or gives only
// its own window, one row says so. Small pictures are made off the main thread, only for what is in sight.
// Never: the draft (Hands), a read of the phone's lists itself (BubbleGallery, BubbleFiles), a word on a locked phone.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.text.TextUtils;
import android.util.LruCache;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AbsListView;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.GridView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.SectionIndexer;
import android.widget.TextView;

import com.teydralab.autark.android.R;

import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

final class BubbleShelf extends FrameLayout {
    static final int PICTURES = 1, FILES = 2;
    private static final int COLUMNS = 5;
    /** The small pictures kept while the panel stands: a few screens of the grid. */
    private static final int KEPT = 96;

    interface Hands {
        /** Whether it is in the draft, or on its way there. */
        boolean in(Uri uri);
        void take(Uri uri);
        /** Google's picker: tapped into the draft or out of it; at most `room` more fit. */
        void system(List<Uri> uris, boolean in);
        List<Uri> systemBefore();
        int room();
        void paste();
        /** Android's question for the pictures or the files, once. */
        void allow(int what);
        /** Android's own window with them. */
        void elsewhere(int what);
        void done();
    }

    private final Hands hands;
    private final Context app;
    private final int height;
    private final LruCache<Uri, Bitmap> small = new LruCache<>(KEPT);
    private final ThreadPoolExecutor work = new ThreadPoolExecutor(3, 3, 5, TimeUnit.SECONDS, new LinkedBlockingQueue<>(), (run) -> {
        Thread thread = new Thread(run, "autark-bubble-shelf");
        thread.setDaemon(true);
        return thread;
    });
    private int round;
    private BaseAdapter list;
    private SystemGallery system;

    BubbleShelf(Context context, int height, Hands hands) {
        super(context);
        this.hands = hands;
        this.height = height;
        app = context.getApplicationContext();
        work.allowCoreThreadTimeOut(true);
    }

    /** Pictures or files; `window` is the panel's window for Google's picker (null: it cannot stand here now), `clip`: the clipboard holds a picture. */
    void show(int what, Context window, boolean clip) {
        close();
        int now = round;
        String access = what == PICTURES ? BubbleGallery.access(app) : BubbleFiles.access(app);
        if (BubbleMedia.READ.equals(access)) {
            room(height);
            if (what == PICTURES) work.execute(() -> {
                BubbleGallery.Items items = BubbleGallery.all(app);
                ZoneId zone = ZoneId.systemDefault();
                int[] starts = BubbleMedia.months(items.taken, zone);
                String[] months = new String[starts.length];
                for (int i = 0; i < starts.length; i++) months[i] = BubbleMedia.month(items.taken[starts[i]], zone);
                post(() -> { if (now == round) grid(items, clip, starts, months); });
            });
            else work.execute(() -> {
                List<BubbleFiles.Item> files = BubbleFiles.newest(app);
                post(() -> { if (now == round) files(files); });
            });
        } else if (BubbleMedia.SYSTEM.equals(access) && window != null) {
            room(height);
            system = new SystemGallery(window, hands.room(), hands.systemBefore(), new SystemGallery.Hands() {
                @Override public void taken(List<Uri> uris, boolean in) { hands.system(uris, in); }
                @Override public void done() { hands.done(); }
                @Override public void failed() { if (now == round) rows(what, false, clip); }
            });
            addView(system, new LayoutParams(-1, -1));
        } else rows(what, BubbleMedia.ASK.equals(access), clip);
    }

    /** Google's picker lives in the panel's window only: true when it stood here, and it is gone now. */
    boolean inWindow() { return system != null; }

    boolean leaveWindow() {
        if (system == null) return false;
        close();
        return true;
    }

    void close() {
        round++;
        work.getQueue().clear();
        list = null;
        SystemGallery open = system;
        system = null;
        if (open != null) open.close();
        removeAllViews();
        small.evictAll();
    }

    /** The draft changed: every mark is as it is there. */
    void refresh() {
        if (list != null) list.notifyDataSetChanged();
        if (system != null) system.keep(hands::in);
    }

    private void room(int px) {
        ViewGroup.LayoutParams at = getLayoutParams();
        if (at == null || at.height == px) return;
        at.height = px;
        setLayoutParams(at);
    }

    /** What stands here when the panel may not list it: Android's one question, and its own window. */
    private void rows(int what, boolean asks, boolean clip) {
        removeAllViews();
        room(LayoutParams.WRAP_CONTENT);
        LinearLayout rows = new LinearLayout(getContext());
        rows.setOrientation(LinearLayout.VERTICAL);
        if (clip && what == PICTURES) rows.addView(row("Picture from the clipboard", hands::paste));
        if (asks) rows.addView(row(what == PICTURES ? "Show photos and videos here" : "Show files here", () -> hands.allow(what)));
        rows.addView(row(what == PICTURES ? asks ? "Choose in Android" : "Photos and videos" : "Other places", () -> hands.elsewhere(what)));
        addView(rows, new LayoutParams(-1, -2));
    }

    private TextView row(String words, Runnable action) {
        TextView view = new TextView(getContext());
        view.setText(words);
        view.setTextColor(action == null ? Color.argb(200, 255, 255, 255) : Color.WHITE);
        view.setTextSize(13);
        view.setSingleLine(true);
        view.setEllipsize(TextUtils.TruncateAt.END);
        view.setGravity(Gravity.CENTER_VERTICAL);
        view.setPadding(dp(4), dp(10), dp(4), dp(10));
        if (action != null) view.setOnClickListener((v) -> action.run());
        return view;
    }

    private void empty(String words) {
        room(LayoutParams.WRAP_CONTENT);
        addView(row(words, null), new LayoutParams(-1, -2));
    }

    private void dress(AbsListView view, BaseAdapter adapter) {
        view.setSelector(new ColorDrawable(Color.TRANSPARENT));
        view.setNestedScrollingEnabled(true); // the panel itself never scrolls under this finger
        view.setOverScrollMode(View.OVER_SCROLL_NEVER);
        view.setFastScrollEnabled(true);
        list = adapter;
    }

    // ------------------------------------------------------------------ the grid

    private void grid(BubbleGallery.Items items, boolean clip, int[] starts, String[] months) {
        if (items.size() == 0 && !clip) { empty("No photos yet."); return; }
        GridView grid = new GridView(getContext());
        grid.setNumColumns(COLUMNS);
        grid.setHorizontalSpacing(dp(3));
        grid.setVerticalSpacing(dp(3));
        Grid adapter = new Grid(items, clip ? 1 : 0, starts, months);
        dress(grid, adapter);
        grid.setAdapter(adapter);
        addView(grid, new LayoutParams(-1, -1));
    }

    private final class Grid extends BaseAdapter implements SectionIndexer {
        private final BubbleGallery.Items items;
        private final int first; // the clipboard's tile stands before them
        private final int[] starts;
        private final String[] months;

        Grid(BubbleGallery.Items items, int first, int[] starts, String[] months) {
            this.items = items;
            this.first = first;
            this.starts = starts;
            this.months = months;
        }

        @Override public int getCount() { return first + items.size(); }
        @Override public Object getItem(int at) { return null; }
        @Override public long getItemId(int at) { return at; }

        @Override public View getView(int at, View old, ViewGroup parent) {
            Tile tile = old instanceof Tile ? (Tile) old : new Tile(getContext());
            if (at < first) tile.clipboard(); else tile.show(items, at - first);
            return tile;
        }

        @Override public Object[] getSections() { return months; }
        @Override public int getPositionForSection(int section) { return starts.length == 0 ? 0 : first + starts[Math.max(0, Math.min(section, starts.length - 1))]; }

        @Override public int getSectionForPosition(int at) {
            int section = 0;
            while (section + 1 < starts.length && starts[section + 1] <= at - first) section++;
            return section;
        }
    }

    /** One square: a picture, or a video with its length; lighter with a thin white edge while it is in the draft. */
    private final class Tile extends FrameLayout {
        private final ImageView image;
        private final TextView length;
        private final GradientDrawable shape = new GradientDrawable();
        private volatile Uri uri;

        Tile(Context context) {
            super(context);
            shape.setColor(Color.argb(46, 255, 255, 255));
            shape.setCornerRadius(dp(6));
            setBackground(shape);
            setClipToOutline(true);
            image = new ImageView(context);
            addView(image, new LayoutParams(-1, -1));
            length = new TextView(context);
            length.setTextColor(Color.WHITE);
            length.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 10); // large letters would hide the picture
            length.setShadowLayer(dp(2), 0, 0, Color.BLACK);
            length.setPadding(0, 0, dp(4), dp(2));
            addView(length, new LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.END));
        }

        @Override protected void onMeasure(int width, int height) { super.onMeasure(width, width); }

        void clipboard() {
            uri = null;
            image.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
            image.setImageResource(R.drawable.ic_todo_paste);
            length.setText("");
            mark(false);
            setContentDescription("Paste picture from clipboard");
            setOnClickListener((v) -> hands.paste());
        }

        void show(BubbleGallery.Items items, int i) {
            Uri mine = items.uri(i);
            boolean video = items.video(i);
            mark(hands.in(mine));
            setOnClickListener((v) -> hands.take(mine));
            if (mine.equals(uri)) return;
            uri = mine;
            image.setScaleType(ImageView.ScaleType.CENTER_CROP);
            length.setText(video ? "▶ " + BubbleMedia.length(items.lengths[i]) : "");
            setContentDescription(video ? "Attach this video" : "Attach this photo");
            Bitmap known = small.get(mine);
            image.setImageBitmap(known);
            if (known != null) return;
            int now = round, px = Math.max(dp(48), getWidth());
            work.execute(() -> {
                if (now != round || !mine.equals(uri)) return; // scrolled on meanwhile
                Bitmap got = BubbleGallery.thumb(app, mine, video, px);
                if (got == null) return;
                BubbleShelf.this.post(() -> {
                    if (now != round) return;
                    small.put(mine, got);
                    if (mine.equals(uri)) image.setImageBitmap(got);
                });
            });
        }

        private void mark(boolean in) {
            image.setAlpha(in ? 0.55f : 1f);
            shape.setStroke(in ? dp(2) : 0, Color.WHITE);
            int edge = in ? dp(2) : 0;
            setPadding(edge, edge, edge, edge);
        }
    }

    // ------------------------------------------------------------------ the files

    private void files(List<BubbleFiles.Item> files) {
        ListView view = new ListView(getContext());
        view.setDivider(null);
        Files adapter = new Files(files);
        dress(view, adapter);
        view.setAdapter(adapter);
        addView(view, new LayoutParams(-1, -1));
    }

    /** The files, and after the last one Android's own window for everything else (a cloud, another card). */
    private final class Files extends BaseAdapter {
        private final List<BubbleFiles.Item> files;

        Files(List<BubbleFiles.Item> files) { this.files = new ArrayList<>(files); }

        @Override public int getCount() { return files.size() + 1; }
        @Override public Object getItem(int at) { return null; }
        @Override public long getItemId(int at) { return at; }
        @Override public int getViewTypeCount() { return 2; }
        @Override public int getItemViewType(int at) { return at < files.size() ? 0 : 1; }

        @Override public View getView(int at, View old, ViewGroup parent) {
            if (at >= files.size()) return old != null ? old : row("Other places", () -> hands.elsewhere(FILES));
            LinearLayout line = (LinearLayout) old;
            if (line == null) {
                line = new LinearLayout(getContext());
                line.setOrientation(LinearLayout.VERTICAL);
                line.setPadding(dp(4), dp(6), dp(4), dp(6));
                TextView name = row("", null), under = row("", null);
                name.setPadding(0, 0, 0, 0);
                name.setTextColor(Color.WHITE);
                name.setEllipsize(TextUtils.TruncateAt.MIDDLE); // its end says what it is
                under.setPadding(0, 0, 0, 0);
                under.setTextColor(Color.argb(170, 255, 255, 255));
                under.setTextSize(11);
                line.addView(name);
                line.addView(under);
            }
            BubbleFiles.Item file = files.get(at);
            boolean in = hands.in(file.uri);
            ((TextView) line.getChildAt(0)).setText(in ? "✓ " + file.name : file.name);
            ((TextView) line.getChildAt(1)).setText(file.line);
            line.setOnClickListener((v) -> hands.take(file.uri));
            return line;
        }
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
}
