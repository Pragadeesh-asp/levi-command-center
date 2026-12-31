package com.levi.command.remote;
import android.app.Activity;
import android.os.Bundle;
import android.net.Uri;
import android.view.ViewGroup;
import android.widget.*;
import android.webkit.*;
import java.util.Locale;

public final class MainActivity extends Activity {
    private WebView page;

    public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setBackgroundColor(0xff0e0f10);
        int margin = Math.round(16 * getResources().getDisplayMetrics().density);
        column.setPadding(margin,margin,margin,margin);
        TextView label = new TextView(this);
        label.setText("LEVI  /  COMMAND CENTER");
        label.setTextSize(18);
        label.setTextColor(0xff8cc4ff);
        column.addView(label);
        EditText input = new EditText(this);
        input.setSingleLine();
        input.setHint("Local emulator bridge");
        input.setText("http://127.0.0.1:47836/"); input.setEnabled(false);
        column.addView(input);
        Button connect = new Button(this);
        connect.setText("Connect to my PC");
        connect.setTextColor(0xff0e0f10);
        connect.setBackgroundColor(0xff8cc4ff);
        column.addView(connect);
        setContentView(column);
        connect.setOnClickListener(v -> {
            String address = input.getText().toString().trim().toLowerCase(Locale.ROOT);
            if (!address.equals("http://127.0.0.1:47836/")) return;
            String host = Uri.parse(address).getHost();
            getPreferences(0).edit().putString("url",address).apply();
            page = new WebView(this);
            page.getSettings().setAllowFileAccess(false);
            page.getSettings().setAllowContentAccess(false);
            page.getSettings().setJavaScriptEnabled(false);
            page.setWebViewClient(new WebViewClient(){
                @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                    Uri url = request.getUrl();
                    return !"http".equals(url.getScheme()) || !host.equals(url.getHost()) || url.getPort()!=47836;
                }
            });
            setContentView(page);
            page.loadUrl(address);
        });
    }
    @Override public void onBackPressed(){
        if(page!=null){recreate();return;}
        super.onBackPressed();
    }
    @Override public void onDestroy(){
        if(page!=null){
            if(page.getParent() instanceof ViewGroup) ((ViewGroup)page.getParent()).removeView(page);
            page.destroy();
        }
        super.onDestroy();
    }
}
