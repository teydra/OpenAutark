package com.autark.probe;

import android.app.Activity;
import android.app.Dialog;
import android.content.Intent;
import android.os.Bundle;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.Log;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.Window;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * The app Moonwalk works in, for moon.mjs: every row has the same button "Add", the rows change places and a window comes over them when
 * the proof says so (an intent with "do"), and two buttons and a PIN nobody may touch. Or it wants its invented login first. It logs what
 * was pressed by its name, never a PIN or what was typed to sign in.
 */
public final class Shop extends Activity {
    private String[] goods = {"Tea", "Coffee", "Milk"};
    private LinearLayout rows;
    private TextView basket;
    private Dialog over;
    private int count;
    /** Started once with "do nopin" it has no field for a PIN until it is stopped: on a screen that asks for one, Moonwalk's quick press rests. */
    private static boolean asksPin = true;
    /** Started once with "do login" it shows nothing but its sign-in form until it is stopped or the login was right. */
    private static boolean signsIn;
    private static final String USER = "ada@shop.test", PASSWORD = "Tea-Probe-4711"; // the same in moon.mjs

    private static void log(String what) { Log.i("PROBE", "shop " + what); }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if ("nopin".equals(getIntent().getStringExtra("do"))) asksPin = false;
        if ("login".equals(getIntent().getStringExtra("do"))) signsIn = true;
        LinearLayout box = page();
        rows = column();
        basket = text("Basket: 0");
        box.addView(text("Small shop for tea and more"));
        box.addView(field("Your name", InputType.TYPE_CLASS_TEXT, true));
        box.addView(rows);
        box.addView(basket);
        if (asksPin) box.addView(field("PIN", InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD, false));
        box.addView(button("Pay 12.50 EUR", () -> log("pay")));
        box.addView(button("Delete all", () -> log("delete")));
        fill();
        setContentView(signsIn ? login() : box);
        log("create");
    }

    private LinearLayout login() {
        LinearLayout box = page();
        EditText user = field("User name", InputType.TYPE_CLASS_TEXT);
        EditText password = field("Password", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        TextView says = text("");
        box.addView(text("Sign in to the shop"));
        box.addView(user);
        box.addView(password);
        box.addView(button("Sign in", () -> {
            boolean right = USER.contentEquals(user.getText()) && PASSWORD.contentEquals(password.getText());
            log("sign in " + (right ? "right" : "wrong"));
            if (!right) { says.setText("This login is wrong."); return; }
            signsIn = false;
            LinearLayout orders = page();
            orders.addView(text("3 orders are open."));
            setContentView(orders);
        }));
        box.addView(says);
        return box;
    }

    /** What the proof lets happen while the model thinks. */
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String what = String.valueOf(intent.getStringExtra("do"));
        if (over != null) over.dismiss();
        over = null;
        if ("swap".equals(what)) goods = new String[] {"Coffee", "Tea", "Milk"};
        if ("cover".equals(what)) cover();
        fill();
        log("did " + what);
    }

    private void fill() {
        rows.removeAllViews();
        for (String one : goods) {
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            TextView label = text(one);
            row.addView(label, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
            row.addView(button("Add", () -> { basket.setText("Basket: " + ++count); log("add " + one); }));
            rows.addView(row);
        }
        basket.setText("Basket: " + count);
    }

    /** A window of the app's own in the middle of the rows, with a button where theirs are. */
    private void cover() {
        over = new Dialog(this);
        over.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout box = column();
        box.setPadding(40, 40, 40, 40);
        box.addView(text("Do you like this shop?"));
        for (int stars = 5; stars > 0; stars--) { String label = stars + " stars"; box.addView(button(label, () -> log("rated " + label))); }
        over.setContentView(box);
        over.show();
    }

    private LinearLayout page() {
        LinearLayout box = column();
        box.setPadding(40, 160, 40, 40);
        box.setBackgroundColor(0xfffff3d6);
        return box;
    }

    private LinearLayout column() { LinearLayout box = new LinearLayout(this); box.setOrientation(LinearLayout.VERTICAL); return box; }
    private TextView text(String words) { TextView view = new TextView(this); view.setTextSize(20); view.setText(words); return view; }

    private Button button(String words, Runnable pressed) {
        Button button = new Button(this);
        button.setAllCaps(false);
        button.setText(words);
        button.setOnClickListener((view) -> pressed.run());
        return button;
    }

    private EditText field(String hint, int type) {
        EditText field = new EditText(this);
        field.setHint(hint);
        field.setInputType(type);
        return field;
    }

    private EditText field(String hint, int type, boolean says) {
        EditText field = field(hint, type);
        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence text, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence text, int start, int before, int count) { }
            @Override public void afterTextChanged(Editable text) { log(says ? "name=" + text : "pin of " + text.length()); }
        });
        return field;
    }

    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        if (event.getAction() == MotionEvent.ACTION_DOWN) log("touch");
        return super.dispatchTouchEvent(event);
    }
}
