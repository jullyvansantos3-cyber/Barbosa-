package br.jullyn.player;

import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugins nativos próprios (precisam ser registrados antes do super.onCreate)
        registerPlugin(ExternalPlayerPlugin.class);
        registerPlugin(PhoneBridgePlugin.class);
        super.onCreate(savedInstanceState);

        WebView webView = getBridge().getWebView();
        WebSettings s = webView.getSettings();
        s.setMediaPlaybackRequiresUserGesture(false);          // autoplay do player
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        webView.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        webView.setWebViewClient(new CorsBridgeWebViewClient(getBridge())); // ponte CORS para listas/streams

        // Mantém a TV acordada durante a reprodução
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
}
