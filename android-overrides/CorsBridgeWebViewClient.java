package br.jullyn.player;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Ponte CORS: listas M3U, API Xtream, EPG e segmentos HLS/TS vêm de servidores IPTV que quase nunca
 * enviam cabeçalhos CORS. Este WebViewClient intercepta requisições http(s) externas, executa-as
 * nativamente (com Range, redirecionamentos http<->https e streaming) e devolve a resposta com
 * "Access-Control-Allow-Origin: *". O conteúdo local do app (http://localhost) segue o fluxo normal.
 * Limitação do Android: o corpo de POST não é acessível aqui — por isso só GET/HEAD/OPTIONS são proxied
 * (suficiente para M3U, Xtream, XMLTV, HLS, TS e MP4/MKV).
 */
public class CorsBridgeWebViewClient extends BridgeWebViewClient {

    private static final int CONNECT_TIMEOUT = 15000;
    private static final int READ_TIMEOUT = 60000;
    private static final int MAX_REDIRECTS = 6;

    public CorsBridgeWebViewClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        String scheme = request.getUrl().getScheme();
        String host = request.getUrl().getHost();
        String method = request.getMethod() == null ? "GET" : request.getMethod().toUpperCase(Locale.ROOT);

        boolean external = ("http".equals(scheme) || "https".equals(scheme))
                && host != null && !host.equals("localhost") && !host.equals("127.0.0.1");
        if (!external || !(method.equals("GET") || method.equals("HEAD") || method.equals("OPTIONS"))) {
            return super.shouldInterceptRequest(view, request);
        }

        Map<String, String> reqHeaders = request.getRequestHeaders();

        // Pré-voo (preflight) CORS: responde direto
        if (method.equals("OPTIONS")) {
            Map<String, String> h = corsHeaders();
            String reqH = reqHeaders.get("Access-Control-Request-Headers");
            if (reqH != null) h.put("Access-Control-Allow-Headers", reqH);
            return new WebResourceResponse("text/plain", "utf-8", 204, "No Content", h, null);
        }

        try {
            String current = request.getUrl().toString();
            HttpURLConnection conn = null;
            for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
                conn = (HttpURLConnection) new URL(current).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(CONNECT_TIMEOUT);
                conn.setReadTimeout(READ_TIMEOUT);
                conn.setRequestMethod(method);
                for (Map.Entry<String, String> e : reqHeaders.entrySet()) {
                    String k = e.getKey();
                    // Origin/Referer de "localhost" fazem alguns painéis IPTV recusarem a conexão
                    if (k.equalsIgnoreCase("Origin") || k.equalsIgnoreCase("Referer") || k.equalsIgnoreCase("Host")) continue;
                    // Sem cabeçalhos condicionais: um 304 seria inválido aqui (WebResourceResponse rejeita 3xx)
                    if (k.equalsIgnoreCase("If-None-Match") || k.equalsIgnoreCase("If-Modified-Since")) continue;
                    conn.setRequestProperty(k, e.getValue());
                }
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400 && code != 304) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null) break;
                    current = new URL(new URL(current), loc).toString();
                    conn.disconnect();
                    continue;
                }
                break;
            }

            int status = conn.getResponseCode();
            String reason = conn.getResponseMessage();
            if (reason == null || reason.isEmpty()) reason = status == 206 ? "Partial Content" : "OK";

            Map<String, String> out = new HashMap<>();
            for (Map.Entry<String, List<String>> e : conn.getHeaderFields().entrySet()) {
                String k = e.getKey();
                if (k == null || e.getValue() == null || e.getValue().isEmpty()) continue;
                String lk = k.toLowerCase(Locale.ROOT);
                if (lk.startsWith("access-control-") || lk.equals("transfer-encoding") || lk.equals("connection")) continue;
                out.put(k, e.getValue().get(e.getValue().size() - 1));
            }
            out.putAll(corsHeaders());

            String contentType = conn.getContentType();
            String mime = "application/octet-stream";
            String enc = null;
            if (contentType != null) {
                String[] p = contentType.split(";");
                mime = p[0].trim();
                for (String part : p) {
                    part = part.trim();
                    if (part.toLowerCase(Locale.ROOT).startsWith("charset=")) enc = part.substring(8);
                }
            }
            InputStream body = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            return new WebResourceResponse(mime, enc, status, reason, out, body);
        } catch (Exception e) {
            // falha de rede: devolve 502 com CORS para o JavaScript tratar o erro normalmente
            return new WebResourceResponse("text/plain", "utf-8", 502, "Bad Gateway", corsHeaders(), null);
        }
    }

    private static Map<String, String> corsHeaders() {
        Map<String, String> h = new HashMap<>();
        h.put("Access-Control-Allow-Origin", "*");
        h.put("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
        h.put("Access-Control-Allow-Headers", "*");
        h.put("Access-Control-Expose-Headers", "*");
        return h;
    }
}
