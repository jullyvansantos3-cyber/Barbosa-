package br.jullyn.player;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Locale;

/**
 * Servidor HTTP mínimo embutido na TV (rede local) para o fluxo "Adicionar lista via celular".
 *   GET  /?k=TOKEN      -> página phone.html (dos assets do app)
 *   POST /add?k=TOKEN   -> recebe o JSON da lista e dispara o evento "listReceived" para o JavaScript
 * O token do QR Code é gerado a cada abertura da tela; sem ele as requisições são recusadas (403).
 * O servidor só roda enquanto a tela do QR Code está aberta (JS chama start/stop).
 */
@CapacitorPlugin(name = "PhoneBridge")
public class PhoneBridgePlugin extends Plugin {

    private static final int MAX_BODY = 64 * 1024;
    private volatile ServerSocket server;
    private volatile boolean running;
    private volatile String token = "";

    @PluginMethod
    public void start(PluginCall call) {
        stopServer();
        token = call.getString("token", "");
        int base = call.getInt("port", 8765);
        ServerSocket s = null;
        for (int p = base; p < base + 20 && s == null; p++) {
            try { s = new ServerSocket(p); } catch (Exception ignored) { /* porta ocupada: tenta a próxima */ }
        }
        if (s == null) { call.reject("Não foi possível abrir uma porta local"); return; }
        server = s;
        running = true;
        Thread t = new Thread(this::acceptLoop, "phone-bridge");
        t.setDaemon(true);
        t.start();
        JSObject r = new JSObject();
        r.put("ip", localIp());
        r.put("port", s.getLocalPort());
        call.resolve(r);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopServer();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        stopServer();
    }

    private void stopServer() {
        running = false;
        try { if (server != null) server.close(); } catch (Exception ignored) { }
        server = null;
    }

    private void acceptLoop() {
        ServerSocket s = server;
        while (running && s != null && !s.isClosed()) {
            try {
                final Socket c = s.accept();
                c.setSoTimeout(6000);
                Thread h = new Thread(() -> handle(c), "phone-bridge-conn");
                h.setDaemon(true);
                h.start();
            } catch (Exception e) {
                if (!running) return;
            }
        }
    }

    private void handle(Socket sock) {
        try (Socket c = sock) {
            InputStream in = new BufferedInputStream(c.getInputStream());
            OutputStream out = c.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.ROOT);
            String target = parts[1];

            int contentLength = 0;
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int i = line.indexOf(':');
                if (i > 0 && line.substring(0, i).trim().equalsIgnoreCase("content-length")) {
                    try { contentLength = Integer.parseInt(line.substring(i + 1).trim()); } catch (Exception ignored) { }
                }
            }

            String path = target, query = "";
            int q = target.indexOf('?');
            if (q >= 0) { path = target.substring(0, q); query = target.substring(q + 1); }
            boolean tokenOk = !token.isEmpty() && hasToken(query, token);

            if (method.equals("GET") && path.equals("/")) {
                if (!tokenOk) { respond(out, 403, "text/plain; charset=utf-8", "QR Code inválido ou expirado. Gere outro na TV.".getBytes(StandardCharsets.UTF_8)); return; }
                byte[] html = readAsset("public/phone.html");
                respond(out, html != null ? 200 : 500, "text/html; charset=utf-8", html != null ? html : "phone.html ausente".getBytes(StandardCharsets.UTF_8));
            } else if (method.equals("POST") && path.equals("/add")) {
                if (!tokenOk) { respond(out, 403, "application/json", "{\"error\":\"forbidden\"}".getBytes(StandardCharsets.UTF_8)); return; }
                if (contentLength <= 0 || contentLength > MAX_BODY) { respond(out, 400, "application/json", "{\"error\":\"bad length\"}".getBytes(StandardCharsets.UTF_8)); return; }
                byte[] body = new byte[contentLength];
                int read = 0;
                while (read < contentLength) {
                    int n = in.read(body, read, contentLength - read);
                    if (n < 0) break;
                    read += n;
                }
                JSONObject json = new JSONObject(new String(body, 0, read, StandardCharsets.UTF_8));
                JSObject data = new JSObject();
                for (String k : new String[]{"type", "name", "url", "server", "user", "pass", "epgUrl"}) {
                    if (json.has(k)) data.put(k, json.optString(k, ""));
                }
                notifyListeners("listReceived", data);
                respond(out, 200, "application/json", "{\"ok\":true}".getBytes(StandardCharsets.UTF_8));
            } else {
                respond(out, 404, "text/plain; charset=utf-8", "not found".getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) {
            // conexão encerrada/timeout: ignora
        }
    }

    private static boolean hasToken(String query, String token) {
        for (String kv : query.split("&")) {
            if (kv.equals("k=" + token)) return true;
        }
        return false;
    }

    private static String readLine(InputStream in) throws java.io.IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int ch;
        while ((ch = in.read()) != -1) {
            if (ch == '\n') break;
            if (ch != '\r') b.write(ch);
            if (b.size() > 8192) break;
        }
        if (ch == -1 && b.size() == 0) return null;
        return b.toString("UTF-8");
    }

    private static void respond(OutputStream out, int status, String type, byte[] body) throws java.io.IOException {
        String reason = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 403 ? "Forbidden" : status == 404 ? "Not Found" : "Error";
        String head = "HTTP/1.1 " + status + " " + reason + "\r\n"
                + "Content-Type: " + type + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.UTF_8));
        out.write(body);
        out.flush();
    }

    private byte[] readAsset(String name) {
        try (InputStream is = getContext().getAssets().open(name)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = is.read(buf)) > 0) b.write(buf, 0, n);
            return b.toByteArray();
        } catch (Exception e) {
            return null;
        }
    }

    /** IPv4 da rede local (Wi-Fi/Ethernet) da TV. */
    private static String localIp() {
        try {
            String fallback = "0.0.0.0";
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) {
                        String name = ni.getName().toLowerCase(Locale.ROOT);
                        if (name.startsWith("wlan") || name.startsWith("eth")) return a.getHostAddress();
                        fallback = a.getHostAddress();
                    }
                }
            }
            return fallback;
        } catch (Exception e) {
            return "0.0.0.0";
        }
    }
}
